/**
 * Auto-Filler — Handles clicking answers, submitting forms, and page navigation
 * Detects question types and interacts with Shadow DOM elements
 */

class AutoFiller {
  constructor() {
    this.submittedQuestions = new Set();
  }

  /**
   * Fill a single question's answer
   */
  async fillQuestion(question, selectedIndices, showExplanation = true, explanation = '') {
    const shadow = question.questionElement.shadowRoot;
    if (!shadow) {
      return { success: false, reason: 'Shadow root not accessible' };
    }

    try {
      // Deselect all first (for radio buttons)
      const radios = shadow.querySelectorAll('input[type="radio"]');
      radios.forEach(r => { r.checked = false; });

      // Select the chosen options
      for (const idx of selectedIndices) {
        const option = question.options[idx];
        if (!option) continue;

        const el = option.element;
        
        if (el.tagName === 'INPUT') {
          el.checked = true;
          // Trigger Angular change detection
          el.dispatchEvent(new Event('change', { bubbles: true, composed: true }));
          el.dispatchEvent(new Event('input', { bubbles: true, composed: true }));
          el.dispatchEvent(new Event('click', { bubbles: true, composed: true }));
        } else {
          el.click();
          // Also find and check any associated input
          const associatedInput = el.querySelector('input') || el.closest('label')?.querySelector('input');
          if (associatedInput) {
            associatedInput.checked = true;
            associatedInput.dispatchEvent(new Event('change', { bubbles: true, composed: true }));
          }
        }
      }

      // Show explanation
      if (showExplanation && explanation) {
        this.showExplanation(question.questionElement, explanation);
      }

      return { success: true };
    } catch (e) {
      return { success: false, reason: e.message };
    }
  }

  /**
   * Display AI explanation near the question
   */
  showExplanation(questionElement, explanation) {
    const existing = questionElement.querySelector('.ai-explanation');
    if (existing) existing.remove();

    const div = document.createElement('div');
    div.className = 'ai-explanation';
    div.style.cssText = 
      'background:linear-gradient(135deg,#0d2137,#1a3a5c);' +
      'color:#87ceeb;padding:10px 14px;margin:10px 0;' +
      'border-radius:6px;font-size:13px;line-height:1.5;' +
      'border-left:3px solid #00bfff;font-family:Arial,sans-serif;' +
      'box-shadow:0 2px 8px rgba(0,0,0,0.3);';
    div.innerHTML = `<strong>🤖 AI Explanation:</strong> ${explanation}`;

    // Insert after the question element
    const parent = questionElement.parentElement || document.body;
    parent.appendChild(div);
  }

  /**
   * Find and click the submit/next button
   */
  async findAndClickSubmit() {
    // Try multiple levels of DOM
    const roots = [document, document.querySelector('app-root')?.shadowRoot];
    
    for (const root of roots) {
      if (!root) continue;
      
      // Search all shadow roots recursively
      const found = this.searchForSubmitButton(root);
      if (found) return true;
    }

    return false;
  }

  searchForSubmitButton(root) {
    const buttonTexts = ['submit', 'next', 'check', 'score', 'grade', 'finish', 'complete', 'done'];
    
    // Direct button search
    const buttons = root.querySelectorAll('button, input[type="submit"], [role="button"]');
    
    for (const btn of buttons) {
      const text = (btn.textContent || btn.value || '').toLowerCase().trim();
      if (buttonTexts.some(t => text.includes(t))) {
        btn.click();
        return true;
      }
    }

    // Search within shadow roots
    const shadowHosts = root.querySelectorAll('*');
    for (const host of shadowHosts) {
      if (host.shadowRoot) {
        const found = this.searchForSubmitButton(host.shadowRoot);
        if (found) return true;
      }
    }

    return false;
  }

  /**
   * Wait for next page to load after submission
   */
  async waitForNextPage(timeoutMs = 15000) {
    const startTime = Date.now();
    const currentUrl = window.location.href;
    
    while (Date.now() - startTime < timeoutMs) {
      // Check if URL changed
      if (window.location.href !== currentUrl) {
        await this.delay(2000); // Wait for new page to render
        return true;
      }
      
      // Check if new content loaded
      const newQuestions = await this.findAnyQuestions();
      if (newQuestions > 0) {
        return true;
      }
      
      await this.delay(500);
    }
    
    return false;
  }

  async findAnyQuestions() {
    try {
      const appRoot = document.querySelector('app-root');
      if (!appRoot?.shadowRoot) return 0;
      
      const pageView = appRoot.shadowRoot.querySelector('page-view');
      if (!pageView?.shadowRoot) return 0;
      
      const articleViews = pageView.shadowRoot.querySelectorAll('article-view');
      let count = 0;
      
      articleViews.forEach(av => {
        if (!av.shadowRoot) return;
        const blockViews = av.shadowRoot.querySelectorAll('block-view');
        blockViews.forEach(bv => {
          if (!bv.shadowRoot) return;
          count += bv.shadowRoot.querySelectorAll('mcq-view, drag-drop-view').length;
        });
      });
      
      return count;
    } catch (e) {
      return 0;
    }
  }

  delay(ms) {
    return new Promise(resolve => setTimeout(resolve, ms));
  }
}

window.AutoFiller = AutoFiller;
