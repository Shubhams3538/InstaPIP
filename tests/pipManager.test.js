const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

class FakeEventTarget {
  constructor() {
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
}

class FakeElement extends FakeEventTarget {
  constructor(tagName) {
    super();
    this.tagName = tagName.toUpperCase();
    this.children = [];
    this.style = {};
  }

  appendChild(child) {
    child.parentNode = this;
    this.children.push(child);
    return child;
  }

  append(...children) {
    for (const child of children) this.appendChild(child);
  }

  setAttribute(name, value) {
    this[name] = value;
  }

  removeAttribute(name) {
    delete this[name];
  }
}

class FakeVideo extends FakeElement {
  constructor(src, rect) {
    super('video');
    this.currentSrc = src;
    this.src = src;
    this.poster = '';
    this.currentTime = 4;
    this.paused = false;
    this.rect = rect;
    this.captureCount = 0;
    this.streams = [];
  }

  getBoundingClientRect() {
    return this.rect;
  }

  captureStream() {
    this.captureCount += 1;
    const track = {
      readyState: 'live',
      stop() {
        this.readyState = 'ended';
      },
    };
    const stream = {
      getTracks: () => [track],
      getVideoTracks: () => [track],
    };
    this.streams.push(stream);
    return stream;
  }

  play() {
    this.paused = false;
    return Promise.resolve();
  }

  pause() {
    this.paused = true;
  }
}

test('PiP follows a replacement video and an in-place source change', async () => {
  const instagramDocument = new FakeEventTarget();
  instagramDocument.documentElement = new FakeElement('html');
  instagramDocument.videos = [];
  instagramDocument.querySelectorAll = () => instagramDocument.videos;

  const pipDocument = {
    documentElement: new FakeElement('html'),
    body: new FakeElement('body'),
    head: new FakeElement('head'),
    createElement(tagName) {
      return tagName === 'video' ? new FakeVideo('', {}) : new FakeElement(tagName);
    },
  };

  const pipWindow = new FakeEventTarget();
  pipWindow.document = pipDocument;
  pipWindow.close = () => pipWindow.dispatch('pagehide');

  let intervalCallback = null;
  const context = vm.createContext({
    chrome: { runtime: { sendMessage() {} } },
    console,
    document: instagramDocument,
    documentPictureInPicture: { requestWindow: async () => pipWindow },
    MutationObserver: class {
      observe() {}
      disconnect() {}
    },
    setInterval(callback) {
      intervalCallback = callback;
      return 1;
    },
    clearInterval() {},
    setTimeout(callback) {
      return { callback };
    },
    clearTimeout() {},
    window: Object.assign(new FakeEventTarget(), {
      documentPictureInPicture: {},
      innerWidth: 1000,
      innerHeight: 1000,
    }),
    goNext() {},
    goPrev() {},
  });

  const projectRoot = path.resolve(__dirname, '..');
  vm.runInContext(
    fs.readFileSync(path.join(projectRoot, 'src/content/detectVideo.js'), 'utf8'),
    context,
  );
  vm.runInContext(
    fs.readFileSync(path.join(projectRoot, 'src/content/pipManager.js'), 'utf8'),
    context,
  );

  const instagramParent = new FakeElement('div');
  const firstVideo = new FakeVideo('https://cdn.test/first.mp4', {
    top: 0,
    left: 0,
    right: 400,
    bottom: 800,
  });
  instagramParent.appendChild(firstVideo);
  instagramDocument.videos = [firstVideo];

  await context.togglePip();

  const mirror = pipDocument.body.children.find((child) => child.tagName === 'VIDEO');
  assert.equal(firstVideo.parentNode, instagramParent, 'Instagram keeps ownership of its video');
  assert.equal(mirror.srcObject, firstVideo.streams[0]);

  const secondVideo = new FakeVideo('https://cdn.test/second.mp4', {
    top: 0,
    left: 0,
    right: 400,
    bottom: 800,
  });
  firstVideo.rect = { top: -800, left: 0, right: 400, bottom: 0 };
  instagramDocument.videos = [firstVideo, secondVideo];
  intervalCallback();

  assert.equal(mirror.srcObject, secondVideo.streams[0]);
  assert.equal(firstVideo.streams[0].getVideoTracks()[0].readyState, 'ended');

  secondVideo.currentSrc = 'https://cdn.test/second-updated.mp4';
  secondVideo.src = secondVideo.currentSrc;
  intervalCallback();

  assert.equal(secondVideo.captureCount, 2);
  assert.equal(mirror.srcObject, secondVideo.streams[1]);

  // A looping reel jumps from near its duration back to zero. Chromium may
  // leave the old captured track alive but stop delivering video frames.
  secondVideo.currentTime = 9;
  intervalCallback();
  secondVideo.currentTime = 0.1;
  intervalCallback();

  assert.equal(secondVideo.captureCount, 3);
  assert.equal(mirror.srcObject, secondVideo.streams[2]);

  pipWindow.close();
  assert.equal(secondVideo.streams[2].getVideoTracks()[0].readyState, 'ended');
});
