// Runs in the page's own JS context (world: "MAIN"), before Instagram's
// scripts do. Instagram's own player logic checks document visibility to
// decide whether to actually load/play the next reel - it holds back on a
// backgrounded tab even though the browser itself keeps playing media fine.
// Spoofing "always visible" stops Instagram from deferring on its own.
(function () {
  try {
    Object.defineProperty(document, 'hidden', {
      configurable: true,
      get: () => false,
    });
    Object.defineProperty(document, 'visibilityState', {
      configurable: true,
      get: () => 'visible',
    });
    document.hasFocus = () => true;

    document.addEventListener(
      'visibilitychange',
      (event) => event.stopImmediatePropagation(),
      true,
    );
  } catch (err) {
    console.warn('[InstaPIP] visibility spoof failed', err);
  }
})();
