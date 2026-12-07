import { NodeFileSystem, NodePath as PlatformPath } from '@effect/platform-node';
import * as Vitest from '@effect/vitest';
import { Effect, FileSystem, Layer, Path } from 'effect';
import { Engines } from '../index.js';

const TestLive = Layer.provideMerge(
  Engines.Live,
  Layer.mergeAll(NodeFileSystem.layer, PlatformPath.layer),
);

/** A fresh temp root, removed when the test's scope closes. */
const freshRoot = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;

  return yield* fs.makeTempDirectoryScoped({ prefix: 'mf-playbooks-cli-' });
});

const SHIPPED = ['.agents', '@montflow', 'playbooks'];

const EXTENSIONS = ['.agents', '@montflow', 'playbooks', 'extensions'];

const put = (root: string, parts: ReadonlyArray<string>, file: string, text: string) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const dir = path.join(root, ...parts);
    yield* fs.makeDirectory(dir, { recursive: true });
    yield* fs.writeFileString(path.join(dir, file), text);
  });

const write = (root: string, name: string, text: string) =>
  put(root, [...SHIPPED, name], 'PLAYBOOK.md', text);

const extend = (root: string, name: string, text: string) =>
  put(root, [...EXTENSIONS, name], 'PLAYBOOK.md', text);

const GOOD = (name: string): string =>
  `---\nname: ${name}\ndescription: Run ${name}.\n---\n\n# ${name}\n\n1. Step for ${name}.\n`;

