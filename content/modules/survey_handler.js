/**
 * survey_handler.js — v5: Iframe-aware + proper cookie exclusion
 *
 * NetAcad loads survey content inside a same-origin iframe:
 *   https://www.netacad.com/adl/content/launch/<id>/...
 * 
 * OneTrust cookie banner lives in the main page with checkboxes named C0001-C0004
 * We must target the iframe document, not the main page document.
 */
window.SurveyHandler = {

  async complete(apiKey) {
    const L = NetAcadLogger;
    L.survey('Starting End of Course Survey completion...');

    // Find the survey iframe (same-origin so we can access its DOM)
    const surveyDoc = this._getSurveyDoc();

    if (!surveyDoc) {
      L.warning('Survey iframe not found — trying main document...');
    } else {
      L.survey(`Found survey document: ${surveyDoc === document ? 'main page' : 'iframe'}`);
    }

    const doc = surveyDoc || document;

    let pageNum = 0;
    const MAX_PAGES = 15;

    while (pageNum < MAX_PAGES) {
      await NetAcadDelay.fixed(1500);

      if (this._isDone(doc)) {
        L.success('Survey submitted/complete!');
        return true;
      }

      const questions = this._extractQuestions(doc);
      L.survey(`Found ${questions.length} question(s) on page ${pageNum + 1}`);

      if (questions.length === 0 && pageNum === 0) {
        L.error('No survey questions found. Dumping iframes:');
        [...document.querySelectorAll('iframe')].forEach(f => {
          L.info(`  iframe src: ${f.src?.slice(0, 80)} id: ${f.id} class: ${f.className}`);
        });
        L.info(`Main doc inputs: ${document.querySelectorAll('input').length}`);
        return false;
      }

      for (const q of questions) {
        L.survey(`Q: "${q.text.slice(0, 60)}"`);
        await this._answerQuestion(q, apiKey);
        await NetAcadDelay.fixed(500);
      }

      await NetAcadDelay.fixed(800);

      if (await this._trySubmit(doc)) {
        L.success('Survey submitted!');
        return true;
      }

      if (!await this._tryNext(doc)) {
        L.warning('No Next/Submit button found — survey may be done');
        break;
      }

      pageNum++;
      await NetAcadDelay.fixed(2500);
    }

    return true;
  },

  // ── Find the survey iframe document ──────────────────────────────────────

  _getSurveyDoc() {
    const iframes = [...document.querySelectorAll('iframe')];

    for (const iframe of iframes) {
      try {
        const src = iframe.src || '';
        const iDoc = iframe.contentDocument || iframe.contentWindow?.document;
        if (!iDoc) continue;

        // Skip OneTrust, analytics, ad iframes
        if (/onetrust|cookielaw|doubleclick|google|facebook|marketo|analytics/i.test(src)) continue;

        // Prefer survey/adl iframes
        const isSurveyFrame = src.includes('/adl/') || src.includes('survey') ||
          src.includes('launch') || src.includes('netacad.com');

        if (!isSurveyFrame) continue;

        // Check if it has actual form inputs (not just cookie checkboxes)
        const inputs = iDoc.querySelectorAll('input[type="radio"], input[type="checkbox"]');
        const validInputs = [...inputs].filter(inp => {
          const name = (inp.name || '').toUpperCase();
          // OneTrust inputs are named C0001, C0002, C0003, C0004
          if (/^C00\d+$/.test(name)) return false;
          return true;
        });

        if (validInputs.length > 0) {
          return iDoc;
        }
      } catch (e) {
        // Cross-origin iframe — skip
      }
    }

    // No iframe found — try main document but skip OneTrust inputs
    return document;
  },

  _extractQuestions(doc) {
    const questions = [];

    // Get ALL radio inputs, excluding OneTrust (C0001-C0004) and hidden inputs
    const allRadios = [...doc.querySelectorAll('input[type="radio"]')]
      .filter(r => this._isValidInput(r));

    // Group by name
    const groups = {};
    for (const r of allRadios) {
      const key = r.name || r.getAttribute('name') || '_' + Math.random();
      if (!groups[key]) groups[key] = [];
      groups[key].push(r);
    }

    for (const [, inputs] of Object.entries(groups)) {
      const q = this._buildQuestion(inputs, 'radio', doc);
      if (q) questions.push(q);
    }

    // Get checkboxes, excluding OneTrust
    const allCBs = [...doc.querySelectorAll('input[type="checkbox"]')]
      .filter(r => this._isValidInput(r));

    const cbGroups = {};
    for (const cb of allCBs) {
      const key = cb.name || '_cb_' + Math.random();
      if (!cbGroups[key]) cbGroups[key] = [];
      cbGroups[key].push(cb);
    }
    for (const [, inputs] of Object.entries(cbGroups)) {
      const q = this._buildQuestion(inputs, 'checkbox', doc);
      if (q) questions.push(q);
    }

    const COOKIE_WORDS = /\b(cookie|privacy|gdpr|consent|tracking|analytical|functional|performance|targeting|necessary|marketing|leg\.interest|legitimate|opt-out|opt_out|onetrust)\b/i;
    return questions.filter(q => {
      const text = q.text.toLowerCase();
      if (COOKIE_WORDS.test(text)) {
        NetAcadLogger.info(`Skipping cookie/consent element: "${q.text.slice(0, 50)}"`);
        return false;
      }
      return true;
    });
  },

  _isValidInput(input) {
    const name = (input.name || input.id || '').toUpperCase();

    // OneTrust consent checkboxes (C0001, C0002, C0003, C0004, etc.)
    if (/^C00\d+$/.test(name)) return false;

    // Check label text for cookie-related words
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

    // Check if inside known cookie banner containers
    const cookieContainer = input.closest(
      '#onetrust-consent-sdk, #onetrust-banner-sdk, #onetrust-pc-sdk, ' +
      '[class*="onetrust"], [class*="cookie-banner"], [class*="cookiebanner"], ' +
      '[id*="cookie"], [class*="consent"], [class*="gdpr"]'
    );
    if (cookieContainer) return false;

    return true;
  },

  _buildQuestion(inputs, type, doc) {
    if (!inputs.length) return null;

    const options = inputs.map(inp => ({
      input: inp,
      text: this._getOptionText(inp, doc),
      clickTarget: this._getClickTarget(inp)
    }));

    const questionText = this._getQuestionText(inputs[0], doc);

    return { text: questionText, type, options };
  },

  _getOptionText(input, doc) {
    const d = doc || document;
    if (input.id) {
      const lbl = d.querySelector(`label[for="${input.id}"]`);
      if (lbl) return lbl.textContent?.trim() || '';
    }
    const wrap = input.closest('label');
    if (wrap) return wrap.textContent?.replace(/\s+/g, ' ').trim() || '';
    const parent = input.parentElement;
    return parent?.textContent?.trim() || input.value || '';
  },

  _getClickTarget(input) {
    if (input.id) {
      const lbl = input.ownerDocument?.querySelector(`label[for="${input.id}"]`);
      if (lbl) return lbl;
    }
    const wrap = input.closest('label');
    if (wrap) return wrap;
    const card = input.closest('[role="radio"], [role="option"], [class*="option"], [class*="choice"], [class*="answer"], [class*="radio-item"]');
    if (card) return card;
    return input.parentElement || input;
  },

  _getQuestionText(firstInput, doc) {
    const d = doc || document;

    // Walk up from input to find question text
    let el = firstInput.parentElement;
    for (let i = 0; i < 8; i++) {
      if (!el) break;

      // Check previous siblings for question text
      let prev = el.previousElementSibling;
      for (let j = 0; j < 4 && prev; j++) {
        const t = prev.textContent?.trim();
        if (t && t.length > 10 && !/^question\s*\d+$/i.test(t)) {
          return t.slice(0, 200);
        }
        prev = prev.previousElementSibling;
      }
      el = el.parentElement;
    }

    // Try any visible question-like paragraph in the doc
    const candidates = [...d.querySelectorAll('p, .question-text, [class*="question"], legend, h2, h3, h4')];
    for (const el of candidates) {
      const t = el.textContent?.trim();
      if (t && t.length > 15 && (t.includes('?') || /which|rate|please|how|describe/i.test(t))) {
        return t.slice(0, 200);
      }
    }

    return 'Survey question';
  },

  // ── Answer a question ─────────────────────────────────────────────────────

  async _answerQuestion(q, apiKey) {
    const optTexts = q.options.map(o => o.text.toLowerCase());

    let targetIndices = this._heuristicAnswer(q.text, optTexts, q.type);

    if (targetIndices === null && apiKey && q.text !== 'Survey question') {
      NetAcadLogger.ai(`Asking Grok: "${q.text.slice(0, 50)}"`);
      const result = await GrokClient.askSingle(q.text, q.options.map(o => o.text), apiKey);
      if (result.answer) targetIndices = [result.answer.index];
    }

    if (targetIndices === null) {
      targetIndices = [this._positiveFallbackIdx(optTexts)];
    }

    for (const idx of targetIndices) {
      if (idx >= q.options.length) continue;
      const opt = q.options[idx];

      opt.input.scrollIntoView({ behavior: 'smooth', block: 'center' });
      await NetAcadDelay.fixed(400);

      // Click the whole card
      NetAcadDOM.simulateClick(opt.clickTarget);
      await NetAcadDelay.fixed(200);

      // Force checked + fire events
      opt.input.checked = true;
      ['change', 'input', 'click'].forEach(evt =>
        opt.input.dispatchEvent(new Event(evt, { bubbles: true }))
      );

      NetAcadLogger.survey(`→ Selected: "${opt.text.slice(0, 40)}"`);
      await NetAcadDelay.fixed(300);
    }
  },

  _heuristicAnswer(questionText, optTexts, type) {
    const t = questionText.toLowerCase();

    const find = (keywords) => {
      for (const kw of keywords) {
        const i = optTexts.findIndex(o => o.includes(kw));
        if (i !== -1) return [i];
      }
      return null;
    };

    if (t.includes('characterizes you') || t.includes('describes you') || t.includes('best describes')) {
      return find(['student at a technical school', 'technical school']);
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
    if (optTexts.some(o => o.includes('strongly agree'))) {
      return find(['strongly agree', 'agree']);
    }
    if (optTexts.some(o => o.trim() === 'yes')) {
      return find(['yes']);
    }
    if (type === 'checkbox') {
      const none = optTexts.findIndex(o => /^none/.test(o));
      if (none !== -1) return [none];
      return [0];
    }

    return null;
  },

  _positiveFallbackIdx(optTexts) {
    const pos = ['very satisfied', 'satisfied', 'very much', 'quite a bit', 'yes',
      'strongly agree', 'agree', 'excellent', 'very confident'];
    for (const p of pos) {
      const i = optTexts.findIndex(o => o.includes(p));
      if (i !== -1) return i;
    }
    return 0;
  },

  // ── Navigation ────────────────────────────────────────────────────────────

  _isDone(doc) {
    const t = (doc.body?.innerText || '').toLowerCase();
    return t.includes('thank you') || t.includes('survey complete') ||
      t.includes('your response') || t.includes('submitted');
  },

  async _trySubmit(doc) {
    const d = doc || document;
    const btns = [...d.querySelectorAll('button, input[type="submit"]')];
    const btn = btns.find(b => {
      const t = (b.textContent || b.value || '').toLowerCase().trim();
      return (t === 'submit' || t.includes('submit survey') || t === 'finish') &&
        !b.disabled;
    });
    if (btn) {
      await NetAcadDelay.fixed(500);
      NetAcadDOM.simulateClick(btn);
      await NetAcadDelay.fixed(3000);
      return true;
    }
    return false;
  },

  async _tryNext(doc) {
    const d = doc || document;
    const btns = [...d.querySelectorAll('button, input[type="button"], a')];
    const btn = btns.find(b => {
      const t = (b.textContent || b.value || b.getAttribute?.('aria-label') || '').toLowerCase().trim();
      return (t === 'next' || t === '>' || t === 'next page' || t === 'next >') && !b.disabled;
    });
    if (btn) {
      await NetAcadDelay.fixed(500);
      NetAcadDOM.simulateClick(btn);
      await NetAcadDelay.fixed(2500);
      return true;
    }
    return false;
  }
};
