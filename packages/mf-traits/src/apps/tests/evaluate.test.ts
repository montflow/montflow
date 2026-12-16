import { NodeServices } from '@effect/platform-node';
import * as Vitest from '@effect/vitest';
import { CONFIG_FILE, runCli } from '@montflow/cli';
import { Data, Effect, FileSystem, Layer, Redacted, Schema } from 'effect';
import { AiError, Decision, DecisionModel } from 'effect/ai';
import { HttpClient, HttpClientResponse } from 'effect/http';
import { ChildProcess, ChildProcessSpawner } from 'effect/process';
import { batchTraits, evaluateChunks } from '../../evaluate.js';
import {
  type EnvRecord,
  ProviderConfig,
  ProviderReadiness,
  makeProviderLayer,
  parseDotEnv,
  resolveProvider,
} from '../../provider.js';
import { CHUNK_LINES, chunkFile, parseDiffChangedLines, resolveTargets } from '../../targets.js';
import type { Trait } from '../../trait.js';
import { type MakeCommandOptions, makeCommand } from '../cli.js';

const { expect } = Vitest;

const ProviderAnswer = Data.taggedEnum<DecisionModel.ProviderAnswer>();

const encodeJson = Schema.encodeSync(Schema.fromJsonString(Schema.Json));

const parseJson = Schema.decodeUnknownSync(Schema.fromJsonString(Schema.Json));

const FindingRowSchema = Schema.Struct({
  status: Schema.String,
  trait: Schema.String,
  file: Schema.String,
  lines: Schema.String,
  probabilities: Schema.String,
  detail: Schema.String,
});

const parseFindings = Schema.decodeUnknownSync(
  Schema.fromJsonString(Schema.Array(FindingRowSchema)),
);

const ChunkStateSchema = Schema.Struct({
  path: Schema.String,
  startLine: Schema.Number,
  endLine: Schema.Number,
  code: Schema.String,
});

const decodeChunkState = Schema.decodeUnknownSync(ChunkStateSchema);

const READY_ENV: EnvRecord = {
  DECISION_MODEL_PROVIDER: 'openrouter',
  OPENROUTER_API_KEY: 'sk-or-test-secret-value-12345',
};

const READY_CONFIG = encodeJson({
  traits: {
    evaluate: {
      model: {
        openrouter: 'openai/gpt-4.1-mini',
      },
    },
  },
});

const makeStubModel = (
  handler: (
    options: DecisionModel.ProviderOptions,
  ) => Effect.Effect<DecisionModel.ProviderResponse, AiError.AiError>,
): Layer.Layer<DecisionModel.DecisionModel> =>
  Layer.effect(
    DecisionModel.DecisionModel,
    DecisionModel.make({
      probabilityPrecision: 2,
      decide: handler,
    }),
  );

const makeLabelAnswer = (
  label: 'compliant' | 'violation' | 'not-applicable' | 'inconclusive',
): DecisionModel.ProviderClassifyAnswer => {
  const probabilities = {
    compliant: label === 'compliant' ? 0.85 : 0.05,
    violation: label === 'violation' ? 0.85 : 0.05,
    'not-applicable': label === 'not-applicable' ? 0.85 : 0.05,
    inconclusive: label === 'inconclusive' ? 0.85 : 0.05,
  };

  return ProviderAnswer.Classify({
    label,
    probabilities,
    confidence: 0.85,
  });
};

const runGit = (cwd: string, args: ReadonlyArray<string>) =>
  Effect.gen(function* () {
    const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;

    const exitCode = yield* spawner
      .spawn(
        ChildProcess.make('git', args, {
          cwd,
          stdin: 'ignore',
          stdout: 'ignore',
          stderr: 'ignore',
          extendEnv: true,
          env: {
            GIT_AUTHOR_NAME: 'Test',
            GIT_AUTHOR_EMAIL: 'test@example.com',
            GIT_COMMITTER_NAME: 'Test',
            GIT_COMMITTER_EMAIL: 'test@example.com',
          },
        }),
      )
      .pipe(
        Effect.flatMap((handle) => handle.exitCode),
        Effect.scoped,
      );

    expect(Number(exitCode)).toBe(0);
  });

