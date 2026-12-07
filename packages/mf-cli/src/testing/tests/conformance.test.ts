import { expect, it } from 'vitest';
import { demo } from '../../modules/contract/tests/fixture.js';
import { conform } from '../index.js';

// oxlint-disable-next-line montflow/no-process-env -- skips the drift case while the snapshot is being rewritten; the switch is set by whoever runs the suite.
const skipDrift = process.env['MF_CONFORMANCE_UPDATE'] === '1';

const snapshot = `${import.meta.dirname}/__snapshots__/demo.json`;

// A committed snapshot that cannot match the demo command's output.
const drifted = `${import.meta.dirname}/__snapshots__/drift.json`;

it('the demo command matches its stored conformance snapshot in every mode', async () => {
  await conform({ command: demo, args: [], snapshot, program: 'mf demo' });
});

(skipDrift ? it.skip : it)('the harness fails when a mode drifts from the snapshot', async () => {
  await expect(
    conform({ command: demo, args: [], snapshot: drifted, program: 'mf demo', modes: ['agent'] }),
  ).rejects.toThrow();
});
