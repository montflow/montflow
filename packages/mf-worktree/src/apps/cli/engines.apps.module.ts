import { Data, Effect, FileSystem, Option, Path, Predicate, Schema, Stream } from 'effect';
import { ChildProcess, ChildProcessSpawner } from 'effect/process';
import { CONFIG_FILE, readConfig as readRepoConfig } from '@montflow/cli';
import * as Codex from '../../modules/codex/index.js';
import * as Config from '../../modules/config/index.js';
import * as Glob from '../../modules/glob/index.js';
import * as Layout from '../../modules/layout/index.js';
import * as Postinstall from '../../modules/postinstall/index.js';

/**
 * Headless engines for `mf worktree`: structured arguments in, rows out, failures as a
 * `WorktreeError` carrying the fix line. No argv and no output, so the CLI is the only front end.
 */

export const GUARD_ENV = 'MF_WORKTREE_SNATCH_ACTIVE';

const FIX_LINE = 'mf worktree verify';

/** A failed step, with the one command that fixes or inspects it. */
export class WorktreeError extends Data.TaggedError('WorktreeError')<{
  readonly message: string;
  readonly fix: string;
}> {}

export type Services = FileSystem.FileSystem | Path.Path | ChildProcessSpawner.ChildProcessSpawner;

/** One snatch action: a copy, a setup step, a trust write, or a skip. */
export interface SnatchRow {
  readonly step: string;
  readonly target: string;
  readonly outcome: string;
  readonly detail: string;
}

/** One verify or doctor finding. `status` is ok, missing, invalid, or fixed. */
export interface CheckRow {
  readonly check: string;
  readonly status: string;
  readonly target: string;
  readonly detail: string;
}

export interface SnatchOptions {
  /** Directory the command runs in: any worktree of the repository. */
  readonly cwd: string;
  /** The user's home directory, for the harness trust config. */
  readonly home: string | undefined;
  readonly nested: boolean;
}

const RawObject = Schema.fromJsonString(Schema.Record(Schema.String, Schema.Unknown));

const PrettyObject = Schema.fromJsonString(Schema.Record(Schema.String, Schema.Unknown), {
  space: 2,
});

const isStringList = Schema.is(Schema.Array(Schema.String));

const ScriptsOf = Schema.fromJsonString(
  Schema.Struct({
    scripts: Schema.optionalKey(Schema.Record(Schema.String, Schema.String)),
  }),
);

const ProjectsOf = Schema.fromJsonString(
  Schema.Struct({
    projects: Schema.optionalKey(
      Schema.Record(Schema.String, Schema.Record(Schema.String, Schema.Unknown)),
    ),
  }),
);

const textOf = (cause: unknown): string => {
  if (Predicate.isError(cause)) return cause.message;

  if (Predicate.hasProperty(cause, 'message')) return String(cause.message);

  return String(cause);
};

const tail = (text: string): string => text.trim().split('\n').slice(-20).join('\n');

const io = <A, R>(
  effect: Effect.Effect<A, unknown, R>,
  fix: string,
): Effect.Effect<A, WorktreeError, R> =>
  effect.pipe(Effect.mapError((cause) => new WorktreeError({ message: textOf(cause), fix })));

const decodeFile = <A, I, RD>(
  codec: Schema.Codec<A, I, never, RD>,
  file: string,
  text: string,
): Effect.Effect<A, WorktreeError, RD> =>
  Schema.decodeUnknownEffect(codec)(text).pipe(
    Effect.mapError(
      (error) => new WorktreeError({ message: `${file}: ${error.message}`, fix: FIX_LINE }),
    ),
  );

const collectText = (stream: Stream.Stream<Uint8Array, unknown>) =>
  stream.pipe(Stream.decodeText(), Stream.mkString);

interface Captured {
  readonly stdout: string;
  readonly stderr: string;
  readonly exitCode: number;
}

