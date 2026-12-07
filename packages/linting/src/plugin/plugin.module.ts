import { eslintCompatPlugin } from '@oxlint/plugins';

import { indexStarExportsRule } from '../rules/index-star-exports.ts';
import { noChainedPipeRule } from '../rules/no-chained-pipe.ts';
import { noClockAccessRule } from '../rules/no-clock-access.ts';
import { noDataFirstEffectRule } from '../rules/no-data-first-effect.ts';
import { noGlobalFetchRule } from '../rules/no-global-fetch.ts';
import { noIsRecordRule } from '../rules/no-is-record.ts';
import { noLogExtraArgsRule } from '../rules/no-log-extra-args.ts';
import { noMathRandomRule } from '../rules/no-math-random.ts';
import { noNativeDateRule } from '../rules/no-native-date.ts';
import { noNativeJsonRule } from '../rules/no-native-json.ts';
import { noNodePlatformImportsRule } from '../rules/no-node-platform-imports.ts';
import { noNullishTypesRule } from '../rules/no-nullish-types.ts';
import { noProcessEnvRule } from '../rules/no-process-env.ts';
import { noPromiseCatchRule } from '../rules/no-promise-catch.ts';
import { noSilentIgnoreRule } from '../rules/no-silent-ignore.ts';
import { noSwitchOnTagRule } from '../rules/no-switch-on-tag.ts';
import { noTimersRule } from '../rules/no-timers.ts';
import { noTryCatchRule } from '../rules/no-try-catch.ts';
import { preferBarrelImportsRule } from '../rules/prefer-barrel-imports.ts';
import { preferEffectTaggedUnionRule } from '../rules/prefer-effect-tagged-union.ts';
import { requireColocatedModuleTestsRule } from '../rules/require-colocated-module-tests.ts';
import { requireModuleIndexRule } from '../rules/require-module-index.ts';

/**
 * Montflow oxlint plugin for custom lint rules.
 *
 * These rules mechanically enforce the parts of the mf-profiles-effect-reviewer profile
 * that do not need human judgment — platform services over raw imports and
 * Effect modules over hand-rolled branching. Anything requiring judgment
 * (error-boundary placement, retry idempotency, layer shape) stays with the
 * reviewer. See `.agents/@montflow/profiles/mf-profiles-effect-reviewer/PROFILE.md`.
 *
 * Add rules under `src/rules/` and register them here.
 * See vendored anti-slop at `tooling/oxlint/anti-slop/` for rule authoring
 * patterns (`defineRule` from `@oxlint/plugins`).
 */
export const montflowPlugin = eslintCompatPlugin({
  meta: { name: 'montflow' },
  rules: {
    'index-star-exports': indexStarExportsRule,
    'no-chained-pipe': noChainedPipeRule,
    'no-clock-access': noClockAccessRule,
    'no-data-first-effect': noDataFirstEffectRule,
    'no-global-fetch': noGlobalFetchRule,
    'no-is-record': noIsRecordRule,
    'no-log-extra-args': noLogExtraArgsRule,
    'no-math-random': noMathRandomRule,
    'no-native-date': noNativeDateRule,
    'no-native-json': noNativeJsonRule,
    'no-node-platform-imports': noNodePlatformImportsRule,
    'no-nullish-types': noNullishTypesRule,
    'no-process-env': noProcessEnvRule,
    'no-promise-catch': noPromiseCatchRule,
    'no-silent-ignore': noSilentIgnoreRule,
    'no-switch-on-tag': noSwitchOnTagRule,
    'no-timers': noTimersRule,
    'no-try-catch': noTryCatchRule,
    'prefer-barrel-imports': preferBarrelImportsRule,
    'prefer-effect-tagged-union': preferEffectTaggedUnionRule,
    'require-colocated-module-tests': requireColocatedModuleTestsRule,
    'require-module-index': requireModuleIndexRule,
  },
});

export default montflowPlugin;
