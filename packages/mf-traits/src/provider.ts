import {
  Config,
  Data,
  Effect,
  FileSystem,
  Layer,
  Match,
  Option,
  Path,
  Redacted,
  Schema,
} from 'effect';
import { AiError, type Decision, DecisionModel } from 'effect/ai';
import { FetchHttpClient, HttpClient, HttpClientRequest } from 'effect/http';
import { CONFIG_FILE, type Config as RepoConfig, DECISION_MODEL_PROVIDERS } from '@montflow/cli';

export const DEFAULT_OPENROUTER_API_URL = 'https://openrouter.ai/api';

export type ProviderConfig = Data.TaggedEnum<{
  readonly OpenRouter: {
    readonly apiKey: Redacted.Redacted<string>;
    readonly model: string;
    readonly baseUrl: string;
  };
}>;

export const ProviderConfig = Data.taggedEnum<ProviderConfig>();

export type ProviderReadiness = Data.TaggedEnum<{
  readonly Unconfigured: {};
  readonly Ready: { readonly config: ProviderConfig };
  readonly Misconfigured: { readonly reason: string; readonly fix: string };
}>;

export const ProviderReadiness = Data.taggedEnum<ProviderReadiness>();

const ProviderAnswer = Data.taggedEnum<DecisionModel.ProviderAnswer>();

export type EnvRecord = Readonly<Record<string, string | undefined>>;

const KNOWN_ENV_KEYS = [
  'DECISION_MODEL_PROVIDER',
  'OPENROUTER_API_KEY',
  'OPENROUTER_API_URL',
] as const;

const stripMatchingQuotes = (value: string): string => {
  if (value.length >= 2) {
    const first = value[0];
    const last = value[value.length - 1];

    if ((first === '"' && last === '"') || (first === "'" && last === "'")) {
      return value.slice(1, -1);
    }
  }

  return value;
};

export const parseDotEnv = (text: string): Readonly<Record<string, string>> => {
  const entries: Array<readonly [string, string]> = [];

  for (const rawLine of text.split(/\r?\n/u)) {
    const line = rawLine.trim();

    if (line.length === 0 || line.startsWith('#')) continue;

    const separator = line.indexOf('=');

    if (separator <= 0) continue;

    const key = line.slice(0, separator).trim();

    if (key.length === 0) continue;

    const rawValue = line.slice(separator + 1).trim();
    entries.push([key, stripMatchingQuotes(rawValue)]);
  }

  return Object.fromEntries(entries);
};

const readProcessEnv = Effect.gen(function* () {
  const entries: Array<readonly [string, string]> = [];

  for (const key of KNOWN_ENV_KEYS) {
    const value = yield* Config.option(Config.String(key)).pipe(
      Effect.orElseSucceed(() => Option.none<string>()),
    );

    if (Option.isSome(value)) {
      entries.push([key, value.value]);
    }
  }

  return Object.fromEntries(entries);
});

export const loadWorkspaceEnv = (
  root: string,
  envOverride?: EnvRecord,
): Effect.Effect<EnvRecord, never, FileSystem.FileSystem | Path.Path> =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const dotEnvPath = path.join(root, '.env');

    const fileEnv = yield* fs.exists(dotEnvPath).pipe(
      Effect.flatMap((exists) => (exists ? fs.readFileString(dotEnvPath) : Effect.succeed(''))),
      Effect.map(parseDotEnv),
      Effect.orElseSucceed((): Readonly<Record<string, string>> => ({})),
    );

    const processEnv: EnvRecord = envOverride ?? (yield* readProcessEnv);

    const entries: Array<readonly [string, string]> = [
      ...Object.entries(fileEnv),
      ...Object.entries(processEnv).flatMap(([key, value]) =>
        value === undefined ? [] : ([[key, value]] as const),
      ),
    ];

    return Object.fromEntries(entries);
  });

export const resolveProvider = (
  root: string,
  config: RepoConfig,
  envOverride?: EnvRecord,
): Effect.Effect<ProviderReadiness, never, FileSystem.FileSystem | Path.Path> =>
  Effect.gen(function* () {
    const env = yield* loadWorkspaceEnv(root, envOverride);
    const rawProvider = env.DECISION_MODEL_PROVIDER?.trim() ?? '';

    if (rawProvider.length === 0) {
      return ProviderReadiness.Unconfigured();
    }

    if (rawProvider === 'openrouter') {
      const apiKey = env.OPENROUTER_API_KEY?.trim() ?? '';

      if (apiKey.length === 0) {
        return ProviderReadiness.Misconfigured({
          reason:
            'DECISION_MODEL_PROVIDER is set to "openrouter", but OPENROUTER_API_KEY is unset or empty.',
          fix: 'Set OPENROUTER_API_KEY in your environment or workspace .env file.',
        });
      }

      const model = config.traits?.evaluate?.model?.openrouter?.trim() ?? '';

      if (model.length === 0) {
        return ProviderReadiness.Misconfigured({
          reason: `DECISION_MODEL_PROVIDER is set to "openrouter", but traits.evaluate.model.openrouter is not set in ${CONFIG_FILE}.`,
          fix: `Set traits.evaluate.model.openrouter in ${CONFIG_FILE}.`,
        });
      }

      const baseUrl = env.OPENROUTER_API_URL?.trim() || DEFAULT_OPENROUTER_API_URL;

      return ProviderReadiness.Ready({
        config: ProviderConfig.OpenRouter({
          apiKey: Redacted.make(apiKey),
          model,
          baseUrl,
        }),
      });
    }

    return ProviderReadiness.Misconfigured({
      reason: `Unknown DECISION_MODEL_PROVIDER "${rawProvider}". Supported: ${DECISION_MODEL_PROVIDERS.join(', ')}.`,
      fix: 'Set DECISION_MODEL_PROVIDER=openrouter',
    });
  });

