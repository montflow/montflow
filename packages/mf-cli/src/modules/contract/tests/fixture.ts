import { Effect } from 'effect';
import { Flag } from 'effect/cli';
import { checkFailed, defineOutput, defineCommand, respond, type Row } from '../index.js';

export const DEMO_SCHEMA = defineOutput({
  name: { type: 'string', description: 'Skill name' },
  count: { type: 'number', description: 'Times used' },
  stale: { type: 'boolean', description: 'Drifted from its source' },
  source: { type: 'string', description: 'Where it lives', verbose: true },
});

const ROWS: ReadonlyArray<Row<typeof DEMO_SCHEMA>> = [
  { name: 'alpha', count: 3, stale: false, source: 'shipped' },
  { name: 'beta gamma', count: 1, stale: true, source: 'extension' },
];

/** A one-command CLI used by the contract tests and the conformance test. */
export const demo = defineCommand(
  'demo',
  {
    description: 'List demo rows.',
    output: DEMO_SCHEMA,
    config: { check: Flag.Boolean('check').pipe(Flag.withDefault(false)) },
  },
  (input) =>
    Effect.gen(function* () {
      yield* respond(DEMO_SCHEMA, ROWS, input.output);

      if (input.check && ROWS.some((row) => row.stale)) {
        yield* Effect.fail(checkFailed('1 stale', 'mf demo --verbose'));
      }
    }),
);
