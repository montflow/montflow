import { Data, Effect, FileSystem, Path, Stream } from 'effect';
import { ChildProcess, ChildProcessSpawner } from 'effect/process';

export const CHUNK_LINES = 200;

export interface LineRange {
  readonly start: number;
  readonly end: number;
}

export interface FileTarget {
  readonly path: string;
  readonly changedLines?: ReadonlyArray<LineRange> | undefined;
}

export interface FileChunk {
  readonly path: string;
  readonly startLine: number;
  readonly endLine: number;
  readonly content: string;
}

export interface ResolveTargetsOptions {
  readonly base?: string | undefined;
  readonly exclude?: ReadonlyArray<string> | undefined;
}

export class TargetError extends Data.TaggedError('TargetError')<{
  readonly message: string;
  readonly fix?: string | undefined;
}> {}

const SKIPPED_DIRS: ReadonlySet<string> = new Set([
  'node_modules',
  '.git',
  'dist',
  'build',
  '.next',
  '.turbo',
  'coverage',
  '.venv',
  'vendor',
  'target',
]);

const SKIPPED_LOCKFILES: ReadonlySet<string> = new Set([
  'bun.lock',
  'bun.lockb',
  'package-lock.json',
  'yarn.lock',
  'pnpm-lock.yaml',
  'Cargo.lock',
  'poetry.lock',
  'Gemfile.lock',
  'flake.lock',
]);

const BINARY_EXTENSIONS: ReadonlySet<string> = new Set([
  '.png',
  '.jpg',
  '.jpeg',
  '.gif',
  '.webp',
  '.ico',
  '.pdf',
  '.zip',
  '.tar',
  '.gz',
  '.wasm',
  '.ttf',
  '.woff',
  '.woff2',
  '.mp4',
  '.mov',
  '.exe',
  '.dll',
  '.so',
  '.dylib',
]);

const BINARY_SAMPLE_BYTES = 8192;

const encoder = new TextEncoder();

const collectText = (stream: Stream.Stream<Uint8Array, unknown>) =>
  stream.pipe(Stream.decodeText(), Stream.mkString);

const runGit = (
  cwd: string,
  args: ReadonlyArray<string>,
  stdin?: string,
): Effect.Effect<
  { readonly stdout: string; readonly stderr: string; readonly exitCode: number },
  TargetError,
  ChildProcessSpawner.ChildProcessSpawner
> =>
  Effect.gen(function* () {
    const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;

    const command = ChildProcess.make('git', ['-c', 'core.quotepath=false', ...args], {
      cwd,
      stdin: stdin === undefined ? 'ignore' : 'pipe',
      stdout: 'pipe',
      stderr: 'pipe',
    });

    return yield* spawner.spawn(command).pipe(
      Effect.flatMap((handle) => {
        const writeStdin =
          stdin === undefined
            ? Effect.void
            : Stream.run(Stream.make(encoder.encode(stdin)), handle.stdin);

        return Effect.all(
          [writeStdin, collectText(handle.stdout), collectText(handle.stderr), handle.exitCode],
          { concurrency: 'unbounded' },
        );
      }),
      Effect.scoped,
      Effect.map(([, stdout, stderr, exitCode]) => ({
        stdout,
        stderr,
        exitCode: Number(exitCode),
      })),
      Effect.mapError(
        (cause) =>
          new TargetError({
            message: `Failed to run git ${args.join(' ')}: ${cause instanceof Error ? cause.message : String(cause)}`,
          }),
      ),
    );
  });

const normalizeRelPath = (relPath: string): string => relPath.replaceAll('\\', '/');

const isSkippedByPath = (relPath: string): boolean => {
  const normalized = normalizeRelPath(relPath);
  const segments = normalized.split('/');
  const basename = segments[segments.length - 1] ?? '';

  for (let i = 0; i < segments.length - 1; i++) {
    if (SKIPPED_DIRS.has(segments[i]!)) return true;
  }

  if (SKIPPED_DIRS.has(basename)) return true;

  if (SKIPPED_LOCKFILES.has(basename)) return true;

  if (basename === '.env' || basename.startsWith('.env.')) return true;

  if (
    /\.generated\./u.test(basename) ||
    basename.endsWith('.min.js') ||
    basename.endsWith('.min.css') ||
    basename.endsWith('.map')
  ) {
    return true;
  }

  const dot = basename.lastIndexOf('.');

  if (dot > 0) {
    const ext = basename.slice(dot).toLowerCase();

    if (BINARY_EXTENSIONS.has(ext)) return true;
  }

  return false;
};

const escapeRegex = (value: string): string => value.replace(/[.+^${}()|[\]\\]/gu, '\\$&');

