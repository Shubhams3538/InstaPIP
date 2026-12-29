const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

function makeButton(label, { visible = true } = {}) {
  return {
    clicked: false,
    disabled: false,
    getAttribute(name) {
      if (name === 'aria-label') return label;
      return null;
    },
    getBoundingClientRect() {
      return visible
        ? { top: 10, left: 10, right: 50, bottom: 50, width: 40, height: 40 }
        : { top: 0, left: 0, right: 0, bottom: 0, width: 0, height: 0 };
    },
    closest() {
      return this;
    },
    click() {
      this.clicked = true;
    },
  };
}

test('navigation selects the visible button inside the active reel dialog', () => {
  const hiddenStaleNext = makeButton('Next', { visible: false });
  const unrelatedBack = makeButton('Back to profile');
  const activeNext = makeButton('Next');
  const activePrevious = makeButton('Go back');

  const dialog = {
    querySelectorAll: () => [activePrevious, activeNext],
    dispatchEvent() {},
  };
  const document = {
    querySelectorAll: () => [hiddenStaleNext, unrelatedBack, activePrevious, activeNext],
  };
  const activeVideo = {
    currentSrc: 'https://cdn.test/reel.mp4',
    closest: () => dialog,
  };

  const context = vm.createContext({
    console,
    Date,
    document,
    KeyboardEvent: class {},
    location: { href: 'https://instagram.com/p/reel/' },
    Promise,
    setTimeout,
    getActiveVideo: () => activeVideo,
    getActiveReelAnchor: () => activeVideo,
    window: {
      innerHeight: 1000,
      innerWidth: 1000,
      getComputedStyle: () => ({
        display: 'block',
        visibility: 'visible',
        pointerEvents: 'auto',
        opacity: '1',
      }),
    },
  });

  const projectRoot = path.resolve(__dirname, '..');
  vm.runInContext(
    fs.readFileSync(path.join(projectRoot, 'src/content/navigation.js'), 'utf8'),
    context,
  );

  assert.equal(context.clickNavigationButton('next'), true);
  assert.equal(activeNext.clicked, true);
  assert.equal(hiddenStaleNext.clicked, false);

  assert.equal(context.clickNavigationButton('previous'), true);
  assert.equal(activePrevious.clicked, true);
  assert.equal(unrelatedBack.clicked, false);
});

// A list of posts like the Saved view: `null` is an image post, a string is a
// video source. `lag` keeps the old video around after the URL has changed.
function setupPosts(posts, { index = 0, lag = 0 } = {}) {
  let now = 0;
  let current = index;
  let shown = index;
  let shownAt = 0;
  const videos = posts.map((src) => (src ? { currentSrc: src, closest: () => null } : null));
  const go = (step) => {
    if (!(current + step in posts)) return;
    if (now >= shownAt) shown = current;
    current += step;
    shownAt = now + lag;
    context.location.href = `https://instagram.com/p/${current}/`;
  };
  const activeVideo = () => videos[now >= shownAt ? current : shown];

  const arrow = (label, step) => Object.assign(makeButton(label), {
    click: () => go(step),
    closest: (selector) => (selector === 'article' ? null : arrows[label]),
  });
  const arrows = {};
  arrows.Next = arrow('Next', 1);
  arrows['Go back'] = arrow('Go back', -1);
  // A carousel's slide arrow comes first in the page and is inside the post.
  const slideArrow = makeButton('Next');

  const context = vm.createContext({
    console: { warn() {} },
    Date: { now: () => now },
    document: { querySelectorAll: () => [slideArrow, arrows['Go back'], arrows.Next] },
    location: { href: `https://instagram.com/p/${index}/` },
    setTimeout: (callback, ms) => setImmediate(() => { now += ms; callback(); }),
    getActiveVideo: activeVideo,
    getActiveReelAnchor: activeVideo,
    window: {
      innerHeight: 1000,
      innerWidth: 1000,
      getComputedStyle: () => ({ display: 'block', visibility: 'visible', pointerEvents: 'auto', opacity: '1' }),
    },
  });
  vm.runInContext(
    fs.readFileSync(path.resolve(__dirname, '../src/content/navigation.js'), 'utf8'),
    context,
  );
  return { context, position: () => current, slideArrow };
}

test('skips image posts in both directions while the PiP window is open', async () => {
  const { context, position, slideArrow } = setupPosts(['a.mp4', null, null, 'b.mp4', 'c.mp4']);

  assert.equal(await context.goNext(() => true), true);
  assert.equal(position(), 3);
  assert.equal(slideArrow.clicked, false, 'carousel slide arrows are not used to change posts');
  assert.equal(await context.goNext(() => true), true);
  assert.equal(position(), 4, 'a video next to a video is not skipped');

  await context.goPrev(() => true);
  await context.goPrev(() => true);
  assert.equal(position(), 0);
});

test('a previous reel that lingers after the URL changes is not taken for the new post', async () => {
  const { context, position } = setupPosts(['a.mp4', null, 'b.mp4'], { lag: 500 });
  await context.goNext(() => true);
  assert.equal(position(), 2);
});

test('image posts are not skipped without a PiP window, or once it closes', async () => {
  const closed = setupPosts(['a.mp4', null, 'b.mp4']);
  await closed.context.goNext();
  assert.equal(closed.position(), 1);

  const closing = setupPosts(['a.mp4', null, 'b.mp4']);
  let checks = 0;
  await closing.context.goNext(() => { checks += 1; return checks === 1; });
  assert.equal(closing.position(), 1);
});

test('stops at the end of the list and after too many images', async () => {
  const end = setupPosts(['a.mp4', null, null]);
  assert.equal(await end.context.goNext(() => true), false);
  assert.equal(end.position(), 2);

  const images = setupPosts(['a.mp4', ...Array(50).fill(null)]);
  await images.context.goNext(() => true);
  assert.equal(images.position(), 31);
});
