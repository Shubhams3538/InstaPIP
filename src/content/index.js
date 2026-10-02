chrome.runtime.sendMessage({ type: 'register-tab' });

chrome.runtime.onMessage.addListener((message) => {
  switch (message.type) {
    case 'toggle-pip':
      togglePip();
      break;
    case 'next-reel':
      goNextAndSync();
      break;
    case 'prev-reel':
      goPrevAndSync();
      break;
    default:
      break;
  }
});
