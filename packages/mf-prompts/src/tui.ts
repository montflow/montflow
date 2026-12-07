import type { TuiPlugin } from '@montflow/opencode';
import { type PickerContext, registerPicker } from '@montflow/opencode/tui';
import * as NodeFileSystem from '@effect/platform-node/NodeFileSystem';
import * as NodePath from '@effect/platform-node/NodePath';
import { Cause, Effect, FileSystem, Layer, Path, Result, Schema } from 'effect';
import * as Prompts from './modules/prompts/index.js';
import { ID, COMMAND_NAME } from './server.js';

/** Store directory segments under a working directory. */
const PROMPTS_DIR = ['.agents', '@montflow', 'prompts'] as const;

/** Legacy store directory segments. */
const LEGACY_PROMPTS_DIR = ['.agents', '@montflow', 'pi-prompts'] as const;

/** Platform services for the plugin's store reads, provided at this entry. */
const PlatformLive = Layer.merge(NodeFileSystem.layer, NodePath.layer);

/** Read one prompt file, or undefined when it is absent or not decodable. */
const readPrompt = (
  root: string,
  file: string,
): Effect.Effect<Prompts.Prompt | undefined, never, FileSystem.FileSystem | Path.Path> =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;

    const raw = yield* fs
      .readFileString(path.join(root, file))
      .pipe(Effect.orElseSucceed(() => undefined));

    if (raw === undefined) return undefined;

    const decoded = Schema.decodeUnknownResult(Prompts.FromJson)(raw);

    return Result.isSuccess(decoded) ? decoded.success : undefined;
  });

/** Read every prompt under a store root, or undefined when the root is absent. */
const readPrompts = (
  root: string,
): Effect.Effect<
  ReadonlyArray<Prompts.Prompt> | undefined,
  never,
  FileSystem.FileSystem | Path.Path
> =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const entries = yield* fs.readDirectory(root).pipe(Effect.orElseSucceed(() => undefined));

    if (entries === undefined) return undefined;

    const files = entries.filter((entry) => entry.endsWith('.json')).toSorted();

    const prompts = yield* Effect.forEach(files, (file) => readPrompt(root, file), {
      concurrency: 'unbounded',
    });

    return prompts.filter((prompt): prompt is Prompts.Prompt => prompt !== undefined);
  });

const loadPrompts = (
  directory: string,
): Effect.Effect<ReadonlyArray<Prompts.Prompt>, never, FileSystem.FileSystem | Path.Path> =>
  Effect.gen(function* () {
    const path = yield* Path.Path;
    const current = yield* readPrompts(path.join(directory, ...PROMPTS_DIR));

    if (current !== undefined) return current;

    return (yield* readPrompts(path.join(directory, ...LEGACY_PROMPTS_DIR))) ?? [];
  });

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
      loadItems: (directory) =>
        loadPrompts(directory).pipe(Effect.provide(PlatformLive), Effect.runPromise),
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
