let pipWindow = null;
let currentVideo = null;
let originalParent = null;
let originalNextSibling = null;
let originalStyleCssText = null;
let controlRefs = null;

// Instagram's virtualized feed positions each reel's <video> with an inline
// transform/absolute-position offset (for its place in the scroll list).
// That's meaningless once the node is moved into the PiP window, so strip it.
// Sizing uses max-width/max-height (not a forced 100%/100%) so the video
// shrink-wraps to its own aspect ratio and the flex body can center the
// resulting box - otherwise non-9:16 reels end up letterboxed but pinned to
// the top instead of centered.
function prepareVideoForPip(video) {
  video.style.position = 'static';
  video.style.transform = 'none';
  video.style.top = 'auto';
  video.style.left = 'auto';
  video.style.right = 'auto';
  video.style.bottom = 'auto';
  video.style.margin = '0';
  video.style.width = 'auto';
  video.style.height = 'auto';
  video.style.maxWidth = '100%';
  video.style.maxHeight = '100%';
  video.style.objectFit = 'contain';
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

  video.removeAttribute('disablepictureinpicture');

  originalParent = video.parentNode;
  originalNextSibling = video.nextSibling;
  originalStyleCssText = video.style.cssText;
  currentVideo = video;

  pipWindow = await documentPictureInPicture.requestWindow({
    width: 300,
    height: 520,
  });

  pipWindow.document.documentElement.style.height = '100%';
  pipWindow.document.body.style.height = '100%';
  pipWindow.document.body.style.margin = '0';
  pipWindow.document.body.style.background = '#000';
  pipWindow.document.body.style.overflow = 'hidden';
  pipWindow.document.body.style.display = 'flex';
  pipWindow.document.body.style.alignItems = 'center';
  pipWindow.document.body.style.justifyContent = 'center';

  prepareVideoForPip(video);
  pipWindow.document.body.appendChild(video);
  video.play().catch((err) => console.warn('[InstaPIP] play() failed', err));

  controlRefs = buildControls(pipWindow, video);
  chrome.runtime.sendMessage({ type: 'pip-opened' });

  pipWindow.addEventListener('pagehide', () => {
    restoreCurrentVideo();
    pipWindow = null;
    currentVideo = null;
    controlRefs = null;
    chrome.runtime.sendMessage({ type: 'pip-closed' });
  });
}

function restoreCurrentVideo() {
  if (currentVideo && originalParent) {
    currentVideo.style.cssText = originalStyleCssText || '';
    originalParent.insertBefore(currentVideo, originalNextSibling);
  }
}

// Called after a next/prev navigation so the PiP window keeps showing
// whatever reel is now active, instead of the one it was opened with.
function syncPipToActiveReel() {
  if (!pipWindow) return;

  const active = getActiveVideo();
  if (!active || active === currentVideo) return;

  restoreCurrentVideo();

  originalParent = active.parentNode;
  originalNextSibling = active.nextSibling;
  originalStyleCssText = active.style.cssText;
  currentVideo = active;

  active.removeAttribute('disablepictureinpicture');
  prepareVideoForPip(active);
  pipWindow.document.body.insertBefore(active, pipWindow.document.body.firstChild);
  active.play().catch((err) => console.warn('[InstaPIP] play() failed', err));

  if (controlRefs) {
    controlRefs.rebind(active);
  }
}

function buildControls(win, video) {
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
    goPrev();
    setTimeout(syncPipToActiveReel, 400);
  };

  const playPauseBtn = win.document.createElement('button');
  const updatePlayPauseLabel = (v) => {
    playPauseBtn.textContent = v.paused ? '▶' : '⏸';
  };
  playPauseBtn.onclick = () => {
    if (currentVideo.paused) currentVideo.play();
    else currentVideo.pause();
  };

  const nextBtn = win.document.createElement('button');
  nextBtn.textContent = '⟩';
  nextBtn.title = 'Next reel';
  nextBtn.onclick = () => {
    goNext();
    setTimeout(syncPipToActiveReel, 400);
  };

  bar.append(prevBtn, playPauseBtn, nextBtn);
  win.document.body.appendChild(bar);

  updatePlayPauseLabel(video);
  video.addEventListener('play', () => updatePlayPauseLabel(video));
  video.addEventListener('pause', () => updatePlayPauseLabel(video));

  return {
    rebind(newVideo) {
      updatePlayPauseLabel(newVideo);
      newVideo.addEventListener('play', () => updatePlayPauseLabel(newVideo));
      newVideo.addEventListener('pause', () => updatePlayPauseLabel(newVideo));
    },
  };
}
