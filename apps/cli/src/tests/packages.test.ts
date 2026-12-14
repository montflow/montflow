import { NodeServices } from '@effect/platform-node';
import { Effect, FileSystem, Result } from 'effect';
import { describe, expect, it } from 'vitest';
import * as Packages from '../packages/engines.ts';
import * as Renderers from '../packages/renderers.ts';
import type { DomainSpec } from '../registry/domains.ts';

const REPO_ROOT = `${import.meta.dirname}/../../../..`;

const fakeProbe =
  (installedIds: ReadonlySet<string>): Packages.DomainProbe =>
  (spec: DomainSpec) =>
    Effect.succeed({
      id: spec.id,
      packageName: spec.packageName,
      description: spec.description,
      installed: installedIds.has(spec.id),
      version: installedIds.has(spec.id) ? '0.1.0' : undefined,
      scope: installedIds.has(spec.id) ? 'local' : undefined,
      location: installedIds.has(spec.id) ? `/fake/node_modules/${spec.packageName}` : undefined,
    });

/** The package manager detected in a temp dir holding only `manifest` as its package.json. */
const detect = (manifest: string) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const dir = yield* fs.makeTempDirectoryScoped({ prefix: 'mf-packages-pm-' });
    yield* fs.writeFileString(`${dir}/package.json`, manifest);

    return yield* Packages.detectPackageManager(dir, undefined, () => Effect.succeed(true));
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer), Effect.runPromise);

