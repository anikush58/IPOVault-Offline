---
name: ipovault-qa
description: Run end-to-end Pro and Non-Pro QA audits, entitlement gate checks, AdMob collapse checks, and Maestro/emulator UI flows for IPOVault.
---

# IPOVault Full-Stack QA Workflow (Pro & Non-Pro)

Run this three-layer QA audit to verify Non-Pro (Free) and Pro user flows, monetization gating, AdMob safety, and live UI behavior. Do **not** modify `app.json`, and wait for user confirmation before applying fixes unless asked otherwise.

---

## Layer 1 — Code & State-Machine Audit

Inspect the following modules and their screen call sites for race conditions, stale closures, unguarded network/native calls, listener leaks, and broken Free ↔ Pro transitions:

1. **Entitlement & Experience State Machine**
   - `context/AppExperienceContext.tsx` & `services/experience/appExperienceService.ts`
   - `services/user/userEntitlementService.ts` & `config/entitlements.ts`
   - Verify:
     - `isPro` / `isNonPro` derivation stays strictly tied to verified server/cache entitlement (never client experience toggle alone).
     - Account switch / logout (`handleUserChange`, `handleSignOut`) isolates cached keys strictly by unique `uid` / verified `email` (never non-unique display names), cancels stale in-flight requests (`currentRequestId`), and demotes safely without deleting SQLite user data.
     - `resolveEntitlementForLogin` and `app/index.tsx` route Free and Pro accounts deterministically without splash hang or screen flash.

2. **Pro Plans, Upgrade Screen & Contextual Gates**
   - `services/pro/proPlanService.ts`
   - `app/pro-details.tsx`
   - `components/gates/ProGateSheet.tsx`, `hooks/useProGate.ts`, `hooks/useEntitlements.ts`
   - Verify:
     - All soft caps (`maxFreeAccounts: 2`, `maxFreeTrackedApps: 3`) and hard gates (`BULK_ALLOTMENT`, `ADVANCED_ANALYTICS`, `EXPORT_DATA`) trigger `<ProGateSheet>` cleanly across Users, Bulk Apply (`app/bulk-apply.tsx`, `components/BulkApplySheet.tsx`), Direct Bid (`app/apply-ipo.tsx`), Allotment Checker (`app/allotment-checker.tsx`), Analytics/Leaderboard, and Export (`app/settings-data-backup.tsx`, `app/portfolio-report.tsx`).
     - Rewarded ad unlocks (`onRewardedSuccess` in `useProGate.ts`) execute pending unlocked callbacks (even across async re-renders / multi-applicant batches) instead of setting stale local flags.
     - `Restore Purchases` in `app/pro-details.tsx` forces a live backend refresh (`refreshEntitlement(true)`) instead of reading a stale initialized cache.

3. **AdMob Initialization, Consent & Ad Containers**
   - `services/ads/adInitializationService.ts`, `services/ads/adConsentService.ts`, `services/ads/adConfig.ts`
   - `services/ads/adEntitlementService.ts`, `context/AdContext.tsx`, `services/ads/adManager.ts`
   - `components/ads/AdBannerSlot.tsx`, `components/ads/BannerAdView.tsx`, `components/ads/NativeAdCard.tsx`
   - Verify:
     - All banner/native components check **both** Pro suppression (`isPro` / `!adsEnabled`) **and** UMP consent (`canRequestAds`) before requesting ads, and collapse to `0px` (`return null`) for Pro users or load errors without leftover header chrome/whitespace.
     - Interstitial rules enforce `interstitialMinSessions: 2`, `interstitialCooldownMs: 720000` (12 minutes), and `maxInterstitialsPerDay: 2` (resetting cleanly on midnight rollover).
     - Native ad/rewarded/interstitial promises handle timeouts, always unsubscribe listeners on errors/throw, and fall back safely in Expo Go / Web / Node test runners.

---

## Layer 2 — Automated Integration & Gate Regression Tests

Run TypeScript compilation and the full regression suite, verifying coverage against the freemium & AdMob test suites:

```bash
npx tsc --noEmit && npm test
```