const globToRegex = (pattern: string): RegExp => {
  const normalized = normalizeRelPath(pattern.trim());
  let regex = '^';
  let i = 0;

  while (i < normalized.length) {
    const ch = normalized[i]!;

    if (ch === '*') {
      if (normalized[i + 1] === '*') {
        if (normalized[i + 2] === '/') {
          regex += '(?:.*/)?';
          i += 3;
        } else {
          regex += '.*';
          i += 2;
        }
      } else {
        regex += '[^/]*';
        i += 1;
      }
    } else if (ch === '?') {
      regex += '[^/]';
      i += 1;
    } else if (ch === '{') {
      const close = normalized.indexOf('}', i + 1);

      if (close > i + 1) {
        const alternatives = normalized
          .slice(i + 1, close)
          .split(',')
          .map(escapeRegex);

        regex += `(?:${alternatives.join('|')})`;
        i = close + 1;
      } else {
        regex += escapeRegex(ch);
        i += 1;
      }
    } else {
      regex += escapeRegex(ch);
      i += 1;
    }
  }

  regex += '$';

  return new RegExp(regex, 'u');
};

const compileExcludes = (patterns?: ReadonlyArray<string>): ReadonlyArray<RegExp> =>
  (patterns ?? []).filter((pattern) => pattern.trim().length > 0).map(globToRegex);

const matchesAnyGlob = (relPath: string, patterns: ReadonlyArray<RegExp>): boolean => {
  if (patterns.length === 0) return false;
  const normalized = normalizeRelPath(relPath);

  return patterns.some((regex) => regex.test(normalized));
};

const isBinaryContent = (bytes: Uint8Array): boolean => {
  const limit = Math.min(bytes.length, BINARY_SAMPLE_BYTES);

  for (let i = 0; i < limit; i++) {
    if (bytes[i] === 0) return true;
  }

  return false;
};

const isGitRepo = (
  root: string,
): Effect.Effect<boolean, never, ChildProcessSpawner.ChildProcessSpawner> =>
  runGit(root, ['rev-parse', '--is-inside-work-tree']).pipe(
    Effect.map((result) => result.exitCode === 0 && result.stdout.trim() === 'true'),
    Effect.orElseSucceed(() => false),
  );

const gitIgnoredSet = (
  root: string,
  relPaths: ReadonlyArray<string>,
): Effect.Effect<ReadonlySet<string>, never, ChildProcessSpawner.ChildProcessSpawner> =>
  Effect.gen(function* () {
    if (relPaths.length === 0) return new Set<string>();
    const stdin = `${relPaths.join('\0')}\0`;

    const result = yield* runGit(root, ['check-ignore', '--stdin', '-z'], stdin).pipe(
      Effect.orElseSucceed(() => ({ stdout: '', stderr: '', exitCode: 1 })),
    );

    if (result.exitCode !== 0 && result.exitCode !== 1) return new Set<string>();

    const ignored = new Set<string>();

    for (const entry of result.stdout.split('\0')) {
      if (entry.length > 0) ignored.add(normalizeRelPath(entry));
    }

    return ignored;
  });

export const parseDiffChangedLines = (
  diffOutput: string,
): ReadonlyMap<string, ReadonlyArray<LineRange>> => {
  const files = new Map<string, LineRange[]>();
  let currentFile: string | undefined;

  for (const line of diffOutput.split(/\r?\n/u)) {
    if (line.startsWith('+++ ')) {
      const target = line.slice(4).trim();

      if (target === '/dev/null') {
        currentFile = undefined;
      } else if (target.startsWith('b/')) {
        currentFile = normalizeRelPath(target.slice(2));

        if (!files.has(currentFile)) {
          files.set(currentFile, []);
        }
      } else {
        currentFile = normalizeRelPath(target);

        if (!files.has(currentFile)) {
          files.set(currentFile, []);
        }
      }

      continue;
    }

    if (currentFile === undefined) continue;

    const hunk = /^@@ -\d+(?:,\d+)? \+(\d+)(?:,(\d+))? @@/u.exec(line);

    if (hunk === null) continue;

    const start = Number.parseInt(hunk[1]!, 10);
    const count = hunk[2] === undefined ? 1 : Number.parseInt(hunk[2], 10);

    if (count === 0) {
      if (start > 0) {
        files.get(currentFile)!.push({ start, end: start });
      }
    } else {
      files.get(currentFile)!.push({ start, end: start + count - 1 });
    }
  }

  return files;
};

