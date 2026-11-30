# Antigravity Rules

## UI & Layout Rules
- **No Redundant Navigation Titles**: If any information already exists in the navigation bar (screen title, back button, header eyebrow, etc.), never repeat it inside the page content unless there is a strong, explicitly justified UX reason.

## Launch Promo & Tier Transition Runbook (`app_config/freemium_entitlements`)
- Controlled via Firestore document `app_config/freemium_entitlements` (client config in `config/entitlements.ts`, `services/remoteConfig/remoteConfigService.ts`, helper script in `scripts/seed-freemium-entitlements.js`).
- **Phase 1 — Launch Early Access:** Set `launchProEnabled: true` in `app_config/freemium_entitlements` so all users receive Early Access Pro (`0px` ads, all Pro features).
- **Phase 2 — Introduce Paid Pro & Free Tiers (after Play Billing release is live):** Set `launchProEnabled: false` and `billingEnabledInLatestRelease: true` in `app_config/freemium_entitlements` (or update `scripts/seed-freemium-entitlements.js` and push to Firestore when requested) so non-subscribers cleanly transition to Free without data loss and older builds prompt users to update via Play Store.
- Remember to also configure an AdMob UMP consent form for `ca-app-pub-3768316467682663~8023640805` before switching `launchProEnabled` back to `false` (when ads turn back on).