Vitest.describe('engines', () => {
  Vitest.it.effect('list renders one index line per playbook', () =>
    Effect.gen(function* () {
      const root = yield* freshRoot;
      yield* write(root, 'beta', GOOD('beta'));
      yield* write(root, 'alpha', GOOD('alpha'));
      const rows = yield* Engines.list(root);
      Vitest.expect(rows.map((row) => row.name)).toEqual(['alpha', 'beta']);
    }).pipe(Effect.provide(TestLive)),
  );

  Vitest.it.effect(
    'show strips frontmatter, appends context footer, supports 3-item batch reads, and refuses unknown names',
    () =>
      Effect.gen(function* () {
        const root = yield* freshRoot;
        yield* write(
          root,
          'alpha',
          '---\nname: alpha\ndescription: Run alpha.\nprinciples:\n  - p1\n  - p2\nskills:\n  - s1\n---\n\n# Alpha\n\n1. Step A.\n',
        );
        yield* write(root, 'beta', GOOD('beta'));
        yield* write(
          root,
          'gamma',
          '---\nname: gamma\ndescription: Run gamma.\nplaybooks:\n  - alpha\n  - beta\n---\n\n# Gamma\n\n1. Step G.\n',
        );

        const single = yield* Engines.show(root, 'alpha');
        Vitest.expect(single).toBe(
          [
            '# Alpha',
            '',
            '1. Step A.',
            '',
            '---',
            'Make sure you have in context:',
            '- principles: p1, p2',
            '  Run: mf principles p1,p2',
            '- skills: s1',
            '',
          ].join('\n'),
        );

        const batchThree = yield* Engines.show(root, 'alpha,beta,gamma');
        Vitest.expect(batchThree).toBe(
          [
            '# Alpha',
            '',
            '1. Step A.',
            '',
            '---',
            'Make sure you have in context:',
            '- principles: p1, p2',
            '  Run: mf principles p1,p2',
            '- skills: s1',
            '',
            '# beta',
            '',
            '1. Step for beta.',
            '',
            '# Gamma',
            '',
            '1. Step G.',
            '',
            '---',
            'Make sure you have in context:',
            '- playbooks: alpha, beta',
            '  Run: mf playbooks alpha,beta',
            '',
          ].join('\n'),
        );

        const refusal = yield* Engines.show(root, 'alpha,nope').pipe(Effect.flip);
        Vitest.expect(refusal).toBe(
          "Unknown playbook 'nope'. Run `mf playbooks list` to see the store.",
        );
      }).pipe(Effect.provide(TestLive)),
  );

  Vitest.it.effect(
    'verify warns when principles are not installed, errors once principles store exists, and detects cycles',
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const root = yield* freshRoot;
        yield* write(root, 'alpha', GOOD('alpha'));
        yield* write(
          root,
          'needs-principle',
          '---\nname: needs-principle\ndescription: Needs principle.\nprinciples:\n  - ghost\n---\n\n# B\n\n1. Step.\n',
        );
        // Principles store does not exist yet -> warning only, issueCount === 0.
        const lazy = yield* Engines.verify(root);
        Vitest.expect(lazy.issueCount).toBe(0);
        Vitest.expect(lazy.warningCount).toBe(1);
        Vitest.expect(
          lazy.entries.flatMap((entry) => entry.result.issues.map((issue) => issue.field)),
        ).toEqual(['principles']);

        // Once .agents/@montflow/principles exists, missing principle becomes an error.
        yield* fs.makeDirectory(path.join(root, '.agents', '@montflow', 'principles'), {
          recursive: true,
        });
        const all = yield* Engines.verify(root);
        Vitest.expect(all.issueCount).toBe(1);
        Vitest.expect(
          all.entries.flatMap((entry) => entry.result.issues.map((issue) => issue.message)),
        ).toContain(
          `Principle 'ghost' does not exist at ${root}/.agents/@montflow/principles/ghost/PRINCIPLE.md.`,
        );

        // Creating the principle resolves it.
        yield* put(root, ['.agents', '@montflow', 'principles', 'ghost'], 'PRINCIPLE.md', 'x');
        const resolved = yield* Engines.verify(root, { name: 'needs-principle' });
        Vitest.expect(resolved.issueCount).toBe(0);

        // Add a cycle: cyc-a -> cyc-b -> cyc-a.
        yield* write(
          root,
          'cyc-a',
          '---\nname: cyc-a\ndescription: A.\nplaybooks:\n  - cyc-b\n---\n\n# A\n\n1. Step.\n',
        );
        yield* write(
          root,
          'cyc-b',
          '---\nname: cyc-b\ndescription: B.\nplaybooks:\n  - cyc-a\n---\n\n# B\n\n1. Step.\n',
        );
        const cyclic = yield* Engines.verify(root, { name: 'cyc-a' });
        Vitest.expect(cyclic.issueCount).toBe(1);
        Vitest.expect(
          cyclic.entries.flatMap((entry) => entry.result.issues.map((issue) => issue.message)),
        ).toContain('Circular playbook reference: cyc-a -> cyc-b -> cyc-a.');

        const missing = yield* Engines.verify(root, { name: 'nope' });
        Vitest.expect(missing.issueCount).toBe(1);
        const both = yield* Engines.verify(root, { name: 'alpha', all: true }).pipe(Effect.flip);
        Vitest.expect(both).toContain('not both');
      }).pipe(Effect.provide(TestLive)),
  );

  Vitest.it.effect(
    'extensions under .agents/@montflow/playbooks/extensions extend, replace, and add',
    () =>
      Effect.gen(function* () {
        const root = yield* freshRoot;
        yield* write(root, 'alpha', GOOD('alpha'));
        yield* write(root, 'beta', GOOD('beta'));
        yield* write(root, 'kept', GOOD('kept'));
        yield* extend(
          root,
          'alpha',
          '---\nname: alpha\nextends: alpha\nprinciples:\n  - local-rule\n---\n\n- Also check.\n',
        );
        yield* extend(root, 'beta', GOOD('beta').replace('Run beta.', 'Ours.'));
        yield* extend(root, 'gamma', GOOD('gamma'));
        yield* put(
          root,
          ['.agents', '@montflow', 'principles', 'extensions', 'local-rule'],
          'PRINCIPLE.md',
          'x',
        );

        const rows = yield* Engines.list(root);
        Vitest.expect(rows.map((row) => row.name)).toEqual(['alpha', 'beta', 'gamma', 'kept']);
        Vitest.expect(rows.map((row) => row.source.kind)).toEqual([
          'extension',
          'extension',
          'extension',
          'shipped',
        ]);

        Vitest.expect(yield* Engines.show(root, 'alpha')).toBe(
          [
            '# alpha',
            '',
            '1. Step for alpha.',
            '',
            '## Local additions',
            '',
            '- Also check.',
            '',
            '---',
            'Make sure you have in context:',
            '- principles: local-rule',
            '  Run: mf principles local-rule',
            '',
          ].join('\n'),
        );

        const clean = yield* Engines.verify(root);
        Vitest.expect(clean.entries.map((entry) => entry.name)).toStrictEqual([
          'alpha',
          'beta',
          'kept',
          'extension/alpha',
          'extension/beta',
          'extension/gamma',
        ]);
        Vitest.expect(clean.issueCount).toBe(0);

        yield* extend(root, 'delta', '---\nname: delta\nextends: ghost\n---\n');
        const broken = yield* Engines.verify(root);
        Vitest.expect(
          broken.entries.flatMap((entry) =>
            entry.result.issues.map((issue) => `${entry.name} [${issue.field}] ${issue.message}`),
          ),
        ).toContain("extension/delta [extends] Must name a shipped playbook; 'ghost' is not one.");
      }).pipe(Effect.provide(TestLive)),
  );
});