const capture = (
  command: string,
  args: ReadonlyArray<string>,
  options: { readonly cwd: string; readonly env?: Record<string, string> | undefined },
): Effect.Effect<Captured, unknown, ChildProcessSpawner.ChildProcessSpawner> =>
  Effect.gen(function* () {
    const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;

    return yield* spawner
      .spawn(
        ChildProcess.make(command, args, {
          cwd: options.cwd,
          env: options.env,
          extendEnv: true,
        }),
      )
      .pipe(
        Effect.flatMap((handle) =>
          Effect.all([collectText(handle.stdout), collectText(handle.stderr), handle.exitCode], {
            concurrency: 'unbounded',
          }),
        ),
        Effect.scoped,
        Effect.map(([stdout, stderr, exitCode]) => ({ stdout, stderr, exitCode })),
      );
  });

const git = (
  cwd: string,
  args: ReadonlyArray<string>,
): Effect.Effect<string, WorktreeError, ChildProcessSpawner.ChildProcessSpawner> =>
  io(capture('git', args, { cwd }), FIX_LINE).pipe(
    Effect.flatMap((result) => {
      if (result.exitCode === 0) return Effect.succeed(result.stdout);

      return Effect.fail(
        new WorktreeError({
          message: `git ${args.join(' ')} exited ${result.exitCode}: ${tail(result.stderr)}`,
          fix: `git -C ${cwd} ${args.join(' ')}`,
        }),
      );
    }),
  );

const walkFiles = (
  root: string,
  rel: string,
): Effect.Effect<ReadonlyArray<string>, never, FileSystem.FileSystem | Path.Path> =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;

    const names = yield* fs
      .readDirectory(path.join(root, rel))
      .pipe(Effect.orElseSucceed((): ReadonlyArray<string> => []));

    const found: Array<string> = [];

    for (const name of names) {
      if (Config.SKIP_DIRS.has(name)) continue;

      const child = rel === '' ? name : `${rel}/${name}`;

      const info = yield* fs
        .stat(path.join(root, child))
        .pipe(Effect.orElseSucceed(() => undefined));

      if (info === undefined) continue;

      if (info.type === 'Directory') {
        const nested = yield* walkFiles(root, child);

        found.push(...nested);
      } else if (info.type === 'File') {
        found.push(child);
      }
    }

    return found;
  });

const expandGlob = (
  root: string,
  pattern: string,
): Effect.Effect<ReadonlyArray<string>, never, FileSystem.FileSystem | Path.Path> =>
  Effect.gen(function* () {
    const matcher = Glob.globToRegExp(pattern);
    const files = yield* walkFiles(root, '');

    return files.filter((file) => matcher.test(file));
  });

const configError = (message: string) => new WorktreeError({ message, fix: `edit ${CONFIG_FILE}` });

/** The `worktree` slice of the repo's config, undefined when it declares none. */
const readConfig = (
  root: string,
): Effect.Effect<
  Config.WorktreeConfig | undefined,
  WorktreeError,
  FileSystem.FileSystem | Path.Path
> =>
  Effect.gen(function* () {
    const { worktree } = yield* readRepoConfig(root).pipe(
      Effect.mapError((error) => configError(error.message)),
    );

    const problem = worktree === undefined ? undefined : Config.copyProblem(worktree);

    if (problem !== undefined) return yield* configError(`${CONFIG_FILE}: ${problem}`);

    return worktree;
  });

const copyOne = (
  main: string,
  top: string,
  rel: string,
): Effect.Effect<SnatchRow, WorktreeError, FileSystem.FileSystem | Path.Path> =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const source = path.join(main, rel);
    const dest = path.join(top, rel);

    const row = (outcome: string, detail: string): SnatchRow => ({
      step: 'copy',
      target: rel,
      outcome,
      detail,
    });

    if (!(yield* io(fs.exists(source), FIX_LINE))) {
      return row('absent', 'not in the main worktree');
    }

    const info = yield* io(fs.stat(source), FIX_LINE);

    if (info.type !== 'File') return row('skipped', 'not a file');

    if (yield* io(fs.exists(dest), FIX_LINE)) return row('kept', 'already present');

    yield* io(fs.makeDirectory(path.dirname(dest), { recursive: true }), FIX_LINE);
    yield* io(fs.copyFile(source, dest), FIX_LINE);

    return row('copied', 'from the main worktree');
  });

