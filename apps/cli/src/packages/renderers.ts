import { Schema } from 'effect';
import type { DomainInstallInfo, MutationResult, PackagesStatus } from './engines.ts';

const encodeJson = Schema.encodeSync(Schema.fromJsonString(Schema.Unknown, { space: 2 }));

const formatDomainRow = (entry: DomainInstallInfo): string => {
  const status = entry.installed
    ? `installed (${entry.version ?? 'unknown'}${entry.scope === undefined ? '' : `, ${entry.scope}`})`
    : 'not installed';

  return `${entry.id.padEnd(15)} ${entry.packageName.padEnd(25)} ${status}`;
};

export const list = (domains: ReadonlyArray<DomainInstallInfo>, json = false): string => {
  if (json) return encodeJson(domains);

  return domains.map(formatDomainRow).join('\n');
};

export const status = (report: PackagesStatus, json = false): string => {
  if (json) return encodeJson(report);

  const lines = [
    `package-manager  ${report.packageManager}`,
    `scope            ${report.scope}`,
    `installed        ${report.installedCount}/${report.totalCount}`,
    '',
    ...report.domains.map(formatDomainRow),
  ];

  return lines.join('\n');
};

export const mutated = (result: MutationResult): string => {
  const verb = result.action === 'install' ? 'Installed' : 'Removed';

  return `${verb} ${result.packages.join(', ')} (${result.packageManager}, ${result.scope}).`;
};
