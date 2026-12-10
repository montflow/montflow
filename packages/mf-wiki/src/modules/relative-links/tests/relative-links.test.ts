import * as Vitest from '@effect/vitest';
import { Effect } from 'effect';
import * as RelativeLinks from '../index.js';

/** An `exists` probe over a fixed set of repo-relative paths. */
const existing = (...paths: ReadonlyArray<string>) => {
  const known = new Set(paths);

  return (path: string) => Effect.succeed(known.has(path));
};

Vitest.describe('RelativeLinks.relativeLinks', () => {
  Vitest.it.effect('flags a link whose target does not exist, with its line', () =>
    Effect.gen(function* () {
      const findings = yield* RelativeLinks.relativeLinks({
        file: 'packages/x/wiki/index.md',
        text: 'ok\n[gone](./missing.md)',
        exists: existing('packages/x/wiki/index.md'),
      });

      Vitest.expect(findings).toStrictEqual([
        {
          file: 'packages/x/wiki/index.md',
          check: 'relative-links',
          message: 'line 2: broken link "./missing.md" (packages/x/wiki/missing.md does not exist)',
        },
      ]);
    }),
  );

  Vitest.it.effect('passes a link that resolves, after stripping its fragment', () =>
    Effect.gen(function* () {
      const findings = yield* RelativeLinks.relativeLinks({
        file: 'wiki/index.md',
        text: '[up](../README.md#install)',
        exists: existing('README.md'),
      });

      Vitest.expect(findings).toStrictEqual([]);
    }),
  );

  Vitest.it.effect('skips http, https, mailto and pure anchor links', () =>
    Effect.gen(function* () {
      const findings = yield* RelativeLinks.relativeLinks({
        file: 'wiki/index.md',
        text: '[a](https://x.dev) [b](http://x.dev) [c](mailto:a@b.c) [d](#top)',
        exists: existing(),
      });

      Vitest.expect(findings).toStrictEqual([]);
    }),
  );

  Vitest.it.effect('ignores links inside a fenced code block', () =>
    Effect.gen(function* () {
      const findings = yield* RelativeLinks.relativeLinks({
        file: 'wiki/index.md',
        text: ['```md', '[example](./nope.md)', '```'].join('\n'),
        exists: existing(),
      });

      Vitest.expect(findings).toStrictEqual([]);
    }),
  );
});
