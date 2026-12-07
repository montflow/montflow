import type { TuiPlugin } from '@montflow/opencode';
import { NodeServices } from '@effect/platform-node';
import { Effect, FileSystem, Option, Path } from 'effect';
import { registerPicker } from '@montflow/opencode/tui';
import { ID, COMMAND_NAME } from './server.js';

/** Skills directory segments. */
const SKILLS_DIR = ['.agents', 'skills'] as const;

/**
 * Skill names under the workspace's skills directory. A missing directory lists as empty.
 * Symbolic links are skipped, matching `Dirent.isDirectory()` / `Dirent.isFile()`, which do not follow links.
 */
export const listSkills = (
  directory: string,
): Effect.Effect<ReadonlyArray<string>, never, FileSystem.FileSystem | Path.Path> =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const root = path.join(directory, ...SKILLS_DIR);

    const entries = yield* fs
      .readDirectory(root)
      .pipe(Effect.orElseSucceed((): ReadonlyArray<string> => []));

    const skills: string[] = [];

    for (const entry of entries) {
      const entryPath = path.join(root, entry);

      const isLink = yield* fs.readLink(entryPath).pipe(
        Effect.as(true),
        Effect.orElseSucceed(() => false),
      );

      if (isLink) continue;

      const info = yield* fs.stat(entryPath).pipe(Effect.option);

      if (Option.isNone(info)) continue;

      if (info.value.type === 'Directory') {
        skills.push(entry);
      } else if (info.value.type === 'File' && entry.endsWith('.md')) {
        skills.push(entry.replace(/\.md$/, ''));
      }
    }

    return skills.toSorted();
  });

const loadSkills = (directory: string): Promise<ReadonlyArray<string>> =>
  listSkills(directory).pipe(Effect.provide(NodeServices.layer), Effect.runPromise);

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
