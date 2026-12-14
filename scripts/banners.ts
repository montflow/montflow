#!/usr/bin/env bun
/**
 * Write the README banners of every published montflow package.
 *
 *   bun run scripts/banners.ts [--check]
 *
 * One registry row per package: a key, the directory that holds its README, a
 * tagline, a base hue, and a stroke icon as SVG path data on a 24x24 grid (the
 * root row has none). Each row derives `assets/banners/<key>.svg` (1280x320)
 * and `assets/banners/<key>-sm.svg` (640x120).
 *
 * GitHub serves SVG as an image, so no font loads: every glyph becomes a
 * `<path>` here, from the OFL fonts in the root `@fontsource/*` packages. A
 * hash of the key seeds the flow curves and the grain, so the bytes are the
 * same on every run. Text never wraps or shrinks: a line that does not fit
 * fails the run.
 *
 * `--check` writes nothing and exits 1 for each banner that is missing or out
 * of date, for each file in `assets/banners/` the registry does not write, for
 * each `<dir>/README.md` that does not embed its banner with alt text, and when
 * the root README does not embed every tool's small banner with alt text.
 */
import * as Fs from 'node:fs';
import * as Path from 'node:path';
import * as Opentype from 'opentype.js';

const ROOT = Path.resolve(import.meta.dirname, '..');
const OUT = 'assets/banners';

interface Banner {
  readonly key: string;
  /** Holds the README that embeds the banner. */
  readonly dir: string;
  readonly tagline: string;
  readonly hue: number;
  /** Stroke icon: SVG path data on a 24x24 grid. */
  readonly icon?: string;
}

