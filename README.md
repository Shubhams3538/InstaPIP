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
   shortcuts (defaults: `Ctrl+Shift+P` toggle PiP, `Ctrl+Shift+Right` next
   reel, `Ctrl+Shift+Left` previous reel; on macOS this is the Control key,
   not Command)
5. To use the shortcuts while another app is focused, set each one's scope to
   **Global** on that same page. Chrome only lets an extension make
   `Ctrl+Shift+0-9` global by default, so this is a one-time manual step.
   Keyboard media keys (previous/next track) also change reels while the PiP
   window is open.
6. Open `instagram.com/reels/`, press the toggle shortcut

The ⏱ button in the floating window's control bar sets auto-next: each click
cycles Off → 10s → 15s → 30s → End. With a time set, the window moves to the
next reel after that much playback, or when the reel ends if it is shorter.
**End** always plays the whole reel, whatever its length, then moves on.
While the window is open, next/previous and auto-next skip image posts (for
example in Saved) and stop at the next video. A carousel counts as whatever its
showing slide is.
Pausing freezes the countdown, and the choice is remembered.

Chrome keeps the shortcuts already assigned to an installed extension. After
updating from an older version, set them on `chrome://extensions/shortcuts`
or remove and re-load the extension to pick up the new defaults.

## Run the regression test

```sh
node --test tests/*.test.js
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

The PiP manager moves Instagram's real `<video>` into the PiP window. Chrome
stops decoding video for media in a hidden tab (another tab, or the browser
window hidden by a desktop/Space switch), so a mirrored copy of a video left
in the Instagram tab turns black as soon as a new reel starts there. A
same-sized placeholder keeps the reel's spot in Instagram's layout, so the
visible-reel check still works, and the video is put back when the reel
changes or PiP closes. It handles both transition patterns Instagram uses:
replacing the `<video>` element (the new one is moved in) and changing the
source of the existing one (already in the PiP window). It observes DOM/source
changes and also rechecks the visible reel every 500ms.

## Architecture

- `manifest.json` - MV3 manifest, registers the content script and the three
  `chrome.commands` shortcuts
- `src/background.js` - routes keyboard shortcut commands to the active tab's
  content script
- `src/content/detectVideo.js` - finds whichever `<video>` has the largest
  visible area on screen (the "active" reel)
- `src/content/navigation.js` - clicks Instagram's own next/prev buttons
  (falls back to simulated arrow-key presses) and skips image posts while the
  PiP window is open
- `src/content/autoNext.js` - the auto-next countdown: counts playback time
  of the reel in the PiP window and advances after the chosen seconds or at
  the reel's end; saves the setting in `chrome.storage.local`
- `src/content/pipManager.js` - opens the Document Picture-in-Picture window,
  moves the active Instagram video into it (leaving a placeholder), builds the
  prev/play-pause/next control bar, registers media-key handlers, and watches
  for reel changes so the PiP window stays in sync whether navigation comes
  from the extension or page
- `src/content/domGuard.js` - runs in the page's context and redirects React's
  `removeChild`/`insertBefore` calls on a moved video to its placeholder, so
  Instagram doesn't throw while the video is in the PiP window
- `src/content/index.js` - listens for messages from the background worker
  and calls the functions above
