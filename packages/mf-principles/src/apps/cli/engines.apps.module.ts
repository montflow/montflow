import { matchesGlob } from '@montflow/cli';
import { Effect } from 'effect';
import * as Extension from '../../modules/extension/index.js';
import * as Principle from '../../modules/principle/index.js';
import { PrincipleStore } from '../../services/index.js';

/**
 * Headless engines for the principle store: structured arguments in, data out,
 * read failures as a displayable string, refused writes as a `Refusal`. No argv
 * and no output, so every front end shares one behaviour. `root` is always the
 * workspace root. Two stores are read: the repo's extensions at
 * `<root>/.agents/@montflow/principles/extensions` first, then the shipped
 * `<root>/.agents/@montflow/principles` (skipping the reserved `extensions`
 * directory). Writes go only to the extension store.
 */

/** Default CLI invocation name for usage and fix-it messages. */
export const INVOCATION = 'mf principles';

/** The store layer every engine needs; the binary provides it. */
export const Live = PrincipleStore.Default;

/** One `list` row: the index line agents read. */
export interface ListRow {
  readonly name: string;
  readonly description: string;
  /** Where the entry came from; a row not shipped names it. */
  readonly source: Extension.Source;
}

/** Which principles `list` keeps. Both filters apply before the rows return. */
export interface ListOptions {
  /** Keep only principles from this store. */
  readonly source?: Extension.Source['kind'] | undefined;
  /** Keep only names matching this glob (`*`, `?`), whole name, case-sensitive. */
  readonly name?: string | undefined;
}

/** One resolved principle ready to print, with frontmatter already stripped. */
export interface ShowEntry {
  readonly name: string;
  readonly source: Extension.Source;
  /** Trimmed markdown body with YAML frontmatter removed. */
  readonly body: string;
}

/** One principle's verification result, paired with its name. */
export interface VerifyEntry {
  /** The principle name, or `extension/<name>` for an extension. */
  readonly name: string;
  readonly result: Principle.VerifyResult;
}

/** A verification report: the whole store, or one named principle. */
export interface VerifyReport {
  readonly entries: ReadonlyArray<VerifyEntry>;
  /** Error-severity findings across every entry. */
  readonly issueCount: number;
  /** Warning-severity findings across every entry. */
  readonly warningCount: number;
}

/** What `verify` should cover. */
export interface VerifyOptions {
  /** One principle; omit for the whole store. */
  readonly name?: string | undefined;
  /** Verify the whole store. Refused together with `name`. */
  readonly all?: boolean | undefined;
  /** Caller form named in refusals (`mf principles`). */
  readonly invocation?: string | undefined;
}

const storeMessage = (error: PrincipleStore.StoreError): string => error.message;

/** A requested-but-absent principle, reported rather than dropped. */
const notFound: Principle.VerifyResult = {
  valid: false,
  issues: [{ field: 'principle', message: `No ${Principle.FILE} in the store.` }],
};

/**
 * Every resolved principle that decodes, as its index line, optionally filtered.
 * @param root - workspace root
 * @param options - source and name-glob filters
 * @returns name-sorted rows, each with its source
 */