const BANNERS: ReadonlyArray<Banner> = [
  {
    key: 'montflow',
    dir: '.',
    tagline: 'Playbooks for coding agents, checked by machines.',
    hue: 250,
  },
  {
    key: 'cli',
    dir: 'apps/cli',
    tagline: 'One command for every tool.',
    hue: 210,
    icon: 'M6 4h12a3 3 0 0 1 3 3v10a3 3 0 0 1-3 3H6a3 3 0 0 1-3-3V7a3 3 0 0 1 3-3zM7 9.5l3 2.5-3 2.5M12.5 15H17',
  },
  {
    key: 'mode',
    dir: 'packages/mf-mode',
    tagline: 'Agents that follow playbooks.',
    hue: 280,
    icon: 'M12 3a9 9 0 1 1 0 18 9 9 0 0 1 0-18zM15.5 8.5l-1.75 5.25-5.25 1.75 1.75-5.25zM12 3v1.5M12 19.5V21M3 12h1.5M19.5 12H21',
  },
  {
    key: 'skills',
    dir: 'packages/mf-skills',
    tagline: 'Skills your agents load.',
    hue: 160,
    icon: 'M3 9.5h18v8.5a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2zM8.5 9.5V6.5a1.5 1.5 0 0 1 1.5-1.5h4a1.5 1.5 0 0 1 1.5 1.5v3M3 13.5h7M14 13.5h7M10 12.5h4v2.5h-4z',
  },
  {
    key: 'prompts',
    dir: 'packages/mf-prompts',
    tagline: 'Reusable prompts for any model.',
    hue: 30,
    icon: 'M6 3.5h12a3 3 0 0 1 3 3v8a3 3 0 0 1-3 3h-6l-4.5 3.5v-3.5H6a3 3 0 0 1-3-3v-8a3 3 0 0 1 3-3zM10 7.5c-1 0-1.5.5-1.5 1.5v.75c0 .75-.5 1.25-1.25 1.25.75 0 1.25.5 1.25 1.25V13c0 1 .5 1.5 1.5 1.5M14 7.5c1 0 1.5.5 1.5 1.5v.75c0 .75.5 1.25 1.25 1.25-.75 0-1.25.5-1.25 1.25V13c0 1-.5 1.5-1.5 1.5',
  },
  {
    key: 'profiles',
    dir: 'packages/mf-profiles',
    tagline: 'Agent roles, versioned.',
    hue: 330,
    icon: 'M7 4h10a3 3 0 0 1 3 3v11a3 3 0 0 1-3 3H7a3 3 0 0 1-3-3V7a3 3 0 0 1 3-3zM10 7h4M12 9.5a2.5 2.5 0 1 1 0 5 2.5 2.5 0 0 1 0-5zM7.75 18.5c.75-1.75 2.25-2.75 4.25-2.75s3.5 1 4.25 2.75',
  },
  {
    key: 'references',
    dir: 'packages/mf-references',
    tagline: 'Source code your agents can read.',
    hue: 190,
    icon: 'M5 18.5V5.5A2.5 2.5 0 0 1 7.5 3H19v13.5H7.5A2.5 2.5 0 0 0 5 19a2 2 0 0 0 2 2h12v-4.5M12 13.5s3.25-2.75 3.25-5.25a3.25 3.25 0 0 0-6.5 0c0 2.5 3.25 5.25 3.25 5.25zM12 7.5v1.5',
  },
  {
    key: 'traits',
    dir: 'packages/mf-traits',
    tagline: "Your repo's preferences, written down.",
    hue: 60,
    icon: 'M4 6.5h8M17 6.5h3M14.5 4.5a2 2 0 1 1 0 4 2 2 0 0 1 0-4zM4 12h2.5M11.5 12H20M9 10a2 2 0 1 1 0 4 2 2 0 0 1 0-4zM4 17.5h10M19 17.5h1M16.5 15.5a2 2 0 1 1 0 4 2 2 0 0 1 0-4z',
  },
  {
    key: 'principles',
    dir: 'packages/mf-principles',
    tagline: 'Rules your agents reason by.',
    hue: 0,
    icon: 'M12 2.5l1.9 7.6 7.6 1.9-7.6 1.9-1.9 7.6-1.9-7.6-7.6-1.9 7.6-1.9zM18.5 3.5v3M17 5h3M5.5 17.5v3M4 19h3',
  },
  {
    key: 'playbooks',
    dir: 'packages/mf-playbooks',
    tagline: 'Step-by-step procedures for agents.',
    hue: 120,
    icon: 'M12 6.5C10.5 5 8 4.5 3 4.5v13c5 0 7.5.5 9 2 1.5-1.5 4-2 9-2v-13c-5 0-7.5.5-9 2zM12 6.5v13M5.5 9l1.25 1.25L9 8M5.5 13.5l1.25 1.25L9 12.5M14.5 9.5h4M14.5 13.5h4',
  },
  {
    key: 'worktree',
    dir: 'packages/mf-worktree',
    tagline: 'New worktrees, ready to work.',
    hue: 95,
    icon: 'M12 21V7M12 17.5c0-3.5-7-2.5-7-6M12 13.5c0-3.5 7-2.5 7-5M12 3a2 2 0 1 1 0 4 2 2 0 0 1 0-4zM5 7.5a2 2 0 1 1 0 4 2 2 0 0 1 0-4zM19 4.5a2 2 0 1 1 0 4 2 2 0 0 1 0-4z',
  },
  {
    key: 'wiki',
    dir: 'packages/mf-wiki',
    tagline: 'Context for humans.',
    hue: 300,
    icon: 'M4.5 3h5a1.5 1.5 0 0 1 1.5 1.5v8a1.5 1.5 0 0 1-1.5 1.5h-5A1.5 1.5 0 0 1 3 12.5v-8A1.5 1.5 0 0 1 4.5 3zM14.5 10h5a1.5 1.5 0 0 1 1.5 1.5v8a1.5 1.5 0 0 1-1.5 1.5h-5a1.5 1.5 0 0 1-1.5-1.5v-8a1.5 1.5 0 0 1 1.5-1.5zM5.5 6.5h3M5.5 9.5h3M15.5 13.5h3M15.5 16.5h3M11 7h3.5a2.5 2.5 0 0 1 2.5 2.5v.5',
  },
];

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

/** mulberry32: a seeded generator, so the curves depend only on the key. */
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

/** Lay out one line as path data, glyph by glyph (kerning, no ligatures). */
const shape = (font: Font, text: string, x: number, y: number, size: number, tracking: number) => {
  const scale = size / font.unitsPerEm;
  const chars = Array.from(text);
  let d = '';
  let cursor = x;
  chars.forEach((char, index) => {
    const glyph = font.charToGlyph(char);
    d += glyph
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
    const next = chars[index + 1];
    const kerning = next === undefined ? 0 : font.getKerningValue(glyph, font.charToGlyph(next));
    cursor += ((glyph.advanceWidth ?? 0) + kerning) * scale + (next === undefined ? 0 : tracking);
  });
  return { d, width: cursor - x };
};

