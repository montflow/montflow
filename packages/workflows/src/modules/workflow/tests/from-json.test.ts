import * as Vitest from '@effect/vitest';
import { Schema } from 'effect';
import * as Workflow from '../index.js';

const fromJson = Schema.decodeUnknownSync(Schema.fromJsonString(Schema.Unknown));

const toJson = Schema.encodeSync(Schema.fromJsonString(Schema.Unknown));

const workflow = Workflow.make('ship-feature', 'Ship a feature.');

Vitest.describe('Workflow.FromJson runtime', () => {
  Vitest.it('decodes a workflow file', () => {
    const json = toJson(Workflow.encode(workflow));
    Vitest.expect(Schema.decodeUnknownSync(Workflow.FromJson)(json)).toStrictEqual(workflow);
  });

  Vitest.it('rejects malformed JSON', () => {
    Vitest.expect(() => Schema.decodeUnknownSync(Workflow.FromJson)('{oops')).toThrow();
  });

  Vitest.it('round-trips through encode', () => {
    const json = Schema.encodeUnknownSync(Workflow.FromJson)(workflow);
    Vitest.expect(fromJson(json)).toStrictEqual(Workflow.encode(workflow));
  });
});
