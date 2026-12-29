// The active reel's real <video> is moved into the PiP window rather than
// mirrored. Chrome stops decoding video frames for media in a hidden tab
// (another tab, or the window hidden by a Space switch), so a mirror of a
// video left in the Instagram tab turns black as soon as a new reel starts
// there. A video inside the PiP document belongs to a visible window and keeps
// decoding. A placeholder keeps the reel's spot in Instagram's layout (see
// detectVideo.js) and domGuard.js keeps React from tripping over the move.
const PIP_MOVED_ATTR = 'data-instapip-moved';
const PIP_SYNC_INTERVAL_MS = 500;

let pipWindow = null;
let currentVideo = null;
let currentPlaceholder = null;
let currentVideoCssText = null;
let controlRefs = null;
let syncObserver = null;
let syncInterval = null;
let syncTimer = null;
let nextPlaceholderId = 1;

// Instagram's virtualized feed positions each reel's <video> with an inline
// transform/absolute-position offset. That's meaningless inside the PiP
// window, so reset it; max-width/max-height let the video keep its aspect
// ratio and stay centered by the flex body.
function prepareVideoForPip(video) {
  video.style.position = 'static';
  video.style.transform = 'none';
  video.style.top = 'auto';
  video.style.left = 'auto';
  video.style.right = 'auto';
  video.style.bottom = 'auto';
  video.style.margin = '0';
  video.style.display = 'block';
  video.style.width = 'auto';
  video.style.height = 'auto';
  video.style.maxWidth = '100%';
  video.style.maxHeight = '100%';
  video.style.objectFit = 'contain';
}

function createPlaceholder(video) {
  const rect = video.getBoundingClientRect();
  const placeholder = document.createElement('div');
  placeholder.setAttribute(PIP_PLACEHOLDER_ATTR, String(nextPlaceholderId));
  nextPlaceholderId += 1;

  // Instagram's classes and inline styles usually reproduce the video's box.
  // Pin the size when they don't, so the active-reel check still sees it.
  placeholder.className = video.className;
  placeholder.style.cssText = video.style.cssText;
  video.parentNode.insertBefore(placeholder, video);

  const placed = placeholder.getBoundingClientRect();
  if (placed.width === 0 || placed.height === 0) {
    placeholder.style.width = `${rect.width}px`;
    placeholder.style.height = `${rect.height}px`;
  }

  return placeholder;
}

function moveVideoIntoPip(video) {
  currentPlaceholder = createPlaceholder(video);
  placeholderVideos.set(currentPlaceholder, video);

  currentVideo = video;
  currentVideoCssText = video.style.cssText;
  video.setAttribute(PIP_MOVED_ATTR, currentPlaceholder.getAttribute(PIP_PLACEHOLDER_ATTR));

  prepareVideoForPip(video);
  pipWindow.document.body.insertBefore(video, pipWindow.document.body.firstChild);
  video.play().catch((err) => console.warn('[InstaPIP] play() failed', err));

  controlRefs?.rebind(video);
}

function returnVideoToPage() {
  if (!currentVideo) return;

  const video = currentVideo;
  const placeholder = currentPlaceholder;
  const backInPage = video.ownerDocument === document && document.contains(video);

  video.style.cssText = currentVideoCssText || '';
  video.removeAttribute(PIP_MOVED_ATTR);

  if (backInPage) {
    // Instagram already re-inserted the video itself; nothing to put back.
  } else if (placeholder?.isConnected) {
    placeholder.replaceWith(video);
  } else {
    // Instagram unmounted this reel while it was in the PiP window.
    video.pause();
    video.remove();
  }

  if (placeholder) {
    placeholder.remove();
    placeholderVideos.delete(placeholder);
  }

  currentVideo = null;
  currentPlaceholder = null;
  currentVideoCssText = null;
}

