import { NodeServices } from '@effect/platform-node';
import { Effect, Schema, Stream } from 'effect';
import { FileSystem } from 'effect/FileSystem';
import { Path } from 'effect/Path';
import { ChildProcess, ChildProcessSpawner } from 'effect/process';
import * as Vitest from '@effect/vitest';
import { CLIS, packageDir } from '../index.js';

const fromJson = Schema.decodeUnknownSync(Schema.fromJsonString(Schema.Unknown));

const toPrettyJson = Schema.encodeSync(Schema.fromJsonString(Schema.Unknown, { space: 2 }));

/**
 * The release guard must fail on the drift it exists to catch, not merely pass
 * on today's tree. Each fixture is a copy of the real config/manifests with one
 * fact broken, and the real script is spawned against it.
 */

interface RunResult {
  readonly status: number;
  readonly stdout: string;
  readonly stderr: string;
}

/** Run a command to completion and collect its exit status and both output streams. */
const runProcess = (
  command: string,
  args: ReadonlyArray<string>,
  options?: ChildProcess.CommandOptions,
) =>
  Effect.gen(function* () {
    const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;

    const child = yield* spawner.spawn(
      ChildProcess.make(command, args, { ...options, stdin: 'ignore' }),
    );

    const [status, stdout, stderr] = yield* Effect.all(
      [
        child.exitCode,
        Stream.mkString(Stream.decodeText(child.stdout)),
        Stream.mkString(Stream.decodeText(child.stderr)),
      ],
      { concurrency: 'unbounded' },
    );

    return { status, stdout, stderr } satisfies RunResult;
  }).pipe(Effect.scoped);

const packageRoot = Effect.gen(function* () {
  const path = yield* Path;

  return path.resolve(import.meta.dirname, '../../../..');
});

const scriptPath = Effect.gen(function* () {
  const path = yield* Path;

  return path.join(yield* packageRoot, 'scripts/check-release.ts');
});

/** Copy the guarded files into a throwaway root. */
const fixture = () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem;
    const path = yield* Path;
    const pkgRoot = yield* packageRoot;
    const root = yield* fs.makeTempDirectoryScoped({ prefix: 'mf-release-guard-' });

    const sources = CLIS.flatMap((name) => [
      {
        from: path.join(pkgRoot, '../../', packageDir(name), 'package.json'),
        to: path.join(root, packageDir(name), 'package.json'),
      },
      {
        from: path.join(pkgRoot, '../../', packageDir(name), 'CHANGELOG.md'),
        to: path.join(root, packageDir(name), 'CHANGELOG.md'),
      },
    ]);

    const copies = [
      {
        from: path.join(pkgRoot, '../../.changeset/config.json'),
        to: path.join(root, '.changeset/config.json'),
      },
      {
        from: path.join(pkgRoot, '../../README.md'),
        to: path.join(root, 'README.md'),
      },
      ...sources,
    ];

    for (const { from, to } of copies) {
      yield* fs.makeDirectory(path.dirname(to), { recursive: true });
      yield* fs.copyFile(from, to);
    }

    return root;
  });

const runGuard = (root: string) =>
  Effect.gen(function* () {
    return yield* runProcess('bun', ['run', yield* scriptPath, '--root', root]);
  });

interface MutableManifest {
  name?: string;
  version?: string;
  private?: boolean;
  publishConfig?: { access?: string };
  scripts?: Record<string, string>;
  files?: string[];
  bin?: Record<string, string>;
}

const editManifest = (root: string, name: string, edit: (value: MutableManifest) => void) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem;
    const path = yield* Path;
    const file = path.join(root, packageDir(name), 'package.json');
    // SAFETY: the fixture writes this manifest itself; the edit reads only the fields it changes.
    const manifest = fromJson(yield* fs.readFileString(file)) as MutableManifest;
    edit(manifest);
    yield* fs.writeFileString(file, `${toPrettyJson(manifest)}\n`);
  });

