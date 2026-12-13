import { PAYLOAD_DOCTOR_OUTPUT, defineOutput, payloadDoctorRows, type Row } from '@montflow/cli';
import type * as Doctor from '../doctor/index.js';
import type * as Git from '../../modules/git/index.js';
import * as Reference from '../../modules/reference/index.js';
import * as Verifier from '../../modules/verifier/index.js';
import * as Engines from './engines.apps.module.js';

/**
 * The output schema of every `mf references` verb, and the pure mappers that
 * turn one engine result into records. The binary and the `/mf-references`
 * slash command both print through these, so the two surfaces cannot drift.
 */

/** `doctor`: one record per check, then one per artifact with the shared doctor fields. */
export const DOCTOR_OUTPUT = defineOutput({
  check: { type: 'string', description: 'Check id, or artifact on an artifact record' },
  status: {
    type: 'string',
    description: "ok, repaired, failed, or warn on a check; the artifact's doctor status otherwise",
  },
  detail: { type: 'string', description: 'What was found, repaired, or is still wrong' },
  kind: PAYLOAD_DOCTOR_OUTPUT.kind,
  name: PAYLOAD_DOCTOR_OUTPUT.name,
  state: PAYLOAD_DOCTOR_OUTPUT.state,
  target: PAYLOAD_DOCTOR_OUTPUT.target,
  source: PAYLOAD_DOCTOR_OUTPUT.source,
});

/** `list`: one record per store entry. */
export const LIST_OUTPUT = defineOutput({
  state: { type: 'string', description: 'installed or missing (clone path presence)' },
  slug: { type: 'string', description: 'Entry slug' },
  purpose: { type: 'string', description: 'Why the reference exists' },
  url: { type: 'string', description: 'Registered https URL', verbose: true },
  ref: { type: 'string', description: 'Recorded ref pin, empty when unpinned', verbose: true },
  'ref-kind': { type: 'string', description: 'commit, tag, or branch', verbose: true },
  path: { type: 'string', description: 'Workspace-relative clone path', verbose: true },
});

/** `verify`: one record per finding, or one `ok` record per clean file. */
export const VERIFY_OUTPUT = defineOutput({
  path: { type: 'string', description: 'Verified file' },
  status: { type: 'string', description: 'ok, error, or warning' },
  field: { type: 'string', description: 'Field or token the finding is about' },
  message: { type: 'string', description: 'The finding' },
  fix: { type: 'string', description: 'How to fix the finding' },
});

const UPDATE_FIELDS = {
  result: { type: 'string', description: 'created, present, updated, refused, or failed' },
  slug: { type: 'string', description: 'Entry slug' },
  detail: { type: 'string', description: 'What happened' },
  'ref-old': { type: 'string', description: 'REFERENCE.md ref before a --ref/--latest run' },
  'ref-new': { type: 'string', description: 'REFERENCE.md ref after a --ref/--latest run' },
  origin: { type: 'string', description: 'Configured origin', verbose: true },
  upstream: { type: 'string', description: 'Upstream branch or recorded ref', verbose: true },
  path: { type: 'string', description: 'Workspace-relative clone path', verbose: true },
  head: { type: 'string', description: 'HEAD after the step (7 chars)', verbose: true },
} as const;

/** `update`: one record per refreshed entry. */
export const UPDATE_OUTPUT = defineOutput(UPDATE_FIELDS);

/** `add`: the created entry, or update's record when the URL was registered. */
export const ADD_OUTPUT = defineOutput({
  ...UPDATE_FIELDS,
  routed: { type: 'boolean', description: 'True when a registered URL routed to update' },
});

/** `sync`: one record per selected entry. */
export const SYNC_OUTPUT = defineOutput({
  result: { type: 'string', description: 'created, updated, ok, skipped, or failed' },
  slug: { type: 'string', description: 'Entry slug' },
  detail: { type: 'string', description: 'What happened' },
  path: { type: 'string', description: 'Workspace-relative clone path', verbose: true },
  head: { type: 'string', description: 'HEAD after the step (7 chars)', verbose: true },
});

