import { NodeServices } from '@effect/platform-node';
import * as Vitest from '@effect/vitest';
import { Effect, FileSystem, Path } from 'effect';
import { CONFIG_FILE, SCHEMA_REF, readConfig, updateConfig, writeConfig } from '../index.js';

const TestLive = NodeServices.layer;

/** A temp repo whose config.json holds `text`. */
const repoWithConfig = (text: string) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const root = yield* fs.makeTempDirectoryScoped({ prefix: 'mf-config-' });
    const file = path.join(root, CONFIG_FILE);
    yield* fs.makeDirectory(path.dirname(file), { recursive: true });
    yield* fs.writeFileString(file, text);

    return root;
  });

const readText = (root: string) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;

    return yield* fs.readFileString(path.join(root, CONFIG_FILE));
  });

/** The config from issue #115, with real roles and workspace settings filled in. */
const FULL_EXAMPLE = `{
  "$schema": "../../node_modules/@montflow/cli/config.schema.json",
  "skills": {
    "exclude": ["group:effect", "caveman-compression"],
    "eject": ["mf-typescript-modules"]
  },
  "mode": {
    "roles": {
      "bug-fix": [[{ "harness": "claude-code", "model": "opus", "effort": "xhigh" }, { "harness": "codex", "model": "gpt-5.5" }]],
      "arena-judges": [[{ "harness": "claude-code", "model": "opus" }], [{ "harness": "pi", "model": "openai/gpt-5.5" }]]
    },
    "workspace": {
      "extends": ["herdr-app", "github"],
      "worktree": { "shell": ["zsh", "-l"], "bootstrap": [["bun", "install"], { "name": "hooks", "cmd": ["bun", "run", "hooks:install"] }] },
      "issue": { "create": { "script": "./scripts/issue-create.sh", "args": ["--repo", "montflow"], "env": { "TOKEN": "x" } } }
    }
  },
  "worktree": { "copy": [".env", ".env.*"], "setup": [["direnv", "allow"]] },
  "prompts": {}
}`;

