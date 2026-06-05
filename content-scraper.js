/**
 * Content Scraper — Extracts questions from NetAcad Shadow DOM
 * Traverses: app-root > page-view > article-view > block-view > mcq-view
 */

console.log('[NetAcad Automator] Content scraper initialized');

// Listen for commands
chrome.runtime.onMessage.addListener((request, sender, sendResponse) => {
  if (request.action === 'startAutoComplete') {
    startAutoComplete().then(result => sendResponse(result));
    return true;
  }
});

async function startAutoComplete() {
  const settings = await chrome.storage.sync.get(['xaiApiKey', 'model', 'autoSubmit', 'showExplanations']);
  
  if (!settings.xaiApiKey) {
    sendStatus('log', 'ERROR', 'No API key configured. Set it in the extension popup.');
    return { status: 'error', message: 'No API key' };
  }

  sendStatus('log', 'INFO', 'Scanning page for questions...');

  // Wait for page to fully render
  await waitForPageReady();

  // Extract all questions from Shadow DOM
  const questions = await extractAllQuestions();
  
  if (questions.length === 0) {
    sendStatus('log', 'ERROR', 'No questions found on this page');
    return { status: 'error', message: 'No questions found' };
  }

  sendStatus('log', 'SUCCESS', `Found ${questions.length} question(s)`);
  sendStatus('progress', { total: questions.length });

  // Send questions to AI API for answers
  const answers = await fetchAnswers(questions, settings);
  
  if (!answers || answers.length === 0) {
    sendStatus('log', 'ERROR', 'Failed to get answers from AI');
    return { status: 'error', message: 'No answers received' };
  }

  sendStatus('log', 'SUCCESS', `Received ${answers.length} answer(s)`);

  // Auto-fill the answers
  const results = await fillAnswers(questions, answers, settings);
  
  const completed = results.filter(r => r.success).length;
  const failed = results.filter(r => !r.success).length;
  
  sendStatus('completed', completed);
  sendStatus('failed', failed);
  
  if (failed > 0) {
    sendStatus('log', 'WARN', `${failed} question(s) could not be filled`);
  }

  // Auto-submit if enabled
  if (settings.autoSubmit !== false && completed > 0) {
    sendStatus('log', 'INFO', 'Auto-submitting...');
    await clickSubmitButton();
  }

  sendStatus('done');
  
  return { status: 'started', total: questions.length, completed, failed };
}

async function waitForPageReady() {
  if (document.readyState !== 'complete') {
    await new Promise(resolve => window.addEventListener('load', resolve, { once: true }));
  }
  // Extra wait for Angular/Shadow DOM rendering
  await delay(3000);
  // Wait for mcq-view elements to exist
  for (let i = 0; i < 20; i++) {
    const qs = await findQuestionElements();
    if (qs.length > 0) return;
    await delay(1000);
  }
}

async function extractAllQuestions() {
  const questionElements = await findQuestionElements();
  const questions = [];

  for (let i = 0; i < questionElements.length; i++) {
    const qData = extractQuestionData(questionElements[i], i);
    if (qData) {
      questions.push(qData);
    }
  }

  return questions;
}

async function findQuestionElements() {
  const elements = [];
  
  try {
    const appRoot = document.querySelector('app-root');
    if (!appRoot || !appRoot.shadowRoot) return elements;

    const pageView = appRoot.shadowRoot.querySelector('page-view');
    if (!pageView || !pageView.shadowRoot) return elements;

    const articleViews = pageView.shadowRoot.querySelectorAll('article-view');
    
    articleViews.forEach(av => {
      if (!av.shadowRoot) return;
      const blockViews = av.shadowRoot.querySelectorAll('block-view');
      blockViews.forEach(bv => {
        if (!bv.shadowRoot) return;
        // Look for mcq-view (multiple choice) and other question types
        const questionTypes = bv.shadowRoot.querySelectorAll(
          'mcq-view, drag-drop-view, fill-blank-view, short-answer-view, matching-view'
        );
        questionTypes.forEach(qt => elements.push(qt));
      });
    });
  } catch (e) {
    console.error('[NetAcad Automator] Error finding questions:', e);
  }

  return elements;
}

