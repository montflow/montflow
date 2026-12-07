import { RuleTester } from 'oxlint/plugins-dev';

import { preferEffectTaggedUnionRule } from '../prefer-effect-tagged-union.ts';

const tester = new RuleTester({ languageOptions: { parserOptions: { lang: 'ts' } } });

tester.run('montflow/prefer-effect-tagged-union', preferEffectTaggedUnionRule, {
  valid: [
    'type Shape = Circle | Square;',
    "type Event = { kind: 'opened' } | { other: 'x' };",
    "type Pair = { kind: 'same' } | { kind: 'same' };",
  ],
  invalid: [
    {
      code: "type Result = { _tag: 'ok'; value: number } | { _tag: 'err'; error: string };",
      errors: [{ messageId: 'preferData', data: { discriminant: '_tag' } }],
    },
    {
      code: "type Event = { kind: 'opened' } | { kind: 'closed' };",
      errors: [{ messageId: 'preferSchema', data: { discriminant: 'kind' } }],
    },
  ],
});
