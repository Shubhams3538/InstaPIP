const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

class FakeNode {
  constructor(attributes = {}) {
    this.nodeType = 1;
    this.attributes = attributes;
    this.parentNode = null;
    this.children = [];
  }

  getAttribute(name) {
    return name in this.attributes ? this.attributes[name] : null;
  }

  remove() {
    if (this.parentNode) this.parentNode.removeChild(this);
  }

  removeChild(child) {
    const index = this.children.indexOf(child);
    if (index === -1) throw new Error('NotFoundError');
    this.children.splice(index, 1);
    child.parentNode = null;
    return child;
  }

  insertBefore(node, referenceNode) {
    const index = referenceNode ? this.children.indexOf(referenceNode) : this.children.length;
    if (index === -1) throw new Error('NotFoundError');
    this.children.splice(index, 0, node);
    node.parentNode = this;
    return node;
  }

  append(...nodes) {
    for (const node of nodes) this.insertBefore(node, null);
  }
}
FakeNode.ELEMENT_NODE = 1;

function setup() {
  const context = vm.createContext({ Node: FakeNode, console });
  vm.runInContext(
    fs.readFileSync(path.resolve(__dirname, '../src/content/domGuard.js'), 'utf8'),
    context,
  );

  const reel = new FakeNode();
  const placeholder = new FakeNode({ 'data-instapip-placeholder': '1' });
  const sibling = new FakeNode();
  reel.append(placeholder, sibling);

  const pipBody = new FakeNode();
  const video = new FakeNode({ 'data-instapip-moved': '1' });
  pipBody.append(video);

  return { reel, placeholder, sibling, pipBody, video };
}

test('React removing a video that is in the PiP window removes it and its placeholder', () => {
  const { reel, placeholder, sibling, pipBody, video } = setup();

  assert.equal(reel.removeChild(video), video);
  assert.deepEqual(reel.children, [sibling]);
  assert.equal(placeholder.parentNode, null);
  assert.deepEqual(pipBody.children, []);
});

test('React inserting before a moved video inserts before its placeholder', () => {
  const { reel, placeholder, sibling, video } = setup();
  const overlay = new FakeNode();

  reel.insertBefore(overlay, video);
  assert.deepEqual(reel.children, [overlay, placeholder, sibling]);
});

test('ordinary DOM calls are untouched', () => {
  const { reel, placeholder, sibling } = setup();

  assert.throws(() => reel.removeChild(new FakeNode()), /NotFoundError/);
  reel.removeChild(sibling);
  assert.deepEqual(reel.children, [placeholder]);
});
