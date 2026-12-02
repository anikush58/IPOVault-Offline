# Allotment Checker — Current Implementation Reference

> **Scope:** Documents the current end-to-end allotment checking architecture across the React Native client (`IPOVault-Offline`) and NestJS backend (`IPOVault-Backend`, from codebase audit).

---

## 1. End-to-End Architecture

```mermaid
flowchart TD
    A["User Selects IPO in Allotment Checker"] --> B{"Eligible IPO Status?<br/>Allotment Out / Listed"}
    B -- No --> M1["Open Official Registrar Portal<br/>(expo-web-browser)"]
    B -- Yes --> C{"Registrar Support Level"}
    C -- MANUAL_ONLY --> M1
    C -- "HYBRID (Bigshare)" --> D["Client GET bigshareonline.com/ipo_allotment.html<br/>detectBigshareCaptcha()"]
    D -- "CAPTCHA Present / Error" --> M1
    D -- "No CAPTCHA" --> E["Check Bulk Gate & Sync Local PANs"]
    C -- AUTOMATED --> E

    E --> F["POST /api/v1/user/pans/sync<br/>AES-256-GCM + HMAC-SHA-256"]
    F --> G["POST /api/v1/allotment/jobs<br/>Create QUEUED Job + Masked Items"]
    G --> H["Backend In-Memory Promise Pool<br/>AllotmentJobService.processJob()"]
    H --> I["Direct HTTPS fetch() to Registrar Adapters<br/>KFin / MUFG / Bigshare / Maashitla / Skyline / Purva"]
    I --> J["Update PostgreSQL Job & Items<br/>Notify NotificationOrchestratorService"]

    G --> K["Client Poll Loop Every 2000ms<br/>GET /api/v1/allotment/jobs/:id"]
    K --> J
    K --> L["Match maskedId & Category Results<br/>Save to SQLite ipo_allotments & ipo_applications"]
    L --> N["Local Notification + AllotmentSuccessModal"]
```

---

## 2. Mobile Client Flow (`IPOVault-Offline`)

