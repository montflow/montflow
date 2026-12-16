import { NodeServices } from '@effect/platform-node';
import * as Vitest from '@effect/vitest';
import { Effect, FileSystem, Path, Stream } from 'effect';
import { ChildProcess, ChildProcessSpawner } from 'effect/process';

/**
 * The real `mf playbooks` command, spawned through the root `apps/cli` binary: tests positional
 * `<names>` shorthand, `show <names>` with 1 and 3 comma-separated playbooks, body-only output +
 * required-context footer, `.agents/@montflow/playbooks/extensions/`, lazy principles verification,
 * DAG cycle detection, and `kind` validation.
 */

/** Spawn `mf playbooks <args>`; the spawned process inherits the runner's env plus the update-check opt-out. */
const run = (args: ReadonlyArray<string>, env: Record<string, string> = {}) =>
  Effect.gen(function* () {
    const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
    const path = yield* Path.Path;
    const main = path.resolve(import.meta.dirname, '../../../../../../apps/cli/src/main.ts');

    const command = ChildProcess.make('bun', ['run', main, 'playbooks', ...args], {
      extendEnv: true,
      env: { MONTFLOW_NO_UPDATE_CHECK: '1', ...env },
    });

    const handle = yield* spawner.spawn(command);

    const [stdout, stderr, status] = yield* Effect.all(
      [
        Stream.mkString(Stream.decodeText(handle.stdout)),
        Stream.mkString(Stream.decodeText(handle.stderr)),
        handle.exitCode,
      ],
      { concurrency: 'unbounded' },
    );

    return { status, stdout, stderr };
  }).pipe(Effect.scoped);

/** Runs `use` against a fresh temp root that is removed when the effect ends. */
const withRoot = <A, E, R>(prefix: string, use: (root: string) => Effect.Effect<A, E, R>) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const root = yield* fs.makeTempDirectoryScoped({ prefix });

    return yield* use(root);
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer));

const put = (root: string, parts: ReadonlyArray<string>, file: string, text: string) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const dir = path.join(root, ...parts);
    yield* fs.makeDirectory(dir, { recursive: true });
    yield* fs.writeFileString(path.join(dir, file), text);
  });

const ALPHA_FOOTER = [
  '---',
  'Make sure you have in context:',
  '- principles: p1, p2',
  '  Run: mf principles p1,p2',
  '- skills: s1',
  '  Run: mf skills show s1',
  '',
].join('\n');

const EXPECTED_ALPHA = ['# Alpha', '', '1. Do alpha.', '', ALPHA_FOOTER].join('\n');

const EXPECTED_BATCH = [
  '# Alpha',
  '',
  '1. Do alpha.',
  '',
  '# Beta',
  '',
  '1. Do beta.',
  '',
  '## Local additions',
  '',
  '- Local beta rule.',
  '',
  '# Gamma',
  '',
  '1. Do gamma.',
  '',
  ALPHA_FOOTER,
].join('\n');

/** The three shipped playbooks plus a `beta` extension, written under `root`. */
const seed = (root: string) =>
  Effect.gen(function* () {
    yield* put(
      root,
      ['.agents', '@montflow', 'playbooks', 'alpha'],
      'PLAYBOOK.md',
      [
        '---',
        'name: alpha',
        'description: First playbook.',
        'kind: entry',
        'principles:',
        '  - p1',
        '  - p2',
        'skills:',
        '  - s1',
        '---',
        '',
        '# Alpha',
        '',
        '1. Do alpha.',
        '',
      ].join('\n'),
    );
    yield* put(
      root,
      ['.agents', '@montflow', 'playbooks', 'beta'],
      'PLAYBOOK.md',
      '---\nname: beta\ndescription: Second playbook.\nkind: primitive\n---\n\n# Beta\n\n1. Do beta.\n',
    );
    yield* put(
      root,
      ['.agents', '@montflow', 'playbooks', 'gamma'],
      'PLAYBOOK.md',
      '---\nname: gamma\ndescription: Third playbook.\nkind: execution\nplaybooks:\n  - alpha\n  - beta\n---\n\n# Gamma\n\n1. Do gamma.\n',
    );
    yield* put(
      root,
      ['.agents', '@montflow', 'playbooks', 'extensions', 'beta'],
      'PLAYBOOK.md',
      '---\nname: beta\nextends: beta\n---\n\n- Local beta rule.\n',
    );
  });

