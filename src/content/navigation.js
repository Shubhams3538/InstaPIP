// Instagram keeps old controls around during modal transitions and uses the
// same labels in unrelated parts of the page. Navigation therefore has to be
// scoped to the active reel and limited to visible, enabled buttons.

const NAVIGATION_CHANGE_TIMEOUT_MS = 1400;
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

    if (matches.length > 0) return matches[0];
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

function getNavigationState() {
  const video = getActiveVideo();
  let videoId = 'none';

  if (video) {
    if (!navigationVideoIds.has(video)) {
      navigationVideoIds.set(video, nextNavigationVideoId);
      nextNavigationVideoId += 1;
    }
    videoId = navigationVideoIds.get(video);
  }

  const source = video ? (video.currentSrc || video.src || video.poster || '') : '';
  return `${location.href}|${videoId}|${source}`;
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

function queueNavigation(direction) {
  const run = async () => {
    try {
      const changed = await navigateReel(direction);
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

function goNext() {
  return queueNavigation('next');
}

function goPrev() {
  return queueNavigation('previous');
}
