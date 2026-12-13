import { NodeServices } from '@effect/platform-node';
import * as Vitest from '@effect/vitest';
import { Effect, FileSystem, Path, Schema } from 'effect';
import { Command } from 'effect/cli';
import { domainCommands } from '../artifacts/check.ts';
import { type CommandFailure, runCli } from '../modules/index.js';

/**
 * Every domain whose `doctor` installs a payload prints one record per
 * artifact with its state, and lists the repo's own artifacts as `user`.
 */

const PAYLOAD_DOMAINS = ['skills', 'prompts', 'profiles', 'references', 'mode'] as const;

const USER_SKILL = '.agents/skills/mine/SKILL.md';

const Rows = Schema.fromJsonString(Schema.Array(Schema.Record(Schema.String, Schema.String)));

const doctorCheck = (domain: (typeof PAYLOAD_DOMAINS)[number], root: string) =>
  Effect.gen(function* () {
    // SAFETY: every domain command is built with defineCommand, so its error channel is CommandFailure and its requirements resolve to NodeServices.
    const command = domainCommands()[domain] as Command.Command<
      string,
      unknown,
      unknown,
      CommandFailure,
      NodeServices.NodeServices
    >;

    const result = yield* runCli(command, ['doctor', '--check', '--json', '--dir', root], {
      version: '0.0.0',
      program: `mf ${domain}`,
    });

    return yield* Schema.decodeUnknownEffect(Rows)(result.stdout);
  });

Vitest.describe('mf <domain> doctor rows', () => {
  for (const domain of PAYLOAD_DOMAINS) {
    Vitest.it.effect(`${domain}: every artifact row has a state; a user skill is a user row`, () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const root = yield* fs.makeTempDirectoryScoped({ prefix: `mf-${domain}-doctor-rows-` });
        yield* fs.makeDirectory(path.dirname(path.join(root, USER_SKILL)), { recursive: true });
        yield* fs.writeFileString(path.join(root, USER_SKILL), '# mine\n');

        const rows = yield* doctorCheck(domain, root);
        const artifacts = rows.filter((row) => row['name'] !== '');

        Vitest.expect(new Set(artifacts.map((row) => row['state']))).toStrictEqual(
          new Set(['managed', 'user']),
        );

        Vitest.expect(artifacts.filter((row) => row['state'] === 'user')).toMatchObject([
          { kind: 'skill', name: 'mine', status: 'ok' },
        ]);

        Vitest.expect(yield* fs.readFileString(path.join(root, USER_SKILL))).toBe('# mine\n');
      }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
    );
  }
});
