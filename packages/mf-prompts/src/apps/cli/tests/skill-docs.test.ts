import { NodeServices } from '@effect/platform-node';
import { Effect, FileSystem, Path, Schema } from 'effect';
import * as Vitest from '@effect/vitest';
import { runCli } from '@montflow/cli';
import * as Prompts from '../../../modules/prompts/index.js';
import * as Cli from '../index.js';

const toJson = Schema.encodeSync(Schema.fromJsonString(Schema.Json));

/**
 * The skills this package ships, mirrored into `.agents/skills/` by `doctor`.
 * They are the only place the package tells an agent what the rules are and
 * what real output looks like, so they are worth mechanical guards: a
 * hand-maintained sample drifts the moment a column width changes, and a
 * drifting sample is worse than none — an agent comparing it against real
 * output cannot tell whether the difference means the prompt is broken.
 */

/** The skills directory this package ships, resolved from this test file. */
const packageSkillsDir = Effect.gen(function* () {
  const path = yield* Path.Path;
  const here = yield* path.fromFileUrl(new URL(import.meta.url));

  return path.resolve(path.dirname(here), '..', '..', '..', '..', 'skills');
});

/** The mirror `doctor` maintains under this repo's own `.agents/skills/`. */
const installedSkillsDir = Effect.gen(function* () {
  const path = yield* Path.Path;
  const here = yield* path.fromFileUrl(new URL(import.meta.url));

  return path.resolve(path.dirname(here), '..', '..', '..', '..', '..', '..', '.agents', 'skills');
});

/** Every skill this package ships. */
const SKILL_NAMES = ['mf-prompts-create', 'mf-prompts-execute'] as const;

/** Read one file out of a skill directory. */
const read = Effect.fnUntraced(function* (dir: string, name: string, file: string) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;

  return yield* fs.readFileString(path.resolve(dir, name, file));
});

/** The packaged execute skill — the one carrying a verified output sample. */
const executeSkill = Effect.gen(function* () {
  const dir = yield* packageSkillsDir;

  return yield* read(dir, 'mf-prompts-execute', 'SKILL.md');
});

/**
 * The fenced block following a `<!-- verified-output:<name> -->` marker.
 * Returns undefined when the marker is absent, so a deleted sample fails
 * loudly rather than silently skipping the comparison.
 */
const documentedBlock = (markdown: string, name: string): string | undefined => {
  const marker = `<!-- verified-output:${name} -->`;
  const after = markdown.indexOf(marker);

  if (after === -1) return undefined;
  const fence = markdown.indexOf('```', after + marker.length);

  if (fence === -1) return undefined;
  const start = fence + '```'.length;
  const body = markdown.startsWith('\n', start) ? start + 1 : start;

  return markdown.slice(body, markdown.indexOf('```', body)).trimEnd();
};

/** The prompt file the skill's `inspect` sample describes. */
const samplePrompt = {
  name: 'commit-message',
  description: 'Draft a commit message.',
  template: 'Draft a message for {{files}}.\n{{#if scope}}Scope: {{scope}}{{else}}all{{/if}}',
  variables: [{ name: 'files' }, { name: 'scope', required: false }],
  skills: ['planning-git-commits'],
  model: 'opencode-go/deepseek-v4.1-flash',
};

