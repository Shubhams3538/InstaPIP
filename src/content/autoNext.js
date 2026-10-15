// Auto-next: while the PiP window is open, move to the next reel after the
// chosen number of seconds of playback, or when the reel finishes if it is
// shorter. Time is counted from the video's own playback position, so pausing
// the reel freezes the countdown and seeking doesn't count as watching.
const AUTO_NEXT_OPTIONS = [0, 10, 15, 30];
const AUTO_NEXT_STORAGE_KEY = 'autoNextSeconds';
// timeupdate fires every ~250ms during playback; a bigger forward jump is a seek.
const AUTO_NEXT_MAX_TICK_S = 1;
// Instagram loops reels instead of letting them end, so a jump back to the
// start from within this distance of the end means the reel finished.
const AUTO_NEXT_END_MARGIN_S = 1;

function nextAutoNextOption(seconds) {
  const index = AUTO_NEXT_OPTIONS.indexOf(seconds);
  return AUTO_NEXT_OPTIONS[(index + 1) % AUTO_NEXT_OPTIONS.length];
}

async function loadAutoNextSeconds() {
  try {
    const stored = await chrome.storage.local.get(AUTO_NEXT_STORAGE_KEY);
    const seconds = stored[AUTO_NEXT_STORAGE_KEY];
    return AUTO_NEXT_OPTIONS.includes(seconds) ? seconds : 0;
  } catch (err) {
    console.warn('[InstaPIP] could not load the auto-next setting', err);
    return 0;
  }
}

function saveAutoNextSeconds(seconds) {
  chrome.storage.local.set({ [AUTO_NEXT_STORAGE_KEY]: seconds })
    .catch((err) => console.warn('[InstaPIP] could not save the auto-next setting', err));
}

// onAdvance moves to the next reel and returns a promise that settles once
// the navigation attempt is over.
function createAutoNext(onAdvance) {
  let seconds = 0;
  let video = null;
  let elapsed = 0;
  let lastTime = null;
  let advancing = false;

  const reset = () => {
    elapsed = 0;
    lastTime = video ? video.currentTime : null;
  };

  const advance = () => {
    if (advancing || !seconds) return;
    advancing = true;
    Promise.resolve(onAdvance()).finally(() => {
      advancing = false;
      // Also restarts the countdown when there is no next reel to go to.
      reset();
    });
  };

  const handleTimeUpdate = () => {
    const previous = lastTime;
    lastTime = video.currentTime;
    if (!seconds || advancing || previous === null) return;

    const delta = lastTime - previous;
    if (delta > 0 && delta <= AUTO_NEXT_MAX_TICK_S) {
      elapsed += delta;
      if (elapsed >= seconds) advance();
    } else if (delta < 0 && Number.isFinite(video.duration)
      && previous >= video.duration - AUTO_NEXT_END_MARGIN_S) {
      advance();
    }
  };

  const unbind = () => {
    video?.removeEventListener('timeupdate', handleTimeUpdate);
    video?.removeEventListener('ended', advance);
    video?.removeEventListener('loadstart', reset);
    video = null;
    reset();
  };

  return {
    // Instagram changes reels either by swapping in another <video> (bind
    // again) or by loading a new source into the same one (loadstart).
    bind(newVideo) {
      unbind();
      video = newVideo;
      reset();
      video.addEventListener('timeupdate', handleTimeUpdate);
      video.addEventListener('ended', advance);
      video.addEventListener('loadstart', reset);
    },
    unbind,
    getSeconds: () => seconds,
    // A new setting gets a fresh countdown, so cycling 10s -> 15s -> 30s past
    // a value the reel has already played beyond doesn't skip it.
    setSeconds(value) {
      seconds = value;
      reset();
    },
  };
}
