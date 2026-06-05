/**
 * popup.js — Popup UI controller
 * Handles all user interactions and real-time log display
 */

const $ = id => document.getElementById(id);

// ─── State ────────────────────────────────────────────────────────────────

let isRunning = false;
let logPollingInterval = null;
let lastLogCount = 0;

// ─── Init ─────────────────────────────────────────────────────────────────

document.addEventListener('DOMContentLoaded', async () => {
  await loadSettings();
  setupEventListeners();
  startLogPolling();
  await checkTabStatus();
});

async function loadSettings() {
  const stored = await chrome.storage.local.get([
    'xaiApiKey', 'autoRun', 'autoSubmit', 'skipCompleted', 'completionSpeed'
  ]);
  if (stored.xaiApiKey) $('apiKey').value = stored.xaiApiKey;
  $('chkAutoRun').checked      = stored.autoRun === true;
  $('chkAutoSubmit').checked   = stored.autoSubmit !== false;
  $('chkSkipCompleted').checked = stored.skipCompleted !== false;
  $('speedSelect').value       = stored.completionSpeed || 'normal';
}

// ─── Event Listeners ──────────────────────────────────────────────────────

function setupEventListeners() {
  // Show/hide API key
  $('toggleKey').addEventListener('click', () => {
    const inp = $('apiKey');
    inp.type = inp.type === 'password' ? 'text' : 'password';
    $('toggleKey').textContent = inp.type === 'password' ? '👁' : '🙈';
  });

  // Start Full Course
  $('btnStartAll').addEventListener('click', () => triggerAutomation('completeAll'));

  // Start Current Page
  $('btnStartPage').addEventListener('click', () => triggerAutomation('completePage'));

  // Pause
  $('btnPause').addEventListener('click', async () => {
    await sendToContent({ action: 'pause' });
    setStatus('paused');
    $('btnPause').disabled = true;
    $('btnResume').disabled = false;
  });

  // Resume
  $('btnResume').addEventListener('click', async () => {
    await sendToContent({ action: 'resume' });
    setStatus('running');
    $('btnPause').disabled = false;
    $('btnResume').disabled = true;
  });

  // Stop
  $('btnStop').addEventListener('click', async () => {
    await sendToContent({ action: 'stop' });
    setStatus('idle');
    setRunning(false);
  });

  // Debug Scan — show what items are detected without running
  $('btnDebugScan').addEventListener('click', async () => {
    clearLogs();
    addLogEntry('🔍 Running debug scan...', 'info');
    const tabs = await chrome.tabs.query({ active: true, currentWindow: true });
    if (!tabs[0]) { addLogEntry('No active tab', 'error'); return; }
    await chrome.storage.local.set({ logs: [] });
    lastLogCount = 0;
    const resp = await chrome.tabs.sendMessage(tabs[0].id, { action: 'debugScan' }).catch(e => ({ error: e.message }));
    if (resp?.error) addLogEntry(`Error: ${resp.error}`, 'error');
    else addLogEntry(`Scan complete — found ${resp?.count ?? '?'} items. Check logs above.`, 'success');
  });

  // Save settings
  $('btnSave').addEventListener('click', saveSettings);

  // Clear logs
  $('btnClearLog').addEventListener('click', clearLogs);

  // Clear API key
  $('btnClearKey').addEventListener('click', async () => {
    await chrome.storage.local.remove(['xaiApiKey']);
    $('apiKey').value = '';
    addLogEntry('API key cleared', 'warning');
  });
}

// ─── Automation Trigger ───────────────────────────────────────────────────

async function triggerAutomation(action) {
  const apiKey = $('apiKey').value.trim();
  if (!apiKey) {
    addLogEntry('Please enter your xAI API key first!', 'error');
    $('apiKey').focus();
    return;
  }

  // Save API key and settings
  await saveSettings(false);

  const settings = {
    apiKey,
    speed:          $('speedSelect').value,
    autoSubmit:     $('chkAutoSubmit').checked,
    skipCompleted:  $('chkSkipCompleted').checked
  };

  // Get active tab
  const tabs = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tabs[0]) {
    addLogEntry('No active tab found — navigate to netacad.com first', 'error');
    return;
  }

  const url = tabs[0].url || '';
  if (!url.includes('netacad.com')) {
    addLogEntry('Please navigate to a netacad.com page first!', 'warning');
    return;
  }

  setRunning(true);
  setStatus('running');
  addLogEntry(`🚀 Starting automation (${action === 'completeAll' ? 'Full Course' : 'Current Page'})...`, 'start');

  // Clear old logs from storage
  await chrome.storage.local.set({ logs: [] });
  lastLogCount = 0;

  try {
    const response = await chrome.tabs.sendMessage(tabs[0].id, { action, settings });
    if (response && !response.success) {
      addLogEntry(`Error: ${response.error}`, 'error');
      setStatus('error');
    }
  } catch (e) {
    if (e.message?.includes('Could not establish connection')) {
      addLogEntry('Cannot connect to page — refreshing and trying again...', 'warning');
      // Try injecting the scripts manually
      try {
        await chrome.scripting.executeScript({
          target: { tabId: tabs[0].id },
          files: [
            'content/utils/delay.js',
            'content/utils/dom_helpers.js',
            'content/utils/logger.js',
            'content/modules/grok_client.js',
            'content/modules/video_handler.js',
            'content/modules/pt_handler.js',
            'content/modules/survey_handler.js',
            'content/modules/exam_handler.js',
            'content/modules/course_navigator.js',
            'content/content_main.js',
            'content/injector.js'
          ]
        });
        await new Promise(r => setTimeout(r, 2000));
        await chrome.tabs.sendMessage(tabs[0].id, { action, settings });
      } catch (e2) {
        addLogEntry(`Failed to inject: ${e2.message}`, 'error');
        setStatus('error');
        setRunning(false);
      }
    } else {
      addLogEntry(`Connection error: ${e.message}`, 'error');
      setStatus('error');
      setRunning(false);
    }
  }
}