/**
 * Mark the worktree as trusted in Claude Code's `~/.claude.json`, so a new agent does not stop on
 * the folder-trust dialog.
 */
const trustClaude = (
  top: string,
  home: string | undefined,
): Effect.Effect<SnatchRow, WorktreeError, FileSystem.FileSystem | Path.Path> =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;

    const row = (outcome: string, detail: string): SnatchRow => ({
      step: 'trust',
      target: top,
      outcome,
      detail,
    });

    if (home === undefined) return row('skipped', 'no home directory');

    const file = path.join(home, '.claude.json');

    if (!(yield* io(fs.exists(file), FIX_LINE))) return row('skipped', 'no ~/.claude.json');

    const text = yield* io(fs.readFileString(file), FIX_LINE);
    const whole = yield* Schema.decodeUnknownEffect(RawObject)(text).pipe(Effect.option);
    const parsed = yield* Schema.decodeUnknownEffect(ProjectsOf)(text).pipe(Effect.option);

    if (Option.isNone(whole) || Option.isNone(parsed)) {
      return row('skipped', '~/.claude.json is not the expected JSON shape');
    }

    const projects = parsed.value.projects ?? {};
    const entry = projects[top];

    if (entry?.hasTrustDialogAccepted === true) return row('kept', 'already trusted');

    const next = {
      ...whole.value,
      projects: { ...projects, [top]: { ...entry, hasTrustDialogAccepted: true } },
    };

    const encoded = yield* Schema.encodeUnknownEffect(PrettyObject)(next).pipe(
      Effect.mapError((error) => new WorktreeError({ message: error.message, fix: FIX_LINE })),
    );

    yield* io(fs.writeFileString(file, `${encoded}\n`), FIX_LINE);

    return row('trusted', 'Claude Code folder trust set for this worktree');
  });

/** Mark the worktree trusted in Codex's `~/.codex/config.toml`, so a new Codex run does not stop on the trust prompt. */
const trustCodex = (
  top: string,
  home: string | undefined,
): Effect.Effect<SnatchRow, WorktreeError, FileSystem.FileSystem | Path.Path> =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;

    const row = (outcome: string, detail: string): SnatchRow => ({
      step: 'trust',
      target: top,
      outcome,
      detail,
    });

    if (home === undefined) return row('skipped', 'no home directory');

    const file = path.join(home, '.codex', 'config.toml');

    if (!(yield* io(fs.exists(file), FIX_LINE))) return row('skipped', 'no ~/.codex/config.toml');

    const text = yield* io(fs.readFileString(file), FIX_LINE);
    const next = Codex.withCodexTrust(text, top);

    if (next === undefined) return row('kept', 'Codex folder trust already set');

    yield* io(fs.writeFileString(file, next), FIX_LINE);

    return row('trusted', 'Codex folder trust set for this worktree');
  });