const resolveBaseRef = (
  root: string,
  explicitBase?: string,
): Effect.Effect<string, TargetError, ChildProcessSpawner.ChildProcessSpawner> =>
  Effect.gen(function* () {
    if (explicitBase !== undefined && explicitBase.trim().length > 0) {
      return explicitBase.trim();
    }

    const symbolic = yield* runGit(root, [
      'symbolic-ref',
      '--quiet',
      '--short',
      'refs/remotes/origin/HEAD',
    ]);

    if (symbolic.exitCode === 0 && symbolic.stdout.trim().length > 0) {
      return symbolic.stdout.trim();
    }

    for (const candidate of ['origin/main', 'main', 'origin/master', 'master']) {
      const check = yield* runGit(root, ['rev-parse', '--verify', '--quiet', candidate]);

      if (check.exitCode === 0) return candidate;
    }

    return yield* new TargetError({
      message:
        'Could not determine a git base ref (tried origin/HEAD, origin/main, main, origin/master, master).',
      fix: 'Pass --base <ref> or specify explicit file paths.',
    });
  });

const collectExplicitFiles = (
  rootReal: string,
  inputs: ReadonlyArray<string>,
): Effect.Effect<ReadonlyArray<string>, TargetError, FileSystem.FileSystem | Path.Path> =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const seen = new Set<string>();
    const collected: string[] = [];

    const ensureInsideRoot = (candidate: string, display: string) =>
      Effect.gen(function* () {
        const real = yield* fs.realPath(candidate).pipe(
          Effect.mapError(
            () =>
              new TargetError({
                message: `Path "${display}" does not exist.`,
                fix: 'Pass existing file or directory paths inside the workspace.',
              }),
          ),
        );

        const rel = path.relative(rootReal, real);

        if (rel === '..' || rel.startsWith(`..${path.sep}`) || path.isAbsolute(rel)) {
          return yield* new TargetError({
            message: `Path "${display}" escapes workspace root.`,
            fix: 'Pass paths within the workspace root.',
          });
        }

        return { real, rel: normalizeRelPath(rel) };
      });

    const walk = (
      dirReal: string,
      dirRel: string,
    ): Effect.Effect<void, TargetError, FileSystem.FileSystem | Path.Path> =>
      Effect.gen(function* () {
        const entries = yield* fs.readDirectory(dirReal).pipe(
          Effect.map((list) => list.toSorted()),
          Effect.mapError(
            (cause) =>
              new TargetError({
                message: `Failed to read directory "${dirRel || '.'}": ${cause.message}`,
              }),
          ),
        );

        for (const entry of entries) {
          if (SKIPPED_DIRS.has(entry)) continue;

          const childAbs = path.join(dirReal, entry);
          const childRel = dirRel.length > 0 ? `${dirRel}/${entry}` : entry;
          const info = yield* fs.stat(childAbs).pipe(Effect.orElseSucceed(() => undefined));

          if (info === undefined) continue;

          if (info.type === 'Directory') {
            yield* walk(childAbs, childRel);
          } else if (info.type === 'File') {
            if (!seen.has(childRel)) {
              seen.add(childRel);
              collected.push(childRel);
            }
          }
        }
      });

    for (const rawInput of inputs) {
      const resolved = path.resolve(rootReal, rawInput);
      const { real, rel } = yield* ensureInsideRoot(resolved, rawInput);

      const info = yield* fs.stat(real).pipe(
        Effect.mapError(
          () =>
            new TargetError({
              message: `Path "${rawInput}" cannot be accessed.`,
            }),
        ),
      );

      if (info.type === 'Directory') {
        yield* walk(real, rel);
      } else if (info.type === 'File') {
        if (!seen.has(rel)) {
          seen.add(rel);
          collected.push(rel);
        }
      }
    }

    return collected.toSorted();
  });

