/*
 * GO background player: watches audio and video in this frame and reports
 * them to GO's native player (GoMediaHub.java), which shows them in the
 * notification and on the lock screen and sends Play / Pause / seek back.
 *
 * Injected at document start into every frame (Q-Apps, websites, GO's own
 * page) with WebViewCompat.addDocumentStartJavaScript. The channel object
 * (window.goMediaWatch, WebViewCompat.addWebMessageListener) is taken and
 * removed from the page before any of the page's own scripts run.
 *
 * What counts as media (like Chrome's media notification): not muted, volume
 * above 0, and 5 s or longer (or a live stream). Short sounds and muted
 * autoplay videos never reach the notification.
 *
 * Title: what the page says (navigator.mediaSession, then the element's own
 * label), else what QDN knows about the file that plays (its title or file
 * name), else its embedded tags, else a file name in its address. Cover: the
 * page's artwork, the video poster, the QDN thumbnail, the picture inside the
 * audio file, the picture in the page's player box, a frame of the video, the
 * Q-App's avatar.
 *
 * Nothing here talks to the network except to the node that serves the media
 * (its QDN title and thumbnail, the first part of an audio file for its tags)
 * and to load the page's own cover picture, all of which the page could load
 * anyway. An element marked data-media-private gets no name at all.
 */