/** Font size and baseline of one text line. */
type Slot = readonly [size: number, baseline: number];

interface Lockup {
  /** The `@montflow` line; the root banner has none. */
  readonly scope?: Slot;
  readonly name: Slot;
  readonly tagline: Slot;
}

/** One line of text as a `<path>`. Throws when it is wider than `maxWidth`, so text never wraps or shrinks. */
const line = (font: Font, text: string, x: number, [size, baseline]: Slot, maxWidth: number, fill: string, tracking = 0): string => {
  const { d, width } = shape(font, text, x, baseline, size, tracking);
  if (width > maxWidth) throw new Error(`"${text}" is ${Math.ceil(width)}px wide at ${size}px and has ${Math.floor(maxWidth)}px`);
  return `<path fill="${fill}" d="${d}"/>`;
};

/** The stacked text, left-aligned at `x`: small `@montflow`, the big name, then the tagline. */
const lockup = (row: Banner, x: number, maxWidth: number, { scope, name, tagline }: Lockup): string =>
  [
    scope === undefined ? '' : line(FONTS.mono, '@montflow', x, scope, maxWidth, hex(row.hue, 18, 66)),
    line(FONTS.title, row.key, x - name[0] * 0.03, name, maxWidth, '#f5f7fa', -name[0] * 0.02),
    line(FONTS.body, row.tagline, x, tagline, maxWidth, hex(row.hue, 28, 84)),
  ].join('');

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

/** Flow curves through `(cx, cy)`, seeded by the key. */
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

/** The shared card: background, glow, dot grid, grain, and border. */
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
const tile = (icon: string, hue: number, cx: number, cy: number, size: number): string => {
  const scale = (size * 0.62) / 24;
  const radius = size * 0.24;
  const x = cx - size / 2;
  const y = cy - size / 2;
  const transform = `transform="translate(${round(cx - 12 * scale)} ${round(cy - 12 * scale)}) scale(${Math.round(scale * 100) / 100})"`;
  return `<defs>
<radialGradient id="halo" cx="${cx}" cy="${cy}" r="${size * 1.1}" gradientUnits="userSpaceOnUse">
<stop offset="0" stop-color="${hex(hue, 90, 58)}" stop-opacity="0.42"/>
<stop offset="0.45" stop-color="${hex(hue, 90, 58)}" stop-opacity="0.12"/>
<stop offset="1" stop-color="${hex(hue, 90, 58)}" stop-opacity="0"/>
</radialGradient>
<linearGradient id="tile" x1="0" y1="0" x2="0" y2="1">
<stop offset="0" stop-color="${hex(hue, 45, 22)}"/>
<stop offset="1" stop-color="${hex(hue, 45, 11)}"/>
</linearGradient>
<linearGradient id="rim" x1="0" y1="0" x2="0" y2="1">
<stop offset="0" stop-color="${hex(hue, 90, 75)}" stop-opacity="0.85"/>
<stop offset="1" stop-color="${hex(hue, 80, 50)}" stop-opacity="0.25"/>
</linearGradient>
<linearGradient id="stroke" x1="3" y1="3" x2="21" y2="21" gradientUnits="userSpaceOnUse">
<stop offset="0" stop-color="${hex(hue - 10, 100, 82)}"/>
<stop offset="1" stop-color="${hex(hue + 25, 95, 64)}"/>
</linearGradient>
<filter id="blur" x="-50%" y="-50%" width="200%" height="200%"><feGaussianBlur stdDeviation="1.1"/></filter>
</defs>
<circle cx="${cx}" cy="${cy}" r="${size * 1.1}" fill="url(#halo)"/>
<rect x="${round(x)}" y="${round(y)}" width="${size}" height="${size}" rx="${round(radius)}" fill="url(#tile)"/>
<rect x="${round(x + 0.75)}" y="${round(y + 0.75)}" width="${size - 1.5}" height="${size - 1.5}" rx="${round(radius - 0.75)}" fill="none" stroke="url(#rim)" stroke-width="1.5"/>
<g ${transform} fill="none" stroke-linecap="round" stroke-linejoin="round">
<path d="${icon}" stroke="${hex(hue, 100, 60)}" stroke-width="2.4" opacity="0.7" filter="url(#blur)"/>
<path d="${icon}" stroke="url(#stroke)" stroke-width="1.75"/>
</g>`;
};

