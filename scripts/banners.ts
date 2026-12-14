#!/usr/bin/env bun
/**
 * Write the README banners of every published montflow package.
 *
 *   bun run scripts/banners.ts [--check]
 *
 * One registry row per package: the directory that holds the README, the
 * title, the tagline, a base hue, and a stroke icon as SVG path data on a
 * 24x24 grid. Each row derives `<dir>/assets/banner.svg` (1280x320) and
 * `<dir>/assets/banner-sm.svg` (640x120). The root row (`.`) is the hero and
 * also derives `assets/harnesses.svg` (1280x96) from `HARNESSES`.
 *
 * GitHub serves SVG as an image, so no font loads: every glyph becomes a
 * `<path>` here, from the OFL fonts in the root `@fontsource/*` packages. A
 * hash of the title seeds the flow curves and the grain, so the bytes are the
 * same on every run.
 *
 * `--check` writes nothing and exits 1 for each asset that is missing or out
 * of date, for each `<dir>/README.md` that does not embed its banner with alt
 * text, and when the root README does not embed every tool's small banner and
 * the harness strip with alt text.
 */
import * as Fs from 'node:fs';
import * as Path from 'node:path';
import * as Opentype from 'opentype.js';

const ROOT = Path.resolve(import.meta.dirname, '..');

interface Banner {
  readonly dir: string;
  readonly title: string;
  readonly tagline: string;
  readonly hue: number;
  /** Stroke icon: SVG path data on a 24x24 grid. */
  readonly icon: string;
}

