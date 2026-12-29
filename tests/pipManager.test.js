const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const projectRoot = path.resolve(__dirname, '..');
const PLACEHOLDER_ATTR = 'data-instapip-placeholder';
const MOVED_ATTR = 'data-instapip-moved';
const ON_SCREEN = { top: 0, left: 0, right: 400, bottom: 800 };
const OFF_SCREEN = { top: -800, left: 0, right: 400, bottom: 0 };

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

// Just enough of a DOM tree to follow a <video> between two documents.
class FakeElement extends FakeEventTarget {
  constructor(tagName, ownerDocument) {
    super();
    this.tagName = tagName.toUpperCase();
    this.ownerDocument = ownerDocument;
    this.parentNode = null;
    this.children = [];
    this.attributes = new Map();
    this.style = { cssText: '' };
    this.className = '';
    this.rect = null;
  }

  get isConnected() {
    let node = this;
    while (node.parentNode) node = node.parentNode;
    return node === this.ownerDocument?.documentElement;
  }

  insertBefore(node, referenceNode) {
    node.remove();
    node.parentNode = this;
    node.ownerDocument = this.ownerDocument;
    const index = referenceNode ? this.children.indexOf(referenceNode) : -1;
    if (index === -1) this.children.push(node);
    else this.children.splice(index, 0, node);
    return node;
  }

  appendChild(node) {
    return this.insertBefore(node, null);
  }

  append(...nodes) {
    for (const node of nodes) this.appendChild(node);
  }

  remove() {
    if (!this.parentNode) return;
    this.parentNode.children.splice(this.parentNode.children.indexOf(this), 1);
    this.parentNode = null;
  }

  replaceWith(node) {
    const parent = this.parentNode;
    parent.insertBefore(node, this);
    this.remove();
  }

  // Only used to look for a carousel slide; these reels aren't in one.
  closest() {
    return null;
  }

  contains(node) {
    for (let current = node; current; current = current.parentNode) {
      if (current === this) return true;
    }
    return false;
  }

  getAttribute(name) {
    return this.attributes.has(name) ? this.attributes.get(name) : null;
  }

  setAttribute(name, value) {
    this.attributes.set(name, String(value));
  }

  removeAttribute(name) {
    this.attributes.delete(name);
  }

  getBoundingClientRect() {
    if (this.rect) return this.rect;
    const width = parseFloat(this.style.width) || 0;
    const height = parseFloat(this.style.height) || 0;
    return { top: 0, left: 0, right: width, bottom: height, width, height };
  }

  descendants() {
    return this.children.flatMap((child) => [child, ...child.descendants()]);
  }
}

class FakeVideo extends FakeElement {
  constructor(ownerDocument, src, rect) {
    super('video', ownerDocument);
    this.src = src;
    this.paused = true;
    this.rect = { ...rect, width: rect.right - rect.left, height: rect.bottom - rect.top };
    this.style.cssText = 'position: absolute; transform: translateY(800px);';
  }

  play() {
    this.paused = false;
    return Promise.resolve();
  }

  pause() {
    this.paused = true;
  }
}

function makeDocument() {
  const doc = new FakeEventTarget();
  doc.documentElement = new FakeElement('html', doc);
  doc.body = new FakeElement('body', doc);
  doc.head = new FakeElement('head', doc);
  doc.documentElement.append(doc.head, doc.body);
  doc.createElement = (tagName) => new FakeElement(tagName, doc);
  doc.contains = (node) => doc.documentElement.contains(node);
  doc.querySelectorAll = () => doc.documentElement.descendants()
    .filter((el) => el.tagName === 'VIDEO' || el.getAttribute(PLACEHOLDER_ATTR) !== null);
  return doc;
}

