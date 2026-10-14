# InstaPIP

Chrome extension that floats the current Instagram Reel in an always-on-top
Picture-in-Picture window (visible across tab switches) with keyboard
shortcuts to browse reels and a play/pause + prev/next control bar inside the
floating window.

## Load it in Chrome

1. Go to `chrome://extensions`
2. Enable **Developer mode** (top right)
3. Click **Load unpacked**, select this `instaPIP` folder
4. Go to `chrome://extensions/shortcuts` and confirm/change the three
   shortcuts (defaults: `Alt+Shift+P` toggle PiP, `Alt+Shift+Down` next reel,
   `Alt+Shift+Up` previous reel)
5. Open `instagram.com/reels/`, press the toggle shortcut

## Run the regression test

```sh
node --test tests/pipManager.test.js
```

## Known unknowns (need testing against the live page)

The next/prev button detection in `src/content/navigation.js` searches the
active reel dialog for visible, enabled controls whose accessible labels are
`Next` or `Go back`/`Previous`. If next/prev stops working:

1. Open DevTools on `instagram.com/reels/`, hover the reel to reveal the
   nav arrows, inspect them, and check their real `aria-label` (or nearest
   identifying attribute).
2. Update the regexes in `clickButtonByLabel` calls in `navigation.js`
   accordingly.
3. Check the console for `[InstaPIP]` warnings. They indicate when lookup
   fails and the code falls back to horizontal arrow-key events.

The PiP manager handles both transition patterns Instagram currently uses:
replacing the `<video>` element and changing the source of an existing video.
It observes DOM/source changes, refreshes the captured video track when a reel
loops, and also rechecks the visible reel every 500ms.

## Architecture

- `manifest.json` - MV3 manifest, registers the content script and the three
  `chrome.commands` shortcuts
- `src/background.js` - routes keyboard shortcut commands to the active tab's
  content script
- `src/content/detectVideo.js` - finds whichever `<video>` has the largest
  visible area on screen (the "active" reel)
- `src/content/navigation.js` - clicks Instagram's own next/prev buttons
  (falls back to simulated arrow-key presses)
- `src/content/pipManager.js` - opens the Document Picture-in-Picture window,
  mirrors the active Instagram video with `captureStream()`, builds the
  prev/play-pause/next control bar, and watches for reel/source changes so the
  PiP window stays in sync whether navigation comes from the extension or page
- `src/content/index.js` - listens for messages from the background worker
  and calls the functions above