Vitest.layer(NodeServices.layer)('release guard runtime', (it) => {
  it.effect('passes on the repository tree', () =>
    Effect.gen(function* () {
      const path = yield* Path;
      const result = yield* runGuard(path.resolve(yield* packageRoot, '../..'));
      Vitest.expect(result.status, result.stderr).toBe(0);
    }),
  );

  it.effect('fails when the release-group versions disagree', () =>
    Effect.gen(function* () {
      const root = yield* fixture();

      yield* editManifest(root, '@montflow/prompts', (manifest) => {
        manifest.version = '9.9.9';
      });
      const result = yield* runGuard(root);
      Vitest.expect(result.status).toBe(1);
      Vitest.expect(result.stderr).toContain('versions disagree');
    }),
  );

  it.effect('fails when a package sets private: true', () =>
    Effect.gen(function* () {
      const root = yield* fixture();

      yield* editManifest(root, '@montflow/skills', (manifest) => {
        manifest.private = true;
      });
      const result = yield* runGuard(root);
      Vitest.expect(result.status).toBe(1);
      Vitest.expect(result.stderr).toContain('publishable package');
    }),
  );

  it.effect('fails when publishConfig.access is not public', () =>
    Effect.gen(function* () {
      const root = yield* fixture();

      yield* editManifest(root, '@montflow/cli', (manifest) => {
        manifest.publishConfig = { access: 'restricted' };
      });
      const result = yield* runGuard(root);
      Vitest.expect(result.status).toBe(1);
      Vitest.expect(result.stderr).toContain('publishConfig');
    }),
  );

  it.effect('fails when scripts.build or files dist is missing', () =>
    Effect.gen(function* () {
      const noBuild = yield* fixture();
      const noDist = yield* fixture();

      yield* editManifest(noBuild, '@montflow/skills', (manifest) => {
        if (manifest.scripts !== undefined) delete manifest.scripts.build;
      });
      yield* editManifest(noDist, '@montflow/skills', (manifest) => {
        manifest.files = ['src'];
      });
      const buildResult = yield* runGuard(noBuild);
      const distResult = yield* runGuard(noDist);
      Vitest.expect(buildResult.status).toBe(1);
      Vitest.expect(buildResult.stderr).toContain('scripts.build');
      Vitest.expect(distResult.status).toBe(1);
      Vitest.expect(distResult.stderr).toContain('"dist"');
    }),
  );

  it.effect('fails when @montflow/cli loses bin.mf', () =>
    Effect.gen(function* () {
      const root = yield* fixture();

      yield* editManifest(root, '@montflow/cli', (manifest) => {
        manifest.bin = { mf: './dist/other.js' };
      });
      const result = yield* runGuard(root);
      Vitest.expect(result.status).toBe(1);
      Vitest.expect(result.stderr).toContain('./dist/mf.js');
    }),
  );

  it.effect('fails when a CHANGELOG loses the release model', () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem;
      const path = yield* Path;
      const root = yield* fixture();

      yield* fs.writeFileString(
        path.join(root, packageDir('@montflow/prompts'), 'CHANGELOG.md'),
        '# Changelog\n',
      );
      const result = yield* runGuard(root);
      Vitest.expect(result.status).toBe(1);
      Vitest.expect(result.stderr).toContain('release model');
    }),
  );
});

interface MutableConfig {
  fixed?: unknown;
  ignore?: string[];
  access?: string;
}

const editConfig = (root: string, edit: (value: MutableConfig) => void) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem;
    const path = yield* Path;
    const file = path.join(root, '.changeset', 'config.json');
    // SAFETY: the fixture writes this config itself; the edit reads only its listed fields.
    const config = fromJson(yield* fs.readFileString(file)) as MutableConfig;
    edit(config);
    yield* fs.writeFileString(file, `${toPrettyJson(config)}\n`);
  });