const BANNERS: ReadonlyArray<Banner> = [
  {
    dir: '.',
    title: 'montflow',
    tagline: 'Playbooks for coding agents, checked by machines.',
    hue: 250,
    icon: 'M3.5 19v-7a2.75 2.75 0 0 1 5.5 0v7M9 12a2.75 2.75 0 0 1 5.5 0v7V8a3.5 3.5 0 0 1 3.5-3.5h1.5M14.5 11.5h5',
  },
  {
    dir: 'apps/cli',
    title: 'cli',
    tagline: 'One command to set up, verify, and run every montflow tool.',
    hue: 210,
    icon: 'M6 4h12a3 3 0 0 1 3 3v10a3 3 0 0 1-3 3H6a3 3 0 0 1-3-3V7a3 3 0 0 1 3-3zM7 9.5l3 2.5-3 2.5M12.5 15H17',
  },
  {
    dir: 'packages/mf-mode',
    title: 'mode',
    tagline: 'Run coding agents through playbooks, principles, and delegated roles.',
    hue: 280,
    icon: 'M12 3a9 9 0 1 1 0 18 9 9 0 0 1 0-18zM15.5 8.5l-1.75 5.25-5.25 1.75 1.75-5.25zM12 3v1.5M12 19.5V21M3 12h1.5M19.5 12H21',
  },
  {
    dir: 'packages/mf-skills',
    title: 'skills',
    tagline: 'Install, verify, and sync the skills your agents load.',
    hue: 160,
    icon: 'M3 9.5h18v8.5a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2zM8.5 9.5V6.5a1.5 1.5 0 0 1 1.5-1.5h4a1.5 1.5 0 0 1 1.5 1.5v3M3 13.5h7M14 13.5h7M10 12.5h4v2.5h-4z',
  },
  {
    dir: 'packages/mf-prompts',
    title: 'prompts',
    tagline: 'Store prompt templates and run them on any model.',
    hue: 30,
    icon: 'M6 3.5h12a3 3 0 0 1 3 3v8a3 3 0 0 1-3 3h-6l-4.5 3.5v-3.5H6a3 3 0 0 1-3-3v-8a3 3 0 0 1 3-3zM10 7.5c-1 0-1.5.5-1.5 1.5v.75c0 .75-.5 1.25-1.25 1.25.75 0 1.25.5 1.25 1.25V13c0 1 .5 1.5 1.5 1.5M14 7.5c1 0 1.5.5 1.5 1.5v.75c0 .75.5 1.25 1.25 1.25-.75 0-1.25.5-1.25 1.25V13c0 1-.5 1.5-1.5 1.5',
  },
  {
    dir: 'packages/mf-profiles',
    title: 'profiles',
    tagline: 'Keep agent roles as versioned profiles.',
    hue: 330,
    icon: 'M7 4h10a3 3 0 0 1 3 3v11a3 3 0 0 1-3 3H7a3 3 0 0 1-3-3V7a3 3 0 0 1 3-3zM10 7h4M12 9.5a2.5 2.5 0 1 1 0 5 2.5 2.5 0 0 1 0-5zM7.75 18.5c.75-1.75 2.25-2.75 4.25-2.75s3.5 1 4.25 2.75',
  },
  {
    dir: 'packages/mf-references',
    title: 'references',
    tagline: 'Pin third-party source code for your agents to read.',
    hue: 190,
    icon: 'M5 18.5V5.5A2.5 2.5 0 0 1 7.5 3H19v13.5H7.5A2.5 2.5 0 0 0 5 19a2 2 0 0 0 2 2h12v-4.5M12 13.5s3.25-2.75 3.25-5.25a3.25 3.25 0 0 0-6.5 0c0 2.5 3.25 5.25 3.25 5.25zM12 7.5v1.5',
  },
  {
    dir: 'packages/mf-traits',
    title: 'traits',
    tagline: 'Write down repository preferences agents can apply.',
    hue: 60,
    icon: 'M4 6.5h8M17 6.5h3M14.5 4.5a2 2 0 1 1 0 4 2 2 0 0 1 0-4zM4 12h2.5M11.5 12H20M9 10a2 2 0 1 1 0 4 2 2 0 0 1 0-4zM4 17.5h10M19 17.5h1M16.5 15.5a2 2 0 1 1 0 4 2 2 0 0 1 0-4z',
  },
  {
    dir: 'packages/mf-principles',
    title: 'principles',
    tagline: 'The engineering principles agents read and cite.',
    hue: 0,
    icon: 'M12 2.5l1.9 7.6 7.6 1.9-7.6 1.9-1.9 7.6-1.9-7.6-7.6-1.9 7.6-1.9zM18.5 3.5v3M17 5h3M5.5 17.5v3M4 19h3',
  },
  {
    dir: 'packages/mf-playbooks',
    title: 'playbooks',
    tagline: 'Step-by-step procedures agents follow for each kind of task.',
    hue: 120,
    icon: 'M12 6.5C10.5 5 8 4.5 3 4.5v13c5 0 7.5.5 9 2 1.5-1.5 4-2 9-2v-13c-5 0-7.5.5-9 2zM12 6.5v13M5.5 9l1.25 1.25L9 8M5.5 13.5l1.25 1.25L9 12.5M14.5 9.5h4M14.5 13.5h4',
  },
  {
    dir: 'packages/mf-worktree',
    title: 'worktree',
    tagline: 'Hydrate new git worktrees with local config and setup.',
    hue: 95,
    icon: 'M12 21V7M12 17.5c0-3.5-7-2.5-7-6M12 13.5c0-3.5 7-2.5 7-5M12 3a2 2 0 1 1 0 4 2 2 0 0 1 0-4zM5 7.5a2 2 0 1 1 0 4 2 2 0 0 1 0-4zM19 4.5a2 2 0 1 1 0 4 2 2 0 0 1 0-4z',
  },
  {
    dir: 'packages/mf-wiki',
    title: 'wiki',
    tagline: 'Check wiki pages for broken links and missing indexes.',
    hue: 300,
    icon: 'M4.5 3h5a1.5 1.5 0 0 1 1.5 1.5v8a1.5 1.5 0 0 1-1.5 1.5h-5A1.5 1.5 0 0 1 3 12.5v-8A1.5 1.5 0 0 1 4.5 3zM14.5 10h5a1.5 1.5 0 0 1 1.5 1.5v8a1.5 1.5 0 0 1-1.5 1.5h-5a1.5 1.5 0 0 1-1.5-1.5v-8a1.5 1.5 0 0 1 1.5-1.5zM5.5 6.5h3M5.5 9.5h3M15.5 13.5h3M15.5 16.5h3M11 7h3.5a2.5 2.5 0 0 1 2.5 2.5v.5',
  },
];

