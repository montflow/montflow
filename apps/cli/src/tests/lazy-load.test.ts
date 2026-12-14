import { NodeServices } from '@effect/platform-node';
import { Console, Effect, Result } from 'effect';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { dispatch } from '../dispatch.ts';
import { MissingDomainPackageError, resolveDomainPackage } from '../loader/lazy-load.ts';

const REPO_ROOT = `${import.meta.dirname}/../../../..`;

const moduleNotFoundError = (specifier: string): Error => {
  const err: Error & { code?: string } = new Error(
    `Cannot find package '${specifier}' (ERR_MODULE_NOT_FOUND)`,
  );

  err.code = 'ERR_MODULE_NOT_FOUND';

  return err;
};

const makeSkillsOnlyImporter = () => {
  const attempted: Array<string> = [];

  const importer = async (specifier: string) => {
    attempted.push(specifier);

    if (specifier === '@montflow/skills') {
      return await import('@montflow/skills');
    }

    throw moduleNotFoundError(specifier);
  };

  return { attempted, importer };
};

describe('loader/lazy-load', () => {
  afterEach(() => {
    process.exitCode = undefined;
  });

  it('loads @montflow/skills when only @montflow/skills is resolvable', async () => {
    const { attempted, importer } = makeSkillsOnlyImporter();

    const pkg = await resolveDomainPackage('@montflow/skills', REPO_ROOT, { importer }).pipe(
      Effect.provide(NodeServices.layer),
      Effect.runPromise,
    );

    expect(pkg).toBeDefined();
    expect(attempted).toEqual(['@montflow/skills']);
  });

  it('fails with MissingDomainPackageError and install hint when @montflow/prompts is absent', async () => {
    const { importer } = makeSkillsOnlyImporter();

    const result = await resolveDomainPackage('@montflow/prompts', REPO_ROOT, { importer }).pipe(
      Effect.result,
      Effect.provide(NodeServices.layer),
      Effect.runPromise,
    );

    expect(Result.isFailure(result)).toBe(true);

    if (Result.isFailure(result)) {
      expect(result.failure).toBeInstanceOf(MissingDomainPackageError);
      expect(result.failure.message).toContain('@montflow/prompts');
      expect(result.failure.message).toContain('mf packages install prompts');
    }
  });

  it('dispatches `skills list` successfully while `@montflow/prompts` is absent', async () => {
    const { attempted, importer } = makeSkillsOnlyImporter();
    const stdout: Array<string> = [];
    const stderr: Array<string> = [];
    // Domain output is written to process.stdout by writeResult, not through the Console service.
    const writes = vi.spyOn(process.stdout, 'write');
    const baseConsole = await Console.consoleWith((c) => Effect.succeed(c)).pipe(Effect.runPromise);

    const testConsole: Console.Console = {
      ...baseConsole,
      log: (...args) => {
        stdout.push(args.map(String).join(' '));
      },
      error: (...args) => {
        stderr.push(args.map(String).join(' '));
      },
    };

    await dispatch(['--no-update-check', 'skills', 'list', '--dir', REPO_ROOT], {
      cwd: REPO_ROOT,
      importer,
    }).pipe(
      Effect.provideService(Console.Console, testConsole),
      Effect.provide(NodeServices.layer),
      Effect.runPromise,
    );
    stdout.push(...writes.mock.calls.map(([chunk]) => String(chunk)));
    writes.mockRestore();

    expect(attempted).toEqual(['@montflow/skills']);
    expect(stderr).toEqual([]);
    expect(stdout.join('\n').length).toBeGreaterThan(0);
    expect(process.exitCode).toBeUndefined();
  });

  it.each(['prompts', 'traits'])('gives an install hint when %s is absent', async (domain) => {
    const { attempted, importer } = makeSkillsOnlyImporter();
    const stderr: Array<string> = [];
    const baseConsole = await Console.consoleWith((c) => Effect.succeed(c)).pipe(Effect.runPromise);

    const testConsole: Console.Console = {
      ...baseConsole,
      error: (...args) => {
        stderr.push(args.map(String).join(' '));
      },
    };

    await dispatch(['--no-update-check', domain, 'list', '--dir', REPO_ROOT], {
      cwd: REPO_ROOT,
      importer,
    }).pipe(
      Effect.provideService(Console.Console, testConsole),
      Effect.provide(NodeServices.layer),
      Effect.runPromise,
    );

    expect(attempted).toEqual([`@montflow/${domain}`]);
    expect(process.exitCode).toBe(1);
    expect(stderr.join('\n')).toContain(`mf packages install ${domain}`);
  });
});
