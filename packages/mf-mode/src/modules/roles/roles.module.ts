import { Candidate, HARNESSES, type Harness, Roles, Seat } from '@montflow/cli';

/**
 * Roles: which harness and model run each kind of delegated work.
 *
 * Pure: no IO. A role is a list of seats; a seat is an ordered list of
 * candidates; a candidate is a harness, a model, and an optional effort. The
 * first candidate whose harness is available wins its seat. The roles live in
 * the repo's committed `.agents/@montflow/config.json`, under `mode.roles`.
 */

export { Candidate, HARNESSES, Roles, Seat };

export type { Harness };

/** The executable each harness ships, probed on `PATH` for availability. */
export const BINARIES = {
  'claude-code': 'claude',
  codex: 'codex',
  opencode: 'opencode',
  pi: 'pi',
  antigravity: 'agy',
} as const satisfies Record<Harness, string>;

/** Every role mf-mode's skills and playbooks name. */
export const ROLES = [
  'feature',
  'bug-fix',
  'perf-issue',
  'hillclimb',
  'judgment',
  'swarm-workers',
  'orchestrator',
  'senior-researcher',
  'junior-researcher',
  'experimentalist',
  'arena-runners',
  'arena-judges',
  'interrogate-reviewers',
] as const;

export type Role = (typeof ROLES)[number];

/** Roles that hold several seats (a panel); every other role holds one. */
export const PANELS: ReadonlyArray<Role> = [
  'arena-runners',
  'arena-judges',
  'interrogate-reviewers',
];

/** Effort levels each harness accepts; `variant` means provider-defined (OpenCode's `#variant`). */
export const EFFORTS = {
  'claude-code': ['low', 'medium', 'high', 'xhigh', 'max'],
  codex: ['minimal', 'low', 'medium', 'high', 'xhigh'],
  opencode: 'variant',
  pi: ['off', 'minimal', 'low', 'medium', 'high', 'xhigh'],
  antigravity: ['low', 'medium', 'high', 'xhigh', 'max'],
} as const satisfies Record<Harness, ReadonlyArray<string> | 'variant'>;

/** Every effort word any harness lists; used to split a candidate spec. */
const EFFORT_WORDS: ReadonlySet<string> = new Set(
  HARNESSES.flatMap((harness) => {
    const levels = EFFORTS[harness];

    return levels === 'variant' ? [] : [...levels];
  }),
);

export const isHarness = (value: string): value is Harness =>
  HARNESSES.some((harness) => harness === value);

export const isRole = (value: string): value is Role => ROLES.some((role) => role === value);

export const isPanel = (role: Role): boolean => PANELS.includes(role);

// ---------------------------------------------------------------------------
// Verification
// ---------------------------------------------------------------------------

export type Severity = 'error' | 'warning';

export interface Issue {
  /** Where in the config: `mode.roles.bug-fix[1][2].model` (seats and candidates count from 1). */
  readonly path: string;
  readonly message: string;
  readonly severity: Severity;
}

const error = (path: string, message: string): Issue => ({ path, message, severity: 'error' });

const warning = (path: string, message: string): Issue => ({ path, message, severity: 'warning' });

export const errorCount = (issues: ReadonlyArray<Issue>): number =>
  issues.filter((issue) => issue.severity === 'error').length;

const CLAUDE_ALIASES: ReadonlyArray<string> = ['opus', 'sonnet', 'haiku', 'fable'];

const CLAUDE_ID = /^claude-[a-z0-9.-]+(\[1m\])?$/;

const OPENAI_ID = /^(gpt-|o\d|codex-)[a-z0-9.-]*$/;

const ANTIGRAVITY_ID = /^(gemini|claude)-[a-z0-9.-]+$/;