// ─── Settings ─────────────────────────────────────────────────────────────

async function saveSettings(showFeedback = true) {
  const apiKey = $('apiKey').value.trim();
  await chrome.storage.local.set({
    xaiApiKey:       apiKey,
    autoRun:         $('chkAutoRun').checked,
    autoSubmit:      $('chkAutoSubmit').checked,
    skipCompleted:   $('chkSkipCompleted').checked,
    completionSpeed: $('speedSelect').value
  });
  if (showFeedback) {
    addLogEntry('Settings saved ✓', 'success');
  }
}

// ─── Log Polling ──────────────────────────────────────────────────────────

function startLogPolling() {
  logPollingInterval = setInterval(async () => {
    const data = await chrome.storage.local.get(['logs']);
    const logs = data.logs || [];

    if (logs.length > lastLogCount) {
      const newLogs = logs.slice(lastLogCount);
      for (const log of newLogs) {
        appendLogToWindow(log.message, log.level);
      }
      lastLogCount = logs.length;

      // Update progress from log messages
      updateProgressFromLogs(newLogs);
    }

    // Check if automation finished
    if (isRunning) {
      const lastLog = logs[logs.length - 1];
      if (lastLog?.level === 'done') {
        setRunning(false);
        setStatus('done');
      } else if (lastLog?.level === 'error' && isRunning) {
        // Don't stop on error — let user decide
      }
    }
  }, 800);
}

function updateProgressFromLogs(newLogs) {
  for (const log of newLogs) {
    // Look for progress pattern like "3/15"
    const match = log.message?.match(/(\d+)\s*\/\s*(\d+)/);
    if (match) {
      const current = parseInt(match[1]);
      const total   = parseInt(match[2]);
      updateProgress(current, total, '');
    }
  }
}

// ─── Log Display ──────────────────────────────────────────────────────────

function addLogEntry(message, level = 'info') {
  const ts = new Date().toLocaleTimeString('en-US', { hour12: false });
  appendLogToWindow(`[${ts}] ${message}`, level);
}

function appendLogToWindow(message, level = 'info') {
  const win = $('logWindow');
  const placeholder = win.querySelector('.log-placeholder');
  if (placeholder) placeholder.remove();

  const entry = document.createElement('div');
  entry.className = `log-entry ${level}`;

  // Parse timestamp from message if present
  const tsMatch = message.match(/^\[(\d{2}:\d{2}:\d{2})\]\s*/);
  let ts = '', msg = message;
  if (tsMatch) {
    ts = tsMatch[1];
    msg = message.slice(tsMatch[0].length);
  }

  entry.innerHTML = `
    <span class="log-ts">${ts}</span>
    <span class="log-msg">${escHtml(msg)}</span>
  `;
  win.appendChild(entry);
  win.scrollTop = win.scrollHeight;

  // Limit to 150 entries
  while (win.children.length > 150) win.removeChild(win.firstChild);
}

function clearLogs() {
  const win = $('logWindow');
  win.innerHTML = '<div class="log-placeholder">Logs cleared.</div>';
  lastLogCount = 0;
  chrome.storage.local.set({ logs: [] });
}

// ─── Progress ─────────────────────────────────────────────────────────────

function updateProgress(current, total, label) {
  const section = $('progressSection');
  section.style.display = 'block';
  $('progressLabel').textContent = label || 'Processing...';
  $('progressCount').textContent = `${current}/${total}`;
  const pct = total > 0 ? (current / total) * 100 : 0;
  $('progressFill').style.width = pct + '%';
}

// ─── State Helpers ────────────────────────────────────────────────────────

function setRunning(running) {
  isRunning = running;
  $('btnStartAll').disabled  = running;
  $('btnStartPage').disabled = running;
  $('btnPause').disabled     = !running;
  $('btnStop').disabled      = !running;
  $('btnResume').disabled    = true;
}

function setStatus(status) {
  const dot = $('statusDot');
  dot.className = `status-dot ${status}`;
  const titles = {
    idle: 'Idle', running: 'Running...', done: 'Done!',
    error: 'Error', paused: 'Paused'
  };
  dot.title = titles[status] || status;
}

async function checkTabStatus() {
  try {
    const tabs = await chrome.tabs.query({ active: true, currentWindow: true });
    if (!tabs[0]) return;
    const response = await chrome.tabs.sendMessage(tabs[0].id, { action: 'checkStatus' }).catch(() => null);
    if (response?.running) {
      setRunning(true);
      setStatus('running');
    }
  } catch (e) {}
}

async function sendToContent(message) {
  const tabs = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tabs[0]) return null;
  return chrome.tabs.sendMessage(tabs[0].id, message).catch(() => null);
}

function escHtml(str) {
  return str.replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;');
}
