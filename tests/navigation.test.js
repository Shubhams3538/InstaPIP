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
