import { doctorPackageRoot, loadManifest, runPayloadDoctor } from '@montflow/cli';
import raw from '../../../payload.json' with { type: 'json' };
import { EMBEDDED_PAYLOAD } from './embedded-payload.generated.js';

const manifest = loadManifest(raw, '@montflow/traits');

export const doctor = (root: string, check: boolean) =>
  runPayloadDoctor(root, manifest, {
    check,
    packageRoot: doctorPackageRoot(import.meta.dirname),
    embedded: EMBEDDED_PAYLOAD,
    invocation: 'mf traits doctor',
    subject: 'trait skills',
  });
