import { Context, Effect, FileSystem, Layer, Path, Schema } from 'effect';
import * as Extension from '../../modules/extension/index.js';
import * as Playbook from '../../modules/playbook/index.js';
import { MarkdownStore } from '../markdown-store/index.js';

/** Failure when the playbook store or one of its files cannot be read. */
export class StoreError extends Schema.TaggedError<StoreError>()('PlaybookStore.StoreError', {
  message: Schema.String,
}) {}

/** One playbook file, undecoded. */
export type RawEntry = Extension.RawEntry;

const make = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;

  const read = (root: string, dir: ReadonlyArray<string>) =>
    MarkdownStore.readEntries(fs, path, path.join(root, ...dir), Playbook.FILE).pipe(
      Effect.mapError((message) => new StoreError({ message })),
    );

  /**
   * Every directory in the shipped store,
   * `<root>/.agents/@montflow/playbooks`, undecoded and name-sorted (skipping
   * the reserved `extensions` directory), so `verify` can report a corrupt
   * file instead of missing it. A missing store is an empty list.
   * @param root - workspace root
   * @returns every shipped entry's name and raw contents
   */
  const readAllRaw = Effect.fn('PlaybookStore.readAllRaw')(function* (root: string) {
    return yield* read(root, Playbook.STORE_DIR);
  });

  /**
   * Every directory in the repo's extension store,
   * `<root>/.agents/@montflow/playbooks/extensions`, read the same way as the
   * shipped store.
   * @param root - workspace root
   * @returns every extension entry's name and raw contents
   */
  const readExtensionsRaw = Effect.fn('PlaybookStore.readExtensionsRaw')(function* (root: string) {
    return yield* read(root, Playbook.EXTENSION_DIR);
  });

  /**
   * What a reader sees: each extension over the shipped entry of its name.
   * @param root - workspace root
   * @returns the resolved entries, name-sorted, and the extensions that did not resolve
   */
  const resolve = Effect.fn('PlaybookStore.resolve')(function* (root: string) {
    const [shipped, extensions] = yield* Effect.all([readAllRaw(root), readExtensionsRaw(root)]);

    return Extension.resolve(shipped, extensions, Playbook.KIND);
  });

  const readDir = (dir: string) => fs.readDirectory(dir).pipe(Effect.orElseSucceed(() => []));

  const scriptFiles = (dir: string): Effect.Effect<ReadonlyArray<string>> =>
    Effect.gen(function* () {
      const entries = yield* readDir(dir);

      const children = yield* Effect.forEach(
        entries.filter((entry) => entry !== 'node_modules'),
        Effect.fnUntraced(function* (entry) {
          const child = path.join(dir, entry);

          const type = yield* fs.stat(child).pipe(
            Effect.map((info) => info.type),
            Effect.orElseSucceed(() => undefined),
          );

          if (type === 'File') return [child];

          if (type !== 'Directory') return [];
          const isLink = yield* fs.readLink(child).pipe(Effect.isSuccess);

          return isLink ? [] : yield* scriptFiles(child);
        }),
      );

      return children.flat();
    });

  const installedScripts = Effect.fn('PlaybookStore.installedScripts')(function* (root: string) {
    const dir = path.join(root, ...Playbook.SKILLS_DIR);
    const skills = yield* readDir(dir);

    const files = yield* Effect.forEach(skills, (skill) =>
      scriptFiles(path.join(dir, skill, 'scripts')),
    );

    return new Set(files.flat().map((file) => path.relative(root, file).split(path.sep).join('/')));
  });

  /**
   * Gather installed references under `root`. Principles are checked lazily:
   * if neither `.agents/@montflow/principles` nor
   * `.agents/@montflow/principles/extensions` exists on disk, `principles` is
   * returned as `undefined` so `verify` warns instead of failing.
   */
  const references = Effect.fn('PlaybookStore.references')(function* (root: string) {
    const under = (dirs: ReadonlyArray<ReadonlyArray<string>>, file: string) =>
      MarkdownStore.entryNames(
        fs,
        path,
        dirs.map((dir) => path.join(root, ...dir)),
        file,
      );

    const dirExists = (dir: ReadonlyArray<string>) =>
      fs.exists(path.join(root, ...dir)).pipe(Effect.orElseSucceed(() => false));

    const [skills, principlesExist, principleExtensionsExist, playbooks, scripts] =
      yield* Effect.all([
        under([Playbook.SKILLS_DIR], Playbook.SKILL_FILE),
        dirExists(Playbook.PRINCIPLES_DIR),
        dirExists(Playbook.PRINCIPLE_EXTENSION_DIR),
        under([Playbook.STORE_DIR, Playbook.EXTENSION_DIR], Playbook.FILE),
        installedScripts(root),
      ]);

    const principles =
      principlesExist || principleExtensionsExist
        ? yield* under(
            [Playbook.PRINCIPLES_DIR, Playbook.PRINCIPLE_EXTENSION_DIR],
            Playbook.PRINCIPLE_FILE,
          )
        : undefined;

    const resolved: Playbook.References = { root, skills, principles, playbooks, scripts };

    return resolved;
  });

  /**
   * Write one extension's PLAYBOOK.md through a temp file in its directory, so
   * a reader never sees a partial file. Unchanged bytes are left alone.
   * @param root - workspace root
   * @param name - the extension directory slug, already verified
   * @param text - the document to write
   * @param mode - `create` fails when the file already exists; `modify` replaces it
   */
  const writeExtension = Effect.fn('PlaybookStore.writeExtension')(
    function* (root: string, name: string, text: string, mode: 'create' | 'modify') {
      const dir = path.join(root, ...Playbook.EXTENSION_DIR, name);
      const file = path.join(dir, Playbook.FILE);
      const before = yield* fs.readFileString(file).pipe(Effect.orElseSucceed(() => undefined));

      if (before === text) return;

      yield* fs.makeDirectory(dir, { recursive: true });
      const temporary = yield* fs.makeTempFileScoped({ directory: dir, prefix: '.playbook-' });
      yield* fs.writeFileString(temporary, text);

      if (mode === 'create') yield* fs.link(temporary, file);
      else yield* fs.rename(temporary, file);
    },
    Effect.scoped,
    Effect.mapError((cause) => new StoreError({ message: cause.message })),
  );

  return { readAllRaw, readExtensionsRaw, resolve, references, writeExtension } as const;
});

export const Id = '@montflow/PlaybookStore';

export type Id = typeof Id;

export type Impl = Effect.Success<typeof make>;

export class PlaybookStore extends Context.Service<PlaybookStore, Impl>()(Id) {}

export const Default = Layer.effect(PlaybookStore, make);
