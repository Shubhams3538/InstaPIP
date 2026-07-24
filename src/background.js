// MV3 service workers get shut down after ~30s idle and lose any in-memory
// state, so which tab has the Instagram reel / open PiP window must be
// persisted in chrome.storage.session rather than plain variables - otherwise
// the tracking silently resets and commands fall back to guessing the
// currently-focused tab, which is wrong the moment you switch away.

async function setActiveTab(tabId) {
  await chrome.storage.session.set({ activeInstagramTabId: tabId });
}

async function setPipTab(tabId) {
  await chrome.storage.session.set({ pipTabId: tabId });
}

async function clearPipTabIfMatches(tabId) {
  const { pipTabId } = await chrome.storage.session.get('pipTabId');
  if (pipTabId === tabId) {
    await chrome.storage.session.remove('pipTabId');
  }
}

chrome.runtime.onMessage.addListener((message, sender) => {
  const tabId = sender.tab?.id;
  if (!tabId) return;

  if (message.type === 'register-tab') {
    setActiveTab(tabId);
  } else if (message.type === 'pip-opened') {
    setPipTab(tabId);
  } else if (message.type === 'pip-closed') {
    clearPipTabIfMatches(tabId);
  }
});

chrome.tabs.onRemoved.addListener(async (tabId) => {
  const { activeInstagramTabId, pipTabId } = await chrome.storage.session.get([
    'activeInstagramTabId',
    'pipTabId',
  ]);
  const updates = {};
  if (activeInstagramTabId === tabId) updates.activeInstagramTabId = null;
  if (pipTabId === tabId) updates.pipTabId = null;
  if (Object.keys(updates).length) {
    await chrome.storage.session.set(updates);
  }
});

function sendToTab(tabId, command) {
  chrome.tabs.sendMessage(tabId, { type: command }).catch(() => {
    // tab navigated away / content script not there anymore - ignore
  });
}

chrome.commands.onCommand.addListener(async (command) => {
  const { activeInstagramTabId, pipTabId } = await chrome.storage.session.get([
    'activeInstagramTabId',
    'pipTabId',
  ]);
  const targetTabId = pipTabId ?? activeInstagramTabId;

  if (targetTabId) {
    sendToTab(targetTabId, command);
    return;
  }

  // Fallback for the very first "toggle-pip" before any tab has registered.
  chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => {
    const tab = tabs[0];
    if (tab?.id) sendToTab(tab.id, command);
  });
});
