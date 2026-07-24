// Finds the reel <video> currently most visible in the viewport.
// Instagram doesn't expose a stable "current reel" attribute, so we pick
// whichever <video> element has the largest visible area on screen.
function getActiveVideo() {
  const videos = Array.from(document.querySelectorAll('video'));
  if (!videos.length) return null;

  let best = null;
  let bestArea = 0;

  for (const video of videos) {
    const rect = video.getBoundingClientRect();
    const visibleWidth = Math.max(0, Math.min(rect.right, window.innerWidth) - Math.max(rect.left, 0));
    const visibleHeight = Math.max(0, Math.min(rect.bottom, window.innerHeight) - Math.max(rect.top, 0));
    const area = visibleWidth * visibleHeight;
    if (area > bestArea) {
      bestArea = area;
      best = video;
    }
  }

  return best;
}
