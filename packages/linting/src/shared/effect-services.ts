import type { ESTree, Scope, SourceCode } from '@oxlint/plugins';

const TEST_FILE = /\.(?:test|spec)\.[cm]?[jt]sx?$/u;

const TESTS_DIR = /(^|\/)__(tests?)__\//u;

const SRC_TESTS_DIR = /(^|\/)tests?\//u;

/** Test files and files under tests/ directories may use platform APIs for fixtures. */
export function isTestFile(filename: string): boolean {
  const normalized = filename.replaceAll('\\', '/');

  return TEST_FILE.test(normalized) || TESTS_DIR.test(normalized) || SRC_TESTS_DIR.test(normalized);
}

const NODE_PREFIX = 'node:';

const BUN_PREFIX = 'bun:';

const FILE_SYSTEM = 'the `FileSystem` service from "effect/FileSystem"';

const PATH = 'the `Path` service from "effect/Path"';

const SQL = 'the `SqlClient` service from "effect/sql" with a driver layer';

/**
 * Builtins that resolve with or without the `node:` prefix. A bare name only
 * matches this list, because an unprefixed name can also be an npm package.
 */
const PLATFORM_MODULE_SUGGESTIONS = new Map<string, string>([
  ['fs', FILE_SYSTEM],
  ['fs/promises', FILE_SYSTEM],
  ['path', PATH],
  ['path/posix', PATH],
  ['path/win32', PATH],
  ['child_process', 'the `ChildProcessSpawner` service from "effect/process/ChildProcessSpawner"'],
  ['os', '"effect/Config" for environment values, or a Context service you own for anything else'],
]);

/** Builtins that only exist behind the `node:` prefix, or whose bare name is a common npm package. */
const PREFIXED_SUGGESTIONS = new Map<string, string>([
  [
    'url',
    '`Path.fromFileUrl` or `Path.toFileUrl` from "effect/Path". The global `URL` class needs no import',
  ],
  [
    'crypto',
    'the Effect crypto modules ("effect/crypto": `Digest`, `SecureRandom`), or "effect/Random" for random values',
  ],
  ['sqlite', SQL],
]);

const BUN_SUGGESTIONS = new Map<string, string>([['bun:sqlite', SQL]]);

const GENERIC_NODE =
  'the corresponding Effect service, or a Context service you own when Effect has none';

const GENERIC_BUN =
  'the Effect service that wraps it (search "effect/" and "@effect/platform-bun"), provided by `BunServices` at the composition root';

/** Strip the `node:` prefix so `node:fs` and `fs` resolve to the same builtin. */
export function normalizeBuiltin(source: string): string {
  return source.startsWith(NODE_PREFIX) ? source.slice(NODE_PREFIX.length) : source;
}

/**
 * The Effect-side replacement for a Node.js or Bun platform import, or null
 * when the import is not a platform module.
 *
 * Every `node:`-prefixed and `bun`/`bun:`-prefixed import is prohibited: known
 * modules map to their Effect service, anything else gets the generic
 * replacement. Bare Node specifiers only match the known list.
 */
export function platformSuggestion(source: string): string | null {
  const known = PLATFORM_MODULE_SUGGESTIONS.get(normalizeBuiltin(source));

  if (known !== undefined) return known;

  if (source.startsWith(NODE_PREFIX)) {
    return PREFIXED_SUGGESTIONS.get(normalizeBuiltin(source)) ?? GENERIC_NODE;
  }

  if (source === 'bun' || source.startsWith(BUN_PREFIX)) {
    return BUN_SUGGESTIONS.get(source) ?? GENERIC_BUN;
  }

  return null;
}

/**
 * Whether an identifier with the given name resolves to the runtime global.
 *
 * `isGlobalReference` only recognizes declared globals (e.g. via `env`);
 * an unresolvable name also falls through to the runtime global scope, so
 * treat it as global unless a local scope owns the binding. Same fallback
 * shape as anti-slop's test-framework-object resolution.
 */
export function isGlobalIdentifier(
  sourceCode: SourceCode,
  node: ESTree.Node,
  name: string,
): boolean {
  if (node.type !== 'Identifier' || node.name !== name) return false;

  if (sourceCode.isGlobalReference(node)) return true;
  let scope: Scope | null = sourceCode.getScope(node);

  while (scope !== null) {
    if (scope.set.has(name)) return false;
    scope = scope.upper;
  }

  return true;
}