/** `status`: one record per selected entry. */
export const STATUS_OUTPUT = defineOutput({
  state: {
    type: 'string',
    description: 'missing, present, dirty, ref-mismatch, foreign, or invalid',
  },
  slug: { type: 'string', description: 'Entry slug' },
  detail: { type: 'string', description: 'State detail (behind/ahead, expected head)' },
  tracking: { type: 'string', description: 'Tracked branch when the ref is a branch' },
  pin: { type: 'string', description: 'Pinned commit (7 chars) when the ref is a commit or tag' },
  failure: { type: 'string', description: 'Why the entry could not be read or fetched' },
  'pin-sha': { type: 'string', description: 'Full pinned commit id', verbose: true },
  path: { type: 'string', description: 'Workspace-relative clone path', verbose: true },
  origin: { type: 'string', description: 'Configured origin', verbose: true },
  head: { type: 'string', description: 'Observed HEAD (7 chars)', verbose: true },
  upstream: { type: 'string', description: 'Upstream branch', verbose: true },
});

/** `remove`: the unregistered entry. */
export const REMOVE_OUTPUT = defineOutput({
  result: { type: 'string', description: 'removed' },
  slug: { type: 'string', description: 'Entry slug' },
  'kept-clone': { type: 'boolean', description: 'True when the clone directory was kept' },
  detail: { type: 'string', description: 'Why the clone was kept, when it was' },
  path: { type: 'string', description: 'Workspace-relative clone path', verbose: true },
});

const sha7 = (sha: string | undefined): string =>
  sha === undefined || sha === '' ? '' : sha.slice(0, 7);

/** The text after a `<kind> <slug>` (or `<kind>:`) message prefix. */
const detailOf = (message: string, kind: string, slug: string): string => {
  const prefix = [`${kind} ${slug}`, `${kind}:`].find((candidate) => message.startsWith(candidate));

  return prefix === undefined ? message : message.slice(prefix.length).trim();
};

