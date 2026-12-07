import { NodeServices } from '@effect/platform-node';
import { Effect, Schema } from 'effect';
import { FileSystem } from 'effect/FileSystem';
import { Path } from 'effect/Path';
import * as Vitest from '@effect/vitest';
import { packPlugin, publishedManifest } from '../index.js';
import type { Manifest, WorkspacePackage } from '../../workspace/index.js';

const fixture = (root: string) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem;
    const path = yield* Path;
    const dir = 'packages/fixture';

    const manifest: Manifest = {
      name: '@scope/fixture',
      version: '0.0.1',
      exports: {
        './package.json': './package.json',
        '.': './src/index.ts',
        './server': './src/server.ts',
      },
      dependencies: { '@montflow/opencode': 'workspace:*', effect: '4.0.0-rc.112' },
    };

    yield* fs.makeDirectory(path.join(root, dir, 'src'), { recursive: true });
    yield* fs.writeFileString(
      path.join(root, dir, 'package.json'),
      `${Schema.encodeSync(Schema.fromJsonString(Schema.Unknown, { space: 2 }))(manifest)}\n`,
    );
    yield* fs.writeFileString(
      path.join(root, dir, 'src', 'index.ts'),
      'import { Effect } from "effect";\nexport const value = Effect.succeed(1);\n',
    );
    yield* fs.writeFileString(
      path.join(root, dir, 'src', 'server.ts'),
      'export const server = true;\n',
    );

    const entry: WorkspacePackage = {
      dir,
      manifest,
      manifestPath: path.join(root, dir, 'package.json'),
    };

    return entry;
  });

Vitest.describe('publishedManifest', () => {
  Vitest.it('maps exports to bundles and drops internal dependencies', () => {
    const manifest = publishedManifest(
      {
        name: '@scope/fixture',
        version: '0.0.1',
        exports: { '.': './src/index.ts', './server': './src/server.ts' },
        dependencies: { '@montflow/opencode': 'workspace:*', effect: '4.0.0-rc.112' },
      },
      new Map([
        ['.', 'index.js'],
        ['./server', 'server.js'],
      ]),
    );

    Vitest.expect(manifest.exports).toStrictEqual({
      './package.json': './package.json',
      '.': './index.js',
      './server': './server.js',
    });
    Vitest.expect(manifest.dependencies).toStrictEqual({ effect: '4.0.0-rc.112' });
  });

  Vitest.it('declares imported host external packages as peers once', () => {
    const manifest = publishedManifest({ name: '@scope/fixture', version: '0.0.1' }, new Map(), [
      'effect',
      'effect/Effect',
      '@opencode/schema/agent',
    ]);

    Vitest.expect(manifest.peerDependencies).toStrictEqual({
      effect: '*',
      '@opencode/schema': '*',
    });
  });
});

Vitest.layer(NodeServices.layer)('packPlugin', (it) => {
  it.effect('emits a self-contained artifact with a Git-installable manifest', () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem;
      const path = yield* Path;
      const root = yield* fs.makeTempDirectoryScoped({ prefix: 'montflow-pack-' });
      const entry = yield* fixture(root);

      const artifact = yield* packPlugin(
        { root, packages: [entry] },
        entry,
        path.join(root, 'dist'),
      );

      Vitest.expect(yield* fs.exists(path.join(artifact.dir, 'index.js'))).toBe(true);
      Vitest.expect(yield* fs.exists(path.join(artifact.dir, 'server.js'))).toBe(true);

      // SAFETY: the artifact was just written by packPlugin; the assertions below
      // read only the fields `Manifest` names.
      const shipped = Schema.decodeUnknownSync(Schema.fromJsonString(Schema.Unknown))(
        yield* fs.readFileString(path.join(artifact.dir, 'package.json')),
      ) as Manifest;

      Vitest.expect(shipped.dependencies).toStrictEqual({ effect: '4.0.0-rc.112' });
      Vitest.expect(shipped.exports).toStrictEqual({
        './package.json': './package.json',
        '.': './index.js',
        './server': './server.js',
      });
    }),
  );
});