const trustAntigravity = (
  top: string,
  home: string | undefined,
): Effect.Effect<SnatchRow, WorktreeError, FileSystem.FileSystem | Path.Path> =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;

    const row = (outcome: string, detail: string): SnatchRow => ({
      step: 'trust',
      target: top,
      outcome,
      detail,
    });

    if (home === undefined) return row('skipped', 'no home directory');

    const relativeFile = '.gemini/antigravity-cli/settings.json';
    const file = path.join(home, relativeFile);

    if (!(yield* io(fs.exists(file), FIX_LINE))) return row('skipped', `no ~/${relativeFile}`);

    const text = yield* io(fs.readFileString(file), FIX_LINE);
    const parsed = yield* Schema.decodeUnknownEffect(RawObject)(text).pipe(Effect.option);

    if (Option.isNone(parsed)) return row('skipped', `~/${relativeFile} is not a JSON object`);

    const previous = parsed.value['trustedWorkspaces'];
    const trustedWorkspaces = previous === undefined ? [] : previous;

    if (!isStringList(trustedWorkspaces)) {
      return row('skipped', `~/${relativeFile} has an invalid trustedWorkspaces list`);
    }

    if (trustedWorkspaces.includes(top)) return row('kept', 'Antigravity folder trust already set');

    const next = { ...parsed.value, trustedWorkspaces: [...trustedWorkspaces, top] };
    const encoded = yield* io(Schema.encodeUnknownEffect(PrettyObject)(next), FIX_LINE);
    yield* io(fs.writeFileString(file, `${encoded}\n`), FIX_LINE);

    return row('trusted', 'Antigravity folder trust set for this worktree');
  });

/**
 * Hydrate a worktree from the main worktree: copy the declared git-ignored files, run
 * the environment bootstrap, and mark it trusted for Claude Code, Codex, and Antigravity.
 * The main worktree itself is a no-op. A failed bootstrap step stops the run.
 * @param options - where to run, the home directory, and whether this run is nested
 * @returns one row per action, in the order taken
 */
export const snatch = (
  options: SnatchOptions,
): Effect.Effect<ReadonlyArray<SnatchRow>, WorktreeError, Services> =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;

    if (options.nested) {
      return [
        {
          step: 'skip',
          target: options.cwd,
          outcome: 'skipped',
          detail: `${GUARD_ENV} is set; nested snatch does nothing`,
        },
      ];
    }

    const top = (yield* git(options.cwd, ['rev-parse', '--show-toplevel'])).trim();
    const main = Layout.mainWorktree(yield* git(options.cwd, ['worktree', 'list', '--porcelain']));

    if (main === undefined) {
      return yield* new WorktreeError({
        message: 'git lists no main worktree',
        fix: 'git worktree list',
      });
    }

    if (top === main) {
      return [
        {
          step: 'skip',
          target: top,
          outcome: 'skipped',
          detail: 'main worktree; nothing to snatch',
        },
      ];
    }

    const config = (yield* readConfig(top)) ?? {};
    const rows: Array<SnatchRow> = [];
    const declared = [...new Set(config.copy ?? [])];

    for (const pattern of declared) {
      if (!Glob.isGlob(pattern)) {
        rows.push(yield* copyOne(main, top, pattern));

        continue;
      }

      const matches = yield* expandGlob(main, pattern);

      if (matches.length === 0) {
        rows.push({
          step: 'copy',
          target: pattern,
          outcome: 'absent',
          detail: 'no matching files in the main worktree',
        });
      }

      for (const rel of matches) rows.push(yield* copyOne(main, top, rel));
    }

    if (yield* io(fs.exists(path.join(top, '.envrc')), FIX_LINE)) {
      const direnv = yield* io(
        capture('direnv', ['allow'], { cwd: top }),
        `cd ${top} && direnv allow`,
      );

      if (direnv.exitCode !== 0) {
        return yield* new WorktreeError({
          message: `direnv allow exited ${direnv.exitCode}: ${tail(direnv.stderr)}`,
          fix: `cd ${top} && direnv allow`,
        });
      }

      rows.push({ step: 'setup', target: 'direnv allow', outcome: 'ran', detail: '.envrc' });
    }

    for (const argv of config.setup ?? []) {
      const [command, ...args] = argv;
      const line = argv.join(' ');

      const result = yield* io(
        capture(command, args, { cwd: top, env: { [GUARD_ENV]: '1' } }),
        `cd ${top} && ${line}`,
      );

      if (result.exitCode !== 0) {
        return yield* new WorktreeError({
          message: `setup step \`${line}\` exited ${result.exitCode}: ${tail(result.stderr)}`,
          fix: `cd ${top} && ${line}`,
        });
      }

      rows.push({ step: 'setup', target: line, outcome: 'ran', detail: 'repo-declared step' });
    }

    rows.push(yield* trustClaude(top, options.home));
    rows.push(yield* trustCodex(top, options.home));
    rows.push(yield* trustAntigravity(top, options.home));

    return rows;
  });