describe('packages/engines', () => {
  it('lists all published domains with install status', async () => {
    const rows = await Packages.listDomains(REPO_ROOT, fakeProbe(new Set(['skills', 'mode']))).pipe(
      Effect.provide(NodeServices.layer),
      Effect.runPromise,
    );

    expect(rows).toHaveLength(10);
    expect(rows.find((row) => row.id === 'skills')?.installed).toBe(true);
    expect(rows.find((row) => row.id === 'mode')?.installed).toBe(true);
    expect(rows.find((row) => row.id === 'prompts')?.installed).toBe(false);
    const rendered = Renderers.list(rows);
    expect(rendered).toContain('@montflow/skills');
    expect(rendered).toContain('installed (0.1.0, local)');
    expect(rendered).toContain('not installed');
  });

  it('reports status with detected package manager and installed count', async () => {
    const report = await Packages.status(REPO_ROOT, {
      probe: fakeProbe(new Set(['skills', 'playbooks', 'principles'])),
    }).pipe(Effect.provide(NodeServices.layer), Effect.runPromise);

    expect(report.packageManager).toBe('bun');
    expect(report.scope).toBe('local');
    expect(report.installedCount).toBe(3);
    expect(report.totalCount).toBe(10);
    const rendered = Renderers.status(report);
    expect(rendered).toContain('package-manager  bun');
    expect(rendered).toContain('installed        3/10');
  });

  it('detects the package manager from the packageManager field when no lockfile names one', async () => {
    expect(await detect('{ "packageManager": "npm@10.9.0" }')).toBe('npm');
    expect(await detect('{ "packageManager": "bun@1.3.13" }')).toBe('bun');
    expect(await detect('{ "packageManager": "pnpm@9.0.0" }')).toBe('bun');
  });

  it('installs local and global packages with bun and npm without hitting the network', async () => {
    const recorded: Array<Packages.CommandInvocation> = [];

    const runner: Packages.CommandRunner = (invocation) => {
      recorded.push(invocation);

      return Effect.succeed({ exitCode: 0, stdout: 'ok', stderr: '' });
    };

    await Packages.install(REPO_ROOT, ['traits'], { pm: 'bun', runner }).pipe(
      Effect.provide(NodeServices.layer),
      Effect.runPromise,
    );
    await Packages.install(REPO_ROOT, ['skills,prompts'], { pm: 'bun', runner }).pipe(
      Effect.provide(NodeServices.layer),
      Effect.runPromise,
    );
    await Packages.install(REPO_ROOT, ['mode'], { pm: 'bun', global: true, runner }).pipe(
      Effect.provide(NodeServices.layer),
      Effect.runPromise,
    );
    await Packages.install(REPO_ROOT, ['skills', 'profiles'], { pm: 'npm', runner }).pipe(
      Effect.provide(NodeServices.layer),
      Effect.runPromise,
    );
    await Packages.install(REPO_ROOT, ['all'], { pm: 'npm', global: true, runner }).pipe(
      Effect.provide(NodeServices.layer),
      Effect.runPromise,
    );

    expect(recorded).toEqual([
      { command: 'bun', args: ['add', '@montflow/traits'], cwd: REPO_ROOT },
      {
        command: 'bun',
        args: ['add', '@montflow/skills', '@montflow/prompts'],
        cwd: REPO_ROOT,
      },
      {
        command: 'bun',
        args: ['add', '--global', '@montflow/mode'],
        cwd: REPO_ROOT,
      },
      {
        command: 'npm',
        args: ['install', '@montflow/skills', '@montflow/profiles'],
        cwd: REPO_ROOT,
      },
      {
        command: 'npm',
        args: [
          'install',
          '--global',
          '@montflow/skills',
          '@montflow/prompts',
          '@montflow/profiles',
          '@montflow/references',
          '@montflow/principles',
          '@montflow/playbooks',
          '@montflow/mode',
          '@montflow/worktree',
          '@montflow/wiki',
          '@montflow/traits',
        ],
        cwd: REPO_ROOT,
      },
    ]);
  });

  it('removes local and global packages with bun and npm', async () => {
    const recorded: Array<Packages.CommandInvocation> = [];

    const runner: Packages.CommandRunner = (invocation) => {
      recorded.push(invocation);

      return Effect.succeed({ exitCode: 0, stdout: 'ok', stderr: '' });
    };

    await Packages.remove(REPO_ROOT, ['prompts'], { pm: 'bun', runner }).pipe(
      Effect.provide(NodeServices.layer),
      Effect.runPromise,
    );
    await Packages.remove(REPO_ROOT, ['prompts'], { pm: 'bun', global: true, runner }).pipe(
      Effect.provide(NodeServices.layer),
      Effect.runPromise,
    );
    await Packages.remove(REPO_ROOT, ['skills'], { pm: 'npm', runner }).pipe(
      Effect.provide(NodeServices.layer),
      Effect.runPromise,
    );
    await Packages.remove(REPO_ROOT, ['skills'], { pm: 'npm', global: true, runner }).pipe(
      Effect.provide(NodeServices.layer),
      Effect.runPromise,
    );

    expect(recorded).toEqual([
      { command: 'bun', args: ['remove', '@montflow/prompts'], cwd: REPO_ROOT },
      { command: 'bun', args: ['remove', '--global', '@montflow/prompts'], cwd: REPO_ROOT },
      { command: 'npm', args: ['uninstall', '@montflow/skills'], cwd: REPO_ROOT },
      { command: 'npm', args: ['uninstall', '--global', '@montflow/skills'], cwd: REPO_ROOT },
    ]);
  });

  it('rejects the retired package even alongside all', async () => {
    const result = await Packages.resolveTargets(['all', '@montflow/model-fallback']).pipe(
      Effect.result,
      Effect.runPromise,
    );

    expect(Result.isFailure(result)).toBe(true);

    if (Result.isFailure(result)) {
      expect(result.failure).toContain("Unknown Montflow package '@montflow/model-fallback'");
    }
  });

  it('refuses unknown package names before invoking the package manager', async () => {
    let called = false;

    const runner: Packages.CommandRunner = () => {
      called = true;

      return Effect.succeed({ exitCode: 0, stdout: '', stderr: '' });
    };

    const result = await Packages.install(REPO_ROOT, ['nonexistent'], { pm: 'bun', runner }).pipe(
      Effect.result,
      Effect.provide(NodeServices.layer),
      Effect.runPromise,
    );

    expect(called).toBe(false);
    expect(Result.isFailure(result)).toBe(true);

    if (Result.isFailure(result)) {
      expect(result.failure).toContain("Unknown Montflow package 'nonexistent'");
    }
  });
});
