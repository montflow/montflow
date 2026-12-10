/** The checks `mf wiki verify` runs, by the name a finding reports. */
export const CHECKS = ['index', 'index-links', 'relative-links', 'forbidden-sections'] as const;

export type Check = (typeof CHECKS)[number];

/** One failed check on one wiki page. `file` is repo-relative. */
export interface Finding {
  readonly file: string;
  readonly check: Check;
  readonly message: string;
}
