// VUBuddy & Study Assistant Background Service Worker

// Command shortcut listener
chrome.commands.onCommand.addListener(async (command, tab) => {
  if (!tab?.id) return;
  const actions = {
    'run-completion': 'startCompletion',
    'generate-certificate': 'generateCert'
  };
  if (actions[command]) {
    try {
      await chrome.tabs.sendMessage(tab.id, { action: actions[command] });
    } catch (e) {
      try {
        await chrome.scripting.executeScript({
          target: { tabId: tab.id, allFrames: true },
          files: ['engine.js']
        });
        await new Promise(r => setTimeout(r, 500));
        await chrome.tabs.sendMessage(tab.id, { action: actions[command] });
      } catch (err) {
        console.error('Failed to run command or inject engine.js:', err);
      }
    }
  }
});

// Setup periodic scraper alarm
chrome.runtime.onInstalled.addListener(() => {
  chrome.alarms.create('vulmsCrawlerAlarm', { periodInMinutes: 60 });
  // Trigger initial scrape shortly after install
  setTimeout(() => {
    scrapeAllVULMSData().catch(() => {});
  }, 10000);
});

// Alarm trigger listener
chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === 'vulmsCrawlerAlarm') {
    scrapeAllVULMSData().catch(err => console.error(err));
  }
});

// Listener for runtime messages
chrome.runtime.onMessage.addListener((request, sender, sendResponse) => {
  // 1. Download certificate study summary
  if (request.action === 'downloadCert') {
    chrome.downloads.download({
      url: request.dataUrl,
      filename: request.filename || `Study_Summary_${new Date().toISOString().slice(0,10)}.html`,
      saveAs: true
    });
    sendResponse({ status: 'downloaded' });
    return true;
  }

  // 2. Solve quiz questions via AI
  if (request.type === 'SOLVE_QUIZ') {
    solveQuizQuestions(request.data, sender.tab?.id)
      .then(result => sendResponse(result))
      .catch(err => sendResponse({ success: false, error: err.message }));
    return true; // async response
  }

  // 3. Mark lecture progress on VULMS
  if (request.type === 'MARK_LECTURE_VIEWED') {
    markLectureViewed(request.lectureId);
    sendResponse({ success: true });
    return true;
  }

  // 4. Skip all lectures action
  if (request.type === 'SKIP_ALL_LECTURES') {
    if (sender.tab?.id) {
      chrome.tabs.sendMessage(sender.tab.id, { type: 'EXECUTE_SKIP_ALL' }).catch(() => {});
    }
    sendResponse({ success: true });
    return true;
  }

  // 5. Fetch VULMS attendance data
  if (request.type === 'FETCH_ATTENDANCE') {
    fetchAttendanceData()
      .then(data => sendResponse(data))
      .catch(err => sendResponse({ success: false, error: err.message }));
    return true;
  }

  // 6. Manual request to scrape VULMS calendar data
  if (request.type === 'TRIGGER_CRAWLER') {
    scrapeAllVULMSData()
      .then(events => sendResponse({ success: true, events }))
      .catch(err => sendResponse({ success: false, error: err.message }));
    return true;
  }

  // 7. Capture screenshot + solve with Grok Vision
  if (request.type === 'CAPTURE_AND_SOLVE') {
    captureAndSolveWithVision(sender.tab?.id, request.questions)
      .then(result => sendResponse(result))
      .catch(err => sendResponse({ success: false, error: err.message }));
    return true;
  }

  return true;
});

