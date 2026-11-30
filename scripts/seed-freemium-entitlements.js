/**
 * Script: Seed & Verify Firestore `app_config/freemium_entitlements`
 *
 * Project: getipovault1
 * Collection: app_config
 * Document: freemium_entitlements
 *
 * Usage:
 *   1. Using Firebase CLI token:
 *      node scripts/seed-freemium-entitlements.js --token <ACCESS_TOKEN>
 *
 *   2. Using Service Account Key:
 *      GOOGLE_APPLICATION_CREDENTIALS=/path/to/key.json node scripts/seed-freemium-entitlements.js
 *
 *   3. Verify Only (Read via REST API):
 *      node scripts/seed-freemium-entitlements.js --verify-only
 */

const https = require('https');
const fs = require('fs');
const path = require('path');

const PROJECT_ID = 'getipovault1';
const API_KEY = 'AIzaSyCI_TIJyybMpBnywMDUeE56TQSyf5mgPWY';
const COLLECTION = 'app_config';
const DOCUMENT_ID = 'freemium_entitlements';

const EXPECTED_ENTITLEMENTS = {
  maxFreeAccounts: 2,
  maxFreeTrackedApps: 3,
  allowBulkAllotment: false,
  allowAdvancedAnalytics: false,
  adsEnabled: true,
  interstitialMinSessions: 2,
  interstitialCooldownMs: 720000,
  maxInterstitialsPerDay: 2,
  bonusApplicationSlotExpiryHours: 24,
  launchProEnabled: false,
  launchProLabel: 'Early Access • Pro Unlocked',
  billingEnabledInLatestRelease: false,
  playStoreUrl: 'https://play.google.com/store/apps/details?id=com.ipovault.app',
  version: '1.0.0',
};

function formatFirestoreFields(obj) {
  const fields = {};
  for (const [key, value] of Object.entries(obj)) {
    if (typeof value === 'boolean') {
      fields[key] = { booleanValue: value };
    } else if (typeof value === 'number') {
      fields[key] = { integerValue: String(Math.floor(value)) };
    } else if (typeof value === 'string') {
      fields[key] = { stringValue: value };
    }
  }
  fields.updatedAt = { stringValue: new Date().toISOString() };
  return { fields };
}

function parseFirestoreFields(fields) {
  const result = {};
  for (const [key, valObj] of Object.entries(fields || {})) {
    if ('booleanValue' in valObj) {
      result[key] = valObj.booleanValue;
    } else if ('integerValue' in valObj) {
      result[key] = parseInt(valObj.integerValue, 10);
    } else if ('doubleValue' in valObj) {
      result[key] = parseFloat(valObj.doubleValue);
    } else if ('stringValue' in valObj) {
      result[key] = valObj.stringValue;
    } else {
      result[key] = valObj;
    }
  }
  return result;
}

function httpsRequest(options, body) {
  return new Promise((resolve, reject) => {
    const req = https.request(options, (res) => {
      let data = '';
      res.on('data', (chunk) => (data += chunk));
      res.on('end', () => {
        try {
          const parsed = JSON.parse(data);
          resolve({ status: res.statusCode, data: parsed });
        } catch {
          resolve({ status: res.statusCode, raw: data });
        }
      });
    });
    req.on('error', reject);
    if (body) req.write(typeof body === 'string' ? body : JSON.stringify(body));
    req.end();
  });
}