const ChoiceAnswerSchema = Schema.Struct({
  type: Schema.Literal('choice'),
  choice: Schema.String,
  probabilities: Schema.optionalKey(Schema.Record(Schema.String, Schema.Finite)),
  confidence: Schema.optionalKey(Schema.Finite),
});

const ScoreAnswerSchema = Schema.Struct({
  type: Schema.Literal('score'),
  score: Schema.Finite,
  probabilities: Schema.optionalKey(Schema.Record(Schema.String, Schema.Finite)),
  confidence: Schema.optionalKey(Schema.Finite),
});

const NoulAnswerSchema = Schema.Struct({
  type: Schema.Literal('noul'),
  noul: Schema.Finite,
});

const OpenRouterDecisionsResponseSchema = Schema.Struct({
  model: Schema.String,
  answers: Schema.Record(
    Schema.String,
    Schema.Union([ChoiceAnswerSchema, ScoreAnswerSchema, NoulAnswerSchema]),
  ),
  usage: Schema.Struct({
    input_tokens: Schema.Finite,
    output_tokens: Schema.Finite,
  }),
});

const OpenRouterQuestionSchema = Schema.Union([
  Schema.Struct({
    type: Schema.Literal('choice'),
    instructions: Schema.String,
    criteria: Schema.Record(Schema.String, Schema.String),
  }),
  Schema.Struct({
    type: Schema.Literal('score'),
    instructions: Schema.String,
    criteria: Schema.Array(Schema.String),
  }),
  Schema.Struct({
    type: Schema.Literal('noul'),
    instructions: Schema.String,
    criteria: Schema.optionalKey(
      Schema.Struct({
        false: Schema.String,
        true: Schema.String,
      }),
    ),
  }),
]).pipe(Schema.toTaggedUnion('type'));

type OpenRouterQuestion = typeof OpenRouterQuestionSchema.Type;

const sanitizeSecret = (message: string, secret: string): string =>
  secret.length > 0 ? message.split(secret).join('[REDACTED]') : message;

const toOpenRouterQuestion = (decision: Decision.Any): OpenRouterQuestion =>
  Match.value(decision).pipe(
    Match.tagsExhaustive({
      Classify: (d): OpenRouterQuestion => ({
        type: 'choice',
        instructions: d.instructions,
        criteria: d.criteria,
      }),
      Rate: (d): OpenRouterQuestion => ({
        type: 'score',
        instructions: d.instructions,
        criteria: d.criteria,
      }),
      Probability: (d): OpenRouterQuestion => ({
        type: 'noul',
        instructions: d.instructions,
        ...(d.criteria === undefined ? undefined : { criteria: d.criteria }),
      }),
    }),
  );

const httpStatusError = (status: number, bodyText: string): AiError.AiError => {
  const detail = bodyText.trim().slice(0, 300);
  const suffix = detail.length > 0 ? `: ${detail}` : '';

  if (status === 401 || status === 403) {
    return AiError.make({
      module: 'OpenRouterDecisionModel',
      method: 'decide',
      reason: new AiError.AuthenticationError({
        kind: status === 401 ? 'InvalidKey' : 'InsufficientPermissions',
        description: `OpenRouter returned HTTP ${status}${suffix}`,
      }),
    });
  }

  if (status === 429) {
    return AiError.make({
      module: 'OpenRouterDecisionModel',
      method: 'decide',
      reason: new AiError.RateLimitError({}),
    });
  }

  if (status >= 400 && status < 500) {
    return AiError.make({
      module: 'OpenRouterDecisionModel',
      method: 'decide',
      reason: new AiError.InvalidRequestError({
        description: `OpenRouter returned HTTP ${status}${suffix}`,
      }),
    });
  }

  return AiError.make({
    module: 'OpenRouterDecisionModel',
    method: 'decide',
    reason: new AiError.InternalProviderError({
      description: `OpenRouter returned HTTP ${status}${suffix}`,
    }),
  });
};