(function () {
  'use strict';
  var CHANNEL = 'goMediaWatch';
  var bridge = null;
  try {
    bridge = window[CHANNEL];
  } catch (e) {
    bridge = null;
  }
  if (!bridge || typeof bridge.postMessage !== 'function') return;
  try {
    delete window[CHANNEL];
  } catch (e) {
    /* not configurable: it stays, harmless */
  }
  if (typeof HTMLMediaElement === 'undefined') return;

  var MIN_MEDIA_SEC = 5;
  var SYNC_MS = 15000;
  var GONE_CHECK_MS = 20000;
  var ART_MAX_PX = 512;
  var MAX_PLAYERS = 16;
  var EVENTS = [
    'play',
    'playing',
    'pause',
    'ended',
    'seeked',
    'seeking',
    'ratechange',
    'durationchange',
    'loadedmetadata',
    'volumechange',
    'emptied',
    'waiting',
    'timeupdate',
    'error',
  ];
  var DISCOVERY = ['play', 'playing', 'loadedmetadata', 'volumechange'];

  var fid = randomId();
  var seq = 0;
  var players = new Map();
  var byElement = new WeakMap();
  var handlers = Object.create(null);
  var metadata = null;
  var positionState = null;
  var activeId = null;
  var announced = false;
  // A player of this page was shown to GO: its unload is GO's to hear.
  var reported = false;
  var goneTimer = 0;
  var origPlay = HTMLMediaElement.prototype.play;
  var origPause = HTMLMediaElement.prototype.pause;
  // Taken before the page's own scripts can replace it.
  var pageFetch =
    typeof window.fetch === 'function' ? window.fetch.bind(window) : null;

  // How long GO waits for the node: a title, a document, a picture.
  var TITLE_WAIT_MS = 5000;
  var DOC_WAIT_MS = 12000;
  var PICTURE_WAIT_MS = 15000;
  var TITLE_TRIES = 2;
  var TITLE_RETRY_MS = 60000;
  var MAX_JSON_BYTES = 4 * 1024 * 1024;
  var MAX_PICTURE_BYTES = 8 * 1024 * 1024;
  // Most of an audio file that is read for its tags.
  var TAG_MAX_BYTES = 1024 * 1024;
  var MEDIA_FILE =
    /\.(mp3|m4a|m4b|aac|flac|ogg|oga|opus|wav|weba|wma|aiff?|ape|mka|mp4|m4v|webm|mkv|mov|avi|ogv|3gp|mpe?g|wmv|flv)$/i;
  // A label that only says what the element is.
  var GENERIC_LABEL =
    /^(html5?)?[\s-]*(audio|video|media|music|sound)?[\s-]*(player|preview|controls?|element|track|file|clip)?$/i;

  function randomId() {
    try {
      var a = new Uint32Array(2);
      crypto.getRandomValues(a);
      return a[0].toString(36) + a[1].toString(36);
    } catch (e) {
      return Math.random().toString(36).slice(2) + Date.now().toString(36);
    }
  }

  function send(msg) {
    msg.v = 1;
    msg.f = fid;
    if (msg.t === 'p') reported = true;
    try {
      bridge.postMessage(JSON.stringify(msg));
    } catch (e) {
      /* channel gone (frame closing) */
    }
  }

  // Lets GO's page find the tab this frame belongs to (notification tap).
  function announce() {
    if (announced) return;
    announced = true;
    try {
      if (window.top && window.top !== window) {
        window.top.postMessage({ goMediaFrame: fid }, '*');
      }
    } catch (e) {
      /* no top (detached) */
    }
  }

  // ── Players ──────────────────────────────────────────────────────────

  function track(el) {
    if (!(el instanceof HTMLMediaElement)) return null;
    var rec = byElement.get(el);
    if (rec) return rec;
    if (players.size >= MAX_PLAYERS) pruneOne();
    rec = {
      id: fid + '.' + ++seq,
      el: el,
      shape: '',
      baseShape: '',
      sentAt: 0,
      wasConnected: el.isConnected,
      gone: false,
      art: { key: '', sent: '', pendingFrame: null },
      frameShotAt: 0,
      info: null,
    };
    byElement.set(el, rec);
    players.set(rec.id, rec);
    for (var i = 0; i < EVENTS.length; i++) {
      el.addEventListener(EVENTS[i], onElementEvent, false);
    }
    scheduleGoneCheck();
    return rec;
  }

  function pruneOne() {
    var victim = null;
    players.forEach(function (rec) {
      if (victim) return;
      if (rec.el.paused) victim = rec;
    });
    if (!victim) victim = players.values().next().value;
    if (victim) forget(victim, true);
  }

  function forget(rec, tell) {
    if (!players.has(rec.id)) return;
    players.delete(rec.id);
    rec.gone = true;
    for (var i = 0; i < EVENTS.length; i++) {
      rec.el.removeEventListener(EVENTS[i], onElementEvent, false);
    }
    byElement.delete(rec.el);
    if (activeId === rec.id) activeId = null;
    if (tell) send({ t: 'g', id: rec.id });
  }

  // Players taken out of the page while paused never fire another event.
  function scheduleGoneCheck() {
    if (goneTimer || players.size === 0) return;
    goneTimer = setTimeout(function () {
      goneTimer = 0;
      players.forEach(function (rec) {
        if (rec.wasConnected && !rec.el.isConnected && rec.el.paused) {
          forget(rec, true);
        }
      });
      scheduleGoneCheck();
    }, GONE_CHECK_MS);
  }

  function onDiscovery(event) {
    var el = event.target;
    if (!(el instanceof HTMLMediaElement) || byElement.has(el)) return;
    var rec = track(el);
    if (rec) handle(rec, event.type);
  }

  function onElementEvent(event) {
    var rec = byElement.get(event.currentTarget);
    if (rec) handle(rec, event.type);
  }

  function handle(rec, type) {
    var el = rec.el;
    if (el.isConnected) rec.wasConnected = true;
    if (type === 'timeupdate') {
      maybeShootFrame(rec);
      if (!el.paused && Date.now() - rec.sentAt > SYNC_MS) report(rec, true);
      return;
    }
    if (type === 'play' || type === 'playing') {
      activeId = rec.id;
    }
    if (type === 'pause') {
      // Paused for real (loading a new file pauses without this event).
      rec.nextFile = null;
      // Removing a playing element pauses it; it is gone, not paused.
      setTimeout(function () {
        if (rec.wasConnected && !el.isConnected) forget(rec, true);
        else report(rec, false);
      }, 0);
      return;
    }
    if (type === 'emptied') {
      rec.art = { key: '', sent: '', pendingFrame: null };
      rec.frameShotAt = 0;
      startNextFile(rec);
    }
    // The browser's own play() then fails as it would have.
    if (type === 'error' && rec.lengthHold) rec.lengthHold.go();
    var force =
      type === 'seeked' || type === 'ratechange' || type === 'playing';
    // Looked up first, so this report already says GO should wait for it.
    if (el.paused) prefetch(rec);
    // A start that waited for the length (vivo): held now as any start.
    if (type === 'loadedmetadata' && rec.lengthHold) rec.lengthHold.length();
    report(rec, force);
  }

  // Players looked up before they play, at most this many per window: the
  // title and cover are then known the moment one starts (vivo's music card
  // keeps what the player first shows).
  var PREFETCH_MAX = 6;
  var PREFETCH_WINDOW_MS = 30000;
  var prefetchWindow = { start: 0, count: 0 };

  function prefetch(rec) {
    var el = rec.el;
    if (rec.gone || !el.paused || isPrivate(el)) return;
    var src = srcOf(el);
    if (!src || rec.prefetched === src || !qdnAddress(src)) return;
    if (!eligible(rec, durationOf(rec))) return;
    var now = Date.now();
    if (now - prefetchWindow.start >= PREFETCH_WINDOW_MS) {
      prefetchWindow = { start: now, count: 0 };
    }
    if (prefetchWindow.count >= PREFETCH_MAX) return;
    prefetchWindow.count++;
    rec.prefetched = src;
    loadInfo(rec, true);
    loadArt(rec, true);
  }

  // A player that loads its next file (Q-Share plays a whole album through
  // one element: a new src, then play()) has no length until the file's
  // metadata is in. Meanwhile it is still the same player, loading: were it
  // reported as no media, GO would take the notification down and post it
  // anew once sound plays, and vivo's music card is gone until a long pause.
  var NEXT_FILE_WAIT_MS = 30000;
  // play() usually comes right after the new src (which pauses the element).
  var NEXT_FILE_PLAY_WAIT_MS = 1000;

  // The file the element loads now: its src, or its first <source>. Read
  // from the attribute: el.src turns src="" into the page's own address.
  function wantedSrc(el) {
    try {
      if (el.getAttribute('src')) return el.src;
      var source = el.querySelector('source[src]');
      return source && source.getAttribute('src') ? source.src : '';
    } catch (e) {
      return '';
    }
  }

  function startNextFile(rec) {
    var el = rec.el;
    if (!rec.lastOk || rec.lastSt === 'paused' || !wantedSrc(el)) {
      rec.nextFile = null;
      return;
    }
    rec.nextFile = { at: Date.now() };
    // Looked at again even if the element stays silent.
    setTimeout(function () {
      report(rec, false);
    }, NEXT_FILE_PLAY_WAIT_MS + 50);
    setTimeout(function () {
      report(rec, false);
    }, NEXT_FILE_WAIT_MS + 50);
  }

  // Still waiting for the next file's length; drops the wait when the file
  // failed or went, the element stays paused, or it took too long.
  function nextFileLoading(rec) {
    var next = rec.nextFile;
    if (!next) return false;
    var el = rec.el;
    var age = Date.now() - next.at;
    // A play() GO holds (vivo) came: the element only looks paused.
    var held = !!(rec.startHold || rec.lengthHold);
    if (
      age > NEXT_FILE_WAIT_MS ||
      el.error ||
      !wantedSrc(el) ||
      (el.paused && !held && age > NEXT_FILE_PLAY_WAIT_MS) ||
      !eligible(rec, MIN_MEDIA_SEC)
    ) {
      rec.nextFile = null;
      return false;
    }
    return true;
  }

  // Still looking for this media's title or cover.
  function finding(rec) {
    var info = infoOf(rec);
    if (info && info.busy) return true;
    var art = rec.art;
    return !!(art.key && !art.sent && !art.done && !art.pendingFrame);
  }

  function kindOf(el) {
    if (el.tagName !== 'VIDEO') return 'audio';
    // A <video> playing an audio file has no picture once its metadata is in.
    if (el.readyState >= 1 && el.videoWidth === 0) return 'audio';
    return 'video';
  }

  function durationOf(rec) {
    var el = rec.el;
    if (rec.id === activeId && positionState && positionState.duration > 0) {
      return positionState.duration;
    }
    var d = el.duration;
    if (d === Infinity) return -2;
    return isFinite(d) ? d : -1;
  }

  function positionOf(rec) {
    if (
      rec.id === activeId &&
      positionState &&
      isFinite(positionState.position)
    ) {
      return positionState.position;
    }
    var p = rec.el.currentTime;
    return isFinite(p) ? p : 0;
  }

  function eligible(rec, duration) {
    var el = rec.el;
    if (rec.gone || el.muted || !(el.volume > 0)) return false;
    // Calls and screen shares (a live MediaStream) are not media to
    // control, and GO's own sound effects opt out with this attribute.
    try {
      if (el.srcObject) return false;
    } catch (e) {
      /* no srcObject */
    }
    if (el.hasAttribute('data-go-no-media-session')) return false;
    return duration === -2 || duration >= MIN_MEDIA_SEC;
  }

  function stateOf(el) {
    if (el.ended) return 'ended';
    if (el.paused) return 'paused';
    if (el.seeking || el.readyState < 3) return 'buffering';
    return 'playing';
  }

  function attr(el, name) {
    try {
      var v = el.getAttribute(name);
      return v ? String(v) : '';
    } catch (e) {
      return '';
    }
  }

  function srcOf(el) {
    return el.currentSrc || el.src || '';
  }

  // Media the page marked as private (a chat file): no name leaves it.
  function isPrivate(el) {
    return el.hasAttribute('data-media-private');
  }

  // A file type left in the name: "Song mp3.mp3", "Song.mp3.mp3".
  var TYPE_WORD = /[\s._-]+(mp3|m4a|aac|flac|ogg|opus|wav|mp4|webm|mkv|mov)$/i;

  // "Night_Drive.mp3" → "Night Drive"; "" when it is not an audio or video file.
  function nameFromFile(file) {
    var name = String(file || '').trim();
    if (!MEDIA_FILE.test(name)) return '';
    name = name.replace(MEDIA_FILE, '').replace(/_+/g, ' ').trim();
    return name.replace(TYPE_WORD, '').trim() || name;
  }

  // Letters and digits only, for comparing names.
  function plain(text) {
    return String(text || '')
      .toLowerCase()
      .replace(/[^\p{L}\p{N}]+/gu, '');
  }

  function withoutExtension(text) {
    var t = String(text || '').trim();
    return MEDIA_FILE.test(t) ? t.replace(MEDIA_FILE, '').trim() : t;
  }

  function fileTitle(src) {
    if (!src || /^(blob|data|mediastream):/i.test(src)) return '';
    try {
      var path = new URL(src, location.href).pathname;
      // A file GO's own page opened from the phone: not a name to show.
      if (path.indexOf('/_capacitor_') === 0) return '';
      return nameFromFile(decodeURIComponent(path.split('/').pop() || ''));
    } catch (e) {
      return '';
    }
  }

  // What the element itself says it plays.
  function labelOf(el) {
    var names = ['data-media-title', 'title', 'aria-label', 'data-title'];
    for (var i = 0; i < names.length; i++) {
      var label = attr(el, names[i]).trim();
      if (!label || GENERIC_LABEL.test(label)) continue;
      return nameFromFile(label) || label;
    }
    return '';
  }

  function sessionOf(rec) {
    return rec.id === activeId || players.size === 1 ? metadata : null;
  }

  // What QDN or the file's tags say, when it is about what plays now.
  function infoOf(rec) {
    var info = rec.info;
    return info && info.src === srcOf(rec.el) ? info : null;
  }

  function metaFor(rec) {
    var m = sessionOf(rec);
    var el = rec.el;
    var out = {
      ti: '',
      ar: '',
      al: '',
    };
    if (m) {
      out.ti = withoutExtension(m.title);
      out.ar = String(m.artist || '');
      out.al = String(m.album || '');
    }
    if (isPrivate(el)) return out;
    var info = infoOf(rec);
    if (!out.ti) out.ti = labelOf(el);
    if (!out.ti && info) out.ti = info.title;
    if (!out.ti) out.ti = boxText(el, BOX_TITLE);
    if (!out.ti) out.ti = fileTitle(srcOf(el));
    if (!out.ar) out.ar = attr(el, 'data-media-artist');
    if (!out.ar && info) out.ar = info.artist;
    if (!out.ar) out.ar = publisherOf(el);
    if (!out.ar) out.ar = boxText(el, BOX_ARTIST);
    if (!out.al && info) out.al = info.album;
    return out;
  }

  // Who published a QDN file (a Q-Tube channel, a share's owner): the next
  // best second line when nobody named an artist.
  function publisherOf(el) {
    var a = qdnAddress(srcOf(el));
    return a && a.service !== 'APP' && a.service !== 'WEBSITE' ? a.name : '';
  }

  function clip(text, max) {
    var t = String(text || '');
    return t.length > max ? t.slice(0, max) : t;
  }

  // Never throws: a late answer (a title, a cover) can come after the page
  // went away, and reading it then fails; nothing is left to tell GO.
  function report(rec, force) {
    try {
      reportNow(rec, force);
    } catch (e) {
      /* the page is closing */
    }
  }

  function reportNow(rec, force) {
    if (rec.gone) return;
    var el = rec.el;
    var d = durationOf(rec);
    var ok = eligible(rec, d);
    var st = stateOf(el);
    if (d !== -1) rec.nextFile = null;
    else if (!ok && nextFileLoading(rec)) {
      ok = true;
      st = 'buffering';
    } else if (!ok && rec.lengthHold && audible(el) && knownMedia(el)) {
      // A held start of a QDN song or video that still loads (vivo): shown
      // now, while GO's sound is surely off (see holdForLength).
      ok = true;
    }
    // A start GO holds back a moment for vivo's card: already starting.
    if ((rec.startHold || rec.lengthHold) && st === 'paused') st = 'buffering';
    rec.lastOk = ok;
    rec.lastSt = st;
    var meta = metaFor(rec);
    var msg = {
      t: 'p',
      id: rec.id,
      st: st,
      k: kindOf(el),
      ok: ok,
      ti: clip(meta.ti, 300),
      ar: clip(meta.ar, 200),
      al: clip(meta.al, 200),
      dt: clip(document.title, 300),
      href: clip(location.href, 2048),
      d: d,
      p: positionOf(rec),
      r: el.playbackRate || 1,
      nx: rec.id === activeId && typeof handlers.nexttrack === 'function',
      pv: rec.id === activeId && typeof handlers.previoustrack === 'function',
      sk: d > 0 && isFinite(d),
      ak: rec.art.sent,
      pd: false,
      // Held for GO's go: a start, or a QDN file's start while it loads.
      hs: !!(rec.startHold || (rec.lengthHold && ok)),
    };
    // Same picture as last time: only send when something but the clock moved.
    var shape = [
      msg.st,
      msg.k,
      msg.ok,
      msg.ti,
      msg.ar,
      msg.al,
      msg.dt,
      msg.d,
      msg.r,
      msg.nx,
      msg.pv,
      msg.ak,
    ].join('\u0001');
    var moved = force || shape !== rec.baseShape;
    // Started before sending, so this report says whether GO should wait.
    if (moved && ok && st !== 'paused' && st !== 'ended') {
      loadInfo(rec, false);
      loadArt(rec, false);
    }
    msg.pd = finding(rec);
    var whole = shape + '\u0001' + msg.pd;
    if (!force && whole === rec.shape) return;
    rec.baseShape = shape;
    rec.shape = whole;
    rec.sentAt = Date.now();
    if (ok) announce();
    send(msg);
  }

  function reportAll() {
    players.forEach(function (rec) {
      report(rec, true);
    });
  }

  // ── What QDN knows about the file ────────────────────────────────────

  /**
   * A media address on a node: /arbitrary/<SERVICE>/<name>/<identifier>.
   * Null for everything else (blob:, another site, a file of the app).
   */
  function qdnAddress(src) {
    if (!src || !/^https?:/i.test(src)) return null;
    try {
      var url = new URL(src);
      var m = /^\/arbitrary\/([A-Z][A-Z_]*)\/([^/]+)(?:\/([^/]+))?\/?$/.exec(
        url.pathname
      );
      if (!m || /_PRIVATE$/.test(m[1])) return null;
      return {
        origin: url.origin,
        service: m[1],
        name: decodeURIComponent(m[2]),
        id: decodeURIComponent(m[3] || 'default'),
        path: url.searchParams.get('filepath') || '',
      };
    } catch (e) {
      return null;
    }
  }

  function enc(text) {
    return encodeURIComponent(text);
  }

  function resourceUrl(origin, service, name, id) {
    return origin + '/arbitrary/' + service + '/' + enc(name) + '/' + enc(id);
  }

  function searchUrl(a, service, id, extra) {
    return (
      a.origin +
      '/arbitrary/resources/search?service=' +
      service +
      '&name=' +
      enc(a.name) +
      '&identifier=' +
      enc(id) +
      '&exactmatchnames=true&mode=ALL&' +
      extra
    );
  }

  /** A request that ends after waitMs; until(read) also covers its body. */
  function get(url, waitMs, headers, credentials) {
    var abort =
      typeof AbortController === 'function' ? new AbortController() : null;
    var timer = 0;
    var late = new Promise(function (_, reject) {
      timer = setTimeout(function () {
        if (abort) abort.abort();
        reject(new Error('too slow'));
      }, waitMs);
    });
    var options = { credentials: credentials || 'omit' };
    if (headers) {
      options.headers = headers;
      // Part of the file the player streams: never wait for its cache entry.
      options.cache = 'no-store';
    }
    if (abort) options.signal = abort.signal;
    var done = function () {
      clearTimeout(timer);
    };
    var reply = pageFetch(url, options).then(function (res) {
      if (!res.ok) throw new Error('status ' + res.status);
      return res;
    });
    return {
      abort: function () {
        done();
        if (abort) abort.abort();
      },
      until: function (read) {
        var all = Promise.race([reply.then(read), late]);
        all.then(done, done);
        return all;
      },
    };
  }

  /** The body as bytes, given up as soon as it grows past max. */
  function bodyOf(res, max, request) {
    var length = +(res.headers && res.headers.get('content-length'));
    if (length > max) return Promise.reject(new Error('too big'));
    if (!res.body || !res.body.getReader) {
      return res.arrayBuffer().then(function (buffer) {
        if (buffer.byteLength > max) throw new Error('too big');
        return new Uint8Array(buffer);
      });
    }
    var reader = res.body.getReader();
    var parts = [];
    var total = 0;
    function next() {
      return reader.read().then(function (chunk) {
        if (chunk.done) return join(parts, total);
        parts.push(chunk.value);
        total += chunk.value.length;
        if (total > max) {
          request.abort();
          throw new Error('too big');
        }
        return next();
      });
    }
    return next();
  }

  function getJson(url, waitMs) {
    if (!pageFetch) return Promise.reject(new Error('no fetch'));
    var request = get(url, waitMs);
    return request.until(function (res) {
      return bodyOf(res, MAX_JSON_BYTES, request).then(function (bytes) {
        return JSON.parse(text(bytes, 'utf-8'));
      });
    });
  }

  function sameText(a, b) {
    return String(a || '').toLowerCase() === String(b || '').toLowerCase();
  }

  // Resources with exactly this identifier (the node also matches parts of it).
  function searchExact(a, service, id, extra) {
    return getJson(searchUrl(a, service, id, extra), TITLE_WAIT_MS).then(
      function (rows) {
        return (Array.isArray(rows) ? rows : []).filter(function (row) {
          return row && row.identifier === id && sameText(row.name, a.name);
        });
      }
    );
  }

  function decoded(text) {
    if (!/%[0-9a-f]{2}/i.test(text)) return text;
    try {
      return decodeURIComponent(text);
    } catch (e) {
      return text;
    }
  }

  // "title=Wanderers;author=The%20G;album=…" (Ear-Bump, Q-Music).
  function fieldOf(description, field) {
    var parts = String(description || '').split(';');
    for (var i = 0; i < parts.length; i++) {
      var at = parts[i].indexOf('=');
      if (at > 0 && parts[i].slice(0, at).trim().toLowerCase() === field) {
        return decoded(parts[i].slice(at + 1).trim());
      }
    }
    return '';
  }

  function infoFrom(a, metadata) {
    var m = metadata || {};
    var files = Array.isArray(m.files) ? m.files : [];
    var file = a.path
      ? a.path.split('/').pop()
      : files.length === 1
        ? files[0]
        : '';
    var name = nameFromFile(file);
    var title = fieldOf(m.description, 'title') || withoutExtension(m.title);
    // A share's files all carry the share's own title: there the file name
    // tells them apart. A published song or video has its real title. A
    // file name that begins with the title is that title with extras
    // ("… Official Video"): the title is the cleaner one.
    var media = /AUDIO|VIDEO|VOICE|PODCAST|SONG/.test(a.service);
    var titleFirst =
      media ||
      (plain(title).length >= 3 && plain(name).indexOf(plain(title)) === 0);
    return {
      title: (titleFirst ? title || name : name || title) || '',
      artist:
        fieldOf(m.description, 'author') || fieldOf(m.description, 'artist'),
      album: fieldOf(m.description, 'album'),
    };
  }

  function lookUp(a) {
    var fromSearch = function () {
      return searchExact(
        a,
        a.service,
        a.id,
        'includemetadata=true&limit=5'
      ).then(function (rows) {
        return infoFrom(a, rows.length ? rows[0].metadata : null);
      });
    };
    // The only one that knows the file name; it may have to ask other nodes.
    var fromMetadata = function () {
      return getJson(
        a.origin +
          '/arbitrary/metadata/' +
          a.service +
          '/' +
          enc(a.name) +
          '/' +
          enc(a.id),
        TITLE_WAIT_MS
      ).then(function (m) {
        return infoFrom(a, m);
      });
    };
    var media = /AUDIO|VIDEO|VOICE|PODCAST|SONG/.test(a.service);
    var first = media ? fromSearch : fromMetadata;
    var second = media ? fromMetadata : fromSearch;
    return first()
      .catch(function () {
        return null;
      })
      .then(function (found) {
        if (found && found.title) return found;
        return second().catch(function () {
          return null;
        });
      });
  }

  // Found titles, kept while the page lives (the same song played again).
  var known = new Map();
  var MAX_KNOWN = 100;

  function knownInfo(a) {
    var key = [a.origin, a.service, a.name, a.id, a.path].join('\u0001');
    var hit = known.get(key);
    if (hit) return hit;
    var asked = lookUp(a).then(function (found) {
      if (!found || !found.title) known.delete(key);
      return found;
    });
    known.set(key, asked);
    if (known.size > MAX_KNOWN) known.delete(known.keys().next().value);
    return asked;
  }

  var lastDoc = { url: '', asked: null };

  // Q-Tube: <identifier>_metadata has the whole title and the thumbnail.
  function qtubeDoc(a) {
    var url = resourceUrl(a.origin, 'DOCUMENT', a.name, a.id + '_metadata');
    if (lastDoc.url === url) return lastDoc.asked;
    var asked = getJson(url, DOC_WAIT_MS);
    lastDoc = { url: url, asked: asked };
    asked.catch(function () {
      if (lastDoc.asked === asked) lastDoc = { url: '', asked: null };
    });
    return asked;
  }

  function isQtube(a) {
    return /^qtube_vid_/.test(a.id);
  }

  /** Q-Tube cuts the title it publishes at 50 characters, QDN at 80. */
  function wholeTitle(a, title) {
    if (!isQtube(a) || (title && title.length !== 50 && title.length < 80)) {
      return Promise.resolve('');
    }
    return qtubeDoc(a).then(function (doc) {
      var whole = withoutExtension(doc && doc.title);
      return !title || whole.indexOf(title) === 0 ? whole : '';
    });
  }

  // Looks the title up when the page does not say what plays. {@code early}:
  // before it plays (prefetch), from QDN only; the file's own tags are read
  // only once it plays, and an early look uses none of the tries.
  function loadInfo(rec, early) {
    var el = rec.el;
    if (isPrivate(el)) return;
    var src = srcOf(el);
    var info = infoOf(rec);
    if (info && (info.title || info.busy)) return;
    if (early && info && info.earlyDone) return;
    if (info && (info.tries >= TITLE_TRIES || Date.now() < info.againAt)) {
      return;
    }
    var m = sessionOf(rec);
    if ((m && m.title) || labelOf(el)) return;
    var a = qdnAddress(src);
    if (!a) return;
    if (!info) {
      info = { src: src, title: '', artist: '', album: '', tries: 0 };
      rec.info = info;
    }
    if (early) {
      info.earlyDone = true;
    } else {
      info.tries++;
      info.againAt = Date.now() + TITLE_RETRY_MS;
    }
    info.busy = true;
    var take = function (found) {
      if (!found) return;
      info.title = info.title || clip(found.title, 300);
      info.artist = info.artist || clip(found.artist, 200);
      info.album = info.album || clip(found.album, 200);
    };
    var tell = function () {
      if (!rec.gone && rec.info === info) report(rec, false);
    };
    // Q-Tube's document has the whole title: asked alongside, not after.
    if (isQtube(a)) {
      qtubeDoc(a).catch(function () {
        /* the search may still name it */
      });
    }
    knownInfo(a)
      .then(function (found) {
        take(found);
        tell();
        return wholeTitle(a, info.title);
      })
      .then(function (whole) {
        if (whole) info.title = clip(whole, 300);
        if (info.title || early || kindOf(el) !== 'audio') return null;
        return tagsOf(src).then(take);
      })
      .catch(function () {
        /* no title */
      })
      .then(function () {
        info.busy = false;
        tell();
        // It started playing while the early look found nothing: the full one.
        if (early && !info.title && !el.paused) loadInfo(rec, false);
      })
      .catch(function () {
        /* the page went away while the lookup ran */
      });
  }

  // ── Tags inside an audio file ────────────────────────────────────────

  var tagCache = { src: '', asked: null };

  /** {title, artist, album, picture: Blob} from the file's first part, or null. */
  function tagsOf(src) {
    if (tagCache.src === src && tagCache.asked) return tagCache.asked;
    var asked = readHead(src)
      .then(parseTags)
      .catch(function () {
        return null;
      });
    tagCache = { src: src, asked: asked };
    return asked;
  }

  function join(parts, total) {
    var out = new Uint8Array(total);
    var at = 0;
    for (var i = 0; i < parts.length; i++) {
      out.set(parts[i], at);
      at += parts[i].length;
    }
    return out;
  }

  /** The first bytes of the file: as many as its tags need, 1 MB at most. */
  function readHead(src) {
    if (!pageFetch) return Promise.reject(new Error('no fetch'));
    var request = get(src, PICTURE_WAIT_MS, {
      Range: 'bytes=0-' + (TAG_MAX_BYTES - 1),
    });
    return request.until(function (res) {
      if (!res.body || !res.body.getReader) throw new Error('no stream');
      var reader = res.body.getReader();
      var parts = [];
      var total = 0;
      var want = 16;
      function next() {
        return reader.read().then(function (chunk) {
          if (chunk.value) {
            parts.push(chunk.value);
            total += chunk.value.length;
          }
          var bytes = null;
          while (total >= want) {
            bytes = join(parts, total);
            parts = [bytes];
            var need = Math.min(TAG_MAX_BYTES, tagBytes(bytes));
            if (need <= total) {
              // Enough: stop here, even when the node sends the whole file.
              request.abort();
              return bytes;
            }
            want = need;
          }
          return chunk.done ? join(parts, total) : next();
        });
      }
      return next();
    });
  }

  function u32(b, at) {
    return (
      ((b[at] << 24) | (b[at + 1] << 16) | (b[at + 2] << 8) | b[at + 3]) >>> 0
    );
  }

  function u32le(b, at) {
    return (
      ((b[at + 3] << 24) | (b[at + 2] << 16) | (b[at + 1] << 8) | b[at]) >>> 0
    );
  }

  function synchsafe(b, at) {
    return (
      ((b[at] & 127) << 21) |
      ((b[at + 1] & 127) << 14) |
      ((b[at + 2] & 127) << 7) |
      (b[at + 3] & 127)
    );
  }

  function ascii(b, at, length) {
    var out = '';
    for (var i = at; i < at + length && i < b.length; i++) {
      out += String.fromCharCode(b[i]);
    }
    return out;
  }

  function text(b, encoding) {
    try {
      return new TextDecoder(encoding).decode(b);
    } catch (e) {
      return '';
    }
  }

  function cleanTag(value) {
    // Several values are split by a zero: the first one.
    return String(value || '')
      .split('\u0000')[0]
      .trim();
  }

  /** How many bytes of the file its tags need, judged from those at hand. */
  function tagBytes(b) {
    if (ascii(b, 0, 3) === 'ID3') return 10 + synchsafe(b, 6);
    if (ascii(b, 0, 4) === 'fLaC') {
      var at = 4;
      while (at + 4 <= b.length) {
        var last = (b[at] & 128) !== 0;
        var end = at + 4 + ((b[at + 1] << 16) | (b[at + 2] << 8) | b[at + 3]);
        if (end > b.length) return end;
        if (last) return end;
        at = end;
      }
      return at + 4;
    }
    if (ascii(b, 0, 4) === 'OggS') {
      return oggComment(b) ? b.length : b.length + 65536;
    }
    if (ascii(b, 4, 4) === 'ftyp') {
      var box = 0;
      while (box + 8 <= b.length) {
        var size = u32(b, box);
        var type = ascii(b, box + 4, 4);
        if (type === 'moov') return size >= 8 ? box + size : b.length;
        // The sound comes first: the tags are at the far end.
        if (type === 'mdat' || size < 8) return b.length;
        box += size;
      }
      return box + 8;
    }
    return 0;
  }

  function parseTags(b) {
    var tags = null;
    if (ascii(b, 0, 3) === 'ID3') tags = id3Tags(b);
    else if (ascii(b, 0, 4) === 'fLaC') tags = flacTags(b);
    else if (ascii(b, 0, 4) === 'OggS') tags = vorbisTags(oggComment(b));
    else if (ascii(b, 4, 4) === 'ftyp') tags = mp4Tags(b);
    return tags;
  }

  function pictureOf(b, type) {
    if (!b || b.length < 64) return null;
    var mime = /^image\/[a-z0-9.+-]+$/i.test(type) ? type : 'image/jpeg';
    return new Blob([b], { type: mime });
  }

  function unsynchronised(b) {
    var out = new Uint8Array(b.length);
    var n = 0;
    for (var i = 0; i < b.length; i++) {
      out[n++] = b[i];
      if (b[i] === 255 && b[i + 1] === 0) i++;
    }
    return out.subarray(0, n);
  }

  function id3Text(b) {
    if (b.length < 2) return '';
    var body = b.subarray(1);
    switch (b[0]) {
      case 1:
        if (body[0] === 254 && body[1] === 255) {
          return cleanTag(text(body.subarray(2), 'utf-16be'));
        }
        if (body[0] === 255 && body[1] === 254) body = body.subarray(2);
        return cleanTag(text(body, 'utf-16le'));
      case 2:
        return cleanTag(text(body, 'utf-16be'));
      case 3:
        return cleanTag(text(body, 'utf-8'));
      default:
        return cleanTag(text(body, 'iso-8859-1'));
    }
  }

  function id3Picture(b, old) {
    var at = 1;
    var type = 'image/jpeg';
    if (old) {
      type = /png/i.test(ascii(b, 1, 3)) ? 'image/png' : 'image/jpeg';
      at = 4;
    } else {
      var end = b.indexOf(0, at);
      if (end < 0) return null;
      type = ascii(b, at, end - at);
      at = end + 1;
    }
    var kind = b[at++];
    // The description: two zeros end a UTF-16 one.
    if (b[0] === 1 || b[0] === 2) {
      while (at + 1 < b.length && (b[at] || b[at + 1])) at += 2;
      at += 2;
    } else {
      while (at < b.length && b[at]) at++;
      at += 1;
    }
    return { kind: kind, bytes: b.subarray(at), type: type };
  }

  function id3Tags(b) {
    var version = b[3];
    if (version < 2 || version > 4) return null;
    var flags = b[5];
    var end = Math.min(b.length, 10 + synchsafe(b, 6));
    var body = b.subarray(10, end);
    var whole = (flags & 128) !== 0;
    if (whole && version < 4) body = unsynchronised(body);
    var at = 0;
    if (flags & 64 && version > 2) {
      at = version === 4 ? synchsafe(body, 0) : 4 + u32(body, 0);
    }
    var head = version === 2 ? 6 : 10;
    var out = { title: '', artist: '', album: '', picture: null };
    var front = false;
    var kept = null;
    while (at + head <= body.length && body[at]) {
      var id = ascii(body, at, version === 2 ? 3 : 4);
      var size =
        version === 2
          ? (body[at + 3] << 16) | (body[at + 4] << 8) | body[at + 5]
          : version === 4
            ? synchsafe(body, at + 4)
            : u32(body, at + 4);
      var start = at + head;
      var stop = start + size;
      if (size <= 0 || stop > body.length) break;
      var frame = body.subarray(start, stop);
      if (version > 2) {
        var f = body[at + 9];
        // Packed or encrypted frames are left alone.
        var skip = version === 4 ? f & 12 : f & 192;
        if (version === 4) {
          if (f & 1) frame = frame.subarray(4);
          if (f & 2 || whole) frame = unsynchronised(frame);
        }
        if (skip) {
          at = stop;
          continue;
        }
      }
      if (id === 'TIT2' || id === 'TT2') out.title = id3Text(frame);
      else if (id === 'TPE1' || id === 'TP1') out.artist = id3Text(frame);
      else if (id === 'TALB' || id === 'TAL') out.album = id3Text(frame);
      else if ((id === 'APIC' || id === 'PIC') && !front) {
        var picture = id3Picture(frame, id === 'PIC');
        if (picture && picture.bytes.length >= 64) {
          // 3 is the front cover; any other picture only until it is found.
          front = picture.kind === 3;
          if (front || !kept) kept = picture;
        }
      }
      at = stop;
    }
    // One Blob, for the picture kept: a file may hold thousands.
    out.picture = kept ? pictureOf(kept.bytes, kept.type) : null;
    return out;
  }

  /** A FLAC picture block: also what Ogg files carry, as base64. */
  function flacPicture(b) {
    if (b.length < 32) return null;
    var at = 4;
    var typeLength = u32(b, at);
    var type = ascii(b, at + 4, Math.min(typeLength, 64));
    at += 4 + typeLength;
    if (at + 4 > b.length) return null;
    at += 4 + u32(b, at) + 16;
    if (at + 4 > b.length) return null;
    var size = u32(b, at);
    if (at + 4 + size > b.length) return null;
    return {
      kind: u32(b, 0),
      bytes: b.subarray(at + 4, at + 4 + size),
      type: type,
    };
  }

  function flacTags(b) {
    var out = null;
    var picture = null;
    var at = 4;
    while (at + 4 <= b.length) {
      var type = b[at] & 127;
      var last = (b[at] & 128) !== 0;
      var size = (b[at + 1] << 16) | (b[at + 2] << 8) | b[at + 3];
      var start = at + 4;
      if (start + size > b.length) break;
      var block = b.subarray(start, start + size);
      if (type === 4) out = vorbisTags(block);
      else if (type === 6) {
        var found = flacPicture(block);
        var better =
          !picture || (found && found.kind === 3 && picture.kind !== 3);
        if (found && found.bytes.length >= 64 && better) picture = found;
      }
      if (last) break;
      at = start + size;
    }
    if (!out && !picture) return null;
    out = out || { title: '', artist: '', album: '', picture: null };
    if (picture) out.picture = pictureOf(picture.bytes, picture.type);
    return out;
  }

  /** The comment packet of an Ogg file (Vorbis, Opus), without its name, or null. */
  function oggComment(b) {
    var at = 0;
    var packet = [];
    var total = 0;
    var index = 0;
    while (at + 27 <= b.length && ascii(b, at, 4) === 'OggS') {
      var count = b[at + 26];
      var data = at + 27 + count;
      if (data > b.length) return null;
      for (var i = 0; i < count; i++) {
        var size = b[at + 27 + i];
        if (data + size > b.length) return null;
        if (index === 1) {
          packet.push(b.subarray(data, data + size));
          total += size;
        }
        data += size;
        // Shorter than 255: the packet ends here.
        if (size < 255) {
          if (index === 1) {
            var all = join(packet, total);
            if (ascii(all, 0, 8) === 'OpusTags') return all.subarray(8);
            if (ascii(all, 1, 6) === 'vorbis') return all.subarray(7);
            // An Ogg video or FLAC: not read.
            return new Uint8Array(0);
          }
          index++;
        }
      }
      at = data;
    }
    return null;
  }

  function vorbisTags(b) {
    if (!b || b.length < 8) return null;
    var out = { title: '', artist: '', album: '', picture: null };
    var at = 4 + u32le(b, 0);
    if (at + 4 > b.length) return null;
    var count = u32le(b, at);
    at += 4;
    for (var i = 0; i < count && at + 4 <= b.length; i++) {
      var size = u32le(b, at);
      at += 4;
      if (at + size > b.length) break;
      // Only inside this comment: a file of empty ones must stay linear.
      var eq = at + b.subarray(at, at + size).indexOf(61);
      var key = '';
      if (eq > at && eq - at < 64) {
        key = ascii(b, at, eq - at).toUpperCase();
      }
      var value = b.subarray(eq + 1, at + size);
      if (key === 'TITLE') out.title = cleanTag(text(value, 'utf-8'));
      else if (key === 'ARTIST') out.artist = cleanTag(text(value, 'utf-8'));
      else if (key === 'ALBUM') out.album = cleanTag(text(value, 'utf-8'));
      else if (key === 'METADATA_BLOCK_PICTURE' && !out.picture) {
        var raw = fromBase64(ascii(value, 0, value.length));
        var found = raw && flacPicture(raw);
        if (found) out.picture = pictureOf(found.bytes, found.type);
      }
      at += size;
    }
    return out;
  }

  /** The part of an MP4 box between start and end that holds the box `type`. */
  function mp4Box(b, start, end, type) {
    var at = start;
    while (at + 8 <= end) {
      var size = u32(b, at);
      if (size < 8 || at + size > end) return null;
      if (ascii(b, at + 4, 4) === type) {
        return { start: at + 8, end: at + size };
      }
      at += size;
    }
    return null;
  }

  function mp4Tags(b) {
    var box = mp4Box(b, 0, b.length, 'moov');
    box = box && mp4Box(b, box.start, box.end, 'udta');
    box = box && mp4Box(b, box.start, box.end, 'meta');
    // meta starts with four bytes of version and flags.
    var list = box && mp4Box(b, box.start + 4, box.end, 'ilst');
    if (!list) return null;
    var value = function (type) {
      var item = mp4Box(b, list.start, list.end, type);
      var data = item && mp4Box(b, item.start, item.end, 'data');
      return data && data.end - data.start > 8
        ? {
            type: u32(b, data.start),
            body: b.subarray(data.start + 8, data.end),
          }
        : null;
    };
    var string = function (type) {
      var found = value(type);
      return found ? cleanTag(text(found.body, 'utf-8')) : '';
    };
    var cover = value('covr');
    return {
      title: string('©nam'),
      artist: string('©ART'),
      album: string('©alb'),
      picture: cover
        ? pictureOf(cover.body, cover.type === 14 ? 'image/png' : 'image/jpeg')
        : null,
    };
  }

  function fromBase64(raw) {
    try {
      var bin = atob(String(raw).replace(/\s+/g, ''));
      var out = new Uint8Array(bin.length);
      for (var i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
      return out;
    } catch (e) {
      return null;
    }
  }

  // ── Cover picture ────────────────────────────────────────────────────

  function qdnApp() {
    var m = /^\/(?:render\/)?(APP|WEBSITE)\/([^/?#]+)/i.exec(location.pathname);
    if (!m) return null;
    try {
      return { service: m[1].toUpperCase(), name: decodeURIComponent(m[2]) };
    } catch (e) {
      return null;
    }
  }

  // Cover keys stay short (a data: URL can be 100 KB): FNV-1a of the URL.
  function keyOf(prefix, url) {
    var h = 0x811c9dc5;
    var text = String(url || '');
    for (var i = 0; i < text.length; i++) {
      h ^= text.charCodeAt(i);
      h = Math.imul(h, 0x01000193) >>> 0;
    }
    return prefix + h.toString(36) + '.' + text.length.toString(36);
  }

  function sizeOf(sizes) {
    var best = 0;
    String(sizes || '')
      .split(/\s+/)
      .forEach(function (s) {
        var m = /^(\d+)x(\d+)$/i.exec(s);
        if (m) best = Math.max(best, Math.min(+m[1], +m[2]));
      });
    return best;
  }

  // Players (video.js, GO's own embeds) take the poster away when the video
  // starts, which is when GO wants it: remember the one they had.
  var posterSeen = new WeakMap();

  function watchPosters() {
    if (typeof MutationObserver !== 'function') return;
    try {
      new MutationObserver(function (changes) {
        for (var i = 0; i < changes.length; i++) {
          var el = changes[i].target;
          var was = changes[i].oldValue;
          if (!was || !el || el.tagName !== 'VIDEO') continue;
          if (attr(el, 'poster')) continue;
          posterSeen.set(el, { url: was, src: srcOf(el) });
        }
      }).observe(document, {
        subtree: true,
        attributes: true,
        attributeFilter: ['poster'],
        attributeOldValue: true,
      });
    } catch (e) {
      /* no poster memory */
    }
  }

  function posterOf(el) {
    if (el.tagName !== 'VIDEO') return '';
    var now = attr(el, 'poster');
    if (now) return now;
    var seen = posterSeen.get(el);
    if (!seen) return '';
    // Taken away before the video had an address: it is this video's.
    if (!seen.src) seen.src = srcOf(el);
    return seen.src === srcOf(el) ? seen.url : '';
  }

  /**
   * The picture a published document names: {service, name, identifier},
   * qortal://THUMBNAIL/<name>/<identifier>, a data: picture or a node address.
   */
  function pictureLink(origin, value) {
    if (value && typeof value === 'object') {
      if (!value.name || !value.identifier) return '';
      return resourceUrl(
        origin,
        /^[A-Z_]+$/.test(value.service || '') ? value.service : 'THUMBNAIL',
        value.name,
        value.identifier
      );
    }
    var link = String(value || '');
    var m = /^qortal:\/\/([A-Z_]+)\/([^/]+)\/([^/?#]+)/.exec(link);
    if (m) {
      return resourceUrl(origin, m[1], decoded(m[2]), decoded(m[3]));
    }
    if (/^data:image\//i.test(link)) return link;
    // Only from the node itself: a published document picks no other server.
    try {
      var url = new URL(link, origin);
      // Only a resource: no other kind of request to the node either.
      var resource = /^\/arbitrary\/[A-Z]/.test(url.pathname);
      return link && url.origin === origin && resource ? url.href : '';
    } catch (e) {
      return '';
    }
  }

  /** The thumbnail published for this file, as a list of addresses to try. */
  function qdnCovers(a) {
    var byId = function () {
      return searchExact(a, 'THUMBNAIL', a.id, 'limit=5').then(function (rows) {
        return rows.length
          ? [resourceUrl(a.origin, 'THUMBNAIL', rows[0].name, a.id)]
          : [];
      });
    };
    var video = function () {
      return qtubeDoc(a).then(function (doc) {
        var link = pictureLink(a.origin, doc && doc.videoImage);
        return link ? [link] : [];
      });
    };
    // Q-Share: the share document lists its files and has one thumbnail.
    var share = function () {
      var slug = a.id.slice(0, a.id.lastIndexOf('_') + 1);
      return getJson(
        searchUrl(a, 'DOCUMENT', slug, 'prefix=true&reverse=true&limit=4'),
        TITLE_WAIT_MS
      ).then(function (rows) {
        var ids = (Array.isArray(rows) ? rows : [])
          .filter(function (row) {
            return row && sameText(row.name, a.name) && row.identifier;
          })
          .slice(0, 3);
        function next(i) {
          if (i >= ids.length) return [];
          return getJson(
            resourceUrl(a.origin, 'DOCUMENT', a.name, ids[i].identifier),
            DOC_WAIT_MS
          )
            .then(function (doc) {
              var files = doc && Array.isArray(doc.files) ? doc.files : [];
              var mine = files.some(function (file) {
                return file && file.identifier === a.id;
              });
              var link = mine
                ? pictureLink(a.origin, doc.thumbnail) ||
                  pictureLink(a.origin, doc.videoImage)
                : '';
              return link ? [link] : next(i + 1);
            })
            .catch(function () {
              return next(i + 1);
            });
        }
        return next(0);
      });
    };
    var first = isQtube(a)
      ? video
      : /^qshare_file_.+_/.test(a.id)
        ? share
        : null;
    if (!first) return byId();
    return first()
      .catch(function () {
        return [];
      })
      .then(function (found) {
        return found.length ? found : byId();
      });
  }

  // The player's own box on the page (Torq, video.js, Plyr).
  var PLAYER_BOX =
    '[data-audio-player],[data-video-player],[data-media-player],.video-js,.plyr';
  var MIN_BOX_PICTURE_PX = 48;

  // The player's box, when it holds only this player (two in one box: no
  // telling whose picture or name it shows).
  function boxOf(el) {
    var box = el.closest ? el.closest(PLAYER_BOX) : null;
    if (!box || box.querySelectorAll('audio,video').length > 1) return null;
    return box;
  }

  // What the player's box says plays (Torq: "audio-title" and
  // "audio-publisher"), for media whose address names nothing: a blob: copy
  // of the file, as Torq plays its music.
  var BOX_TITLE = '[data-testid="audio-title"],[data-testid="video-title"]';
  var BOX_ARTIST =
    '[data-testid="audio-publisher"],[data-testid="audio-artist"],' +
    '[data-testid="video-publisher"]';

  function boxText(el, selector) {
    var box = boxOf(el);
    var node = box ? box.querySelector(selector) : null;
    if (!node) return '';
    return String(node.textContent || '')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 300);
  }

  function boxPicture(el) {
    var box = boxOf(el);
    if (!box) return '';
    var best = '';
    var bestSize = 0;
    var images = box.querySelectorAll('img');
    for (var i = 0; i < images.length && i < 40; i++) {
      var img = images[i];
      var size = Math.min(img.naturalWidth || 0, img.naturalHeight || 0);
      if (size < MIN_BOX_PICTURE_PX || size <= bestSize) continue;
      best = img.currentSrc || img.src || '';
      bestSize = size;
    }
    return best;
  }

  /**
   * Where a cover may come from, best first: {key, url}, {key, frame} or
   * {key, find} (asked when its turn comes; gives addresses or a Blob).
   * {@code early} (before it plays): only what costs little, no file tags,
   * no video frame and not yet the app's avatar.
   */
  function artCandidates(rec, early) {
    var list = [];
    var el = rec.el;
    // A private chat video: no frame or poster of it on the lock screen.
    if (isPrivate(el)) return list;
    var src = srcOf(el);
    var m = sessionOf(rec);
    if (m && m.artwork && m.artwork.length) {
      var art = Array.prototype.slice.call(m.artwork).filter(function (a) {
        return a && a.src;
      });
      art.sort(function (a, b) {
        var sa = sizeOf(a.sizes) || 256;
        var sb = sizeOf(b.sizes) || 256;
        // Closest to 512 px, bigger first when tied.
        var da = Math.abs(sa - ART_MAX_PX) + (sa < 256 ? 1000 : 0);
        var db = Math.abs(sb - ART_MAX_PX) + (sb < 256 ? 1000 : 0);
        return da - db;
      });
      art.forEach(function (a) {
        list.push({ key: keyOf('ms:', a.src), url: a.src });
      });
    }
    var poster = posterOf(el);
    if (poster) list.push({ key: keyOf('poster:', poster), url: poster });
    var address = qdnAddress(src);
    if (address) {
      list.push({
        key: keyOf('qdn:', src),
        find: function () {
          return qdnCovers(address);
        },
      });
      if (!early && kindOf(el) === 'audio') {
        list.push({
          key: keyOf('tag:', src),
          find: function () {
            return tagsOf(src).then(function (tags) {
              return tags && tags.picture;
            });
          },
        });
      }
    }
    list.push({
      key: keyOf('box:', src),
      find: function () {
        return Promise.resolve(boxPicture(el));
      },
    });
    if (early) return list;
    if (kindOf(el) === 'video') {
      list.push({ key: keyOf('frame:', src), frame: true });
    }
    var app = qdnApp();
    if (app && app.service === 'APP') {
      list.push({
        key: keyOf('avatar:', app.name),
        url:
          '/arbitrary/THUMBNAIL/' +
          encodeURIComponent(app.name) +
          '/qortal_avatar',
      });
    }
    return list;
  }

  function loadArt(rec, early) {
    var list = artCandidates(rec, early);
    if (!list.length) return;
    var first = list[0].key;
    var now = rec.art;
    if (now.key === first) {
      // Loaded, loading or given up for this set of pictures. An early set
      // that found nothing gives way to the whole list once it plays.
      if (early || !now.early || now.sent) return;
      if (!now.done) {
        now.thenFull = true;
        return;
      }
    }
    // This object stands for the set: a late answer for an older set (the
    // track before, with the same first picture) finds another one here.
    rec.art = { key: first, sent: '', pendingFrame: null, early: !!early };
    tryArt(rec, list, 0, rec.art);
  }

  function tryArt(rec, list, index, set) {
    // A newer set of pictures (next track) took over.
    if (rec.gone || rec.art !== set) return;
    if (index >= list.length) {
      set.done = true;
      if (set.early && set.thenFull && !set.sent) loadArt(rec, false);
      report(rec, false);
      return;
    }
    var c = list[index];
    var next = function () {
      tryArt(rec, list, index + 1, set);
    };
    if (c.frame) {
      // A frame of the video, a few seconds in (maybeShootFrame).
      rec.art.pendingFrame = { list: list, index: index, set: set };
      maybeShootFrame(rec);
      return;
    }
    if (c.find) {
      c.find()
        .then(function (found) {
          var more = [];
          if (found && typeof found === 'object' && !Array.isArray(found)) {
            more.push({ key: c.key, blob: found });
          } else {
            [].concat(found || []).forEach(function (url) {
              more.push({ key: keyOf('found:', url), url: url });
            });
          }
          tryArt(
            rec,
            list.slice(0, index).concat(more, list.slice(index + 1)),
            index,
            set
          );
        })
        .catch(next)
        .catch(function () {
          /* the page went away meanwhile */
        });
      return;
    }
    pictureBlob(c)
      .then(function (blob) {
        // QDN serves pictures as application/octet-stream: the decoder
        // decides what is a picture. Only text and HTML are refused early.
        if (/^(text|application\/(json|xhtml|xml))/i.test(blob.type || '')) {
          throw new Error('not an image');
        }
        if (blob.size > MAX_PICTURE_BYTES) throw new Error('too big');
        return createImageBitmap(blob);
      })
      .then(function (bitmap) {
        var data = toJpeg(bitmap, bitmap.width, bitmap.height);
        if (bitmap.close) bitmap.close();
        if (!data) throw new Error('no picture');
        if (rec.art === set) sendArt(rec, c.key, data);
      })
      .catch(next)
      .catch(function () {
        /* the page went away meanwhile */
      });
  }

  function pictureBlob(c) {
    if (c.blob) return Promise.resolve(c.blob);
    var url;
    try {
      url = new URL(c.url, location.href).href;
    } catch (e) {
      return Promise.reject(e);
    }
    // The node's policy for Q-Apps refuses to fetch a data: address.
    if (/^data:/i.test(url)) {
      var blob = dataBlob(url);
      return blob ? Promise.resolve(blob) : Promise.reject(new Error('data'));
    }
    if (!pageFetch || !/^(https?|blob):/i.test(url)) {
      return Promise.reject(new Error('not loadable'));
    }
    var request = get(url, PICTURE_WAIT_MS, null, 'same-origin');
    return request.until(function (res) {
      return bodyOf(res, MAX_PICTURE_BYTES, request).then(function (bytes) {
        var type = (res.headers && res.headers.get('content-type')) || '';
        return new Blob([bytes], { type: type });
      });
    });
  }

  function dataBlob(url) {
    var comma = url.indexOf(',');
    if (comma < 0 || url.length > MAX_PICTURE_BYTES * 1.4) return null;
    var m = /^data:(image\/[a-z0-9.+-]+)(;[^,]*)?$/i.exec(url.slice(0, comma));
    if (!m || !/;base64$/i.test(m[2] || '')) return null;
    var bytes = fromBase64(decoded(url.slice(comma + 1)));
    return bytes ? new Blob([bytes], { type: m[1] }) : null;
  }

  function toJpeg(source, w, h) {
    if (!(w > 0 && h > 0)) return '';
    var scale = Math.min(1, ART_MAX_PX / Math.max(w, h));
    var cw = Math.max(1, Math.round(w * scale));
    var ch = Math.max(1, Math.round(h * scale));
    try {
      var canvas = document.createElement('canvas');
      canvas.width = cw;
      canvas.height = ch;
      var ctx = canvas.getContext('2d');
      ctx.drawImage(source, 0, 0, cw, ch);
      return canvas.toDataURL('image/jpeg', 0.86);
    } catch (e) {
      // Tainted (another site's picture without CORS) or no canvas.
      return '';
    }
  }

  function tooDark(dataSource) {
    try {
      var c = document.createElement('canvas');
      c.width = 16;
      c.height = 16;
      var ctx = c.getContext('2d');
      ctx.drawImage(dataSource, 0, 0, 16, 16);
      var px = ctx.getImageData(0, 0, 16, 16).data;
      var sum = 0;
      for (var i = 0; i < px.length; i += 4) {
        sum += px[i] * 0.299 + px[i + 1] * 0.587 + px[i + 2] * 0.114;
      }
      return sum / (px.length / 4) < 14;
    } catch (e) {
      return false;
    }
  }

  function maybeShootFrame(rec) {
    var pending = rec.art && rec.art.pendingFrame;
    if (!pending || rec.gone) return;
    if (rec.art !== pending.set) {
      rec.art.pendingFrame = null;
      return;
    }
    var el = rec.el;
    if (el.paused || el.readyState < 2 || !(el.videoWidth > 0)) return;
    var at = el.currentTime;
    var wantAt = rec.frameShotAt ? rec.frameShotAt + 5 : 2.5;
    if (at < wantAt) return;
    rec.frameShotAt = at;
    // Fade-ins start black: look again 5 s later, until 20 s in.
    if (at < 20 && tooDark(el)) return;
    var data = toJpeg(el, el.videoWidth, el.videoHeight);
    rec.art.pendingFrame = null;
    if (data) sendArt(rec, pending.list[pending.index].key, data);
    else tryArt(rec, pending.list, pending.index + 1, pending.set);
  }

  function sendArt(rec, key, data) {
    rec.art.sent = key;
    send({ t: 'a', id: rec.id, ak: key, img: data });
    report(rec, true);
  }

  // ── Howler.js ────────────────────────────────────────────────────────

  // Howler plays through Web Audio unless asked otherwise: no media element,
  // so GO would see nothing (no notification, no lock screen, no title).
  // For a QDN media file GO asks for its HTML5 mode: the same sound through
  // an <audio> element, streamed instead of downloaded whole. Sprites and
  // the app's own files (sound effects) keep Web Audio.
  //
  // Not while a GO call rings or runs: an <audio> element takes Android's
  // audio focus from the call, Web Audio doesn't. GO tells the frames Howler
  // loaded in (they say hello) when a call starts and ends.
  var patchedHowls = typeof WeakSet === 'function' ? new WeakSet() : null;
  var inCall = false;
  var saidHello = false;

  function watchHowler() {
    if (!patchedHowls) return;
    try {
      var had = Object.getOwnPropertyDescriptor(window, 'Howl');
      if (had && !had.configurable) return;
      var current = had && 'value' in had ? had.value : undefined;
      patchHowl(current);
      // Howler sets window.Howl when it loads (UMD build).
      Object.defineProperty(window, 'Howl', {
        configurable: true,
        enumerable: true,
        get: function () {
          return current;
        },
        set: function (value) {
          current = value;
          patchHowl(value);
        },
      });
    } catch (e) {
      /* leave Howler alone */
    }
  }

  function patchHowl(Howl) {
    var proto = typeof Howl === 'function' ? Howl.prototype : null;
    if (!proto || typeof proto.init !== 'function' || patchedHowls.has(proto)) {
      return;
    }
    patchedHowls.add(proto);
    var init = proto.init;
    proto.init = function (options) {
      return init.call(this, streamed(options));
    };
    if (!saidHello) {
      saidHello = true;
      send({ t: 'h' });
    }
  }

  function streamed(options) {
    if (!options || typeof options !== 'object') return options;
    if (inCall || options.html5 || options.sprite) return options;
    var src = [].concat(options.src || [])[0];
    if (typeof src !== 'string') return options;
    var a = null;
    try {
      a = qdnAddress(new URL(src, location.href).href);
    } catch (e) {
      a = null;
    }
    if (!a || a.service === 'APP' || a.service === 'WEBSITE') return options;
    var copy = {};
    for (var key in options) {
      if (Object.prototype.hasOwnProperty.call(options, key)) {
        copy[key] = options[key];
      }
    }
    copy.html5 = true;
    return copy;
  }

  /** The Howl and sound playing this element (HTML5 mode), or null. */
  function howlOf(el) {
    var howler = null;
    try {
      howler = window.Howler;
    } catch (e) {
      return null;
    }
    var howls = howler && Array.isArray(howler._howls) ? howler._howls : [];
    for (var i = 0; i < howls.length && i < 200; i++) {
      var sounds =
        howls[i] && Array.isArray(howls[i]._sounds) ? howls[i]._sounds : [];
      for (var j = 0; j < sounds.length && j < 50; j++) {
        if (sounds[j] && sounds[j]._node === el) {
          return { howl: howls[i], id: sounds[j]._id, sound: sounds[j] };
        }
      }
    }
    return null;
  }

  // ── navigator.mediaSession ───────────────────────────────────────────

  function onSessionChanged() {
    if (!activeId) return;
    var rec = players.get(activeId);
    if (rec) report(rec, false);
  }

  function hookSession() {
    var ms = null;
    try {
      ms = navigator.mediaSession;
    } catch (e) {
      ms = null;
    }
    if (!ms) {
      polyfillSession();
      return;
    }
    var proto = Object.getPrototypeOf(ms);
    try {
      var desc = Object.getOwnPropertyDescriptor(proto, 'metadata');
      if (desc && desc.set && desc.get) {
        Object.defineProperty(proto, 'metadata', {
          configurable: true,
          enumerable: desc.enumerable,
          get: function () {
            return desc.get.call(this);
          },
          set: function (value) {
            desc.set.call(this, value);
            metadata = value || null;
            onSessionChanged();
          },
        });
      }
    } catch (e) {
      /* leave metadata alone */
    }
    try {
      var origSet = proto.setActionHandler;
      if (typeof origSet === 'function') {
        proto.setActionHandler = function (action, handler) {
          var result = origSet.call(this, action, handler);
          handlers[String(action)] =
            typeof handler === 'function' ? handler : null;
          onSessionChanged();
          return result;
        };
      }
    } catch (e) {
      /* leave handlers alone */
    }
    try {
      var origPos = proto.setPositionState;
      if (typeof origPos === 'function') {
        proto.setPositionState = function (state) {
          var result = origPos.call(this, state);
          positionState =
            state && state.duration > 0
              ? {
                  duration: +state.duration,
                  position: +state.position || 0,
                }
              : null;
          return result;
        };
      }
    } catch (e) {
      /* leave position alone */
    }
  }

  // WebViews without navigator.mediaSession: Q-Apps that use it still give
  // GO a title, artist, cover and Next / Previous.
  function polyfillSession() {
    try {
      if (typeof window.MediaMetadata !== 'function') {
        var Meta = function MediaMetadata(init) {
          init = init || {};
          this.title = String(init.title || '');
          this.artist = String(init.artist || '');
          this.album = String(init.album || '');
          this.artwork = (init.artwork || []).map(function (a) {
            var src = '';
            try {
              src = new URL(a.src, location.href).href;
            } catch (e) {
              src = String(a.src || '');
            }
            return { src: src, sizes: a.sizes || '', type: a.type || '' };
          });
        };
        Object.defineProperty(window, 'MediaMetadata', {
          configurable: true,
          writable: true,
          value: Meta,
        });
      }
      var session = {
        playbackState: 'none',
        setActionHandler: function (action, handler) {
          handlers[String(action)] =
            typeof handler === 'function' ? handler : null;
          onSessionChanged();
        },
        setPositionState: function (state) {
          positionState =
            state && state.duration > 0
              ? {
                  duration: +state.duration,
                  position: +state.position || 0,
                }
              : null;
        },
      };
      Object.defineProperty(session, 'metadata', {
        enumerable: true,
        get: function () {
          return metadata;
        },
        set: function (value) {
          metadata = value || null;
          onSessionChanged();
        },
      });
      Object.defineProperty(Navigator.prototype, 'mediaSession', {
        configurable: true,
        get: function () {
          return session;
        },
      });
    } catch (e) {
      /* no polyfill */
    }
  }

  // ── Commands from GO ─────────────────────────────────────────────────

  function callHandler(action, details) {
    var h = handlers[action];
    if (typeof h !== 'function') return false;
    try {
      details = details || {};
      details.action = action;
      h(details);
    } catch (e) {
      /* the page's handler threw */
    }
    return true;
  }

  function clampTime(el, t) {
    if (!(t >= 0)) t = 0;
    var d = el.duration;
    if (isFinite(d) && d > 0 && t > d) t = Math.max(0, d - 0.25);
    return t;
  }

  function onCommand(event) {
    var msg = null;
    try {
      msg = JSON.parse(event && event.data);
    } catch (e) {
      return;
    }
    if (!msg || typeof msg.c !== 'string') return;
    if (msg.c === 'sync') {
      reportAll();
      return;
    }
    if (msg.c === 'call') {
      inCall = msg.on === true;
      return;
    }
    if (msg.c === 'card') {
      cardHold = msg.hold === true;
      return;
    }
    if (msg.c === 'go') {
      var held = players.get(msg.id);
      if (held && held.startHold) held.startHold.go();
      else if (held && held.lengthHold) held.lengthHold.go();
      return;
    }
    var rec = players.get(msg.id);
    if (!rec || rec.gone) return;
    var el = rec.el;
    var own = rec.id === activeId;
    try {
      // Played by Howler: its own calls, so the app's player follows.
      var howl = howlOf(el);
      switch (msg.c) {
        case 'play':
          // Paused from outside (a call took the audio focus): Howler
          // missed it, still thinks it plays and would ignore its own
          // play(), so the element starts and Howler plays on with it.
          if (howl && el.paused && howl.sound._paused === false) {
            var resumed = origPlay.call(el);
            if (resumed && typeof resumed.catch === 'function') {
              resumed.catch(function () {});
            }
            break;
          }
          if (own && callHandler('play')) break;
          if (howl) {
            howl.howl.play(howl.id);
            break;
          }
          var p = origPlay.call(el);
          if (p && typeof p.catch === 'function') p.catch(function () {});
          break;
        case 'pause':
        case 'stop':
          if (own && callHandler(msg.c)) break;
          if (howl) howl.howl.pause(howl.id);
          else el.pause();
          break;
        case 'seek':
          var to = clampTime(el, +msg.to);
          if (own && callHandler('seekto', { seekTime: to, fastSeek: false }))
            break;
          if (howl) howl.howl.seek(to, howl.id);
          else el.currentTime = to;
          break;
        case 'skip':
          var by = +msg.by || 0;
          if (own && by < 0 && callHandler('seekbackward', { seekOffset: -by }))
            break;
          if (own && by > 0 && callHandler('seekforward', { seekOffset: by }))
            break;
          var at = clampTime(el, el.currentTime + by);
          if (howl) howl.howl.seek(at, howl.id);
          else el.currentTime = at;
          break;
        case 'next':
          if (own) callHandler('nexttrack');
          break;
        case 'prev':
          if (own) callHandler('previoustrack');
          break;
        default:
          break;
      }
    } catch (e) {
      /* the element refused */
    }
  }

  // ── vivo's music card ────────────────────────────────────────────────
  // A vivo phone makes its music card for GO's player only while GO plays
  // no sound, about 0.3 s after GO posts the player. Media already loaded
  // sounds 20 ms after play(), too soon. So on vivo (GO says so) a start
  // waits until GO has posted the player and says go, HOLD_MAX_MS at most.
  var HOLD_MAX_MS = 1200;
  // On vivo GO turns this on in the script it injects (GoMediaHub), so a
  // frame's first start is held too, before GO has heard from the frame.
  var CARD_HOLD_AT_START = false;
  var cardHold = CARD_HOLD_AT_START;

  function abortError() {
    var text = 'The play() request was interrupted by a call to pause().';
    try {
      return new DOMException(text, 'AbortError');
    } catch (e) {
      var err = new Error(text);
      err.name = 'AbortError';
      return err;
    }
  }

  // A held element is still paused, so taking it out of the page pauses
  // nothing and drops no start, as it would drop a browser's pending play().
  // A start asked for in the page is dropped once its element left the page;
  // a player never in the page (new Audio()) plays as asked.
  function leftPage(el, inPage) {
    return inPage && !el.isConnected;
  }

  function holdStart(rec, args) {
    var el = rec.el;
    var inPage = el.isConnected;
    var hold = {};
    hold.promise = new Promise(function (resolve, reject) {
      var timer = 0;
      function finish(play) {
        if (rec.startHold !== hold) return;
        rec.startHold = null;
        clearTimeout(timer);
        if (!play || leftPage(el, inPage)) {
          // pause() while held, or the element was taken out of the page:
          // what a browser does to a pending play().
          report(rec, true);
          reject(abortError());
          return;
        }
        var started;
        try {
          started = origPlay.apply(el, args);
        } catch (e) {
          reject(e);
          return;
        }
        if (started && typeof started.then === 'function') {
          started.then(resolve, reject);
        } else {
          resolve();
        }
      }
      hold.go = function () {
        finish(true);
      };
      hold.cancel = function () {
        finish(false);
      };
      rec.startHold = hold;
      timer = setTimeout(hold.go, HOLD_MAX_MS);
    });
    report(rec, true);
    return hold.promise;
  }

  function wantsHold(rec) {
    if (!cardHold || !rec || rec.gone || !rec.el.paused) return false;
    return eligible(rec, durationOf(rec));
  }

  // A start that comes before the file's length is known could not be held:
  // GO can't tell yet whether it shows the player, and the sound may follow
  // the length at once. Q-Tube starts its videos so (video.js calls play() as
  // the file starts loading, besides the autoplay attribute): the sound came
  // 0.1 s before GO heard of the video, and vivo showed no player. While GO
  // holds starts, such a start waits (the file can't play before its length
  // anyway), with the file loading on as if it played:
  // - a QDN song or video is shown to GO at once, while GO's sound is surely
  //   off, and plays when GO says go. Its length can't be waited for: Q-Tube
  //   jumps to where the video was left as soon as the length is in, and
  //   that jump starts GO's sound output, still paused (vivo, 2026-11-30:
  //   length 45.411, output started 45.469, so the card refused the player);
  // - anything else waits for its length, then goes on as any start: held
  //   when GO shows it, else at once.
  // A pause drops it, as a browser drops a pending play().
  var LENGTH_WAIT_MAX_MS = 20000;

  // A file GO knows is a song or a video before its length is in: a QDN
  // AUDIO or VIDEO resource, never a page's sound effect.
  function knownMedia(el) {
    var a = qdnAddress(srcOf(el) || wantedSrc(el));
    return !!a && (a.service === 'AUDIO' || a.service === 'VIDEO');
  }

  // Media GO may show once its length is known: heard, not a call, not GO's
  // own sound.
  function audible(el) {
    try {
      if (el.muted || !(el.volume > 0)) return false;
      if (el.srcObject) return false;
      return !el.hasAttribute('data-go-no-media-session');
    } catch (e) {
      return false;
    }
  }

  function waitsForLength(rec) {
    if (!cardHold || !rec || rec.gone) return false;
    var el = rec.el;
    if (!el.paused || el.readyState >= 1 || !audible(el)) return false;
    return !!(srcOf(el) || wantedSrc(el));
  }

  function holdForLength(rec, args) {
    var el = rec.el;
    var inPage = el.isConnected;
    var hold = {};
    hold.promise = new Promise(function (resolve, reject) {
      var timer = 0;
      function finish(how) {
        if (rec.lengthHold !== hold) return;
        rec.lengthHold = null;
        clearTimeout(timer);
        if (how === 'cancel' || leftPage(el, inPage)) {
          report(rec, true);
          reject(abortError());
          return;
        }
        var started;
        try {
          started =
            how === 'length' && wantsHold(rec)
              ? holdStart(rec, args)
              : origPlay.apply(el, args);
        } catch (e) {
          reject(e);
          return;
        }
        if (started && typeof started.then === 'function') {
          started.then(resolve, reject);
        } else {
          resolve();
        }
      }
      hold.length = function () {
        finish('length');
      };
      // GO posted the player (a QDN song or video): play now. Or GO never
      // answered, or the file failed (the browser's own play() then fails).
      hold.go = function () {
        finish('play');
      };
      hold.cancel = function () {
        finish('cancel');
      };
      rec.lengthHold = hold;
      timer = setTimeout(hold.go, LENGTH_WAIT_MAX_MS);
    });
    loadOn(rec);
    report(rec, true);
    return hold.promise;
  }

  // The autoplay attribute starts a file without any play() at all. While GO
  // holds starts, it comes off as such an element starts loading, and the
  // file is started with play() right then, held as above, as autoplay would
  // start it once it can; the attribute goes back once it started, or the
  // page paused it, or it failed.
  function onLoadStart(event) {
    var el = event.target;
    if (!cardHold || !(el instanceof HTMLMediaElement)) return;
    var rec = byElement.get(el);
    // A new file while a start still waits: that start plays this file.
    if (rec && rec.lengthHold) return;
    if (el.autoplay !== true || !el.paused || !audible(el)) return;
    rec = rec || track(el);
    if (!rec) return;
    try {
      el.autoplay = false;
    } catch (e) {
      return;
    }
    rec.autoplayTaken = true;
    try {
      heldPlay.call(el);
    } catch (e) {
      putBack(rec);
    }
  }

  // While a start waits, the file loads on as if it played: autoplay and
  // play() load the whole file, where preload="metadata" stops at its length.
  function loadOn(rec) {
    if (rec.preloadTaken) return;
    try {
      var was = rec.el.getAttribute('preload');
      if (was !== null && was.toLowerCase() === 'auto') return;
      rec.preloadWas = was;
      rec.el.setAttribute('preload', 'auto');
      rec.preloadTaken = true;
    } catch (e) {
      /* loads as the page set it */
    }
  }

  // Once the start went through (or failed): the page's own attributes back.
  function afterStart(rec, started) {
    if (started && typeof started.then === 'function') {
      started.then(
        function () {
          putBack(rec);
        },
        function () {
          putBack(rec);
        }
      );
    } else {
      putBack(rec);
    }
  }

  function putBack(rec) {
    var el = rec.el;
    try {
      if (rec.autoplayTaken) el.autoplay = true;
      if (rec.preloadTaken) {
        if (rec.preloadWas === null) el.removeAttribute('preload');
        else el.setAttribute('preload', rec.preloadWas);
      }
    } catch (e) {
      /* the page's element refused */
    }
    rec.autoplayTaken = false;
    rec.preloadTaken = false;
  }

  // ── Full screen ──────────────────────────────────────────────────────
  // A phone turns sideways for a full-screen video; one taller than wide
  // (filmed on a phone) stays upright instead. GO can't see the video, so
  // its shape is sent just before the page asks for full screen, and again
  // once full screen has started (QortalWebChromeClient).

  function videoIn(el) {
    if (!el || el.nodeType !== 1) return null;
    if (el.tagName === 'VIDEO') return el;
    var list;
    try {
      list = el.querySelectorAll('video');
    } catch (e) {
      return null;
    }
    var best = null;
    var bestArea = -1;
    for (var i = 0; i < list.length; i++) {
      var v = list[i];
      if (!v.videoWidth || !v.videoHeight) continue;
      // The one playing wins, then the biggest on the page.
      var area = (v.paused ? 0 : 1e9) + v.clientWidth * v.clientHeight;
      if (area > bestArea) {
        best = v;
        bestArea = area;
      }
    }
    return best;
  }

  function sendFullscreenShape(el) {
    var v = videoIn(el);
    if (!v || !v.videoWidth || !v.videoHeight) return;
    send({
      t: 'fs',
      o: v.videoHeight > v.videoWidth ? 'portrait' : 'landscape',
    });
  }

  function wrapFullscreen(proto, name) {
    var orig = proto && proto[name];
    if (typeof orig !== 'function') return;
    proto[name] = function () {
      try {
        sendFullscreenShape(this);
      } catch (e) {
        /* still go full screen */
      }
      return orig.apply(this, arguments);
    };
  }

  // ── Wiring ───────────────────────────────────────────────────────────

  try {
    if (typeof bridge.addEventListener === 'function') {
      bridge.addEventListener('message', onCommand);
    } else {
      bridge.onmessage = onCommand;
    }
  } catch (e) {
    return;
  }

  function heldPlay() {
    var rec = null;
    try {
      rec = track(this);
      if (rec && rec.startHold) return rec.startHold.promise;
      if (rec && rec.lengthHold) return rec.lengthHold.promise;
      var held = null;
      if (wantsHold(rec)) held = holdStart(rec, arguments);
      else if (waitsForLength(rec)) held = holdForLength(rec, arguments);
      if (held) {
        if (rec.autoplayTaken || rec.preloadTaken) afterStart(rec, held);
        return held;
      }
    } catch (e) {
      /* still play */
    }
    var started = origPlay.apply(this, arguments);
    if (rec && (rec.autoplayTaken || rec.preloadTaken))
      afterStart(rec, started);
    return started;
  }

  HTMLMediaElement.prototype.play = heldPlay;

  HTMLMediaElement.prototype.pause = function pause() {
    var rec = byElement.get(this);
    if (rec && rec.lengthHold) rec.lengthHold.cancel();
    if (rec && rec.startHold) rec.startHold.cancel();
    return origPause.apply(this, arguments);
  };

  for (var i = 0; i < DISCOVERY.length; i++) {
    window.addEventListener(DISCOVERY[i], onDiscovery, true);
  }
  window.addEventListener('loadstart', onLoadStart, true);

  if (typeof Element !== 'undefined') {
    wrapFullscreen(Element.prototype, 'requestFullscreen');
    wrapFullscreen(Element.prototype, 'webkitRequestFullscreen');
  }
  document.addEventListener(
    'fullscreenchange',
    function () {
      try {
        if (document.fullscreenElement) {
          sendFullscreenShape(document.fullscreenElement);
        }
      } catch (e) {
        /* nothing to tell */
      }
    },
    true
  );
  hookSession();
  watchPosters();
  watchHowler();

  // Also after the last player left: GO may still show it as loading.
  window.addEventListener('pagehide', function () {
    if (players.size || reported) send({ t: 'u' });
  });
  window.addEventListener('pageshow', function (event) {
    if (event.persisted) reportAll();
  });
})();
