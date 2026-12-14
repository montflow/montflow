import { doctorPackageRoot, runPayloadDoctor, traitPackEnabled } from '@montflow/cli';
import { manifest } from '../../packs.js';
import { EMBEDDED_PAYLOAD } from './embedded-payload.generated.js';

export const doctor = (root: string, check: boolean) =>
  runPayloadDoctor(root, manifest, {
    check,
    packageRoot: doctorPackageRoot(import.meta.dirname),
    embedded: EMBEDDED_PAYLOAD,
    invocation: 'mf traits doctor',
    subject: 'traits and trait skills',
    packEnabled: traitPackEnabled,
  });
