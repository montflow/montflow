import { Effect, FileSystem, Path } from 'effect';
import * as Prompts from '../prompts/index.js';

/**
 * Resolve the skills installed under `<root>/.agents/skills`, so a pure prompt
 * verifier can resolve `skills:` names without owning any IO. Mirrors
 * `@montflow/profiles`' skill check for the shape of the resolution, but
 * only checks existence: a prompt's `skills:` list names what a run loads, and
 * this package has no skills engine to hold those skills to a standard.
 *
 * Returns undefined when the store does not exist (a package fixture or a
 * fresh clone), so the caller emits no finding rather than a false
 * "not installed" for every declared name.
 * @param root - workspace root owning `.agents/skills`
 * @returns Effect resolving to the resolution, or undefined when there is none
 */
export const resolveSkills = (
  root: string,
): Effect.Effect<Prompts.SkillResolution | undefined, never, FileSystem.FileSystem | Path.Path> =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const base = path.join(root, '.agents', 'skills');
    const entries = yield* fs.readDirectory(base).pipe(Effect.orElseSucceed(() => undefined));

    if (entries === undefined) return undefined;

    const installed = yield* Effect.forEach(
      entries,
      (name) => {
        const dir = path.join(base, name);

        // `readLink` succeeds only for a symbolic link. A link is never a
        // skill directory, matching `Dirent.isDirectory()` (which does not follow links).
        const isLink = fs.readLink(dir).pipe(
          Effect.as(true),
          Effect.orElseSucceed(() => false),
        );

        const isDirectory = fs.stat(dir).pipe(
          Effect.map((info) => info.type === 'Directory'),
          Effect.orElseSucceed(() => false),
        );

        const hasManifest = fs.stat(path.join(dir, 'SKILL.md')).pipe(
          Effect.as(true),
          Effect.orElseSucceed(() => false),
        );

        return Effect.all([isLink, isDirectory, hasManifest]).pipe(
          Effect.map(([link, directory, manifest]) =>
            !link && directory && manifest ? name : undefined,
          ),
        );
      },
      { concurrency: 'unbounded' },
    );

    const names = new Set(installed.filter((name): name is string => name !== undefined));

    return { root, names };
  });
