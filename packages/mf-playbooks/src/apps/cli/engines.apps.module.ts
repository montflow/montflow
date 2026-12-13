import type * as Traits from '@montflow/traits';
import {
  type LoaderServices,
  matchesGlob,
  Packages,
  resolveDomain,
  resolveDomainPackage,
} from '@montflow/cli';
import { Effect } from 'effect';
import * as Extension from '../../modules/extension/index.js';
import * as Playbook from '../../modules/playbook/index.js';
import { PlaybookStore } from '../../services/index.js';

/**
 * Headless engines for the playbook store: structured arguments in, data out,
 * failures as a displayable string. No argv and no output, so every front end
 * shares one behaviour. `root` is always the workspace root. Two stores are
 * read: the repo's extensions at `<root>/.agents/@montflow/playbooks/extensions`
 * first, then the shipped `<root>/.agents/@montflow/playbooks`.
 */

/** The binary name used in usage and refusal messages. */
export const INVOCATION = 'mf playbooks';

/** The store layer every engine needs; the binary provides it. */
export const Live = PlaybookStore.Default;

/** One `list` row: the index line agents read. */
export interface ListRow {
  readonly name: string;
  readonly description: string;
  /** Where the entry came from; a row not shipped names it. */
  readonly source: Extension.Source;
}

/** Which playbooks `list` keeps. Both filters apply before the rows return. */
export interface ListOptions {
  /** Keep only playbooks from this store. */
  readonly source?: Extension.Source['kind'] | undefined;
  /** Keep only names matching this glob (`*`, `?`), whole name, case-sensitive. */
  readonly name?: string | undefined;
}

/** One playbook's verification result, paired with its name. */
export interface VerifyEntry {
  /** The playbook name, or `extension/<name>` for an extension. */
  readonly name: string;
  readonly result: Playbook.VerifyResult;
}

/** A verification report: the whole store, or one named playbook. */
export interface VerifyReport {
  readonly entries: ReadonlyArray<VerifyEntry>;
  /** Error-severity findings across every entry. */
  readonly issueCount: number;
  /** Warning-severity findings across every entry. */
  readonly warningCount: number;
}

/** What `verify` should cover. */
export interface VerifyOptions {
  /** One playbook; omit for the whole store. */
  readonly name?: string | undefined;
  /** Verify the whole store. Refused together with `name`. */
  readonly all?: boolean | undefined;
  /** Caller form named in refusals (`mf playbooks`). */
  readonly invocation?: string | undefined;
}

const storeMessage = (error: PlaybookStore.StoreError): string => error.message;

/** A requested-but-absent playbook, reported rather than dropped. */
const notFound: Playbook.VerifyResult = {
  valid: false,
  issues: [{ field: 'playbook', message: `No ${Playbook.FILE} in the store.` }],
};

/**
 * Split a single or comma-separated `<names>` argument into trimmed slugs.
 * @param input - raw `<names>` string, e.g. `feature` or `feature,opening-a-pr`
 * @returns non-empty playbook slugs in requested order
 */
export const parseNames = (input: string): ReadonlyArray<string> =>
  input
    .split(',')
    .map((part) => part.trim())
    .filter((part) => part !== '');

/**
 * Every resolved playbook that decodes, as its index line, optionally filtered.
 * @param root - workspace root
 * @param options - source and name-glob filters
 * @returns name-sorted rows, each with its source
 */
export const list = (
  root: string,
  options: ListOptions = {},
): Effect.Effect<ReadonlyArray<ListRow>, string, PlaybookStore.PlaybookStore> =>
  Effect.gen(function* () {
    const store = yield* PlaybookStore.PlaybookStore;
    const { entries } = yield* store.resolve(root).pipe(Effect.mapError(storeMessage));

    const rows = yield* Effect.forEach(entries, ({ name, source, text }) =>
      Playbook.decodeFile(name, text).pipe(
        Effect.map(({ description }): ListRow | undefined => ({ name, description, source })),
        Effect.orElseSucceed(() => undefined),
      ),
    );

    return rows
      .filter((row): row is ListRow => row !== undefined)
      .filter(
        (row) =>
          (options.source === undefined || row.source.kind === options.source) &&
          (options.name === undefined || matchesGlob(options.name, row.name)),
      );
  });

