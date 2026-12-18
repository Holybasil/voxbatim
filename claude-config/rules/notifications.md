---
paths:
  - "src/lib/{push-*,service-worker}.ts"
  - "src/components/PushSync/**"
  - "src/components/AccountButton/NotificationsItem.tsx"
  - "src/stores/push.ts"
  - "src/app/api/push/**"
  - "shared/{push-payload,unseen}.ts"
  - "scripts/mentor/**"
  - "scripts/lib/{push*,night-push}.mjs"
---

**Notifications (`lib/push-*.ts`, `PushSync`, `/api/push/*`, `scripts/mentor/push.mjs`)**

- **Only a Home Screen app that is signed in shows the account menu's `Notifications` row**, turned on per device. Its press calls `subscribe()` with nothing awaited first (else iOS shows no prompt).
- **Every push is declarative (`web_push: 8030`), `app_badge` top-level, `navigate` a full URL.** The badge (`unseenCount`) counts the latest daily record with content and the latest weekly summary while unseen, set again when the mentor bubble's answer changes.
- **The one service worker has only `push` (shows a non-declarative push itself) and `notificationclick` (opens `navigate`) handlers, never `fetch`** (lint). It closes older same-`tag` notifications, reports a receipt, never awaits `setAppBadge`.
- **Turning it off, Sign out and another account's sign-in unsubscribe here, then delete the server row, clear the badge and remember "off" locally**, all before the session is deleted; an expired session leaves the subscription alone. On each foregrounding, `syncDevice` checks the subscription and quietly resubscribes if it is gone, unknown to the server or missed the last receipt, unless "off" is remembered.
- **Only `daily.mjs` (`--apply`) and `push.mjs` send pushes, never the reading path**: yesterday's day record with content and that night's weekly summary, once each (`pushed_at`), at most a day late (`TTL`). A failed push never fails the run.