// AI Quiz Solver endpoint routing
async function solveQuizQuestions(questions, tabId) {
  const result = await chrome.storage.local.get(['xaiApiKey', 'openaiApiKey']);
  const apiKey = result.xaiApiKey || result.openaiApiKey || '';

  if (!apiKey) {
    throw new Error('API key is not configured in settings.');
  }

  const isGrok = apiKey.startsWith('xai-');
  
  const systemPrompt = `You are a quiz solver. Provide correct answers with brief explanations. Return a structured answer key.`;
  const prompt = `Answer the following multiple choice questions accurately:\n\n` +
    questions.map(q => 
      `Q${q.index}: ${q.question}\nOptions: ${q.options.join(', ')}`
    ).join('\n\n');

  let response;
  if (isGrok) {
    response = await fetch('https://api.x.ai/v1/chat/completions', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${apiKey}`
      },
      body: JSON.stringify({
        model: 'grok-2',
        messages: [
          { role: 'system', content: systemPrompt },
          { role: 'user', content: prompt }
        ]
      })
    });
  } else {
    response = await fetch('https://api.openai.com/v1/chat/completions', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${apiKey}`
      },
      body: JSON.stringify({
        model: 'gpt-4o',
        messages: [
          { role: 'system', content: systemPrompt },
          { role: 'user', content: prompt }
        ]
      })
    });
  }

  if (!response.ok) {
    const errMsg = await response.text();
    throw new Error(`API Error (${response.status}): ${errMsg}`);
  }

  const data = await response.json();
  const answerContent = data.choices[0].message.content;

  if (tabId) {
    chrome.tabs.sendMessage(tabId, {
      type: 'DISPLAY_ANSWERS',
      answers: answerContent
    }).catch(() => {});
  }

  return { success: true, answers: answerContent };
}

// ============================================================
// VISION-BASED QUIZ SOLVER — screenshot + Grok Vision API
// ============================================================
async function captureAndSolveWithVision(tabId, questions) {
  if (!tabId) throw new Error('No tab ID available');

  const stored = await chrome.storage.local.get(['xaiApiKey', 'openaiApiKey']);
  const apiKey = stored.xaiApiKey || stored.openaiApiKey || '';
  if (!apiKey) throw new Error('API key not configured');

  // 1. Take screenshot of the active tab
  let screenshotDataUrl;
  try {
    const tab = await chrome.tabs.get(tabId);
    screenshotDataUrl = await chrome.tabs.captureVisibleTab(tab.windowId, {
      format: 'jpeg',
      quality: 85
    });
  } catch (e) {
    throw new Error('Screenshot capture failed: ' + e.message);
  }

  // Strip data URL prefix to get raw base64
  const base64Image = screenshotDataUrl.replace(/^data:image\/\w+;base64,/, '');

  // 2. Build vision prompt — include DOM question data as context too
  const questionContext = questions && questions.length > 0
    ? `\n\nFor reference, the DOM-extracted questions and options are:\n${JSON.stringify(
        questions.map(q => ({ q: q.question, opts: q.options })), null, 2
      )}`
    : '';

  const visionPrompt = `You are a quiz auto-solver. Look at this screenshot of an online quiz page.

Identify ALL visible quiz questions and their answer options.
For EACH question, determine the correct answer based on your knowledge.

Return ONLY a valid JSON array in this exact format:
[
  {
    "question_index": 0,
    "question_text": "the question text as visible on screen",
    "correct_option_text": "exact text of the correct answer option",
    "selected_indices": [0],
    "explanation": "brief reason"
  }
]

- question_index starts at 0
- selected_indices contains 0-based index of the correct option among visible choices
- Be precise, return ONLY the JSON array, no other text${questionContext}`;

  // 3. Call Vision API (xAI or OpenAI dynamically)
  const isGrok = apiKey.startsWith('xai-');
  const apiUrl = isGrok ? 'https://api.x.ai/v1/chat/completions' : 'https://api.openai.com/v1/chat/completions';
  const modelName = isGrok ? 'grok-2-vision-1212' : 'gpt-4o';

  const resp = await fetch(apiUrl, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Authorization': `Bearer ${apiKey}`
    },
    body: JSON.stringify({
      model: modelName,
      messages: [
        {
          role: 'user',
          content: [
            {
              type: 'image_url',
              image_url: {
                url: `data:image/jpeg;base64,${base64Image}`,
                detail: 'high'
              }
            },
            {
              type: 'text',
              text: visionPrompt
            }
          ]
        }
      ],
      temperature: 0.1,
      max_tokens: 4096
    })
  });

  if (!resp.ok) {
    const errText = await resp.text();
    throw new Error(`Vision API error ${resp.status}: ${errText.slice(0, 200)}`);
  }

  const data = await resp.json();
  const content = data.choices?.[0]?.message?.content || '';

  // 4. Parse JSON from response
  const jsonMatch = content.match(/\[[\s\S]*\]/);
  if (!jsonMatch) throw new Error('No JSON array in vision response: ' + content.slice(0, 200));

  const parsed = JSON.parse(jsonMatch[0]);
  if (!Array.isArray(parsed)) throw new Error('Vision response not an array');

  return { success: true, answers: parsed, screenshotDataUrl };
}