export const list = (
  root: string,
  options: ListOptions = {},
): Effect.Effect<ReadonlyArray<ListRow>, string, PrincipleStore.PrincipleStore> =>
  Effect.gen(function* () {
    const store = yield* PrincipleStore.PrincipleStore;
    const { entries } = yield* store.resolve(root).pipe(Effect.mapError(storeMessage));

    const rows = yield* Effect.forEach(entries, ({ name, source, text }) =>
      Principle.decodeFile(name, text).pipe(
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
 * Resolve one or more principles (comma-separated slugs, trimmed and
 * deduplicated in order) and strip their YAML frontmatter. Fails clearly if
 * no names are provided or if any requested slug is unknown.
 * @param root - workspace root
 * @param namesInput - single slug or comma-separated slugs
 * @param invocation - caller form named in refusals
 * @returns resolved entries with body-only text, in requested order
 */
export const show = (
  root: string,
  namesInput: string,
  invocation: string = INVOCATION,
): Effect.Effect<ReadonlyArray<ShowEntry>, string, PrincipleStore.PrincipleStore> =>
  Effect.gen(function* () {
    const names = Principle.parseNames(namesInput);

    if (names.length === 0) {
      return yield* Effect.fail(
        `No principle names provided. Run \`${invocation} list\` to see the store.`,
      );
    }

    const store = yield* PrincipleStore.PrincipleStore;
    const { entries } = yield* store.resolve(root).pipe(Effect.mapError(storeMessage));

    const byName = new Map(
      entries.filter((entry) => entry.text !== '').map((entry) => [entry.name, entry]),
    );

    const missing = names.filter((name) => !byName.has(name));

    if (missing.length === 1) {
      return yield* Effect.fail(
        `Unknown principle '${missing[0]}'. Run \`${invocation} list\` to see the store.`,
      );
    }

    if (missing.length > 1) {
      const quoted = missing.map((name) => `'${name}'`).join(', ');

      return yield* Effect.fail(
        `Unknown principles: ${quoted}. Run \`${invocation} list\` to see the store.`,
      );
    }

    return names.map((name): ShowEntry => {
      const entry = byName.get(name)!;

      return {
        name: entry.name,
        source: entry.source,
        body: Principle.bodyOf(entry.text),
      };
    });
  });

const verifyExtension = (
  resolution: Extension.Resolution,
  name: string,
): Principle.VerifyResult => {
  const entry = resolution.entries.find(
    (candidate) => candidate.name === name && candidate.source.kind === 'extension',
  );

  const issues: ReadonlyArray<Principle.VerifyIssue> = [
    ...resolution.issues
      .filter((issue) => issue.name === name)
      .map(({ field, message }) => ({ field, message })),
    ...(entry === undefined ? [] : Principle.verifyFile(name, entry.text).issues),
  ];

  return { valid: !issues.some(Principle.isError), issues };
};

/**
 * Mechanically verify one principle or the whole store, reading raw files so
 * a file the store cannot decode is reported rather than skipped. Each
 * extension is reported as `extension/<name>`, verified as the document it
 * resolves to.
 * @param root - workspace root
 * @param options - the one name or `all`, plus the caller form
 * @returns the report, failing on a usage refusal or an unreadable store
 */
export const verify = (
  root: string,
  options: VerifyOptions = {},
): Effect.Effect<VerifyReport, string, PrincipleStore.PrincipleStore> =>
  Effect.gen(function* () {
    const invocation = options.invocation ?? INVOCATION;

    if (options.all === true && options.name !== undefined) {
      return yield* Effect.fail(
        `usage: pass either <name> or --all, not both (${invocation} verify <name>)`,
      );
    }

    const store = yield* PrincipleStore.PrincipleStore;

    const [shipped, extensions] = yield* Effect.all([
      store.readAllRaw(root),
      store.readExtensionsRaw(root),
    ]).pipe(Effect.mapError(storeMessage));

    const resolution = Extension.resolve(shipped, extensions, Principle.KIND);

    const picked = (raws: ReadonlyArray<PrincipleStore.RawEntry>) =>
      options.name === undefined ? raws : raws.filter((entry) => entry.name === options.name);

    const selected: ReadonlyArray<VerifyEntry> = [
      ...picked(shipped).map(({ name, raw }) => ({
        name,
        result: Principle.verifyFile(name, raw),
      })),
      ...picked(extensions).map(({ name }) => ({
        name: `extension/${name}`,
        result: verifyExtension(resolution, name),
      })),
    ];

    const entries: ReadonlyArray<VerifyEntry> =
      options.name !== undefined && selected.length === 0
        ? [{ name: options.name, result: notFound }]
        : selected;

    const issues = entries.flatMap((entry) => entry.result.issues);
    const issueCount = Principle.errorCount(issues);

    return { entries, issueCount, warningCount: issues.length - issueCount };
  });

/** A refused write: what is wrong, and the command to run next. */
export interface Refusal {
  readonly message: string;
  readonly fix: string;
}

/** The fields `modify` replaces. An omitted field keeps its value. */
export type Patch = Partial<Omit<Principle.Draft, 'name'>>;

const refuse = (message: string, fix: string) => Effect.fail<Refusal>({ message, fix });

const storeFailure = (message: string): Refusal => ({ message, fix: `${INVOCATION} verify --all` });

const readStores = (root: string) =>
  Effect.gen(function* () {
    const store = yield* PrincipleStore.PrincipleStore;

    return yield* Effect.all([store.readAllRaw(root), store.readExtensionsRaw(root)]).pipe(
      Effect.mapError((error) => storeFailure(error.message)),
    );
  });

/**
 * Verify the draft as the extension store would hold it, then write it. An
 * error in the resolved document refuses the write.
 */
const save = (
  root: string,
  shipped: ReadonlyArray<PrincipleStore.RawEntry>,
  extensions: ReadonlyArray<PrincipleStore.RawEntry>,
  draft: Principle.Draft,
  mode: 'create' | 'modify',
) =>
  Effect.gen(function* () {
    if (draft.description.includes('"') && draft.description.includes("'")) {
      return yield* refuse(
        `extension/${draft.name} not saved. description: Use either double or single quotes, not both.`,
        `${INVOCATION} ${mode} --help`,
      );
    }

    const text = Principle.render(draft);

    const candidate = [
      ...extensions.filter((entry) => entry.name !== draft.name),
      { name: draft.name, raw: text },
    ];

    const { valid, issues } = verifyExtension(
      Extension.resolve(shipped, candidate, Principle.KIND),
      draft.name,
    );

    if (!valid) {
      const findings = issues
        .filter(Principle.isError)
        .map(({ field, message }) => `${field}: ${message}`);

      return yield* refuse(
        `extension/${draft.name} not saved. ${findings.join(' ')}`,
        `${INVOCATION} ${mode} --help`,
      );
    }

    const store = yield* PrincipleStore.PrincipleStore;

    yield* store
      .writeExtension(root, draft.name, text, mode)
      .pipe(Effect.mapError((error) => storeFailure(error.message)));

    return yield* list(root, { source: 'extension', name: draft.name }).pipe(
      Effect.mapError(storeFailure),
    );
  });

/**
 * Write a new extension. Refuses a name the extension store already holds.
 * @param root - workspace root
 * @param draft - the extension to write
 * @returns the saved entry as `list` shows it
 */
export const create = (
  root: string,
  draft: Principle.Draft,
): Effect.Effect<ReadonlyArray<ListRow>, Refusal, PrincipleStore.PrincipleStore> =>
  Effect.gen(function* () {
    const [shipped, extensions] = yield* readStores(root);

    if (extensions.some((entry) => entry.name === draft.name)) {
      return yield* refuse(
        `Extension '${draft.name}' already exists.`,
        `${INVOCATION} modify ${draft.name} --help`,
      );
    }

    return yield* save(root, shipped, extensions, draft, 'create');
  });

/**
 * Replace the patched fields of an existing extension and keep the rest.
 * Refuses a name with no extension instead of copying the shipped entry.
 * @param root - workspace root
 * @param name - the extension directory slug
 * @param patch - the fields to replace
 * @returns the saved entry as `list` shows it
 */
export const modify = (
  root: string,
  name: string,
  patch: Patch,
): Effect.Effect<ReadonlyArray<ListRow>, Refusal, PrincipleStore.PrincipleStore> =>
  Effect.gen(function* () {
    const [shipped, extensions] = yield* readStores(root);
    const current = extensions.find((entry) => entry.name === name);

    if (current === undefined) {
      return yield* refuse(
        `No extension '${name}' to modify.`,
        `${INVOCATION} create ${name} --description <text> --body <markdown>`,
      );
    }

    const draft = { ...Principle.draftOf(name, current.raw), ...patch };

    return yield* save(root, shipped, extensions, draft, 'modify');
  });
