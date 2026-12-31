import { Effect, FileSystem, Path } from 'effect';
import * as Research from '../../modules/research/index.js';

/**
 * Check a research report and its ledgers under `scratchpad/<workspace>/`.
 * Reads the report and any present ledgers, resolves local link targets beside
 * the report or from the workspace root, and returns the pure validator result.
 * @param root - the workspace root
 * @param workspace - the research workspace name
 * @param mode - the research mode
 */
export const check = (
  root: string,
  workspace: string,
  mode: Research.Mode,
): Effect.Effect<Research.CheckResult, string, FileSystem.FileSystem | Path.Path> =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const displayDir = `scratchpad/${workspace}`;
    const dir = path.resolve(root, 'scratchpad', workspace);
    const exists = (file: string) => fs.exists(file).pipe(Effect.orElseSucceed(() => false));

    const readOptional = (name: string) =>
      Effect.gen(function* () {
        const file = path.join(dir, name);

        if (!(yield* exists(file))) return undefined;

        return yield* fs
          .readFileString(file)
          .pipe(Effect.mapError((error) => `Cannot read ${file}: ${error.message}`));
      });

    const reportFile = path.join(dir, 'report.md');
    const report = yield* readOptional('report.md');
    const plan = yield* readOptional('plan.md');
    const sources = yield* readOptional('sources.tsv');
    const claims = yield* readOptional('claims.tsv');
    const conflicts = yield* readOptional('conflicts.tsv');
    const queries = yield* readOptional('queries.tsv');

    const existingLinks = new Set<string>();

    if (report !== undefined) {
      for (const link of Research.localLinksOf(report)) {
        if (existingLinks.has(link.target)) continue;
        const besideReport = path.resolve(path.dirname(reportFile), link.target);
        const fromRoot = path.resolve(root, link.target);

        if ((yield* exists(besideReport)) || (yield* exists(fromRoot))) {
          existingLinks.add(link.target);
        }
      }
    }

    return Research.check({
      mode,
      reportPath: `${displayDir}/report.md`,
      report,
      plan,
      sources,
      claims,
      conflicts,
      queries,
      existingLinks,
    });
  });
