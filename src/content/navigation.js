// Advances the Instagram reels/saved-collection viewer by clicking
// Instagram's own next/prev controls. Selectors are heuristic (aria-label
// based) because Instagram's class names are obfuscated and change often -
// if these stop matching, check the real DOM (F12) for the current
// aria-labels and update the regexes below.
//
// Instagram puts the aria-label on the inner <svg role="img"> icon, not on
// the clickable <button>/[role="button"] wrapper - so search any element
// with an aria-label, then click its nearest actually-clickable ancestor.
function clickButtonByLabel(regex) {
  const candidates = Array.from(document.querySelectorAll('[aria-label]'));
  const match = candidates.find((el) => regex.test(el.getAttribute('aria-label') || ''));
  if (!match) return false;

  const clickable = match.closest('button, [role="button"], a, [tabindex]') || match;
  clickable.click();
  return true;
}

function simulateArrowKey(key) {
  const opts = { key, code: key, bubbles: true, cancelable: true };
  document.dispatchEvent(new KeyboardEvent('keydown', opts));
  document.dispatchEvent(new KeyboardEvent('keyup', opts));
}

function goNext() {
  if (clickButtonByLabel(/next|forward/i)) return;
  console.warn('[InstaPIP] no "next" button found, falling back to ArrowDown');
  simulateArrowKey('ArrowDown');
}

function goPrev() {
  if (clickButtonByLabel(/previous|prev|back/i)) return;
  console.warn('[InstaPIP] no "previous" button found, falling back to ArrowUp');
  simulateArrowKey('ArrowUp');
}