const createWorkspace = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const root = yield* fs.makeTempDirectoryScoped({ prefix: 'mf-traits-eval-' });

  const run = (args: ReadonlyArray<string>, options?: MakeCommandOptions) =>
    runCli(makeCommand(options), [...args, '--dir', root], {
      version: '1.0.0',
      program: 'mf traits',
    });

  const writeConfig = (content: string) =>
    Effect.gen(function* () {
      yield* fs.makeDirectory(`${root}/.agents/@montflow`, { recursive: true });
      yield* fs.writeFileString(`${root}/${CONFIG_FILE}`, content);
    });

  const addTrait = (name: string, requirement = 'Avoid console.log in production code.') =>
    run([
      'create',
      name,
      '--subject',
      'Application source files',
      '--requirement',
      requirement,
      '--purpose',
      'Keep runtime logging structured.',
    ]);

  return { fs, root, run, writeConfig, addTrait };
});

Vitest.layer(NodeServices.layer)('mf traits evaluate', (it) => {
  it.effect(
    'unconfigured: evaluate skips with exit 0 and 0 provider calls; doctor --check passes',
    () =>
      Effect.gen(function* () {
        const { fs, root, run, addTrait } = yield* createWorkspace;
        yield* run(['doctor'], { env: {} });
        yield* addTrait('no-console');
        yield* fs.writeFileString(`${root}/app.ts`, 'console.log("hi");\n');

        let calls = 0;

        const stub = makeStubModel(() => {
          calls += 1;

          return Effect.succeed({
            answers: {},
            usage: { inputTokens: 0, outputTokens: 0 },
          });
        });

        const evalResult = yield* run(['evaluate', 'app.ts', '--json'], {
          decisionModel: stub,
          env: {},
        });

        expect(evalResult.exitCode).toBe(0);
        expect(calls).toBe(0);
        expect(parseJson(evalResult.stdout)).toEqual([
          {
            status: 'skipped',
            trait: '',
            file: '',
            lines: '',
            probabilities: '',
            detail: 'DECISION_MODEL_PROVIDER is unset; skipping trait evaluation.',
          },
        ]);

        const doctorResult = yield* run(['doctor', '--check', '--json'], { env: {} });
        expect(doctorResult.exitCode).toBe(0);
        expect(doctorResult.stdout).toContain('evaluate: unconfigured');
      }),
  );

  it.effect(
    'misconfigured (unknown provider, missing key, missing model): evaluate and doctor --check fail without leaking secrets',
    () =>
      Effect.gen(function* () {
        const { fs, root, run, writeConfig } = yield* createWorkspace;
        yield* run(['doctor'], { env: {} });
        yield* fs.writeFileString(`${root}/app.ts`, 'export const x = 1;\n');

        // 1. Unknown provider
        const unknownEnv: EnvRecord = {
          DECISION_MODEL_PROVIDER: 'acme-llm',
          OPENROUTER_API_KEY: 'super-secret-should-not-leak',
        };

        const evalUnknown = yield* run(['evaluate', 'app.ts'], { env: unknownEnv });
        expect(evalUnknown.exitCode).not.toBe(0);
        expect(evalUnknown.stderr).toContain('Unknown DECISION_MODEL_PROVIDER "acme-llm"');
        expect(evalUnknown.stderr).not.toContain('super-secret-should-not-leak');

        const doctorUnknown = yield* run(['doctor', '--check'], { env: unknownEnv });
        expect(doctorUnknown.exitCode).not.toBe(0);
        expect(doctorUnknown.stdout).toContain('Unknown DECISION_MODEL_PROVIDER');
        expect(doctorUnknown.stdout).not.toContain('super-secret-should-not-leak');
        expect(doctorUnknown.stderr).not.toContain('super-secret-should-not-leak');

        // 2. Missing OPENROUTER_API_KEY
        yield* writeConfig(READY_CONFIG);
        const missingKeyEnv: EnvRecord = { DECISION_MODEL_PROVIDER: 'openrouter' };
        const evalMissingKey = yield* run(['evaluate', 'app.ts'], { env: missingKeyEnv });
        expect(evalMissingKey.exitCode).not.toBe(0);
        expect(evalMissingKey.stderr).toContain('OPENROUTER_API_KEY');

        const doctorMissingKey = yield* run(['doctor', '--check'], { env: missingKeyEnv });
        expect(doctorMissingKey.exitCode).not.toBe(0);
        expect(doctorMissingKey.stdout).toContain('OPENROUTER_API_KEY');

        // 3. Missing traits.evaluate.model.openrouter
        yield* writeConfig('{}');
        const evalMissingModel = yield* run(['evaluate', 'app.ts'], { env: READY_ENV });
        expect(evalMissingModel.exitCode).not.toBe(0);
        expect(evalMissingModel.stderr).toContain('traits.evaluate.model.openrouter');
        expect(evalMissingModel.stderr).not.toContain(READY_ENV.OPENROUTER_API_KEY!);

        const doctorMissingModel = yield* run(['doctor', '--check'], { env: READY_ENV });
        expect(doctorMissingModel.exitCode).not.toBe(0);
        expect(doctorMissingModel.stdout).toContain('traits.evaluate.model.openrouter');
        expect(doctorMissingModel.stdout).not.toContain(READY_ENV.OPENROUTER_API_KEY!);

        // 4. Ready: doctor --check passes and shows model without leaking key
        yield* writeConfig(READY_CONFIG);
        const doctorReady = yield* run(['doctor', '--check'], { env: READY_ENV });
        expect(doctorReady.exitCode).toBe(0);
        expect(doctorReady.stdout).toContain('evaluate: openrouter (openai/gpt-4.1-mini)');
        expect(doctorReady.stdout).not.toContain(READY_ENV.OPENROUTER_API_KEY!);
      }),
  );

  it.effect('violation exits nonzero with details; fixed code (compliant) exits 0', () =>
    Effect.gen(function* () {
      const { fs, root, run, writeConfig, addTrait } = yield* createWorkspace;
      yield* writeConfig(READY_CONFIG);
      yield* addTrait('no-console');
      yield* fs.writeFileString(`${root}/app.ts`, 'console.log("bad");\n');

      const stub = makeStubModel(({ state, decisions }) => {
        const { code } = decodeChunkState(state);
        const answers: Record<string, DecisionModel.ProviderAnswer> = {};

        for (const key of Object.keys(decisions)) {
          answers[key] = code.includes('console.log')
            ? makeLabelAnswer('violation')
            : makeLabelAnswer('compliant');
        }

        return Effect.succeed({ answers, usage: { inputTokens: 10, outputTokens: 5 } });
      });

      const failedRun = yield* run(['evaluate', 'app.ts', '--json'], {
        decisionModel: stub,
        env: READY_ENV,
      });

      expect(failedRun.exitCode).toBe(1);
      const rows = parseFindings(failedRun.stdout);
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({
        status: 'violation',
        trait: 'no-console',
        file: 'app.ts',
        lines: '1-2',
      });
      expect(rows[0]!.probabilities).toContain('violation=0.85');
      expect(rows[0]!.detail).toContain('Chunk start line is a boundary');

      // Fix code -> compliant -> exits 0 with 0 findings
      yield* fs.writeFileString(`${root}/app.ts`, 'export const ok = true;\n');

      const passedRun = yield* run(['evaluate', 'app.ts', '--json'], {
        decisionModel: stub,
        env: READY_ENV,
      });

      expect(passedRun.exitCode).toBe(0);
      expect(parseJson(passedRun.stdout)).toEqual([]);
    }),
  );

  it.effect('inconclusive findings are reported without failing (exit 0)', () =>
    Effect.gen(function* () {
      const { fs, root, run, writeConfig, addTrait } = yield* createWorkspace;
      yield* writeConfig(READY_CONFIG);
      yield* addTrait('no-console');
      yield* fs.writeFileString(`${root}/app.ts`, 'logger.info("maybe");\n');

      const stub = makeStubModel(({ decisions }) => {
        const answers: Record<string, DecisionModel.ProviderAnswer> = {};

        for (const key of Object.keys(decisions)) {
          answers[key] = makeLabelAnswer('inconclusive');
        }

        return Effect.succeed({ answers, usage: { inputTokens: 10, outputTokens: 5 } });
      });

      const result = yield* run(['evaluate', 'app.ts', '--json'], {
        decisionModel: stub,
        env: READY_ENV,
      });

      expect(result.exitCode).toBe(0);
      const rows = parseFindings(result.stdout);
      expect(rows).toHaveLength(1);
      expect(rows[0]!.status).toBe('inconclusive');
      expect(rows[0]!.trait).toBe('no-console');
    }),
  );

  it.effect('--traits filters traits and fails on unknown trait names', () =>
    Effect.gen(function* () {
      const { fs, root, run, writeConfig, addTrait } = yield* createWorkspace;
      yield* writeConfig(READY_CONFIG);
      yield* addTrait('rule-one');
      yield* addTrait('rule-two');
      yield* fs.writeFileString(`${root}/app.ts`, 'export const x = 1;\n');

      const seenDecisions: string[] = [];

      const stub = makeStubModel(({ decisions }) => {
        seenDecisions.push(...Object.keys(decisions));
        const answers: Record<string, DecisionModel.ProviderAnswer> = {};

        for (const key of Object.keys(decisions)) {
          answers[key] = makeLabelAnswer('compliant');
        }

        return Effect.succeed({ answers, usage: { inputTokens: 10, outputTokens: 5 } });
      });

      const filtered = yield* run(['evaluate', '--traits', 'rule-two', 'app.ts'], {
        decisionModel: stub,
        env: READY_ENV,
      });

      expect(filtered.exitCode).toBe(0);
      expect(seenDecisions).toEqual(['rule-two']);

      const unknown = yield* run(['evaluate', '--traits', 'does-not-exist', 'app.ts'], {
        decisionModel: stub,
        env: READY_ENV,
      });

      expect(unknown.exitCode).not.toBe(0);
      expect(unknown.stderr).toContain('does-not-exist');
    }),
  );

  it.effect(
    'git diff mode evaluates only changed-line chunks and untracked files while applying skip rules',
    () =>
      Effect.gen(function* () {
        const { fs, root, run, writeConfig, addTrait } = yield* createWorkspace;
        yield* runGit(root, ['init', '-b', 'main']);

        // Create a 450-line file (3 chunks: 1-200, 201-400, 401-450)
        const baseLines = Array.from(
          { length: 450 },
          (_, i) => `export const line${i + 1} = ${i + 1};`,
        );

        yield* fs.writeFileString(`${root}/big.ts`, `${baseLines.join('\n')}\n`);
        yield* fs.writeFileString(`${root}/.gitignore`, 'ignored.ts\n');

        yield* writeConfig(
          encodeJson({
            traits: {
              evaluate: {
                model: { openrouter: 'openai/gpt-4.1-mini' },
                exclude: ['**/*.snap', 'generated/**'],
              },
            },
          }),
        );

        yield* addTrait('check-style');

        yield* runGit(root, ['add', '.']);
        yield* runGit(root, ['commit', '-m', 'initial']);

        // Modify only line 250 (chunk 201-400)
        const modifiedLines = [...baseLines];
        modifiedLines[249] = 'export const line250 = "changed";';
        yield* fs.writeFileString(`${root}/big.ts`, `${modifiedLines.join('\n')}\n`);

        // Add untracked valid file
        yield* fs.writeFileString(`${root}/new-file.ts`, 'export const fresh = true;\n');

        // Add files that MUST be skipped
        yield* fs.writeFileString(`${root}/.env`, 'OPENROUTER_API_KEY=secret\n');
        yield* fs.writeFileString(`${root}/.env.local`, 'SECRET=1\n');
        yield* fs.writeFileString(`${root}/bun.lock`, 'lockfile\n');
        yield* fs.writeFileString(`${root}/ignored.ts`, 'export const ignored = true;\n');
        yield* fs.writeFileString(`${root}/foo.snap`, 'snapshot\n');
        yield* fs.makeDirectory(`${root}/generated`, { recursive: true });
        yield* fs.writeFileString(`${root}/generated/out.ts`, 'export const gen = 1;\n');
        yield* fs.makeDirectory(`${root}/node_modules/pkg`, { recursive: true });
        yield* fs.writeFileString(`${root}/node_modules/pkg/index.js`, 'module.exports = 1;\n');
        yield* fs.writeFile(`${root}/binary.dat`, new Uint8Array([0x41, 0x00, 0x42]));
        yield* fs.writeFileString(`${root}/logo.png`, 'not-real-png');

        const evaluatedChunks: Array<{ path: string; startLine: number; endLine: number }> = [];

        const stub = makeStubModel(({ state, decisions }) => {
          const input = decodeChunkState(state);

          evaluatedChunks.push({
            path: input.path,
            startLine: input.startLine,
            endLine: input.endLine,
          });

          const answers: Record<string, DecisionModel.ProviderAnswer> = {};

          for (const key of Object.keys(decisions)) {
            answers[key] = makeLabelAnswer('compliant');
          }

          return Effect.succeed({ answers, usage: { inputTokens: 10, outputTokens: 5 } });
        });

        const result = yield* run(['evaluate', '--base', 'main'], {
          decisionModel: stub,
          env: READY_ENV,
        });

        expect(result.exitCode).toBe(0);
        expect(evaluatedChunks).toEqual([
          { path: 'big.ts', startLine: 201, endLine: 400 },
          { path: 'new-file.ts', startLine: 1, endLine: 2 },
        ]);

        // Explicit path skip rules also apply
        const targets = yield* resolveTargets(root, ['.'], {
          exclude: ['**/*.snap', 'generated/**'],
        });

        const targetPaths = targets.map((t) => t.path);
        expect(targetPaths).toContain('big.ts');
        expect(targetPaths).toContain('new-file.ts');
        expect(targetPaths).not.toContain('.env');
        expect(targetPaths).not.toContain('.env.local');
        expect(targetPaths).not.toContain('bun.lock');
        expect(targetPaths).not.toContain('ignored.ts');
        expect(targetPaths).not.toContain('foo.snap');
        expect(targetPaths).not.toContain('generated/out.ts');
        expect(targetPaths).not.toContain('node_modules/pkg/index.js');
        expect(targetPaths).not.toContain('binary.dat');
        expect(targetPaths).not.toContain('logo.png');
      }),
  );

  it.effect('batches >16 traits into multiple DecisionModel calls', () =>
    Effect.gen(function* () {
      const traits: Trait[] = Array.from({ length: 20 }, (_, i) => ({
        name: `rule-${String(i + 1).padStart(2, '0')}`,
        subject: 'Source code',
        requirement: `Follow rule ${i + 1}.`,
        purpose: 'Consistency.',
        body: '',
      }));

      const batches = batchTraits(traits);
      expect(batches).toHaveLength(2);
      expect(batches[0]).toHaveLength(16);
      expect(batches[1]).toHaveLength(4);

      const batchSizes: number[] = [];

      const stub = makeStubModel(({ decisions }) => {
        const keys = Object.keys(decisions);
        batchSizes.push(keys.length);
        const answers: Record<string, DecisionModel.ProviderAnswer> = {};

        for (const key of keys) {
          answers[key] = makeLabelAnswer('compliant');
        }

        return Effect.succeed({ answers, usage: { inputTokens: 10, outputTokens: 5 } });
      });

      const findings = yield* evaluateChunks(
        [{ path: 'a.ts', startLine: 1, endLine: 1, content: 'const a = 1;' }],
        traits,
      ).pipe(Effect.provide(stub));

      expect(findings).toEqual([]);
      expect(batchSizes).toEqual([16, 4]);
    }),
  );

  it.effect('provider error fails with actionable message', () =>
    Effect.gen(function* () {
      const { fs, root, run, writeConfig, addTrait } = yield* createWorkspace;
      yield* writeConfig(READY_CONFIG);
      yield* addTrait('no-console');
      yield* fs.writeFileString(`${root}/app.ts`, 'export const x = 1;\n');

      const failingStub = makeStubModel(() =>
        Effect.fail(
          AiError.make({
            module: 'OpenRouterDecisionModel',
            method: 'decide',
            reason: new AiError.InternalProviderError({
              description: 'OpenRouter returned HTTP 503',
            }),
          }),
        ),
      );

      const result = yield* run(['evaluate', 'app.ts'], {
        decisionModel: failingStub,
        env: READY_ENV,
      });

      expect(result.exitCode).not.toBe(0);
      expect(result.stderr).toContain('Trait evaluation provider failed');
      expect(result.stderr).toContain('mf traits doctor --check');
    }),
  );

  it.effect('empty selection (no traits or no chunks) exits 0 with empty row', () =>
    Effect.gen(function* () {
      const { fs, root, run, writeConfig, addTrait } = yield* createWorkspace;
      yield* writeConfig(READY_CONFIG);
      yield* fs.writeFileString(`${root}/app.ts`, 'export const x = 1;\n');

      // 0 traits
      const noTraits = yield* run(['evaluate', 'app.ts', '--json'], { env: READY_ENV });
      expect(noTraits.exitCode).toBe(0);
      expect(parseJson(noTraits.stdout)).toEqual([
        {
          status: 'empty',
          trait: '',
          file: '',
          lines: '',
          probabilities: '',
          detail: 'Nothing assessed: no traits selected.',
        },
      ]);

      // 0 chunks (empty file)
      yield* addTrait('no-console');
      yield* fs.writeFileString(`${root}/empty.ts`, '');
      const noChunks = yield* run(['evaluate', 'empty.ts', '--json'], { env: READY_ENV });
      expect(noChunks.exitCode).toBe(0);
      expect(parseJson(noChunks.stdout)).toEqual([
        {
          status: 'empty',
          trait: '',
          file: '',
          lines: '',
          probabilities: '',
          detail: 'Nothing assessed: no code chunks matched the selection.',
        },
      ]);
    }),
  );

  it.effect(
    'loads .env with process env taking precedence and validates OpenRouter client via HttpClient layer',
    () =>
      Effect.gen(function* () {
        const { fs, root } = yield* createWorkspace;

        yield* fs.writeFileString(
          `${root}/.env`,
          [
            '# comment',
            'DECISION_MODEL_PROVIDER=openrouter',
            'OPENROUTER_API_KEY="from-dotenv"',
            "OPENROUTER_API_URL='https://example.test/api'",
          ].join('\n'),
        );

        expect(parseDotEnv('A=1\n# ignore\nB="two"\nC=\'three\'\n')).toEqual({
          A: '1',
          B: 'two',
          C: 'three',
        });

        const fromDotEnv = yield* resolveProvider(
          root,
          { traits: { evaluate: { model: { openrouter: 'openai/gpt-4.1-mini' } } } },
          {},
        );

        expect(ProviderReadiness.$is('Ready')(fromDotEnv)).toBe(true);

        if (ProviderReadiness.$is('Ready')(fromDotEnv)) {
          expect(Redacted.value(fromDotEnv.config.apiKey)).toBe('from-dotenv');
          expect(fromDotEnv.config.baseUrl).toBe('https://example.test/api');
        }

        const overridden = yield* resolveProvider(
          root,
          { traits: { evaluate: { model: { openrouter: 'openai/gpt-4.1-mini' } } } },
          { OPENROUTER_API_KEY: 'from-process' },
        );

        expect(ProviderReadiness.$is('Ready')(overridden)).toBe(true);

        if (ProviderReadiness.$is('Ready')(overridden)) {
          expect(Redacted.value(overridden.config.apiKey)).toBe('from-process');
        }

        const def = Decision.make({
          input: Schema.Struct({ code: Schema.String }),
          decisions: {
            rule: Decision.classify({
              instructions: 'Check rule',
              criteria: {
                compliant: 'ok',
                violation: 'bad',
                'not-applicable': 'n/a',
                inconclusive: 'unsure',
              },
            }),
          },
        });

        const providerConfig = ProviderConfig.OpenRouter({
          apiKey: Redacted.make('sk-secret-key'),
          model: 'openai/gpt-4.1-mini',
          baseUrl: 'https://openrouter.test/api/',
        });

        let capturedUrl = '';
        let capturedAuth = '';

        const okHttpLayer = Layer.succeed(
          HttpClient.HttpClient,
          HttpClient.make((request) => {
            capturedUrl = request.url;
            capturedAuth = request.headers.authorization ?? '';

            return Effect.succeed(
              HttpClientResponse.fromWeb(
                request,
                new Response(
                  encodeJson({
                    model: 'openai/gpt-4.1-mini',
                    answers: {
                      rule: {
                        type: 'choice',
                        choice: 'violation',
                        probabilities: {
                          compliant: 0.1,
                          violation: 0.8,
                          'not-applicable': 0.05,
                          inconclusive: 0.05,
                        },
                        confidence: 0.8,
                      },
                    },
                    usage: { input_tokens: 12, output_tokens: 4 },
                  }),
                  { status: 200, headers: { 'Content-Type': 'application/json' } },
                ),
              ),
            );
          }),
        );

        const result = yield* DecisionModel.decide(def, { input: { code: 'bad()' } }).pipe(
          Effect.provide(makeProviderLayer(providerConfig, okHttpLayer)),
        );

        expect(capturedUrl).toBe('https://openrouter.test/api/alpha/decisions');
        expect(capturedAuth).toBe('Bearer sk-secret-key');
        expect(result.answers.rule.label).toBe('violation');
        expect(result.usage.inputTokens).toBe(12);

        // Missing probabilities fails with InvalidOutputError
        const missingProbHttpLayer = Layer.succeed(
          HttpClient.HttpClient,
          HttpClient.make((request) =>
            Effect.succeed(
              HttpClientResponse.fromWeb(
                request,
                new Response(
                  encodeJson({
                    model: 'openai/gpt-4.1-mini',
                    answers: {
                      rule: {
                        type: 'choice',
                        choice: 'violation',
                      },
                    },
                    usage: { input_tokens: 1, output_tokens: 1 },
                  }),
                  { status: 200, headers: { 'Content-Type': 'application/json' } },
                ),
              ),
            ),
          ),
        );

        const missingProbExit = yield* DecisionModel.decide(def, {
          input: { code: 'bad()' },
        }).pipe(
          Effect.provide(makeProviderLayer(providerConfig, missingProbHttpLayer)),
          Effect.flip,
        );

        expect(missingProbExit.reason._tag).toBe('InvalidOutputError');

        // HTTP 401 never leaks secret key
        const unauthorizedHttpLayer = Layer.succeed(
          HttpClient.HttpClient,
          HttpClient.make((request) =>
            Effect.succeed(
              HttpClientResponse.fromWeb(
                request,
                new Response('Invalid key sk-secret-key', { status: 401 }),
              ),
            ),
          ),
        );

        const authExit = yield* DecisionModel.decide(def, { input: { code: 'bad()' } }).pipe(
          Effect.provide(makeProviderLayer(providerConfig, unauthorizedHttpLayer)),
          Effect.flip,
        );

        expect(authExit.reason._tag).toBe('AuthenticationError');
        expect(authExit.message).not.toContain('sk-secret-key');
      }),
  );

  it.effect('chunkFile and parseDiffChangedLines handle boundaries and pure deletions', () =>
    Effect.sync(() => {
      expect(chunkFile('empty.ts', '')).toEqual([]);
      const lines = Array.from({ length: CHUNK_LINES + 5 }, (_, i) => `l${i + 1}`).join('\n');
      const allChunks = chunkFile('f.ts', lines);
      expect(allChunks).toHaveLength(2);
      expect(allChunks[0]!.startLine).toBe(1);
      expect(allChunks[0]!.endLine).toBe(200);
      expect(allChunks[1]!.startLine).toBe(201);
      expect(allChunks[1]!.endLine).toBe(205);

      const onlySecond = chunkFile('f.ts', lines, [{ start: 201, end: 201 }]);
      expect(onlySecond).toHaveLength(1);
      expect(onlySecond[0]!.startLine).toBe(201);

      const diff = [
        'diff --git a/a.ts b/a.ts',
        '+++ b/a.ts',
        '@@ -10,0 +11 @@',
        '@@ -20,2 +25,0 @@',
        '@@ -1,1 +0,0 @@',
      ].join('\n');

      const parsed = parseDiffChangedLines(diff);

      expect(parsed.get('a.ts')).toEqual([
        { start: 11, end: 11 },
        { start: 25, end: 25 },
      ]);
    }),
  );
});
