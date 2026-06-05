/**
 * Service Worker — handles tab messaging, badge updates, API key storage
 */

chrome.runtime.onInstalled.addListener(() => {
  console.log('[NetAcad Pro] Extension installed.');
  chrome.storage.local.set({
    autoRun: false,
    autoSubmit: true,
    completionSpeed: 'normal',
    skipCompleted: true,
    logs: []
  });
});

// Handle keyboard shortcut
chrome.commands.onCommand.addListener((command) => {
  if (command === 'auto-complete-all') {
    chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => {
      if (tabs[0]) {
        chrome.tabs.sendMessage(tabs[0].id, { action: 'completeAll' });
      }
    });
  }
});

// Listen for messages from content scripts
chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  const tabId = sender.tab?.id;

  if (msg.type === 'progress') {
    const text = msg.current !== undefined
      ? `${msg.current}/${msg.total}`
      : (msg.text || '…');
    chrome.action.setBadgeText({ text, tabId });
    chrome.action.setBadgeBackgroundColor({ color: '#00cc66', tabId });
  }

  if (msg.type === 'done') {
    chrome.action.setBadgeText({ text: '✓', tabId });
    chrome.action.setBadgeBackgroundColor({ color: '#00aa44', tabId });
  }

  if (msg.type === 'error') {
    chrome.action.setBadgeText({ text: '!', tabId });
    chrome.action.setBadgeBackgroundColor({ color: '#ff4444', tabId });
  }

  if (msg.type === 'log') {
    // Append to logs in storage for popup display
    chrome.storage.local.get(['logs'], (data) => {
      const logs = data.logs || [];
      logs.push({ time: Date.now(), message: msg.message, level: msg.level || 'info' });
      // Keep last 200 logs
      if (logs.length > 200) logs.splice(0, logs.length - 200);
      chrome.storage.local.set({ logs });
    });
  }

  if (msg.type === 'clearLogs') {
    chrome.storage.local.set({ logs: [] });
  }

  if (msg.type === 'getApiKey') {
    chrome.storage.local.get(['xaiApiKey'], (data) => {
      sendResponse({ apiKey: data.xaiApiKey || '' });
    });
    return true;
  }

  sendResponse({ ok: true });
});

// Relay messages between popup and content scripts
chrome.runtime.onConnect.addListener((port) => {
  if (port.name === 'popup') {
    port.onMessage.addListener((msg) => {
      if (msg.type === 'forwardToContent') {
        chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => {
          if (tabs[0]) {
            chrome.tabs.sendMessage(tabs[0].id, msg.payload);
          }
        });
      }
    });
  }
});
