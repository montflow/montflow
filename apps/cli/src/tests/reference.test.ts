import { NodeServices } from '@effect/platform-node';
import { defineCommand, defineOutput } from '../modules/index.js';
import { Effect, FileSystem, Path } from 'effect';
import { Argument, Command, Flag } from 'effect/cli';
import { describe, expect, it } from 'vitest';
import { DOMAINS } from '../registry/domains.ts';
import {
  type DomainCommands,
  referencesOf,
  renderDomainReference,
  run,
} from '../reference/reference.ts';

const listCommand = defineCommand(
  'list',
  {
    description: 'List fixture items.',
    output: defineOutput({
      name: { type: 'string', description: 'Item name' },
      size: { type: 'number', description: 'Item size', verbose: true },
    }),
    config: {
      dir: Flag.String('dir').pipe(Flag.withDescription('Workspace root.'), Flag.optional),
      force: Flag.Boolean('force').pipe(
        Flag.withDescription('Overwrite.'),
        Flag.withDefault(false),
      ),
    },
  },
  () => Effect.void,
);

const showCommand = defineCommand(
  'show',
  {
    description: 'Show one fixture item.',
    output: defineOutput({ name: { type: 'string', description: 'Item name' } }),
    config: {
      item: Argument.String('item').pipe(Argument.withDescription('Item name.')),
    },
  },
  () => Effect.void,
);

const fixtureTree = Command.make('fixture').pipe(
  Command.withDescription('Fixture domain.'),
  Command.withSubcommands([listCommand, showCommand]),
);

// SAFETY: every domain gets the same fixture tree, which satisfies each domain's command type.
const commands = Object.fromEntries(
  DOMAINS.map((domain) => [domain.id, fixtureTree]),
) as DomainCommands;

/**
 * Runs a body in a fresh temp root that holds an empty `packages/mf-<id>/`
 * for every domain. The root is removed when the body ends.
 */
const inRoot = <A>(
  body: (root: string) => Effect.Effect<A, unknown, FileSystem.FileSystem | Path.Path>,
) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const root = yield* fs.makeTempDirectoryScoped();

    yield* Effect.forEach(DOMAINS, (domain) =>
      fs.makeDirectory(path.join(root, 'packages', `mf-${domain.id}`), { recursive: true }),
    );

    return yield* body(root);
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer), Effect.runPromise);

const exec = (root: string, argv: ReadonlyArray<string>) => run(argv, { root, commands });

const readFile = (root: string, file: string) =>
  Effect.gen(function* () {
    const path = yield* Path.Path;
    const fs = yield* FileSystem.FileSystem;

    return yield* fs.readFileString(path.join(root, file));
  });

const writeFile = (root: string, file: string, text: string) =>
  Effect.gen(function* () {
    const path = yield* Path.Path;
    const fs = yield* FileSystem.FileSystem;

    yield* fs.writeFileString(path.join(root, file), text);
  });

describe('cli-reference/renderDomainReference', () => {
  it('lists each flag with its type, and each output field with its verbose marker', () => {
    // Table columns are padded; collapse runs of spaces so the cell text is compared, not the padding.
    const text = renderDomainReference('profiles', fixtureTree).replace(/ {2,}/g, ' ');

    expect(text).toContain('| `--dir` | string | no | Workspace root. |');
    expect(text).toContain('| `--force` | boolean | no | Overwrite. |');
    expect(text).toContain('| `--human` | boolean | no |');
    expect(text).toContain('| `item` | string | yes | Item name. |');
    expect(text).toContain('| `name` | string | no | Item name |');
    expect(text).toContain('| `size` | number | yes | Item size |');
  });

  it('renders the same text on every run and holds no absolute path or timestamp', () => {
    const first = renderDomainReference('profiles', fixtureTree);
    const second = renderDomainReference('profiles', fixtureTree);

    expect(second).toBe(first);
    expect(first).not.toContain(process.cwd());
    expect(first).not.toMatch(/\d{4}-\d{2}-\d{2}T/);
  });

  it('maps each domain to its package CLI.md, in registry order', () => {
    expect(referencesOf(commands).map((reference) => reference.path)).toEqual(
      DOMAINS.map((domain) => `packages/mf-${domain.id}/CLI.md`),
    );
  });

  it('adds apps/cli/CLI.md for the core commands, headed by mf and each command path', () => {
    const core = Command.make('mf').pipe(Command.withSubcommands([listCommand]));
    const last = referencesOf(commands, core).at(-1);

    expect(last?.path).toBe('apps/cli/CLI.md');
    expect(last?.content).toContain('# `mf`\n');
    expect(last?.content).toContain('## `mf list`\n');
  });
});

describe('cli-reference/run', () => {
  it('writes every CLI.md, and --check exits 0 once they are fresh', () =>
    inRoot((root) =>
      Effect.gen(function* () {
        const written = yield* exec(root, []);

        expect(written).toEqual({
          exitCode: 0,
          stdout: 'cli-reference files=10 written\n',
          stderr: '',
        });

        const checked = yield* exec(root, ['--check']);

        expect(checked).toEqual({
          exitCode: 0,
          stdout: 'cli-reference files=10 stale=0\n',
          stderr: '',
        });
      }),
    ));

  it('--check exits 1 and names a stale file, with one fix line', () =>
    inRoot((root) =>
      Effect.gen(function* () {
        yield* exec(root, []);
        yield* writeFile(root, 'packages/mf-profiles/CLI.md', 'hand edited\n');

        const result = yield* exec(root, ['--check']);

        expect(result.exitCode).toBe(1);
        expect(result.stderr).toContain('stale: packages/mf-profiles/CLI.md\n');
        expect(result.stderr).not.toContain('stale: packages/mf-skills/CLI.md');
        expect(result.stderr.match(/^fix: /gm)).toHaveLength(1);
        expect(result.stderr.trimEnd().split('\n').at(-1)).toBe('fix: bun run mf-cli-reference');
      }),
    ));

  it('--check treats a missing CLI.md as stale', () =>
    inRoot((root) =>
      Effect.gen(function* () {
        const result = yield* exec(root, ['--check']);

        expect(result.exitCode).toBe(1);
        expect(result.stderr).toContain('stale: packages/mf-mode/CLI.md');
      }),
    ));

  it('a write replaces a stale file with the generated content', () =>
    inRoot((root) =>
      Effect.gen(function* () {
        yield* writeFile(root, 'packages/mf-profiles/CLI.md', 'hand edited\n');

        yield* exec(root, []);

        const text = yield* readFile(root, 'packages/mf-profiles/CLI.md');

        expect(text).toBe(renderDomainReference('profiles', fixtureTree));
      }),
    ));

  it('exits 2 with a fix line on a usage error', () =>
    inRoot((root) =>
      Effect.gen(function* () {
        const result = yield* exec(root, ['--bogus']);

        expect(result.exitCode).toBe(2);
        expect(result.stdout).toBe('');
        expect(result.stderr).toBe(
          'error: unknown argument: --bogus\nfix: bun run mf-cli-reference:check\n',
        );
      }),
    ));
});
