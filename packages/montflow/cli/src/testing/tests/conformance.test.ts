import { mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, it } from 'vitest';
import { demo } from '../../modules/contract/tests/fixture.js';
import { conform } from '../index.js';

// oxlint-disable-next-line montflow/no-process-env -- skips the drift case while the snapshot is being rewritten; the switch is set by whoever runs the suite.
const skipDrift = process.env['MF_CONFORMANCE_UPDATE'] === '1';

const snapshot = fileURLToPath(new URL('./__snapshots__/demo.json', import.meta.url));

it('the demo command matches its stored conformance snapshot in every mode', async () => {
  await conform({ command: demo, args: [], snapshot, program: 'mf demo' });
});

(skipDrift ? it.skip : it)('the harness fails when a mode drifts from the snapshot', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'conformance-'));
  const drifted = join(dir, 'demo.json');
  await writeFile(drifted, '{}\n');
  await expect(
    conform({ command: demo, args: [], snapshot: drifted, program: 'mf demo', modes: ['agent'] }),
  ).rejects.toThrow();
});