function extractQuestionData(questionElement, index) {
  try {
    const shadow = questionElement.shadowRoot;
    if (!shadow) return null;

    // Extract question text
    let questionText = '';
    const textSelectors = [
      '.question-text', '.prompt-text', '[data-testid="question-text"]',
      '.ue-question-text', 'h2', 'h3', '.stimulus-text', '.prompt'
    ];
    
    for (const sel of textSelectors) {
      const el = shadow.querySelector(sel);
      if (el && el.textContent.trim()) {
        questionText = el.textContent.trim();
        break;
      }
    }

    // Fallback: get all text
    if (!questionText) {
      const allText = shadow.body?.textContent || shadow.textContent || '';
      questionText = allText.substring(0, 500).trim();
    }

    if (!questionText) return null;

    // Extract answer options
    const options = [];
    const optionSelectors = [
      'input[type="radio"]', 'input[type="checkbox"]',
      '.answer-option', '.choice-item', '.option-label',
      'label', '[role="radio"]', '[role="checkbox"]'
    ];

    const seen = new Set();
    
    for (const sel of optionSelectors) {
      const els = shadow.querySelectorAll(sel);
      els.forEach(el => {
        let text = '';
        if (el.tagName === 'INPUT') {
          const parent = el.closest('label, .option, .choice, div');
          text = parent ? parent.textContent.trim() : el.value || '';
        } else {
          text = el.textContent.trim();
        }
        
        if (text && !seen.has(text)) {
          seen.add(text);
          options.push({
            element: el,
            text: text,
            isInput: el.tagName === 'INPUT',
            index: options.length
          });
        }
      });
    }

    // Determine question type
    const hasCheckbox = shadow.querySelector('input[type="checkbox"]');
    const hasRadio = shadow.querySelector('input[type="radio"]');
    const questionType = hasCheckbox ? 'checkbox' : hasRadio ? 'radio' : 'unknown';

    return {
      index,
      questionText,
      questionElement,
      options,
      optionTexts: options.map(o => o.text),
      type: questionType
    };
  } catch (e) {
    console.error('[NetAcad Automator] Error extracting question:', e);
    return null;
  }
}