Vitest.layer(NodeServices.layer)('release guard drift branches runtime', (it) => {
  it.effect('fails when the fixed group loses a package', () =>
    Effect.gen(function* () {
      const root = yield* fixture();

      yield* editConfig(root, (config) => {
        config.fixed = [['@montflow/cli', '@montflow/skills']];
      });
      Vitest.expect((yield* runGuard(root)).status).toBe(1);
    }),
  );

  it.effect('fails when @montflow/core joins the fixed group', () =>
    Effect.gen(function* () {
      const root = yield* fixture();

      yield* editConfig(root, (config) => {
        config.fixed = [[...CLIS.slice(0, -1), '@montflow/core']];
      });
      const result = yield* runGuard(root);
      Vitest.expect(result.status).toBe(1);
      Vitest.expect(result.stderr).toContain('@montflow/core');
    }),
  );

  it.effect('fails when a package is ignored or changeset access is not public', () =>
    Effect.gen(function* () {
      const ignored = yield* fixture();
      const restricted = yield* fixture();

      yield* editConfig(ignored, (config) => {
        config.ignore = ['@montflow/skills'];
      });
      yield* editConfig(restricted, (config) => {
        config.access = 'restricted';
      });
      Vitest.expect((yield* runGuard(ignored)).status).toBe(1);
      Vitest.expect((yield* runGuard(restricted)).status).toBe(1);
    }),
  );

  it.effect('fails when a manifest loses its version or name', () =>
    Effect.gen(function* () {
      const missingVersion = yield* fixture();
      const renamed = yield* fixture();

      yield* editManifest(missingVersion, '@montflow/skills', (manifest) => {
        delete manifest.version;
      });
      yield* editManifest(renamed, '@montflow/skills', (manifest) => {
        manifest.name = '@montflow/phantom';
      });
      Vitest.expect((yield* runGuard(missingVersion)).status).toBe(1);
      Vitest.expect((yield* runGuard(renamed)).status).toBe(1);
    }),
  );

  it.effect('fails when a CHANGELOG is absent', () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem;
      const path = yield* Path;
      const root = yield* fixture();

      yield* fs.remove(path.join(root, packageDir('@montflow/mode'), 'CHANGELOG.md'));
      const result = yield* runGuard(root);
      Vitest.expect(result.status).toBe(1);
      Vitest.expect(result.stderr).toContain('CHANGELOG.md is missing');
    }),
  );

  it.effect('accepts the --root=/path form', () =>
    Effect.gen(function* () {
      const root = yield* fixture();

      const result = yield* runProcess('bun', ['run', yield* scriptPath, `--root=${root}`]);
      Vitest.expect(result.status, result.stderr).toBe(0);
    }),
  );
});

Vitest.layer(NodeServices.layer)('release guard guide anchors runtime', (it) => {
  it.effect('fails when the mf notice anchor has no matching heading', () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem;
      const path = yield* Path;
      const root = yield* fixture();

      const guide = path.join(root, 'README.md');
      const text = yield* fs.readFileString(guide);
      yield* fs.writeFileString(guide, text.replace(/^### Update or repair\s*$/m, '## cli-guide'));
      const result = yield* runGuard(root);
      Vitest.expect(result.status).toBe(1);
      Vitest.expect(result.stderr).toContain("no '### Update or repair' heading");
    }),
  );
});

Vitest.layer(NodeServices.layer)('release guard fixed-group shape runtime', (it) => {
  it.effect('fails when the packages are split across multiple groups', () =>
    Effect.gen(function* () {
      const root = yield* fixture();

      yield* editConfig(root, (config) => {
        config.fixed = CLIS.map((name) => [name]);
      });
      const result = yield* runGuard(root);
      Vitest.expect(result.status).toBe(1);
      Vitest.expect(result.stderr).toContain('exactly one fixed group');
    }),
  );

  it.effect('fails on a bare or empty --root instead of checking cwd', () =>
    Effect.gen(function* () {
      const script = yield* scriptPath;
      const bare = yield* runProcess('bun', ['run', script, '--root']);
      const empty = yield* runProcess('bun', ['run', script, '--root=']);
      Vitest.expect(bare.status).toBe(1);
      Vitest.expect(bare.stderr).toContain('--root needs a directory');
      Vitest.expect(empty.status).toBe(1);
      Vitest.expect(empty.stderr).toContain('--root= needs a directory');
    }),
  );
});
