# GO 3.0 — Native Mobile Qortal Client

**GO 3.0** (Qortal GO) is the native Android port of [Qortal Hub](https://github.com/Qortal/Qortal-Hub)
(GO's work happens on branch `develop`; released versions are on `main`). It wraps the Hub's
React UI in a Capacitor/Android shell and adds a **native Reticulum (RNS) stack on the phone**, giving
mobile users the Hub 2.0 P2P feature set: presence, voice calls, and direct file transfer over
Reticulum — plus a mobile-first UI, OS notifications, biometric login, and battery-conscious
background behavior.

**Repository:** https://github.com/Qortal/GO-3.0 (pull requests to `develop`), mirrored at https://gitea.qortal.link/simon/GO-3.0 (APK downloads)  
**Current APK:** GO 3.0 **v0.0.23** (`versionName` 0.0.23, `versionCode` 26), a release (non-debuggable) build — shown in-app as **GO version** (Core & settings). Chat engine based on Hub v3.1.0 and wire-compatible with it, including encrypted Q-Chat.

> **For Hub developers**
>
> 1. **Chat GIF picker** — copy `src/components/Chat/gifs/` and wire it as described in
>    [`HUB_GIF_PICKER.md`](docs/go/hub-notes/HUB_GIF_PICKER.md). Same QDN pointers GO
>    already sends; Hub should display and send them the same way.
> 2. **Voice calls need nothing more from the Hub.** What GO still asks for, and what has
>    shipped, is under [Hub changes](#hub-changes).
>
> Everything else is wire-compatible with Hub v3.1.0. Since GO v0.0.19 calls run the Hub's own
> call code: `electron/src/call.ts`, `group-call.ts` and `presence.ts` are the Hub's files,
> unchanged.

---

## Repository layout

| Path | What it is |
|---|---|
| `src/` | Shared React UI (same codebase as desktop Hub, with mobile components added) |
| `src/bridge/hubCall/` | Adapters that run the Hub's own `CallManager` and `GroupCallManager` inside the WebView |
| `src/bridge/capacitorBridge.ts` | The mobile equivalent of Electron's main-process bridges: installs `window.presence` / `window.call` / `window.groupCall`, presence overlay coordinator, Q-Chat file transfer sender logic |
| `src/plugins/Reticulum.ts` | Capacitor plugin typings for the native Reticulum bridge |
| `src/utils/qchatFileApi.ts` | Unified desktop/mobile Q-Chat file transfer API (desktop → `electronAPI`, mobile → Capacitor) |
| `src/components/Chat/gifs/` | QDN GIF library picker (catalog, cache, masonry, most-used). Hub-portable — see [`HUB_GIF_PICKER.md`](docs/go/hub-notes/HUB_GIF_PICKER.md) |
| `src/components/Mobile/` | Mobile shell: top bar, tab bar, open tabs, pinned apps with folders, Apps search, etc. |
| `src/appUpdate/` | In-app APK updates from Q-Share (`GO 3.0` on QDN) — Android only |
| `android/` | Capacitor Android project |
| `android/app/src/main/java/.../ReticulumPlugin.kt` | Native plugin: Kotlin RNS transport (reticulum-kt) + Chaquopy host for the Python bridge + file staging helpers |
| `android/app/src/main/java/.../QortalForegroundService.java` | Foreground service: persistent status notification, alert/call notifications |
| `android/app/src/main/python/presence_bridge.py` | The full Reticulum protocol bridge (presence, calls, group audio, file transfer) — the Hub's bridge plus GO's changes for phones, runs under Chaquopy on Android |
| `electron/resources/presence_bridge.py` | The **desktop copy** of the bridge, unchanged from Hub v3.0.3 |
| `electron/` | Desktop Electron shell |
| `docs/go/` | GO's own docs (widgets guide, app links, payment QR codes); `docs/go/hub-notes/` holds the notes for Hub developers |

## Building the Android app

Prerequisites: Node 22, JDK 21, Android SDK 36 with NDK 27.2.12479018 and CMake 3.22.1,
Python 3.13 on `PATH`. The full list, the branch rules and how to send a pull request are in
[`CONTRIBUTING.md`](CONTRIBUTING.md).

```bash
npm ci
android/app/src/main/cpp/fetch-llama.sh   # once: pinned llama.cpp for Qortino
npm run build && npx cap sync android
cd android && ./gradlew assembleDebug
adb install -r app/build/outputs/apk/debug/app-debug.apk
```

APKs for users are release builds (not debuggable), from v0.0.14 on:

```bash
cd android && ./gradlew assembleRelease
# → app/build/outputs/apk/release/app-release.apk, published as "GO 3.0 v<versionName>.apk"
app/release-web-assets-test/check-apk.sh app/build/outputs/apk/release/app-release.apk  # must print OK
```

From v0.0.18 every release is also a Gitea release (tag `v<versionName>`) with the APK attached
as `GO-3.0.apk`. Gitea serves the newest release's file at one fixed address, which qortal.dev
links to:

    https://gitea.qortal.link/simon/GO-3.0/releases/download/latest/GO-3.0.apk

Releases must not be marked pre-release or draft: `latest` skips those. The file name must stay
`GO-3.0.apk` in every release, or the fixed address stops working.

Release APKs leave out the web bundle's source maps and the debug-only pages (GO-40);
debug APKs keep them. `assembleRelease` checks the packaged APK itself and fails if a map or a
debug page is still in it. `check-apk.sh` does the same check by hand and also fails on folder names
of the build computer, the list of libraries only Google can read, and old plugins: run it on every
APK before publishing it, and build with the NDK, not with libraries built earlier.

Release builds are much faster on GrapheneOS: it has no ART JIT, and a debuggable app gets
no precompiled code, so a debug build runs all of its Java interpreted there. Use debug builds only
for development (WebView DevTools, `run-as`).

Both build types are signed with the same key (`~/.android/debug.keystore`; keep a backup), so they
install over each other with data kept. Android refuses a lower `versionCode` once a release build is
installed, so raise `versionCode` with every published build and keep debug builds at the same or a
higher one.

The Python bridge (`presence_bridge.py`) and vendored RNS ship inside the APK via Chaquopy; no
on-device Python setup is needed.

## Mobile architecture in one paragraph

The WebView runs the same renderer as desktop Hub. Where desktop talks to Electron's main process
(`window.electronAPI`, IPC to `reticulum-daemon.ts`), mobile installs equivalent bridges from
`capacitorBridge.ts` that talk to `ReticulumPlugin.kt`, which hosts GO's copy of the Hub's
`presence_bridge.py` in an embedded CPython (Chaquopy). Commands flow as JSON frames
(`presenceCommand` with request/response correlation); events stream back over a single `presence`
listener. The result: the phone speaks the exact same RNS wire protocol as the Hub — same presence
envelopes, same call signaling, same `QGAU` audio framing, same `QGCCTL1` link auth, same file
transfer Resources.

## Feature status (mobile ↔ Hub interop)

Last checked on 2026-11-24 against Hub v3.0.3 and Hub `develop`, which is now part of Hub v3.1.0.
Rows without a Hub version hold for both.

| Feature | Status |
|---|---|
| Presence (announce/heartbeat over RNS overlay) | ✅ Works both ways |
| Group chats and DMs over Reticulum | ✅ Work both ways. Core's own chat is used only while Reticulum chat is off |
| Read state between your own devices (`read_sync_v2`) | ✅ GO and Hub both speak it |
| Voice calls 1:1, **Hub → mobile** and **mobile → Hub** | ✅ Work both ways: WebRTC direct, or Reticulum when that isn't possible. The two accounts must be DM friends, as on the Hub |
| Group voice calls | ✅ Work with Hubs; tested in the lab, less on real phones |
| Ringing stops when another device answers | ⚠️ Not when a Hub is the caller and the call is answered after 30 s — see [still open](#still-open) |
| Q-Chat file transfer **mobile → Hub** | ✅ Works |
| Q-Chat file transfer **Hub → mobile**, large files | ⚠️ Lost chunks are sent again since Hub v3.0.0; an interrupted transfer starts over. Large files have not been re-tested since — see [shipped](#shipped-in-the-hub) |
| DMs delivered by your own Hub while the phone sleeps | ⚠️ Works with Hub v3.0.3, but not reliably — see [still open](#still-open) |
| Chat GIF library (QDN `gif-` IMAGE pointers) | ✅ Works on GO. The Hub shows GO's GIFs as image embeds and has no picker — [`HUB_GIF_PICKER.md`](docs/go/hub-notes/HUB_GIF_PICKER.md) |
| Notification settings and seen state (`ds1`) | ⚠️ Between GO devices only; the Hub doesn't speak it yet — [`HUB_NOTIFICATION_SYNC.md`](docs/go/hub-notes/HUB_NOTIFICATION_SYNC.md) |
| Pinned apps, folders and bookmarks (account settings on QDN) | ✅ Shared both ways since v0.0.21, merged item by item (Hub v3.0.3 saves only the pins). v0.0.20 only reads the pins |
| OS notifications (PM summary + sender avatar), biometric login, mobile tabs | ✅ Mobile-only features |
| In-app APK updates from Q-Share | ✅ Mobile-only (checks `GO 3.0` on QDN) |
| GO version in Core & settings | ✅ Matches `versionName` / this APK |

### What Hub v3.1.0 changed for GO

Hub v3.1.0 (released 2026-12-20, with the Q-Chat pull request
[Qortal/Qortal-Hub#426](https://github.com/Qortal/Qortal-Hub/pull/426)) changes no call code.
GO v0.0.20 differs from it in these points; GO v0.0.21 has caught up:

| Change | On GO v0.0.20 | On GO v0.0.21 |
|---|---|---|
| Encrypted Q-Chat in private groups and DMs | GO can't open encrypted messages. The Hub doesn't start encrypting a DM while GO v0.0.20 takes part in it, but messages in a private group that encrypts can't be read there | Read and sent |
| Posts with "No expiry" (#426) | GO still deletes them when the channel's own expiry is reached (General: 30 days) | Kept in every channel, and GO can send them |
| Compact DM attachment receipts | GO ignores them, so it thinks its sent attachments have no copy on the other side. Chat itself is not affected | Read and sent |
| New wire kind `read_cov` (#426) | GO drops it, with no protocol violation | Read and sent |

---

## Release history

Every field build is published on Q-Share (Q-Share+ from v0.0.13) under the name
`GO 3.0`, and the in-app updater offers it from there. Details are in
[`CHANGELOG.md`](CHANGELOG.md).

| Version | What landed |
|---|---|
| **v0.0.2** | Chat reply/draft fixes, Q-Manager file save, SSH-tunneled local nodes, group overlays / calendar |
| **v0.0.3** | Compact composer (staged grow, fade-in send, emoji panel in the keyboard slot), unlock/stability fixes, first in-app updater |
| **v0.0.4** | Updater finishes after the Android install permission; large Q-Share saves no longer crash; QDN download progress notifications |
| **v0.0.5** | Chat GIF library (search, categories, most-used, masonry, queued cache); settings label is **GO version** and matches the APK |
| **v0.0.6** | First-session chat sync, faster unlock (HD off the UI thread), QDN downloads on a remote core, login runtime overlay |
| **v0.0.7** | Live group catch-up, own messages to Hub, Reticulum “online” only with real peers |
| **v0.0.8** | Hub 3.0.3 chat engine, DMs with Hub, SQLite crash recovery, 30 app tabs |
| **v0.0.9** | Faster / more reliable DMs with Hub (retry undelivered messages, skip stale notifies) |
| **v0.0.10** | Battery (one Reticulum stack, phone as leaf, idle timers), GrapheneOS chat, group/Saved Messages sync, multiple saved private nodes |
| **v0.0.11** | Notification sync with Hub, in-app file viewer, Torq posting from Home, upload while compressing, attachment fixes, Saved Messages after restart, safer foreign-coin keys |
| **v0.0.12** | Q-Apps library: truthful Open/Download, Featured top-rated Community and category apps with gold stars, best rated first, phone list layout; chat diagnostics and send-failure reasons; download progress and saved files in the bell, notification history; Tabs and library tabs open again; swipe away notifications; saving on Android 8/9 |
| **v0.0.13** | Background sync (Off / While charging / Always), DMs handed to your own Hub, DM delivery status, honest status notification, 7-day DM retries, GrapheneOS group-chat fix, Updates screen via Q-Share+ |
| **v0.0.14** | First release (non-debuggable) build: fast login on GrapheneOS, one key derivation per unlock, chat starts after login, node-check timeouts, unlock timings in diagnostics, bottom bar hides while typing, faster Qortino offline assistant |
| **v0.0.15** | Security and privacy release (Capacitor CVE fix, origin guard, Q-Apps limited to the node, screen protection, no Google code, no location in shared media, no tracking images); Telegram-style message popup, chat text size Small/Default/Large, truthful DM delivery ticks with 7-day re-send, no more "protocol violation" from desktop Hubs, status synced across devices, wallet key check at unlock, avatar/icon cache |
| **v0.0.16** | Chats open with their messages (recent chats read ahead in memory only, names at once), the first tap after a swipe works, share into GO Groups / DMs / Saved Messages from other apps, swipe between Home, Apps and Chat, immersive mode, Torq-first Home, DM search, Tabs swipe to close, no more black flashes; updates linked in Q-Share again |
| **v0.0.17** | Sync on slow phones: background gap bookkeeping cut to a few ms, no endless equal-head repairs, sends no longer wait on the node for Your own membership, retried sends no longer fail as "Invalid event", "Invalid Data" rows heal; delivery ticks for group posts, reply image thumbnails, channel pick when sharing, QDN publish bubble, private Q-Apps on public nodes, landscape and tablet layout; much richer Copy diagnostics |
| **v0.0.18** | Qortal Card (testing, off by default): tap-to-pay with Qortal test cards and between two GO phones over NFC; Dev Mode for trying a Q-App .zip before publishing; drafts kept per channel, chats come back in their channel with their text; Home/Apps/Chat buttons step aside for the channel list and in-chat search; drag apps out of an open folder; no chat jump near group invites; no false "apikey invalid" on public nodes; Torq notifications open Torq. First build with a fixed Gitea download link |
| **v0.0.19** | Voice calls work: 1:1 and group calls with Hubs and GO phones on the Hub's own call code, direct WebRTC with Reticulum fallback (never local addresses; "Private" keeps calls on Reticulum), ringing and lock-screen answer, earpiece, speaker and headsets; widgets screen left of Home; rearrange the Home/Apps/Chat buttons; "public node unavailable" window; Enter makes a new line in chats; channels keep loading after long use; crash-safe, faster chat database (WAL); faster start (no game engine at boot, no endless logo); bottom of lists tappable with 3-button navigation; sharing into GO with a window open; private nodes on the network ask for their API key |
| **v0.0.20** | Qortino AI: new Qwen3 4B model (offline, works on older phones and 16 KB-page phones), about 5,000 curated answers, download on the public node too (resumes past 1 GB, runs in the background), settings, New chat, talks and an Ask box on Home; widgets kept on the phone and ready when you swipe to them; Q-Apps no longer stuck on the node loading page; smoother Tabs; Kick/Ban only for the group owner; muted groups stay quiet; GO also uses the `reticulum3` hub; other devices stop ringing when one answers a GO call; APK about a third smaller |
| **v0.0.21** | Encrypted Q-Chat groups and DMs, wire-compatible with Hub 3.1, with "End-to-end encrypted" and "Admins only" labels; the Explorer in place of User lookup, also from ongoing transactions; a long-press menu in Q-Apps and websites (see a name in the Explorer, save pictures, videos, a video's sound or frame); choose which of your names GO uses; avatars for groups without an owner, such as MINTER; app budgets and ongoing transactions with a ring on the avatar; open tabs in the Apps window (the Tabs grid is gone); Home windows you move, resize and mix with widgets, with Qortino in a window of his own; Torq videos in one tap, with Torq's quality choices; Q-Chat menus for notification levels, mutes and Mark as read, and "No expiry" posts; app pages with screenshots, ratings and reviews; pinned apps, folders and bookmarks shared with the Hub; many fixes |
| **v0.0.23** | People find each other again: Reticulum 1.6.2, which current hubs ask for, and a phone nobody has heard yet tries other public hubs; the chat stays still while missed messages come in; several files at once, albums, a page with all files of a chat; edit, delete and react in a conversation's own window; less work with the screen off |
| **v0.0.22** | Messages from friends reach a sleeping phone; the right time also on a phone whose clock was set wrong; silent hubs are left; downloads and updates go on after the connection breaks; big files publish through the public node, and failed publishes are tried again, in Ongoing transactions; one Apps page for open tabs and pinned apps with the search at the bottom; publishing, updating and private apps in new windows; open a .zip from other apps in Dev Mode; block people on any node; Q-Apps follow the chosen node; no coin trades through a public node, because they gave the coin's key away; Send QORT, accounts, seed phrases, drafts and older direct messages fixed |

---

## Hub changes

### Shipped in the Hub

1. **Voice calls: verified link-auth joins are admitted** (since Hub v2.0.0). The Hub used to close
   the audio link of a call placed from a phone (`link-auth-no-participant`), because the phone's
   signed `GC_JOIN` arrived before the Hub had registered the caller.
   `applyVerifiedReticulumLinkAuthJoin` in `electron/src/group-call.ts` now adds the participant
   from a verified join that is bound to that link.
   [`MOBILE_VOICE_HUB_DEV_NOTE.md`](docs/go/hub-notes/MOBILE_VOICE_HUB_DEV_NOTE.md) is the old
   write-up, kept for history.
2. **File transfer: lost chunks are sent again** (since Hub v3.0.0). In `presence_bridge.py`, an ACK
   timeout puts the chunk back in the queue (`retry_chunks`) instead of failing the whole transfer.
   GO runs the same file-transfer code. Two parts of GO's old proposal are in neither app today:
   the receiver doesn't replace an established link that closes, and accepting a transfer again
   starts from zero.
3. **Old history is accepted** (since Hub v3.1.0). Hub v3.0.3 refuses events older than
   30 days on history pages and counts them against the peer that served them. GO therefore serves
   no history older than 29 days, and keeps doing so while v3.0.3 Hubs are in use.

### Still open

| Asked for | Why | Details |
|---|---|---|
| Stop ringing on the account's other devices | A calling Hub signs the cancellation when the call starts, and receivers refuse signatures older than 30 s. A call answered later keeps ringing elsewhere until its 60 s timeout | `cancellationTimestamp` in `src/hooks/useVoiceCall.ts` |
| Own-device DM delivery | The Hub refuses the phone's pull of a DM the Hub just sent (`dm_notification_request_mismatch`) | [`HUB_OWN_DEVICE_DELIVERY.md`](docs/go/hub-notes/HUB_OWN_DEVICE_DELIVERY.md), P1 first |
| Notification sync (`ds1`) | Settings and seen state don't cross between Hub and GO | [`HUB_NOTIFICATION_SYNC.md`](docs/go/hub-notes/HUB_NOTIFICATION_SYNC.md) |
| Chat GIF picker | The Hub shows GO's GIFs but can't pick one | [`HUB_GIF_PICKER.md`](docs/go/hub-notes/HUB_GIF_PICKER.md) |

---

## Mobile-specific work in this fork (overview)

- **Q-Chat file transfer on mobile:** native file staging (`qchatFilePrepare` copies content://
  URIs to app cache + SHA-256), auto save paths, export of completed downloads to public
  Downloads (MediaStore), an **Open** button on received files, renderer-side Ed25519 verification
  of downloader link auth, pending-send persistence across app restarts.
- **Notifications:** single in-place-updating direct-message summary notification
  ("You got N messages from X and Y") with the sender's avatar (fetched in the WebView and passed
  as a data URL — node MIME quirks and OEM skin differences handled), MIUI-aware status
  notification branding, in-app Qortino notifications with auto-dismiss countdown.
- **Performance/battery:** deduped + rate-limited foreground service updates (was ~7 native
  calls/s, now ≤0.2/s), in-memory cache for hot secure-storage keys (−73% bridge reads),
  visibility-aware polling (Reticulum status, balance, dashboard), WASM bcrypt wallet KDF
  (verified byte-identical to bcryptjs), lazy i18n locales (EN + active language only), avatar
  fetch outcome caching.
- **Mobile UX:** tab bar, open tabs and pinned apps with folders, app library list layouts, biometric
  unlock flow (no keyboard pop on autofill), blocked-accounts flows for public/private nodes, Android
  back-button handling, DM voice call UI, drag-to-reorder accounts (long-press lift with
  neighbour slide animation, portrait + landscape, phones + tablets).
- **Payments:** `qortal://pay?…` / `qort:` deep links and payment QR codes open the app straight
  to a pre-filled Send screen; a de-Googled in-app QR scanner (`getUserMedia` + `jsQR`, no Play
  Services) reads payment and address QRs. See
  [`docs/go/PAYMENT_QR_CODES.md`](docs/go/PAYMENT_QR_CODES.md).
- **Chat GIF library:** emoji button also opens a QDN GIF picker (`gif-` IMAGE resources).
  Search, tag chips, most-used, masonry layout, queued/cached loads. Sent as a QDN pointer,
  not a mesh file. Hub port: [`HUB_GIF_PICKER.md`](docs/go/hub-notes/HUB_GIF_PICKER.md).
- **In-app updates:** watches Q-Share publications under the `GO 3.0` name, shows notes +
  progress, and hands the APK to Android's installer.
- **GO version:** Core & settings shows the same `versionName` as the installed APK.

See [`CHANGELOG.md`](CHANGELOG.md) for a version-by-version summary of changes.

## Upstream

Forked from [Qortal/Qortal-Hub](https://gitea.qortal.link/Qortal/Qortal-Hub) — see that repo for
the desktop Hub documentation, i18n guidelines (`docs/i18n_languages.md`), and development docs
(`docs/development.md`). License: GPL-3.0 (unchanged).
