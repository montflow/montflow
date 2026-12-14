import { Effect, Option, Predicate, Terminal } from 'effect';
import { Prompt } from 'effect/cli';
import { TRAIT_PACKS, readConfig } from '../config/index.js';
import { detectPackageManager, parsePackageManager } from '../packages/engines.ts';
import { planSetup, stepRow, type discover } from './plan.ts';
import { parseChoices } from './options.ts';

const ask = (message: string) =>
  Prompt.String({ message }).pipe(
    Prompt.run,
    Effect.map((line) => line.trim()),
  );

const optional = (message: string) => ask(message).pipe(Effect.map((value) => value || undefined));

const yes = (message: string) => Prompt.Confirm({ message, initial: false }).pipe(Prompt.run);

export const wizard = (
  dir: string,
  discovery: Effect.Success<ReturnType<typeof discover>>,
  version: string,
) =>
  Effect.gen(function* () {
    const terminal = yield* Terminal.Terminal;
    const state = discovery.rows.map((row) => `  ${row.target} [${row.status}] ${row.detail}`);
    yield* terminal.display([`Montflow setup for ${dir}`, '', ...state, '', ''].join('\n'));

    const domains = (yield* ask('Domains (comma-separated, or all) [skills]')) || 'skills';
    const explicitPm = yield* optional(`Package manager (bun/npm) [${discovery.pm}]`);

    const pm = yield* parsePackageManager(explicitPm).pipe(
      Effect.flatMap((explicit) => detectPackageManager(dir, explicit)),
    );

    const initial = yield* parseChoices({ domains, pm }, dir);
    const selected = initial.domains;
    let traitsPacks: 'effect' | 'none' | undefined;

    if (selected.includes('traits')) {
      const config = yield* readConfig(dir);
      yield* terminal.display(
        `The coding trait pack is required. ${TRAIT_PACKS.coding.description}\n`,
      );

      const effect = yield* Prompt.Confirm({
        message: `Install the optional Effect trait pack? ${TRAIT_PACKS.effect.description}`,
        initial: config.traits?.pack?.effect ?? false,
      }).pipe(Prompt.run);

      traitsPacks = effect ? 'effect' : 'none';
    }

    const agentsMd = yield* yes('Add Montflow instructions to AGENTS.md?');

    const claudeSkills =
      selected.includes('skills') && (yield* yes('Link the skills store for Claude Code?'));

    const skillsSource = selected.includes('skills')
      ? yield* optional('Local checkout to sync standalone skills from [skip]')
      : undefined;

    const role: Array<string> = [];
    let workspace: string | undefined;
    let issue: string | undefined;

    if (selected.includes('mode')) {
      workspace = yield* optional('Workspace provider (herdr-app, herdr-tui) [keep current]');
      issue = yield* optional('Issue provider (github, linear) [keep current]');

      for (;;) {
        const setting = yield* optional(
          'Role override (role=harness:model[:effort], | between seats) [done]',
        );

        if (setting === undefined) break;
        role.push(setting);
      }
    }

    let reference: string | undefined;
    let referenceRef: string | undefined;
    let referencePurpose: string | undefined;
    let syncReferences = false;

    if (selected.includes('references')) {
      reference = yield* optional('HTTPS repository to register and clone [skip]');

      if (reference !== undefined) {
        referenceRef = yield* optional('Reference commit, tag, or branch [default pin]');
        referencePurpose = yield* ask('Purpose of the reference (one sentence ending in a period)');
      }

      syncReferences = yield* yes('Materialize or repair all registered reference clones?');
    }

    const worktreeCopy: Array<string> = [];
    const worktreeBootstrap: Array<string> = [];

    if (selected.includes('worktree')) {
      for (;;) {
        const pattern = yield* optional(
          'Git-ignored path or glob to copy into new worktrees [done]',
        );

        if (pattern === undefined) break;
        worktreeCopy.push(pattern);
      }

      for (;;) {
        const command = yield* optional(
          'Bootstrap command as JSON argv (e.g. ["bun","install"]) [done]',
        );

        if (command === undefined) break;
        worktreeBootstrap.push(command);
      }
    }

    const selection = yield* parseChoices(
      {
        domains,
        pm,
        claudeSkills,
        agentsMd,
        skillsSource,
        traitsPacks,
        role,
        workspace,
        issue,
        reference,
        referenceRef,
        referencePurpose,
        syncReferences,
        worktreeCopy,
        worktreeBootstrap,
      },
      dir,
    );

    const steps = yield* planSetup(dir, selection, version);

    const preview = steps.map((step) => {
      const row = stepRow(step, 'planned');

      return `  ${row.phase} ${row.target}: ${row.detail}`;
    });

    yield* terminal.display(
      ['', `Plan for ${selection.domains.join(', ')}`, ...preview, '', ''].join('\n'),
    );

    return (yield* yes('Apply this plan?')) ? Option.some(steps) : Option.none();
  }).pipe(
    Effect.catchTag('QuitError', () => Effect.succeed(Option.none())),
    Effect.mapError((error) => (Predicate.isString(error) ? error : error.message)),
  );
