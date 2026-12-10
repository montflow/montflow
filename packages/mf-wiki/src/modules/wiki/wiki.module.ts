import { Effect, FileSystem, Path } from 'effect';
import type { Finding } from '../finding/index.js';
import * as ForbiddenSections from '../forbidden-sections/index.js';
import * as IndexLinks from '../index-links/index.js';
import * as RelativeLinks from '../relative-links/index.js';

/** The index page every wiki must carry. */
export const INDEX = 'index.md';

/**
 * Repo-relative wiki directories, in order: the root `wiki` directory when it
 * exists, then `packages/<name>/wiki` for each package that has one.
 */
export const discover = Effect.fnUntraced(function* (root: string) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;

  const isDirectory = Effect.fnUntraced(function* (rel: string) {
    const absolute = path.join(root, rel);

    if (!(yield* fs.exists(absolute))) return false;

    return (yield* fs.stat(absolute)).type === 'Directory';
  });

  const dirs: string[] = [];

  if (yield* isDirectory('wiki')) dirs.push('wiki');

  const packagesDir = path.join(root, 'packages');

  if (yield* fs.exists(packagesDir)) {
    for (const name of (yield* fs.readDirectory(packagesDir)).toSorted()) {
      const rel = `packages/${name}/wiki`;

      if (yield* isDirectory(rel)) dirs.push(rel);
    }
  }

  return dirs;
});

/**
 * Run every check over every wiki under `root`. Read-only. Returns findings in
 * wiki order; an empty list means every wiki passes.
 */
export const verify = Effect.fnUntraced(function* (root: string) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;

  const existsIn = (rel: string) =>
    rel === '..' || rel.startsWith('../') ? Effect.succeed(false) : fs.exists(path.join(root, rel));

  const findings: Finding[] = [];

  for (const dir of yield* discover(root)) {
    const names = (yield* fs.readDirectory(path.join(root, dir)))
      .filter((name) => name.endsWith('.md'))
      .toSorted();

    const indexFile = `${dir}/${INDEX}`;

    if (!names.includes(INDEX)) {
      findings.push({ file: indexFile, check: 'index', message: `wiki has no ${INDEX}` });
    }

    const pages = names.map((name) => `${dir}/${name}`);

    for (const page of pages) {
      const text = yield* fs.readFileString(path.join(root, page));

      findings.push(
        ...(yield* RelativeLinks.relativeLinks({ file: page, text, exists: existsIn })),
        ...ForbiddenSections.forbiddenSections({ file: page, text }),
      );
    }

    if (names.includes(INDEX)) {
      findings.push(
        ...IndexLinks.indexLinks({
          indexFile,
          indexText: yield* fs.readFileString(path.join(root, indexFile)),
          pages: pages.filter((page) => page !== indexFile),
        }),
      );
    }
  }

  return findings;
});
