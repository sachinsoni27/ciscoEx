document.addEventListener('DOMContentLoaded', async () => {
  const $ = id => document.getElementById(id);
  const apiKey = $('apiKey'), courseId = $('courseId');
  const firewallBypass = $('firewallBypass'), quizSolver = $('quizSolver'), autoSkip = $('autoSkip'), netacadSupport = $('netacadSupport');
  const darkMode = $('darkMode'), budifyTheme = $('budifyTheme'), autoSubmit = $('autoSubmit'), continuousMode = $('continuousMode');
  
  const saveBtn = $('saveBtn'), runBtn = $('runBtn'), certBtn = $('certBtn'), resetBtn = $('resetBtn');
  const solveQuizBtn = $('solveQuizBtn'), skipAllBtn = $('skipAllBtn'), markAllViewed = $('markAllViewed');
  const visualSolveBtn = $('visualSolveBtn');
  
  const progressFill = $('progressFill'), logDiv = $('log');
  const currentPage = $('currentPage'), totalPages = $('totalPages');
  const tasksDone = $('tasksDone'), tasksTotal = $('tasksTotal'), certStatus = $('certStatus');

  // Tab Navigation Handling
  const tabDashboard = $('tabDashboard');
  const tabCalendar = $('tabCalendar');
  const navBtnDashboard = $('navBtnDashboard');
  const navBtnCalendar = $('navBtnCalendar');

  navBtnDashboard.onclick = () => {
    navBtnDashboard.classList.add('active');
    navBtnCalendar.classList.remove('active');
    tabDashboard.classList.add('active');
    tabCalendar.classList.remove('active');
  };

  navBtnCalendar.onclick = () => {
    navBtnCalendar.classList.add('active');
    navBtnDashboard.classList.remove('active');
    tabCalendar.classList.add('active');
    tabDashboard.classList.remove('active');
    renderCalendar();
  };

  // Load saved settings (union of storage.sync and storage.local)
  const settingsKeys = ['xaiApiKey', 'openaiApiKey', 'courseId', 'autoSubmit', 'continuousMode', 'generateCert', 'firewallBypass', 'quizSolver', 'autoSkip', 'darkMode', 'budifyTheme', 'netacadSupport'];
  const stored = await chrome.storage.local.get(settingsKeys);
  const storedSync = await chrome.storage.sync.get(settingsKeys);
  
  const getSetting = (key, defaultVal) => {
    if (stored[key] !== undefined) return stored[key];
    if (storedSync[key] !== undefined) return storedSync[key];
    return defaultVal;
  };

  const keyVal = getSetting('xaiApiKey', '') || getSetting('openaiApiKey', '');
  apiKey.value = keyVal;
  courseId.value = getSetting('courseId', '');
  
  firewallBypass.checked = getSetting('firewallBypass', true);
  quizSolver.checked = getSetting('quizSolver', true);
  autoSkip.checked = getSetting('autoSkip', true);
  netacadSupport.checked = getSetting('netacadSupport', true);
  
  darkMode.checked = getSetting('darkMode', false);
  budifyTheme.checked = getSetting('budifyTheme', false);
  autoSubmit.checked = getSetting('autoSubmit', true);
  continuousMode.checked = getSetting('continuousMode', true);

  // Helper to save current settings to both local & sync storage
  async function saveAllSettings() {
    const val = apiKey.value.trim();
    const settings = {
      xaiApiKey: val,
      openaiApiKey: val,
      courseId: courseId.value.trim(),
      firewallBypass: firewallBypass.checked,
      quizSolver: quizSolver.checked,
      autoSkip: autoSkip.checked,
      netacadSupport: netacadSupport.checked,
      darkMode: darkMode.checked,
      budifyTheme: budifyTheme.checked,
      autoSubmit: autoSubmit.checked,
      continuousMode: continuousMode.checked,
      generateCert: true
    };
    await chrome.storage.local.set(settings);
    await chrome.storage.sync.set(settings);
  }

  saveBtn.onclick = async () => {
    if (!apiKey.value.trim()) return log('ERROR', 'API key required');
    await saveAllSettings();
    log('SUCCESS', 'Settings saved successfully');
  };

  // Auto-save checkbox changes & sync with active tab
  document.querySelectorAll('input[type="checkbox"]').forEach(el => {
    el.addEventListener('change', async () => {
      await saveAllSettings();
      const tab = (await chrome.tabs.query({ active: true, currentWindow: true }))[0];
      if (tab) {
        chrome.tabs.sendMessage(tab.id, { 
          type: 'UPDATE_SETTINGS', 
          setting: el.id, 
          value: el.checked 
        }).catch(() => {});
      }
    });
  });

  // Ensure content script is active, if not inject it
  async function ensureScriptActive(tabId) {
    try {
      await chrome.tabs.sendMessage(tabId, { action: 'ping' });
      return; // already active
    } catch (_) {}

    log('INFO', 'Content script not active on frame. Injecting engine.js...');

    if (!chrome.scripting) {
      throw new Error('chrome.scripting API unavailable — reload extension from chrome://extensions');
    }

    try {
      await chrome.scripting.executeScript({
        target: { tabId: tabId, allFrames: true },
        files: ['engine.js']
      });
    } catch (injectErr) {
      throw new Error(`Script injection failed: ${injectErr.message}`);
    }

    // Wait for script to initialise then verify
    await new Promise(r => setTimeout(r, 800));
    try {
      await chrome.tabs.sendMessage(tabId, { action: 'ping' });
    } catch (_) {
      throw new Error('Engine injected but not responding — try refreshing the page');
    }
  }


  // Start complete course execution flow
  runBtn.onclick = async () => {
    if (!apiKey.value.trim()) return log('ERROR', 'Set API key first');
    await saveAllSettings();
    const tab = (await chrome.tabs.query({ active: true, currentWindow: true }))[0];
    if (!tab) return log('ERROR', 'No active tab');
    log('INFO', 'Starting auto-completion workflow...');
    try {
      await ensureScriptActive(tab.id);
      const resp = await chrome.tabs.sendMessage(tab.id, { action: 'startCompletion' });
      if (resp?.status === 'started') {
        log('SUCCESS', 'Auto-completion engine started');
      } else {
        log('ERROR', resp?.message || 'No response from engine');
      }
    } catch(e) {
      log('ERROR', `Cannot reach page. Refresh and try again. Error: ${e.message}`);
    }
  };

  solveQuizBtn.onclick = async () => {
    const tab = (await chrome.tabs.query({ active: true, currentWindow: true }))[0];
    if (!tab) return log('ERROR', 'No active tab');
    log('INFO', 'Triggering AI Quiz Solver...');
    try {
      await ensureScriptActive(tab.id);
      const resp = await chrome.tabs.sendMessage(tab.id, { type: 'SOLVE_QUIZ' });
      if (resp?.success) {
        log('SUCCESS', 'Answers requested successfully');
      } else {
        log('INFO', 'Quiz extraction completed');
      }
    } catch(e) {
      log('ERROR', `Error: ${e.message}`);
    }
  };

  visualSolveBtn.onclick = async () => {
    const tab = (await chrome.tabs.query({ active: true, currentWindow: true }))[0];
    if (!tab) return log('ERROR', 'No active tab');
    log('INFO', '📸 Starting visual solve — AI will look at your screen...');
    visualSolveBtn.disabled = true;
    visualSolveBtn.textContent = '⏳ Analyzing screen...';
    try {
      await ensureScriptActive(tab.id);
      const resp = await chrome.tabs.sendMessage(tab.id, { type: 'VISUAL_SOLVE_QUIZ' });
      if (resp?.success) {
        log('SUCCESS', '📸 Visual solve complete! Check page for selected answers.');
      } else {
        log('ERROR', 'Visual solve did not complete successfully.');
      }
    } catch(e) {
      log('ERROR', `Visual solve error: ${e.message}`);
    } finally {
      visualSolveBtn.disabled = false;
      visualSolveBtn.textContent = '📸 Visual Solve (AI sees screen)';
    }
  };

  $('copyNetacadBtn').onclick = async () => {
    const tab = (await chrome.tabs.query({ active: true, currentWindow: true }))[0];
    if (!tab) return log('ERROR', 'No active tab');
    log('INFO', 'Copying NetAcad quiz to clipboard...');
    try {
      // NetAcad uses a separate content script injected automatically, let's send direct message
      const resp = await chrome.tabs.sendMessage(tab.id, { type: 'COPY_NETACAD_QUIZ' });
      if (resp?.success) {
        log('SUCCESS', 'NetAcad quiz content copied!');
      } else {
        log('SUCCESS', 'Quiz extraction command sent');
      }
    } catch(e) {
      log('ERROR', `Connection failed: ${e.message}`);
    }
  };

  skipAllBtn.onclick = async () => {
    const tab = (await chrome.tabs.query({ active: true, currentWindow: true }))[0];
    if (!tab) return log('ERROR', 'No active tab');
    log('INFO', 'Executing playlist skip...');
    try {
      await ensureScriptActive(tab.id);
      chrome.tabs.sendMessage(tab.id, { type: 'SKIP_ALL_LECTURES' });
      log('SUCCESS', 'Skip commands broadcasted');
    } catch(e) {
      log('ERROR', `Error: ${e.message}`);
    }
  };

  markAllViewed.onclick = async () => {
    const tab = (await chrome.tabs.query({ active: true, currentWindow: true }))[0];
    if (!tab) return log('ERROR', 'No active tab');
    log('INFO', 'Marking all lectures on page as viewed...');
    try {
      await ensureScriptActive(tab.id);
      chrome.tabs.sendMessage(tab.id, { type: 'MARK_ALL_LECTURES_VIEWED' });
      log('SUCCESS', 'Viewed progress commands sent');
    } catch(e) {
      log('ERROR', `Error: ${e.message}`);
    }
  };

  certBtn.onclick = async () => {
    const tab = (await chrome.tabs.query({ active: true, currentWindow: true }))[0];
    if (!tab) return log('ERROR', 'No active tab');
    log('INFO', 'Generating personal study summary...');
    try {
      await ensureScriptActive(tab.id);
      const resp = await chrome.tabs.sendMessage(tab.id, { action: 'generateCert' });
      if (resp?.status === 'generated') {
        log('SUCCESS', 'Study summary generated successfully');
      } else {
        log('ERROR', resp?.message || 'Failed to generate');
      }
    } catch(e) {
      log('ERROR', `Error: ${e.message}`);
    }
  };

  resetBtn.onclick = async () => {
    await chrome.storage.local.remove(['courseId', 'autoCompleteActive']);
    await chrome.storage.sync.remove(['courseId', 'autoCompleteActive']);
    courseId.value = '';
    log('INFO', 'Progress course memory and auto-resume loop cleared');
  };

  // State updates log listener
  chrome.runtime.onMessage.addListener(msg => {
    if (msg.action !== 'statusUpdate') return;
    const d = msg.data;
    if (d.progress !== undefined) progressFill.style.width = d.progress + '%';
    if (d.currentPage !== undefined) currentPage.textContent = d.currentPage;
    if (d.totalPages !== undefined) totalPages.textContent = d.totalPages;
    if (d.tasksDone !== undefined) tasksDone.textContent = d.tasksDone;
    if (d.tasksTotal !== undefined) tasksTotal.textContent = d.tasksTotal;
    if (d.certStatus) certStatus.textContent = '✅ ' + d.certStatus;
    if (d.log) log(d.log[0], d.log[1]);
    if (d.done) log('SUCCESS', '✅ Auto-completion workflow complete!');
  });

  function log(level, msg) {
    const div = document.createElement('div');
    div.className = `log-entry ${level.toLowerCase()}`;
    div.textContent = `[${new Date().toLocaleTimeString()}] [${level}] ${msg}`;
    logDiv.appendChild(div);
    logDiv.scrollTop = logDiv.scrollHeight;
  }

  $('clearLogBtn').onclick = () => { logDiv.innerHTML = ''; };

  // --- CALENDAR RENDER ENGINE ---
  let currentCalDate = new Date(2026, 5, 1); // June 2026 default

  $('calPrevMonth').onclick = () => {
    currentCalDate.setMonth(currentCalDate.getMonth() - 1);
    renderCalendar();
  };

  $('calNextMonth').onclick = () => {
    currentCalDate.setMonth(currentCalDate.getMonth() + 1);
    renderCalendar();
  };

  $('syncCalBtn').onclick = async () => {
    $('syncCalBtn').disabled = true;
    $('syncCalBtn').textContent = 'Syncing...';
    try {
      const resp = await chrome.runtime.sendMessage({ type: 'TRIGGER_CRAWLER' });
      if (resp?.success) {
        log('SUCCESS', 'VULMS Events synced successfully');
        renderCalendar();
      } else {
        log('ERROR', resp?.error || 'Failed to sync. Make sure you are logged in.');
      }
    } catch(e) {
      log('ERROR', 'Connection failed. Please sign in to VULMS in a new tab.');
    }
    $('syncCalBtn').disabled = false;
    $('syncCalBtn').textContent = '🔄 Sync VULMS Events';
  };

  async function renderCalendar() {
    const year = currentCalDate.getFullYear();
    const month = currentCalDate.getMonth();
    
    // Set Title text
    const monthNames = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
    $('calMonthTitle').textContent = `${monthNames[month]} ${year}`;

    // Get events from storage
    const store = await chrome.storage.local.get('scrapedCalendarEvents');
    const events = store.scrapedCalendarEvents || [];

    const grid = $('calendarGrid');
    grid.innerHTML = '';

    const firstDay = new Date(year, month, 1).getDay();
    const daysInMonth = new Date(year, month + 1, 0).getDate();

    // Pad empty cells
    for (let i = 0; i < firstDay; i++) {
      const emptyCell = document.createElement('div');
      emptyCell.className = 'calendar-day empty';
      grid.appendChild(emptyCell);
    }

    // Render month days
    for (let day = 1; day <= daysInMonth; day++) {
      const dayCell = document.createElement('div');
      dayCell.className = 'calendar-day';
      dayCell.innerHTML = `<span class="day-num">${day}</span>`;

      // Filter events on this specific date
      const dateString = `${year}-${String(month + 1).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
      const dayEvents = events.filter(e => {
        // Handle various date formats (e.g. 15-Jun-2026 or 2026-06-15)
        const ed = new Date(e.date);
        return ed.getFullYear() === year && ed.getMonth() === month && ed.getDate() === day;
      });

      if (dayEvents.length > 0) {
        const dotContainer = document.createElement('div');
        dotContainer.className = 'dots-container';
        
        dayEvents.slice(0, 3).forEach(evt => {
          const dot = document.createElement('span');
          const type = (evt.type || '').toLowerCase();
          dot.className = `dot ${type.includes('quiz') ? 'quiz' : type.includes('assignment') ? 'assignment' : type.includes('gdb') ? 'gdb' : type.includes('result') ? 'result' : 'fee'}`;
          dotContainer.appendChild(dot);
        });
        dayCell.appendChild(dotContainer);
        dayCell.classList.add('has-events');
      }

      dayCell.onclick = () => {
        // Toggle selected state visual class
        document.querySelectorAll('.calendar-day').forEach(c => c.classList.remove('selected'));
        dayCell.classList.add('selected');
        showDayEvents(dayEvents, dateString);
      };

      grid.appendChild(dayCell);
    }
  }

  function showDayEvents(dayEvents, dateString) {
    const list = $('calendarEventsList');
    list.innerHTML = '';
    
    if (dayEvents.length === 0) {
      list.innerHTML = `<div class="no-events">No academic tasks scheduled for ${dateString}.</div>`;
      return;
    }

    dayEvents.forEach(evt => {
      const card = document.createElement('div');
      card.className = `event-detail-card ${evt.type.toLowerCase().replace(/\s+/g, '-')}`;
      
      const typeBadge = document.createElement('span');
      typeBadge.className = 'event-badge';
      typeBadge.textContent = evt.type.toUpperCase();
      
      const title = document.createElement('div');
      title.className = 'event-title';
      title.textContent = evt.title;

      const dateVal = document.createElement('div');
      dateVal.className = 'event-time';
      dateVal.textContent = `📅 Deadline: ${evt.date}`;

      card.appendChild(typeBadge);
      card.appendChild(title);
      card.appendChild(dateVal);
      list.appendChild(card);
    });
  }
});