/**
 * One heading section of one playbook's body. Frontmatter and the
 * required-context footer are not part of the body, so they never match.
 * @param root - workspace root
 * @param name - one playbook slug
 * @param heading - heading text to find, without `#` marks
 * @returns the section's Markdown, or undefined when the playbook has no such heading
 */
export const section = (
  root: string,
  name: string,
  heading: string,
): Effect.Effect<string | undefined, string, PlaybookStore.PlaybookStore> =>
  Effect.gen(function* () {
    const store = yield* PlaybookStore.PlaybookStore;
    const { entries } = yield* store.resolve(root).pipe(Effect.mapError(storeMessage));
    const entry = new Map(entries.map((candidate) => [candidate.name, candidate])).get(name);

    if (entry === undefined || entry.text === '') {
      return yield* Effect.fail(
        `Unknown playbook '${name}'. Run \`${INVOCATION} list\` to see the store.`,
      );
    }

    return Playbook.sectionOfFile(entry.text, heading);
  });

/** How `show` renders the batch. */
export interface ShowOptions {
  /** Caller form named in refusals (`mf playbooks`). */
  readonly invocation?: string | undefined;
  /** Print each playbook's descendant bodies after it. */
  readonly deep?: boolean | undefined;
  /** Comma-separated descendants `deep` leaves out. Refused without `deep`. */
  readonly skip?: string | undefined;
}

/**
 * Read one or more playbooks (comma-separated slugs), stripping YAML
 * frontmatter and appending one required-context footer for the whole
 * `playbooks:` tree: principles, optional traits, and skills from every node, every
 * descendant, and any cycle as a warning.
 * @param root - workspace root
 * @param namesInput - single slug or comma-separated slugs
 * @param options - the caller form, `deep`, and `skip`
 * @returns formatted body-only output, failing with a fix-it line when any name is unknown
 */
export const show = (
  root: string,
  namesInput: string,
  options: ShowOptions = {},
): Effect.Effect<string, string, PlaybookStore.PlaybookStore> =>
  Effect.gen(function* () {
    const invocation = options.invocation ?? INVOCATION;
    const names = parseNames(namesInput);

    if (names.length === 0) {
      return yield* Effect.fail(
        `usage: pass one or more playbook names (${invocation} <name>[,<name>...]).`,
      );
    }

    if (options.skip !== undefined && options.deep !== true) {
      return yield* Effect.fail(
        `usage: --skip only applies with --deep (${invocation} show <names> --deep --skip <name>[,<name>...]).`,
      );
    }

    const skip = parseNames(options.skip ?? '');
    const store = yield* PlaybookStore.PlaybookStore;
    const { entries } = yield* store.resolve(root).pipe(Effect.mapError(storeMessage));

    const texts = new Map(
      entries.filter((entry) => entry.text !== '').map((entry) => [entry.name, entry.text]),
    );

    const unknown = [...names, ...skip].find((name) => !texts.has(name));

    if (unknown !== undefined) {
      return yield* Effect.fail(
        `Unknown playbook '${unknown}'. Run \`${invocation} list\` to see the store.`,
      );
    }

    return Playbook.formatForDisplay(texts, names, { deep: options.deep, skip });
  });

/**
 * One extension's findings: why its `extends` does not resolve, or what its
 * resolved document breaks.
 * @param resolution - both stores, resolved
 * @param name - the extension's directory name
 * @param references - names the reference lists resolve against
 * @returns the extension's result
 */
