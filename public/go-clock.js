/*
 * GO's time on a phone whose clock is wrong.
 *
 * Everything GO signs and judges by time reads Date.now(). This wraps it,
 * before any of GO's code runs, with a correction that starts at 0;
 * src/utils/goClock.ts sets it once the true time is known. The phone's own
 * clock stays readable as __goClock.phoneNow().
 *
 * Only Date.now: new Date() and performance.now() stay the phone's.
 */
(function () {
  'use strict';

  /* Only the Android app has this. The desktop app and the browser keep their
     own Date.now. */
  if (!window.androidBridge) return;

  var phoneNow = Date.now.bind(Date);
  var offsetMs = 0;

  /* Writable and configurable, as the browser's own is. */
  Object.defineProperty(Date, 'now', {
    value: function now() {
      return phoneNow() - offsetMs;
    },
    writable: true,
    configurable: true,
    enumerable: false,
  });

  window.__goClock = {
    phoneNow: phoneNow,
    setOffset: function (ms) {
      offsetMs = ms;
    },
  };
})();
