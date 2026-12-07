import * as Fs from 'node:fs';
import * as Os from 'node:os';
import * as NodePath from 'node:path';
import * as Vitest from '@effect/vitest';
import { NodeFileSystem, NodePath as PlatformPath } from '@effect/platform-node';
import { Cause, Effect, Exit, Layer } from 'effect';
import { Host } from '../../../services/index.js';
import * as PrEngines from '../pr-engines.apps.module.js';
import * as ReportEngines from '../report-engines.apps.module.js';

const EXAMPLE = NodePath.resolve(
  import.meta.dirname,
  '../../../../skills/mf-mode-observe/references/example.trace.jsonl',
);

const fresh = (): string => Fs.mkdtempSync(NodePath.join(Os.tmpdir(), 'mf-mode-report-'));

const Platform = Layer.mergeAll(NodeFileSystem.layer, PlatformPath.layer);

const failure = <A>(exit: Exit.Exit<A, string>): string =>
  Exit.isFailure(exit) ? String(Cause.squash(exit.cause)) : '';

const options = (dir: string, overrides: Partial<ReportEngines.ReportOptions> = {}) => ({
  root: dir,
  trace: EXAMPLE,
  out: dir,
  title: undefined,
  browser: 'fake-chrome',
  images: true,
  ...overrides,
});

/** A browser that answers the probe with a height and writes what it is asked to write. */
const fakeBrowser = (calls: Array<ReadonlyArray<string>>) =>
  Host.fake({
    exec: (_binary, args) => {
      calls.push(args);

      const write = args.find(
        (arg) => arg.startsWith('--screenshot=') || arg.startsWith('--print-to-pdf='),
      );

      if (write !== undefined) Fs.writeFileSync(write.slice(write.indexOf('=') + 1), 'bytes');
      const dump = args.includes('--dump-dom');

      return { code: 0, stdout: dump ? '<title>mf-mode-height:777</title>' : '', stderr: '' };
    },
  });

Vitest.describe('report engine', () => {
  Vitest.it.effect('writes the HTML, the summary PNG and the PDF', () => {
    const dir = fresh();
    const calls: Array<ReadonlyArray<string>> = [];

    return Effect.gen(function* () {
      const result = yield* ReportEngines.report(options(dir));
      Vitest.expect(result.html).toBe(NodePath.join(dir, 'example.trace.report.html'));
      Vitest.expect(result.png).toBe(NodePath.join(dir, 'example.trace.report.png'));
      Vitest.expect(result.pdf).toBe(NodePath.join(dir, 'example.trace.report.pdf'));
      Vitest.expect(result.skipped).toBeUndefined();
      Vitest.expect(result.events).toBe(72);
      Vitest.expect(Fs.readFileSync(result.html, 'utf8')).toContain('<h2>Timeline</h2>');
      Vitest.expect(Fs.readdirSync(dir).toSorted()).toEqual([
        'example.trace.report.html',
        'example.trace.report.pdf',
        'example.trace.report.png',
      ]);
      const shot = calls.find((args) => args.some((arg) => arg.startsWith('--screenshot=')));
      Vitest.expect(shot).toContain('--window-size=1200,777');
      Vitest.expect(shot?.at(-1)).toMatch(/report\.html#card$/);
      Vitest.expect(calls.every((args) => args.includes('--headless'))).toBe(true);
    }).pipe(Effect.provide(Layer.mergeAll(Platform, fakeBrowser(calls))));
  });

  Vitest.it.effect('still writes the HTML when the browser fails, and says why', () => {
    const dir = fresh();

    return Effect.gen(function* () {
      const result = yield* ReportEngines.report(options(dir));
      Vitest.expect(result.png).toBeUndefined();
      Vitest.expect(result.skipped).toContain('fake-chrome exited 1: no display');
      Vitest.expect(Fs.existsSync(result.html)).toBe(true);
      Vitest.expect(Fs.readdirSync(dir)).toEqual(['example.trace.report.html']);
    }).pipe(
      Effect.provide(
        Layer.mergeAll(
          Platform,
          Host.fake({ exec: () => ({ code: 1, stdout: '', stderr: 'no display' }) }),
        ),
      ),
    );
  });

  Vitest.it.effect(
    'resolves a relative trace and out against --dir, not the process directory',
    () => {
      const root = fresh();
      Fs.mkdirSync(NodePath.join(root, 'scratch'));
      Fs.copyFileSync(EXAMPLE, NodePath.join(root, 'scratch/run.jsonl'));
      Fs.writeFileSync(NodePath.join(root, 'body.md'), '## Summary\nx\n');

      return Effect.gen(function* () {
        const result = yield* ReportEngines.report({
          ...options(root),
          trace: 'scratch/run.jsonl',
          out: 'reports',
          images: false,
        });

        Vitest.expect(result.html).toBe(NodePath.join(root, 'reports/run.report.html'));
        Vitest.expect(Fs.existsSync(result.html)).toBe(true);
        const checked = yield* PrEngines.check({ root, bodyFile: 'body.md', title: undefined });
        Vitest.expect(checked.errors).toBeGreaterThan(0);
      }).pipe(Effect.provide(Layer.mergeAll(Platform, Host.fake({}))));
    },
  );

  Vitest.it.effect('refuses a missing trace and an empty trace', () => {
    const dir = fresh();
    const empty = NodePath.join(dir, 'empty.jsonl');
    Fs.writeFileSync(empty, 'not json\n');

    return Effect.gen(function* () {
      const run = (overrides: Partial<ReportEngines.ReportOptions>) =>
        Effect.exit(ReportEngines.report(options(dir, overrides)));

      Vitest.expect(failure(yield* run({ trace: NodePath.join(dir, 'missing.jsonl') }))).toContain(
        'Cannot read',
      );
      Vitest.expect(failure(yield* run({ trace: empty }))).toContain('No valid events');
    }).pipe(Effect.provide(Layer.mergeAll(Platform, Host.fake({}))));
  });

  Vitest.it.effect(
    'finds a browser: flag, then MF_MODE_BROWSER, then PATH, then a Playwright shell',
    () => {
      const home = fresh();

      const shell = NodePath.join(
        home,
        '.cache/ms-playwright/chromium_headless_shell-1228/chrome-linux',
      );

      Fs.mkdirSync(shell, { recursive: true });
      Fs.writeFileSync(NodePath.join(shell, 'chrome-headless-shell'), '');

      const find = (host: Parameters<typeof Host.fake>[0], flag?: string) =>
        ReportEngines.findBrowser(flag).pipe(
          Effect.provide(Layer.mergeAll(Platform, Host.fake(host))),
        );

      return Effect.gen(function* () {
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
          NodePath.join(shell, 'chrome-headless-shell'),
        );
      });
    },
  );
});
