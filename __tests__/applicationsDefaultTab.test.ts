import assert from 'assert';
import fs from 'fs';
import path from 'path';
import { getDefaultApplicationsTab } from '../utils/applicationTabUtils';

// 1. Empty portfolio falls back cleanly to Applied
assert.strictEqual(getDefaultApplicationsTab([]), 'Applied');

// 2. Any Applied -> Applied (Mandate Approved detached)
assert.strictEqual(
  getDefaultApplicationsTab([
    { status: 'Allotted' },
    { status: 'Applied' },
    { status: 'Holding' },
  ]),
  'Applied'
);
assert.strictEqual(
  getDefaultApplicationsTab([{ status: 'Mandate Approved' }, { status: 'Sold' }]),
  'Sold'
);

// 3. No Applied, any Allotted or Partially Allotted -> Allotted
assert.strictEqual(
  getDefaultApplicationsTab([{ status: 'Allotted' }, { status: 'Holding' }, { status: 'Sold' }]),
  'Allotted'
);
assert.strictEqual(
  getDefaultApplicationsTab([{ status: 'Partially Allotted' }, { status: 'Sold' }]),
  'Allotted'
);

// 4. No Applied, no Allotted, any Holding -> Holding
assert.strictEqual(
  getDefaultApplicationsTab([{ status: 'Holding' }, { status: 'Sold' }]),
  'Holding'
);

// 5. No Applied, no Allotted, no Holding -> Sold
assert.strictEqual(getDefaultApplicationsTab([{ status: 'Sold' }]), 'Sold');
assert.strictEqual(getDefaultApplicationsTab([{ status: 'Not Allotted' }]), 'Sold');

// 6. Both Applications screens use the shared default-tab cascade helper
const tabAppsSrc = fs.readFileSync(
  path.resolve(__dirname, '../app/(tabs)/applications.tsx'),
  'utf8'
);
const stackAppsSrc = fs.readFileSync(
  path.resolve(__dirname, '../app/applications.tsx'),
  'utf8'
);
assert(
  tabAppsSrc.includes('getDefaultApplicationsTab(applications)'),
  'app/(tabs)/applications.tsx must use getDefaultApplicationsTab'
);
assert(
  stackAppsSrc.includes('getDefaultApplicationsTab(applications)'),
  'app/applications.tsx must use getDefaultApplicationsTab'
);

// 7. Mandate Approved status & bulk action option are completely detached across UI
const uiFilesWithoutMandate = [
  '../app/(tabs)/applications.tsx',
  '../app/applications.tsx',
  '../app/(tabs)/bids.tsx',
  '../components/UpdateApplicationModal.tsx',
  '../components/StatusBadge.tsx',
  '../components/ApplicationCard.tsx',
];
for (const relPath of uiFilesWithoutMandate) {
  const src = fs.readFileSync(path.resolve(__dirname, relPath), 'utf8');
  assert(
    !src.includes('Mandate Approved'),
    `${relPath} must not contain Mandate Approved logic`
  );
}
assert(
  !tabAppsSrc.includes('>Mandate<') && !stackAppsSrc.includes('>Mandate<'),
  'Bulk selection action bars in Applications must not include Mandate button'
);
