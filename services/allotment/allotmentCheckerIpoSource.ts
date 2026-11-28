import { resolveIpoLotSize } from '../../utils/ipoCategoryUtils';
import { getResolvedLogoUrl } from '../../utils/formatters';
import { BackendIpo } from '../../types/backend-ipo';
import { normalizeLifecycleStatus } from '../ipo/statusNormalizer';
import { isValidRegistrarName } from './registrarConfig';

export interface AllotmentCheckerIpoItem {
  id: string; // Canonical Backend UUID
  symbol: string;
  company_name: string;
  ipo_name: string;
  status: string;
  registrar: string;
  allotment_date: string;
  issue_type: string;
  lot_size: number;
  buy_price: number;
  logo_url?: string;
}

/**
 * Extracts a canonical non-placeholder registrar string from a BackendIpo.
 */
export function extractCheckerRegistrar(b: BackendIpo): string {
  if (!b) return '';
  const candidates = [
    b.allotmentConfig?.registrar,
    b.allotment?.registrar,
    b.registrar,
    b.participants?.find((p) => p.role === 'REGISTRAR' && isValidRegistrarName(p.name))?.name,
  ];
  for (const candidate of candidates) {
    if (isValidRegistrarName(candidate)) {
      return candidate!.trim();
    }
  }
  return '';
}

export function hasValidCheckerRegistrar(b: BackendIpo): boolean {
  return extractCheckerRegistrar(b).length > 0;
}

/**
 * Filter predicate to determine if an IPO is eligible for allotment checking.
 * STRICT REQUIREMENT: Only IPOs whose status is one of:
 * - Allotment Out (ALLOTMENT_OUT, ALLOTMENT_COMPLETED, ALLOTMENT, ALLOTTED, ALLOTTED_AVAILABLE)
 * - Listed (LISTED)
 *
 * Excludes:
 * - Closed (where allotment is not out yet)
 * - Upcoming
 * - Open / Active / Live / Closing Today / Bidding
 * - Draft / Archived / Deleted / Withdrawn / Cancelled
 */
export function isBackendIpoAllotmentEligible(b: BackendIpo): boolean {
  if (!b || !b.id) return false;
  const rawStatus = (b.status || '').trim();
  const clean = rawStatus.toUpperCase().replace(/[\s-]+/g, '_');

  if (['DRAFT', 'ARCHIVED', 'DELETED', 'CANCELLED', 'WITHDRAWN', ''].includes(clean)) return false;

  // Ineligible statuses: CLOSED, ALLOTMENT_PENDING, LISTING_PENDING, OPEN, UPCOMING, LIVE, etc.
  if (
    clean === 'CLOSED' ||
    clean === 'ALLOTMENT_PENDING' ||
    clean === 'ALLOTTED_PENDING' ||
    clean === 'PENDING_ALLOTMENT' ||
    clean === 'LISTING_PENDING' ||
    clean === 'LISTING_UPCOMING' ||
    clean === 'OPEN' ||
    clean === 'CLOSING_TODAY' ||
    clean === 'UPCOMING' ||
    clean === 'LIVE' ||
    clean === 'ACTIVE' ||
    clean === 'BIDDING'
  ) {
    return false;
  }

  // Eligible statuses: ALLOTMENT OUT (including ALLOTMENT_COMPLETED, ALLOTTED) and LISTED
  const isAllotmentOut =
    clean === 'ALLOTMENT_COMPLETED' ||
    clean === 'ALLOTMENT_OUT' ||
    clean === 'ALLOTMENT' ||
    clean === 'ALLOTTED' ||
    clean === 'ALLOTTED_AVAILABLE';
  const isListed = clean === 'LISTED';

  if (isAllotmentOut || isListed) return true;

  const normalized = normalizeLifecycleStatus(rawStatus);
  return normalized === 'ALLOTTED_AVAILABLE' || normalized === 'LISTED';
}

/**
 * Normalizes a BackendIpo into the view model structure for the Allotment Checker screen.
 */
