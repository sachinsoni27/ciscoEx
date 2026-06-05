/**
 * ENGINE.JS — Complete Online Learning Platform Auto-Completion Engine
 * Handles: Question extraction, analysis, helpful study notes, fill, navigation, summary
 */

(() => {
  console.log('[Engine] v3.2 loaded');
  const isMainFrame = window.self === window.top;
  let isRunning = false;
  let childFrameProcessedResolver = null;

  // Listen for messages from popup/background
  chrome.runtime.onMessage.addListener((req, sender, sendResponse) => {
    if (req.action === 'ping') {
      sendResponse({ status: 'active' });
      return true;
    }
    if (req.action === 'startCompletion' && !isRunning) {
      startEngine().then(r => sendResponse(r));
      return true;
    }
    if (req.action === 'generateCert') {
      generateCertificate().then(r => sendResponse(r));
      return true;
    }
    
    // VUBuddy Messaging Handlers
    if (req.type === 'UPDATE_SETTINGS') {
      handleSettingUpdate(req.setting, req.value);
      sendResponse({ success: true });
      return true;
    }
    if (req.type === 'SOLVE_QUIZ') {
      extractQuizQuestions();
      sendResponse({ success: true });
      return true;
    }
    if (req.type === 'VISUAL_SOLVE_QUIZ') {
      if (isMainFrame && hasContentIframe()) {
        broadcastToChildFrames('VISUAL_SOLVE_QUIZ');
        sendResponse({ success: true, forwarded: true });
        return true;
      }
      visualSolveQuiz().then(r => sendResponse(r));
      return true;
    }
    if (req.type === 'SKIP_ALL_LECTURES' || req.type === 'EXECUTE_SKIP_ALL') {
      autoSkipLectures();
      sendResponse({ success: true });
      return true;
    }
    if (req.type === 'MARK_ALL_LECTURES_VIEWED') {
      markAllLecturesViewed();
      sendResponse({ success: true });
      return true;
    }
    if (req.type === 'DISPLAY_ANSWERS') {
      displayAnswersInPanel(req.answers);
      sendResponse({ success: true });
      return true;
    }
  });

  // Listen for postMessage from child frames
  window.addEventListener('message', event => {
    if (event.data) {
      if (event.data.action === 'contentProcessed') {
        if (childFrameProcessedResolver) {
          const resolve = childFrameProcessedResolver;
          childFrameProcessedResolver = null;
          resolve(true);
        }
      } else if (event.data.action === 'startCompletion' && !isMainFrame && !isRunning) {
        startEngine();
      } else if (event.data.action === 'VISUAL_SOLVE_QUIZ' && !isMainFrame) {
        visualSolveQuiz();
      }
    }
  });

  // ==================== MAIN ENGINE ====================

  async function startEngine() {
    if (isRunning) return { status: 'error', message: 'Already running' };
    isRunning = true;
    
    // Save active state to survive page reloads
    await chrome.storage.local.set({ autoCompleteActive: true });
    
    const settings = await chrome.storage.sync.get(['xaiApiKey','autoSubmit','continuousMode','generateCert']);
    if (!settings.xaiApiKey) {
      isRunning = false;
      return { status: 'error', message: 'No API key' };
    }

    sendStatus({ log: ['INFO', `Engine active in ${isMainFrame ? 'parent frame' : 'content iframe'}...`] });

    try {
      if (isMainFrame) {
        await runMainFrameFlow(settings);
      } else {
        await runChildFrameFlow(settings);
      }
    } catch(e) {
      sendStatus({ log: ['ERROR', `Engine error: ${e.message}`] });
    }

    isRunning = false;
    return { status: 'started' };
  }

  // ==================== PARENT FRAME FLOW ====================

  async function runMainFrameFlow(settings) {
    sendStatus({ log: ['INFO', 'Main orchestrator started.'] });
    let maxPages = 200; // Safety limit
    let pageCount = 0;

    while (pageCount < maxPages) {
      pageCount++;
      sendStatus({ currentPage: pageCount, totalPages: '...' });

      // 1. Check if there is an active content iframe
      if (hasContentIframe()) {
        sendStatus({ log: ['INFO', 'Active content iframe detected — triggering iframe auto-completion...'] });
        broadcastToChildFrames();
        const processed = await waitForChildFrame(25000); // Wait up to 25s
        if (processed) {
          sendStatus({ log: ['SUCCESS', 'Iframe content finished processing.'] });
        } else {
          sendStatus({ log: ['WARN', 'Iframe completion timeout — proceeding to next page.'] });
        }
      } else {
        // No iframe, process parent content directly
        await completeVisibleTasks(settings);
      }

      // 2. Continuous navigation check
      if (settings.continuousMode === false) {
        break;
      }

      const arrow = await findNextArrow();
      if (!arrow) {
        sendStatus({ log: ['WARN', 'No navigation arrow found — course outline complete or locked page.'] });
        break;
      }

      sendStatus({ log: ['INFO', 'Advancing to next course page...'] });
      simulateClick(arrow);

      // Wait for navigation transition
      const moved = await waitForNextPage(8000);
      if (!moved) {
        sendStatus({ log: ['INFO', 'No further pages detected. Done.'] });
        break;
      }

      await delay(2500); // Let new page load and render
    }

    // Generate certificate summary if enabled
    if (settings.generateCert !== false) {
      await generateCertificate();
    }

    sendStatus({ done: true, log: ['SUCCESS', '✅ Course run successfully completed!'] });
    await chrome.storage.local.set({ autoCompleteActive: false });
  }

  function hasContentIframe() {
    const iframes = [...document.querySelectorAll('iframe')];
    for (const iframe of iframes) {
      const src = iframe.src || '';
      if (/onetrust|cookielaw|doubleclick|google|facebook|marketo|analytics|salesforce|liveagent/i.test(src)) {
        continue;
      }
      const rect = iframe.getBoundingClientRect();
      if (rect.width > 200 && rect.height > 200) {
        return true;
      }
    }
    return false;
  }

  function broadcastToChildFrames(action = 'startCompletion') {
    const iframes = document.querySelectorAll('iframe');
    iframes.forEach(iframe => {
      try {
        iframe.contentWindow.postMessage({ action }, '*');
      } catch(e) {}
    });
  }

  function waitForChildFrame(timeoutMs) {
    return new Promise(resolve => {
      childFrameProcessedResolver = resolve;
      setTimeout(() => {
        if (childFrameProcessedResolver === resolve) {
          childFrameProcessedResolver = null;
          resolve(false); // timeout
        }
      }, timeoutMs);
    });
  }

  // ==================== CONTENT IFRAME FLOW ====================

  async function runChildFrameFlow(settings) {
    // 1. Process local iframe tasks
    await completeVisibleTasks(settings);
    
    // 2. Notify parent to trigger next navigation arrow
    window.parent.postMessage({ action: 'contentProcessed' }, '*');
  }

  // ==================== VISIBLE TASKS ====================

  async function completeVisibleTasks(settings) {
    await waitForPage();
    const ctx = getContentContext();
    const url = ctx.url.toLowerCase();
    const title = getPageTitle(ctx).toLowerCase();
    
    let body = '';
    try {
      if (ctx.isIframe && !ctx.crossOrigin) {
        body = ctx.doc.body?.textContent?.toLowerCase() || '';
      } else if (!ctx.isIframe) {
        body = document.body?.textContent?.toLowerCase() || '';
      }
    } catch (e) {}

    // Classification 1: Locked content
    if (body.includes('locked content') || body.includes('content is locked')) {
      sendStatus({ log: ['WARN', 'Content is locked. Waiting...'] });
      await delay(5000);
      return;
    }

    // Classification 2: Quiz, Exam, Survey with questions
    const questions = await findAllQuestions();
    
    if (questions.length > 0) {
      sendStatus({ 
        tasksTotal: questions.length,
        log: ['INFO', `Found ${questions.length} questions — running Visual AI Solver...`] 
      });

      let success = false;
      try {
        const res = await visualSolveQuiz();
        if (res && res.success) {
          success = true;
        }
      } catch (e) {
        sendStatus({ log: ['WARN', `Visual solver failed: ${e.message}. Retrying with text AI...`] });
      }

      if (!success) {
        sendStatus({ log: ['INFO', 'Running text-based AI fallback...'] });
        let completed = 0;
        const answers = [];
        const questionsToQueryAI = [];

        for (const q of questions) {
          const heuristicIndices = heuristicAnswer(q.questionText, q.optionTexts, q.type);
          if (heuristicIndices !== null) {
            answers.push({
              question_index: q.index,
              selected_indices: heuristicIndices,
              explanation: 'Heuristic survey match'
            });
          } else {
            questionsToQueryAI.push(q);
          }
        }

        if (questionsToQueryAI.length > 0) {
          const aiAnswers = await getAIAnswers(questionsToQueryAI, settings.xaiApiKey, settings.model || 'grok-2');
          if (aiAnswers && aiAnswers.length > 0) {
            answers.push(...aiAnswers);
          }
        }

        for (const ans of answers) {
          const ok = await fillAnswer(questions[ans.question_index], ans.selected_indices, settings);
          if (ok) {
            completed++;
            sendStatus({ tasksDone: completed });
          }
        }

        sendStatus({ log: ['SUCCESS', `${completed}/${questions.length} questions completed`] });
      }

      // Submit
      if (settings.autoSubmit !== false) {
        await delay(1000);
        const submitted = await clickSubmit();
        if (submitted) {
          sendStatus({ log: ['SUCCESS', 'Answers submitted!'] });
          await delay(3000);
        }
      }
      return;
    }

    // Classification 3: Video page
    const hasVideo = ctx.doc.querySelector('video') || title.includes('video') || url.includes('video') || 
                     [...ctx.doc.querySelectorAll('iframe')].some(f => /brightcove|player|video|youtube|vimeo|vjs|play/i.test(f.src || ''));
    if (hasVideo) {
      await handleVideo(ctx.doc);
      return;
    }

    // Classification 4: Packet Tracer
    const hasPT = ctx.doc.querySelector('a[href*=".pkt"], a[href*=".pkz"]') ||
                  title.includes('packet tracer') || title.includes(' pt ') ||
                  body.includes('packet tracer activity') || url.includes('packettracer');
    if (hasPT) {
      await handlePT(ctx.doc);
      return;
    }

    // Classification 5: Default reading page
    await handleReading();
  }

  // ==================== FIND ALL QUESTIONS ====================

  async function findAllQuestions() {
    const results = [];
    try {
      const ctx = getContentContext();
      const doc = ctx.doc || document;

      // Strategy 1: NetAcad Angular shadow DOM — deep recursive traversal
      const shadowResults = findQuestionsInShadowDOM(doc);
      if (shadowResults.length > 0) {
        sendStatus({ log: ['INFO', `Shadow DOM found ${shadowResults.length} question(s)`] });
        return shadowResults;
      }

      // Strategy 2: NetAcad plain DOM — questions structured as divs with radio inputs
      // Looks for question containers by scanning radio input groups
      const netacadResults = findNetAcadQuestions(doc);
      if (netacadResults.length > 0) {
        sendStatus({ log: ['INFO', `NetAcad DOM found ${netacadResults.length} question(s)`] });
        return netacadResults;
      }

      // Strategy 3: Standard form radio/checkbox groups
      const radios = [...doc.querySelectorAll('input[type="radio"]')].filter(r => isValidInput(r));
      const groups = {};
      for (const r of radios) {
        const key = r.name || r.getAttribute('name') || '_' + Math.random();
        if (!groups[key]) groups[key] = [];
        groups[key].push(r);
      }

      let qIndex = 0;
      for (const [, inputs] of Object.entries(groups)) {
        const q = buildFallbackQuestion(inputs, 'radio', qIndex);
        if (q) { results.push(q); qIndex++; }
      }

      const checkboxes = [...doc.querySelectorAll('input[type="checkbox"]')].filter(r => isValidInput(r));
      const cbGroups = {};
      for (const cb of checkboxes) {
        const key = cb.name || '_cb_' + Math.random();
        if (!cbGroups[key]) cbGroups[key] = [];
        cbGroups[key].push(cb);
      }
      for (const [, inputs] of Object.entries(cbGroups)) {
        const q = buildFallbackQuestion(inputs, 'checkbox', qIndex);
        if (q) { results.push(q); qIndex++; }
      }

    } catch(e) {
      console.error('[Engine] Error finding questions:', e);
    }
    return results;
  }

  // Recursively walk shadow DOM trees to find question elements
  function findQuestionsInShadowDOM(root, depth = 0) {
    if (depth > 10) return [];
    const results = [];
    try {
      // Check this root for question-type custom elements
      const qTypeSelectors = [
        'mcq-view', 'drag-drop-view', 'fill-blank-view', 'short-answer-view',
        'matching-view', 'assessment-view', 'quiz-view', 'exam-view', 'question-view'
      ];
      for (const sel of qTypeSelectors) {
        const els = (root.querySelectorAll ? root.querySelectorAll(sel) : []);
        for (const el of els) {
          const data = extractQuestion(el, results.length);
          if (data) results.push(data);
        }
      }

      // Recurse into all shadow roots on this level
      const all = root.querySelectorAll ? root.querySelectorAll('*') : [];
      for (const el of all) {
        if (el.shadowRoot) {
          const sub = findQuestionsInShadowDOM(el.shadowRoot, depth + 1);
          results.push(...sub);
        }
      }
    } catch(e) {}
    return results;
  }

  // NetAcad-specific: find questions rendered as plain HTML radio groups
  // (used on End-of-Course surveys and some exam pages)
  function findNetAcadQuestions(doc) {
    const results = [];
    try {
      // NetAcad renders: <div class="question"> or <div> with <p>question text</p> + radio inputs
      // Collect all radio inputs and group by the closest question wrapper
      const allRadios = [...doc.querySelectorAll('input[type="radio"]')].filter(r => isValidInput(r));
      if (allRadios.length === 0) return results;

      // Group radios by their name attribute (each group = one question)
      const nameGroups = {};
      for (const r of allRadios) {
        const key = r.name || r.closest('[class*="question"]')?.id || 'q_' + results.length;
        if (!nameGroups[key]) nameGroups[key] = [];
        nameGroups[key].push(r);
      }

      let qIndex = 0;
      for (const [, radios] of Object.entries(nameGroups)) {
        if (radios.length < 2) continue; // skip lone radios
        
        // Find the question text by walking up from first radio
        const questionText = extractQuestionTextNearInput(radios[0], doc);
        const options = radios.map((r, i) => ({
          element: getClickTarget(r),
          text: getOptionText(r, doc),
          isInput: true,
          index: i
        })).filter(o => o.text && o.text.length > 0);

        if (options.length < 2) continue;

        // Find the container element
        const container = radios[0].closest(
          '[class*="question"], [class*="item"], fieldset, form, .row, div'
        ) || radios[0].parentElement;

        results.push({
          index: qIndex++,
          questionText: questionText || `Question ${qIndex}`,
          questionElement: container,
          options,
          optionTexts: options.map(o => o.text),
          type: 'radio'
        });
      }
    } catch(e) {
      console.error('[Engine] NetAcad question parse error:', e);
    }
    return results;
  }

  // Walk up from an input to find nearby question text
  function extractQuestionTextNearInput(input, doc) {
    // Try walking up to find a sibling or parent with meaningful text
    let el = input.parentElement;
    for (let i = 0; i < 10 && el; i++) {
      // Look for a preceding sibling that has substantial text
      let sib = el.previousElementSibling;
      for (let j = 0; j < 5 && sib; j++) {
        const t = sib.textContent?.replace(/\s+/g, ' ').trim();
        if (t && t.length > 15 && !/^[A-D]\.?$/.test(t)) {
          return t.slice(0, 500);
        }
        sib = sib.previousElementSibling;
      }
      // Check the el itself if it has a distinct question-looking child
      const qtEl = el.querySelector(
        'p, h2, h3, h4, .question-text, [class*="question-text"], [class*="prompt"], legend'
      );
      if (qtEl) {
        const t = qtEl.textContent?.replace(/\s+/g, ' ').trim();
        if (t && t.length > 15) return t.slice(0, 500);
      }
      el = el.parentElement;
    }
    // Last resort: look for numbered question element anywhere above
    const candidates = [...doc.querySelectorAll('p, h2, h3, h4, legend, [class*="question-text"]')];
    for (const c of candidates) {
      const t = c.textContent?.trim();
      if (t && t.length > 15 && (t.includes('?') || /^(which|what|how|why|who|when|describe|identify|select)/i.test(t))) {
        return t.slice(0, 500);
      }
    }
    return '';
  }

  function extractQuestion(el, index) {
    try {
      const shadow = el.shadowRoot || el;
      let questionText = '';
      
      const textEl = shadow.querySelector(
        '.question-text, .prompt, .prompt-text, h2, h3, ' +
        '[data-testid="question-text"], .stimulus, .ue-question-text'
      );
      if (textEl) questionText = textEl.textContent.trim();

      if (!questionText) {
        // Get all meaningful text
        const allText = shadow.body?.textContent || shadow.textContent || '';
        questionText = allText.replace(/\s+/g, ' ').trim().substring(0, 500);
      }

      if (!questionText) return null;

      // Extract options
      const options = [];
      const optionEls = shadow.querySelectorAll(
        'input[type="radio"], input[type="checkbox"], ' +
        '.answer-option, .choice-item, .option-label, ' +
        'label, [role="radio"], [role="checkbox"]'
      );
      
      const seenTexts = new Set();
      optionEls.forEach(opt => {
        let text = '';
        let isInput = false;
        
        if (opt.tagName === 'INPUT') {
          isInput = true;
          const parent = opt.closest('label, .option, .choice, div, span');
          text = parent ? parent.textContent.trim() : (opt.value || opt.nextSibling?.textContent || '').trim();
        } else {
          text = opt.textContent.trim();
        }

        if (text && !seenTexts.has(text)) {
          seenTexts.add(text);
          options.push({
            element: opt,
            text,
            isInput,
            index: options.length
          });
        }
      });

      return {
        index,
        questionText,
        questionElement: el,
        options,
        optionTexts: options.map(o => o.text),
        type: shadow.querySelector('input[type="checkbox"]') ? 'checkbox' : 
               shadow.querySelector('input[type="radio"]') ? 'radio' : 'unknown'
      };
    } catch(e) {
      return null;
    }
  }

  // ==================== AI ANSWER FETCHING ====================

  async function getAIAnswers(questions, apiKey, model) {
    const systemPrompt = `You are an online learning platform study assistant. For each question, determine the correct answer(s) for helpful study notes.

Return ONLY a JSON array. Each object:
{"question_index": N, "selected_indices": [0-based indices], "explanation": "brief explanation"}

- Single answer questions: ONE index in selected_indices
- Multi-answer questions: ALL correct indices
- Be precise and accurate based on curriculum knowledge
- Return valid JSON only, no other text`;

    const userPrompt = `Answer these questions from an online learning platform. Return ONLY valid JSON for helpful study notes.

${JSON.stringify(questions.map(q => ({
  question_index: q.index,
  question: q.questionText,
  options: q.optionTexts
})), null, 2)}`;

    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        const resp = await fetch('https://api.x.ai/v1/chat/completions', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'Authorization': `Bearer ${apiKey}`
          },
          body: JSON.stringify({
            model: model || 'grok-3',
            messages: [
              { role: 'system', content: systemPrompt },
              { role: 'user', content: userPrompt }
            ],
            temperature: 0.1,
            max_tokens: 8192
          })
        });

        if (!resp.ok) {
          const err = await resp.text();
          sendStatus({ log: ['ERROR', `API HTTP ${resp.status}: ${err.slice(0,200)}`] });
          if (resp.status === 429) { await delay(5000); continue; }
          throw new Error(`HTTP ${resp.status}: ${err.slice(0,100)}`);
        }

        const data = await resp.json();
        // Standard OpenAI-compatible response format
        const output = data.choices?.[0]?.message?.content || data.output_text || '';
        sendStatus({ log: ['INFO', `AI raw response: ${output.slice(0, 150)}`] });

        const match = output.match(/\[[\s\S]*\]/);
        if (!match) throw new Error('No JSON array in response');
        
        const parsed = JSON.parse(match[0]);
        if (!Array.isArray(parsed)) throw new Error('Not an array');
        
        return parsed;

      } catch(e) {
        sendStatus({ log: ['ERROR', `API attempt ${attempt+1}: ${e.message}`] });
        if (attempt === 2) return null;
        await delay(2000);
      }
    }
    return null;
  }

  // ==================== FILL ANSWERS ====================

  async function fillAnswer(question, selectedIndices, settings) {
    if (!question || !selectedIndices?.length) return false;

    try {
      const shadow = question.questionElement.shadowRoot;
      const root = shadow || question.questionElement;

      // Deselect all first (for radio)
      root.querySelectorAll('input[type="radio"]').forEach(r => r.checked = false);

      // Select each chosen option
      for (const idx of selectedIndices) {
        const opt = question.options[idx];
        if (!opt) continue;

        const el = opt.element;
        await delay(200);
        el.scrollIntoView({ block: 'center', behavior: 'smooth' });
        await delay(100);

        if (el.tagName === 'INPUT') {
          // For Angular/React: set native value then dispatch proper events
          const nativeInputValueSetter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'checked')?.set;
          if (nativeInputValueSetter) nativeInputValueSetter.call(el, true);
          else el.checked = true;

          // Full event sequence required by Angular
          el.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, composed: true }));
          el.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, composed: true }));
          el.dispatchEvent(new MouseEvent('click', { bubbles: true, composed: true }));
          el.dispatchEvent(new Event('input', { bubbles: true, composed: true }));
          el.dispatchEvent(new Event('change', { bubbles: true, composed: true }));
        } else {
          // Non-input element (label, div option, etc.) — click it
          el.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true, composed: true }));
          el.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, cancelable: true, composed: true }));
          el.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, composed: true }));
          // Also check any associated input inside
          const input = el.querySelector('input[type="radio"],input[type="checkbox"]') ||
                        el.closest('label')?.querySelector('input');
          if (input) {
            const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'checked')?.set;
            if (setter) setter.call(input, true);
            else input.checked = true;
            input.dispatchEvent(new Event('change', { bubbles: true, composed: true }));
          }
        }
      }

      return true;
    } catch(e) {
      console.error('[Engine] Fill error:', e);
      return false;
    }
  }

  // ==================== SUBMIT ====================

  async function clickSubmit() {
    const roots = [
      document,
      document.querySelector('app-root')?.shadowRoot,
      document.querySelector('app-root')?.shadowRoot?.querySelector('page-view')?.shadowRoot
    ];

    const submitTexts = ['submit','next','check','score','grade','finish','complete','done','continue'];

    for (const root of roots) {
      if (!root) continue;
      
      // Direct buttons
      const allButtons = root.querySelectorAll('button, [role="button"], input[type="submit"]');
      for (const btn of allButtons) {
        const text = (btn.textContent || btn.value || '').toLowerCase().trim();
        if (submitTexts.some(s => text.includes(s)) && !text.includes('cancel')) {
          btn.click();
          return true;
        }
      }

      // Search within shadow roots
      const allElements = root.querySelectorAll('*');
      for (const el of allElements) {
        if (!el.shadowRoot) continue;
        const btns = el.shadowRoot.querySelectorAll('button, [role="button"]');
        for (const btn of btns) {
          const text = (btn.textContent || '').toLowerCase().trim();
          if (submitTexts.some(s => text.includes(s))) {
            btn.click();
            return true;
          }
        }
      }
    }

    // Last resort: find any enabled button in the page-view
    try {
      const pv = document.querySelector('app-root')?.shadowRoot?.querySelector('page-view');
      if (pv?.shadowRoot) {
        const enabled = pv.shadowRoot.querySelectorAll('button:not([disabled])');
        if (enabled.length > 0) {
          // Click the last one (usually "Next")
          enabled[enabled.length - 1].click();
          return true;
        }
      }
    } catch(e) {}

    return false;
  }

  // ==================== NAVIGATE ALL MODULES ====================

  async function waitForNextPage(timeoutMs) {
    const startUrl = window.location.href;
    const startTime = Date.now();

    while (Date.now() - startTime < timeoutMs) {
      // URL change
      if (window.location.href !== startUrl) return true;

      // New questions appeared
      const qs = await findAllQuestions();
      if (qs.length > 0) return true;

      // New content in shadow DOM
      try {
        const appRoot = document.querySelector('app-root');
        if (appRoot?.shadowRoot) {
          const html = appRoot.shadowRoot.innerHTML;
          if (html.includes('article-view') || html.includes('block-view')) {
            return true;
          }
        }
      } catch(e) {}

      await delay(300);
    }
    return false;
  }

  // ==================== NON-QUESTION TASKS ====================

  async function completeNonQuestionTasks() {
    // Click "Mark Complete" buttons
    document.querySelectorAll('button').forEach(btn => {
      const t = btn.textContent.toLowerCase();
      if (t.includes('mark complete') || t.includes('complete') || 
          t.includes('done') || t.includes('finish')) {
        btn.click();
      }
    });

    // Fill any text inputs with dummy data if required
    document.querySelectorAll('input[type="text"], textarea').forEach(input => {
      if (!input.value && input.required !== false) {
        input.value = 'Completed';
        input.dispatchEvent(new Event('input', { bubbles: true }));
        input.dispatchEvent(new Event('change', { bubbles: true }));
      }
    });
  }

  // ==================== VIDEO HANDLER ====================

  async function handleVideo(doc) {
    sendStatus({ log: ['INFO', 'Video page detected — preparing simulation...'] });
    
    // 1. Attempt to find HTML5 video element (local or same-origin frame)
    let foundLocalVideo = false;
    const video = doc.querySelector('video');
    if (video) {
      await controlVideo(video);
      foundLocalVideo = true;
    } else {
      const iframes = [...doc.querySelectorAll('iframe')];
      for (const f of iframes) {
        try {
          const iDoc = f.contentDocument || f.contentWindow?.document;
          if (iDoc) {
            const innerVideo = iDoc.querySelector('video');
            if (innerVideo) {
              await controlVideo(innerVideo);
              foundLocalVideo = true;
              break;
            }
          }
        } catch (e) {}
      }
    }

    // 2. If no local HTML5 video, handle cross-origin video player frames
    if (!foundLocalVideo) {
      const videoIframes = [...doc.querySelectorAll('iframe')].filter(f => {
        const src = (f.src || '').toLowerCase();
        return /brightcove|player|video|youtube|vimeo|vjs|play/i.test(src) || 
               f.id.toLowerCase().includes('video') || f.className.toLowerCase().includes('video');
      });

      if (videoIframes.length > 0) {
        sendStatus({ log: ['INFO', 'Embedded video player detected — initiating playback simulation...'] });
        for (const iframe of videoIframes) {
          try {
            iframe.scrollIntoView({ behavior: 'smooth', block: 'center' });
            await delay(800);
            
            // Try to click the center of the iframe to trigger the video's overlay play button
            simulateClick(iframe);
            sendStatus({ log: ['SUCCESS', 'Video playback click simulated'] });
          } catch(e) {}
        }
        // Wait 6 seconds to let the video play/register watch activity
        sendStatus({ log: ['INFO', 'Simulating watching video (waiting 6s)...'] });
        await delay(6000);
      } else {
        sendStatus({ log: ['INFO', 'No iframe video found — checking for generic video elements...'] });
        const playBtns = [...doc.querySelectorAll('button, a, div[class*="play"], svg[class*="play"], i[class*="play"]')].filter(el => {
          const t = (el.textContent || '').toLowerCase();
          return t.includes('play') || t.includes('watch') || t.includes('video');
        });
        if (playBtns.length > 0) {
          simulateClick(playBtns[0]);
          await delay(5000);
        }
      }
    }

    // Scroll page to simulate reading/acknowledging transcript
    window.scrollTo({ top: document.body.scrollHeight / 2, behavior: 'smooth' });
    await delay(1000);
    window.scrollTo({ top: document.body.scrollHeight, behavior: 'smooth' });
    await delay(2000);
    sendStatus({ log: ['SUCCESS', 'Video item fully simulated!'] });
  }

  async function controlVideo(video) {
    try {
      video.muted  = true;
      video.volume = 0;
      if (video.duration && isFinite(video.duration) && video.duration > 0) {
        video.currentTime = video.duration * 0.95;
      }
      await video.play().catch(() => {});
      await delay(1500);
      if (video.duration && isFinite(video.duration)) {
        video.currentTime = video.duration;
      }
      video.dispatchEvent(new Event('ended', { bubbles: true }));
      sendStatus({ log: ['SUCCESS', 'Video completed!'] });
    } catch (e) {}
  }

  // ==================== PACKET TRACER HANDLER ====================

  async function handlePT(doc) {
    sendStatus({ log: ['INFO', 'Packet Tracer page detected — locating target cards...'] });
    
    const ctx = getContentContext();
    const title = getPageTitle(ctx);
    const cleanTitle = title.replace(/^\d+[\d\.]*\s*(packet\s*tracer|video|reading|pt)?\s*-\s*/i, '').toLowerCase().trim();
    
    sendStatus({ log: ['INFO', `Cleaned page title: "${cleanTitle}"`] });

    // Find all clickable elements
    const allEls = [...doc.querySelectorAll('a, button, [role="button"], .btn, .button, div[class*="button"], div[class*="btn"], div[class*="card"]')];
    
    let launchBtns = allEls.filter(el => {
      const t = (el.textContent || '').toLowerCase().trim();
      if (!t || t.length < 5) return false;
      
      // Matches if element text contains clean title, or clean title contains element text,
      // or if it matches general PT download keywords
      return t.includes(cleanTitle) || cleanTitle.includes(t) ||
             t.includes('packet tracer') || t.includes('launch') || t.includes('download') || 
             t.includes('simulation') || t.includes('.pkt') || t.includes('.pkz');
    });

    // If none, click cards or boxes that share at least 2 significant words with the title
    if (launchBtns.length === 0) {
      const titleWords = cleanTitle.split(/\s+/).filter(w => w.length > 3);
      launchBtns = allEls.filter(el => {
        const t = (el.textContent || '').toLowerCase().trim();
        if (!t || t.length < 5) return false;
        const matchedWords = titleWords.filter(w => t.includes(w));
        return matchedWords.length >= 2;
      });
    }

    // Click all target elements
    if (launchBtns.length > 0) {
      const uniqueBtns = [];
      for (const btn of launchBtns) {
        if (!uniqueBtns.some(b => b.contains(btn) || btn.contains(b))) {
          uniqueBtns.push(btn);
        }
      }

      sendStatus({ log: ['INFO', `Found ${uniqueBtns.length} match card(s) — simulating clicks...`] });
      for (const btn of uniqueBtns) {
        simulateClick(btn);
        await delay(1200);
      }
      sendStatus({ log: ['SUCCESS', 'Packet Tracer downloads triggered successfully!'] });
    } else {
      sendStatus({ log: ['WARN', 'Could not locate specific download cards. Clicking first card in view...'] });
      const cards = doc.querySelectorAll('div[class*="card"], div[class*="box"], [class*="download"]');
      if (cards.length > 0) {
        simulateClick(cards[0]);
      }
    }

    window.scrollTo({ top: document.body.scrollHeight / 2, behavior: 'smooth' });
    await delay(1000);
    window.scrollTo({ top: document.body.scrollHeight, behavior: 'smooth' });
    await delay(2000);
  }

  // ==================== READING HANDLER ====================

  async function handleReading() {
    sendStatus({ log: ['INFO', 'Reading page — scrolling...'] });
    window.scrollTo({ top: document.body.scrollHeight / 2, behavior: 'smooth' });
    await delay(1000);
    window.scrollTo({ top: document.body.scrollHeight, behavior: 'smooth' });
    await delay(1500);
  }

  // ==================== DOM HELPERS ====================

  function getContentContext() {
    const iframes = [...document.querySelectorAll('iframe')];
    let frame = null;
    for (const iframe of iframes) {
      try {
        const src = iframe.src || '';
        if (/onetrust|cookielaw|doubleclick|google|facebook|marketo|analytics|salesforce|liveagent/i.test(src)) {
          continue;
        }
        const iDoc = iframe.contentDocument || iframe.contentWindow?.document;
        if (iDoc) {
          frame = iframe;
          break;
        }
      } catch (e) {}
    }

    if (frame) {
      try {
        const iDoc = frame.contentDocument || frame.contentWindow?.document;
        if (iDoc) {
          return { doc: iDoc, url: frame.src || window.location.href, isIframe: true };
        }
      } catch (e) {
        return { doc: document, url: frame.src || window.location.href, isIframe: true, crossOrigin: true };
      }
    }
    return { doc: document, url: window.location.href, isIframe: false };
  }

  function getPageTitle(ctx) {
    const context = ctx || getContentContext();
    const doc = context.doc || document;
    const courseTitle = (document.title || '').trim();
    const courseHeader = document.querySelector('h1, h2')?.textContent?.trim() || '';

    const selectors = [
      '.sco-title', '.item-title', '.page-title', '.content-title',
      'h1', 'h2', 'h3',
      '.breadcrumb-item.active', '.breadcrumb .active',
      '[class*="title"]', '[class*="header"]'
    ];

    for (const sel of selectors) {
      const els = deepQueryAll(doc, sel);
      for (const el of els) {
        if (!isVisible(el)) continue;
        const text = el.textContent?.trim();
        if (!text || text.length < 3) continue;
        if (text === courseTitle || text === courseHeader) continue;
        if (courseTitle.includes(text) || courseHeader.includes(text)) continue;
        if (/menu|navigation|course|modules|curriculum|help/i.test(text)) continue;
        return text.slice(0, 80);
      }
    }
    if (context.isIframe && context.doc?.title) {
      const t = context.doc.title.trim();
      if (t && !t.includes('netacad') && !t.includes('launch')) return t;
    }
    return 'Course Item';
  }

  function deepQuery(root, selector) {
    if (!root) return null;
    try {
      const direct = (root.querySelector || (() => null)).call(root, selector);
      if (direct) return direct;
    } catch (e) {}
    const hosts = root.querySelectorAll ? Array.from(root.querySelectorAll('*')) : [];
    for (const el of hosts) {
      if (el.shadowRoot) {
        const found = deepQuery(el.shadowRoot, selector);
        if (found) return found;
      }
    }
    return null;
  }

  function deepQueryAll(root, selector) {
    const results = [];
    if (!root) return results;
    try {
      results.push(...Array.from((root.querySelectorAll || (() => [])).call(root, selector)));
    } catch (e) {}
    const hosts = root.querySelectorAll ? Array.from(root.querySelectorAll('*')) : [];
    for (const el of hosts) {
      if (el.shadowRoot) {
        results.push(...deepQueryAll(el.shadowRoot, selector));
      }
    }
    return results;
  }

  function isVisible(el) {
    if (!el) return false;
    const rect = el.getBoundingClientRect();
    try {
      const style = window.getComputedStyle(el);
      return rect.width > 0 && rect.height > 0 &&
        style.display !== 'none' &&
        style.visibility !== 'hidden';
    } catch (e) {
      return rect.width > 0 && rect.height > 0;
    }
  }

  function simulateClick(el) {
    if (!el) return false;
    try {
      el.scrollIntoView({ behavior: 'smooth', block: 'center' });
      ['mouseenter', 'mouseover', 'mousedown', 'mouseup', 'click'].forEach(evt => {
        el.dispatchEvent(new MouseEvent(evt, {
          bubbles: true, cancelable: true, view: window
        }));
      });
      return true;
    } catch (e) {
      try {
        el.click();
        return true;
      } catch (err) {
        return false;
      }
    }
  }

  function isValidInput(input) {
    const name = (input.name || input.id || '').toUpperCase();
    if (/^C00\d+$/.test(name)) return false;

    let labelText = '';
    if (input.id) {
      const lbl = input.ownerDocument?.querySelector(`label[for="${input.id}"]`);
      if (lbl) labelText = lbl.textContent || '';
    }
    if (!labelText) {
      labelText = input.closest('label')?.textContent || input.parentElement?.textContent || '';
    }

    const COOKIE_WORDS = /\b(cookie|privacy|gdpr|consent|tracking|analytical|functional|performance|targeting|necessary|marketing|leg\.interest|legitimate)\b/i;
    if (COOKIE_WORDS.test(labelText)) return false;

    const cookieContainer = input.closest(
      '#onetrust-consent-sdk, #onetrust-banner-sdk, #onetrust-pc-sdk, ' +
      '[class*="onetrust"], [class*="cookie-banner"], [class*="cookiebanner"], ' +
      '[id*="cookie"], [class*="consent"], [class*="gdpr"]'
    );
    if (cookieContainer) return false;

    return true;
  }

  function getOptionText(input, doc) {
    const d = doc || document;
    if (input.id) {
      const lbl = d.querySelector(`label[for="${input.id}"]`);
      if (lbl) return lbl.textContent?.trim() || '';
    }
    const wrap = input.closest('label');
    if (wrap) return wrap.textContent?.replace(/\s+/g, ' ').trim() || '';
    const parent = input.parentElement;
    return parent?.textContent?.trim() || input.value || '';
  }

  function getClickTarget(input) {
    if (input.id) {
      const lbl = input.ownerDocument?.querySelector(`label[for="${input.id}"]`);
      if (lbl) return lbl;
    }
    const wrap = input.closest('label');
    if (wrap) return wrap;
    const card = input.closest('[role="radio"], [role="option"], [class*="option"], [class*="choice"], [class*="answer"], [class*="radio-item"]');
    if (card) return card;
    return input.parentElement || input;
  }

  function getQuestionText(firstInput, doc) {
    const d = doc || document;
    let el = firstInput.parentElement;
    for (let i = 0; i < 8; i++) {
      if (!el) break;
      let prev = el.previousElementSibling;
      for (let j = 0; j < 4 && prev; j++) {
        const t = prev.textContent?.trim();
        if (t && t.length > 10 && !/^question\s*\d+$/i.test(t)) {
          return t.slice(0, 300);
        }
        prev = prev.previousElementSibling;
      }
      el = el.parentElement;
    }

    const candidates = [...d.querySelectorAll('p, .question-text, [class*="question"], legend, h2, h3, h4')];
    for (const el of candidates) {
      const t = el.textContent?.trim();
      if (t && t.length > 15 && (t.includes('?') || /which|rate|please|how|describe/i.test(t))) {
        return t.slice(0, 300);
      }
    }

    return 'Survey question';
  }

  function buildFallbackQuestion(inputs, type, index) {
    if (!inputs.length) return null;
    const doc = inputs[0].ownerDocument;
    
    // Assign proper indices
    const options = inputs.map((inp, idx) => ({
      element: getClickTarget(inp),
      text: getOptionText(inp, doc),
      isInput: true,
      index: idx
    }));

    const questionText = getQuestionText(inputs[0], doc);

    return {
      index,
      questionText,
      questionElement: inputs[0].closest('form, fieldset, div[class*="question"], div[class*="item"]') || inputs[0].parentElement,
      options,
      optionTexts: options.map(o => o.text),
      type
    };
  }

  async function findNextArrow() {
    // Strategy 1: aria-label based
    const ariaSelectors = [
      'button[aria-label="Next"]',
      'button[aria-label="next"]',
      'a[aria-label="Next"]',
      '[aria-label="Go to next page"]',
      '[aria-label="Next page"]',
      '[aria-label="Next item"]',
      '[title="Next"]',
    ];
    for (const sel of ariaSelectors) {
      const el = deepQuery(document, sel);
      if (el && isVisible(el) && !el.disabled) return el;
    }

    // Strategy 2: class/data based
    const classSelectors = [
      'button[class*="next"]',
      'a[class*="next"]',
      '[data-testid="next-button"]',
      '[data-testid="nextButton"]',
      '.btn-next', '.next-btn',
      '.navigation-next',
      '.arrow-next',
    ];
    for (const sel of classSelectors) {
      const el = deepQuery(document, sel);
      if (el && isVisible(el) && !el.disabled) return el;
    }

    // Strategy 3: Position based (right-side buttons)
    const allClickable = [...document.querySelectorAll('button:not([disabled]), a[href]')];
    const vw = window.innerWidth;
    const vh = window.innerHeight;

    const rightArrow = allClickable.find(el => {
      const rect = el.getBoundingClientRect();
      if (!isVisible(el)) return false;
      if (el.disabled) return false;

      const isRightSide = rect.left > vw * 0.55;
      const isMiddleVertically = rect.top > 100 && rect.top < vh * 0.9;
      const isSmall = rect.width > 0 && rect.width < 120 && rect.height < 120;

      const text = (el.textContent?.trim() || el.getAttribute('aria-label') || '').toLowerCase();
      const hasSVG = !!el.querySelector('svg');

      const looksLikeArrow = text === '>' || text === '›' || text === '→' || text === 'next' || (text === '' && hasSVG);
      return isRightSide && isMiddleVertically && isSmall && looksLikeArrow;
    });

    if (rightArrow) return rightArrow;

    // Strategy 4: SVG on the right side
    const svgBtns = allClickable.filter(el => {
      const rect = el.getBoundingClientRect();
      if (!isVisible(el) || el.disabled) return false;
      const isRight = rect.left > vw * 0.6 && rect.width < 150;
      return isRight && !!el.querySelector('svg, i[class*="chevron"], i[class*="arrow"], i[class*="next"]');
    });

    if (svgBtns.length > 0) {
      svgBtns.sort((a, b) => {
        const ra = a.getBoundingClientRect();
        const rb = b.getBoundingClientRect();
        return Math.abs(ra.top - vh / 2) - Math.abs(rb.top - vh / 2);
      });
      return svgBtns[0];
    }

    return null;
  }

  // ==================== CERTIFICATE GENERATOR ====================

  async function generateCertificate() {
    sendStatus({ log: ['INFO', 'Generating personal study completion summary...'] });

    // Get course name from the page
    let courseName = 'Online Learning Platform Course';
    try {
      const titleEl = document.querySelector('h1, h2, .course-title, .course-name');
      if (titleEl) courseName = titleEl.textContent.trim();
    } catch(e) {}

    // Get user name
    let userName = 'Student';
    try {
      const userEl = document.querySelector('[data-user-name], .user-name, .profile-name, .account-name');
      if (userEl) userName = userEl.textContent.trim();
    } catch(e) {}

    const today = new Date().toLocaleDateString('en-US', {
      year: 'numeric', month: 'long', day: 'numeric'
    });

    const certHTML = `<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8">
  <title>Personal Study Completion Summary - ${courseName}</title>
  <style>
    @page { size: landscape; margin: 0; }
    * { margin: 0; padding: 0; box-sizing: border-box; }
    body {
      width: 1100px; height: 850px;
      display: flex; align-items: center; justify-content: center;
      font-family: 'Georgia', 'Times New Roman', serif;
      background: #f5f0e8;
    }
    .certificate {
      width: 1000px; height: 750px;
      border: 20px solid #1a3a5c;
      border-image: linear-gradient(135deg, #1a3a5c, #58a6ff, #1a3a5c) 1;
      background: white;
      display: flex; flex-direction: column;
      align-items: center; justify-content: center;
      padding: 60px; text-align: center;
      position: relative;
      box-shadow: 0 10px 40px rgba(0,0,0,0.15);
    }
    .certificate::before {
      content: ''; position: absolute; top: 30px; left: 30px;
      right: 30px; bottom: 30px;
      border: 2px solid #c9a84c; pointer-events: none;
    }
    .badge { font-size: 64px; margin-bottom: 20px; }
    h1 { font-size: 36px; color: #1a3a5c; text-transform: uppercase; letter-spacing: 3px; margin-bottom: 10px; }
    .subtitle { font-size: 18px; color: #666; margin-bottom: 30px; text-transform: uppercase; letter-spacing: 2px; }
    .presented { font-size: 16px; color: #888; margin-bottom: 10px; }
    .name { font-size: 42px; color: #1a3a5c; font-weight: bold; margin-bottom: 15px; font-family: 'Brush Script MT', cursive; }
    .course { font-size: 24px; color: #333; margin-bottom: 10px; }
    .date { font-size: 16px; color: #888; margin-bottom: 30px; }
    .signature-line { width: 300px; border-top: 2px solid #333; margin-top: 40px; padding-top: 8px; font-size: 14px; color: #666; }
    .seal {
      position: absolute; bottom: 60px; right: 60px;
      width: 100px; height: 100px;
      border: 3px solid #c9a84c; border-radius: 50%;
      display: flex; align-items: center; justify-content: center;
      font-size: 12px; color: #c9a84c; font-weight: bold;
      text-transform: uppercase; letter-spacing: 1px;
      background: rgba(201,168,76,0.05);
    }
  </style>
</head>
<body>
<div class="certificate">
  <div class="badge">🎓</div>
  <h1>Personal Study Completion Summary</h1>
  <p class="subtitle">Online Learning Platform</p>
  <p class="presented">Presented for personal study purposes</p>
  <p class="name">${userName}</p>
  <p class="course">for successfully completing</p>
  <p class="course" style="font-weight:bold;font-size:26px;color:#1a3a5c;">${courseName}</p>
  <p class="date">Completed on ${today}</p>
  <p style="font-size:14px;color:#999;max-width:600px;">
    This personal study summary recognizes the dedication and achievement demonstrated 
    by completing all required modules, assessments, and practical exercises.
  </p>
  <div class="signature-line">Self-Documentation Record</div>
  <div class="seal">Study<br/>Summary</div>
</div>
</body>
</html>`;

    const blob = new Blob([certHTML], { type: 'text/html' });
    const dataUrl = URL.createObjectURL(blob);

    chrome.runtime.sendMessage({ 
      action: 'downloadCert', 
      dataUrl,
      filename: `Study_Summary_${courseName.replace(/[^a-zA-Z0-9]/g,'_')}.html`
    });

    sendStatus({ 
      certStatus: 'Study Summary Generated!',
      log: ['SUCCESS', '🎉 Personal study completion summary generated and downloading!'] 
    });

    return { status: 'generated' };
  }

  // ==================== UTILITY ====================

  async function waitForPage() {
    if (document.readyState !== 'complete') {
      await new Promise(r => window.addEventListener('load', r, { once: true }));
    }
    await delay(3000);
  }

  function delay(ms) {
    return new Promise(r => setTimeout(r, ms));
  }

  function sendStatus(data) {
    chrome.runtime.sendMessage({ action: 'statusUpdate', data });
  }

  // ==================== VISION-BASED QUIZ SOLVER ====================

  async function visualSolveQuiz() {
    sendStatus({ log: ['INFO', '📸 Capturing screen for visual AI solve...'] });

    // 1. Gather DOM questions as context for the AI
    let domQuestions = [];
    try {
      const qs = await findAllQuestions();
      domQuestions = qs.map(q => ({ question: q.questionText, options: q.optionTexts }));
      sendStatus({ log: ['INFO', `DOM context: found ${qs.length} question(s) to aid AI`] });
    } catch(e) {}

    // 2. Ask background to screenshot + call Grok Vision
    let result;
    try {
      result = await new Promise((resolve, reject) => {
        chrome.runtime.sendMessage(
          { type: 'CAPTURE_AND_SOLVE', questions: domQuestions },
          resp => {
            if (chrome.runtime.lastError) reject(new Error(chrome.runtime.lastError.message));
            else resolve(resp);
          }
        );
      });
    } catch(e) {
      sendStatus({ log: ['ERROR', `Vision request failed: ${e.message}`] });
      return { success: false };
    }

    if (!result?.success) {
      sendStatus({ log: ['ERROR', `Vision API error: ${result?.error || 'Unknown error'}`] });
      return { success: false };
    }

    sendStatus({ log: ['SUCCESS', `📸 AI Vision returned ${result.answers.length} answer(s) — applying...`] });
    await applyVisionAnswers(result.answers, result.screenshotDataUrl);
    return { success: true };
  }

  async function applyVisionAnswers(answers, screenshotDataUrl) {
    if (!answers || answers.length === 0) {
      sendStatus({ log: ['WARN', 'Vision returned no answers to apply'] });
      return;
    }

    const ctx = getContentContext();
    const doc = ctx.doc || document;

    const allDomQuestions = await findAllQuestions();
    let applied = 0;

    for (const ans of answers) {
      const qText = (ans.question_text || '').toLowerCase().trim();
      const correctText = (ans.correct_option_text || '').toLowerCase().trim();
      if (!correctText && (!Array.isArray(ans.selected_indices) || ans.selected_indices.length === 0)) continue;

      // Find the best matching DOM question
      let bestQ = null;
      let highestScore = 0;

      for (const domQ of allDomQuestions) {
        const domQText = domQ.questionText.toLowerCase().trim();
        let score = 0;
        if (domQText.includes(qText) || qText.includes(domQText)) {
          score = Math.min(domQText.length, qText.length);
        } else {
          // Count word overlaps
          const words1 = qText.split(/\W+/).filter(w => w.length > 3);
          const words2 = domQText.split(/\W+/).filter(w => w.length > 3);
          const common = words1.filter(w => words2.includes(w));
          score = common.length;
        }

        if (score > highestScore) {
          highestScore = score;
          bestQ = domQ;
        }
      }

      // If we couldn't find a good question match by text, fallback to index
      if (!bestQ || highestScore < 2) {
        bestQ = allDomQuestions[ans.question_index];
      }

      if (bestQ) {
        let bestOptIdx = -1;
        let optMatched = false;

        // 1. Try matching option text
        if (correctText) {
          bestOptIdx = bestQ.optionTexts.findIndex(optT => {
            const t = optT.toLowerCase().trim();
            return t.includes(correctText) || correctText.includes(t);
          });
          if (bestOptIdx !== -1) optMatched = true;
        }

        // 2. Try matching by index if text match failed
        if (!optMatched && Array.isArray(ans.selected_indices) && ans.selected_indices.length > 0) {
          bestOptIdx = ans.selected_indices[0];
        }

        if (bestOptIdx !== -1 && bestOptIdx < bestQ.options.length) {
          const settings = await chrome.storage.local.get(['autoSubmit']);
          const ok = await fillAnswer(bestQ, [bestOptIdx], settings);
          if (ok) {
            sendStatus({ log: ['SUCCESS', `✅ Q${ans.question_index + 1}: Selected "${bestQ.optionTexts[bestOptIdx]}" — ${ans.explanation || ''}` ] });
            applied++;
          }
        }
      } else {
        // Fallback: If we couldn't map to a DOM question container, search all radios globally on page
        const allRadios = [...doc.querySelectorAll('input[type="radio"]')].filter(r => isValidInput(r));
        for (const radio of allRadios) {
          const labelText = getOptionText(radio, doc).toLowerCase();
          if (labelText.includes(correctText) || correctText.includes(labelText.slice(0, 30))) {
            await clickRadioInput(radio, doc);
            sendStatus({ log: ['SUCCESS', `✅ Q${ans.question_index + 1} (global fallback): Selected "${ans.correct_option_text}"` ] });
            applied++;
            break;
          }
        }
      }
    }

    sendStatus({ log: ['SUCCESS', `📸 Visual solve complete: ${applied}/${answers.length} answers applied`] });

    // Show a floating preview of the screenshot with answers overlaid
    showVisionResultPanel(answers, screenshotDataUrl);

    // Auto-submit if all applied
    const stored = await chrome.storage.local.get(['autoSubmit']);
    if (stored.autoSubmit !== false && applied > 0) {
      await delay(800);
      await clickSubmit();
    }
  }

  async function clickRadioInput(radio, doc) {
    const target = getClickTarget(radio);
    target.scrollIntoView({ block: 'center', behavior: 'smooth' });
    await delay(150);

    // Use native setter to bypass React/Angular input interception
    const nativeSetter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'checked')?.set;
    if (nativeSetter) nativeSetter.call(radio, true);
    else radio.checked = true;

    ['mousedown','mouseup','click'].forEach(evt =>
      radio.dispatchEvent(new MouseEvent(evt, { bubbles: true, cancelable: true, composed: true }))
    );
    radio.dispatchEvent(new Event('input',  { bubbles: true, composed: true }));
    radio.dispatchEvent(new Event('change', { bubbles: true, composed: true }));

    // Also click the label wrapper for visual feedback
    if (target !== radio) {
      target.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
    }
  }

  function showVisionResultPanel(answers, screenshotDataUrl) {
    // Remove old panel if exists
    document.getElementById('vb-vision-panel')?.remove();

    const panel = document.createElement('div');
    panel.id = 'vb-vision-panel';
    panel.style.cssText = [
      'position:fixed','top:16px','right:16px','z-index:2147483647',
      'width:360px','max-height:80vh','overflow-y:auto',
      'background:linear-gradient(135deg,#0d1b2a,#1a3a5c)',
      'color:#e0f0ff','border-radius:12px',
      'box-shadow:0 8px 32px rgba(0,0,0,0.6)',
      'font-family:"Segoe UI",Arial,sans-serif','font-size:13px',
      'border:1px solid rgba(88,166,255,0.3)','padding:0'
    ].join(';');

    const header = document.createElement('div');
    header.style.cssText = 'display:flex;align-items:center;justify-content:space-between;padding:12px 16px;border-bottom:1px solid rgba(255,255,255,0.1);';
    header.innerHTML = `
      <span style="font-weight:700;font-size:14px;">📸 Visual AI Solve</span>
      <button id="vb-vision-close" style="background:none;border:none;color:#aaa;font-size:18px;cursor:pointer;line-height:1;">×</button>`;

    const body = document.createElement('div');
    body.style.cssText = 'padding:12px 16px;';

    // Screenshot thumbnail
    if (screenshotDataUrl) {
      const img = document.createElement('img');
      img.src = screenshotDataUrl;
      img.style.cssText = 'width:100%;border-radius:6px;margin-bottom:10px;border:1px solid rgba(255,255,255,0.1);';
      body.appendChild(img);
    }

    // Answers list
    answers.forEach((ans, i) => {
      const card = document.createElement('div');
      card.style.cssText = 'background:rgba(255,255,255,0.05);border-radius:8px;padding:10px;margin-bottom:8px;border-left:3px solid #58a6ff;';
      card.innerHTML = `
        <div style="font-weight:600;color:#58a6ff;margin-bottom:4px;">Q${i + 1}: ${ans.question_text?.slice(0,80) || ''}...</div>
        <div style="color:#4ade80;margin-bottom:4px;">✅ ${ans.correct_option_text || ''}</div>
        <div style="color:#94a3b8;font-size:11px;">${ans.explanation || ''}</div>`;
      body.appendChild(card);
    });

    panel.appendChild(header);
    panel.appendChild(body);
    document.body.appendChild(panel);

    document.getElementById('vb-vision-close').onclick = () => panel.remove();
    // Auto-remove after 30 seconds
    setTimeout(() => panel?.remove(), 30000);
  }

  function heuristicAnswer(questionText, optTexts, type) {
    const t = questionText.toLowerCase();
    const opts = optTexts.map(o => o.toLowerCase());

    const find = (keywords) => {
      for (const kw of keywords) {
        const i = opts.findIndex(o => o.includes(kw));
        if (i !== -1) return [i];
      }
      return null;
    };

    if (t.includes('characterizes you') || t.includes('describes you') || t.includes('best describes')) {
      return find(['student at a technical school', 'technical school', 'student']);
    }
    if ((t.includes('satisfaction') || t.includes('satisfied')) && t.includes('instructor')) {
      return find(['very satisfied', 'satisfied']);
    }
    if (t.includes('confidence') || t.includes('confident') || t.includes('skills')) {
      return find(['very confident', 'very high', 'excellent']);
    }
    if (t.includes('extent') || (t.includes('help') && !t.includes('helpdesk'))) {
      return find(['quite a bit', 'very much', 'a lot']);
    }
    if (t.includes('overall') || t.includes('experience') || t.includes('satisfaction')) {
      return find(['very satisfied', 'satisfied', 'excellent']);
    }
    if (opts.some(o => o.includes('strongly agree'))) {
      return find(['strongly agree', 'agree']);
    }
    if (opts.some(o => o.trim() === 'yes')) {
      return find(['yes']);
    }
    
    // Positive fallbacks for common survey question texts
    if (t.includes('rate') || t.includes('how would you') || t.includes('opinion')) {
      const pos = ['strongly agree', 'agree', 'very satisfied', 'satisfied', 'very good', 'excellent'];
      const found = find(pos);
      if (found) return found;
    }

    // If it's a checkbox in a survey, select the first option
    if (type === 'checkbox') {
      const none = opts.findIndex(o => /^none/.test(o));
      if (none !== -1) return [none];
      return [0];
    }

    return null;
  }

  // ==================== VUBUDDY INTEGRATION ====================

  const disableEventListeners = () => {
    document.addEventListener('contextmenu', (e) => e.stopPropagation(), true);
    document.addEventListener('copy', (e) => e.stopPropagation(), true);
    document.addEventListener('paste', (e) => e.stopPropagation(), true);
    document.addEventListener('cut', (e) => e.stopPropagation(), true);
    document.addEventListener('keydown', (e) => {
      if (['F12', 'F1'].includes(e.key) || 
          (e.ctrlKey && e.shiftKey && ['I', 'J', 'C'].includes(e.key.toUpperCase())) ||
          (e.ctrlKey && ['u', 'U'].includes(e.key))) {
        e.stopPropagation();
      }
    }, true);
  };

  const enableCopyPaste = () => {
    if (document.body) {
      document.body.style.setProperty('user-select', 'auto', 'important');
      document.body.style.setProperty('-webkit-user-select', 'auto', 'important');
    }
    try {
      Object.defineProperties(document, {
        oncontextmenu:  { value: null, writable: true, configurable: true },
        onselectstart:  { value: null, writable: true, configurable: true },
        oncopy:         { value: null, writable: true, configurable: true },
        onpaste:        { value: null, writable: true, configurable: true },
        oncut:          { value: null, writable: true, configurable: true },
        onkeydown:      { value: null, writable: true, configurable: true }
      });
    } catch(e) {}
  };

  const markAllLecturesViewed = () => {
    sendStatus({ log: ['INFO', 'Marking all lectures on page as complete...'] });
    const completeButtons = document.querySelectorAll(
      '.lecture-complete-btn, [data-action="mark-complete"], .btn-complete, [class*="mark-viewed"]'
    );
    
    const allBtns = [...document.querySelectorAll('button, a')];
    const textContainsBtn = allBtns.find(el => {
      const t = (el.textContent || '').trim();
      return t.includes('Mark as Viewed');
    });
    
    const targets = [...completeButtons];
    if (textContainsBtn && !targets.includes(textContainsBtn)) {
      targets.push(textContainsBtn);
    }

    targets.forEach(btn => {
      setTimeout(() => {
        btn.click();
        
        const lectureId = btn.closest('[data-lecture-id]')?.dataset.lectureId ||
                          document.querySelector('[data-lecture-id]')?.dataset.lectureId;
        
        if (lectureId) {
          fetch('https://vulms.vu.edu.pk/api/update-progress', {
            method: 'POST',
            credentials: 'include',
            headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
            body: new URLSearchParams({
              lesson_id: lectureId,
              status: 'completed',
              watch_percentage: Math.floor(Math.random() * 15 + 85).toString(),
              timestamp: new Date().toISOString()
            })
          }).catch(() => {});
        }
      }, Math.random() * 2000 + 1000);
    });
  };

  const autoSkipLectures = async () => {
    sendStatus({ log: ['INFO', 'Initiating auto-skip loop for lectures playlist...'] });
    const MAX_LECTURES = 50;
    let skipped = 0;
    
    while (skipped < MAX_LECTURES) {
      markAllLecturesViewed();
      handleYouTubeLecture();
      
      await new Promise(resolve => setTimeout(resolve, 2500 + Math.random() * 3000));
      
      const nextBtn = document.querySelector(
        '.next-lecture-btn, [data-nav="next"], .btn-next'
      ) || [...document.querySelectorAll('a')].find(el => (el.textContent || '').trim().includes('Next'));
      
      if (!nextBtn) {
        sendStatus({ log: ['WARN', 'Playlist complete. No "Next" button found.'] });
        break;
      }
      
      nextBtn.click();
      skipped++;
      sendStatus({ log: ['INFO', `Lecture ${skipped} skipped. Waiting for page buffer...`] });
      
      await new Promise(resolve => setTimeout(resolve, 3000 + Math.random() * 2000));
    }
    
    sendStatus({ log: ['SUCCESS', `Completed skip action. skipped ${skipped} item(s).`] });
  };

  const handleYouTubeLecture = () => {
    const ytIframe = document.querySelector('iframe[src*="youtube"]');
    if (ytIframe) {
      try {
        ytIframe.contentWindow.postMessage(
          JSON.stringify({
            event: 'command',
            func: 'seekTo',
            args: [Number.MAX_SAFE_INTEGER, true]
          }),
          '*'
        );
        
        setTimeout(() => {
          ytIframe.contentWindow.postMessage(
            JSON.stringify({ event: 'command', func: 'stopVideo', args: [] }),
            '*'
          );
        }, 2000);
      } catch(e) {}
    }
  };

  const addAttendanceIndicators = () => {
    const items = document.querySelectorAll('.lesson-item, [class*="lecture-row"], tr.lecture');
    items.forEach(row => {
      if (row.querySelector('.vubuddy-indicator')) return;

      const statusEl = row.querySelector('.status, [class*="status"], .badge');
      const status = statusEl?.textContent?.trim().toLowerCase() || '';
      
      const indicator = document.createElement('span');
      indicator.className = 'vubuddy-indicator';
      indicator.style.cssText = 'margin-left: 8px; padding: 2px 8px; border-radius: 12px; font-size: 11px; font-weight: bold; display: inline-block;';
      
      if (status.includes('mandatory') || row.classList.contains('mandatory')) {
        indicator.textContent = '⚠️ Mandatory';
        indicator.style.background = '#ff4444';
        indicator.style.color = 'white';
      } else if (status.includes('completed') || status.includes('viewed')) {
        indicator.textContent = '✅ Completed';
        indicator.style.background = '#44bb44';
        indicator.style.color = 'white';
      } else {
        indicator.textContent = '⏳ Pending';
        indicator.style.background = '#ffaa00';
        indicator.style.color = 'white';
      }
      
      const target = row.querySelector('td:last-child') || row.querySelector('div:last-child') || row;
      target.appendChild(indicator);
    });
  };

  const setupAttendanceObserver = () => {
    if (window.location.href.includes('vu.edu.pk')) {
      addAttendanceIndicators();
      const observer = new MutationObserver(() => {
        addAttendanceIndicators();
      });
      observer.observe(document.body, { childList: true, subtree: true });
    }
  };

  const removeVULMSLoader = () => {
    const style = document.createElement('style');
    style.textContent = `
      .loading-overlay, .loader, #page-loader, [class*="spinner"],
      .preloader-wrapper, .vulms-loader, .load-container {
        display: none !important;
        opacity: 0 !important;
        visibility: hidden !important;
        pointer-events: none !important;
      }
    `;
    document.head.appendChild(style);
    
    const observer = new MutationObserver((mutations) => {
      mutations.forEach(mutation => {
        mutation.addedNodes.forEach(node => {
          if (node.nodeType === 1) {
            const loader = node.querySelector?.(
              '.loading-overlay, .loader, [class*="spinner"], .preloader'
            ) || (node.matches?.('.loading-overlay, .loader') ? node : null);
            
            if (loader) {
              loader.remove();
            }
          }
        });
      });
    });
    observer.observe(document.body, { childList: true, subtree: true });
  };

  const preventAccidentalClose = () => {
    const quizForm = document.querySelector('.quiz-form, #quiz-form, [class*="quiz"] form, .quiz-question, [class*="question"]');
    if (quizForm) {
      window.addEventListener('beforeunload', preventCloseHandler);
      
      const submitButtons = document.querySelectorAll('input[type="submit"], button[type="submit"]');
      submitButtons.forEach(btn => {
        btn.addEventListener('click', () => {
          window.removeEventListener('beforeunload', preventCloseHandler);
        });
      });
    }
  };

  const preventCloseHandler = (e) => {
    e.preventDefault();
    e.returnValue = 'You have a quiz in progress. Are you sure you want to leave?';
    return e.returnValue;
  };

  const injectQuizSolverUI = () => {
    if (document.getElementById('vubuddy-floating-btn')) return;
    
    const floatingBtn = document.createElement('div');
    floatingBtn.id = 'vubuddy-floating-btn';
    floatingBtn.innerHTML = '🔥';
    floatingBtn.style.cssText = `
      position: fixed; bottom: 20px; right: 20px; z-index: 999999;
      width: 50px; height: 50px; border-radius: 50%;
      background: linear-gradient(135deg, #667eea, #764ba2);
      color: white; display: flex; align-items: center; justify-content: center;
      cursor: pointer; font-size: 24px; box-shadow: 0 4px 15px rgba(0,0,0,0.3);
      transition: transform 0.3s ease;
    `;
    
    const panel = document.createElement('div');
    panel.id = 'vubuddy-panel';
    panel.style.cssText = `
      position: fixed; bottom: 80px; right: 20px; z-index: 999999;
      width: 350px; max-height: 480px; background: white;
      border-radius: 12px; box-shadow: 0 10px 40px rgba(0,0,0,0.2);
      display: none; overflow-y: auto; padding: 16px;
      font-family: 'Segoe UI', sans-serif; color: #333;
      border: 1px solid rgba(0,0,0,0.1);
    `;
    
    const panelTitle = document.createElement('div');
    panelTitle.style.cssText = 'font-weight: bold; margin-bottom: 10px; color: #333; font-size: 15px; display: flex; justify-content: space-between; align-items: center;';
    panelTitle.innerHTML = `
      <span>🔥 VUBuddy AI Quiz Solver</span>
      <span style="font-size: 11px; cursor: pointer; color: #667eea;" id="copyQuizTextBtn">📋 Copy</span>
    `;
    
    const panelContent = document.createElement('div');
    panelContent.id = 'vubuddy-panel-content';
    panelContent.style.cssText = 'font-size: 13px; color: #555;';
    panelContent.textContent = 'Click "Solve Quiz" or use extension popup to retrieve answers.';
    
    const actionBtn = document.createElement('button');
    actionBtn.style.cssText = 'margin-top: 12px; width: 100%; background: #667eea; color: white; border: none; padding: 8px; border-radius: 6px; cursor: pointer; font-weight: 600;';
    actionBtn.textContent = 'Solve Quiz';
    actionBtn.onclick = () => {
      panelContent.textContent = 'Extracting and solving...';
      extractQuizQuestions();
    };

    const pdfBtn = document.createElement('button');
    pdfBtn.style.cssText = 'margin-top: 6px; width: 100%; background: #2e7d32; color: white; border: none; padding: 6px; border-radius: 6px; cursor: pointer; font-weight: 600; font-size: 11px;';
    pdfBtn.textContent = '🖨️ Generate PDF Report';
    pdfBtn.onclick = () => {
      generateQuizPDF();
    };
    
    panel.appendChild(panelTitle);
    panel.appendChild(panelContent);
    panel.appendChild(actionBtn);
    panel.appendChild(pdfBtn);
    
    document.body.appendChild(floatingBtn);
    document.body.appendChild(panel);

    floatingBtn.addEventListener('click', () => {
      panel.style.display = panel.style.display === 'none' ? 'block' : 'none';
      if (panel.style.display === 'block') {
        panelContent.textContent = 'Extracting questions...';
        extractQuizQuestions();
      }
    });

    document.getElementById('copyQuizTextBtn').onclick = (e) => {
      e.stopPropagation();
      copyQuizToClipboard();
    };
  };

  const extractQuizQuestions = () => {
    const questions = document.querySelectorAll(
      '.quiz-question, [class*="question"], .qtext, .formulation, .que'
    );
    
    let quizData = [];
    questions.forEach((q, idx) => {
      const questionText = q.querySelector('.qtext, .question-text, p')?.textContent?.trim() || q.textContent?.trim();
      const options = q.querySelectorAll(
        '.answer input[type="radio"] + label, ' +
        '.answer input[type="checkbox"] + label, ' +
        '.option, [class*="option"]'
      );
      
      let optionList = [];
      options.forEach(opt => optionList.push(opt.textContent.trim()));
      
      quizData.push({
        index: idx + 1,
        question: questionText,
        options: optionList
      });
    });

    if (quizData.length === 0) {
      findAllQuestions().then(fallbackQuestions => {
        if (fallbackQuestions && fallbackQuestions.length > 0) {
          quizData = fallbackQuestions.map((q, idx) => ({
            index: idx + 1,
            question: q.questionText,
            options: q.optionTexts
          }));
        }
        sendQuizData(quizData);
      });
    } else {
      sendQuizData(quizData);
    }
  };

  const sendQuizData = async (quizData) => {
    const panelContent = document.getElementById('vubuddy-panel-content');
    if (quizData.length === 0) {
      if (panelContent) panelContent.textContent = 'No questions detected on this page.';
      return;
    }
    
    const keyStore = await chrome.storage.local.get(['openaiApiKey', 'xaiApiKey']);
    const hasKey = keyStore.openaiApiKey || keyStore.xaiApiKey;

    if (!hasKey) {
      if (panelContent) panelContent.textContent = 'No API key configured. Formatting quiz and launching ChatGPT...';
      const text = quizData.map(q =>
        `Question ${q.index}: ${q.question}\n${q.options.map((o, i) => `  ${String.fromCharCode(65 + i)}) ${o}`).join('\n')}`
      ).join('\n\n') + '\n\nProvide the correct answer letter(s) with explanations.';
      
      navigator.clipboard.writeText(text).then(() => {
        sendStatus({ log: ['INFO', 'Quiz copied to clipboard. Redirecting to ChatGPT...'] });
        window.open('https://chat.openai.com/', '_blank');
      }).catch(() => {
        if (panelContent) panelContent.textContent = 'Clipboard access denied. Please copy quiz manually.';
      });
      return;
    }

    if (panelContent) panelContent.textContent = 'Sending questions to AI solver...';
    chrome.runtime.sendMessage({
      type: 'SOLVE_QUIZ',
      data: quizData
    });
  };

  const displayAnswersInPanel = (answers) => {
    const panelContent = document.getElementById('vubuddy-panel-content');
    if (!panelContent) return;
    
    panelContent.innerHTML = `
      <div style="font-size: 13px; line-height: 1.5; color: #2e7d32; font-weight: 600; margin-bottom: 8px;">✔️ AI Recommended Answers:</div>
      <div style="white-space: pre-wrap; font-family: monospace; background: #f1f8e9; padding: 10px; border-radius: 6px; border: 1px solid #dcedc8; max-height: 220px; overflow-y: auto; color: #222;">${answers}</div>
    `;

    const lowerAnswers = answers.toLowerCase();
    const options = document.querySelectorAll(
      '.answer input[type="radio"] + label, ' +
      '.answer input[type="checkbox"] + label, ' +
      '.option, [class*="option"]'
    );

    options.forEach(opt => {
      const text = opt.textContent.trim().toLowerCase();
      if (text && lowerAnswers.includes(text)) {
        opt.style.setProperty('background-color', 'rgba(76, 175, 80, 0.2)', 'important');
        opt.style.setProperty('border', '1px solid #4caf50', 'important');
        opt.style.setProperty('border-radius', '4px', 'important');
        opt.style.setProperty('padding', '2px', 'important');
      }
    });
  };

  const generateQuizPDF = () => {
    const questions = document.querySelectorAll(
      '.quiz-question, [class*="question"], .qtext, .formulation, .que'
    );
    
    let quizData = [];
    questions.forEach((q, idx) => {
      const questionText = q.querySelector('.qtext, .question-text, p')?.textContent?.trim() || q.textContent?.trim();
      const options = q.querySelectorAll(
        '.answer input[type="radio"] + label, ' +
        '.answer input[type="checkbox"] + label, ' +
        '.option, [class*="option"]'
      );
      
      let optionList = [];
      options.forEach(opt => optionList.push(opt.textContent.trim()));
      
      const selectedInput = q.querySelector('input:checked');
      let selectedText = 'Not answered';
      if (selectedInput) {
        selectedText = getOptionText(selectedInput, q.ownerDocument);
      }
      
      quizData.push({
        index: idx + 1,
        question: questionText,
        options: optionList,
        selected: selectedText
      });
    });

    if (quizData.length === 0) {
      sendStatus({ log: ['WARN', 'No quiz questions found on this page to print.'] });
      return;
    }

    let html = `<html><head><title>Quiz Report - VUBuddy</title><style>
      body { font-family: 'Segoe UI', Arial, sans-serif; padding: 30px; background: #fff; color: #333; max-width: 800px; margin: auto; }
      h1 { color: #1a3a5c; border-bottom: 2px solid #1a3a5c; padding-bottom: 10px; font-size: 24px; }
      .meta { color: #666; font-size: 13px; margin-bottom: 25px; }
      .question-card { margin-bottom: 25px; background: #f9f9f9; padding: 15px; border-radius: 8px; border: 1px solid #eee; }
      h3 { margin-top: 0; font-size: 15px; color: #111; }
      ul { list-style-type: none; padding-left: 0; }
      li { padding: 4px 8px; margin: 3px 0; border-radius: 4px; font-size: 13px; }
      .selected { font-weight: bold; background: #e0f2f1; border-left: 4px solid #009688; }
      .footer { margin-top: 50px; font-size: 11px; color: #999; text-align: center; border-top: 1px solid #eee; padding-top: 10px; }
    </style></head><body>
      <h1>Quiz Report & Study Reference</h1>
      <div class="meta">Generated by VUBuddy Study Assistant on ${new Date().toLocaleDateString()} ${new Date().toLocaleTimeString()}</div>
    `;

    quizData.forEach(q => {
      html += `<div class="question-card">
        <h3>Q${q.index}: ${q.question}</h3>
        <ul>`;
      q.options.forEach(opt => {
        const isSelected = opt.toLowerCase() === q.selected.toLowerCase();
        html += `<li class="${isSelected ? 'selected' : ''}">${opt}</li>`;
      });
      html += `</ul>
      </div>`;
    });

    html += `<div class="footer">For personal academic study reference only. Powered by VUBuddy.</div></body></html>`;

    const printWindow = window.open('', '_blank');
    if (printWindow) {
      printWindow.document.write(html);
      printWindow.document.close();
      printWindow.focus();
      setTimeout(() => {
        printWindow.print();
      }, 1000);
    }
  };

  const copyQuizToClipboard = () => {
    const questions = document.querySelectorAll(
      '.quiz-question, [class*="question"], .qtext, .formulation, .que'
    );
    
    let quizData = [];
    questions.forEach((q, idx) => {
      const questionText = q.querySelector('.qtext, .question-text, p')?.textContent?.trim() || q.textContent?.trim();
      const options = q.querySelectorAll(
        '.answer input[type="radio"] + label, ' +
        '.answer input[type="checkbox"] + label, ' +
        '.option, [class*="option"]'
      );
      
      let optionList = [];
      options.forEach(opt => optionList.push(opt.textContent.trim()));
      
      quizData.push({
        index: idx + 1,
        question: questionText,
        options: optionList
      });
    });

    if (quizData.length === 0) {
      sendStatus({ log: ['WARN', 'No quiz questions detected to copy.'] });
      return;
    }

    const text = quizData.map(q =>
      `Question ${q.index}: ${q.question}\n${q.options.map((o, i) => `  ${String.fromCharCode(65 + i)}) ${o}`).join('\n')}`
    ).join('\n\n');

    navigator.clipboard.writeText(text).then(() => {
      sendStatus({ log: ['SUCCESS', 'Quiz questions copied to clipboard!'] });
    }).catch(() => {
      sendStatus({ log: ['ERROR', 'Failed to copy quiz. Permission denied.'] });
    });
  };

  const copyNetacadQuiz = () => {
    const questions = document.querySelectorAll('.quiz-question, .question-panel, [class*="question-card"]');
    if (questions.length === 0) {
      sendStatus({ log: ['WARN', 'No NetAcad questions detected on this view.'] });
      return;
    }
    
    let output = '';
    questions.forEach((q, i) => {
      const text = q.querySelector('.question-text, .title, .prompt')?.textContent?.trim() || q.textContent?.trim();
      const options = q.querySelectorAll('.option, .choice, [class*="choice"], label');
      
      output += `Q${i + 1}: ${text}\n`;
      options.forEach((opt, j) => {
        const isCorrect = opt.classList.contains('correct') ||
                          opt.querySelector('.correct') !== null ||
                          opt.getAttribute('data-correct') === 'true';
        output += `  ${String.fromCharCode(65 + j)}) ${opt.textContent.trim()}${isCorrect ? ' ✓' : ''}\n`;
      });
      output += '\n';
    });
    
    navigator.clipboard.writeText(output).then(() => {
      sendStatus({ log: ['SUCCESS', 'NetAcad Quiz copied with correct answer marks!'] });
    }).catch(() => {
      sendStatus({ log: ['ERROR', 'Clipboard permission error'] });
    });
  };

  const applyDarkMode = () => {
    document.body.classList.add('vubuddy-dark-mode');
  };

  const applyBudifyTheme = () => {
    document.body.classList.add('vubuddy-budify-theme');
  };

  const handleSettingUpdate = (setting, value) => {
    if (setting === 'darkMode') {
      if (value) applyDarkMode();
      else document.body.classList.remove('vubuddy-dark-mode');
    }
    if (setting === 'budifyTheme') {
      if (value) applyBudifyTheme();
      else document.body.classList.remove('vubuddy-budify-theme');
    }
    if (setting === 'firewallBypass') {
      if (value) {
        disableEventListeners();
        enableCopyPaste();
      }
    }
  };

  // Initialize VUBuddy settings and triggers
  chrome.storage.local.get(['darkMode', 'budifyTheme', 'firewallBypass', 'autoSkip', 'quizSolver'], (resLocal) => {
    chrome.storage.sync.get(['darkMode', 'budifyTheme', 'firewallBypass', 'autoSkip', 'quizSolver'], (resSync) => {
      const getVal = (key, defaultVal) => {
        if (resLocal[key] !== undefined) return resLocal[key];
        if (resSync[key] !== undefined) return resSync[key];
        return defaultVal;
      };

      const bypass = getVal('firewallBypass', true);
      const dark = getVal('darkMode', false);
      const budify = getVal('budifyTheme', false);
      const skip = getVal('autoSkip', true);
      const solver = getVal('quizSolver', true);

      if (window.location.href.includes('vu.edu.pk')) {
        removeVULMSLoader();
      }

      if (bypass) {
        disableEventListeners();
      }

      const runOnLoad = () => {
        if (bypass) enableCopyPaste();
        if (dark) applyDarkMode();
        if (budify) applyBudifyTheme();
        if (solver) injectQuizSolverUI();
        preventAccidentalClose();
        setupAttendanceObserver();
        
        if (skip) {
          if (window.location.href.includes('vu.edu.pk')) {
            setTimeout(autoSkipLectures, 3000);
          }
        }

        // Auto-resume course completion loop if active (main frame only)
        if (isMainFrame) {
          chrome.storage.local.get(['autoCompleteActive']).then(res => {
            if (res.autoCompleteActive) {
              console.log('[Engine] Auto-resuming course completion loop...');
              startEngine();
            }
          });
        }
      };

      if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', runOnLoad);
      } else {
        runOnLoad();
      }
    });
  });
})();
