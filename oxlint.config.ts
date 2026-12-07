import { defineConfig } from 'oxlint';

export default defineConfig({
  ignorePatterns: [
    '.agents/**',
    '.github/**',
    '.vscode/**',
    '**/build/**',
    '**/dist/**',
    // Generated code is exempt: it is machine-written, so lint findings in it
    // are noise a human cannot act on, and reformatting it on every run makes
    // regenerating produce a spurious diff. Its correctness is asserted by the
    // tests that consume it (see @montflow/prompts' embedded-payload test).
    '**/*.generated.ts',
    '**/node_modules/**',
    'tooling/oxlint/anti-slop/**',
  ],
  env: {
    node: true,
  },
  plugins: ['typescript', 'unicorn'],
  categories: {
    correctness: 'error',
    suspicious: 'warn',
    perf: 'warn',
  },
  rules: {
    'no-debugger': 'error',
    'no-underscore-dangle': ['error', { allow: ['_tag'] }],
    'oxc/no-accumulating-spread': 'error',

    // Vendored anti-slop: opinionated rules that reject low-evidence patterns.
    // Source: tooling/oxlint/anti-slop/ (MIT, dmmulroy/anti-slop, commit c44ef22).
    // Enabled at "error" per the install-anti-slop skill.
    'anti-slop/no-array-filter-map': 'error',
    'anti-slop/no-chained-type-assertions': 'error',
    'anti-slop/no-conditional-empty-object-spread': 'error',
    'anti-slop/no-module-mocking': 'error',
    'anti-slop/no-reduce-accumulator-copy': 'error',
    'anti-slop/no-reflect-apply': 'error',
    'anti-slop/no-reflect-get': 'error',
    'anti-slop/no-shape-in-symbol-names': 'error',
    'anti-slop/no-unknown-returns': 'error',
    'anti-slop/no-unknown-type-aliases': 'error',
    'anti-slop/no-widen-then-assert': 'error',
    'anti-slop/require-readable-spacing': 'error',
    'anti-slop/require-safety-comment-for-type-assertion': 'error',

    // Anti-slop Effect group: service constructors stay local to their owning
    // capability modules — runtime callers import the Layer and yield the
    // contextual service. Direct enforcement of the mf-profiles-effect-reviewer profile's
    // layer-hygiene requirement.
    'anti-slop-effect/no-service-constructor-imports': 'error',
    'anti-slop-effect/no-manual-effect-error-tag': 'error',
    'anti-slop-effect/no-manual-tag-comparison': 'error',
    'anti-slop-effect/no-manual-tagged-construction': 'error',
    // Enabled per package through overrides, see the rollout in issue #75.
    'anti-slop-effect/prefer-effect-match': 'error',

    // Adapted to "warn" — @montflow/core is a runtime type-check / combinator
    // library: `unknown` inputs, `typeof` guards, generic object recursion,
    // and `Record<string, unknown>` dictionaries are its domain, not
    // I/O-boundary slop. anti-slop README: "change them to match your team's
    // standards".
    'anti-slop/no-known-value-widening': 'warn',
    'anti-slop/no-object-parameters': 'warn',
    'anti-slop/no-runtime-typeof': 'warn',
    'anti-slop/no-unknown-parameters': 'warn',
    'anti-slop/no-unsafe-dictionary-type': 'warn',

    // Montflow Effect rules: mechanical subset of the mf-profiles-effect-reviewer profile.
    // Source: packages/linting/ (`@montflow/linting`).
    'montflow/no-chained-pipe': 'error',
    'montflow/no-clock-access': 'error',
    'montflow/no-data-first-effect': 'error',
    'montflow/no-global-fetch': 'error',
    'montflow/no-is-record': 'error',
    'montflow/no-log-extra-args': 'error',
    'montflow/no-math-random': 'error',
    'montflow/no-native-date': 'error',
    'montflow/no-native-json': 'error',
    'montflow/no-bun-global': 'error',
    // Ban every Node and Bun built-in import. Each specific group names its
    // Effect replacement; the catch-all covers the rest. oxlint reports every
    // pattern that matches, and it has no negative lookahead, so the catch-all
    // enumerates the built-ins it covers and omits the seven with their own group.
    'no-restricted-imports': [
      'error',
      {
        patterns: [
          {
            regex: '^(?:node:)?fs(?:/.*)?$',
            caseSensitive: true,
            message: 'Use the `FileSystem` service from "effect/FileSystem", provided at the composition root.',
          },
          {
            regex: '^(?:node:)?path(?:/.*)?$',
            caseSensitive: true,
            message: 'Use the `Path` service from "effect/Path", provided at the composition root.',
          },
          {
            regex: '^(?:node:)?url$',
            caseSensitive: true,
            message: 'Use `Path.fromFileUrl` or `Path.toFileUrl` from "effect/Path". The global `URL` class needs no import.',
          },
          {
            regex: '^(?:node:)?crypto(?:/.*)?$',
            caseSensitive: true,
            message: 'Use the Effect crypto modules from "effect/Crypto" (`Digest`, `SecureRandom`), or "effect/Random" for random values.',
          },
          {
            regex: '^(?:node:)?child_process(?:/.*)?$',
            caseSensitive: true,
            message: 'Use `ChildProcessSpawner` from "effect/process/ChildProcessSpawner", provided at the composition root.',
          },
          {
            regex: '^(?:node:)?sqlite(?:/.*)?$|^bun:sqlite$',
            caseSensitive: true,
            message: 'Use `SqlClient` from "effect/sql" with a driver layer, provided at the composition root.',
          },
          {
            regex: '^(?:node:)?os(?:/.*)?$',
            caseSensitive: true,
            message: 'Use "effect/Config" for environment values and "effect/net" for network interfaces.',
          },
          {
            regex: '^bun$',
            caseSensitive: true,
            message: 'Use the Effect service that wraps the operation (search "effect/" and "@effect/platform-bun"), provided at the composition root.',
          },
          {
            regex: '^(?:node:(?:test|sea)|(?:node:)?(?:assert|async_hooks|buffer|cluster|console|constants|dgram|diagnostics_channel|dns|domain|events|http|http2|https|inspector|module|net|perf_hooks|process|punycode|querystring|readline|repl|stream|string_decoder|sys|timers|tls|trace_events|tty|util|v8|vm|wasi|worker_threads|zlib))(?:/.*)?$',
            message: 'Use the Effect service that wraps this module (search "effect/" and "@effect/platform-node" or "@effect/platform-bun"), provided at the composition root.',
          },
          {
            regex: '^bun(?::(?:test|ffi|jsc|wrap))?$',
            message: 'Use the Effect service that wraps this Bun module (search "effect/" and "@effect/platform-bun"), provided at the composition root.',
          },
        ],
      },
    ],
    'montflow/no-process-env': 'error',
    'montflow/no-silent-ignore': 'error',
    'montflow/no-switch-on-tag': 'error',
    'montflow/no-timers': 'error',
    'montflow/prefer-barrel-imports': [
      'error',
      { packages: [{ name: 'effect', barrels: ['effect', 'effect/testing', 'effect/*'] }] },
    ],
    'montflow/require-module-index': 'error',
    // Enabled per package through overrides, see the rollout in issue #75.
    'montflow/no-nullish-types': 'off',
    'montflow/no-promise-catch': 'error',
    'montflow/no-try-catch': 'error',
    'montflow/prefer-effect-tagged-union': 'error',

    // Landmines: test and structure hygiene from @interfere/landmines.
    'landmines-testing/no-fixed-sleep': 'error',
    'landmines-testing/no-flake-masking': 'error',
    'landmines-testing/no-test-doubles': 'error',
    'landmines-testing/no-unsignaled-poll': 'error',
    'landmines-structure/package-exports': 'error',
    // Enabled per package through overrides, see the rollout in issue #75.
    'landmines-types/no-explicit-return-types': 'off',
  },
  jsPlugins: [
    { name: 'anti-slop', specifier: './tooling/oxlint/anti-slop/index.ts' },
    { name: 'anti-slop-effect', specifier: './tooling/oxlint/anti-slop/effect/index.ts' },
    { name: 'montflow', specifier: './packages/linting/src/plugin/plugin.module.ts' },
    { name: 'landmines-testing', specifier: '@interfere/landmines/testing' },
    { name: 'landmines-structure', specifier: '@interfere/landmines/structure' },
    { name: 'landmines-types', specifier: '@interfere/landmines/types' },
  ],
  overrides: [
    {
      // Only index files re-export, and they only use `export *`.
      files: ['**/index.ts'],
      rules: { 'montflow/index-star-exports': 'error' },
    },
    {
      // @montflow/core is a non-Effect runtime library: wall-clock reads,
      // timers, and Math.random are its domain (same rationale as the
      // anti-slop warns above), not bypassed Effect services.
      files: ['packages/core/**'],
      rules: {
        'montflow/no-clock-access': 'off',
        'montflow/no-math-random': 'off',
        'montflow/no-timers': 'off',
      },
    },
  ],
});