// Update progress simulation on VULMS
function markLectureViewed(lectureId) {
  const viewData = {
    lesson_id: lectureId,
    status: 'completed',
    watch_percentage: Math.floor(Math.random() * 20 + 80),
    timestamp: new Date().toISOString()
  };
  
  fetch('https://vulms.vu.edu.pk/api/update-progress', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(viewData)
  }).catch(err => console.warn('Failed to update progress on VULMS:', err));
}

// Fetch attendance data
async function fetchAttendanceData() {
  const resp = await fetch('https://vulms.vu.edu.pk/api/attendance');
  if (!resp.ok) {
    throw new Error(`HTTP Error: ${resp.status}`);
  }
  return await resp.json();
}

// --- VULMS CRAWLING & SCRAPING ENGINE ---

async function scrapeAllVULMSData() {
  const endpoints = {
    'Quiz': 'https://vulms.vu.edu.pk/Quiz/QuizList',
    'Assignment': 'https://vulms.vu.edu.pk/Assignment/AssignmentList',
    'GDB': 'https://vulms.vu.edu.pk/GDB/GdbList',
    'Result': 'https://vulms.vu.edu.pk/Result/ResultList',
    'Fee Deadline': 'https://vulms.vu.edu.pk/Finance/FinanceDashboard'
  };
  
  let allEvents = [];
  
  for (const [type, url] of Object.entries(endpoints)) {
    try {
      const resp = await fetch(url);
      if (resp.ok) {
        const html = await resp.text();
        const parsed = parseHTMLTableRows(html, type);
        allEvents.push(...parsed);
      }
    } catch(e) {
      console.warn(`Failed to scrape VULMS endpoint for ${type}:`, e);
    }
  }

  await chrome.storage.local.set({ scrapedCalendarEvents: allEvents });
  return allEvents;
}

function parseHTMLTableRows(html, defaultType) {
  const events = [];
  // Parse rows
  const rowRegex = /<tr[^>]*>([\s\S]*?)<\/tr>/gi;
  const colRegex = /<td[^>]*>([\s\S]*?)<\/td>/gi;
  let rowMatch;
  while ((rowMatch = rowRegex.exec(html)) !== null) {
    const row = rowMatch[1];
    const cols = [];
    let colMatch;
    while ((colMatch = colRegex.exec(row)) !== null) {
      cols.push(colMatch[1].replace(/<[^>]+>/g, '').trim().replace(/\s+/g, ' '));
    }
    if (cols.length > 0) {
      let courseCode = '';
      let dateVal = '';
      let desc = '';
      
      for (const col of cols) {
        if (!courseCode && /[A-Za-z]{2,5}\s*\d{3}/i.test(col)) {
          courseCode = col.match(/[A-Za-z]{2,5}\s*\d{3}/i)[0].toUpperCase();
        }
        if (!dateVal && /\d{1,2}[\/\-]\d{1,2}[\/\-]\d{2,4}/.test(col)) {
          dateVal = col.match(/\d{1,2}[\/\-]\d{1,2}[\/\-]\d{2,4}/)[0];
        }
        if (!dateVal && /\d{1,2}\s+(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\s+\d{4}/i.test(col)) {
          dateVal = col.match(/\d{1,2}\s+(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\s+\d{4}/i)[0];
        }
      }
      
      if (courseCode || dateVal) {
        desc = cols.find(c => 
          c.toLowerCase().includes('quiz') || 
          c.toLowerCase().includes('assignment') || 
          c.toLowerCase().includes('gdb') || 
          c.toLowerCase().includes('result') || 
          c.toLowerCase().includes('fee') || 
          c.length > 12
        ) || defaultType;
        
        events.push({
          type: defaultType,
          title: courseCode ? `${courseCode}: ${desc}` : desc,
          date: dateVal || new Date().toISOString().slice(0, 10)
        });
      }
    }
  }
  return events;
}
