# ADR-0042: Native shell strategy (Capacitor + push only)

**Status:** Accepted (S73)  
**Date:** 2026-05-27

## Decision

Capacitor wraps the existing PWA for store-ready shells in S81+; S73–S80 ship push + offline only (no store submission).

## Consequences

- Developer portal v2 and push SLA are web-first.
- App Store assets deferred.

## Toolchain update — Capacitor 9 (2026-12-17)

The shell moved from Capacitor 7 to 9 in one coordinated change: `@capacitor/core`, `cli`, `ios` and `android` are on `^9.2.0`, and `app`, `preferences` and `push-notifications` are on `^9.0.2`. Keep these majors matched; a CLI ahead of core is unsupported. `@capacitor/cli@9.2.0` is the first 9.x release that depends on `tar ^8.0.2`, which retired the `tar` audit acceptance (DD-02, `ops/ci/audit-allowlist.json`).

Developer minimums, from the official 8.0 and 9.0 migration guides:

| | Minimum |
|---|---|
| Node | 24 (`.nvmrc`, `engines`); CI already runs 24 |
| Xcode / iOS deployment target | 27 / 16.0 |
| Android Studio | 2026.1.4 |
| AGP / Gradle wrapper | 9.4.1 / 9.8.2 |
| minSdk / compileSdk / targetSdk | 26 / 37 / 37 |

`ios/` and `android/` are generated, not committed. If you have a local project from Capacitor 7, either delete it and run `npx cap add ios|android`, or run `npx cap migrate`. Then work through the manual steps the guide lists: the SwiftUI entry point on iOS, and the edge-to-edge and Gradle cleanups on Android. Re-run `npm run cap:sync` afterwards.

Config change: Capacitor 9 no longer supports the deprecated iOS `alert` push presentation option. `PushNotifications.presentationOptions` is now `['badge', 'sound', 'banner', 'list']`.