Vitest.describe('readConfig', () => {
  Vitest.it.effect('decodes the full example from the issue', () =>
    Effect.gen(function* () {
      const config = yield* readConfig(yield* repoWithConfig(FULL_EXAMPLE));

      Vitest.expect(config.skills?.exclude).toEqual(['group:effect', 'caveman-compression']);
      Vitest.expect(config.mode?.roles?.['arena-judges']).toHaveLength(2);
      Vitest.expect(config.mode?.workspace?.worktree?.bootstrap?.[1]).toEqual({
        name: 'hooks',
        cmd: ['bun', 'run', 'hooks:install'],
      });
      Vitest.expect(config.worktree?.copy).toEqual(['.env', '.env.*']);
      Vitest.expect(config.prompts).toEqual({});
    }).pipe(Effect.scoped, Effect.provide(TestLive)),
  );

  Vitest.it.effect('is empty when the repo has no config.json', () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const root = yield* fs.makeTempDirectoryScoped({ prefix: 'mf-config-' });

      Vitest.expect(yield* readConfig(root)).toEqual({});
    }).pipe(Effect.scoped, Effect.provide(TestLive)),
  );

  Vitest.it.effect('rejects a top-level key that is not a domain, naming the file and key', () =>
    Effect.gen(function* () {
      const error = yield* readConfig(yield* repoWithConfig('{ "version": 1 }')).pipe(Effect.flip);

      Vitest.expect(error.message).toContain(CONFIG_FILE);
      Vitest.expect(error.message).toContain('["version"]');
    }).pipe(Effect.scoped, Effect.provide(TestLive)),
  );

  Vitest.it.effect('rejects an unknown key nested inside a domain slice, with its path', () =>
    Effect.gen(function* () {
      const nested = yield* readConfig(
        yield* repoWithConfig(
          '{ "mode": { "workspace": { "issue": { "preset": "github", "token": "x" } } } }',
        ),
      ).pipe(Effect.flip);

      Vitest.expect(nested.message).toContain('["mode"]["workspace"]["issue"]["token"]');

      const candidate = yield* readConfig(
        yield* repoWithConfig(
          '{ "mode": { "roles": { "feature": [[{ "harness": "codex", "model": "gpt-5.5", "temperature": 1 }]] } } }',
        ),
      ).pipe(Effect.flip);

      Vitest.expect(candidate.message).toContain('["temperature"]');
    }).pipe(Effect.scoped, Effect.provide(TestLive)),
  );

  Vitest.it.effect('rejects any key under a domain that has nothing to configure', () =>
    Effect.gen(function* () {
      const error = yield* readConfig(yield* repoWithConfig('{ "wiki": { "pages": [] } }')).pipe(
        Effect.flip,
      );

      Vitest.expect(error.message).toContain('["wiki"]["pages"]');
    }).pipe(Effect.scoped, Effect.provide(TestLive)),
  );

  Vitest.it.effect(
    'rejects a skill selector that is neither a name, a glob, nor group:<name>',
    () =>
      Effect.gen(function* () {
        const error = yield* readConfig(
          yield* repoWithConfig('{ "skills": { "include": ["mf-typescript-*", "group:"] } }'),
        ).pipe(Effect.flip);

        Vitest.expect(error.message).toContain('["skills"]["include"][1]');
      }).pipe(Effect.scoped, Effect.provide(TestLive)),
  );

  Vitest.it.effect('decodes valid traits.evaluate config', () =>
    Effect.gen(function* () {
      const config = yield* readConfig(
        yield* repoWithConfig(
          '{ "traits": { "evaluate": { "model": { "openrouter": "~typesafe/jev-latest" }, "exclude": ["generated/**"] } } }',
        ),
      );

      Vitest.expect(config.traits?.evaluate).toEqual({
        model: { openrouter: '~typesafe/jev-latest' },
        exclude: ['generated/**'],
      });
    }).pipe(Effect.scoped, Effect.provide(TestLive)),
  );

  Vitest.it.effect('rejects an unknown provider key under traits.evaluate.model', () =>
    Effect.gen(function* () {
      const error = yield* readConfig(
        yield* repoWithConfig('{ "traits": { "evaluate": { "model": { "openai": "gpt-5" } } } }'),
      ).pipe(Effect.flip);

      Vitest.expect(error.message).toContain('["traits"]["evaluate"]["model"]["openai"]');
    }).pipe(Effect.scoped, Effect.provide(TestLive)),
  );

  Vitest.it.effect(
    'rejects an empty model string or empty exclude entry under traits.evaluate',
    () =>
      Effect.gen(function* () {
        const emptyModel = yield* readConfig(
          yield* repoWithConfig('{ "traits": { "evaluate": { "model": { "openrouter": "" } } } }'),
        ).pipe(Effect.flip);

        Vitest.expect(emptyModel.message).toContain(
          '["traits"]["evaluate"]["model"]["openrouter"]',
        );

        const emptyExclude = yield* readConfig(
          yield* repoWithConfig(
            '{ "traits": { "evaluate": { "exclude": ["generated/**", ""] } } }',
          ),
        ).pipe(Effect.flip);

        Vitest.expect(emptyExclude.message).toContain('["traits"]["evaluate"]["exclude"][1]');
      }).pipe(Effect.scoped, Effect.provide(TestLive)),
  );
});

Vitest.describe('writeConfig', () => {
  Vitest.it.effect('writes two-space JSON with $schema first and a trailing newline', () =>
    Effect.gen(function* () {
      const root = yield* repoWithConfig('{}');
      yield* writeConfig(root, { worktree: { copy: ['.env'] }, $schema: 'elsewhere.json' });

      Vitest.expect(yield* readText(root)).toBe(
        `{\n  "$schema": "${SCHEMA_REF}",\n  "worktree": {\n    "copy": [\n      ".env"\n    ]\n  }\n}\n`,
      );
    }).pipe(Effect.scoped, Effect.provide(TestLive)),
  );

  Vitest.it.effect('updateConfig changes one key and keeps the others', () =>
    Effect.gen(function* () {
      const root = yield* repoWithConfig(FULL_EXAMPLE);

      const written = yield* updateConfig(root, (config) => ({
        ...config,
        skills: { ...config.skills, include: ['group:typescript'] },
      }));

      const reread = yield* readConfig(root);

      Vitest.expect(reread).toEqual(written);
      Vitest.expect(reread.skills?.include).toEqual(['group:typescript']);
      Vitest.expect(reread.skills?.eject).toEqual(['mf-typescript-modules']);
      Vitest.expect(reread.mode?.workspace?.extends).toEqual(['herdr-app', 'github']);
    }).pipe(Effect.scoped, Effect.provide(TestLive)),
  );
});
