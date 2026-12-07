import { NodeServices } from '@effect/platform-node';
import * as Vitest from '@effect/vitest';
import { Cause, Effect, Exit, Layer, Path } from 'effect';
import { FileSystem } from 'effect/FileSystem';
import { Host } from '../../../services/index.js';
import * as PrEngines from '../pr-engines.apps.module.js';
import * as ReportEngines from '../report-engines.apps.module.js';

const EXAMPLE = Effect.fnUntraced(function* () {
  const path = yield* Path.Path;

  return path.resolve(
    import.meta.dirname,
    '../../../../skills/mf-mode-observe/references/example.trace.jsonl',
  );
});

const freshRoot = Effect.fnUntraced(function* () {
  const fs = yield* FileSystem;

  return yield* fs.makeTempDirectoryScoped({ prefix: 'mf-mode-report-' });
});

const failure = <A>(exit: Exit.Exit<A, string>): string =>
  Exit.isFailure(exit) ? String(Cause.squash(exit.cause)) : '';

const options = (
  dir: string,
  trace: string,
  overrides: Partial<ReportEngines.ReportOptions> = {},
) => ({
  root: dir,
  trace,
  out: dir,
  title: undefined,
  browser: 'fake-chrome',
  images: true,
  ...overrides,
});

/** A browser that answers the probe with a height and writes what it is asked to write. */
const fakeBrowser = (calls: Array<ReadonlyArray<string>>) =>
  Layer.effect(
    Host.Host,
    Effect.gen(function* () {
      const fs = yield* FileSystem;

      return {
        env: {},
        installed: () => Effect.succeed(false),
        executable: () => Effect.succeed(false),
        run: () => Effect.succeed(0),
        exec: (_binary, args) =>
          Effect.gen(function* () {
            calls.push(args);

            const write = args.find(
              (arg) => arg.startsWith('--screenshot=') || arg.startsWith('--print-to-pdf='),
            );

            if (write !== undefined) {
              yield* fs
                .writeFileString(write.slice(write.indexOf('=') + 1), 'bytes')
                .pipe(Effect.orDie);
            }

            const dump = args.includes('--dump-dom');

            return { code: 0, stdout: dump ? '<title>mf-mode-height:777</title>' : '', stderr: '' };
          }),
      };
    }),
  ).pipe(Layer.provide(NodeServices.layer));

const find = (host: Parameters<typeof Host.fake>[0], flag?: string) =>
  ReportEngines.findBrowser(flag).pipe(
    Effect.provide(Layer.mergeAll(NodeServices.layer, Host.fake(host))),
  );

