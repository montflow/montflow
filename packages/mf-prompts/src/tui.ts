// oxlint-disable-next-line montflow/no-node-platform-imports -- this TUI entry is the composition root for its plugin store.
import { readdir, readFile } from 'node:fs/promises';
// oxlint-disable-next-line montflow/no-node-platform-imports -- the TUI entry resolves its store path during host setup.
import path from 'node:path';
import type { TuiPlugin } from '@montflow/opencode';
import { type PickerContext, registerPicker } from '@montflow/opencode/tui';
import { Cause, Effect, Result, Schema } from 'effect';
import * as Prompts from './modules/prompts/index.js';
import { ID, COMMAND_NAME } from './server.js';

/** Store directory segments under a working directory. */
const PROMPTS_DIR = ['.agents', '@montflow', 'prompts'] as const;

/** Legacy store directory segments. */
const LEGACY_PROMPTS_DIR = ['.agents', '@montflow', 'pi-prompts'] as const;

/** A prompt file could not be read; the picker skips it. */
class PromptFileUnreadable extends Schema.TaggedError<PromptFileUnreadable>()(
  'Tui.PromptFileUnreadable',
  { cause: Schema.Unknown },
) {}

/** A prompt store directory could not be listed; the picker treats it as absent. */
class PromptStoreUnreadable extends Schema.TaggedError<PromptStoreUnreadable>()(
  'Tui.PromptStoreUnreadable',
  { cause: Schema.Unknown },
) {}

/** Read one prompt file, or undefined when it is absent or not decodable. */
const readPrompt = async (root: string, file: string): Promise<Prompts.Prompt | undefined> => {
  const raw = await Effect.tryPromise({
    try: () => readFile(path.join(root, file), 'utf8'),
    catch: (cause) => new PromptFileUnreadable({ cause }),
  }).pipe(
    Effect.orElseSucceed(() => undefined),
    Effect.runPromise,
  );

  if (raw === undefined) return undefined;

  const decoded = Schema.decodeUnknownResult(Prompts.FromJson)(raw);

  return Result.isSuccess(decoded) ? decoded.success : undefined;
};

/** Read every prompt under a store root, or undefined when the root is absent. */
const readPrompts = async (root: string): Promise<ReadonlyArray<Prompts.Prompt> | undefined> => {
  const entries = await Effect.tryPromise({
    try: () => readdir(root),
    catch: (cause) => new PromptStoreUnreadable({ cause }),
  }).pipe(
    Effect.orElseSucceed(() => undefined),
    Effect.runPromise,
  );

  if (entries === undefined) return undefined;
  const files = entries.filter((entry) => entry.endsWith('.json')).toSorted();
  const prompts = await Promise.all(files.map((file) => readPrompt(root, file)));

  return prompts.filter((prompt): prompt is Prompts.Prompt => prompt !== undefined);
};

const loadPrompts = async (directory: string): Promise<ReadonlyArray<Prompts.Prompt>> => {
  const current = await readPrompts(path.join(directory, ...PROMPTS_DIR));

  if (current !== undefined) return current;

  return (await readPrompts(path.join(directory, ...LEGACY_PROMPTS_DIR))) ?? [];
};

/** Ask for a text variable, re-asking when a required answer is blank. */
const askText = async (
  variable: Prompts.Variable,
  context: PickerContext,
): Promise<string | undefined> => {
  const entered = await context.ui.dialog.prompt({
    title: variable.label,
    description: variable.description,
    placeholder: variable.required ? 'Required' : 'Optional — leave blank to skip',
    value: '',
  });

  if (entered === undefined) return undefined;

  if (entered !== '' || !variable.required) return entered;
  context.ui.toast.show({
    message: `${variable.label} is required.`,
    variant: 'warning',
  });

  return askText(variable, context);
};

export default {
  id: ID,
  setup: (context: any) => {
    registerPicker(context, {
      commandName: COMMAND_NAME,
      title: 'Prompts',
      description: 'Pick a stored prompt',
      group: 'Prompts',
      loadItems: loadPrompts,
      formatItem: (prompt: Prompts.Prompt) => ({
        title: prompt.name,
        value: prompt,
        description: prompt.description,
      }),
      getInsertText: (prompt: Prompts.Prompt) => prompt.template,
      resolveInsertText: async (prompt, pickerContext) => {
        const values: Record<string, string> = {};

        if (prompt.variables.some((variable) => variable.internal === true && variable.required)) {
          pickerContext.ui.toast.show({
            message: 'This prompt is filled by its owning CLI; run it there instead.',
            variant: 'warning',
          });

          return undefined;
        }

        for (const variable of prompt.variables) {
          if (variable.internal === true) {
            if (variable.default !== '') values[variable.name] = variable.default;
            continue;
          }

          if (variable.default !== '') {
            values[variable.name] = variable.default;
            continue;
          }

          if (variable.type === 'select') {
            const options = variable.options ?? [];
            const choices = options.map((option) => ({ title: option, value: option }));

            if (!variable.required) choices.push({ title: 'Skip', value: '' });

            const selectOptions = {
              title: variable.label,
              description: variable.description,
              placeholder: 'Choose a value',
              options: choices,
            };

            // oxlint-disable-next-line no-await-in-loop -- dialogs must be answered in declaration order.
            const chosen = await pickerContext.ui.dialog.select(
              variable.default === ''
                ? selectOptions
                : { ...selectOptions, current: variable.default },
            );

            if (chosen === undefined) return undefined;
            values[variable.name] = chosen;
            continue;
          }

          // oxlint-disable-next-line no-await-in-loop -- dialogs must be answered in declaration order.
          const entered = await askText(variable, pickerContext);

          if (entered === undefined) return undefined;
          values[variable.name] = entered;
        }

        return Prompts.renderPrompt(prompt, values).pipe(
          Effect.catchCause((cause) =>
            Effect.sync(() => {
              const error = Cause.squash(cause);

              pickerContext.ui.toast.show({
                message: error instanceof Error ? error.message : String(error),
                variant: 'error',
              });

              return undefined;
            }),
          ),
          Effect.runPromise,
        );
      },
      forwardNonListToServer: true,
    });

    return () => {};
  },
} satisfies TuiPlugin;