Vitest.describe('mf playbooks through the CLI', () => {
  Vitest.it.effect('lists shipped playbooks with extension source and extends', () =>
    withRoot('mf-playbooks-list-', (root) =>
      Effect.gen(function* () {
        yield* seed(root);

        const list = yield* run(['list', '--dir', root]);
        Vitest.expect(list.status).toBe(0);
        Vitest.expect(list.stdout.trim()).toBe(
          [
            'name=alpha description="First playbook." source=shipped',
            'name=beta description="Second playbook." source="extension extends=beta"',
            'name=gamma description="Third playbook." source=shipped',
          ].join('\n'),
        );
      }),
    ),
  );

  Vitest.it.effect('positional single shorthand strips frontmatter and prints the footer', () =>
    withRoot('mf-playbooks-single-', (root) =>
      Effect.gen(function* () {
        yield* seed(root);

        // positional single shorthand: mf playbooks alpha --dir <root>
        const single = yield* run(['alpha', '--dir', root]);
        Vitest.expect(single.status).toBe(0);
        Vitest.expect(single.stdout).toBe(EXPECTED_ALPHA);
        // Must strip YAML frontmatter and not emit `source=`.
        Vitest.expect(single.stdout).not.toContain('name: alpha');
        Vitest.expect(single.stdout).not.toContain('source=');
      }),
    ),
  );

  Vitest.it.effect('3-playbook batch matches between positional shorthand and explicit show', () =>
    withRoot('mf-playbooks-batch-', (root) =>
      Effect.gen(function* () {
        yield* seed(root);

        // positional 3-playbook batch: mf playbooks alpha,beta,gamma --dir <root>
        const posBatch = yield* run(['alpha,beta,gamma', '--dir', root]);
        Vitest.expect(posBatch.status).toBe(0);
        Vitest.expect(posBatch.stdout).toBe(EXPECTED_BATCH);

        // explicit `show` 3-playbook batch matches positional shorthand byte for byte
        const showBatch = yield* run(['show', 'alpha,beta,gamma', '--dir', root]);
        Vitest.expect(showBatch.status).toBe(0);
        Vitest.expect(showBatch.stdout).toBe(EXPECTED_BATCH);
      }),
    ),
  );

  Vitest.it.effect('unknown playbook names fail with exit 1', () =>
    withRoot('mf-playbooks-unknown-', (root) =>
      Effect.gen(function* () {
        yield* seed(root);

        Vitest.expect((yield* run(['nope', '--dir', root])).status).toBe(1);
        Vitest.expect((yield* run(['show', 'alpha,nope', '--dir', root])).status).toBe(1);
      }),
    ),
  );

  Vitest.it.effect('a local extension only requires its traits when the package is installed', () =>
    withRoot('mf-playbooks-traits-', (root) =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const store = ['.agents', '@montflow', 'playbooks'];
        yield* put(
          root,
          [...store, 'base'],
          'PLAYBOOK.md',
          '---\nname: base\ndescription: Base.\ntraits:\n  - service-retries\n---\n\n# Base\n\n1. Test.\n',
        );
        yield* put(
          root,
          [...store, 'extensions', 'local'],
          'PLAYBOOK.md',
          '---\nname: local\nextends: base\ntraits:\n  - service-retries\n  - child-errors\n---\n',
        );
        yield* put(
          root,
          [...store, 'parent'],
          'PLAYBOOK.md',
          '---\nname: parent\ndescription: Parent.\nplaybooks:\n  - local\n---\n\n# Parent\n\n1. Run local.\n',
        );
        yield* put(
          root,
          [...store, 'plain'],
          'PLAYBOOK.md',
          '---\nname: plain\ndescription: Plain.\n---\n\n# Plain\n\n1. Do plain.\n',
        );

        const env = { HOME: root, npm_config_prefix: root };
        const showUninstalled = yield* run(['show', 'parent', '--dir', root], env);
        Vitest.expect(showUninstalled.status).toBe(0);
        Vitest.expect(showUninstalled.stdout).not.toContain('- traits:');
        Vitest.expect(showUninstalled.stdout).not.toContain('mf traits evaluate');
        Vitest.expect(showUninstalled.stdout).not.toContain('mf traits show');

        const verify = () => run(['verify', 'local', '--dir', root], env);
        Vitest.expect((yield* verify()).status).toBe(0);

        const packages = path.join(root, 'node_modules', '@montflow');
        yield* fs.makeDirectory(packages, { recursive: true });
        yield* fs.symlink(
          path.resolve(import.meta.dirname, '../../../../../mf-traits'),
          path.join(packages, 'traits'),
        );

        const showWithTraits = yield* run(['show', 'parent', '--dir', root], env);
        Vitest.expect(showWithTraits.status).toBe(0);
        Vitest.expect(
          showWithTraits.stdout.endsWith(
            [
              '- traits: service-retries, child-errors',
              '  Before declaring this playbook done, run: mf traits evaluate --traits service-retries,child-errors --dir "$PWD"',
              '',
            ].join('\n'),
          ),
        ).toBe(true);
        Vitest.expect(showWithTraits.stdout).not.toContain('mf traits show');

        const showWithoutTraits = yield* run(['show', 'plain', '--dir', root], env);
        Vitest.expect(showWithoutTraits.status).toBe(0);
        Vitest.expect(
          showWithoutTraits.stdout.endsWith(
            [
              '- traits: all',
              '  Before declaring this playbook done, run: mf traits evaluate --dir "$PWD"',
              '',
            ].join('\n'),
          ),
        ).toBe(true);
        Vitest.expect(showWithoutTraits.stdout).not.toContain('mf traits show');

        const trait = (name: string) =>
          put(
            root,
            ['.agents', 'traits'],
            `${name}.md`,
            `---\nname: ${name}\nsubject: Service tests\nrequirement: Check calls.\npurpose: Document retries.\n---\n`,
          );

        yield* trait('service-retries');
        const missing = yield* verify();
        Vitest.expect(missing.status).toBe(1);
        Vitest.expect(missing.stdout).toContain('name=extension/local field=traits');
        Vitest.expect(missing.stdout).toContain("Trait 'child-errors'");
        Vitest.expect(missing.stdout).not.toContain('service-retries');
        yield* trait('child-errors');
        Vitest.expect((yield* verify()).status).toBe(0);
      }),
    ),
  );

  Vitest.it.effect(
    'verify handles lazy principles warning, strict principles error, kind, and cycles',
    () =>
      withRoot('mf-playbooks-verify-bin-', (root) =>
        Effect.gen(function* () {
          const fs = yield* FileSystem.FileSystem;
          const path = yield* Path.Path;
          yield* put(root, ['.agents', 'skills', 's1'], 'SKILL.md', 'x');
          yield* put(
            root,
            ['.agents', '@montflow', 'playbooks', 'alpha'],
            'PLAYBOOK.md',
            '---\nname: alpha\ndescription: Alpha.\nkind: entry\nskills:\n  - s1\nprinciples:\n  - p1\n---\n\n# Alpha\n\n1. Step.\n',
          );
          // Extensions dir exists inside playbooks store; must be skipped when scanning shipped playbooks.
          yield* put(
            root,
            ['.agents', '@montflow', 'playbooks', 'extensions', 'local'],
            'PLAYBOOK.md',
            '---\nname: local\ndescription: Local.\nkind: primitive\n---\n\n# Local\n\n1. Step.\n',
          );

          // Principles not installed -> warning only, exit code 0!
          const lazyVerify = yield* run(['verify', '--all', '--dir', root]);
          Vitest.expect(lazyVerify.status).toBe(0);
          Vitest.expect(lazyVerify.stdout).toContain('level=warn name=alpha field=principles');
          Vitest.expect(
            (yield* run(['verify', '--all', '--dir', root, '--count'])).stdout.trim(),
          ).toBe('1');

          // Once principles store exists, missing principle fails with exit code 1.
          yield* fs.makeDirectory(path.join(root, '.agents', '@montflow', 'principles'), {
            recursive: true,
          });
          const strictVerify = yield* run(['verify', '--all', '--dir', root]);
          Vitest.expect(strictVerify.status).toBe(1);
          Vitest.expect(strictVerify.stdout).toContain('level=error name=alpha field=principles');

          // Install the principle -> passes cleanly.
          yield* put(root, ['.agents', '@montflow', 'principles', 'p1'], 'PRINCIPLE.md', 'x');
          Vitest.expect((yield* run(['verify', '--all', '--dir', root])).status).toBe(0);

          // Add a cycle -> fails with exit code 1.
          yield* put(
            root,
            ['.agents', '@montflow', 'playbooks', 'cyc'],
            'PLAYBOOK.md',
            '---\nname: cyc\ndescription: Cyc.\nplaybooks:\n  - cyc\n---\n\n# Cyc\n\n1. Step.\n',
          );
          const cycVerify = yield* run(['verify', 'cyc', '--dir', root]);
          Vitest.expect(cycVerify.status).toBe(1);
          Vitest.expect(cycVerify.stdout).toContain('Circular playbook reference: cyc -> cyc.');

          // Invalid kind -> fails with exit code 1.
          yield* put(
            root,
            ['.agents', '@montflow', 'playbooks', 'bad-kind'],
            'PLAYBOOK.md',
            '---\nname: bad-kind\ndescription: Bad kind.\nkind: bogus\n---\n\n# Bad\n\n1. Step.\n',
          );
          const kindVerify = yield* run(['verify', 'bad-kind', '--dir', root]);
          Vitest.expect(kindVerify.status).toBe(1);
          Vitest.expect(kindVerify.stdout).toContain('level=error name=bad-kind field=kind');
        }),
      ),
  );

  Vitest.it.effect('list filters by source and name, and --count counts after the filter', () =>
    withRoot('mf-playbooks-list-filter-', (root) =>
      Effect.gen(function* () {
        yield* seed(root);

        Vitest.expect((yield* run(['list', '--count', '--dir', root])).stdout.trim()).toBe('3');
        Vitest.expect(
          (yield* run([
            'list',
            '--source',
            'shipped',
            '--name',
            'g*',
            '--count',
            '--dir',
            root,
          ])).stdout.trim(),
        ).toBe('1');

        const extension = yield* run(['list', '--source', 'extension', '--dir', root]);
        Vitest.expect(extension.status).toBe(0);
        Vitest.expect(extension.stdout.trim()).toBe(
          'name=beta description="Second playbook." source="extension extends=beta"',
        );

        const names = yield* run(['list', '--name', '?eta', '--names-only', '--dir', root]);
        Vitest.expect(names.status).toBe(0);
        Vitest.expect(names.stdout).toBe('name=beta\n');

        // The root command with no name is the same list: the flags apply there too.
        Vitest.expect((yield* run(['--name', 'alpha', '--dir', root])).stdout.trim()).toBe(
          'name=alpha description="First playbook." source=shipped',
        );
      }),
    ),
  );

  Vitest.it.effect('list refuses an unknown source and --names-only with --fields', () =>
    withRoot('mf-playbooks-list-usage-', (root) =>
      Effect.gen(function* () {
        yield* seed(root);

        const badSource = yield* run(['list', '--source', 'bogus', '--dir', root]);
        Vitest.expect(badSource.status).toBe(2);
        Vitest.expect(badSource.stderr).toContain('unknown source: bogus');
        Vitest.expect(badSource.stderr).toContain('fix: --source shipped|extension');

        const both = yield* run(['list', '--names-only', '--fields', 'name', '--dir', root]);
        Vitest.expect(both.status).toBe(2);
        Vitest.expect(both.stderr).toContain('--names-only and --fields cannot be combined');
      }),
    ),
  );

  Vitest.it.effect('show --section prints one heading section and refuses a bad one', () =>
    withRoot('mf-playbooks-section-', (root) =>
      Effect.gen(function* () {
        yield* put(
          root,
          ['.agents', '@montflow', 'playbooks', 'guide'],
          'PLAYBOOK.md',
          '---\nname: guide\ndescription: Guide.\n---\n\n# Guide\n\nIntro.\n\n## Rules\n\n1. Do the rule.\n\n## Reply\n\nSay done.\n',
        );

        const rules = yield* run(['show', 'guide', '--section', 'Rules', '--dir', root]);
        Vitest.expect(rules.status).toBe(0);
        Vitest.expect(rules.stdout).toBe('## Rules\n\n1. Do the rule.\n');

        // Heading match is case-insensitive; the positional shorthand takes the same flag.
        const reply = yield* run(['guide', '--section', 'reply', '--dir', root]);
        Vitest.expect(reply.status).toBe(0);
        Vitest.expect(reply.stdout).toBe('## Reply\n\nSay done.\n');

        const missing = yield* run(['show', 'guide', '--section', 'Nope', '--dir', root]);
        Vitest.expect(missing.status).toBe(1);
        Vitest.expect(missing.stderr).toContain('no section "Nope" in guide');
        Vitest.expect(missing.stderr).toContain('fix: mf playbooks show guide');

        const several = yield* run(['show', 'alpha,beta', '--section', 'Rules', '--dir', root]);
        Vitest.expect(several.status).toBe(2);
        Vitest.expect(several.stderr).toContain('--section takes exactly one playbook');

        // --deep prints whole bodies, so it never pairs with --section, in either form.
        for (const args of [['show', 'guide'], ['guide']]) {
          const deep = yield* run([...args, '--section', 'Rules', '--deep', '--dir', root]);
          Vitest.expect(deep.status).toBe(2);
          Vitest.expect(deep.stderr).toContain(
            '--section prints one section; it cannot be combined with --deep or --skip',
          );
        }
      }),
    ),
  );
});