const verifyExtension = (
  resolution: Extension.Resolution,
  name: string,
  references: Playbook.References,
): Playbook.VerifyResult => {
  const entry = resolution.entries.find(
    (candidate) => candidate.name === name && candidate.source.kind === 'extension',
  );

  const issues: ReadonlyArray<Playbook.VerifyIssue> = [
    ...resolution.issues
      .filter((issue) => issue.name === name)
      .map(({ field, message }) => ({ field, message })),
    ...(entry === undefined ? [] : Playbook.verifyFile(name, entry.text, references).issues),
  ];

  return { valid: !issues.some(Playbook.isError), issues };
};

const hasTraits = (markdown: string) => Playbook.playbookRefsOf(markdown, 'traits').length > 0;

const installedTraits = Effect.fn('installedTraits')(function* (root: string) {
  const spec = resolveDomain('traits');

  if (spec === undefined || !(yield* Packages.defaultDomainProbe(spec, root)).installed) {
    return undefined;
  }

  const traits = yield* resolveDomainPackage<typeof Traits>(spec.packageName, root).pipe(
    Effect.mapError((error) => error.message),
  );

  return yield* traits.traitNames(root);
});

/**
 * Mechanically verify one playbook or the whole store, reading raw files so
 * a file the store cannot decode is reported rather than skipped. Checks
 * `kind`, DAG cycles across `playbooks:`, and resolves `skills`, `principles`
 * (lazily — warning when the principles store is not installed), `traits` when installed, and
 * `playbooks` under the same workspace root. Each extension is reported as
 * `extension/<name>`, verified as the document it resolves to.
 * @param root - workspace root
 * @param options - the one name or `all`, plus the caller form
 * @returns the report, failing on a usage refusal or an unreadable store
 */
export const verify = (
  root: string,
  options: VerifyOptions = {},
): Effect.Effect<VerifyReport, string, PlaybookStore.PlaybookStore | LoaderServices> =>
  Effect.gen(function* () {
    const invocation = options.invocation ?? INVOCATION;

    if (options.all === true && options.name !== undefined) {
      return yield* Effect.fail(
        `usage: pass either <name> or --all, not both (${invocation} verify <name>)`,
      );
    }

    const store = yield* PlaybookStore.PlaybookStore;

    const [shipped, extensions] = yield* Effect.all([
      store.readAllRaw(root),
      store.readExtensionsRaw(root),
    ]).pipe(Effect.mapError(storeMessage));

    const baseReferences = yield* store.references(root);
    const resolution = Extension.resolve(shipped, extensions, Playbook.KIND);

    const playbookGraph = new Map<string, ReadonlyArray<string>>(
      resolution.entries.map(({ name, text }) => [name, Playbook.playbookRefsOf(text)]),
    );

    const matches = ({ name }: { readonly name: string }) =>
      options.name === undefined || options.name === name;

    const selectedShipped = shipped.filter(matches);

    const usesTraits =
      selectedShipped.some(({ raw }) => hasTraits(raw)) ||
      resolution.entries.some(
        (entry) => matches(entry) && entry.source.kind === 'extension' && hasTraits(entry.text),
      );

    const references: Playbook.References = {
      ...baseReferences,
      playbookGraph,
      traits: usesTraits ? yield* installedTraits(root) : undefined,
    };

    const selected: ReadonlyArray<VerifyEntry> = [
      ...selectedShipped.map(({ name, raw }) => ({
        name,
        result: Playbook.verifyFile(name, raw, references),
      })),
      ...extensions.filter(matches).map(({ name }) => ({
        name: `extension/${name}`,
        result: verifyExtension(resolution, name, references),
      })),
    ];

    const entries: ReadonlyArray<VerifyEntry> =
      options.name !== undefined && selected.length === 0
        ? [{ name: options.name, result: notFound }]
        : selected;

    const issues = entries.flatMap((entry) => entry.result.issues);
    const issueCount = Playbook.errorCount(issues);

    return { entries, issueCount, warningCount: issues.length - issueCount };
  });
