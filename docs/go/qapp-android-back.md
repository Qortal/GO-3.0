# Android Back in Q-Apps (Qortal GO)

On a phone, the Android Back button (or the back gesture) is the only way
back. This is what it does while a Q-App is open in Qortal GO, and how a
Q-App can take part.

## What GO does

1. If the app asked to see Back first (below), GO asks it and waits for its
   answer.
2. Otherwise, or if the app answered "nothing to close", GO goes back one
   page in the app, using the history GO keeps for the tab (the same history
   the desktop Hub's back arrow uses: `NAVIGATION_HISTORY`, then
   `NAVIGATE_TO_PATH`).
3. With no page to go back to, Back does what it does elsewhere in GO: Home
   first, then GO goes to the background.

An app whose start page forwards to another one (`/` to `/home`) comes
straight back from step 2. GO notices when it returns to the same page within a
second, and another Back in the next 5 seconds does step 3, so nobody gets
stuck in it.

Apps that keep their pages in `history.pushState` (as Core's Q-App script
reports them) get step 2 without doing anything.

## Closing the app's own layers first

An app with drawers, menus, sheets, dialogs or a viewer over the page can
have Back close the top one instead of leaving the page under it.

### 1. Say that the app listens

Once the app is ready, and again after each reload:

```js
qortalRequest({ action: 'SET_BACK_HANDLER', enabled: true }).catch(() => {});
```

Send it without waiting for it: hosts that don't know the action (older GO
versions, the desktop Hub) answer with an error or not at all.
`enabled: false` stops it.

### 2. Answer each back press

GO posts this to the app's window, to the app's own origin:

```js
{ action: 'ANDROID_BACK', requestedHandler: 'UI', requestId: 'go-back-…' }
```

The app answers at once, with the same `requestId`:

```js
window.addEventListener('message', (event) => {
  // GO posts from its own top window (the app's parent is GO's wrapper frame).
  if (event.source !== window.top) return;
  const msg = event.data;
  if (msg?.action !== 'ANDROID_BACK') return;
  const consumed = closeTopLayer(); // true if something was open and closed
  window.parent.postMessage(
    {
      action: 'ANDROID_BACK_RESULT',
      requestedHandler: 'UI',
      requestId: msg.requestId,
      consumed,
    },
    '*'
  );
});
```

- `consumed: true`: the app closed something. GO does nothing more.
- `consumed: false`: nothing was open. GO goes on with steps 2 and 3 above.
- No answer within 400 ms counts as `false`, so a busy or broken app can't
  trap the user.
- A second press while GO still waits for the answer is ignored.
- If the user leaves the app before it answers, the press is dropped.

Answer `false` rather than going back a page yourself: GO's history and the
app's stay in step that way.

## Notes

- Only the app tab on screen is asked. Widgets never get `ANDROID_BACK`.
- A video in full screen leaves full screen on Back before any of this.
- The code is in `src/components/Apps/qappBack.ts` (protocol) and
  `src/components/Apps/useQappAndroidBack.ts` (the back handler).