export function normalizeBackendIpoForChecker(b: BackendIpo): AllotmentCheckerIpoItem {
  const companyName = b.company?.displayName || b.companyName || b.symbol || 'IPO';
  const registrar = extractCheckerRegistrar(b);
  const allotmentDate =
    b.allotmentDate ||
    b.lifecycle?.basisOfAllotmentDate ||
    b.allotmentConfig?.expectedDate ||
    b.allotment?.expectedDate ||
    b.closeDate ||
    'TBD';
  const issueType = b.marketSegment === 'SME' ? 'SME' : 'Mainboard';
  const lotSize = resolveIpoLotSize(b);
  const buyPrice = b.priceBandHigh ?? b.issuePriceInr ?? b.priceBandLow ?? 0;
  const rawLogo =
    b.company?.logoUrl ||
    b.logoUrl ||
    (b as any).logo_url ||
    (b as any).companyLogo ||
    '';
  const logoUrl = getResolvedLogoUrl(rawLogo) || rawLogo;

  return {
    id: b.id,
    symbol: b.symbol || '',
    company_name: companyName,
    ipo_name: companyName,
    status: (b.status || '').toUpperCase(),
    registrar,
    allotment_date: allotmentDate,
    issue_type: issueType,
    lot_size: lotSize,
    buy_price: buyPrice,
    logo_url: logoUrl,
  };
}

/**
 * Extracts a numeric timestamp from candidate offering date fields for sorting allotment IPOs.
 * Never falls back to updatedAt/createdAt so dateless historical records do not sort as recent.
 */
export function parseAllotmentSortTimestamp(b: BackendIpo): number {
  if (!b) return 0;
  const dateCandidates = [
    b.allotmentDate,
    b.lifecycle?.basisOfAllotmentDate,
    b.allotmentConfig?.expectedDate,
    b.allotment?.expectedDate,
    b.closeDate,
    b.lifecycle?.closeDate,
    b.listingDate,
    b.lifecycle?.listingDate,
  ];

  for (const d of dateCandidates) {
    if (d && typeof d === 'string') {
      const trimmed = d.trim();
      if (trimmed !== '' && trimmed.toUpperCase() !== 'TBD') {
        const parsed = Date.parse(trimmed);
        if (!isNaN(parsed) && parsed > 0) {
          return parsed;
        }
      }
    }
  }
  return 0;
}

/**
 * Sorts backend IPOs so that newly allotment out IPOs appear at the top,
 * followed by recently closed IPOs, and older IPOs appear at the bottom.
 */
export function sortCheckerIposByAllotmentRecency(ipos: BackendIpo[]): BackendIpo[] {
  return [...ipos].sort((a, b) => {
    const timeA = parseAllotmentSortTimestamp(a);
    const timeB = parseAllotmentSortTimestamp(b);

    if (timeA !== timeB) {
      return timeB - timeA; // Descending: newest date first
    }

    // Secondary priority: Allotment Out status before Closed, and Closed before Listed
    const getStatusWeight = (status: string) => {
      const s = (status || '').toUpperCase();
      if (s.includes('ALLOT')) return 3;
      if (s.includes('CLOSED') || s.includes('PENDING')) return 2;
      if (s.includes('LISTED')) return 1;
      return 0;
    };

    const weightA = getStatusWeight(a.status || '');
    const weightB = getStatusWeight(b.status || '');
    if (weightA !== weightB) {
      return weightB - weightA;
    }

    // Tertiary: alphabetical by company name / symbol
    const nameA = a.company?.displayName || a.companyName || a.symbol || '';
    const nameB = b.company?.displayName || b.companyName || b.symbol || '';
    return nameA.localeCompare(nameB);
  });
}

/**
 * Extracts the latest activity date timestamp from real offering date fields.
 * Considers listingDate, allotmentDate, expectedDate, and closeDate only.
 * Never falls back to updatedAt or createdAt.
 */
export function getLatestIpoActivityTimestamp(b: BackendIpo): number {
  if (!b) return 0;
  const candidateDates = [
    b.listingDate,
    b.lifecycle?.listingDate,
    b.allotmentDate,
    b.lifecycle?.basisOfAllotmentDate,
    b.allotmentConfig?.expectedDate,
    b.allotment?.expectedDate,
    b.closeDate,
    b.lifecycle?.closeDate,
  ];

  let maxTs = 0;

  for (const d of candidateDates) {
    if (d && typeof d === 'string') {
      const trimmed = d.trim();
      if (trimmed !== '' && trimmed.toUpperCase() !== 'TBD') {
        const parsed = Date.parse(trimmed);
        if (!isNaN(parsed) && parsed > 0 && parsed > maxTs) {
          maxTs = parsed;
        }
      }
    }
  }

  return maxTs;
}

/**
 * Checks whether an IPO has real offering date activity within the last `days` days (or in the future).
 * Dateless IPOs (ts <= 0) or IPOs older than `days` days return false.
 */
export function isIpoWithinDays(b: BackendIpo, days: number, now = Date.now()): boolean {
  if (!b) return false;
  const ts = getLatestIpoActivityTimestamp(b);
  if (ts <= 0) return false;
  const windowMs = days * 24 * 60 * 60 * 1000;
  return ts >= now - windowMs;
}

