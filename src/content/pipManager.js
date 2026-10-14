let pipWindow = null;
let currentVideo = null;
let currentVideoSource = null;
let currentVideoTime = null;
let currentCaptureStream = null;
let pipVideo = null;
let controlRefs = null;
let syncObserver = null;
let syncInterval = null;
let syncTimer = null;

const PIP_SYNC_INTERVAL_MS = 500;

function getVideoSourceKey(video) {
  return [video.currentSrc, video.src, video.poster].filter(Boolean).join('|');
}

function preparePipVideo(video) {
  video.autoplay = true;
  video.playsInline = true;

  // Audio continues to come from Instagram's original video. Muting the
  // mirror prevents the captured audio track from playing a second time.
  video.muted = true;

  video.style.display = 'block';
  video.style.width = 'auto';
  video.style.height = 'auto';
  video.style.maxWidth = '100%';
  video.style.maxHeight = '100%';
  video.style.objectFit = 'contain';
}

function releaseCaptureStream() {
  if (pipVideo) {
    pipVideo.pause();
    pipVideo.srcObject = null;
    pipVideo.removeAttribute('src');
  }

  if (currentCaptureStream) {
    for (const track of currentCaptureStream.getTracks()) {
      track.stop();
    }
  }

  currentCaptureStream = null;
}

function bindPipToVideo(video) {
  if (!pipWindow || !pipVideo) return;

  releaseCaptureStream();

  currentVideo = video;
  currentVideoSource = getVideoSourceKey(video);
  currentVideoTime = video.currentTime;

  const captureStream = video.captureStream || video.mozCaptureStream;

  if (captureStream) {
    try {
      currentCaptureStream = captureStream.call(video);
      if (currentCaptureStream.getVideoTracks().length === 0) {
        throw new Error('The captured stream did not contain a video track');
      }
      pipVideo.srcObject = currentCaptureStream;
    } catch (err) {
      currentCaptureStream?.getTracks().forEach((track) => track.stop());
      currentCaptureStream = null;
      pipVideo.srcObject = null;
      console.warn('[InstaPIP] captureStream() failed; using the reel URL instead', err);
    }
  }

  // captureStream is available in Chromium, but retaining a URL fallback
  // makes failures visible instead of leaving a permanently black window.
  if (!pipVideo.srcObject) {
    const source = video.currentSrc || video.src;
    if (source) {
      pipVideo.src = source;
      pipVideo.currentTime = video.currentTime || 0;
    }
  }

  pipVideo.play().catch((err) => console.warn('[InstaPIP] mirror play() failed', err));

  if (controlRefs) {
    controlRefs.rebind(video);
  }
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

  pipVideo = pipWindow.document.createElement('video');
  pipVideo.setAttribute('aria-label', 'Current Instagram reel');
  preparePipVideo(pipVideo);
  pipWindow.document.body.appendChild(pipVideo);

  controlRefs = buildControls(pipWindow);
  bindPipToVideo(video);
  startPipSyncWatcher();
  chrome.runtime.sendMessage({ type: 'pip-opened' });

  pipWindow.addEventListener('pagehide', () => {
    stopPipSyncWatcher();
    releaseCaptureStream();
    controlRefs?.destroy();

    pipWindow = null;
    pipVideo = null;
    currentVideo = null;
    currentVideoSource = null;
    currentVideoTime = null;
    controlRefs = null;
    chrome.runtime.sendMessage({ type: 'pip-closed' });
  }, { once: true });
}

// Re-evaluate the visible video instead of assuming Instagram has completed
// its transition after a fixed delay. This also handles scrolling/clicking in
// the webpage while the extension's PiP controls are not being used.
function syncPipToActiveReel() {
  if (!pipWindow) return;

  const active = getActiveVideo();
  if (!active) return;

  const sourceChanged = active === currentVideo
    && getVideoSourceKey(active) !== currentVideoSource;
  // Instagram loops reels by jumping currentTime back to the beginning. In
  // Chromium the captured video track can remain "live" while no longer
  // delivering frames after that jump, producing a black PiP with audio.
  const playbackLooped = active === currentVideo
    && Number.isFinite(currentVideoTime)
    && Number.isFinite(active.currentTime)
    && active.currentTime < currentVideoTime - 0.75;
  const captureEnded = active === currentVideo
    && currentCaptureStream
    && currentCaptureStream.getVideoTracks().length > 0
    && currentCaptureStream.getVideoTracks().every((track) => track.readyState === 'ended');

  if (active !== currentVideo || sourceChanged || playbackLooped || captureEnded) {
    bindPipToVideo(active);
  } else {
    currentVideoTime = active.currentTime;
  }

  // Keep the URL fallback approximately aligned with Instagram's player.
  if (!currentCaptureStream && pipVideo && currentVideo) {
    if (Math.abs(pipVideo.currentTime - currentVideo.currentTime) > 0.75) {
      pipVideo.currentTime = currentVideo.currentTime;
    }

    if (currentVideo.paused && !pipVideo.paused) pipVideo.pause();
    if (!currentVideo.paused && pipVideo.paused) {
      pipVideo.play().catch(() => {});
    }
  }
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
  `;
  win.document.head.appendChild(style);

  const bar = win.document.createElement('div');
  bar.className = 'instapip-controls';

  const prevBtn = win.document.createElement('button');
  prevBtn.textContent = '⟨';
  prevBtn.title = 'Previous reel';
  prevBtn.onclick = () => {
    goPrev().finally(() => schedulePipSync(0));
  };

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
  nextBtn.onclick = () => {
    goNext().finally(() => schedulePipSync(0));
  };

  bar.append(prevBtn, playPauseBtn, nextBtn);
  win.document.body.appendChild(bar);

  let boundVideo = null;
  const handlePlaybackChange = () => {
    if (boundVideo) updatePlayPauseLabel(boundVideo);
  };
  const handleTimeUpdate = () => schedulePipSync(0);

  return {
    rebind(newVideo) {
      boundVideo?.removeEventListener('play', handlePlaybackChange);
      boundVideo?.removeEventListener('pause', handlePlaybackChange);
      boundVideo?.removeEventListener('timeupdate', handleTimeUpdate);

      boundVideo = newVideo;
      updatePlayPauseLabel(newVideo);
      newVideo.addEventListener('play', handlePlaybackChange);
      newVideo.addEventListener('pause', handlePlaybackChange);
      newVideo.addEventListener('timeupdate', handleTimeUpdate);
    },
    destroy() {
      boundVideo?.removeEventListener('play', handlePlaybackChange);
      boundVideo?.removeEventListener('pause', handlePlaybackChange);
      boundVideo?.removeEventListener('timeupdate', handleTimeUpdate);
      boundVideo = null;
    },
  };
}
