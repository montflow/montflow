import { Config, Effect, FileSystem, Path, Predicate, Schema } from 'effect';
import { ChildProcess } from 'effect/process';

/**
 * Set on the re-executed CLI to the package root it was started as. A CLI whose
 * own root matches runs in process; anything else it starts still re-executes.
 */
export const LOCAL_REEXEC_ENV = 'MF_LOCAL_REEXEC';

const Manifest = Schema.fromJsonString(
  Schema.Struct({
    bin: Schema.Union([Schema.String, Schema.Record(Schema.String, Schema.String)]),
  }),
);

/**
 * The nearest `node_modules/@montflow/cli` from `cwd` up to the Git root
 * (the first directory holding `.git`), or the filesystem root outside Git.
 */
const findLocalCli = (cwd: string) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    let dir = path.resolve(cwd);

    for (;;) {
      const candidate = path.join(dir, 'node_modules', '@montflow', 'cli');

      if (yield* fs.exists(path.join(candidate, 'package.json'))) return candidate;

      const parent = path.dirname(dir);

      if (parent === dir || (yield* fs.exists(path.join(dir, '.git')))) return undefined;
      dir = parent;
    }
  });

/**
 * Runs the repository's own `@montflow/cli` in place of this one, so a global
 * `mf` inside a repository runs the version its package.json pins. `update`
 * always runs here: it moves the pin, and a pinned CLI may predate it.
 * @param args - the arguments this CLI was started with
 * @param cwd - where to start looking for the local install
 * @param packageRoot - the root of the running CLI package
 * @returns the local CLI's exit code, or undefined to run in this process
 */
export const runLocalCli = (args: ReadonlyArray<string>, cwd: string, packageRoot: string) =>
  Effect.gen(function* () {
    if (args.find((arg) => arg !== '--no-update-check') === 'update') return undefined;

    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const reexecuted = yield* Config.String(LOCAL_REEXEC_ENV).pipe(Effect.orElseSucceed(() => ''));
    const self = yield* fs.realPath(packageRoot);

    if (reexecuted === self) return undefined;

    const local = yield* findLocalCli(cwd);

    if (local === undefined) return undefined;

    const target = yield* fs.realPath(local);

    if (target === self) return undefined;

    const { bin } = yield* Schema.decodeUnknownEffect(Manifest)(
      yield* fs.readFileString(path.join(local, 'package.json')),
    );

    const entry = Predicate.isString(bin) ? bin : bin['mf'];
    const script = entry === undefined ? undefined : path.resolve(local, entry);

    if (script === undefined || !(yield* fs.exists(script)))
      return yield* Effect.fail(
        new Error(
          `This repository pins @montflow/cli at ${local}, but its mf binary is missing. Run the package manager install in the repository root.`,
        ),
      );

    const child = yield* ChildProcess.make(process.execPath, [script, ...args], {
      stdin: 'inherit',
      stdout: 'inherit',
      stderr: 'inherit',
      env: { [LOCAL_REEXEC_ENV]: target },
      extendEnv: true,
    });

    return yield* child.exitCode;
  }).pipe(Effect.scoped);