const banner = (row: Banner): string => {
  const hero = row.dir === '.';
  const tileX = 1088;
  const tileY = 160;
  const textX = 80;
  const maxWidth = (row.icon === undefined ? 1280 : tileX - 76) - 40 - textX;
  const text = lockup(row, textX, maxWidth, hero ? { name: [150, 186], tagline: [34, 248] } : { scope: [30, 92], name: [112, 196], tagline: [32, 256] });
  const body = `<defs>
<linearGradient id="fade" x1="0" y1="0" x2="1280" y2="0" gradientUnits="userSpaceOnUse">
<stop offset="0.6" stop-color="#fff" stop-opacity="0"/>
<stop offset="0.8" stop-color="#fff" stop-opacity="0.75"/>
<stop offset="1" stop-color="#fff" stop-opacity="1"/>
</linearGradient>
<mask id="flow"><rect width="1280" height="320" fill="url(#fade)"/></mask>
</defs>
<g mask="url(#flow)" fill="none" stroke-linecap="round">
${flows(row.key, row.hue, 1280, tileY, hero ? 11 : 7, hero ? 150 : 44)}
</g>
${row.icon === undefined ? '' : tile(row.icon, row.hue, tileX, tileY, 152)}
${text}`;
  return card({
    width: 1280,
    height: 320,
    radius: 24,
    hue: row.hue,
    seed: row.key,
    label: hero ? 'montflow' : `@montflow/${row.key}`,
    description: row.tagline,
    glow: [tileX, tileY, 560],
    body,
  });
};

const bannerSmall = (row: Banner): string => {
  const hero = row.dir === '.';
  const tileSize = 80;
  const textX = row.icon === undefined ? 28 : 20 + tileSize + 22;
  const text = lockup(row, textX, 640 - textX - 24, hero ? { name: [48, 64], tagline: [19, 96] } : { scope: [16, 34], name: [40, 72], tagline: [18, 99] });
  return card({
    width: 640,
    height: 120,
    radius: 16,
    hue: row.hue,
    seed: row.key,
    label: hero ? 'montflow' : `@montflow/${row.key}`,
    description: row.tagline,
    glow: [60, 60, 320],
    body: `${row.icon === undefined ? '' : tile(row.icon, row.hue, 20 + tileSize / 2, 60, tileSize)}\n${text}`,
  });
};

const assets = (row: Banner): ReadonlyArray<readonly [string, string]> => [
  [`${OUT}/${row.key}.svg`, banner(row)],
  [`${OUT}/${row.key}-sm.svg`, bannerSmall(row)],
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
    const src = Path.posix.relative(row.dir, `${OUT}/${row.key}.svg`);
    if (Fs.existsSync(readme) && !embeds(Fs.readFileSync(readme, 'utf8'), src)) {
      failures.push(`unlinked ${Path.relative(ROOT, readme)}: embed ![<alt text>](${src})`);
    }
  }
  const root = Fs.readFileSync(Path.join(ROOT, 'README.md'), 'utf8');
  for (const row of BANNERS.filter((row) => row.dir.startsWith('packages/'))) {
    const src = `${OUT}/${row.key}-sm.svg`;
    if (!embeds(root, src)) failures.push(`unlinked README.md: embed ${src} with alt text`);
  }
  return failures;
};

/** Files in `assets/banners/` that no registry row writes. */
const strays = (files: ReadonlyArray<readonly [string, string]>): ReadonlyArray<string> => {
  const written = new Set(files.map(([relative]) => relative));
  const dir = Path.join(ROOT, OUT);
  const present = Fs.existsSync(dir) ? Fs.readdirSync(dir).map((name) => `${OUT}/${name}`) : [];
  return present.filter((relative) => !written.has(relative)).map((relative) => `stray ${relative}: no registry row writes it, delete it`);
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

if (!check) console.log(`wrote ${files.length} banners to ${OUT}`);
else {
  failures.push(...strays(files), ...readmeFailures());
  if (failures.length > 0) {
    for (const failure of failures) console.log(failure);
    process.exitCode = 1;
  } else console.log(`ok banners: ${files.length} banners current and embedded`);
}