async function fetchAnswers(questions, settings) {
  sendStatus('log', 'INFO', 'Sending questions to AI...');

  const apiKey = settings.xaiApiKey;
  const model = settings.model || 'grok-4.3';

  const systemPrompt = `You are a Cisco NetAcad course assistant. You will receive questions with answer options. 
For each question, determine the correct answer(s) and return ONLY a valid JSON array.

Each object in the array must have:
- "question_index": number
- "selected_indices": array of 0-based option indices (single answer = one index, multiple = multiple indices)
- "explanation": brief explanation of the correct answer (max 2 sentences)

Example response:
[
  {"question_index": 0, "selected_indices": [2], "explanation": "OSI Layer 3 is the Network Layer responsible for routing."},
  {"question_index": 1, "selected_indices": [0, 3], "explanation": "Both TCP and UDP operate at the Transport Layer."}
]`;

  const userPrompt = `Answer the following Cisco NetAcad questions. Return ONLY valid JSON.

Questions:
${JSON.stringify(questions.map(q => ({
  index: q.index,
  question: q.questionText,
  options: q.optionTexts
})), null, 2)}`;

  try {
    const response = await fetch('https://api.x.ai/v1/responses', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${apiKey}`
      },
      body: JSON.stringify({
        model: model,
        input: [
          { role: 'system', content: systemPrompt },
          { role: 'user', content: userPrompt }
        ],
        temperature: 0.1,
        max_output_tokens: 8192
      })
    });

    if (!response.ok) {
      const errText = await response.text();
      let errMsg = `API error ${response.status}`;
      try {
        const errJson = JSON.parse(errText);
        errMsg = errJson.error?.message || errJson.error || errMsg;
      } catch (e) {}
      sendStatus('log', 'ERROR', errMsg);
      return null;
    }

    const data = await response.json();
    const output = data.output_text || '';

    // Parse JSON from response
    const jsonMatch = output.match(/\[[\s\S]*\]/);
    if (!jsonMatch) {
      sendStatus('log', 'ERROR', 'AI response was not valid JSON');
      return null;
    }

    const parsed = JSON.parse(jsonMatch[0]);
    if (!Array.isArray(parsed)) {
      sendStatus('log', 'ERROR', 'AI response is not an array');
      return null;
    }

    return parsed;
  } catch (e) {
    sendStatus('log', 'ERROR', `Network error: ${e.message}`);
    return null;
  }
}

async function fillAnswers(questions, answers, settings) {
  const results = [];
  const showExplanations = settings.showExplanations !== false;

  for (const ans of answers) {
    const qIndex = ans.question_index;
    const selectedIndices = ans.selected_indices || [];
    
    if (qIndex === undefined || !questions[qIndex]) {
      results.push({ success: false, index: qIndex, reason: 'Question not found' });
      continue;
    }

    const question = questions[qIndex];
    
    try {
      const shadow = question.questionElement.shadowRoot;
      if (!shadow) {
        results.push({ success: false, index: qIndex, reason: 'Shadow root not accessible' });
        continue;
      }

      // Click each selected option
      for (const idx of selectedIndices) {
        const option = question.options[idx];
        if (!option) continue;

        const el = option.element;
        
        if (el.tagName === 'INPUT') {
          el.checked = true;
          el.dispatchEvent(new Event('change', { bubbles: true }));
          el.dispatchEvent(new Event('input', { bubbles: true }));
        } else {
          el.click();
        }
      }

      // Show explanation if enabled
      if (showExplanations && ans.explanation) {
        const explDiv = document.createElement('div');
        explDiv.style.cssText = 'background:#1a3a5c;color:#87ceeb;padding:8px 12px;margin:8px 0;border-radius:4px;font-size:13px;border-left:3px solid #00bfff;';
        explDiv.textContent = `🤖 ${ans.explanation}`;
        
        // Insert explanation near the question
        const parent = question.questionElement.parentElement || 
                       question.questionElement.shadowRoot?.host?.parentElement;
        if (parent) {
          parent.appendChild(explDiv);
        }
      }

      sendStatus('completed');
      sendStatus('log', 'SUCCESS', `Question ${qIndex + 1} completed`);
      results.push({ success: true, index: qIndex });
    } catch (e) {
      sendStatus('failed');
      sendStatus('log', 'ERROR', `Failed to fill question ${qIndex + 1}: ${e.message}`);
      results.push({ success: false, index: qIndex, reason: e.message });
    }
  }

  return results;
}

async function clickSubmitButton() {
  try {
    const appRoot = document.querySelector('app-root');
    if (!appRoot?.shadowRoot) return;

    const pageView = appRoot.shadowRoot.querySelector('page-view');
    if (!pageView?.shadowRoot) return;

    // Common submit button selectors
    const selectors = [
      'button[type="submit"]',
      '.submit-button',
      '[data-testid="submit-button"]',
      'button:contains("Submit")',
      'button:contains("Next")',
      'button:contains("Check Answers")',
      'button:contains("Score")',
      '.btn-primary',
      '[ng-reflect-klass="submit"]'
    ];

    for (const sel of selectors) {
      try {
        // Try standard querySelector
        const btn = pageView.shadowRoot.querySelector(sel) || 
                    document.querySelector(sel);
        if (btn) {
          btn.click();
          sendStatus('log', 'SUCCESS', 'Submitted answers');
          await delay(2000);
          return;
        }
      } catch (e) {}
    }

    // Fallback: find any button with submit-related text
    const allButtons = pageView.shadowRoot.querySelectorAll('button');
    for (const btn of allButtons) {
      const text = btn.textContent.toLowerCase();
      if (text.includes('submit') || text.includes('next') || 
          text.includes('check') || text.includes('score') ||
          text.includes('grade') || text.includes('finish')) {
        btn.click();
        sendStatus('log', 'SUCCESS', 'Submitted answers');
        return;
      }
    }

    sendStatus('log', 'WARN', 'Could not find submit button');
  } catch (e) {
    sendStatus('log', 'ERROR', `Submit error: ${e.message}`);
  }
}

// Helper functions
function delay(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

function sendStatus(type, level, message) {
  chrome.runtime.sendMessage({
    action: 'statusUpdate',
    type,
    level,
    message,
    count: typeof level === 'number' ? level : undefined,
    total: typeof message === 'number' ? message : undefined
  }).catch(() => {});
}
