import { NodeServices } from '@effect/platform-node';
import * as Vitest from '@effect/vitest';
import { Effect, Path, Schema, Stream } from 'effect';
import { FileSystem } from 'effect/FileSystem';
import { ChildProcess, ChildProcessSpawner } from 'effect/process';
import { KINDS, parseTrace } from '../../../modules/trace/index.js';

const fromJson = Schema.decodeUnknownSync(Schema.fromJsonString(Schema.Json));

const EMIT = Effect.fnUntraced(function* () {
  const path = yield* Path.Path;
  const skills = path.resolve(import.meta.dirname, '../../../../skills');

  return path.join(skills, 'mf-mode-observe/scripts/emit.sh');
});

/** Runs emit.sh and captures its exit status and stderr. */
const emit = Effect.fnUntraced(function* (args: ReadonlyArray<string>) {
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
  const script = yield* EMIT();

  const child = yield* spawner.spawn(
    ChildProcess.make('bash', [script, ...args], {
      stdin: 'ignore',
      stdout: 'ignore',
      stderr: 'pipe',
    }),
  );

  const [stderr, status] = yield* Effect.all(
    [child.stderr.pipe(Stream.decodeText(), Stream.mkString), child.exitCode],
    { concurrency: 'unbounded' },
  );

  return { status, stderr };
}, Effect.scoped);

const lines = Effect.fnUntraced(function* (file: string) {
  const fs = yield* FileSystem;
  const text = yield* fs.readFileString(file);

  return text.split('\n').filter((line) => line !== '');
});

const scratch = Effect.fnUntraced(function* () {
  const fs = yield* FileSystem;

  return yield* fs.makeTempDirectoryScoped({ prefix: 'mf-mode-observe-' });
});

Vitest.describe('mf-mode-observe emit.sh', () => {
  Vitest.it.effect('appends one parseable event per call, fields intact', () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem;
      const path = yield* Path.Path;
      const dir = yield* scratch();

      const trace = path.join(dir, 'nested', 'trace.jsonl');
      const summary = 'quote " backslash \\ newline\nand tab\there, <b>&';

      const run = yield* emit([
        trace,
        'check',
        summary,
        '--actor',
        'w1',
        '--status',
        'fail',
        '--ref',
        'pr:#55',
        '--ref',
        'file:a.ts:3',
        '--calls',
        '2',
        '--secs',
        '1.5',
        '--note',
        'bun run test',
        '--attr',
        'model=opus',
        '--ts',
        '2026-11-23T14:35:41Z',
      ]);

      Vitest.expect(run).toEqual({ status: 0, stderr: '' });
      const [line] = yield* lines(trace);
      Vitest.expect(fromJson(line ?? '')).toEqual({
        v: 1,
        ts: '2026-11-23T14:35:41Z',
        actor: 'w1',
        kind: 'check',
        summary,
        status: 'fail',
        calls: 2,
        secs: 1.5,
        note: 'bun run test',
        refs: ['pr:#55', 'file:a.ts:3'],
        attrs: { model: 'opus' },
      });
      const parsed = parseTrace(yield* fs.readFileString(trace));
      Vitest.expect(parsed.problems).toEqual([]);
      Vitest.expect(parsed.events[0]).toMatchObject({
        actor: 'w1',
        kind: 'check',
        summary,
        status: 'fail',
      });
    }).pipe(Effect.provide(NodeServices.layer)),
  );

  Vitest.it.effect.each(KINDS)('accepts the kind %s', (kind) =>
    Effect.gen(function* () {
      const fs = yield* FileSystem;
      const path = yield* Path.Path;
      const dir = yield* scratch();
      const trace = path.join(dir, 'trace.jsonl');

      Vitest.expect(yield* emit([trace, kind, kind])).toEqual({ status: 0, stderr: '' });
      const parsed = parseTrace(yield* fs.readFileString(trace));
      Vitest.expect(parsed.problems).toEqual([]);
      Vitest.expect(parsed.events.map((event) => event.kind)).toEqual([kind]);
    }).pipe(Effect.provide(NodeServices.layer)),
  );

  Vitest.it.effect('keeps an unknown kind out of the events, with a warning', () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem;
      const path = yield* Path.Path;
      const dir = yield* scratch();
      const trace = path.join(dir, 'trace.jsonl');

      const unknown = yield* emit([trace, 'phase.begin', 'typo']);
      Vitest.expect(unknown.status).toBe(0);
      Vitest.expect(unknown.stderr).toContain("unknown kind 'phase.begin'");
      Vitest.expect(yield* lines(trace)).toHaveLength(1);
      const parsed = parseTrace(yield* fs.readFileString(trace));
      Vitest.expect(parsed.events).toEqual([]);
      Vitest.expect(parsed.problems).toEqual([{ line: 1, message: "unknown kind 'phase.begin'" }]);
    }).pipe(Effect.provide(NodeServices.layer)),
  );

  Vitest.it.effect(
    'never fails the caller: bad input and an unwritable trace exit 0 with a warning',
    () =>
      Effect.gen(function* () {
        const path = yield* Path.Path;
        const dir = yield* scratch();

        const usage = yield* emit([]);
        Vitest.expect(usage.status).toBe(0);
        Vitest.expect(usage.stderr).toContain('usage: emit.sh');
        const unwritable = yield* emit([dir, 'note', 'the trace path is a directory']);
        Vitest.expect(unwritable.status).toBe(0);
        Vitest.expect(unwritable.stderr).toContain('could not append');
        const trace = path.join(dir, 'trace.jsonl');

        const sloppy = yield* emit([
          trace,
          'check',
          'x',
          '--status',
          'maybe',
          '--calls',
          'lots',
          '--attr',
          'no value',
        ]);

        Vitest.expect(sloppy.status).toBe(0);
        Vitest.expect(sloppy.stderr.split('\n').filter(Boolean)).toHaveLength(3);
        Vitest.expect(fromJson((yield* lines(trace))[0] ?? '')).not.toHaveProperty('status');
      }).pipe(Effect.provide(NodeServices.layer)),
  );

  Vitest.it.effect('keeps whole lines when many workers append at once', () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem;
      const path = yield* Path.Path;
      const dir = yield* scratch();

      const trace = path.join(dir, 'trace.jsonl');
      const writers = 24;
      const long = 'x'.repeat(380);
      yield* Effect.forEach(
        Array.from({ length: writers }, (_, index) => index),
        (index) => emit([trace, 'note', 'writer ' + index + ' ' + long, '--actor', 'w' + index]),
        { concurrency: 'unbounded', discard: true },
      );
      const parsed = parseTrace(yield* fs.readFileString(trace));
      Vitest.expect(parsed.problems).toEqual([]);
      Vitest.expect(new Set(parsed.events.map((event) => event.actor)).size).toBe(writers);
    }).pipe(Effect.provide(NodeServices.layer)),
  );
});