Vitest.describe('report engine', () => {
  Vitest.it.effect('writes the HTML, the summary PNG and the PDF', () => {
    const calls: Array<ReadonlyArray<string>> = [];

    return Effect.gen(function* () {
      const fs = yield* FileSystem;
      const path = yield* Path.Path;
      const dir = yield* freshRoot();
      const result = yield* ReportEngines.report(options(dir, yield* EXAMPLE()));
      Vitest.expect(result.html).toBe(path.join(dir, 'example.trace.report.html'));
      Vitest.expect(result.png).toBe(path.join(dir, 'example.trace.report.png'));
      Vitest.expect(result.pdf).toBe(path.join(dir, 'example.trace.report.pdf'));
      Vitest.expect(result.skipped).toBeUndefined();
      Vitest.expect(result.events).toBe(72);
      Vitest.expect(yield* fs.readFileString(result.html)).toContain('<h2>Timeline</h2>');
      Vitest.expect((yield* fs.readDirectory(dir)).toSorted()).toEqual([
        'example.trace.report.html',
        'example.trace.report.pdf',
        'example.trace.report.png',
      ]);
      const shot = calls.find((args) => args.some((arg) => arg.startsWith('--screenshot=')));
      Vitest.expect(shot).toContain('--window-size=1200,777');
      Vitest.expect(shot?.at(-1)).toMatch(/report\.html#card$/);
      Vitest.expect(calls.every((args) => args.includes('--headless'))).toBe(true);
    }).pipe(Effect.provide(Layer.mergeAll(NodeServices.layer, fakeBrowser(calls))));
  });

  Vitest.it.effect('still writes the HTML when the browser fails, and says why', () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem;
      const dir = yield* freshRoot();
      const result = yield* ReportEngines.report(options(dir, yield* EXAMPLE()));
      Vitest.expect(result.png).toBeUndefined();
      Vitest.expect(result.skipped).toContain('fake-chrome exited 1: no display');
      Vitest.expect(yield* fs.exists(result.html)).toBe(true);
      Vitest.expect(yield* fs.readDirectory(dir)).toEqual(['example.trace.report.html']);
    }).pipe(
      Effect.provide(
        Layer.mergeAll(
          NodeServices.layer,
          Host.fake({ exec: () => ({ code: 1, stdout: '', stderr: 'no display' }) }),
        ),
      ),
    ),
  );

  Vitest.it.effect(
    'resolves a relative trace and out against --dir, not the process directory',
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem;
        const path = yield* Path.Path;
        const root = yield* freshRoot();
        yield* fs.makeDirectory(path.join(root, 'scratch'));
        yield* fs.writeFileString(
          path.join(root, 'scratch/run.jsonl'),
          yield* fs.readFileString(yield* EXAMPLE()),
        );
        yield* fs.writeFileString(path.join(root, 'body.md'), '## Summary\nx\n');

        const result = yield* ReportEngines.report({
          ...options(root, 'scratch/run.jsonl'),
          out: 'reports',
          images: false,
        });

        Vitest.expect(result.html).toBe(path.join(root, 'reports/run.report.html'));
        Vitest.expect(yield* fs.exists(result.html)).toBe(true);
        const checked = yield* PrEngines.check({ root, bodyFile: 'body.md', title: undefined });
        Vitest.expect(checked.errors).toBeGreaterThan(0);
      }).pipe(Effect.provide(Layer.mergeAll(NodeServices.layer, Host.fake({})))),
  );

  Vitest.it.effect('refuses a missing trace and an empty trace', () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem;
      const path = yield* Path.Path;
      const dir = yield* freshRoot();
      const empty = path.join(dir, 'empty.jsonl');
      yield* fs.writeFileString(empty, 'not json\n');

      const run = (overrides: Partial<ReportEngines.ReportOptions>) =>
        Effect.exit(ReportEngines.report(options(dir, '', overrides)));

      Vitest.expect(failure(yield* run({ trace: path.join(dir, 'missing.jsonl') }))).toContain(
        'Cannot read',
      );
      Vitest.expect(failure(yield* run({ trace: empty }))).toContain('No valid events');
    }).pipe(Effect.provide(Layer.mergeAll(NodeServices.layer, Host.fake({})))),
  );

  Vitest.it.effect(
    'finds a browser: flag, then MF_MODE_BROWSER, then PATH, then a Playwright shell',
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem;
        const path = yield* Path.Path;
        const home = yield* freshRoot();

        const shell = path.join(
          home,
          '.cache/ms-playwright/chromium_headless_shell-1228/chrome-linux',
        );

        yield* fs.makeDirectory(shell, { recursive: true });
        yield* fs.writeFileString(path.join(shell, 'chrome-headless-shell'), '');

        const all = {
          env: { MF_MODE_BROWSER: '/opt/env-chrome', HOME: home },
          installed: ['chromium'],
        };

        Vitest.expect(yield* find(all, '/opt/flag-chrome')).toBe('/opt/flag-chrome');
        Vitest.expect(yield* find(all)).toBe('/opt/env-chrome');
        Vitest.expect(yield* find({ env: { HOME: home }, installed: ['chromium'] })).toBe(
          'chromium',
        );
        Vitest.expect(yield* find({ env: { HOME: home } })).toBe(
          path.join(shell, 'chrome-headless-shell'),
        );
      }).pipe(Effect.provide(NodeServices.layer)),
  );
});
