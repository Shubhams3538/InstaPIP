const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

test('a video slide cut off by its carousel is not the active reel', () => {
  // 400px wide carousel; each slide is as wide as the carousel.
  const carousel = {
    parentElement: null,
    overflowX: 'hidden',
    getBoundingClientRect: () => ({ left: 100, right: 500, top: 0, bottom: 800 }),
  };
  const slide = { ...carousel, overflowX: 'visible', parentElement: carousel };
  const makeVideo = (left) => ({
    tagName: 'VIDEO',
    parentElement: slide,
    closest: () => slide,
    getBoundingClientRect: () => ({ left, right: left + 400, top: 0, bottom: 800 }),
  });
  let videos = [];
  const context = vm.createContext({
    document: { querySelectorAll: () => videos },
    window: { innerWidth: 1200, innerHeight: 800, getComputedStyle: (el) => ({ overflowX: el.overflowX }) },
  });
  vm.runInContext(
    fs.readFileSync(path.resolve(__dirname, '../src/content/detectVideo.js'), 'utf8'),
    context,
  );

  const secondSlide = makeVideo(500);
  videos = [secondSlide];
  assert.equal(context.getActiveVideo(), null);

  const firstSlide = makeVideo(100);
  videos = [secondSlide, firstSlide];
  assert.equal(context.getActiveVideo(), firstSlide);
});
