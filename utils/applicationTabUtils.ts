export type TabKey = 'Applied' | 'Allotted' | 'Holding' | 'Sold' | 'Not Allotted';

export const APPLICATION_TABS: { key: TabKey; label: string; flex: number }[] = [
  { key: 'Applied',      label: 'Applied',      flex: 1.0 },
  { key: 'Allotted',     label: 'Allotted',     flex: 1.1 },
  { key: 'Holding',      label: 'Holding',      flex: 1.0 },
  { key: 'Sold',         label: 'Sold',         flex: 0.75 },
  { key: 'Not Allotted', label: 'Not Allotted', flex: 1.45 },
];

export function isAppliedStatus(status: string): boolean {
  return status === 'Applied' || status === 'Mandate Approved';
}

export function isAllottedStatus(status: string): boolean {
  return status === 'Allotted' || status === 'Partially Allotted';
}

export function isNotAllottedStatus(status: string): boolean {
  return status === 'Not Allotted' || status === 'Cancelled';
}

/**
 * Resolves the initial Applications tab using the fallback cascade:
 * Applied -> Allotted -> Holding -> Sold (with Applied when portfolio has zero records).
 */
export function getDefaultApplicationsTab(
  applications: ReadonlyArray<{ status: string }>
): TabKey {
  if (applications.length === 0) return 'Applied';
  if (applications.some((a) => isAppliedStatus(a.status))) return 'Applied';
  if (applications.some((a) => isAllottedStatus(a.status))) return 'Allotted';
  if (applications.some((a) => a.status === 'Holding')) return 'Holding';
  return 'Sold';
}