const makeOpenRouterDecisionModel = (
  config: Extract<ProviderConfig, { readonly _tag: 'OpenRouter' }>,
): Effect.Effect<DecisionModel.DecisionModel, never, HttpClient.HttpClient> =>
  Effect.gen(function* () {
    const httpClient = yield* HttpClient.HttpClient;

    return yield* DecisionModel.make({
      probabilityPrecision: 2,
      decide: ({ state, decisions }) =>
        Effect.gen(function* () {
          const url = `${config.baseUrl.replace(/\/+$/u, '')}/alpha/decisions`;
          const apiKey = Redacted.value(config.apiKey);

          const questions: Record<string, OpenRouterQuestion> = Object.fromEntries(
            Object.entries(decisions).map(([key, decision]) => [
              key,
              toOpenRouterQuestion(decision),
            ]),
          );

          const request = yield* HttpClientRequest.post(url).pipe(
            HttpClientRequest.setHeaders({
              Authorization: `Bearer ${apiKey}`,
              'Content-Type': 'application/json',
              Accept: 'application/json',
            }),
            HttpClientRequest.bodyJson({
              model: config.model,
              state,
              questions,
            }),
            Effect.mapError((cause) =>
              AiError.make({
                module: 'OpenRouterDecisionModel',
                method: 'decide',
                reason: new AiError.InvalidRequestError({
                  description: sanitizeSecret(cause.message, apiKey),
                }),
              }),
            ),
          );

          const response = yield* httpClient.execute(request).pipe(
            Effect.mapError((cause) =>
              AiError.make({
                module: 'OpenRouterDecisionModel',
                method: 'decide',
                reason: new AiError.NetworkError({
                  reason: 'TransportError',
                  request: {
                    method: 'POST',
                    url,
                    urlParams: [],
                    headers: {
                      'Content-Type': 'application/json',
                      Accept: 'application/json',
                    },
                  },
                  description: sanitizeSecret(cause.message, apiKey),
                }),
              }),
            ),
          );

          if (response.status < 200 || response.status >= 300) {
            const errorBody = yield* response.text.pipe(Effect.orElseSucceed(() => ''));

            return yield* Effect.fail(
              httpStatusError(response.status, sanitizeSecret(errorBody, apiKey)),
            );
          }

          const rawJson = yield* response.json.pipe(
            Effect.mapError((cause) =>
              AiError.make({
                module: 'OpenRouterDecisionModel',
                method: 'decide',
                reason: new AiError.InvalidOutputError({
                  description: sanitizeSecret(
                    `OpenRouter returned invalid JSON: ${cause.message}`,
                    apiKey,
                  ),
                }),
              }),
            ),
          );

          const decoded = yield* Schema.decodeUnknownEffect(OpenRouterDecisionsResponseSchema)(
            rawJson,
          ).pipe(
            Effect.mapError((error) =>
              AiError.make({
                module: 'OpenRouterDecisionModel',
                method: 'decide',
                reason: new AiError.InvalidOutputError({
                  description: sanitizeSecret(
                    `OpenRouter response failed validation: ${error.message}`,
                    apiKey,
                  ),
                }),
              }),
            ),
          );

          const answerEntries: Array<readonly [string, DecisionModel.ProviderAnswer]> = [];

          for (const [key, answer] of Object.entries(decoded.answers)) {
            if (answer.type === 'choice') {
              if (answer.probabilities === undefined) {
                return yield* Effect.fail(
                  AiError.make({
                    module: 'OpenRouterDecisionModel',
                    method: 'decide',
                    reason: new AiError.InvalidOutputError({
                      description: `OpenRouter omitted probabilities for decision "${key}".`,
                    }),
                  }),
                );
              }

              answerEntries.push([
                key,
                ProviderAnswer.Classify({
                  label: answer.choice,
                  probabilities: answer.probabilities,
                  ...(answer.confidence === undefined
                    ? undefined
                    : { confidence: answer.confidence }),
                }),
              ]);
            } else if (answer.type === 'score') {
              if (answer.probabilities === undefined) {
                return yield* Effect.fail(
                  AiError.make({
                    module: 'OpenRouterDecisionModel',
                    method: 'decide',
                    reason: new AiError.InvalidOutputError({
                      description: `OpenRouter omitted probabilities for decision "${key}".`,
                    }),
                  }),
                );
              }

              answerEntries.push([
                key,
                ProviderAnswer.Rate({
                  rating: answer.score,
                  probabilities: answer.probabilities,
                  ...(answer.confidence === undefined
                    ? undefined
                    : { confidence: answer.confidence }),
                }),
              ]);
            } else {
              answerEntries.push([
                key,
                ProviderAnswer.Probability({
                  probability: answer.noul,
                }),
              ]);
            }
          }

          return {
            answers: Object.fromEntries(answerEntries),
            usage: {
              inputTokens: decoded.usage.input_tokens,
              outputTokens: decoded.usage.output_tokens,
            },
          };
        }),
    });
  });

export const makeProviderLayer = (
  config: ProviderConfig,
  httpClientLayer: Layer.Layer<HttpClient.HttpClient> = FetchHttpClient.layer,
): Layer.Layer<DecisionModel.DecisionModel> =>
  ProviderConfig.$match(config, {
    OpenRouter: (openRouter) =>
      Layer.effect(DecisionModel.DecisionModel, makeOpenRouterDecisionModel(openRouter)).pipe(
        Layer.provide(httpClientLayer),
      ),
  });
