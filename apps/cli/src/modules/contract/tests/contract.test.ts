import { describe, expect, it } from 'vitest';
import {
  defineCommand,
  defineOutput,
  EXIT,
  record,
  runCli,
  summary,
  table,
  truncate,
  failure,
  glyph,
} from '../index.js';
import { Data, Effect, Schema } from 'effect';
import { NodeServices } from '@effect/platform-node';
import { demo } from './fixture.js';

const run = (argv: ReadonlyArray<string>) =>
  runCli(demo, argv, { version: '0.0.0', program: 'mf demo' }).pipe(
    Effect.provide(NodeServices.layer),
    Effect.runPromise,
  );

describe('renderers', () => {
  it('record joins key=value pairs and quotes values that would break the line', () => {
    expect(
      record([
        ['name', 'beta gamma'],
        ['count', 1],
        ['stale', false],
        ['x', ''],
      ]),
    ).toBe('name="beta gamma" count=1 stale=false x=""');
  });

  it('truncate cuts to width with an ellipsis, and keeps short text whole', () => {
    expect(truncate('abcdef', 4)).toBe('abc…');
    expect(truncate('abc', 3)).toBe('abc');
    expect(truncate('abc', 1)).toBe('…');
  });

  it('table shrinks columns so every line fits the width', () => {
    const grid = table(['NAME', 'DESCRIPTION'], [['alpha', 'x'.repeat(60)]], 30);

    for (const line of grid.split('\n')) expect(line.length).toBeLessThanOrEqual(30);
  });

  it('summary and glyph are plain text without a status', () => {
    expect(summary(['42 skills', '2 stale'])).toBe('42 skills · 2 stale');
    expect(summary(['2 stale'], 'warn')).toBe('⚠ 2 stale');
    expect(glyph('ok')).toBe('✓');
  });

  it('failure prints the error and one fix line, with a glyph only in human mode', () => {
    expect(failure('bad', 'mf demo --help', false)).toBe('error: bad\nfix: mf demo --help');
    expect(failure('bad', 'mf demo --help', true)).toBe('✗ bad\nfix: mf demo --help');
  });
});

describe('output modes', () => {
  it('keeps the exit code and fix from a separately bundled domain', async () => {
    class DomainFailure extends Data.TaggedError('CommandFailure')<{
      readonly code: 1;
      readonly message: string;
      readonly fix: string;
    }> {}

    const domain = defineCommand(
      'demo',
      { description: 'Check', output: defineOutput({}), config: {} },
      () => Effect.fail(new DomainFailure({ code: 1, message: 'invalid', fix: 'mf demo list' })),
    );

    const result = await runCli(domain, [], { version: '0.0.0', program: 'mf demo' }).pipe(
      Effect.provide(NodeServices.layer),
      Effect.runPromise,
    );

    expect(result.exitCode).toBe(1);
    expect(result.stderr).toContain('fix: mf demo list');
  });

  it('agent default: one record per line, no icons, schema order, verbose-only hidden', async () => {
    const result = await run([]);
    expect(result).toEqual({
      exitCode: EXIT.ok,
      stdout: 'name=alpha count=3 stale=false\nname="beta gamma" count=1 stale=true\n',
      stderr: '',
    });
  });

  it('--verbose adds the verbose-only field and never reorders', async () => {
    const result = await run(['--verbose']);
    expect(result.stdout).toBe(
      'name=alpha count=3 stale=false source=shipped\nname="beta gamma" count=1 stale=true source=extension\n',
    );
  });

  it('--json prints the same fields as one JSON array', async () => {
    const result = await run(['--json']);
    expect(Schema.decodeUnknownSync(Schema.fromJsonString(Schema.Json))(result.stdout)).toEqual([
      { name: 'alpha', count: 3, stale: false },
      { name: 'beta gamma', count: 1, stale: true },
    ]);
  });

  it('--fields prints only the named fields, in the order given', async () => {
    const result = await run(['--fields', 'source,name']);
    expect(result.stdout).toBe('source=shipped name=alpha\nsource=extension name="beta gamma"\n');
  });

  it('--count prints only the number of records', async () => {
    expect((await run(['--count'])).stdout).toBe('2\n');
  });

  it('--human prints an aligned table with a count line and no ANSI codes', async () => {
    const result = await run(['--human']);
    expect(result.stdout.split('\n').at(0)).toMatch(/^NAME\s+COUNT\s+STALE$/);
    expect(result.stdout.trimEnd().endsWith('2 rows')).toBe(true);
    expect(result.stdout).not.toContain('\u001b');
  });
});

describe('exit codes and errors', () => {
  it('an unknown --fields name is a usage error: exit 2, stderr with a fix line, no stdout', async () => {
    const result = await run(['--fields', 'bogus']);
    expect(result).toEqual({
      exitCode: EXIT.usage,
      stdout: '',
      stderr: 'error: unknown field: bogus\nfix: --fields name,count,stale,source\n',
    });
  });

  it('--human with --json is a usage error', async () => {
    const result = await run(['--human', '--json']);
    expect(result.exitCode).toBe(EXIT.usage);
    expect(result.stderr).toContain('fix: drop one of --human or --json');
  });

  it('an unknown flag is a usage error with the help command as its fix', async () => {
    const result = await run(['--bogus']);
    expect(result.exitCode).toBe(EXIT.usage);
    expect(result.stdout).toBe('');
    expect(result.stderr).toContain('fix: mf demo --help');
  });

  it('a failed check prints its rows, then exits 1 with the error and fix on stderr', async () => {
    const result = await run(['--check']);
    expect(result.exitCode).toBe(EXIT.checkFailed);
    expect(result.stdout).toContain('name=alpha');
    expect(result.stderr).toBe('error: 1 stale\nfix: mf demo --verbose\n');
  });

  it('--help exits 0 and lists every output field, marking verbose-only ones', async () => {
    const result = await run(['--help']);
    expect(result.exitCode).toBe(EXIT.ok);
    expect(result.stdout).toContain('Output fields:');
    expect(result.stdout).toContain('source');
    expect(result.stdout).toContain('(verbose)');
  });
});