async function togglePip() {
  if (pipWindow) {
    pipWindow.close();
    return;
  }

  if (!('documentPictureInPicture' in window)) {
    console.warn('[InstaPIP] Document Picture-in-Picture is not supported in this browser.');
    return;
  }

  const video = getActiveVideo();
  if (!video) {
    console.warn('[InstaPIP] Could not find an active reel <video> element.');
    return;
  }

  try {
    pipWindow = await documentPictureInPicture.requestWindow({
      width: 300,
      height: 520,
    });
  } catch (err) {
    pipWindow = null;
    console.warn('[InstaPIP] Could not open the Picture-in-Picture window', err);
    return;
  }

  pipWindow.document.documentElement.style.height = '100%';
  pipWindow.document.body.style.height = '100%';
  pipWindow.document.body.style.margin = '0';
  pipWindow.document.body.style.background = '#000';
  pipWindow.document.body.style.overflow = 'hidden';
  pipWindow.document.body.style.display = 'flex';
  pipWindow.document.body.style.alignItems = 'center';
  pipWindow.document.body.style.justifyContent = 'center';

  controlRefs = buildControls(pipWindow);
  moveVideoIntoPip(video);
  startPipSyncWatcher();
  setMediaKeyHandlers(pipWindow, true);
  chrome.runtime.sendMessage({ type: 'pip-opened' });

  pipWindow.addEventListener('pagehide', () => {
    stopPipSyncWatcher();
    setMediaKeyHandlers(pipWindow, false);
    returnVideoToPage();
    controlRefs?.destroy();

    pipWindow = null;
    controlRefs = null;
    chrome.runtime.sendMessage({ type: 'pip-closed' });
  }, { once: true });
}

// Re-evaluate the visible reel instead of assuming Instagram has completed
// its transition after a fixed delay. This also handles scrolling/clicking in
// the webpage while the extension's PiP controls are not being used. When
// Instagram reuses the moved <video> for the next reel by changing its source,
// the PiP window already shows it and nothing needs to happen here.
function syncPipToActiveReel() {
  if (!pipWindow) return;

  // Instagram took the video back (unmounted or re-inserted it).
  if (currentVideo && !pipWindow.document.contains(currentVideo)) {
    returnVideoToPage();
  }

  const active = getActiveVideo();
  if (!active || active === currentVideo) return;

  returnVideoToPage();
  moveVideoIntoPip(active);
}

function schedulePipSync(delay = 50) {
  if (!pipWindow) return;
  clearTimeout(syncTimer);
  syncTimer = setTimeout(syncPipToActiveReel, delay);
}

function startPipSyncWatcher() {
  stopPipSyncWatcher();

  syncObserver = new MutationObserver(() => schedulePipSync());
  syncObserver.observe(document.documentElement, {
    childList: true,
    subtree: true,
    attributes: true,
    attributeFilter: ['src'],
  });

  document.addEventListener('scroll', schedulePipSync, true);
  window.addEventListener('popstate', schedulePipSync);
  syncInterval = setInterval(syncPipToActiveReel, PIP_SYNC_INTERVAL_MS);
}

function stopPipSyncWatcher() {
  syncObserver?.disconnect();
  syncObserver = null;

  document.removeEventListener('scroll', schedulePipSync, true);
  window.removeEventListener('popstate', schedulePipSync);

  clearInterval(syncInterval);
  clearTimeout(syncTimer);
  syncInterval = null;
  syncTimer = null;
}

// An image post has nothing to show in the PiP window and no playback to drive
// auto-next, so navigation skips it while the window is open.
const isPipOpen = () => pipWindow !== null;

function goNextAndSync() {
  return goNext(isPipOpen).finally(() => schedulePipSync(0));
}

function goPrevAndSync() {
  return goPrev(isPipOpen).finally(() => schedulePipSync(0));
}

