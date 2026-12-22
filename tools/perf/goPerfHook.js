// Measurement builds only (VITE_GO_PERF=1, injected into index.html by
// vite.config.ts before any module runs): a minimal React DevTools hook that,
// while window.__goPerfTrace is true, lists the components each commit
// re-rendered, with their own render time, in window.__goCommits.
//
// Per commit: `rendered` counts the components that really rendered;
// `visited` also counts the ones React only walked past (a memo hit, a
// bailout), which carry a fresh start time too. `top` is the costliest
// rendered names; `did` lists every name in window.__goWatch that rendered,
// whatever its cost (a cheap render can fall out of `top`).
(function () {
  var COMPONENT_TAGS = { 0: 1, 1: 1, 11: 1, 14: 1, 15: 1 };
  // React's PerformedWork flag: set only when the component's render ran
  // (the bit React DevTools' didFiberRender reads).
  var PERFORMED_WORK = 1;
  function nameOf(fiber) {
    var type = fiber.type;
    if (!type) return '?';
    if (typeof type === 'string') return type;
    return (
      type.displayName ||
      type.name ||
      (type.render && (type.render.displayName || type.render.name)) ||
      (type.type && (type.type.displayName || type.type.name)) ||
      'Anonymous'
    );
  }
  window.__goCommits = [];
  window.__goTypes = {};
  // Names as nameOf gives them: a memo() of a named function goes by that
  // function's name (HomeDesktopInner, not HomeDesktop); a forwardRef shows
  // as Anonymous without a displayName (AppViewer has one; it renders
  // whenever its AppViewerContainer does, so it stands for both).
  window.__goWatch = [
    'App',
    'VoiceCallProvider',
    'CallSwitchGuardProvider',
    'AuthenticatedShell',
    'GroupInner',
    'AppsDesktopInner',
    'AppsLibraryDesktopInner',
    'PinnedHomeInner',
    'AppViewer',
    'MobileTopBar',
    'MobileTabBar',
    'HomeDesktopInner',
    'ChatGroup',
    'ChatDirect',
    'WebSocketNotifications',
  ];
  window.__REACT_DEVTOOLS_GLOBAL_HOOK__ = {
    supportsFiber: true,
    renderers: new Map(),
    inject: function () {
      return 1;
    },
    checkDCE: function () {},
    onScheduleFiberRoot: function () {},
    onCommitFiberUnmount: function () {},
    onPostCommitFiberRoot: function () {},
    onCommitFiberRoot: function (_id, root) {
      if (!window.__goPerfTrace) return;
      var host = root.current;
      var start = host.actualStartTime || 0;
      var byName = new Map();
      var rendered = 0;
      var visited = 0;
      var stack = [host];
      while (stack.length) {
        var fiber = stack.pop();
        if (
          COMPONENT_TAGS[fiber.tag] &&
          (fiber.actualStartTime || -1) >= start
        ) {
          visited += 1;
          if (fiber.flags & PERFORMED_WORK) {
            rendered += 1;
            var name = nameOf(fiber);
            byName.set(
              name,
              (byName.get(name) || 0) + (fiber.selfBaseDuration || 0)
            );
            if (
              !window.__goTypes[name] &&
              fiber.type &&
              typeof fiber.type !== 'string'
            ) {
              var fn = fiber.type;
              if (typeof fn !== 'function')
                fn =
                  fn.render || (fn.type && (fn.type.render || fn.type)) || fn;
              window.__goTypes[name] = fn;
            }
          }
        }
        if (fiber.sibling) stack.push(fiber.sibling);
        if (fiber.child) stack.push(fiber.child);
      }
      var top = Array.from(byName.entries())
        .sort(function (a, b) {
          return b[1] - a[1];
        })
        .slice(0, 14)
        .map(function (entry) {
          return entry[0] + ' ' + Math.round(entry[1] * 10) / 10;
        });
      var watch = window.__goWatch || [];
      var did = [];
      for (var i = 0; i < watch.length; i += 1) {
        if (byName.has(watch[i])) did.push(watch[i]);
      }
      window.__goCommits.push({
        t: Math.round(performance.now()),
        rendered: rendered,
        visited: visited,
        top: top,
        did: did,
      });
      if (window.__goCommits.length > 300) window.__goCommits.shift();
    },
  };
})();