/**
 * Checks whether an IPO has real offering date activity within the last 10 days (or in the future).
 */
export function isIpoWithin10Days(b: BackendIpo, now = Date.now()): boolean {
  return isIpoWithinDays(b, 10, now);
}

/**
 * Checks whether an IPO has real offering date activity within the last 30 days (or in the future).
 * Dateless IPOs (ts <= 0) or IPOs older than 30 days return false.
 */
export function isIpoWithin30Days(b: BackendIpo, now = Date.now()): boolean {
  return isIpoWithinDays(b, 30, now);
}

function normalizeCheckerCompanyKey(b: BackendIpo): string {
  const rawName = b.company?.displayName || b.company?.legalName || b.companyName || b.symbol || b.id;
  const cleanName = rawName
    .toLowerCase()
    .replace(/\b(limited|ltd|private|pvt|ipo|sme|mainboard|eq|shares)\b/gi, '')
    .replace(/[^a-z0-9]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  const segment = (b.marketSegment || 'MAINBOARD').toUpperCase();
  return `${cleanName || b.id}:${segment}`;
}

function scoreCheckerIpoCandidate(b: BackendIpo): number {
  let score = 0;
  if (hasValidCheckerRegistrar(b)) score += 8;
  if (getLatestIpoActivityTimestamp(b) > 0) score += 4;
  const upperStatus = (b.status || '').toUpperCase();
  if (upperStatus.includes('ALLOTMENT')) score += 2;
  if (b.allotmentConfig?.registrarIpoCode || b.allotment?.registrarIpoCode) score += 1;
  return score;
}

/**
 * Deduplicates BackendIpo items by normalized company name + marketSegment,
 * preferring records that have a valid registrar and offering dates.
 */
export function deduplicateCheckerIpos(ipos: BackendIpo[]): BackendIpo[] {
  const bestByKey = new Map<string, BackendIpo>();
  for (const item of ipos) {
    if (!item || !item.id) continue;
    const key = normalizeCheckerCompanyKey(item);
    const existing = bestByKey.get(key);
    if (!existing) {
      bestByKey.set(key, item);
      continue;
    }
    const existingScore = scoreCheckerIpoCandidate(existing);
    const candidateScore = scoreCheckerIpoCandidate(item);
    if (
      candidateScore > existingScore ||
      (candidateScore === existingScore &&
        getLatestIpoActivityTimestamp(item) > getLatestIpoActivityTimestamp(existing))
    ) {
      bestByKey.set(key, item);
    }
  }
  return Array.from(bestByKey.values());
}

/**
 * End-to-end Allotment Checker picker filter + deduplication + sort pipeline.
 * Includes all eligible Allotment Out IPOs plus the latest `maxListedCount` (default: 15) Listed IPOs
 * that have real offering dates and a valid registrar, deduplicated and sorted by recency.
 */
export function filterAndSortCheckerIpos(
  ipos: BackendIpo[],
  options: { now?: number; maxListedCount?: number; fromAllotmentOutEndpoint?: boolean } = {},
): BackendIpo[] {
  const maxListedCount = options.maxListedCount ?? 15;

  const isAllotmentOutRecord = (b: BackendIpo): boolean => {
    const upperStatus = (b.status || '').toUpperCase().replace(/[\s-]+/g, '_');
    return (
      upperStatus === 'ALLOTMENT_COMPLETED' ||
      upperStatus === 'ALLOTMENT_OUT' ||
      upperStatus === 'ALLOTMENT' ||
      upperStatus === 'ALLOTTED' ||
      upperStatus === 'ALLOTTED_AVAILABLE'
    );
  };

  const eligible = (ipos || []).filter((b) => {
    if (!isBackendIpoAllotmentEligible(b)) return false;
    if (!hasValidCheckerRegistrar(b)) return false;
    if (isAllotmentOutRecord(b)) {
      return (
        getLatestIpoActivityTimestamp(b) > 0 ||
        Boolean((b as any).allotmentResultAvailableAt)
      );
    }
    // Listed IPOs must have real offering date metadata (never dateless shells)
    return getLatestIpoActivityTimestamp(b) > 0;
  });

  const deduplicated = deduplicateCheckerIpos(eligible);
  const allotmentOutGroup = sortCheckerIposByAllotmentRecency(
    deduplicated.filter(isAllotmentOutRecord),
  );
  const listedGroup = sortCheckerIposByAllotmentRecency(
    deduplicated.filter((b) => !isAllotmentOutRecord(b)),
  ).slice(0, maxListedCount);

  return sortCheckerIposByAllotmentRecency([...allotmentOutGroup, ...listedGroup]);
}