Vitest.describe('packaged skills', () => {
  Vitest.it.effect('ships exactly the skills doctor installs', () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const dir = yield* packageSkillsDir;

      Vitest.expect((yield* fs.readDirectory(dir)).toSorted()).toStrictEqual([...SKILL_NAMES]);
    }).pipe(Effect.provide(NodeServices.layer)),
  );

  Vitest.it.effect.each(SKILL_NAMES)('%s: the installed copy is byte-identical', (name) =>
    Effect.gen(function* () {
      // `doctor` repairs drift here, but the test must not depend on that having
      // been run: a mismatch means the next `doctor` would rewrite a file the
      // package still ships.
      const installed = yield* installedSkillsDir;
      const shipped = yield* packageSkillsDir;

      for (const file of ['SKILL.md', 'CHANGELOG.md']) {
        Vitest.expect(yield* read(installed, name, file)).toBe(yield* read(shipped, name, file));
      }
    }).pipe(Effect.provide(NodeServices.layer)),
  );

  Vitest.it.effect.each(SKILL_NAMES)('%s: frontmatter name matches its directory', (name) =>
    Effect.gen(function* () {
      const markdown = yield* read(yield* packageSkillsDir, name, 'SKILL.md');

      Vitest.expect(/^name: (\S+)$/mu.exec(markdown)?.[1]).toBe(name);
    }).pipe(Effect.provide(NodeServices.layer)),
  );

  Vitest.it.effect.each(SKILL_NAMES)(
    '%s: frontmatter version is the newest changelog entry',
    (name) =>
      Effect.gen(function* () {
        const dir = yield* packageSkillsDir;
        const markdown = yield* read(dir, name, 'SKILL.md');
        const version = /^version: (\S+)$/mu.exec(markdown)?.[1];
        Vitest.expect(version).toBeDefined();
        const changelog = yield* read(dir, name, 'CHANGELOG.md');
        // The *newest* entry, not merely any entry: a version that appears further
        // down the changelog is exactly how a bump gets forgotten.
        const newest = /^## \[(\S+)\]/mu.exec(changelog)?.[1];
        Vitest.expect(version).toBe(newest);
      }).pipe(Effect.provide(NodeServices.layer)),
  );
});

Vitest.describe('mf-prompts-execute documented output', () => {
  Vitest.it.effect('shows the exact bytes mf prompts inspect prints for the sample prompt', () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const documented = documentedBlock(yield* executeSkill, 'inspect');
      Vitest.expect(documented).toBeDefined();
      const root = path.join('node_modules', '.tmp', 'mf-prompts-skill-docs');
      const store = path.join(root, '.agents', '@montflow', 'prompts');
      yield* fs.remove(root, { recursive: true, force: true });
      yield* fs.makeDirectory(store, { recursive: true });
      yield* fs.writeFileString(
        path.join(store, `${samplePrompt.name}.json`),
        toJson(samplePrompt),
      );
      const args = ['inspect', samplePrompt.name, '--dir', root];

      const result = yield* runCli(Cli.makeCommand(), args, {
        version: '0.0.0',
        program: 'mf prompts',
      });

      Vitest.expect(result.exitCode).toBe(0);
      Vitest.expect(result.stdout.trimEnd()).toBe(documented);
    }).pipe(Effect.provide(NodeServices.layer)),
  );
});

