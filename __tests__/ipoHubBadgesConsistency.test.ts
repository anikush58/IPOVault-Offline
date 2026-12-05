/**
 * Regression Tests: Shared IPO Hub Badge/Status Style Consistency
 * across IPO Hub, Direct Bid (apply-ipo), Bulk Apply, and IPO Details.
 */

import assert from 'assert';
import fs from 'fs';
import path from 'path';

const badgesSrc = fs.readFileSync(path.resolve(__dirname, '../components/ipo/IpoBadges.tsx'), 'utf8');
const applyIpoSrc = fs.readFileSync(path.resolve(__dirname, '../app/apply-ipo.tsx'), 'utf8');
const bulkApplySrc = fs.readFileSync(path.resolve(__dirname, '../app/bulk-apply.tsx'), 'utf8');
const ipoDetailsSrc = fs.readFileSync(path.resolve(__dirname, '../components/ipo/IPODetailsLayout.tsx'), 'utf8');
const ipoHubSrc = fs.readFileSync(path.resolve(__dirname, '../app/new-ipos.tsx'), 'utf8');
const allotmentCheckerSrc = fs.readFileSync(path.resolve(__dirname, '../app/allotment-checker.tsx'), 'utf8');

// 1. Shared IpoBadges uses exact IPO Hub solid pill colors & white bold text
assert(
  badgesSrc.includes("'#EC4899'") &&
    badgesSrc.includes("'#4F46E5'") &&
    badgesSrc.includes("'#10B981'") &&
    badgesSrc.includes("'#F59E0B'") &&
    badgesSrc.includes("color: '#FFFFFF'"),
  'IpoBadges must match IPO Hub solid segment/status colors and white text'
);

assert(
  ipoHubSrc.includes("'#EC4899'") &&
    ipoHubSrc.includes("'#4F46E5'") &&
    ipoHubSrc.includes("'#10B981'") &&
    ipoHubSrc.includes("'#F59E0B'"),
  'IPO Hub defines the canonical segment and status badge palette'
);

// 2. Direct Bid (apply-ipo) renders <IpoSegmentBadge /> without status badge/Change IPO; Bulk Apply renders <IpoBadgesRow />; IPO Details uses shared badges
assert(
  applyIpoSrc.includes('<IpoSegmentBadge') &&
    !applyIpoSrc.includes('<IpoStatusBadge') &&
    !applyIpoSrc.includes('<IpoBadgesRow'),
  'app/apply-ipo.tsx must use IpoSegmentBadge without IPO status badge'
);
assert(!applyIpoSrc.includes('statusBadgeLive'), 'app/apply-ipo.tsx must not use legacy pastel statusBadgeLive pill');

assert(bulkApplySrc.includes('<IpoBadgesRow'), 'app/bulk-apply.tsx must use IpoBadgesRow');

assert(
  ipoDetailsSrc.includes('<IpoStatusBadge') && ipoDetailsSrc.includes('<IpoSegmentBadge'),
  'components/ipo/IPODetailsLayout.tsx must use IpoSegmentBadge and IpoStatusBadge'
);
assert(!ipoDetailsSrc.includes('styles.badgePill'), 'components/ipo/IPODetailsLayout.tsx must remove mismatched legacy badgePill styles');

// 3. Allotment Checker matches IPO Hub segment badge and avoids duplicate header/eyebrow text
assert(allotmentCheckerSrc.includes('<IpoSegmentBadge'), 'app/allotment-checker.tsx must use shared IpoSegmentBadge');
assert(!allotmentCheckerSrc.includes('infoTypePill'), 'app/allotment-checker.tsx must not use legacy green infoTypePill');
assert(!allotmentCheckerSrc.includes('IPO ALLOTMENT STATUS'), 'app/allotment-checker.tsx removes redundant eyebrow text');
assert(
  allotmentCheckerSrc.includes('compactSegmentBadge') &&
    allotmentCheckerSrc.includes('selectedIpo ? (') &&
    allotmentCheckerSrc.includes('accessibilityLabel="Switch IPO"'),
  'app/allotment-checker.tsx places Switch IPO icon in header after eye icon and scales compact segment badge beside logo'
);

const switchIpoBlockMatch = allotmentCheckerSrc.match(
  /const handleSwitchIpo = useCallback\(([\s\S]*?)\}, \[/
);
assert(
  Boolean(switchIpoBlockMatch) &&
    switchIpoBlockMatch![1].includes('setShowIpoPicker(true)') &&
    !switchIpoBlockMatch![1].includes('setSelectedIpoId(null)'),
  'handleSwitchIpo must open IPO picker over the active result page without clearing selectedIpoId'
);

console.log('✓ ALL IPO HUB BADGE CONSISTENCY CHECKS PASSED');
