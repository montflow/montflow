import { NodeServices } from '@effect/platform-node';
import * as Vitest from '@effect/vitest';
import { Effect } from 'effect';
import { runCli } from '@montflow/cli';
import { makeCommand } from '../index.js';

const PROGRAM = 'mf model-fallback';

const SUBCOMMANDS = ['status', 'show', 'models', 'set', 'migrate', 'verify', 'doctor', 'remove'];

/** One typed line of the `Output fields:` block. */
const FIELD_LINE = /^ {2}\S+ +(string|number|boolean) +\S.*$/m;

Vitest.layer(NodeServices.layer)('model-fallback subcommand help', (it) => {
  it.effect('lists every subcommand in the group help', () =>
    Effect.gen(function* () {
      const result = yield* runCli(makeCommand(), ['--help'], {
        version: '0.0.0',
        program: PROGRAM,
      });

      Vitest.expect(result.exitCode).toBe(0);

      for (const name of SUBCOMMANDS) {
        Vitest.expect(result.stdout).toContain(`  ${name} `);
      }
    }),
  );

  for (const name of SUBCOMMANDS) {
    it.effect(`${name} --help has a description and output fields`, () =>
      Effect.gen(function* () {
        const result = yield* runCli(makeCommand(), [name, '--help'], {
          version: '0.0.0',
          program: PROGRAM,
        });

        Vitest.expect(result.exitCode).toBe(0);
        Vitest.expect(result.stdout).toContain('DESCRIPTION');
        Vitest.expect(result.stdout).toContain('Output fields:');
        Vitest.expect(result.stdout).toMatch(FIELD_LINE);
      }),
    );
  }
});