// Keyboard media keys (and headphone/Control Center next/previous) reach
// Chrome even when another app is focused. The reel plays in the PiP window,
// which has its own media session, so register on both windows.
function setMediaKeyHandlers(win, enabled) {
  const handlers = [
    ['nexttrack', goNextAndSync],
    ['previoustrack', goPrevAndSync],
  ];

  for (const mediaSession of [navigator.mediaSession, win?.navigator?.mediaSession]) {
    if (!mediaSession) continue;
    for (const [action, handler] of handlers) {
      try {
        mediaSession.setActionHandler(action, enabled ? handler : null);
      } catch (err) {
        console.warn(`[InstaPIP] media key "${action}" unavailable`, err);
      }
    }
  }
}

function buildControls(win) {
  const style = win.document.createElement('style');
  style.textContent = `
    .instapip-controls {
      position: absolute;
      bottom: 10px;
      left: 50%;
      transform: translateX(-50%);
      display: flex;
      gap: 10px;
      background: rgba(0, 0, 0, 0.55);
      padding: 6px 12px;
      border-radius: 999px;
    }
    .instapip-controls button {
      background: transparent;
      border: none;
      color: #fff;
      font-size: 18px;
      line-height: 1;
      cursor: pointer;
      padding: 4px 8px;
    }
    .instapip-controls button:hover {
      opacity: 0.7;
    }
    .instapip-controls .instapip-auto-next {
      font-size: 13px;
      min-width: 52px;
    }
  `;
  win.document.head.appendChild(style);

  const bar = win.document.createElement('div');
  bar.className = 'instapip-controls';

  const prevBtn = win.document.createElement('button');
  prevBtn.textContent = '⟨';
  prevBtn.title = 'Previous reel';
  prevBtn.onclick = goPrevAndSync;

  const playPauseBtn = win.document.createElement('button');
  const updatePlayPauseLabel = (video) => {
    playPauseBtn.textContent = video.paused ? '▶' : '⏸';
  };
  playPauseBtn.onclick = () => {
    if (!currentVideo) return;
    if (currentVideo.paused) {
      currentVideo.play().catch((err) => console.warn('[InstaPIP] play() failed', err));
    } else {
      currentVideo.pause();
    }
  };

  const nextBtn = win.document.createElement('button');
  nextBtn.textContent = '⟩';
  nextBtn.title = 'Next reel';
  nextBtn.onclick = goNextAndSync;

  const autoNext = createAutoNext(goNextAndSync);
  const autoNextBtn = win.document.createElement('button');
  autoNextBtn.className = 'instapip-auto-next';
  autoNextBtn.title = 'Auto-next: click to change when to move on (after a set time, or at the end of the reel)';
  const updateAutoNextLabel = () => {
    autoNextBtn.textContent = autoNextLabel(autoNext.getOption());
  };
  autoNextBtn.onclick = () => {
    const option = nextAutoNextOption(autoNext.getOption());
    autoNext.setOption(option);
    updateAutoNextLabel();
    saveAutoNextOption(option);
  };
  updateAutoNextLabel();
  loadAutoNextOption().then((option) => {
    autoNext.setOption(option);
    updateAutoNextLabel();
  });

  bar.append(prevBtn, playPauseBtn, nextBtn, autoNextBtn);
  win.document.body.appendChild(bar);

  let boundVideo = null;
  const handlePlaybackChange = () => {
    if (boundVideo) updatePlayPauseLabel(boundVideo);
  };

  const unbind = () => {
    boundVideo?.removeEventListener('play', handlePlaybackChange);
    boundVideo?.removeEventListener('pause', handlePlaybackChange);
    boundVideo = null;
  };

  return {
    rebind(newVideo) {
      unbind();
      autoNext.bind(newVideo);
      boundVideo = newVideo;
      updatePlayPauseLabel(newVideo);
      newVideo.addEventListener('play', handlePlaybackChange);
      newVideo.addEventListener('pause', handlePlaybackChange);
    },
    destroy() {
      unbind();
      autoNext.unbind();
    },
  };
}
