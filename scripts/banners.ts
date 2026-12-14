#!/usr/bin/env bun
/**
 * Write the README banner of every published montflow package.
 *
 *   bun run scripts/banners.ts [--check]
 *
 * One registry row per banner: the directory that holds the README, the
 * title, the tagline, and a base hue. Everything in `<dir>/assets/banner.svg`
 * derives from that row. A hash of the title sets the phase, amplitude and
 * frequency of the flow curves, so each banner is distinct and the bytes are
 * the same on every run. The root row (`.`) is the hero: a larger title, no
 * wordmark, and a wider hue spread.
 *
 * `--check` writes nothing and exits 1 for each banner that is missing or out
 * of date, and for each `<dir>/README.md` that does not embed its banner as
 * `![<alt text>](assets/banner.svg)`.
 */
import * as Fs from 'node:fs';
import * as Path from 'node:path';

const ROOT = Path.resolve(import.meta.dirname, '..');

interface Banner {
  readonly dir: string;
  readonly title: string;
  readonly tagline: string;
  readonly hue: number;
}

const BANNERS: ReadonlyArray<Banner> = [
  { dir: '.', title: 'montflow', tagline: 'Skills, stores and CLIs for agentic development, checked by machines.', hue: 250 },
  { dir: 'apps/cli', title: 'cli', tagline: 'One command to set up, verify, and run every montflow domain.', hue: 210 },
  { dir: 'packages/mf-mode', title: 'mode', tagline: 'Run coding agents through playbooks, principles, and delegated roles.', hue: 280 },
  { dir: 'packages/mf-skills', title: 'skills', tagline: 'Install, verify, and sync the skills your agents load.', hue: 160 },
  { dir: 'packages/mf-prompts', title: 'prompts', tagline: 'Store prompt templates and run them on any model.', hue: 30 },
  { dir: 'packages/mf-profiles', title: 'profiles', tagline: 'Keep agent roles as versioned profiles.', hue: 330 },
  { dir: 'packages/mf-references', title: 'references', tagline: 'Pin third-party source code for your agents to read.', hue: 190 },
  { dir: 'packages/mf-traits', title: 'traits', tagline: 'Write down repository preferences agents can apply.', hue: 60 },
  { dir: 'packages/mf-principles', title: 'principles', tagline: 'The engineering principles agents read and cite.', hue: 0 },
  { dir: 'packages/mf-playbooks', title: 'playbooks', tagline: 'Step-by-step procedures agents follow for each kind of task.', hue: 120 },
  { dir: 'packages/mf-worktree', title: 'worktree', tagline: 'Hydrate new git worktrees with local config and setup.', hue: 95 },
  { dir: 'packages/mf-wiki', title: 'wiki', tagline: 'Check wiki pages for broken links and missing indexes.', hue: 300 },
];

const WIDTH = 1280;
const HEIGHT = 320;
const FONT = "ui-sans-serif, -apple-system, 'Segoe UI', Helvetica, Arial, sans-serif";

