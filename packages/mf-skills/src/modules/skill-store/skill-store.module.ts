import { Effect, FileSystem, Path } from 'effect';
import * as Skill from '../skill/index.js';

/** Platform services the file store reads and writes through. */
export type StoreServices = FileSystem.FileSystem | Path.Path;

/**
 * Absolute skills directory for a workspace root:
 * `<root>/.agents/skills`.
 * @param root - workspace root
 * @returns Effect resolving to the absolute skills directory
 */
export const skillsDir = (root: string): Effect.Effect<string, never, Path.Path> =>
  Effect.gen(function* () {
    const path = yield* Path.Path;

    return path.join(root, '.agents', 'skills');
  });

/** Absolute `SKILL.md` path for one skill directory. */
export const skillFilePath = (root: string, id: string): Effect.Effect<string, never, Path.Path> =>
  Effect.gen(function* () {
    const path = yield* Path.Path;

    return path.join(yield* skillsDir(root), id, 'SKILL.md');
  });

/** True when a path exists, never failing. */
const pathExists = (target: string): Effect.Effect<boolean, never, FileSystem.FileSystem> =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;

    return yield* fs.exists(target);
  }).pipe(Effect.orElseSucceed(() => false));

/** Raw `SKILL.md` text for one skill directory, failing when unreadable. */
const readSkillText = (root: string, id: string): Effect.Effect<string, unknown, StoreServices> =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;

    return yield* fs.readFileString(yield* skillFilePath(root, id));
  });

/** Reason text for a caught value. */
const reasonOf = (cause: unknown): string =>
  cause instanceof Error ? cause.message : String(cause);

/**
 * Directory names directly under the skills root. A missing directory
 * reads as empty, so listing never fails.
 * @param root - workspace root (skill store owner)
 * @returns Effect resolving to the sorted directory names
 */
export const names = (root: string): Effect.Effect<ReadonlyArray<string>, never, StoreServices> =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;

    // A missing directory lists as empty, never fails.
    return yield* fs.readDirectory(yield* skillsDir(root)).pipe(
      Effect.map((entries) => entries.toSorted()),
      Effect.orElseSucceed((): ReadonlyArray<string> => []),
    );
  });

/**
 * List stored skills for a workspace root, sorted by name. A missing
 * directory reads as empty and malformed files skip, so the list never
 * fails.
 * @param root - workspace root (skill store owner)
 * @returns Effect resolving to the stored skills
 */
export const list = (
  root: string,
): Effect.Effect<ReadonlyArray<Skill.Skill>, never, StoreServices> =>
  Effect.gen(function* () {
    const entries = yield* names(root);

    const skills = yield* Effect.forEach(entries, (entry) =>
      readSkillText(root, entry).pipe(
        Effect.match({ onFailure: (): string | undefined => undefined, onSuccess: (raw) => raw }),
        Effect.flatMap((raw) =>
          raw === undefined
            ? Effect.succeed(undefined)
            : Skill.decodeSkillFile(entry, raw).pipe(Effect.orElseSucceed(() => undefined)),
        ),
      ),
    );

    return skills
      .filter((skill): skill is Skill.Skill => skill !== undefined)
      .toSorted((a, b) => a.name.localeCompare(b.name));
  });

/**
 * Read one skill's raw `SKILL.md` file. The id is slug-validated so it
 * can never escape `.agents/skills/`.
 * @param root - workspace root (skill store owner)
 * @param id - skill directory slug
 * @returns Effect resolving to the raw file contents, failing on unknown ids
 */
export const readRaw = (root: string, id: string): Effect.Effect<string, string, StoreServices> => {
  if (!Skill.isValidName(id)) return Effect.fail(`Unknown skill '${id}'.`);

  return readSkillText(root, id).pipe(Effect.mapError(() => `Unknown skill '${id}'.`));
};

/**
 * Write a skill's `SKILL.md` file, creating the directory as needed.
 * @param root - workspace root (skill store owner)
 * @param skill - skill to persist
 * @returns Effect completing once written, failing on write errors
 */
export const save = (
  root: string,
  skill: Skill.Skill,
): Effect.Effect<void, string, StoreServices> =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const dir = path.join(yield* skillsDir(root), skill.id);
    const file = path.join(dir, 'SKILL.md');

    yield* fs.makeDirectory(dir, { recursive: true }).pipe(
      Effect.andThen(fs.writeFileString(file, Skill.encodeSkillFile(skill))),
      Effect.mapError((cause) => `Failed to write ${file}: ${reasonOf(cause)}`),
    );
  });

/**
 * Delete a skill's directory. The id is slug-validated so it can never
 * escape `.agents/skills/` (no path traversal). Fails on unknown ids.
 * @param root - workspace root (skill store owner)
 * @param id - skill directory slug
 * @returns Effect completing once removed, failing on unknown ids or write errors
 */
export const remove = (root: string, id: string): Effect.Effect<void, string, StoreServices> =>
  Effect.gen(function* () {
    if (!Skill.isValidName(id)) return yield* Effect.fail(`Unknown skill '${id}'.`);
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const dir = path.join(yield* skillsDir(root), id);

    if (!(yield* pathExists(path.join(dir, 'SKILL.md')))) {
      return yield* Effect.fail(`Unknown skill '${id}'.`);
    }

    yield* fs
      .remove(dir, { recursive: true })
      .pipe(Effect.mapError((cause) => `Failed to delete ${dir}: ${reasonOf(cause)}`));
  });
