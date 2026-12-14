import { type Config, entriesOf, loadManifest, traitPackEnabled } from '@montflow/cli';
import raw from '../artifacts.json' with { type: 'json' };

export const manifest = loadManifest(raw, '@montflow/traits');

export const enabledTraitFiles = (config: Config) =>
  new Set(
    entriesOf(manifest, 'trait')
      .filter(({ pack }) => pack === undefined || traitPackEnabled(config, pack))
      .map(({ name }) => `${name}.md`),
  );
