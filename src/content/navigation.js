// Instagram keeps old controls around during modal transitions and uses the
// same labels in unrelated parts of the page. Navigation therefore has to be
// scoped to the active reel and limited to visible, enabled buttons.

const NAVIGATION_CHANGE_TIMEOUT_MS = 1400;
// How long a post gets to mount its <video> before it counts as an image.
const VIDEO_MOUNT_TIMEOUT_MS = 2000;
// Stops one press from running through a whole collection of images.
const MAX_SKIPPED_POSTS = 30;
const navigationVideoIds = new WeakMap();
let nextNavigationVideoId = 1;
let navigationQueue = Promise.resolve();

function normalizeAriaLabel(element) {
  return (element.getAttribute('aria-label') || '').trim().toLowerCase();
}

function isVisibleButton(button) {
  if (!button || button.disabled || button.getAttribute('aria-disabled') === 'true') {
    return false;
  }

  const rect = button.getBoundingClientRect();
  if (rect.width <= 0 || rect.height <= 0) return false;
  if (rect.bottom <= 0 || rect.right <= 0) return false;
  if (rect.top >= window.innerHeight || rect.left >= window.innerWidth) return false;

  const style = window.getComputedStyle(button);
  return style.display !== 'none'
    && style.visibility !== 'hidden'
    && style.pointerEvents !== 'none'
    && Number(style.opacity) !== 0;
}

function findNavigationButton(direction) {
  const labelPattern = direction === 'next'
    ? /^(next|forward|go forward|next reel)$/i
    : /^(previous|prev|back|go back|previous reel)$/i;
  // The anchor (not the video) because a reel playing in the PiP window has
  // its <video> in another document; its placeholder stays in the dialog.
  const activeDialog = getActiveReelAnchor()?.closest('[role="dialog"]');
  const scopes = activeDialog ? [activeDialog, document] : [document];

  for (const scope of scopes) {
    const seen = new Set();
    const matches = Array.from(scope.querySelectorAll('[aria-label]'))
      .filter((element) => labelPattern.test(normalizeAriaLabel(element)))
      .map((element) => element.closest('button, [role="button"]'))
      .filter((button) => {
        if (!button || seen.has(button) || !isVisibleButton(button)) return false;
        seen.add(button);
        return true;
      });

    // A carousel's own slide arrows share these labels but sit inside the
    // post's <article>; the arrows that change posts sit outside it.
    if (matches.length > 0) {
      return matches.find((button) => !button.closest('article')) || matches[0];
    }
  }

  return null;
}

function clickNavigationButton(direction) {
  const button = findNavigationButton(direction);
  if (!button) return false;
  button.click();
  return true;
}

function simulateArrowKey(key) {
  const target = getActiveReelAnchor()?.closest('[role="dialog"]') || document;
  const opts = { key, code: key, bubbles: true, cancelable: true };
  target.dispatchEvent(new KeyboardEvent('keydown', opts));
  target.dispatchEvent(new KeyboardEvent('keyup', opts));
}

// Identifies the active video and its source; null when there is no video.
function getVideoState() {
  const video = getActiveVideo();
  if (!video) return null;

  if (!navigationVideoIds.has(video)) {
    navigationVideoIds.set(video, nextNavigationVideoId);
    nextNavigationVideoId += 1;
  }

  const source = video.currentSrc || video.src || video.poster || '';
  return `${navigationVideoIds.get(video)}|${source}`;
}

function getNavigationState() {
  return `${location.href}|${getVideoState()}`;
}

function waitForNavigationChange(previousState, timeoutMs) {
  return new Promise((resolve) => {
    const startedAt = Date.now();

    const check = () => {
      if (getNavigationState() !== previousState) {
        resolve(true);
        return;
      }

      if (Date.now() - startedAt >= timeoutMs) {
        resolve(false);
        return;
      }

      setTimeout(check, 100);
    };

    setTimeout(check, 100);
  });
}

// The URL can change before the previous reel is unmounted, so a video that was
// already there only counts if it is still there once the wait is over.
function waitForPostVideo(previousVideoState) {
  return new Promise((resolve) => {
    const startedAt = Date.now();

    const check = () => {
      const state = getVideoState();
      if (state !== null && state !== previousVideoState) {
        resolve(true);
        return;
      }

      if (Date.now() - startedAt >= VIDEO_MOUNT_TIMEOUT_MS) {
        resolve(state !== null);
        return;
      }

      setTimeout(check, 100);
    };

    check();
  });
}

async function navigateReel(direction) {
  const previousState = getNavigationState();
  const clicked = clickNavigationButton(direction);

  if (!clicked) {
    const key = direction === 'next' ? 'ArrowRight' : 'ArrowLeft';
    console.warn(`[InstaPIP] no visible "${direction}" button found; falling back to ${key}`);
    simulateArrowKey(key);
  }

  if (await waitForNavigationChange(previousState, NAVIGATION_CHANGE_TIMEOUT_MS)) {
    return true;
  }

  // The first click may land on a control Instagram is removing mid-transition.
  // Re-query once so the retry targets the newly mounted active modal.
  if (clickNavigationButton(direction)) {
    return waitForNavigationChange(previousState, NAVIGATION_CHANGE_TIMEOUT_MS);
  }

  return false;
}

// Moves one post, then keeps going the same way past posts without a video for
// as long as shouldSkipImages() holds.
async function navigatePastImages(direction, shouldSkipImages) {
  for (let skipped = 0; ; skipped += 1) {
    const previousVideoState = getVideoState();
    if (!await navigateReel(direction)) return false;
    if (!shouldSkipImages() || await waitForPostVideo(previousVideoState)) return true;
    // Re-checked because the wait is long enough for the PiP window to close.
    if (!shouldSkipImages()) return true;

    if (skipped >= MAX_SKIPPED_POSTS) {
      console.warn(`[InstaPIP] no video found after skipping ${MAX_SKIPPED_POSTS} posts`);
      return true;
    }
  }
}

function queueNavigation(direction, shouldSkipImages = () => false) {
  const run = async () => {
    try {
      const changed = await navigatePastImages(direction, shouldSkipImages);
      if (!changed) {
        console.warn(`[InstaPIP] Instagram did not change reels after ${direction} navigation`);
      }
      return changed;
    } catch (err) {
      console.warn(`[InstaPIP] ${direction} navigation failed`, err);
      return false;
    }
  };

  navigationQueue = navigationQueue.then(run, run);
  return navigationQueue;
}

function goNext(shouldSkipImages) {
  return queueNavigation('next', shouldSkipImages);
}

function goPrev(shouldSkipImages) {
  return queueNavigation('previous', shouldSkipImages);
}
