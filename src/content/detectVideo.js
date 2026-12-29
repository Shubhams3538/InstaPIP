// Finds the reel <video> currently most visible in the viewport.
// Instagram doesn't expose a stable "current reel" attribute, so we pick
// whichever <video> element has the largest visible area on screen.
//
// While a reel plays in the PiP window its <video> lives in the PiP document,
// and a placeholder of the same size holds its spot in Instagram's layout.
// Placeholders compete like videos, so "is the PiP reel still the active one?"
// is answered by Instagram's own layout.
const PIP_PLACEHOLDER_ATTR = 'data-instapip-placeholder';
const placeholderVideos = new WeakMap();

function getVisibleArea(element) {
  const rect = element.getBoundingClientRect();
  let left = Math.max(rect.left, 0);
  let right = Math.min(rect.right, window.innerWidth);

  // Carousel slides (<li>) next to the current one are inside the viewport but
  // cut off by the carousel, so an image slide isn't mistaken for a video one.
  if (element.closest('li')) {
    for (let parent = element.parentElement; parent; parent = parent.parentElement) {
      if (window.getComputedStyle(parent).overflowX === 'visible') continue;
      const clip = parent.getBoundingClientRect();
      left = Math.max(left, clip.left);
      right = Math.min(right, clip.right);
    }
  }

  const visibleWidth = Math.max(0, right - left);
  const visibleHeight = Math.max(0, Math.min(rect.bottom, window.innerHeight) - Math.max(rect.top, 0));
  return visibleWidth * visibleHeight;
}

// The page element that stands for the active reel: its <video>, or the
// placeholder of a <video> that was moved into the PiP window.
function getActiveReelAnchor() {
  const candidates = Array.from(document.querySelectorAll(`video, [${PIP_PLACEHOLDER_ATTR}]`));
  if (!candidates.length) return null;

  let best = null;
  let bestArea = 0;

  for (const candidate of candidates) {
    const area = getVisibleArea(candidate);
    if (area > bestArea) {
      bestArea = area;
      best = candidate;
    }
  }

  return best;
}

function getActiveVideo() {
  const anchor = getActiveReelAnchor();
  if (!anchor || anchor.tagName === 'VIDEO') return anchor;
  return placeholderVideos.get(anchor) || null;
}
