chrome.runtime.sendMessage({ type: 'register-tab' });

chrome.runtime.onMessage.addListener((message) => {
  switch (message.type) {
    case 'toggle-pip':
      togglePip();
      break;
    case 'next-reel':
      goNext();
      setTimeout(syncPipToActiveReel, 400);
      break;
    case 'prev-reel':
      goPrev();
      setTimeout(syncPipToActiveReel, 400);
      break;
    default:
      break;
  }
});
