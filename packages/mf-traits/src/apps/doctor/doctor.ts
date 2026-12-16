import { Effect } from 'effect';
import {
  CONFIG_FILE,
  type PAYLOAD_DOCTOR_OUTPUT,
  type Row,
  doctorPackageRoot,
  payloadDoctorRows,
  readConfig,
  runPayloadDoctor,
  traitPackEnabled,
} from '@montflow/cli';
import { manifest } from '../../packs.js';
import { type EnvRecord, ProviderReadiness, resolveProvider } from '../../provider.js';
import { EMBEDDED_PAYLOAD } from './embedded-payload.generated.js';

const evaluateDoctorRow = (readiness: ProviderReadiness): Row<typeof PAYLOAD_DOCTOR_OUTPUT> =>
  ProviderReadiness.$match(readiness, {
    Unconfigured: () => ({
      kind: 'evaluate',
      name: 'evaluate',
      status: 'unconfigured',
      state: 'info',
      detail: 'evaluate: unconfigured (DECISION_MODEL_PROVIDER is unset)',
      target: CONFIG_FILE,
      source: '',
    }),
    Ready: ({ config }) => ({
      kind: 'evaluate',
      name: 'evaluate',
      status: 'ok',
      state: 'configured',
      detail: `evaluate: openrouter (${config.model})`,
      target: CONFIG_FILE,
      source: '',
    }),
    Misconfigured: ({ reason }) => ({
      kind: 'evaluate',
      name: 'evaluate',
      status: 'blocked',
      state: 'misconfigured',
      detail: reason,
      target: CONFIG_FILE,
      source: '',
    }),
  });

export const doctor = (root: string, check: boolean, env?: EnvRecord) =>
  Effect.gen(function* () {
    const payloadResult = yield* runPayloadDoctor(root, manifest, {
      check,
      packageRoot: doctorPackageRoot(import.meta.dirname),
      embedded: EMBEDDED_PAYLOAD,
      invocation: 'mf traits doctor',
      subject: 'traits and trait skills',
      packEnabled: traitPackEnabled,
    });

    const config = yield* readConfig(root).pipe(Effect.orElseSucceed(() => ({})));
    const readiness = yield* resolveProvider(root, config, env);
    const evaluateRow = evaluateDoctorRow(readiness);
    const rows = [...payloadDoctorRows(payloadResult), evaluateRow];
    const healthy = payloadResult.healthy && !ProviderReadiness.$is('Misconfigured')(readiness);

    const message = ProviderReadiness.$match(readiness, {
      Unconfigured: () => payloadResult.message,
      Ready: () => payloadResult.message,
      Misconfigured: ({ reason, fix }) =>
        payloadResult.healthy ? `${reason} ${fix}` : `${payloadResult.message}\n${reason} ${fix}`,
    });

    return {
      ...payloadResult,
      rows,
      healthy,
      message,
      readiness,
    };
  });
