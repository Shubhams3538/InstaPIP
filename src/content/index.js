chrome.runtime.sendMessage({ type: 'register-tab' });

chrome.runtime.onMessage.addListener((message) => {
  switch (message.type) {
    case 'toggle-pip':
      togglePip();
      break;
    case 'next-reel':
      goNext();
      schedulePipSync(0);
      break;
    case 'prev-reel':
      goPrev();
      schedulePipSync(0);
      break;
    default:
      break;
  }
});
