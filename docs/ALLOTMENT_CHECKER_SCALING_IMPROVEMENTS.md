# Allotment Checker — Scaling & Reliability Improvements Plan (1,000+ Users)

> **Goal:** Scale IPOVault's automated allotment checking reliably to 1,000+ concurrent users during Allotment Out peaks **without breaking existing REST contracts, PII encryption invariants, or mobile SQLite reconciliation**.

---

## 1. Summary of Proposed Changes

| Priority | Improvement | Target Layer | Primary Problem Solved |
| :---: | :--- | :--- | :--- |
| **1** | **BullMQ + Redis Global Job Queue** | Backend (`AllotmentJobService`) | Eliminates orphaned jobs on restart, enforces global per-registrar concurrency/RPS limits, enables multi-replica scaling |
| **2** | **Scoped & Staggered Auto-Checks** | Backend (`IpoTimelineSchedulerService`) | Prevents thundering-herd spikes at `ALLOTMENT_COMPLETED` without dropping external `UserSavedPan` notifications |
| **3** | **Short-TTL `(ipoId, panHash)` Cache** | Backend (`AllotmentService` + Redis) | Eliminates redundant registrar hits on retries, tab switches, and shared family PANs |
| **4** | **Sticky Egress Proxy Pool + `429` Backoff** | Backend (`BaseRegistrarAdapter`) | Prevents single-IP WAF bans on MUFG, Bigshare, Skyline, and Purva while preserving multi-step session cookies |
| **5** | **Adaptive Client Polling + DB Cleanup** | Mobile ([allotment-checker.tsx](file:///Users/ak/Projects/IPOVault/IPOVault-Offline/app/allotment-checker.tsx#L2287-L2368)) & Prisma | Cuts polling QPS on Firebase Auth/PostgreSQL during queue wait and removes `CAT_RESULTS:` string-packing |

---

## 2. Target Architecture

```mermaid
flowchart TD
    A["Mobile Client<br/>Adaptive Poll 2s -> 4s -> 8s"] --> B["NestJS API Pods (1..N)<br/>Stateless HTTP + FirebaseAuthGuard"]
    B --> C["PostgreSQL 16<br/>Jobs, Items, Encrypted PANs, categoryResults jsonb"]
    B --> D["Redis<br/>BullMQ Queues, Distributed Locks,<br/>Registrar Caches & Short-TTL Result Cache"]

    D --> E["Dedicated Worker Pool / Per-Registrar Queues<br/>Global RPS Caps (KFin / MUFG / Bigshare / Maashitla / Skyline / Purva)"]
    S["Singleton Scheduler via Redis Lock"] -->|"Immediate: Applied Apps<br/>Staggered Batches: Saved PANs"| D

    E --> F{"Cached Result?<br/>(ipoId, panHash)"}
    F -- Hit --> C
    F -- Miss --> G["Sticky-IP Session Proxy Pool<br/>(1 IP pinned per multi-step lookup)"]
    G --> H["Official Registrar Endpoints<br/>429/403 Re-queued via BullMQ Backoff"]
    H --> F
```

---

## 3. Detailed Improvement Designs

### 3.1 Priority 1 — Persistent Queue (BullMQ + Redis) with Global Rate Limits
- **Replace `void this.processJob(...)`:** Push allotment check work into BullMQ queues backed by Redis, partitioned by registrar (`allotment:kfin`, `allotment:mufg`, `allotment:bigshare`, `allotment:maashitla`, `allotment:skyline`, `allotment:purva`).
- **Global Per-Registrar Rate Limiting:** Enforce queue-wide limiter & worker concurrency per registrar (not per user job) so 1,000 simultaneous users never exceed safe outbound throughput (e.g., Bigshare strictly serialized/throttled, KFin/Maashitla paced cleanly).
- **PII Security Invariant (CRITICAL):**
  - **Do not store plaintext PANs inside Redis / BullMQ job payloads.**
  - Enqueue only `{ jobId, userId, ipoId, itemIds / identifierHashes }`. Workers load `UserSavedPan` rows and decrypt `panEncrypted` strictly in RAM inside `decryptPan()`, or encrypt ad-hoc request-body identifiers with `encryptPan(val, ALLOTMENT_ENCRYPTION_SECRET)` before queuing.
- **Distributed Scheduler Locks:** Guard `IpoTimelineSchedulerService` and `RegistrarIdentitySyncSchedulerService` with Redis locks (`SET NX PX`) and store registrar company lists in Redis alongside local cache so multiple NestJS replicas neither duplicate cron runs nor drift.

### 3.2 Priority 2 — Scope & Stagger Background Auto-Checks
- **Why Naive Filtering Breaks:** In IPOVault, users frequently apply externally and sync family PANs into `UserSavedPan` without always creating backend `Applied` rows (relying on local auto-creation in [allotment-checker.tsx](file:///Users/ak/Projects/IPOVault/IPOVault-Offline/app/allotment-checker.tsx#L2130-L2254)). Restricting auto-checks *strictly* to backend `Applied` rows would break notifications for those users.
- **Safe Two-Tier Dispatch in `triggerAutomaticUserAllotmentChecks`:**
  1. **Wave 1 (High Priority / Immediate):** Users with `Applied` / `ACTIVE` applications or `IpoInvestment` records for that specific `ipoId` (plus users with push notifications active).
  2. **Wave 2 (Low Priority / Staggered):** Remaining active `UserSavedPan` owners spread across delayed BullMQ batches (e.g., staggered with `delay` over 5–15 minutes) at lower queue priority than live user-triggered manual checks.

### 3.3 Priority 3 — Short-TTL `(ipoId, panHash)` Result Cache
- **Cache Key & Scope:** `allotment:res:${ipoId}:${identifierHash}` in Redis.
- **Strict Rules on What Is Cached:**
  - **Cache (e.g., 10–15 min TTL):** Definitive business outcomes only — `ALLOTTED`, `PARTIALLY_ALLOTTED`, `NOT_ALLOTTED` (including `categoryResults` payload).
  - **Short Cache (e.g., 2 min TTL, only after `allotmentResultAvailableAt` is set):** `APPLICATION_NOT_FOUND`.
  - **NEVER Cache:** `NOT_YET_AVAILABLE`, `RATE_LIMITED`, `SOURCE_UNAVAILABLE`, `TEMPORARY_ERROR`, `CAPTCHA_REQUIRED`, `UNKNOWN` — users retrying as results publish or after an outage must always hit the registrar fresh.
- **Cache Hit Side Effects:** Still update `AllotmentCheckJobItem`, job counters (`successfulChecks`, `processedChecks`), and `NotificationOrchestratorService` cleanly so the client progress bar and notifications behave identically.

### 3.4 Priority 4 — Sticky Egress Proxy Pool & Smart `429` Handling
- **Per-Lookup Sticky Proxy Session (CRITICAL):**
  - **MUFG** (`ASP.NET_SessionId` + AES token), **Skyline** (`csrf_token` + `Set-Cookie`), and **Purva** (`csrftoken` + `redirect: 'manual'` + `messages=` cookie) require all HTTP requests in a single check to share the same session context.
  - Proxy selection **must stay sticky per PAN check flow** (pin the same proxy agent/session ID across Step 1 token/CSRF fetch, Step 2 form POST, and Step 3 redirect), rotating IPs only between separate lookup items.
- **Clean `429` / Transient Retry:**
  - Keep `BaseRegistrarAdapter.fetchWithRetry` short-circuiting HTTP retries on `429`/`403` so worker sockets aren't blocked waiting in memory; instead, translate `RATE_LIMITED` / `429` into a **BullMQ delayed retry** (with jittered exponential backoff + a rotated proxy IP on the next attempt).
  - Surface a user-friendly `"Queued due to registrar traffic, retrying..."` `progressMessage` instead of immediately failing.

### 3.5 Priority 5 — Adaptive Client Polling & Schema Cleanup
- **Adaptive Poll Interval ([allotment-checker.tsx](file:///Users/ak/Projects/IPOVault/IPOVault-Offline/app/allotment-checker.tsx#L2287-L2368)):**
  - Replace fixed `setInterval(poll, 2000)` with recursive `setTimeout` backoff:
    - Polls #1–#3: **`2000ms`** (keeps fast 1–5 PAN KFin checks instant).
    - Polls #4–#8 while `QUEUED` / `RUNNING`: **`4000ms`**.
    - Polls #9+ while still `QUEUED` / `RUNNING`: **`8000ms`** (capped at e.g. 3–5 minutes with manual refresh CTA).
- **Schema Cleanup (`AllotmentCheckJobItem`):**
  - Add a dedicated nullable `categoryResults Json?` column to `AllotmentCheckJobItem` in `prisma/schema.prisma` instead of encoding JSON inside `errorMessage` with the `'CAT_RESULTS:'` prefix—eliminating silent loss if both an error message and partial category data exist.

---

## 4. Compatibility Verification Checklist

| Existing Contract / Feature | Compatible? | Notes |
| :--- | :---: | :--- |
| `POST /api/v1/allotment/jobs` request/response | **Yes** | Still returns `BackendJobResponse` with `QUEUED` / `RUNNING` immediately |
| `GET /api/v1/allotment/jobs/:id` & client `maskedId` matching | **Yes** | Response schema unchanged (`items[]`, `categoryResults[]`, `progressMessage`) |
| `POST /api/v1/allotment/jobs/:id/retry` | **Yes** | Re-enqueues failed `AllotmentCheckJobItem`s cleanly into BullMQ |
| Client SQLite `ipo_allotments` + auto-created `ipo_applications` | **Yes** | `syncApplicationStatusesFromJob` requires zero schema changes |
| External/untracked `UserSavedPan` allotment notifications | **Yes** | Preserved via Wave 2 staggered auto-checks |
| Bigshare CAPTCHA WebView fallback on client | **Yes** | Unchanged (`checkBigshareCaptchaPresence` + `CAPTCHA_REQUIRED`) |

---

## 5. Phased Implementation Order

1. **Phase 1 — Infrastructure & Queue Foundation (Backend):** Add Redis env config, `categoryResults` Prisma column, and BullMQ queues per registrar with global limiters + PII-safe decrypted-in-RAM job lookup.
2. **Phase 2 — Cache, Auto-Check Pacing & Proxy Support (Backend):** Add Redis result caching (`ALLOTTED` / `PARTIALLY_ALLOTTED` / `NOT_ALLOTTED`), Wave 1/Wave 2 staggered auto-check dispatch, Redis scheduler locks, and per-lookup sticky proxy agent + BullMQ `429` retry.
3. **Phase 3 — Adaptive Polling (Mobile):** Switch `startPollingJob` in [app/allotment-checker.tsx](file:///Users/ak/Projects/IPOVault/IPOVault-Offline/app/allotment-checker.tsx#L2287-L2368) from fixed `2000ms` interval to `2s → 4s → 8s` adaptive backoff and verify with regression tests.