function setup() {
  const instagramDocument = makeDocument();
  const pipDocument = makeDocument();
  const pipWindow = new FakeEventTarget();
  pipWindow.document = pipDocument;
  pipWindow.navigator = {};
  pipWindow.close = () => pipWindow.dispatch('pagehide');

  let intervalCallback = null;
  const context = vm.createContext({
    chrome: {
      runtime: { sendMessage() {} },
      storage: { local: { get: async () => ({}), set: async () => {} } },
    },
    console,
    document: instagramDocument,
    documentPictureInPicture: { requestWindow: async () => pipWindow },
    MutationObserver: class {
      observe() {}
      disconnect() {}
    },
    navigator: {},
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
    goNext: () => Promise.resolve(true),
    goPrev: () => Promise.resolve(true),
  });

  for (const file of ['src/content/detectVideo.js', 'src/content/autoNext.js', 'src/content/pipManager.js']) {
    vm.runInContext(fs.readFileSync(path.join(projectRoot, file), 'utf8'), context);
  }

  const addReel = (src, rect) => {
    const container = instagramDocument.createElement('div');
    const video = new FakeVideo(instagramDocument, src, rect);
    container.appendChild(video);
    instagramDocument.body.appendChild(container);
    return { container, video };
  };

  const placeholder = () => instagramDocument.querySelectorAll()
    .find((el) => el.getAttribute(PLACEHOLDER_ATTR) !== null);

  return {
    context,
    instagramDocument,
    pipDocument,
    pipWindow,
    addReel,
    placeholder,
    sync: () => intervalCallback(),
  };
}

test('the real reel video plays inside the PiP window and follows reel changes', async () => {
  const { context, pipDocument, pipWindow, addReel, placeholder, sync } = setup();

  const first = addReel('https://cdn.test/first.mp4', ON_SCREEN);
  await context.togglePip();

  // The video itself moves, so it keeps decoding while the Instagram tab is hidden.
  assert.equal(first.video.parentNode, pipDocument.body);
  assert.equal(first.video.paused, false);
  assert.equal(first.video.style.position, 'static');
  const firstPlaceholder = placeholder();
  assert.equal(firstPlaceholder.parentNode, first.container);
  assert.equal(first.video.getAttribute(MOVED_ATTR), firstPlaceholder.getAttribute(PLACEHOLDER_ATTR));
  assert.equal(firstPlaceholder.style.width, '400px', 'placeholder keeps the reel visible to layout checks');

  sync();
  assert.equal(first.video.parentNode, pipDocument.body, 'no churn while the same reel is active');

  // Instagram's pattern 1: a new <video> becomes the visible reel.
  firstPlaceholder.rect = OFF_SCREEN;
  first.video.rect = OFF_SCREEN; // where it lands once put back in the placeholder's spot
  const second = addReel('https://cdn.test/second.mp4', ON_SCREEN);
  sync();

  assert.equal(second.video.parentNode, pipDocument.body);
  assert.equal(first.video.parentNode, first.container, 'previous reel returns to its spot');
  assert.equal(first.video.style.cssText, 'position: absolute; transform: translateY(800px);');
  assert.equal(first.video.getAttribute(MOVED_ATTR), null);
  assert.equal(firstPlaceholder.isConnected, false);

  // Pattern 2: Instagram reuses the same element with a new source. It is
  // already in the PiP window, so it must stay there.
  second.video.src = 'https://cdn.test/second-updated.mp4';
  sync();
  assert.equal(second.video.parentNode, pipDocument.body);

  // Instagram unmounts the reel that is in the PiP window and mounts another.
  second.container.remove();
  const third = addReel('https://cdn.test/third.mp4', ON_SCREEN);
  sync();

  assert.equal(third.video.parentNode, pipDocument.body);
  assert.equal(second.video.parentNode, null, 'unmounted reel is dropped, not re-inserted');
  assert.equal(second.video.paused, true);

  pipWindow.close();
  assert.equal(third.video.parentNode, third.container, 'closing PiP gives Instagram its video back');
  assert.equal(placeholder(), undefined);
});

test('PiP rebinds when Instagram takes the moved video out of the PiP window', async () => {
  const { context, pipDocument, addReel, placeholder, sync } = setup();

  const first = addReel('https://cdn.test/first.mp4', ON_SCREEN);
  await context.togglePip();

  // What domGuard.js does when React removes the moved video.
  placeholder().remove();
  first.video.remove();
  const second = addReel('https://cdn.test/second.mp4', ON_SCREEN);
  sync();

  assert.equal(second.video.parentNode, pipDocument.body);
  assert.equal(first.video.parentNode, null);
});