const readManifest = (root: string) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const file = path.join(root, 'package.json');
    const text = yield* io(fs.readFileString(file), FIX_LINE);
    const whole = yield* decodeFile(RawObject, 'package.json', text);
    const { scripts } = yield* decodeFile(ScriptsOf, 'package.json', text);

    return { file, whole, scripts };
  });

const checks = (root: string) =>
  Effect.gen(function* () {
    const manifest = yield* readManifest(root);
    const postinstall = manifest.scripts?.postinstall;
    const wired = Postinstall.runsSnatch(postinstall);

    const configRow = yield* readConfig(root).pipe(
      Effect.match({
        onFailure: (error): CheckRow => ({
          check: 'config',
          status: 'invalid',
          target: CONFIG_FILE,
          detail: error.message,
        }),
        onSuccess: (worktree): CheckRow => ({
          check: 'config',
          status: 'ok',
          target: CONFIG_FILE,
          detail: worktree === undefined ? 'no worktree key; nothing to copy or set up' : 'valid',
        }),
      }),
    );

    const postinstallRow: CheckRow = {
      check: 'postinstall',
      status: wired ? 'ok' : 'missing',
      target: 'package.json',
      detail: wired ? 'runs mf worktree snatch' : `add: ${Postinstall.SNATCH_COMMAND}`,
    };

    return { rows: [postinstallRow, configRow], postinstall, manifest };
  });

/**
 * Report the root `postinstall` and committed config without writing. Verify is `doctor --check`.
 * @param root - the repository root
 * @returns one row per check
 */
export const verify = (
  root: string,
): Effect.Effect<ReadonlyArray<CheckRow>, WorktreeError, FileSystem.FileSystem | Path.Path> =>
  checks(root).pipe(Effect.map((report) => report.rows));

/**
 * Wire `mf worktree snatch` into the root `postinstall`. Without `check`, a missing entry is
 * added and every other script is kept. With `check`, nothing is written.
 * @param root - the repository root
 * @param check - report drift without writing
 * @param localBin - use the package-manager-provided mf binary
 * @returns one row per check; a repaired entry reads `fixed`
 */
export const doctor = (
  root: string,
  check: boolean,
  localBin = false,
): Effect.Effect<ReadonlyArray<CheckRow>, WorktreeError, FileSystem.FileSystem | Path.Path> =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const report = yield* checks(root);
    const [postinstallRow, ...rest] = report.rows;

    if (postinstallRow === undefined || check || postinstallRow.status === 'ok') {
      return report.rows;
    }

    const manifest = yield* readManifest(root);

    const command = localBin ? 'mf worktree snatch' : Postinstall.SNATCH_COMMAND;

    const next = {
      ...manifest.whole,
      scripts: {
        ...manifest.scripts,
        postinstall: Postinstall.withSnatch(report.postinstall, command),
      },
    };

    const encoded = yield* Schema.encodeUnknownEffect(PrettyObject)(next).pipe(
      Effect.mapError((error) => new WorktreeError({ message: error.message, fix: FIX_LINE })),
    );

    yield* io(fs.writeFileString(manifest.file, `${encoded}\n`), FIX_LINE);

    return [
      {
        check: postinstallRow.check,
        status: 'fixed',
        target: postinstallRow.target,
        detail: command,
      },
      ...rest,
    ];
  });

/** Rows that fail a check: missing wiring or an invalid config. */
export const failing = (rows: ReadonlyArray<CheckRow>): ReadonlyArray<CheckRow> =>
  rows.filter((row) => row.status === 'missing' || row.status === 'invalid');