Vitest.describe('mf-prompts-execute claims', () => {
  Vitest.it.effect('only names subcommands the named surface actually implements', () =>
    Effect.gen(function* () {
      // The skill names the CLI two ways — `mf-prompts x` for the binary and
      // `/mf-prompts x` for the slash form — and a third surface, the menu,
      // whose actions are not CLI subcommands. Both are checked against their
      // own allow-list so a typo on either fails here.
      const cli = new Set([
        'doctor',
        'list',
        'show',
        'inspect',
        'execute',
        'render',
        'verify',
        'create',
        'modify',
        'delete',
        'help',
      ]);

      const menu = new Set([
        'browse',
        'create',
        'list',
        'show',
        'inspect',
        'execute',
        'render',
        'modify',
        'delete',
        'doctor',
        'help',
      ]);

      const markdown = yield* executeSkill;

      // The menu is matched first and removed, so its actions never leak into the
      // CLI list — `/mf-prompts` would otherwise look like a CLI command.
      const withoutMenu = markdown
        .replaceAll('packages/mf-prompts', '')
        .replaceAll('/mf-prompts', '\u0000');

      const cliNames = [...withoutMenu.matchAll(/(?:^|[`/\s])mf prompts ([a-z-]+)/gu)].map(
        (match) => match[1] ?? '',
      );

      const menuNames = [...markdown.matchAll(/(?<!packages)\/mf-prompts ([a-z-]+)/gu)].map(
        (match) => match[1] ?? '',
      );

      Vitest.expect(cliNames.length).toBeGreaterThan(0);

      for (const command of cliNames) Vitest.expect(cli.has(command)).toBe(true);

      for (const command of menuNames) Vitest.expect(menu.has(command)).toBe(true);
    }).pipe(Effect.provide(NodeServices.layer)),
  );

  Vitest.it.effect('documents the whole execute refusal vocabulary', () =>
    Effect.gen(function* () {
      // Each fragment is produced verbatim by prompt-execute or doctor. If one is
      // renamed, this fails before an agent greps for a stale phrase.
      const markdown = yield* executeSkill;

      for (const fragment of [
        'has no model',
        'needs N required values',
        'not valid Handlebars',
        'Prompts skills are not ready',
      ]) {
        Vitest.expect(markdown).toContain(fragment);
      }
    }).pipe(Effect.provide(NodeServices.layer)),
  );

  Vitest.it.effect('does not promise an exit code for a slash command', () =>
    Effect.gen(function* () {
      Vitest.expect(yield* executeSkill).not.toMatch(/non-zero exit|exit code of/iu);
    }).pipe(Effect.provide(NodeServices.layer)),
  );

  Vitest.it.effect('lists every doctor status the module can report', () =>
    Effect.gen(function* () {
      const markdown = yield* executeSkill;

      for (const status of ['ok', 'stale', 'mismatched', 'missing', 'installed', 'repaired']) {
        Vitest.expect(markdown).toContain(`\`${status}\``);
      }
    }).pipe(Effect.provide(NodeServices.layer)),
  );
});

Vitest.describe('mf-prompts-create claims', () => {
  const createSkill = Effect.gen(function* () {
    const dir = yield* packageSkillsDir;

    return yield* read(dir, 'mf-prompts-create', 'SKILL.md');
  });

  Vitest.it('works its own example: the prompt it teaches verifies clean', () => {
    const raw = toJson({
      name: 'commit-message',
      description: 'Draft a commit message.',
      template:
        '{{#if scope}}Some text this is the scope: {{scope}}\n{{else}}Use the git to determine the unstaged changes that must be included.{{/if}}',
      variables: [
        {
          name: 'scope',
          label: 'Scope',
          description: 'What to limit to',
          type: 'text',
          required: false,
          default: '',
        },
      ],
      skills: [],
      model: '',
    });

    Vitest.expect(Prompts.verifyPromptFile('commit-message', raw)).toStrictEqual({
      valid: true,
      issues: [],
    });
  });

  Vitest.it.effect('names every rule verifyPromptFile measures', () =>
    Effect.gen(function* () {
      const markdown = yield* createSkill;

      for (const item of [
        'valid JSON',
        'slug `name` matching the file name',
        'non-empty `description` and `template`',
        'template parses',
        'first-appearance order',
        'legal flat name',
        'both `required` and defaulted',
        'exactly one of `equals` or `truthy`',
        "uses one of that controller's options",
        'carries no `options`, `default`, or `required`',
        'no `{{#if}}` guards a controller that has no condition of its own',
      ]) {
        Vitest.expect(markdown).toContain(item);
      }
    }).pipe(Effect.provide(NodeServices.layer)),
  );

  Vitest.it.effect('delegates skill discovery and the self-check to the CLI', () =>
    Effect.gen(function* () {
      const markdown = yield* createSkill;
      // The CLI answers both questions the skill used to answer by hand: which
      // skills exist (`list`, with descriptions) and what the full file says
      // (`show`). A hand scan is no longer an acceptable substitute.
      Vitest.expect(markdown).toContain('mf skills list');
      Vitest.expect(markdown).toContain('mf skills show');
      // `verify` is the mandatory gate on create and again on modify, so the
      // command appears at least twice; losing either call fails here.
      Vitest.expect([...markdown.matchAll(/mf prompts verify/gu)].length).toBeGreaterThanOrEqual(2);
      Vitest.expect(markdown).toContain('bun run --cwd apps/cli cli prompts verify');
    }).pipe(Effect.provide(NodeServices.layer)),
  );

  Vitest.it.effect('documents every field the Variable schema has', () =>
    Effect.gen(function* () {
      const markdown = yield* createSkill;

      for (const field of ['name', 'label', 'description', 'type', 'required', 'default']) {
        Vitest.expect(markdown).toContain(`\`${field}\``);
      }
    }).pipe(Effect.provide(NodeServices.layer)),
  );
});
