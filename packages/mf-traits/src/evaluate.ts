import { Effect, Schema } from 'effect';
import { type AiError, Decision, DecisionModel } from 'effect/ai';
import type { FileChunk } from './targets.js';
import type { Trait } from './trait.js';

export const MAX_TRAITS_PER_BATCH = 16;

export const MAX_BATCH_BYTES = 24 * 1024;

export const EVALUATE_LABELS = [
  'compliant',
  'violation',
  'not-applicable',
  'inconclusive',
] as const;

export type EvaluateLabel = (typeof EVALUATE_LABELS)[number];

export interface EvaluateFinding {
  readonly status: 'violation' | 'inconclusive';
  readonly trait: string;
  readonly file: string;
  readonly lines: string;
  readonly probabilities: string;
  readonly detail: string;
}

const CHUNK_BOUNDARY_DETAIL = 'Chunk start line is a boundary, not the exact violation line.';

const ChunkInputSchema = Schema.Struct({
  path: Schema.String,
  startLine: Schema.Number,
  endLine: Schema.Number,
  code: Schema.String,
});

const buildTraitInstructions = (trait: Trait): string => {
  const parts = [
    `Trait: ${trait.name}`,
    `Subject: ${trait.subject}`,
    `Requirement: ${trait.requirement}`,
    `Purpose: ${trait.purpose}`,
  ];

  if (trait.applicability !== undefined) {
    parts.push(`Applicability: ${trait.applicability}`);
  }

  if (trait.body.trim().length > 0) {
    parts.push(`Notes:\n${trait.body.trim()}`);
  }

  return parts.join('\n');
};

const traitDecision = (trait: Trait): Decision.Classify<EvaluateLabel> =>
  Decision.classify({
    instructions: buildTraitInstructions(trait),
    criteria: {
      compliant: 'The code chunk is in scope for the trait and satisfies its requirement.',
      violation: 'The code chunk is in scope for the trait and clearly violates its requirement.',
      'not-applicable': 'The trait subject or applicability does not apply to this code chunk.',
      inconclusive:
        'The code chunk may be in scope, but there is not enough context here to judge compliance.',
    },
  });

const encodeJson = Schema.encodeSync(Schema.fromJsonString(Schema.Json));

const decisionByteLength = (trait: Trait): number => {
  const decision = traitDecision(trait);

  return Buffer.byteLength(
    encodeJson({
      [trait.name]: {
        instructions: decision.instructions,
        criteria: decision.criteria,
      },
    }),
    'utf8',
  );
};

export const batchTraits = (traits: ReadonlyArray<Trait>): ReadonlyArray<ReadonlyArray<Trait>> => {
  if (traits.length === 0) return [];

  const batches: Trait[][] = [];
  let current: Trait[] = [];
  let currentBytes = 2;

  for (const trait of traits) {
    const entryBytes = decisionByteLength(trait);
    const wouldExceedCount = current.length >= MAX_TRAITS_PER_BATCH;
    const wouldExceedBytes = current.length > 0 && currentBytes + entryBytes > MAX_BATCH_BYTES;

    if (wouldExceedCount || wouldExceedBytes) {
      batches.push(current);
      current = [trait];
      currentBytes = 2 + entryBytes;
    } else {
      current.push(trait);
      currentBytes += entryBytes;
    }
  }

  if (current.length > 0) {
    batches.push(current);
  }

  return batches;
};

const PROBABILITY_DISPLAY_ORDER: ReadonlyArray<EvaluateLabel> = [
  'violation',
  'compliant',
  'not-applicable',
  'inconclusive',
];

const formatProbabilities = (probabilities: Readonly<Record<EvaluateLabel, number>>): string =>
  PROBABILITY_DISPLAY_ORDER.map((label) => `${label}=${probabilities[label].toFixed(2)}`).join(' ');

const byCodePoint = (left: string, right: string): number =>
  left < right ? -1 : left > right ? 1 : 0;

interface InternalFinding {
  readonly finding: EvaluateFinding;
  readonly startLine: number;
}

export const evaluateChunks = (
  chunks: ReadonlyArray<FileChunk>,
  traits: ReadonlyArray<Trait>,
): Effect.Effect<ReadonlyArray<EvaluateFinding>, AiError.AiError, DecisionModel.DecisionModel> =>
  Effect.gen(function* () {
    if (chunks.length === 0 || traits.length === 0) return [];

    const batches = batchTraits(traits);
    const collected: InternalFinding[] = [];

    for (const chunk of chunks) {
      for (const batch of batches) {
        const decisions: Record<string, Decision.Classify<EvaluateLabel>> = {};

        for (const trait of batch) {
          decisions[trait.name] = traitDecision(trait);
        }

        const definition = Decision.make({
          input: ChunkInputSchema,
          decisions,
        });

        const { answers } = yield* DecisionModel.decide(definition, {
          input: {
            path: chunk.path,
            startLine: chunk.startLine,
            endLine: chunk.endLine,
            code: chunk.content,
          },
        });

        for (const trait of batch) {
          const answer = answers[trait.name];

          if (answer === undefined) continue;

          if (answer.label !== 'violation' && answer.label !== 'inconclusive') continue;

          collected.push({
            startLine: chunk.startLine,
            finding: {
              status: answer.label,
              trait: trait.name,
              file: chunk.path,
              lines: `${chunk.startLine}-${chunk.endLine}`,
              probabilities: formatProbabilities(answer.probabilities),
              detail: CHUNK_BOUNDARY_DETAIL,
            },
          });
        }
      }
    }

    return collected
      .toSorted((left, right) => {
        if (left.finding.status !== right.finding.status) {
          return left.finding.status === 'violation' ? -1 : 1;
        }

        const fileCmp = byCodePoint(left.finding.file, right.finding.file);

        if (fileCmp !== 0) return fileCmp;

        if (left.startLine !== right.startLine) {
          return left.startLine - right.startLine;
        }

        return byCodePoint(left.finding.trait, right.finding.trait);
      })
      .map((item) => item.finding);
  });