const fnv1a = (text: string): number => {
  let hash = 0x811c9dc5;
  for (const char of text) {
    hash ^= char.codePointAt(0) ?? 0;
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash;
};

/** mulberry32: a seeded generator, so the curves depend only on the title. */
const random = (seed: number) => {
  let state = seed;
  return (): number => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
};

const hex = (hue: number, saturation: number, lightness: number): string => {
  const s = saturation / 100;
  const l = lightness / 100;
  const a = s * Math.min(l, 1 - l);
  const channel = (n: number) => {
    const k = (n + hue / 30) % 12;
    const value = l - a * Math.max(-1, Math.min(k - 3, 9 - k, 1));
    return Math.round(value * 255)
      .toString(16)
      .padStart(2, '0');
  };
  return `#${channel(0)}${channel(8)}${channel(4)}`;
};

const round = (value: number): string => String(Math.round(value * 10) / 10);

const escapeXml = (text: string): string =>
  text
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&apos;');

/** A smooth path through the points: Catmull-Rom segments as cubic Béziers. */
const smoothPath = (points: ReadonlyArray<readonly [number, number]>): string => {
  const at = (index: number) => points[Math.max(0, Math.min(points.length - 1, index))] ?? [0, 0];
  const [x0, y0] = at(0);
  let path = `M${round(x0)} ${round(y0)}`;
  for (let i = 0; i < points.length - 1; i++) {
    const [ax, ay] = at(i - 1);
    const [bx, by] = at(i);
    const [cx, cy] = at(i + 1);
    const [dx, dy] = at(i + 2);
    path += `C${round(bx + (cx - ax) / 6)} ${round(by + (cy - ay) / 6)} ${round(cx - (dx - bx) / 6)} ${round(cy - (dy - by) / 6)} ${round(cx)} ${round(cy)}`;
  }
  return path;
};

const render = (banner: Banner): string => {
  const hero = banner.dir === '.';
  const next = random(fnv1a(banner.title));
  const lines = hero ? 9 : 7;
  const spread = hero ? 150 : 44;
  const frequency = 0.0042 + next() * 0.0036;
  const phase = next() * Math.PI * 2;
  const amplitude = 26 + next() * 26;
  const twist = 0.2 + next() * 0.5;
  const band = 36 + next() * 30;
  const pinchFrequency = 0.003 + next() * 0.003;
  const pinchPhase = next() * Math.PI * 2;
  const centerY = 150 + next() * 40;

  const curves = Array.from({ length: lines }, (_, i) => {
    const offset = i - (lines - 1) / 2;
    const points: Array<readonly [number, number]> = [];
    for (let x = -40; x <= WIDTH + 40; x += 40) {
      const y =
        centerY +
        (offset / ((lines - 1) / 2)) * band * (0.15 + 0.85 * Math.abs(Math.sin(x * pinchFrequency + pinchPhase))) +
        amplitude * Math.sin(x * frequency + phase + offset * twist * 0.5) +
        amplitude * 0.4 * Math.sin(x * frequency * 2.3 + phase * 1.7 - offset * twist * 0.3);
      points.push([x, y]);
    }
    const hue = (((banner.hue + (offset / ((lines - 1) / 2)) * (spread / 2)) % 360) + 360) % 360;
    const opacity = 0.35 + 0.55 * (1 - Math.abs(offset) / ((lines - 1) / 2));
    return `<path d="${smoothPath(points)}" stroke="${hex(hue, 85, 64)}" stroke-opacity="${round(opacity)}" stroke-width="${i % 3 === 0 ? 2.5 : 1.5}"/>`;
  });

  const title = escapeXml(banner.title);
  const tagline = escapeXml(banner.tagline);
  const wordmark = hero
    ? ''
    : `<text x="88" y="98" fill="${hex(banner.hue, 20, 66)}" font-size="26" font-weight="600" letter-spacing="1">montflow</text>`;
  const titleSize = hero ? 120 : 104;
  const titleY = hero ? 176 : 192;
  const taglineY = hero ? 236 : 246;

  return `<svg xmlns="http://www.w3.org/2000/svg" width="${WIDTH}" height="${HEIGHT}" viewBox="0 0 ${WIDTH} ${HEIGHT}" role="img" aria-labelledby="title desc">
<title id="title">montflow ${title}</title>
<desc id="desc">${tagline}</desc>
<defs>
<linearGradient id="bg" x1="0" y1="0" x2="1" y2="1">
<stop offset="0" stop-color="${hex(banner.hue, 32, 7)}"/>
<stop offset="1" stop-color="${hex(banner.hue + 15, 38, 13)}"/>
</linearGradient>
<radialGradient id="glow" cx="1040" cy="${round(centerY)}" r="520" gradientUnits="userSpaceOnUse">
<stop offset="0" stop-color="${hex(banner.hue, 65, 45)}" stop-opacity="0.24"/>
<stop offset="1" stop-color="${hex(banner.hue, 65, 45)}" stop-opacity="0"/>
</radialGradient>
<linearGradient id="fade" x1="0" y1="0" x2="${WIDTH}" y2="0" gradientUnits="userSpaceOnUse">
<stop offset="0.5" stop-color="#fff" stop-opacity="0"/>
<stop offset="0.72" stop-color="#fff" stop-opacity="0.5"/>
<stop offset="0.9" stop-color="#fff" stop-opacity="1"/>
</linearGradient>
<mask id="flow"><rect width="${WIDTH}" height="${HEIGHT}" fill="url(#fade)"/></mask>
<clipPath id="card"><rect width="${WIDTH}" height="${HEIGHT}" rx="24"/></clipPath>
</defs>
<g clip-path="url(#card)">
<rect width="${WIDTH}" height="${HEIGHT}" fill="url(#bg)"/>
<rect width="${WIDTH}" height="${HEIGHT}" fill="url(#glow)"/>
<g mask="url(#flow)" fill="none" stroke-linecap="round">
${curves.join('\n')}
</g>
</g>
<rect x="0.5" y="0.5" width="${WIDTH - 1}" height="${HEIGHT - 1}" rx="23.5" fill="none" stroke="${hex(banner.hue, 30, 30)}"/>
<g font-family="${FONT}">
${wordmark}
<text x="88" y="${titleY}" fill="#f5f7fa" font-size="${titleSize}" font-weight="700" letter-spacing="-2">${title}</text>
<text x="88" y="${taglineY}" fill="${hex(banner.hue, 25, 82)}" font-size="26">${tagline}</text>
</g>
</svg>
`;
};

const README_BANNER = /!\[[^\]\s][^\]]*\]\(assets\/banner\.svg\)/;
const check = process.argv.includes('--check');
const failures: Array<string> = [];

for (const banner of BANNERS) {
  const file = Path.join(ROOT, banner.dir, 'assets', 'banner.svg');
  const relative = Path.relative(ROOT, file);
  const expected = render(banner);
  if (check) {
    if (!Fs.existsSync(file)) failures.push(`missing ${relative}: run \`bun run mf-banners\``);
    else if (Fs.readFileSync(file, 'utf8') !== expected) failures.push(`drift ${relative}: run \`bun run mf-banners\``);
    const readme = Path.join(ROOT, banner.dir, 'README.md');
    if (Fs.existsSync(readme) && !README_BANNER.test(Fs.readFileSync(readme, 'utf8'))) {
      failures.push(`unlinked ${Path.relative(ROOT, readme)}: embed ![<alt text>](assets/banner.svg)`);
    }
  } else {
    Fs.mkdirSync(Path.dirname(file), { recursive: true });
    Fs.writeFileSync(file, expected);
  }
}

if (!check) console.log(`wrote ${BANNERS.length} banners`);
else if (failures.length > 0) {
  for (const failure of failures) console.log(failure);
  process.exitCode = 1;
} else console.log(`ok banners: ${BANNERS.length} banners current and embedded`);
