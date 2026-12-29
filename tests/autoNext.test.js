const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const projectRoot = path.resolve(__dirname, '..');

class FakeVideo {
  constructor(duration) {
    this.duration = duration;
    this.currentTime = 0;
    this.listeners = new Map();
  }

  addEventListener(type, listener) {
    const listeners = this.listeners.get(type) || new Set();
    listeners.add(listener);
    this.listeners.set(type, listeners);
  }

  removeEventListener(type, listener) {
    this.listeners.get(type)?.delete(listener);
  }

  dispatch(type) {
    for (const listener of this.listeners.get(type) || []) listener();
  }

  // Plays forward in 250ms timeupdate ticks, looping like Instagram's reels.
  play(seconds) {
    for (let played = 0; played < seconds; played += 0.25) {
      this.seek((this.currentTime + 0.25) % this.duration);
    }
  }

  seek(time) {
    this.currentTime = time;
    this.dispatch('timeupdate');
  }
}

function setup({ advanceResult = true } = {}) {
  const storage = {};
  const context = vm.createContext({
    console,
    chrome: {
      storage: {
        local: {
          get: async (key) => (key in storage ? { [key]: storage[key] } : {}),
          set: async (values) => Object.assign(storage, values),
        },
      },
    },
  });
  vm.runInContext(fs.readFileSync(path.join(projectRoot, 'src/content/autoNext.js'), 'utf8'), context);

  let advances = 0;
  const autoNext = context.createAutoNext(() => {
    advances += 1;
    return Promise.resolve(advanceResult);
  });
  const settle = () => new Promise((resolve) => setImmediate(resolve));
  return { context, autoNext, storage, settle, advances: () => advances };
}

test('advances after the chosen seconds of playback', async () => {
  const { autoNext, advances, settle } = setup();
  const video = new FakeVideo(60);
  autoNext.bind(video);
  autoNext.setOption(10);

  video.play(9.5);
  assert.equal(advances(), 0);
  video.play(0.5);
  assert.equal(advances(), 1);

  // Further ticks while the navigation is in flight don't queue more.
  video.play(1);
  assert.equal(advances(), 1);
  await settle();
});

test('advances when a shorter reel finishes instead of letting it loop', () => {
  const { autoNext, advances } = setup();
  const video = new FakeVideo(6);
  autoNext.bind(video);
  autoNext.setOption(15);

  video.play(5.75);
  assert.equal(advances(), 0);
  video.play(0.25); // wraps back to 0
  assert.equal(advances(), 1);
});

test('advances on ended when the video does not loop', () => {
  const { autoNext, advances } = setup();
  const video = new FakeVideo(6);
  autoNext.bind(video);
  autoNext.setOption(30);

  video.dispatch('ended');
  assert.equal(advances(), 1);
});

test('the end option plays the whole reel, however long, then advances', async () => {
  const { autoNext, advances, settle } = setup();
  const video = new FakeVideo(90);
  autoNext.bind(video);
  autoNext.setOption('end');

  video.play(89.75);
  assert.equal(advances(), 0);
  video.play(0.25); // wraps back to 0
  assert.equal(advances(), 1);
  await settle();

  // Rewinding mid-reel is not the end; a non-looping reel's ended event is.
  video.play(40);
  video.seek(5);
  assert.equal(advances(), 1);
  video.dispatch('ended');
  assert.equal(advances(), 2);
});

test('labels every option', () => {
  const { context } = setup();
  assert.deepEqual(
    [0, 10, 15, 30, 'end'].map(context.autoNextLabel),
    ['⏱ Off', '⏱ 10s', '⏱ 15s', '⏱ 30s', '⏱ End'],
  );
});

test('does nothing while off', () => {
  const { autoNext, advances } = setup();
  const video = new FakeVideo(5);
  autoNext.bind(video);

  video.play(40);
  video.dispatch('ended');
  assert.equal(advances(), 0);
});

test('pausing and seeking do not count as watched time', () => {
  const { autoNext, advances } = setup();
  const video = new FakeVideo(120);
  autoNext.bind(video);
  autoNext.setOption(10);

  video.play(5);
  // Paused: no timeupdate events arrive, then playback resumes where it was.
  video.play(4);
  assert.equal(advances(), 0);

  // Seeking forward or back mid-reel is not playback and not a loop.
  video.seek(80);
  video.seek(20);
  assert.equal(advances(), 0);
  video.play(1);
  assert.equal(advances(), 1);
});

test('a new reel restarts the countdown', () => {
  const { autoNext, advances } = setup();
  const first = new FakeVideo(60);
  autoNext.bind(first);
  autoNext.setOption(10);
  first.play(8);

  // Same element, new source.
  first.dispatch('loadstart');
  first.currentTime = 0;
  first.play(8);
  assert.equal(advances(), 0);

  // Another element; the old one no longer drives the timer.
  const second = new FakeVideo(60);
  autoNext.bind(second);
  first.play(20);
  second.play(8);
  assert.equal(advances(), 0);
  second.play(2);
  assert.equal(advances(), 1);
});

test('changing the setting restarts the countdown', () => {
  const { autoNext, advances } = setup();
  const video = new FakeVideo(60);
  autoNext.bind(video);
  autoNext.setOption(30);
  video.play(12);

  autoNext.setOption(10);
  video.play(9);
  assert.equal(advances(), 0);
  video.play(1);
  assert.equal(advances(), 1);
});

test('retries after another full interval when there is no next reel', async () => {
  const { autoNext, advances, settle } = setup({ advanceResult: false });
  const video = new FakeVideo(60);
  autoNext.bind(video);
  autoNext.setOption(10);

  video.play(10);
  assert.equal(advances(), 1);
  await settle();

  video.play(9.5);
  assert.equal(advances(), 1);
  video.play(0.5);
  assert.equal(advances(), 2);
});

test('cycles through the options and persists only valid values', async () => {
  const { context, storage } = setup();
  assert.deepEqual([0, 10, 15, 30, 'end'].map(context.nextAutoNextOption), [10, 15, 30, 'end', 0]);

  assert.equal(await context.loadAutoNextOption(), 0);
  context.saveAutoNextOption(15);
  assert.equal(storage.autoNextSeconds, 15);
  assert.equal(await context.loadAutoNextOption(), 15);

  context.saveAutoNextOption('end');
  assert.equal(await context.loadAutoNextOption(), 'end');

  storage.autoNextSeconds = 7;
  assert.equal(await context.loadAutoNextOption(), 0);
});