const PROVIDER_MODEL = /^[a-z0-9._-]+\/[^\s#/][^\s#]*$/i;

const VARIANT = /^[a-z0-9-]+$/;

/**
 * Why a harness rejects a model id, if it does.
 * @param harness - the candidate's harness
 * @param model - the candidate's model
 * @returns undefined when accepted, else the reason
 */
export const modelProblem = (harness: Harness, model: string): string | undefined => {
  switch (harness) {
    case 'claude-code':
      return CLAUDE_ALIASES.includes(model) || CLAUDE_ID.test(model)
        ? undefined
        : `claude-code runs Anthropic models only: ${CLAUDE_ALIASES.join(', ')} or a claude-* id, not '${model}'.`;
    case 'codex':
      return OPENAI_ID.test(model)
        ? undefined
        : `codex runs OpenAI models only (gpt-*, o*, codex-*), not '${model}'.`;
    case 'opencode':
    case 'pi':
      return PROVIDER_MODEL.test(model)
        ? undefined
        : `${harness} takes provider/model (such as openai/gpt-5.5), not '${model}'. Put the effort in "effort", not after '#'.`;
    case 'antigravity':
      return ANTIGRAVITY_ID.test(model)
        ? undefined
        : `antigravity takes a gemini-* or claude-* model id (from \`agy models\`), not '${model}'.`;
  }
};

/**
 * Why a harness rejects an effort level, if it does.
 * @param harness - the candidate's harness
 * @param effort - the candidate's effort
 * @returns undefined when accepted, else the reason
 */
export const effortProblem = (harness: Harness, effort: string): string | undefined => {
  const levels = EFFORTS[harness];

  if (levels === 'variant') {
    return VARIANT.test(effort) ? undefined : `'${effort}' is not a variant name.`;
  }

  return levels.some((level) => level === effort)
    ? undefined
    : `${harness} takes effort ${levels.join(', ')}, not '${effort}'.`;
};

const checkCandidate = (path: string, candidate: Candidate): ReadonlyArray<Issue> => {
  const issues: Array<Issue> = [];
  const model = modelProblem(candidate.harness, candidate.model);

  if (model !== undefined) issues.push(error(`${path}.model`, model));

  if (candidate.effort !== undefined) {
    const effort = effortProblem(candidate.harness, candidate.effort);

    if (effort !== undefined) issues.push(error(`${path}.effort`, effort));
  }

  return issues;
};

const checkSeat = (path: string, seat: Seat): ReadonlyArray<Issue> => {
  if (seat.length === 0) return [error(path, 'A seat is a non-empty, ordered list of candidates.')];

  const issues = seat.flatMap((candidate, index) =>
    checkCandidate(`${path}[${index + 1}]`, candidate),
  );

  const harnesses = seat.map((candidate) => candidate.harness);

  const repeated = new Set(
    harnesses.filter((harness, index) => harnesses.indexOf(harness) !== index),
  );

  for (const harness of repeated) {
    issues.push(
      warning(path, `'${harness}' appears twice; only its first candidate can ever win.`),
    );
  }

  return issues;
};

/**
 * The checks decoded roles must pass: known roles, one seat for a non-panel
 * role, and every model and effort accepted by its harness.
 * @param roles - the decoded `mode.roles`
 * @returns every issue, errors and warnings
 */
export const check = (roles: Roles): ReadonlyArray<Issue> =>
  Object.entries(roles).flatMap(([role, seats]): ReadonlyArray<Issue> => {
    const path = `mode.roles.${role}`;

    if (!isRole(role)) return [error(path, `Unknown role. Roles are ${ROLES.join(', ')}.`)];

    if (seats.length === 0) return [error(path, 'A role is a non-empty list of seats.')];

    const seatCount =
      !isPanel(role) && seats.length > 1
        ? [error(path, `'${role}' is not a panel; it holds exactly one seat.`)]
        : [];

    return [
      ...seatCount,
      ...seats.flatMap((seat, index) => checkSeat(`${path}[${index + 1}]`, seat)),
    ];
  });

// ---------------------------------------------------------------------------
// Specs: `harness:model[:effort]`, the one-line form `set` reads and `show` prints
// ---------------------------------------------------------------------------

/** A parse that either succeeded or says why not. */
export type Parsed<A> =
  | { readonly ok: true; readonly value: A }
  | { readonly ok: false; readonly reason: string };

const parsed = <A>(value: A): Parsed<A> => ({ ok: true, value });

const refused = <A>(reason: string): Parsed<A> => ({ ok: false, reason });

/**
 * Parse one candidate spec, `harness:model[:effort]`. The effort is split off
 * only when the last segment is an effort word, so a model may contain `:`.
 * @param spec - such as `claude-code:opus:xhigh` or `opencode:openai/gpt-5.5`
 * @returns the candidate, or why it does not parse
 */
export const parseCandidate = (spec: string): Parsed<Candidate> => {
  const at = spec.indexOf(':');

  if (at <= 0) return refused(`'${spec}' is not harness:model[:effort].`);
  const harness = spec.slice(0, at);

  if (!isHarness(harness))
    return refused(`'${harness}' is not a harness (${HARNESSES.join(', ')}).`);
  const rest = spec.slice(at + 1);
  const last = rest.lastIndexOf(':');
  const tail = last === -1 ? '' : rest.slice(last + 1);

  if (last !== -1 && EFFORT_WORDS.has(tail)) {
    return parsed({ harness, model: rest.slice(0, last), effort: tail });
  }

  return rest.length === 0 ? refused(`'${spec}' has no model.`) : parsed({ harness, model: rest });
};

/**
 * Parse one seat spec: candidates in preference order, comma-separated.
 * @param spec - such as `claude-code:opus:xhigh,codex:gpt-5.5:high`
 * @returns the seat, or the first reason a candidate does not parse
 */
export const parseSeat = (spec: string): Parsed<Seat> => {
  const candidates: Array<Candidate> = [];

  for (const part of spec.split(',')) {
    const candidate = parseCandidate(part.trim());

    if (!candidate.ok) return refused(candidate.reason);
    candidates.push(candidate.value);
  }

  return parsed(candidates);
};

export const formatCandidate = (candidate: Candidate): string =>
  [
    candidate.harness,
    candidate.model,
    ...(candidate.effort === undefined ? [] : [candidate.effort]),
  ].join(':');

export const formatSeat = (seat: Seat): string => seat.map(formatCandidate).join(',');

/**
 * Replace one role's seats.
 * @param roles - the current roles
 * @param role - the role to set
 * @param seats - its seats, in order
 * @returns the new roles
 */
export const setRole = (roles: Roles, role: Role, seats: ReadonlyArray<Seat>): Roles => ({
  ...roles,
  [role]: seats,
});

/**
 * Remove one role, so it falls back to mf-mode's defaults.
 * @param roles - the current roles
 * @param role - the role to remove
 * @returns the new roles
 */
export const unsetRole = (roles: Roles, role: Role): Roles =>
  Object.fromEntries(Object.entries(roles).filter(([name]) => name !== role));

// ---------------------------------------------------------------------------
// Resolution
// ---------------------------------------------------------------------------

/** How one seat runs from the current harness. */
export type Run = 'native' | 'dispatch' | 'dropped';

export interface SkippedCandidate {
  readonly candidate: Candidate;
  readonly reason: string;
}

export interface ResolvedSeat {
  /** 1-based. */
  readonly seat: number;
  readonly run: Run;
  /** The winning candidate; absent when dropped or when the role is unset. */
  readonly candidate?: Candidate | undefined;
  /** Candidates passed over before the winner, with why. */
  readonly skipped: ReadonlyArray<SkippedCandidate>;
}

export interface Resolution {
  readonly role: Role;
  /** `set` in the config; `default` falls back to mf-mode's Subagents defaults. */
  readonly source: 'set' | 'default';
  readonly current: Harness;
  readonly seats: ReadonlyArray<ResolvedSeat>;
}

/**
 * Resolve every seat of a role from the current harness. The current harness
 * is always available; another is available when its CLI is installed.
 * @param roles - the verified roles
 * @param role - the role to resolve
 * @param current - the harness the caller runs in
 * @param installed - which harness CLIs are on `PATH`
 * @returns one resolved seat per configured seat, or one native default seat
 */
export const resolve = (
  roles: Roles,
  role: Role,
  current: Harness,
  installed: (harness: Harness) => boolean,
): Resolution => {
  const seats = roles[role];

  if (seats === undefined) {
    return { role, source: 'default', current, seats: [{ seat: 1, run: 'native', skipped: [] }] };
  }

  const resolved = seats.map((seat, index): ResolvedSeat => {
    const skipped: Array<SkippedCandidate> = [];

    for (const candidate of seat) {
      if (candidate.harness === current)
        return { seat: index + 1, run: 'native', candidate, skipped };

      if (installed(candidate.harness))
        return { seat: index + 1, run: 'dispatch', candidate, skipped };
      skipped.push({ candidate, reason: `${BINARIES[candidate.harness]} not installed` });
    }

    return { seat: index + 1, run: 'dropped', skipped };
  });

  return { role, source: 'set', current, seats: resolved };
};

// ---------------------------------------------------------------------------
// Current harness
// ---------------------------------------------------------------------------

/** Set by `mf mode dispatch` in the child, so a nested session knows its harness. */
export const HARNESS_ENV = 'MF_MODE_HARNESS';

/** Environment markers each harness sets for the commands it runs. */
const MARKERS: ReadonlyArray<readonly [Harness, ReadonlyArray<string>]> = [
  ['claude-code', ['CLAUDECODE']],
  [
    'codex',
    ['CODEX_THREAD_ID', 'CODEX_SANDBOX', 'CODEX_SANDBOX_NETWORK_DISABLED', 'CODEX_MANAGED_BY_NPM'],
  ],
  ['opencode', ['OPENCODE']],
  ['antigravity', ['ANTIGRAVITY_AGENT', 'ANTIGRAVITY_CONVERSATION_ID']],
];

/**
 * Detect the harness the caller runs in, from its environment. `MF_MODE_HARNESS`
 * wins; otherwise exactly one harness's markers must be present. Two sets of
 * markers (one harness started inside another by hand) is ambiguous.
 * @param env - the process environment
 * @returns the harness, or why it cannot be told
 */
export const detectHarness = (
  env: Readonly<Record<string, string | undefined>>,
): Parsed<Harness> => {
  const pinned = env[HARNESS_ENV] ?? '';

  if (pinned.length > 0) {
    return isHarness(pinned)
      ? parsed(pinned)
      : refused(`${HARNESS_ENV}='${pinned}' is not a harness.`);
  }

  const present = (key: string): boolean => (env[key] ?? '').length > 0;
  const found = MARKERS.flatMap(([harness, keys]) => (keys.some(present) ? [harness] : []));
  const [only] = found;

  if (found.length === 1 && only !== undefined) return parsed(only);

  return refused(
    found.length === 0
      ? 'Cannot tell which harness this is.'
      : `Ambiguous harness (${found.join(', ')}).`,
  );
};