/** The branch a `refs/remotes/origin/<b>` upstream names, or the raw value. */
const branchFromUpstream = (upstream: string): string =>
  upstream.startsWith('refs/remotes/origin/')
    ? upstream.slice('refs/remotes/origin/'.length)
    : upstream.replace(/^origin\//, '');

/**
 * One record per doctor check, then one per artifact, user artifacts last. A
 * retired-skill warning prints as `warn`.
 * @param result - result from `Engines.doctor`
 * @returns the records, checks in check order
 */
export const doctorRows = (
  result: Doctor.DoctorResult,
): ReadonlyArray<Row<typeof DOCTOR_OUTPUT>> => [
  ...result.checks.map((entry) => ({
    check: entry.name,
    kind: '',
    name: '',
    status: entry.warning === true ? 'warn' : entry.status === 'drifted' ? 'failed' : entry.status,
    state: '',
    detail: entry.detail,
    target: '',
    source: '',
  })),
  ...payloadDoctorRows(result).map((row) => ({ check: 'artifact', ...row })),
];

/**
 * One record per store entry.
 * @param rows - rows from `Engines.list`
 * @returns the records, slug-sorted as the engine returned them
 */
export const listRows = (
  rows: ReadonlyArray<Engines.ReferenceRow>,
): ReadonlyArray<Row<typeof LIST_OUTPUT>> =>
  rows.map((row) => ({
    state: row.installed ? 'installed' : 'missing',
    slug: row.slug,
    purpose: row.purpose,
    url: row.url,
    ref: row.ref ?? '',
    'ref-kind': row.ref === undefined || row.ref === '' ? '' : (row.refKind ?? ''),
    path: row.path,
  }));

/**
 * One record per finding; a file with no finding is one `ok` record.
 * @param report - report from `Engines.verify`
 * @returns the records, store entries first, then packaged skills
 */
export const verifyRows = (
  report: Engines.VerifyReport,
): ReadonlyArray<Row<typeof VERIFY_OUTPUT>> =>
  [...report.entries, ...report.skills].flatMap((entry) =>
    entry.issues.length === 0
      ? [{ path: entry.path, status: 'ok', field: '', message: '', fix: '' }]
      : entry.issues.map((issue) => ({
          path: entry.path,
          status: Verifier.isError(issue) ? 'error' : 'warning',
          field: issue.field,
          message: issue.message,
          fix: issue.fix ?? '',
        })),
  );

/**
 * One update result as a record.
 * @param result - result from `Engines.update` or one `updateAll` entry
 * @param slug - the entry slug, for a failure that names none
 * @returns the record
 */
export const updateRow = (result: Git.UpdateResult, slug: string): Row<typeof UPDATE_OUTPUT> => {
  if (Engines.isFailure(result)) {
    const name = result.slug ?? slug;

    return {
      result: result.kind,
      slug: name,
      detail: detailOf(result.message, result.kind, name),
      'ref-old': '',
      'ref-new': '',
      origin: '',
      upstream: '',
      path: Reference.cloneRelativePath(name),
      head: '',
    };
  }

  return {
    result: result.kind,
    slug: result.slug,
    detail: detailOf(result.message, result.kind, result.slug),
    'ref-old': result.entryDiff?.old ?? '',
    'ref-new': result.entryDiff?.new ?? '',
    origin: result.origin ?? '',
    upstream: result.upstream ?? '',
    path: Reference.cloneRelativePath(result.slug),
    head: sha7(result.kind === 'present' ? undefined : result.head),
  };
};

/**
 * Every `update --all` result as records.
 * @param report - report from `Engines.updateAll`
 * @returns one record per entry, in slug order
 */
export const updateAllRows = (
  report: Engines.UpdateAllReport,
): ReadonlyArray<Row<typeof UPDATE_OUTPUT>> =>
  report.entries.map((entry) => updateRow(entry.result, entry.slug));

/**
 * One successful `add` result as a record. A routed add is update's record.
 * @param result - a created or routed result from `Engines.add`
 * @returns the record
 */
export const addRow = (result: Git.AddCreated | Git.AddRouted): Row<typeof ADD_OUTPUT> => {
  if (result.kind === 'routed') {
    return { ...updateRow(result.update, result.slug), routed: true };
  }

  return {
    result: result.kind,
    slug: result.slug,
    detail: detailOf(result.message, result.kind, result.slug),
    'ref-old': '',
    'ref-new': result.ref ?? '',
    origin: '',
    upstream: '',
    path: Reference.cloneRelativePath(result.slug),
    head: sha7(result.head),
    routed: false,
  };
};

/**
 * One record per synced entry.
 * @param report - report from `Engines.sync`
 * @returns the records
 */
export const syncRows = (report: Git.SyncReport): ReadonlyArray<Row<typeof SYNC_OUTPUT>> =>
  report.entries.map((entry) => ({
    result: entry.kind,
    slug: entry.slug,
    detail: detailOf(entry.message, entry.kind, entry.slug),
    path: Reference.cloneRelativePath(entry.slug),
    head: sha7(entry.head),
  }));

/**
 * One record per status row. A branch ref fills `tracking`; a commit or tag
 * ref fills `pin`.
 * @param report - report from `Engines.status`
 * @returns the records
 */
export const statusRows = (report: Git.StatusReport): ReadonlyArray<Row<typeof STATUS_OUTPUT>> =>
  report.rows.map((row) => {
    const branch =
      row.refKind !== 'branch'
        ? ''
        : row.upstream === undefined
          ? (row.pin ?? '')
          : branchFromUpstream(row.upstream);

    const pinned = row.refKind === 'commit' || row.refKind === 'tag';

    return {
      state: row.state,
      slug: row.slug,
      detail: detailOf(row.message, row.state, row.slug),
      tracking: branch,
      pin: pinned ? sha7(row.pin) : '',
      failure: row.failure?.message ?? '',
      'pin-sha': pinned ? (row.pin ?? '') : '',
      path: row.path ?? Reference.cloneRelativePath(row.slug),
      origin: row.origin ?? '',
      head: sha7(row.head),
      upstream: row.upstream ?? '',
    };
  });

/**
 * One `remove` result as a record.
 * @param result - result from `Engines.remove`
 * @returns the record
 */
export const removeRow = (result: Engines.RemoveResult): Row<typeof REMOVE_OUTPUT> => ({
  result: result.kind,
  slug: result.slug,
  'kept-clone': result.keptClone,
  detail: result.message.endsWith('(invalid entry)') ? 'invalid entry' : '',
  path: result.path,
});