### 2.1 IPO Eligibility & Registrar Routing
- **IPO Filtering ([allotmentCheckerIpoSource.ts](file:///Users/ak/Projects/IPOVault/IPOVault-Offline/services/allotment/allotmentCheckerIpoSource.ts#L24-L94)):**
  - Pulls backend IPOs from `/api/v1/ipos/allotment-out` and `/api/v1/ipos`.
  - `isBackendIpoAllotmentEligible` admits only `ALLOTMENT_OUT`, `ALLOTMENT_COMPLETED`, `ALLOTMENT`, `ALLOTTED`, `ALLOTTED_AVAILABLE`, and `LISTED`.
  - `extractCheckerRegistrar` extracts registrar from `allotmentConfig.registrar`, `allotment.registrar`, `registrar`, or `participants` (`REGISTRAR`).
- **Registrar Routing ([registrarConfig.ts](file:///Users/ak/Projects/IPOVault/IPOVault-Offline/services/allotment/registrarConfig.ts#L8-L378), [allotment-checker.tsx](file:///Users/ak/Projects/IPOVault/IPOVault-Offline/app/allotment-checker.tsx#L2622-L2720)):**
  - `AUTOMATED`: MUFG (`MUFG_INTIME` / Link Intime), KFin Technologies, Maashitla Securities, Skyline Financial Services, Purva Sharegistry.
  - `HYBRID` (Bigshare Services): Client probes `https://www.bigshareonline.com/ipo_allotment.html` via `checkBigshareCaptchaPresence()` + `detectBigshareCaptcha()`. Opens `expo-web-browser` if CAPTCHA is found or probe fails; otherwise proceeds to automated check.
  - `MANUAL_ONLY`: Cameo, Integrated Registry, MAS Services, Mudra, Alankit — opens portal in `expo-web-browser`.

### 2.2 Auth, Base URL & Entitlement Gate
- **Base URL ([apiConfig.ts](file:///Users/ak/Projects/IPOVault/IPOVault-Offline/constants/apiConfig.ts#L29-L70)):** Resolves `EXPO_PUBLIC_API_URL`, Expo Go host LAN IP (`http://<lanIp>:3000`), or production fallback `https://api.getipovault.in`.
- **Auth & HTTP Client ([ApiClient.ts](file:///Users/ak/Projects/IPOVault/IPOVault-Offline/services/api/ApiClient.ts#L55-L62), [AllotmentApiService.ts](file:///Users/ak/Projects/IPOVault/IPOVault-Offline/services/allotment/AllotmentApiService.ts#L63-L190)):** 15,000ms default timeout (`2500ms` for availability probe) with Firebase ID token `Authorization: Bearer <token>`.
- **Bulk Entitlement Gate ([allotment-checker.tsx](file:///Users/ak/Projects/IPOVault/IPOVault-Offline/app/allotment-checker.tsx#L2402-L2413)):** Single-account checks run freely; checking 2+ active (non-archived) local PANs invokes `openGate('BULK_ALLOTMENT', ...)` unless Pro or rewarded-ad unlocked.

### 2.3 PAN Sync, Job Execution & Polling
1. **PAN Sync ([PanSyncService.ts](file:///Users/ak/Projects/IPOVault/IPOVault-Offline/services/allotment/PanSyncService.ts#L27-L60)):** Filters active 10-character PANs from local SQLite `users_table` and sends `POST /api/v1/user/pans/sync`.
2. **Job Creation ([allotment-checker.tsx](file:///Users/ak/Projects/IPOVault/IPOVault-Offline/app/allotment-checker.tsx#L2458-L2528)):** Validates canonical backend UUID and calls `POST /api/v1/allotment/jobs` with `{ ipoId }`.
3. **Polling Loop (`startPollingJob` in [allotment-checker.tsx](file:///Users/ak/Projects/IPOVault/IPOVault-Offline/app/allotment-checker.tsx#L2287-L2368)):**
   - Calls `GET /api/v1/allotment/jobs/:id` immediately and then every **`2000ms`** until terminal status (`COMPLETED`, `COMPLETED_WITH_ERRORS`, `FAILED`, or `CANCELLED`).
   - Ignores transient `AbortError`/timeout cancellations so transient drops don't kill polling.

### 2.4 Local Persistence & UI Notifications
- **Matching & Category Derivation ([allotment-checker.tsx](file:///Users/ak/Projects/IPOVault/IPOVault-Offline/app/allotment-checker.tsx#L1759-L2284), [lines 3052–3168](file:///Users/ak/Projects/IPOVault/IPOVault-Offline/app/allotment-checker.tsx#L3052-L3168)):**
  - Matches `BackendJobItem.maskedId` to local users via `getBackendMaskedPan(pan)` / `maskPan(pan)`.
  - Maps `APPLICATION_NOT_FOUND` / `NO_RECORD` → `no_record` (`No Record Found`), `NOT_YET_AVAILABLE` → `not_available`, technical errors / `RATE_LIMITED` / `CAPTCHA_REQUIRED` → `check_failed`, and supports `categoryResults[]` breakdown + partial allotment detection.
- **SQLite Storage ([DBContext.tsx](file:///Users/ak/Projects/IPOVault/IPOVault-Offline/context/DBContext.tsx#L1973-L2049)):**
  - Calls `saveAllotmentResult` to upsert `ipo_allotments` (`ON CONFLICT(application_id) DO UPDATE`), compute `refund_amount`, and update `ipo_applications` (`Allotted` / `Not Allotted`).
  - If an applicant received an allotment without a pre-existing local application row, `syncApplicationStatusesFromJob` checks SQLite directly and auto-creates the `ipo_applications` row before saving `ipo_allotments`.
- **Notifications & Modal ([notificationEngine.ts](file:///Users/ak/Projects/IPOVault/IPOVault-Offline/services/notifications/notificationEngine.ts#L1148-L1211), [useAllotmentResultModal.ts](file:///Users/ak/Projects/IPOVault/IPOVault-Offline/hooks/useAllotmentResultModal.ts#L44-L300)):** Fires deduplicated `ALLOTTED` notification (`dedupe_key: ipo_allotment_received_<ipoId>`) and displays `AllotmentSuccessModal` for fresh (`<= 5 days`), non-listed allotted records.

---

## 3. Backend HTTP API & Security (`IPOVault-Backend`)

All routes sit under `/api/v1` (`configureApp` in `src/app.setup.ts`) and wrap payloads in `{ data: ... }` via `ResponseEnvelopeInterceptor`.

| Method & Route | Auth | Controller / Service | Behavior |
| :--- | :--- | :--- | :--- |
| `POST /api/v1/user/pans/sync` | `FirebaseAuthGuard` | `UserController.syncPans` → `UserService.syncPans` | Validates `pans` (`/^[A-Z]{5}[0-9]{4}[A-Z]{1}$/i`). Computes HMAC-SHA-256 `panHash` (`ALLOTMENT_HASH_SECRET`), AES-256-GCM `panEncrypted` (`ALLOTMENT_ENCRYPTION_SECRET`, 12B IV, `${iv}:${tag}:${cipher}`), and `panMasked` (`ABCDE****F`). Upserts into `UserSavedPan` (`user_saved_pans`). |
| `GET /api/v1/allotment/ipos/:id/availability` | `@Public()` | `AllotmentController.getIpoAllotmentAvailability` → `AllotmentService.checkIpoAllotmentAvailability` | Checks `allotmentConfig.enabled`, validates stored registrar metadata on post-allotment IPOs, or runs live `adapter.resolveRegistrarIpoCode(...)`. Persists code and transitions IPO to `ALLOTMENT_COMPLETED` when live. |
| `POST /api/v1/allotment/jobs` | `FirebaseAuthGuard` | `AllotmentController.createJob` → `AllotmentJobService.createJob` | Decrypts `UserSavedPan` rows in RAM if `identifierValues` omitted. Creates `AllotmentCheckJob` (`QUEUED`) + `AllotmentCheckJobItem` (`identifierHash`, `maskedId`, `UNKNOWN` — no plaintext PANs persisted). Launches `void this.processJob(...)`. |
| `GET /api/v1/allotment/jobs/:id` | `FirebaseAuthGuard` (owner-checked) | `AllotmentJobService.getJob` | Returns job counters, `progressMessage`, and `items[]`. Unpacks `errorMessage` prefixed with `'CAT_RESULTS:'` back into `categoryResults` and nulls `errorMessage`. |
| `POST /api/v1/allotment/jobs/:id/retry` | `FirebaseAuthGuard` (owner-checked) | `AllotmentJobService.retryFailedItems` | Retries items in `SOURCE_UNAVAILABLE`, `RATE_LIMITED`, `TEMPORARY_ERROR`, `UNKNOWN` by resolving PANs from `body.identifierValuesMap` or decrypting `UserSavedPan`. Sets status to `RUNNING` (does not reset counters). |

---

## 4. Backend Queue, Worker & Schedulers

### 4.1 In-Process Worker Pool (`AllotmentJobService.processJob`)
- **Execution Model:** In-process async `Promise` worker pool (`void this.processJob(job.id, targetValues, concurrency)`). There is **no Redis, BullMQ, or external queue**.
- **Per-Job Concurrency:** Pool size = `Math.min(adapter.defaultConcurrency || 5, queue.length)`:
  - `KfinRegistrarAdapter`: `5`
  - `MufgIntimeRegistrarAdapter`, `MaashitlaRegistrarAdapter`, `SkylineRegistrarAdapter`, `PurvaRegistrarAdapter`: `3`
  - `BigshareRegistrarAdapter`: `1` (plus `150ms` politeness `setTimeout` before each lookup POST)
- **State Machine:** `QUEUED` → `RUNNING` →
  - `COMPLETED` (`failedChecks === 0`)
  - `COMPLETED_WITH_ERRORS` (`failedChecks > 0 && successfulChecks > 0`)
  - `FAILED` (`failedChecks > 0 && successfulChecks === 0` or unhandled error)
- **Success vs. Failure Count:** `successfulChecks` increments for `ALLOTTED`, `PARTIALLY_ALLOTTED`, `NOT_ALLOTTED`, `APPLICATION_NOT_FOUND`, and `NOT_YET_AVAILABLE`; `failedChecks` increments for all other statuses (`SOURCE_UNAVAILABLE`, `RATE_LIMITED`, `CAPTCHA_REQUIRED`, `TEMPORARY_ERROR`, etc.). Every attempt is logged to `allotment_check_logs`.
- **Notifications:** On completion, triggers `NotificationOrchestratorService.processAllotmentJob` for definitive outcomes.

### 4.2 Background Schedulers (`setInterval` / `setTimeout`)
- **`IpoTimelineSchedulerService`:** Ticks every `60,000ms`; probes `CLOSED`/`ALLOTMENT_PENDING` IPOs every `300,000ms` (5m, or `3,600,000ms` past window) using `resolveRegistrarIpoCode` + a `CANARY_DUMMY_PAN = 'ABCDE1234F'` lookup. On transition to `ALLOTMENT_COMPLETED`, emits Event A (`processAllotmentOutEvent`) and runs `triggerAutomaticUserAllotmentChecks` across users with `UserSavedPan` or `IpoInvestment` (24h deduped).
- **`RegistrarIdentitySyncSchedulerService`:** Syncs registrar company lists into `IpoSourceIdentity` / `IpoAllotmentConfig` every `21,600,000ms` (6h, `10,000ms` startup delay).

---

## 5. Registrar Adapters (HTTP Scraping Architecture)

All 6 backend adapters use direct Node `fetch()` calls (**no Puppeteer, Playwright, Chromium, CAPTCHA solver, or proxy pool**). `CAMEO` has no backend adapter class.

| Registrar (`code`) | Lookup Transport & Endpoint | Session / Token / Headers | Company Discovery & Cache TTL |
| :--- | :--- | :--- | :--- |
| **KFintech** (`KFINTECH`) | `GET https://0uz601ms56.execute-api.ap-south-1.amazonaws.com/prod/api/query?type={pan\|appno\|dpclid}` (JSON) | Headers: `reqparam`, `client_id`, `Origin`/`Referer` | `KfinRegistryStore` (`30 min` cache, `60s` cooldown): optional `KFINTECH_MACHINE_READABLE_SOURCE_URL` (Cloudflare Worker `kfintech-registry-mirror`), else parses `asset-manifest.json` / HTML to scrape `main.*.js` (`?cb=` + optional `KFINTECH_BUNDLE_PROXY_URL`), backed by `kfintech-registry.json` & fallback map |
| **MUFG / Link Intime** (`MUFG_INTIME`) | 1. `POST /Initial_Offer/IPO.aspx/generateToken`<br>2. `POST /Initial_Offer/IPO.aspx/SearchOnPan` on `in.mpms.mufg.com` (JSON wrapping XML `{ d }`) | Captures `ASP.NET_SessionId` cookie; AES-128-CBC encrypts token with fixed key/IV `'8080808080808080'` → base64; sends `Cookie` & `X-Requested-With` | `POST /Initial_Offer/IPO.aspx/GetDetails` (`<NewDataSet>` XML), `3.5 min` TTL |
| **Bigshare** (`BIGSHARE`) | `POST {server}/Data.aspx/FetchIpodetails` (JSON) across `ipo1`, `ipo`, `ipo2.bigshareonline.com` | `{ Applicationno, Company, SelectionType, PanNo, ... }` + `X-Requested-With` | `GET {server}/ipo_status.html` HTML `<select>` regex (`3.5 min` TTL); marks `serverCaptchaMap` if CAPTCHA `<img>`/`<input>` found |
| **Maashitla** (`MAASHITLA`) | Primary: `GET .../prod/check/{slug}?{pan\|application_no\|dpid_client_id}=...` (AWS API GW JSON)<br>Fallback: `GET https://api.maashitla.com/api/public-issue/search` | `Origin`/`Referer: https://maashitla.com` (`ngrok-skip-browser-warning` on legacy) | `GET` `/company-directory`, `/public-issue/companies`, `/companies` (`3.5 min` TTL) |
| **Skyline** (`SKYLINE`) | 1. `POST /display_application.php` (`company=...`)<br>2. `POST /display_application.php` (`action=search`) (HTML) | Extracts `csrf_token` + `Set-Cookie` in step 1; sends form-urlencoded + `Cookie` in step 2 | `GET /ipo.php` `<select name="company">` regex (`3.5 min` TTL) |
| **Purva** (`PURVA`) | 1. `GET /investor-service/ipo-query`<br>2. `POST` (`redirect: 'manual'`) + manual `301/302/303/307` follow (HTML; **PAN & App No only**) | Extracts Django `csrfmiddlewaretoken` + `Set-Cookie`, merges cookies across redirect, parses base64 `messages=` cookie | `GET /investor-service/ipo-query` `<select name="company_id">` regex (`3.5 min` TTL) |

### Retry & Backoff Behavior
- `BaseRegistrarAdapter.fetchWithRetry`: `timeoutMs = 8000`, `maxRetries = 2` (3 attempts), backoff `500 * 2^attempt` (`500ms`, `1000ms`). Returns **`403`, `404`, and `429` immediately without retrying**. (`BigshareRegistrarAdapter` uses `maxRetries: 1`, `400ms` retry delay, `6000ms` list timeout.)
- `KfinRegistryStore.fetchWithBackoffAndJitter`: Retries `429`, `>= 500`, and network errors with `Math.min(2000, 200 * 2^attempt + jitter)` plus stale-cache fallback (`30s` transient / `5m` malformed HTML).

---

## 6. Infrastructure, Env Vars & Current Scale Limits

### 6.1 Required Runtime & Config
- **Services:** PostgreSQL 16 (`DATABASE_URL`), Firebase Admin (`FIREBASE_PROJECT_ID`, `FIREBASE_CLIENT_EMAIL`, `FIREBASE_PRIVATE_KEY`), optional Cloudflare Worker (`workers/kfintech-registry-mirror`).
- **Validated Secrets (`envSchema`):** `ALLOTMENT_ENCRYPTION_SECRET` (min 32 chars), `ALLOTMENT_HASH_SECRET` (min 16 chars), plus auth/billing/deletion secrets in production.
- **Unvalidated Registrar/Scheduler Overrides:** `KFINTECH_*`, `MUFG_INTIME_*`, `BIGSHARE_BASE_URL`, `MAASHITLA_*`, `SKYLINE_BASE_URL`, `PURVA_BASE_URL`, `IPO_TIMELINE_SCHEDULER_*`, `REGISTRAR_IDENTITY_SYNC_*`.

### 6.2 Observed Bottlenecks at 1,000+ Users
1. **Unbounded Cross-Job Concurrency:** `defaultConcurrency` is per job, not global—1,000 simultaneous jobs create thousands of concurrent outbound requests from 1 IP.
2. **Thundering Herd at `ALLOTMENT_COMPLETED`:** `triggerAutomaticUserAllotmentChecks` enqueues jobs for all `UserSavedPan` users at once; registrars rate-limit/block (`429`/`403`) immediately with zero retry.
3. **In-Memory Queue Fragility:** NestJS restarts/deploys/OOMs orphan `QUEUED`/`RUNNING` jobs in PostgreSQL and prevent safe horizontal scaling (duplicate schedulers & unsynced caches).
4. **Polling & DB Load:** Fixed `2000ms` client polling drives high authenticated DB read QPS (`~500 req/s` per 1,000 open screens) alongside item-by-item DB writes.
5. **No Cross-User Result Caching:** Repeated checks or retries for the same `(ipoId, panHash)` hit the registrar fresh every time.
6. **Multi-Category Packing Quirk:** `AllotmentCheckJobItem` packs `categoryResults` inside `errorMessage` (`CAT_RESULTS:<json>`) only when `errorMessage` is empty.
