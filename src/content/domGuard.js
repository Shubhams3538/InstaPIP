// Runs in the page's own JS context (world: "MAIN"), before Instagram's
// scripts do. While a reel plays in the PiP window, its <video> lives in the
// PiP document and a placeholder holds its spot in Instagram's DOM. React
// still believes the video is where it rendered it, so when it unmounts or
// reorders that reel it calls removeChild/insertBefore with a node that is no
// longer a child, which throws and can break Instagram's reel UI. These
// wrappers redirect only those calls to the placeholder; every other DOM call
// goes straight through.
(function () {
  const MOVED_ATTR = 'data-instapip-moved';
  const PLACEHOLDER_ATTR = 'data-instapip-placeholder';
  const { removeChild, insertBefore } = Node.prototype;

  // nodeType/getAttribute rather than instanceof: the moved video belongs to
  // the PiP window's realm, where this window's Element is a different class.
  function findPlaceholder(parent, node) {
    if (!node || node.nodeType !== Node.ELEMENT_NODE || node.parentNode === parent) return null;
    const id = node.getAttribute(MOVED_ATTR);
    if (!id || !parent.children) return null;

    for (const child of parent.children) {
      if (child.getAttribute(PLACEHOLDER_ATTR) === id) return child;
    }
    return null;
  }

  try {
    Node.prototype.removeChild = function (child) {
      const placeholder = findPlaceholder(this, child);
      if (!placeholder) return removeChild.call(this, child);

      // Instagram is done with this reel: take the video out of the PiP
      // window as well, so the extension rebinds to whatever plays next.
      removeChild.call(this, placeholder);
      child.remove();
      return child;
    };

    Node.prototype.insertBefore = function (node, referenceNode) {
      const placeholder = findPlaceholder(this, referenceNode);
      return insertBefore.call(this, node, placeholder || referenceNode);
    };
  } catch (err) {
    console.warn('[InstaPIP] DOM guard failed', err);
  }
})();
