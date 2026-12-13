import { defineOutput, type Row } from '@montflow/cli';
import type { Skill } from '../../modules/index.js';
import type * as Doctor from '../doctor/index.js';
import type * as Sync from '../sync/index.js';
import type { VerifyReport } from './engines.apps.module.js';

/**
 * Output schemas and `data -> rows` builders shared by both `mf-skills` front
 * ends. The binary prints these rows through `respond`; the slash command
 * prints the same records. Nothing here formats text.
 */

/** `list`: one record per stored skill. */
export const LIST_OUTPUT = defineOutput({
  name: { type: 'string', description: 'Skill directory name.' },
  description: { type: 'string', description: 'When to use the skill.' },
  groups: { type: 'string', description: 'Comma-separated group tags.', verbose: true },
  dependencies: {
    type: 'string',
    description: 'Comma-separated skills to load first.',
    verbose: true,
  },
});

/** `verify`: one record per finding. A clean store prints nothing. */
export const VERIFY_OUTPUT = defineOutput({
  name: { type: 'string', description: 'Skill directory name.' },
  field: { type: 'string', description: 'The part of SKILL.md the finding is about.' },
  message: { type: 'string', description: 'What is wrong.' },
});

/** `doctor`: one record per shipped skill, then one per skill it retires. */
export const DOCTOR_OUTPUT = defineOutput({
  name: { type: 'string', description: 'Skill name.' },
  status: {
    type: 'string',
    description:
      'ok, missing, stale, mismatched, blocked, present, installed, repaired, or removed.',
  },
  state: {
    type: 'string',
    description:
      'managed (unedited montflow copy), edited, or orphan (no longer shipped or selected).',
  },
  detail: { type: 'string', description: 'What differed or what doctor did.' },
  target: { type: 'string', description: 'Where the skill lives in the workspace.' },
  source: { type: 'string', description: 'Where the payload came from.', verbose: true },
});

/** `sync`: one record per skill in the source store. */
export const SYNC_OUTPUT = defineOutput({
  name: { type: 'string', description: 'Skill directory name.' },
  outcome: { type: 'string', description: 'added, updated, unchanged, or skipped.' },
  reason: {
    type: 'string',
    description:
      'Why a skill was skipped (internal, cli-owned, ejected, excluded, not-included, diverged); empty otherwise.',
  },
  files: {
    type: 'string',
    description: 'Comma-separated file:outcome pairs.',
    verbose: true,
  },
  source: { type: 'string', description: 'Skill directory in the source checkout.', verbose: true },
  target: { type: 'string', description: 'Skill directory in the workspace store.', verbose: true },
});

/** `create`, `modify`, `delete`: one record for the skill written or removed. */
export const MUTATION_OUTPUT = defineOutput({
  action: { type: 'string', description: 'created, saved, or deleted.' },
  name: { type: 'string', description: 'Skill directory name.' },
  path: { type: 'string', description: 'Workspace-relative path that changed.' },
});

/** Workspace-relative directory of one stored skill. */
const skillDir = (name: string): string => `.agents/skills/${name}`;

export const listRows = (
  skills: ReadonlyArray<Skill.Skill>,
): ReadonlyArray<Row<typeof LIST_OUTPUT>> =>
  skills.map((skill) => ({
    name: skill.id,
    description: skill.description,
    groups: skill.groups.join(','),
    dependencies: skill.dependencies.join(','),
  }));

export const verifyRows = (report: VerifyReport): ReadonlyArray<Row<typeof VERIFY_OUTPUT>> =>
  report.entries.flatMap((entry) =>
    entry.result.issues.map((issue) => ({
      name: entry.name,
      field: issue.field,
      message: issue.message,
    })),
  );

export const doctorRows = (result: Doctor.DoctorResult): ReadonlyArray<Row<typeof DOCTOR_OUTPUT>> =>
  result.skills.map((skill) => ({
    name: skill.name,
    status: skill.status,
    state: skill.state ?? '',
    detail: skill.detail ?? '',
    target: skill.target,
    source: skill.source,
  }));

export const syncRows = (result: Sync.SyncResult): ReadonlyArray<Row<typeof SYNC_OUTPUT>> =>
  result.skills.map((skill) => ({
    name: skill.name,
    outcome: skill.outcome,
    reason: skill.reason ?? '',
    files: skill.files.map((file) => `${file.file}:${file.outcome}`).join(','),
    source: skill.source,
    target: skill.target,
  }));

export const createdRow = (skill: Skill.Skill): Row<typeof MUTATION_OUTPUT> => ({
  action: 'created',
  name: skill.id,
  path: `${skillDir(skill.id)}/SKILL.md`,
});

export const savedRow = (skill: Skill.Skill): Row<typeof MUTATION_OUTPUT> => ({
  action: 'saved',
  name: skill.id,
  path: `${skillDir(skill.id)}/SKILL.md`,
});

export const deletedRow = (name: string): Row<typeof MUTATION_OUTPUT> => ({
  action: 'deleted',
  name,
  path: skillDir(name),
});
