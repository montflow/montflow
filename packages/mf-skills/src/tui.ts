// oxlint-disable-next-line montflow/no-node-platform-imports -- this TUI entry is the composition root for its plugin store.
import { readdir } from 'node:fs/promises';
// oxlint-disable-next-line montflow/no-node-platform-imports -- the TUI entry resolves its store path during host setup.
import path from 'node:path';
import type { TuiPlugin } from '@montflow/opencode';
import { Effect } from 'effect';
import { registerPicker } from '@montflow/opencode/tui';
import { ID, COMMAND_NAME } from './server.js';

/** Skills directory segments. */
const SKILLS_DIR = ['.agents', 'skills'] as const;

const loadSkills = (directory: string): Promise<ReadonlyArray<string>> => {
  const root = path.join(directory, ...SKILLS_DIR);

  const listing = Effect.tryPromise({
    try: () => readdir(root, { withFileTypes: true }),
    catch: (cause) => cause,
  }).pipe(
    Effect.orElseSucceed(() => []),
    Effect.map((entries) => {
      const skills: string[] = [];

      for (const entry of entries) {
        if (entry.isDirectory()) {
          skills.push(entry.name);
        } else if (entry.isFile() && entry.name.endsWith('.md')) {
          skills.push(entry.name.replace(/\.md$/, ''));
        }
      }

      return skills.toSorted();
    }),
  );

  return listing.pipe(Effect.runPromise);
};

export default {
  id: ID,
  setup: (context: any) => {
    registerPicker(context, {
      commandName: COMMAND_NAME,
      title: 'Skills',
      description: 'Pick a skill',
      group: 'Skills',
      loadItems: loadSkills,
      formatItem: (skill: string) => ({
        title: skill,
        value: skill,
      }),
      getInsertText: (skill: string) => skill,
      forwardNonListToServer: true,
    });

    return () => {};
  },
} satisfies TuiPlugin;
