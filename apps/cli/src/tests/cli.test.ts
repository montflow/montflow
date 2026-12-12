import { NodeServices } from '@effect/platform-node';
import { Effect, Schema, Stream } from 'effect';
import { ChildProcess } from 'effect/process';
import { describe, expect, it } from 'vitest';
import manifest from '../../package.json' with { type: 'json' };

const CLI_DIR = `${import.meta.dirname}/../..`;

const REPO_ROOT = `${import.meta.dirname}/../../../..`;

const MAIN_PATH = `${CLI_DIR}/src/main.ts`;

const runCli = (args: ReadonlyArray<string>) =>
  Effect.gen(function* () {
    const handle = yield* ChildProcess.make(
      'bun',
      ['run', MAIN_PATH, '--no-update-check', ...args],
      {
        cwd: REPO_ROOT,
        stdout: 'pipe',
        stderr: 'pipe',
      },
    );

    const stdout = yield* handle.stdout.pipe(Stream.decodeText(), Stream.mkString);
    const stderr = yield* handle.stderr.pipe(Stream.decodeText(), Stream.mkString);
    const exitCode = yield* handle.exitCode;

    return { exitCode, stdout, stderr };
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer), Effect.runPromise);

describe('mf CLI end-to-end', () => {
  it('prints top-level help with --help', async () => {
    const result = await runCli(['--help']);
    expect(result.exitCode).toBe(0);
    expect(result.stdout).toContain('packages');
    expect(result.stdout).toContain('version');
    expect(result.stdout).toContain('skills');
    expect(result.stdout).toContain('playbooks');
    expect(result.stdout).not.toContain('model-fallback');
  });

  it('prints version with --version and version --json', async () => {
    const ver = await runCli(['--version', '--no-update-check']);
    expect(ver.exitCode).toBe(0);
    expect(ver.stdout).toContain(manifest.version);

    const jsonVer = await runCli(['version', '--json', '--no-update-check', '--dir', REPO_ROOT]);
    expect(jsonVer.exitCode).toBe(0);

    const VersionJson = Schema.fromJsonString(
      Schema.Struct({
        name: Schema.String,
        version: Schema.String,
      }),
    );

    const parsed = Schema.decodeUnknownSync(VersionJson)(jsonVer.stdout.trim());
    expect(parsed.name).toBe('@montflow/cli');
    expect(parsed.version).toBe(manifest.version);
  });

  it('runs `mf packages list`', async () => {
    const result = await runCli(['packages', 'list', '--dir', REPO_ROOT]);
    expect(result.exitCode).toBe(0);
    expect(result.stdout).toContain('@montflow/skills');
    expect(result.stdout).toContain('@montflow/playbooks');
    expect(result.stdout).not.toContain('@montflow/model-fallback');
  });

  it('runs `mf skills verify` against the repo', async () => {
    const result = await runCli(['skills', 'verify', '--dir', REPO_ROOT]);
    expect(result.exitCode).toBe(0);
  });

  it('supports `mf playbooks feature` shorthand', async () => {
    const result = await runCli(['playbooks', 'feature', '--dir', REPO_ROOT]);
    expect(result.exitCode).toBe(0);
    expect(result.stdout.length).toBeGreaterThan(0);
  });

  it('supports `mf principles model-the-domain` shorthand', async () => {
    const result = await runCli(['principles', 'model-the-domain', '--dir', REPO_ROOT]);
    expect(result.exitCode).toBe(0);
    expect(result.stdout.length).toBeGreaterThan(0);
  });

  it('runs `mf mode verify` and `mf mode pr template` against the repo', async () => {
    const verify = await runCli(['mode', 'verify', '--dir', REPO_ROOT]);
    expect(verify.exitCode).toBe(0);
    expect(verify.stdout).toContain('section=roles');
    expect(verify.stdout).toContain('section=workspace');

    const template = await runCli(['mode', 'pr', 'template']);
    expect(template.exitCode).toBe(0);
    expect(template.stdout.length).toBeGreaterThan(0);
  });

  it('rejects the retired `mf model-fallback` command', async () => {
    const result = await runCli(['model-fallback', 'status', '--dir', REPO_ROOT]);
    expect(result.exitCode).toBe(1);
    expect(result.stderr).toContain("Unknown command 'model-fallback'");
  });

  it('exits 1 with an actionable error for an unknown command', async () => {
    const result = await runCli(['definitely-not-a-command']);
    expect(result.exitCode).toBe(1);
    expect(result.stderr).toContain("Unknown command 'definitely-not-a-command'");
  });
});