const EXTENSIONS = ['.agents', '@montflow', 'playbooks', 'extensions'];

const readExtension = (root: string, name: string) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;

    return yield* fs.readFileString(path.join(root, ...EXTENSIONS, name, 'PLAYBOOK.md'));
  });

const exists = (root: string, parts: ReadonlyArray<string>) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;

    return yield* fs.exists(path.join(root, ...parts));
  });

/** Shipped `alpha` and `beta` with no references, plus the skill `s1`, and no extensions. */
const seedShipped = (root: string) =>
  Effect.gen(function* () {
    yield* put(
      root,
      ['.agents', '@montflow', 'playbooks', 'alpha'],
      'PLAYBOOK.md',
      '---\nname: alpha\nkind: entry\ndescription: First playbook.\n---\n\n# Alpha\n\n1. Do alpha.\n',
    );
    yield* put(
      root,
      ['.agents', '@montflow', 'playbooks', 'beta'],
      'PLAYBOOK.md',
      '---\nname: beta\ndescription: Second playbook.\n---\n\n# Beta\n\n1. Do beta.\n',
    );
    yield* put(root, ['.agents', 'skills', 's1'], 'SKILL.md', '---\nname: s1\n---\n');
  });

const DELTA =
  '---\nname: delta\nkind: execution\ndescription: "Delta playbook."\nskills:\n  - s1\nplaybooks:\n  - alpha\n---\n\n# Delta\n\n1. Do delta.\n';

