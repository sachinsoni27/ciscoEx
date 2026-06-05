/**
 * exam_handler.js — Iframe-aware quiz & final exam auto-answer
 * Handles both shadow DOM and regular DOM question formats
 */
window.ExamHandler = {

  /**
   * Complete the final exam
   */
  async complete(apiKey, doc = document) {
    const L = NetAcadLogger;
    L.exam('Starting Course Final Exam auto-answer...');

    if (!apiKey) {
      L.error('No API key — cannot answer exam questions with AI');
      return false;
    }

    let questionNum = 0;
    let maxQuestions = 60; // Safety limit
    let consecutiveNoQuestion = 0;

    while (questionNum < maxQuestions) {
      await NetAcadDelay.fixed(1500);

      // Extract current question
      const question = this._extractCurrentQuestion(doc);

      if (!question) {
        consecutiveNoQuestion++;
        if (consecutiveNoQuestion >= 3) {
          L.exam('No more questions found — exam may be complete');
          break;
        }
        // Try to advance
        const advanced = await this._clickNext(doc);
        if (!advanced) break;
        continue;
      }

      consecutiveNoQuestion = 0;
      questionNum++;
      L.ai(`Grok answering Q${questionNum}: "${question.text.slice(0, 60)}..."`);

      // Ask Grok
      const result = await GrokClient.askSingle(question.text, question.options, apiKey);

      if (result.error) {
        L.warning(`Grok error on Q${questionNum}: ${result.error} — picking best guess`);
        // Guess: pick first option
        await this._selectAnswer(question, 0, doc);
      } else {
        L.ai(`Grok answer for Q${questionNum}: "${result.answer?.text?.slice(0, 50)}"`);
        await this._selectAnswer(question, result.answer?.index ?? 0, doc);
      }

      await NetAcadDelay.human();

      // Try to submit/next
      const advanced = await this._clickNext(doc);
      if (!advanced) {
        // Try submit
        const submitted = await this._trySubmit(doc);
        if (submitted) {
          L.success(`Exam submitted after ${questionNum} questions!`);
          return true;
        }
        break;
      }
    }

    // Final submit attempt
    const submitted = await this._trySubmit(doc);
    if (submitted) {
      L.success('Exam submitted successfully!');
    } else {
      L.warning('Could not find submit button — exam may need manual submission');
    }

    return true;
  },

  /**
   * Extract current question from page (handles shadow DOM)
   */
  _extractCurrentQuestion(doc = document) {
    // Strategy 1: NetAcad MCQ shadow DOM structure
    const question = this._extractFromShadowDOM(doc);
    if (question) return question;

    // Strategy 2: Regular DOM
    return this._extractFromRegularDOM(doc);
  },

  _extractFromShadowDOM(doc = document) {
    const appRoot = doc.querySelector('app-root');
    if (!appRoot?.shadowRoot) return null;

    const pageView = appRoot.shadowRoot.querySelector('page-view');
    if (!pageView?.shadowRoot) return null;

    const articleViews = pageView.shadowRoot.querySelectorAll('article-view');
    for (const articleView of articleViews) {
      if (!articleView.shadowRoot) continue;
      const blockViews = articleView.shadowRoot.querySelectorAll('block-view');
      for (const blockView of blockViews) {
        if (!blockView.shadowRoot) continue;
        const mcq = blockView.shadowRoot.querySelector('mcq-view');
        if (mcq?.shadowRoot) {
          const q = this._parseMCQView(mcq, doc);
          if (q) return q;
        }
      }
    }
    return null;
  },

  _parseMCQView(mcqView, doc = document) {
    const shadow = mcqView.shadowRoot;
    if (!shadow) return null;

    // Question text
    const questionEl = shadow.querySelector(
      '.question-text, .prompt-text, [data-testid="question-text"], .ue-question-text, h2, h3, p.question'
    );
    const questionText = questionEl?.textContent?.trim() || '';
    if (!questionText) return null;

    // Answer options
    const inputs = Array.from(shadow.querySelectorAll('input[type="radio"], input[type="checkbox"]'));
    if (inputs.length === 0) return null;

    const options = inputs.map(input => {
      const label = shadow.querySelector(`label[for="${input.id}"]`) ||
        input.closest('label') || input.parentElement;
      return label?.textContent?.trim()?.replace(/^\s*[A-D]\.\s*/, '') || input.value || '';
    }).filter(Boolean);

    return {
      text: questionText,
      options,
      inputs,
      type: inputs[0]?.type || 'radio',
      source: 'shadow'
    };
  },

  _extractFromRegularDOM(doc = document) {
    // Look for question text
    const questionSelectors = [
      '.question-stem', '.question-text', '.question-prompt',
      '[data-testid="question"]', 'fieldset legend', '.exam-question',
      'h2.question', '.item-body', '.question-body'
    ];

    let questionText = '';
    for (const sel of questionSelectors) {
      const el = NetAcadDOM.deepQuery(doc, sel);
      if (el) { questionText = el.textContent?.trim() || ''; break; }
    }

    if (!questionText) {
      // Try heading + "Question N" pattern
      const headings = NetAcadDOM.deepQueryAll(doc, 'h1,h2,h3,h4');
      const questionHeading = headings.find(h => /question\s*\d+/i.test(h.textContent || ''));
      if (questionHeading) {
        questionText = questionHeading.nextElementSibling?.textContent?.trim() || questionHeading.textContent?.trim() || '';
      }
    }

    if (!questionText) return null;

    // Find answer inputs
    const inputs = Array.from(NetAcadDOM.deepQueryAll(doc, 'input[type="radio"], input[type="checkbox"]'));
    if (inputs.length === 0) return null;

    const options = inputs.map(input => {
      const label = doc.querySelector(`label[for="${input.id}"]`) ||
        input.closest('label') || input.parentElement;
      return label?.textContent?.trim()?.replace(/^\s*[A-D]\.\s*/, '') || input.value || '';
    }).filter(Boolean);

    return {
      text: questionText,
      options,
      inputs,
      type: inputs[0]?.type || 'radio',
      source: 'dom'
    };
  },

  async _selectAnswer(question, index, doc = document) {
    if (index === undefined || index === null) index = 0;
    if (index >= question.inputs.length) index = 0;

    const input = question.inputs[index];
    if (!input) return;

    input.scrollIntoView({ behavior: 'smooth', block: 'center' });
    await NetAcadDelay.fixed(400);

    const label = doc.querySelector(`label[for="${input.id}"]`) || input.closest('label');
    if (label) {
      NetAcadDOM.simulateClick(label);
    } else {
      input.checked = true;
      input.dispatchEvent(new Event('change', { bubbles: true }));
      NetAcadDOM.simulateClick(input);
    }

    await NetAcadDelay.short(500);
  },

  async _clickNext(doc = document) {
    const selectors = [
      '[aria-label="Next"]', '[aria-label="next"]',
      'button[class*="next"]:not([disabled])',
      '.next-button:not([disabled])',
      '[data-testid="next-button"]',
      'button.btn-next', '.navigation-next'
    ];

    // Try both frame document and outer document
    for (const d of [doc, document]) {
      for (const sel of selectors) {
        const btn = NetAcadDOM.deepQuery(d, sel);
        if (btn && NetAcadDOM.isVisible(btn) && !btn.disabled) {
          NetAcadDOM.simulateClick(btn);
          await NetAcadDelay.fixed(2000);
          return true;
        }
      }
    }

    // Text-based search in both
    for (const d of [doc, document]) {
      const allBtns = NetAcadDOM.deepQueryAll(d, 'button');
      const next = allBtns.find(b => {
        const t = b.textContent?.trim().toLowerCase();
        return (t === 'next' || t === 'next →' || t === 'continue') &&
          NetAcadDOM.isVisible(b) && !b.disabled;
      });
      if (next) {
        NetAcadDOM.simulateClick(next);
        await NetAcadDelay.fixed(2000);
        return true;
      }
    }

    return false;
  },

  async _trySubmit(doc = document) {
    const submitSelectors = [
      'button[type="submit"]', 'input[type="submit"]',
      'button[class*="submit"]', '[data-testid="submit-button"]',
      '.submit-btn', '.btn-submit', '.finish-btn',
      'button.btn-success', 'button.btn-primary'
    ];

    for (const d of [doc, document]) {
      for (const sel of submitSelectors) {
        const btns = NetAcadDOM.deepQueryAll(d, sel);
        for (const btn of btns) {
          if (NetAcadDOM.isVisible(btn)) {
            const text = (btn.textContent || btn.value || '').toLowerCase();
            if (text.includes('submit') || text.includes('finish') || text.includes('done') || btn.type === 'submit') {
              NetAcadDOM.simulateClick(btn);
              await NetAcadDelay.fixed(4000);
              return true;
            }
          }
        }
      }
    }
    return false;
  },

  /**
   * Wait for exam to unlock (polls after survey completion)
   */
  async waitForUnlock(maxWaitMs = 30000, doc = document) {
    const L = NetAcadLogger;
    L.lock('Waiting for exam to unlock...');

    const start = Date.now();
    while (Date.now() - start < maxWaitMs) {
      const lockIcon = NetAcadDOM.deepQuery(doc, '[class*="lock"], .locked-content, [aria-label*="locked"]') ||
                       NetAcadDOM.deepQuery(document, '[class*="lock"], .locked-content, [aria-label*="locked"]');
      const lockedText = (doc.body?.textContent || '').toLowerCase().includes('locked content') ||
                         (document.body?.textContent || '').toLowerCase().includes('locked content');

      if (!lockIcon && !lockedText) {
        L.lock('Final Exam is now unlocked!');
        return true;
      }

      // Also check if the exam link is now clickable
      const examLinks = [...NetAcadDOM.deepQueryAll(doc, 'a, button'), ...NetAcadDOM.deepQueryAll(document, 'a, button')];
      const examLink = examLinks.find(el => {
        const text = el.textContent?.toLowerCase() || '';
        return (text.includes('final exam') || text.includes('course exam')) &&
          !el.hasAttribute('disabled') && !el.classList.contains('locked');
      });
      if (examLink) {
        L.lock('Final Exam link detected and unlocked!');
        return true;
      }

      await NetAcadDelay.fixed(2000);
    }

    L.warning('Exam still locked after waiting — proceeding anyway');
    return false;
  }
};