async function verifyDocument() {
  console.log(`\n--- Reading Firestore Document: ${COLLECTION}/${DOCUMENT_ID} ---`);
  const endpoint = `/v1/projects/${PROJECT_ID}/databases/(default)/documents/${COLLECTION}/${DOCUMENT_ID}?key=${API_KEY}`;
  
  const res = await httpsRequest({
    hostname: 'firestore.googleapis.com',
    path: endpoint,
    method: 'GET',
    headers: { 'Content-Type': 'application/json' },
  });

  if (res.status === 200 && res.data?.fields) {
    const parsed = parseFirestoreFields(res.data.fields);
    console.log('✓ Document successfully retrieved:');
    console.log(JSON.stringify(parsed, null, 2));

    console.log('\n--- Field-by-Field Validation ---');
    for (const [k, expectedVal] of Object.entries(EXPECTED_ENTITLEMENTS)) {
      const actualVal = parsed[k];
      const match = actualVal === expectedVal;
      console.log(`  • ${k}: expected ${JSON.stringify(expectedVal)} (${typeof expectedVal}), got ${JSON.stringify(actualVal)} (${typeof actualVal}) -> ${match ? '✓ MATCH' : '❌ MISMATCH'}`);
    }
    return true;
  } else if (res.status === 403) {
    console.log(`❌ HTTP 403: Permission Denied (${res.data?.error?.message || 'Check firestore.rules'})`);
    console.log('   Ensure "match /app_config/freemium_entitlements { allow read: if true; }" is deployed to getipovault1.');
    return false;
  } else if (res.status === 404) {
    console.log(`ℹ️ HTTP 404: Document does not exist yet at ${COLLECTION}/${DOCUMENT_ID}.`);
    return false;
  } else {
    console.log(`❌ HTTP ${res.status}:`, res.data || res.raw);
    return false;
  }
}

async function upsertDocument(authToken) {
  console.log(`\n--- Upserting Firestore Document: ${COLLECTION}/${DOCUMENT_ID} on ${PROJECT_ID} ---`);
  const payload = formatFirestoreFields(EXPECTED_ENTITLEMENTS);
  const endpoint = `/v1/projects/${PROJECT_ID}/databases/(default)/documents/${COLLECTION}/${DOCUMENT_ID}`;

  const headers = {
    'Content-Type': 'application/json',
  };
  if (authToken) {
    headers['Authorization'] = `Bearer ${authToken}`;
  }

  const res = await httpsRequest(
    {
      hostname: 'firestore.googleapis.com',
      path: endpoint,
      method: 'PATCH',
      headers,
    },
    payload,
  );

  if (res.status === 200) {
    console.log('✓ Successfully upserted document:');
    console.log(JSON.stringify(parseFirestoreFields(res.data.fields), null, 2));
    return true;
  } else {
    console.log(`❌ Upsert failed with HTTP ${res.status}:`, res.data || res.raw);
    return false;
  }
}

async function main() {
  const args = process.argv.slice(2);
  const tokenIdx = args.indexOf('--token');
  const token = tokenIdx !== -1 ? args[tokenIdx + 1] : process.env.FIREBASE_TOKEN || process.env.GCLOUD_TOKEN;

  if (args.includes('--verify-only')) {
    await verifyDocument();
    return;
  }

  if (token) {
    const success = await upsertDocument(token);
    if (success) {
      await verifyDocument();
    }
  } else {
    console.log('======================================================================');
    console.log('FIRESTORE SEEDING & DEPLOYMENT INSTRUCTIONS FOR PROJECT: getipovault1');
    console.log('======================================================================');
    console.log('\nFirebase CLI is not currently authenticated on this machine.');
    console.log('To authenticate and deploy in one step, please run:\n');
    console.log('  1. Authenticate with Firebase CLI:');
    console.log('     npx firebase-tools login\n');
    console.log('  2. Deploy the read-only security rule:');
    console.log('     npx firebase-tools deploy --only firestore:rules --project getipovault1\n');
    console.log('  3. Seed the document:');
    console.log('     node scripts/seed-freemium-entitlements.js --token $(gcloud auth print-access-token)\n');
    console.log('     (Or upsert via Firebase Console Firestore Web UI using the exact values below)\n');
    console.log('--- Target Document Schema (`app_config/freemium_entitlements`) ---');
    console.log(JSON.stringify(EXPECTED_ENTITLEMENTS, null, 2));
    console.log('\n--- Current Status ---');
    await verifyDocument();
  }
}

main().catch(console.error);