const createDelta = (root: string) =>
  run([
    'create',
    'delta',
    '--description',
    'Delta playbook.',
    '--kind',
    'execution',
    '--skills',
    's1',
    '--playbooks',
    'alpha',
    '--body',
    '# Delta\n\n1. Do delta.',
    '--dir',
    root,
  ]);

Vitest.describe('mf playbooks create and modify through the CLI', () => {
  Vitest.it.effect('create adds, replaces, and extends, and show reads what it wrote', () =>
    withRoot('mf-playbooks-create-', (root) =>
      Effect.gen(function* () {
        yield* seedShipped(root);

        const adds = yield* createDelta(root);
        Vitest.expect(adds.status).toBe(0);
        Vitest.expect(adds.stdout).toBe(
          'name=delta description="Delta playbook." source=extension\n',
        );
        Vitest.expect(yield* readExtension(root, 'delta')).toBe(DELTA);

        const replaces = yield* run([
          'create',
          'beta',
          '--description',
          'Local beta.',
          '--body',
          '# Beta\n\n1. Do beta here.',
          '--dir',
          root,
        ]);

        Vitest.expect(replaces.status).toBe(0);
        Vitest.expect(replaces.stdout).toBe(
          'name=beta description="Local beta." source="extension replaces=beta"\n',
        );

        const extending = yield* run([
          'create',
          'alpha',
          '--extends',
          'alpha',
          '--description',
          'First playbook, here.',
          '--body=- Local rule.',
          '--verbose',
          '--dir',
          root,
        ]);

        Vitest.expect(extending.status).toBe(0);
        Vitest.expect(extending.stdout).toBe(
          'name=alpha description="First playbook, here." source="extension extends=alpha" path=.agents/@montflow/playbooks/extensions/alpha/PLAYBOOK.md\n',
        );

        const alpha = yield* run(['show', 'alpha', '--dir', root]);
        Vitest.expect(alpha.stdout).toBe(
          '# Alpha\n\n1. Do alpha.\n\n## Local additions\n\n- Local rule.\n',
        );

        const delta = yield* run(['show', 'delta', '--dir', root]);
        Vitest.expect(delta.stdout).toBe(
          [
            '# Delta',
            '',
            '1. Do delta.',
            '',
            '---',
            'Make sure you have in context:',
            '- skills: s1',
            '  Run: mf skills show s1',
            '- playbooks: alpha',
            '  Run: mf playbooks alpha',
            '',
          ].join('\n'),
        );
      }),
    ),
  );

  Vitest.it.effect('create refuses an existing extension and leaves it unchanged', () =>
    withRoot('mf-playbooks-create-twice-', (root) =>
      Effect.gen(function* () {
        yield* seedShipped(root);
        yield* createDelta(root);

        const again = yield* run([
          'create',
          'delta',
          '--description',
          'Other.',
          '--body',
          '# Other\n\n1. Other.',
          '--dir',
          root,
        ]);

        Vitest.expect(again.status).toBe(1);
        Vitest.expect(again.stderr).toContain('fix: mf playbooks modify delta');
        Vitest.expect(yield* readExtension(root, 'delta')).toBe(DELTA);
      }),
    ),
  );

  Vitest.it.effect('create rejects an invalid document and writes nothing', () =>
    withRoot('mf-playbooks-create-invalid-', (root) =>
      Effect.gen(function* () {
        yield* seedShipped(root);

        const invalid = yield* run([
          'create',
          'delta',
          '--description',
          'Delta playbook.',
          '--kind',
          'nope',
          '--skills',
          'missing',
          '--body',
          '# Delta\n\n1. Do delta.',
          '--dir',
          root,
        ]);

        Vitest.expect(invalid.status).toBe(1);
        Vitest.expect(invalid.stderr).toContain('kind: ');
        Vitest.expect(invalid.stderr).toContain('skills: ');

        const unknownTarget = yield* run([
          'create',
          'delta',
          '--extends',
          'nope',
          '--description',
          'Delta playbook.',
          '--body=- Rule.',
          '--dir',
          root,
        ]);

        Vitest.expect(unknownTarget.status).toBe(1);
        Vitest.expect(unknownTarget.stderr).toContain('extends: ');

        const escape = yield* run([
          'create',
          '../escape',
          '--description',
          'Escape.',
          '--body',
          '# Escape\n\n1. Out.',
          '--dir',
          root,
        ]);

        Vitest.expect(escape.status).toBe(1);
        Vitest.expect(yield* exists(root, EXTENSIONS)).toBe(false);
        Vitest.expect(yield* exists(root, ['.agents', '@montflow', 'playbooks', 'escape'])).toBe(
          false,
        );
      }),
    ),
  );

  Vitest.it.effect('create keeps a quoted description valid YAML and refuses mixed quotes', () =>
    withRoot('mf-playbooks-create-quotes-', (root) =>
      Effect.gen(function* () {
        yield* seedShipped(root);

        const create = (description: string) =>
          run([
            'create',
            'delta',
            '--description',
            description,
            '--body',
            '# Delta\n\n1. Do delta.',
            '--dir',
            root,
          ]);

        const mixed = yield* create(`The "team's" playbook.`);
        Vitest.expect(mixed.status).toBe(1);
        Vitest.expect(yield* exists(root, EXTENSIONS)).toBe(false);

        const quoted = yield* create('The "delta" playbook.');
        Vitest.expect(quoted.status).toBe(0);
        Vitest.expect(yield* readExtension(root, 'delta')).toContain(
          `description: 'The "delta" playbook.'\n`,
        );

        const listed = yield* run(['list', '--source', 'extension', '--json', '--dir', root]);
        Vitest.expect(listed.stdout).toContain('"description":"The \\"delta\\" playbook."');
      }),
    ),
  );

  Vitest.it.effect('modify keeps omitted fields, and a rerun leaves the file byte-identical', () =>
    withRoot('mf-playbooks-modify-', (root) =>
      Effect.gen(function* () {
        yield* seedShipped(root);
        yield* createDelta(root);

        const args = ['modify', 'delta', '--body', '# Delta\n\n1. Do delta twice.', '--dir', root];
        const first = yield* run(args);
        Vitest.expect(first.status).toBe(0);
        Vitest.expect(first.stdout).toBe(
          'name=delta description="Delta playbook." source=extension\n',
        );
        const written = yield* readExtension(root, 'delta');
        Vitest.expect(written).toBe(DELTA.replace('Do delta.', 'Do delta twice.'));

        const rerun = yield* run(args);
        Vitest.expect(rerun.status).toBe(0);
        Vitest.expect(rerun.stdout).toBe(first.stdout);
        Vitest.expect(yield* readExtension(root, 'delta')).toBe(written);

        const cleared = yield* run(['modify', 'delta', '--skills=', '--kind=', '--dir', root]);
        Vitest.expect(cleared.status).toBe(0);
        Vitest.expect(yield* readExtension(root, 'delta')).toBe(
          '---\nname: delta\ndescription: "Delta playbook."\nplaybooks:\n  - alpha\n---\n\n# Delta\n\n1. Do delta twice.\n',
        );
      }),
    ),
  );

  Vitest.it.effect(
    'modify refuses a name with no extension and never copies the shipped file',
    () =>
      withRoot('mf-playbooks-modify-missing-', (root) =>
        Effect.gen(function* () {
          yield* seedShipped(root);

          const missing = yield* run([
            'modify',
            'alpha',
            '--body',
            '# Alpha\n\n1. New.',
            '--dir',
            root,
          ]);

          Vitest.expect(missing.status).toBe(1);
          Vitest.expect(missing.stderr).toContain('fix: mf playbooks create alpha');
          Vitest.expect(yield* exists(root, EXTENSIONS)).toBe(false);

          const empty = yield* run(['modify', 'alpha', '--dir', root]);
          Vitest.expect(empty.status).toBe(2);
        }),
      ),
  );
});