Check specifically that tests cover and pass for:
- Free caps: `2` active PANs (`maxFreeAccounts`), `3` tracked IPOs (`maxFreeTrackedApps`)
- Rewarded Ad temporary unlock for bulk allotment (`unlockBulkAllotment`) and bonus application slot
- Interstitial frequency limits (`interstitialMinSessions: 2`, `720000ms` cooldown, `2/day` cap)
- Pro `0px` banner/native collapse (`AdBannerSlot`, `BannerAdView`, `NativeAdCard`)
- Entitlement lifecycle, Restore Purchases, and Free ↔ Pro downgrade/upgrade safety (`__tests__/freemiumEntitlementsAndCaps.test.ts`, `__tests__/adMonetizationFoundation.test.ts`, `__tests__/admobFrequencyCappingAndRewarded.test.ts`, `__tests__/userEntitlementLifecycle.test.ts`, `__tests__/proPlanManagement.test.ts`, `__tests__/settingsUpgradeToPro.test.ts`)

---

## Layer 3 — Live Device / Emulator E2E Execution (Maestro / ADB)

Check toolchain and connected Android device state:

```bash
adb devices && which maestro && ls -la .maestro 2>/dev/null || true
```

If an emulator/device is connected and Maestro (with `.maestro/` flows) is available, execute end-to-end UI verification for:

1. **Cold Boot & Offline Mode**
   - Launch the app cold; verify interactive entry screen renders within the splash deadline with no infinite hang.
   - Toggle airplane mode / disable Wi-Fi + mobile data (`adb shell cmd connectivity airplane-mode enable` or `svc wifi disable && svc data disable`); kill and relaunch; confirm SQLite users/IPOs/applications persist intact. Re-enable connectivity afterwards.

2. **Non-Pro (Free) Flow**
   - Verify 2-PAN soft cap blocks adding a 3rd active PAN and opens `<ProGateSheet>`.
   - Verify 3-tracked-IPO cap triggers `<ProGateSheet>` on the 4th application.
   - Open Allotment Checker with >1 PAN: confirm single-PAN works unblocked and bulk check prompts Rewarded Ad unlock in `<ProGateSheet>`; complete rewarded flow and confirm bulk unlock.
   - Verify AdMob banner (`AdBannerSlot` / `BannerAdView`) and `NativeAdCard` render cleanly on read-only screens (`IPO Hub`, `IPO Details`, `Dashboard`) and never overlap CTAs or forms.

3. **Pro Flow**
   - Verify active Pro entitlement (Dashboard / Applications / Settings Pro badge) shows `0px` collapsed ad slots (zero empty ad headers or whitespace).
   - Verify unlimited PAN creation (>2 PANs) and unlimited tracked IPO applications (>3 apps).
   - Verify 1-tap bulk allotment check runs immediately with zero paywall/ad prompts.
   - Verify `Settings -> Data & Backup -> Export -> CSV Files` works unlocked for Pro, and `IPOVault Pro` -> `Restore Purchases` re-verifies backend entitlement cleanly.

On any E2E failure, capture artifacts before resetting state:
- Screenshot: `adb exec-out screencap -p > qa-failure.png`
- Filtered runtime errors: `adb logcat -d -t 200 *:E`

If no device/emulator or Maestro runtime is available, report Layer 3 explicitly as **Skipped** with the observed tool check output.

---

## Output Format

Report findings strictly grounded in verified code/test/device output using this severity ranking:

- **P0 Critical** — Crashes, data loss, broken core flows, privacy/consent bypasses, or Pro bypasses.
- **P1 Major** — Broken gates, stale entitlement transitions, hung loading states, or broken UI flows.
- **P2 Minor** — Visual glitches, missing feedback, redundant renders, or small edge-case polish issues.

For every finding include:
1. **Severity & Title**
2. **File Path & Line Numbers** (clickable `file://` links)
3. **Reproduction Steps** (exact state/user actions)
4. **Observed Behavior vs Expected Behavior**
5. **Proposed Fix**

Finish with Layer 2 test summary (`npx tsc --noEmit`, `npm test` pass/fail counts), Layer 3 E2E status, and `git diff app.json` check, then **wait for user confirmation before editing application code**.