const collectGitTargets = (
  root: string,
  base?: string,
): Effect.Effect<ReadonlyArray<FileTarget>, TargetError, ChildProcessSpawner.ChildProcessSpawner> =>
  Effect.gen(function* () {
    const inGit = yield* isGitRepo(root);

    if (!inGit) {
      return yield* new TargetError({
        message: 'Workspace is not a git repository and no paths were specified.',
        fix: 'Pass explicit file or directory paths to evaluate.',
      });
    }

    const baseRef = yield* resolveBaseRef(root, base);
    const mergeBaseResult = yield* runGit(root, ['merge-base', baseRef, 'HEAD']);

    const diffTarget =
      mergeBaseResult.exitCode === 0 && mergeBaseResult.stdout.trim().length > 0
        ? mergeBaseResult.stdout.trim()
        : baseRef;

    const diffResult = yield* runGit(root, ['diff', '-U0', '--diff-filter=ACMR', diffTarget]);

    if (diffResult.exitCode !== 0) {
      return yield* new TargetError({
        message: `git diff against "${diffTarget}" failed: ${diffResult.stderr.trim() || 'unknown error'}`,
        fix: 'Verify the --base ref exists or pass explicit paths.',
      });
    }

    const changedMap = parseDiffChangedLines(diffResult.stdout);
    const untrackedResult = yield* runGit(root, ['ls-files', '--others', '--exclude-standard']);

    const targetMap = new Map<string, FileTarget>();

    for (const [filePath, ranges] of changedMap.entries()) {
      targetMap.set(filePath, {
        path: filePath,
        changedLines: ranges,
      });
    }

    if (untrackedResult.exitCode === 0) {
      for (const rawLine of untrackedResult.stdout.split(/\r?\n/u)) {
        const rel = normalizeRelPath(rawLine.trim());

        if (rel.length === 0 || targetMap.has(rel)) continue;

        targetMap.set(rel, { path: rel, changedLines: undefined });
      }
    }

    return [...targetMap.values()].toSorted((a, b) =>
      a.path < b.path ? -1 : a.path > b.path ? 1 : 0,
    );
  });

export const resolveTargets = (
  root: string,
  paths: ReadonlyArray<string>,
  options: ResolveTargetsOptions = {},
): Effect.Effect<
  ReadonlyArray<FileTarget>,
  TargetError,
  FileSystem.FileSystem | Path.Path | ChildProcessSpawner.ChildProcessSpawner
> =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;

    const rootReal = yield* fs.realPath(root).pipe(
      Effect.mapError(
        () =>
          new TargetError({
            message: `Workspace root "${root}" does not exist.`,
          }),
      ),
    );

    const rawTargets: ReadonlyArray<FileTarget> =
      paths.length > 0
        ? (yield* collectExplicitFiles(rootReal, paths)).map((filePath) => ({
            path: filePath,
            changedLines: undefined,
          }))
        : yield* collectGitTargets(rootReal, options.base);

    const excludeRegexes = compileExcludes(options.exclude);

    const preFiltered = rawTargets.filter(
      (target) => !isSkippedByPath(target.path) && !matchesAnyGlob(target.path, excludeRegexes),
    );

    if (preFiltered.length === 0) return [];

    const inGit = yield* isGitRepo(rootReal);

    const ignored = inGit
      ? yield* gitIgnoredSet(
          rootReal,
          preFiltered.map((target) => target.path),
        )
      : new Set<string>();

    const kept: FileTarget[] = [];

    for (const target of preFiltered) {
      if (ignored.has(target.path)) continue;

      const fullPath = path.join(rootReal, target.path);
      const exists = yield* fs.exists(fullPath).pipe(Effect.orElseSucceed(() => false));

      if (!exists) continue;

      const bytes = yield* fs.readFile(fullPath).pipe(Effect.orElseSucceed(() => undefined));

      if (bytes === undefined || isBinaryContent(bytes)) continue;

      kept.push(target);
    }

    return kept;
  });

export const chunkFile = (
  filePath: string,
  text: string,
  changedLines?: ReadonlyArray<LineRange>,
): ReadonlyArray<FileChunk> => {
  if (text.length === 0) return [];

  const lines = text.split(/\r?\n/u);
  const chunks: FileChunk[] = [];

  for (let startIdx = 0; startIdx < lines.length; startIdx += CHUNK_LINES) {
    const endIdx = Math.min(startIdx + CHUNK_LINES, lines.length);
    const startLine = startIdx + 1;
    const endLine = endIdx;

    if (changedLines !== undefined) {
      const overlaps = changedLines.some(
        (range) => startLine <= range.end && endLine >= range.start,
      );

      if (!overlaps) continue;
    }

    chunks.push({
      path: filePath,
      startLine,
      endLine,
      content: lines.slice(startIdx, endIdx).join('\n'),
    });
  }

  return chunks;
};

export const loadTargetChunks = (
  root: string,
  targets: ReadonlyArray<FileTarget>,
): Effect.Effect<ReadonlyArray<FileChunk>, TargetError, FileSystem.FileSystem | Path.Path> =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const chunks: FileChunk[] = [];

    for (const target of targets) {
      const fullPath = path.join(root, target.path);

      const text = yield* fs.readFileString(fullPath).pipe(
        Effect.mapError(
          (cause) =>
            new TargetError({
              message: `Failed to read "${target.path}": ${cause.message}`,
            }),
        ),
      );

      chunks.push(...chunkFile(target.path, text, target.changedLines));
    }

    return chunks;
  });