const HARNESSES: ReadonlyArray<string> = ['Claude Code', 'Codex', 'Antigravity', 'OpenCode'];

const font = (file: string) => {
  const bytes = Fs.readFileSync(Path.join(ROOT, 'node_modules', '@fontsource', file));
  return Opentype.parse(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength));
};

const FONTS = {
  title: font('space-grotesk/files/space-grotesk-latin-700-normal.woff'),
  mono: font('jetbrains-mono/files/jetbrains-mono-latin-500-normal.woff'),
  body: font('inter/files/inter-latin-500-normal.woff'),
};

type Font = (typeof FONTS)[keyof typeof FONTS];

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
  const h = ((hue % 360) + 360) % 360;
  const s = saturation / 100;
  const l = lightness / 100;
  const a = s * Math.min(l, 1 - l);
  const channel = (n: number) => {
    const k = (n + h / 30) % 12;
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

interface Glyph {
  readonly char: string;
  readonly d: string;
}

/** Lay out one line glyph by glyph (kerning, no ligatures), so each glyph maps to one char. */
const shape = (font: Font, text: string, x: number, y: number, size: number, tracking = 0) => {
  const scale = size / font.unitsPerEm;
  const chars = Array.from(text);
  const glyphs: Array<Glyph> = [];
  let cursor = x;
  chars.forEach((char, index) => {
    const glyph = font.charToGlyph(char);
    const d = glyph
      .getPath(cursor, y, size)
      .commands.map((command) => {
        switch (command.type) {
          case 'M':
          case 'L':
            return `${command.type}${round(command.x)} ${round(command.y)}`;
          case 'Q':
            return `Q${round(command.x1)} ${round(command.y1)} ${round(command.x)} ${round(command.y)}`;
          case 'C':
            return `C${round(command.x1)} ${round(command.y1)} ${round(command.x2)} ${round(command.y2)} ${round(command.x)} ${round(command.y)}`;
          default:
            return 'Z';
        }
      })
      .join('');
    if (d !== '') glyphs.push({ char, d });
    const next = chars[index + 1];
    const kerning = next === undefined ? 0 : font.getKerningValue(glyph, font.charToGlyph(next));
    cursor += ((glyph.advanceWidth ?? 0) + kerning) * scale + (next === undefined ? 0 : tracking);
  });
  return { glyphs, width: cursor - x };
};

const measure = (font: Font, text: string, size: number, tracking = 0): number => shape(font, text, 0, 0, size, tracking).width;

const paths = (glyphs: ReadonlyArray<Glyph>, fill: string): string =>
  glyphs.length === 0 ? '' : `<path fill="${fill}" d="${glyphs.map((glyph) => glyph.d).join('')}"/>`;

/** Neutral glyphs in one fill, the "m" and the "f" of montflow in the accent gradient. */
const accented = (glyphs: ReadonlyArray<Glyph>, neutral: string): string =>
  [
    paths(
      glyphs.filter((glyph) => glyph.char !== 'm' && glyph.char !== 'f'),
      neutral,
    ),
    ...glyphs.filter((glyph) => glyph.char === 'm' || glyph.char === 'f').map((glyph) => paths([glyph], 'url(#accent)')),
  ].join('');

/** One line when it fits, else the two-line split with the shortest longer line. */
const wrap = (font: Font, text: string, size: number, width: number): ReadonlyArray<string> => {
  const words = text.split(' ');
  if (words.length < 2 || measure(font, text, size) <= width) return [text];
  const splits = words.slice(1).map((_, index) => [words.slice(0, index + 1).join(' '), words.slice(index + 1).join(' ')] as const);
  const longest = ([first, second]: readonly [string, string]) => Math.max(measure(font, first, size), measure(font, second, size));
  return splits.reduce((best, split) => (longest(split) < longest(best) ? split : best));
};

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

/** Flow curves through `(cx, cy)`, seeded by the title. */
const flows = (seed: string, hue: number, width: number, cy: number, lines: number, spread: number): string => {
  const next = random(fnv1a(seed));
  const frequency = 0.0042 + next() * 0.0036;
  const phase = next() * Math.PI * 2;
  const amplitude = 18 + next() * 20;
  const twist = 0.2 + next() * 0.5;
  const band = 34 + next() * 26;
  const pinchFrequency = 0.003 + next() * 0.003;
  const pinchPhase = next() * Math.PI * 2;
  const half = (lines - 1) / 2;
  return Array.from({ length: lines }, (_, i) => {
    const offset = (i - half) / half;
    const points: Array<readonly [number, number]> = [];
    for (let x = -40; x <= width + 40; x += 40) {
      const y =
        cy +
        offset * band * (0.15 + 0.85 * Math.abs(Math.sin(x * pinchFrequency + pinchPhase))) +
        amplitude * Math.sin(x * frequency + phase + offset * half * twist * 0.5) +
        amplitude * 0.4 * Math.sin(x * frequency * 2.3 + phase * 1.7 - offset * half * twist * 0.3);
      points.push([x, y]);
    }
    const opacity = 0.3 + 0.5 * (1 - Math.abs(offset));
    return `<path d="${smoothPath(points)}" stroke="${hex(hue + offset * (spread / 2), 85, 64)}" stroke-opacity="${round(opacity)}" stroke-width="${i % 3 === 0 ? 2 : 1.25}"/>`;
  }).join('\n');
};

interface Card {
  readonly width: number;
  readonly height: number;
  readonly radius: number;
  readonly hue: number;
  readonly seed: string;
  readonly label: string;
  readonly description: string;
  /** Glow centre, in card units. */
  readonly glow: readonly [number, number, number];
  readonly body: string;
}

/** The shared card: background, glow, dot grid, grain, border, and the accent gradient. */
const card = ({ width, height, radius, hue, seed, label, description, glow, body }: Card): string => `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" role="img" aria-labelledby="title desc">
<title id="title">${escapeXml(label)}</title>
<desc id="desc">${escapeXml(description)}</desc>
<defs>
<linearGradient id="bg" x1="0" y1="0" x2="1" y2="1">
<stop offset="0" stop-color="${hex(hue, 34, 7)}"/>
<stop offset="1" stop-color="${hex(hue + 16, 40, 12)}"/>
</linearGradient>
<radialGradient id="glow" cx="${glow[0]}" cy="${glow[1]}" r="${glow[2]}" gradientUnits="userSpaceOnUse">
<stop offset="0" stop-color="${hex(hue, 70, 48)}" stop-opacity="0.3"/>
<stop offset="1" stop-color="${hex(hue, 70, 48)}" stop-opacity="0"/>
</radialGradient>
<linearGradient id="accent" x1="0" y1="0" x2="1" y2="1">
<stop offset="0" stop-color="${hex(hue - 12, 95, 72)}"/>
<stop offset="1" stop-color="${hex(hue + 28, 95, 64)}"/>
</linearGradient>
<pattern id="dots" width="20" height="20" patternUnits="userSpaceOnUse">
<circle cx="10" cy="10" r="1" fill="#fff"/>
</pattern>
<radialGradient id="dotfade" cx="${glow[0]}" cy="${glow[1]}" r="${glow[2] * 1.6}" gradientUnits="userSpaceOnUse">
<stop offset="0" stop-color="#fff" stop-opacity="0.09"/>
<stop offset="1" stop-color="#fff" stop-opacity="0.025"/>
</radialGradient>
<mask id="dotmask"><rect width="${width}" height="${height}" fill="url(#dotfade)"/></mask>
<filter id="grain" x="0" y="0" width="100%" height="100%">
<feTurbulence type="fractalNoise" baseFrequency="0.8" numOctaves="3" seed="${fnv1a(seed) % 997}" stitchTiles="stitch"/>
<feColorMatrix values="0 0 0 0 1 0 0 0 0 1 0 0 0 0 1 0 0 0 1.8 -0.75"/>
</filter>
<clipPath id="card"><rect width="${width}" height="${height}" rx="${radius}"/></clipPath>
</defs>
<g clip-path="url(#card)">
<rect width="${width}" height="${height}" fill="url(#bg)"/>
<rect width="${width}" height="${height}" fill="url(#glow)"/>
<rect width="${width}" height="${height}" fill="url(#dots)" mask="url(#dotmask)"/>
<rect width="${width}" height="${height}" filter="url(#grain)" opacity="0.09"/>
${body}
</g>
<rect x="0.5" y="0.5" width="${width - 1}" height="${height - 1}" rx="${radius - 0.5}" fill="none" stroke="${hex(hue, 35, 30)}" stroke-opacity="0.9"/>
</svg>
`;

/** The icon tile: glow, glass tile, and the stroke icon in the row's hue. */
const tile = (banner: Banner, cx: number, cy: number, size: number): string => {
  const scale = (size * 0.62) / 24;
  const radius = size * 0.24;
  const x = cx - size / 2;
  const y = cy - size / 2;
  const icon = `transform="translate(${round(cx - 12 * scale)} ${round(cy - 12 * scale)}) scale(${Math.round(scale * 100) / 100})"`;
  return `<defs>
<radialGradient id="halo" cx="${cx}" cy="${cy}" r="${size * 1.1}" gradientUnits="userSpaceOnUse">
<stop offset="0" stop-color="${hex(banner.hue, 90, 58)}" stop-opacity="0.42"/>
<stop offset="0.45" stop-color="${hex(banner.hue, 90, 58)}" stop-opacity="0.12"/>
<stop offset="1" stop-color="${hex(banner.hue, 90, 58)}" stop-opacity="0"/>
</radialGradient>
<linearGradient id="tile" x1="0" y1="0" x2="0" y2="1">
<stop offset="0" stop-color="${hex(banner.hue, 45, 22)}"/>
<stop offset="1" stop-color="${hex(banner.hue, 45, 11)}"/>
</linearGradient>
<linearGradient id="rim" x1="0" y1="0" x2="0" y2="1">
<stop offset="0" stop-color="${hex(banner.hue, 90, 75)}" stop-opacity="0.85"/>
<stop offset="1" stop-color="${hex(banner.hue, 80, 50)}" stop-opacity="0.25"/>
</linearGradient>
<linearGradient id="stroke" x1="3" y1="3" x2="21" y2="21" gradientUnits="userSpaceOnUse">
<stop offset="0" stop-color="${hex(banner.hue - 10, 100, 82)}"/>
<stop offset="1" stop-color="${hex(banner.hue + 25, 95, 64)}"/>
</linearGradient>
<filter id="blur" x="-50%" y="-50%" width="200%" height="200%"><feGaussianBlur stdDeviation="1.1"/></filter>
</defs>
<circle cx="${cx}" cy="${cy}" r="${size * 1.1}" fill="url(#halo)"/>
<rect x="${round(x)}" y="${round(y)}" width="${size}" height="${size}" rx="${round(radius)}" fill="url(#tile)"/>
<rect x="${round(x + 0.75)}" y="${round(y + 0.75)}" width="${size - 1.5}" height="${size - 1.5}" rx="${round(radius - 0.75)}" fill="none" stroke="url(#rim)" stroke-width="1.5"/>
<g ${icon} fill="none" stroke-linecap="round" stroke-linejoin="round">
<path d="${banner.icon}" stroke="${hex(banner.hue, 100, 60)}" stroke-width="2.4" opacity="0.7" filter="url(#blur)"/>
<path d="${banner.icon}" stroke="url(#stroke)" stroke-width="1.75"/>
</g>`;
};

/** `@montflow/` in mono with an accented "m" and "f", then the bold name, on one baseline. */
const packageTitle = (banner: Banner, x: number, y: number, size: number, maxWidth: number, prefixRatio: number): string => {
  const prefixSize = size * prefixRatio;
  const gap = size * 0.06;
  const natural = measure(FONTS.mono, '@montflow/', prefixSize) + gap + measure(FONTS.title, banner.title, size, -size * 0.02);
  const fit = Math.min(1, maxWidth / natural);
  const prefix = shape(FONTS.mono, '@montflow/', x, y, prefixSize * fit);
  const name = shape(FONTS.title, banner.title, x + prefix.width + gap * fit, y, size * fit, -size * 0.02 * fit);
  return accented(prefix.glyphs, hex(banner.hue, 18, 66)) + paths(name.glyphs, '#f5f7fa');
};

const banner = (row: Banner): string => {
  const hero = row.dir === '.';
  const tileX = 1088;
  const tileY = 160;
  const textX = 80;
  const maxWidth = tileX - 110 - textX - 40;
  const taglineWidth = tileX - 84 - textX - 24;
  const title = hero
    ? accented(shape(FONTS.title, row.title, textX - 4, 182, 136, -3).glyphs, '#f5f7fa')
    : packageTitle(row, textX, 172, 100, maxWidth, 0.46);
  const taglineBase = hero ? 30 : 27;
  const taglineSize = Math.max(23, Math.min(taglineBase, (taglineBase * (taglineWidth - 2)) / measure(FONTS.body, row.tagline, taglineBase)));
  const tagline = wrap(FONTS.body, row.tagline, taglineSize, taglineWidth)
    .map((line, index) => paths(shape(FONTS.body, line, textX, (hero ? 240 : 230) + index * taglineSize * 1.35, taglineSize).glyphs, hex(row.hue, 28, 84)))
    .join('');
  const fadeStart = hero ? 0.5 : 0.6;
  const body = `<defs>
<linearGradient id="fade" x1="0" y1="0" x2="1280" y2="0" gradientUnits="userSpaceOnUse">
<stop offset="${fadeStart}" stop-color="#fff" stop-opacity="0"/>
<stop offset="${round(fadeStart + 0.2)}" stop-color="#fff" stop-opacity="0.75"/>
<stop offset="1" stop-color="#fff" stop-opacity="1"/>
</linearGradient>
<mask id="flow"><rect width="1280" height="320" fill="url(#fade)"/></mask>
</defs>
<g mask="url(#flow)" fill="none" stroke-linecap="round">
${flows(row.title, row.hue, 1280, tileY, hero ? 11 : 7, hero ? 150 : 44)}
</g>
${tile(row, tileX, tileY, hero ? 168 : 152)}
${title}
${tagline}`;
  return card({
    width: 1280,
    height: 320,
    radius: 24,
    hue: row.hue,
    seed: row.title,
    label: hero ? 'montflow' : `@montflow/${row.title}`,
    description: row.tagline,
    glow: [tileX, tileY, 560],
    body,
  });
};

const bannerSmall = (row: Banner): string => {
  const hero = row.dir === '.';
  const tileSize = 80;
  const textX = 20 + tileSize + 22;
  const maxWidth = 640 - textX - 24;
  const title = hero
    ? accented(shape(FONTS.title, row.title, textX - 1, 50, 40, -0.8).glyphs, '#f5f7fa')
    : packageTitle(row, textX, 50, 38, maxWidth, 0.52);
  const taglineSize = 19;
  const lines = wrap(FONTS.body, row.tagline, taglineSize, maxWidth);
  const top = lines.length === 1 ? 86 : 79;
  const tagline = lines
    .map((line, index) => paths(shape(FONTS.body, line, textX, top + index * 24, taglineSize).glyphs, hex(row.hue, 28, 84)))
    .join('');
  return card({
    width: 640,
    height: 120,
    radius: 16,
    hue: row.hue,
    seed: row.title,
    label: hero ? 'montflow' : `@montflow/${row.title}`,
    description: row.tagline,
    glow: [60, 60, 320],
    body: `${tile(row, 20 + tileSize / 2, 60, tileSize)}\n${title}\n${tagline}`,
  });
};

const harnesses = (row: Banner): string => {
  const label = 'WORKS WITH';
  const labelSize = 17;
  const labelTracking = 2.5;
  const pillSize = 24;
  const pillPad = 26;
  const dot = 10;
  const gap = 14;
  const pillWidths = HARNESSES.map((name) => pillPad + dot + 12 + measure(FONTS.title, name, pillSize) + pillPad);
  const labelWidth = measure(FONTS.mono, label, labelSize, labelTracking);
  const total = labelWidth + 32 + pillWidths.reduce((sum, width) => sum + width, 0) + gap * (HARNESSES.length - 1);
  let x = (1280 - total) / 2;
  const parts = [paths(shape(FONTS.mono, label, x, 54, labelSize, labelTracking).glyphs, hex(row.hue, 22, 66))];
  x += labelWidth + 32;
  HARNESSES.forEach((name, index) => {
    const width = pillWidths[index] ?? 0;
    parts.push(
      `<rect x="${round(x)}" y="22" width="${round(width)}" height="52" rx="26" fill="${hex(row.hue, 40, 16)}" fill-opacity="0.85" stroke="${hex(row.hue, 55, 42)}" stroke-opacity="0.8"/>`,
      `<circle cx="${round(x + pillPad + dot / 2)}" cy="48" r="${dot / 2}" fill="url(#accent)"/>`,
      paths(shape(FONTS.title, name, x + pillPad + dot + 12, 56.5, pillSize).glyphs, '#f5f7fa'),
    );
    x += width + gap;
  });
  return card({
    width: 1280,
    height: 96,
    radius: 20,
    hue: row.hue,
    seed: 'harnesses',
    label: 'Works with',
    description: `Works with ${HARNESSES.join(', ')}.`,
    glow: [640, 48, 520],
    body: parts.join('\n'),
  });
};

const assets = (row: Banner): ReadonlyArray<readonly [string, string]> => [
  [Path.join(row.dir, 'assets', 'banner.svg'), banner(row)],
  [Path.join(row.dir, 'assets', 'banner-sm.svg'), bannerSmall(row)],
  ...(row.dir === '.' ? [[Path.join('assets', 'harnesses.svg'), harnesses(row)] as const] : []),
];

const escapeRegExp = (text: string): string => text.replaceAll(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** `![alt](src)` or `<img ... src="src" ... alt="alt">`, with non-empty alt text. */
const embeds = (readme: string, src: string): boolean => {
  const path = escapeRegExp(src);
  const markdown = new RegExp(`!\\[[^\\]\\s][^\\]]*\\]\\(${path}\\)`);
  const html = [...readme.matchAll(/<img\b[^>]*>/g)].some(
    ([tag]) => new RegExp(`\\ssrc="${path}"`).test(tag) && /\salt="[^"\s][^"]*"/.test(tag),
  );
  return markdown.test(readme) || html;
};

const readmeFailures = (): ReadonlyArray<string> => {
  const failures: Array<string> = [];
  for (const row of BANNERS) {
    const readme = Path.join(ROOT, row.dir, 'README.md');
    if (Fs.existsSync(readme) && !embeds(Fs.readFileSync(readme, 'utf8'), 'assets/banner.svg')) {
      failures.push(`unlinked ${Path.relative(ROOT, readme)}: embed ![<alt text>](assets/banner.svg)`);
    }
  }
  const root = Fs.readFileSync(Path.join(ROOT, 'README.md'), 'utf8');
  const tools = BANNERS.filter((row) => row.dir.startsWith('packages/'));
  for (const src of [...tools.map((row) => `${row.dir}/assets/banner-sm.svg`), 'assets/harnesses.svg']) {
    if (!embeds(root, src)) failures.push(`unlinked README.md: embed ${src} with alt text`);
  }
  return failures;
};

const check = process.argv.includes('--check');
const files = BANNERS.flatMap(assets);
const failures: Array<string> = [];

for (const [relative, expected] of files) {
  const file = Path.join(ROOT, relative);
  if (check) {
    if (!Fs.existsSync(file)) failures.push(`missing ${relative}: run \`bun run mf-banners\``);
    else if (Fs.readFileSync(file, 'utf8') !== expected) failures.push(`drift ${relative}: run \`bun run mf-banners\``);
  } else {
    Fs.mkdirSync(Path.dirname(file), { recursive: true });
    Fs.writeFileSync(file, expected);
  }
}

if (!check) console.log(`wrote ${files.length} banner assets`);
else {
  failures.push(...readmeFailures());
  if (failures.length > 0) {
    for (const failure of failures) console.log(failure);
    process.exitCode = 1;
  } else console.log(`ok banners: ${files.length} assets current and embedded`);
}
