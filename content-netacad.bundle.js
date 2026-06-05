// VUBuddy Cisco NetAcad Content Script (content-netacad.bundle.js)

(function() {
  'use strict';

  console.log('[VUBuddy] Cisco NetAcad support script loaded');

  // 1. Bypass event overrides
  const bypassNetacadFirewall = () => {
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

  const restoreCopyPermissions = () => {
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

  // 2. NetAcad crawler & formatting
  const copyNetacadQuiz = () => {
    const questions = document.querySelectorAll('.quiz-question, .question-panel, [class*="question-card"], .question-view');
    if (questions.length === 0) {
      console.warn('[VUBuddy] No NetAcad questions detected on this page view.');
      return;
    }
    
    let output = '';
    questions.forEach((q, i) => {
      const text = q.querySelector('.question-text, .title, .prompt, [class*="prompt"]')?.textContent?.trim() || q.textContent?.trim();
      const options = q.querySelectorAll('.option, .choice, [class*="choice"], label, .answer-option');
      
      output += `Q${i + 1}: ${text}\n`;
      options.forEach((opt, j) => {
        const isCorrect = opt.classList.contains('correct') ||
                          opt.querySelector('.correct') !== null ||
                          opt.getAttribute('data-correct') === 'true' ||
                          opt.querySelector('[class*="correct"]') !== null;
        output += `  ${String.fromCharCode(65 + j)}) ${opt.textContent.trim()}${isCorrect ? ' ✓' : ''}\n`;
      });
      output += '\n';
    });
    
    navigator.clipboard.writeText(output).then(() => {
      console.log('[VUBuddy] NetAcad Quiz content copied to clipboard.');
    }).catch(err => {
      console.error('[VUBuddy] Clipboard copy failed:', err);
    });
  };

  // Listen for actions from popup
  chrome.runtime.onMessage.addListener((req, sender, sendResponse) => {
    if (req.type === 'COPY_NETACAD_QUIZ') {
      copyNetacadQuiz();
      sendResponse({ success: true });
    }
    return true;
  });

  // Init
  bypassNetacadFirewall();
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', restoreCopyPermissions);
  } else {
    restoreCopyPermissions();
  }

  // Set observer to dynamically handle elements rendered late
  const observer = new MutationObserver(() => {
    restoreCopyPermissions();
  });
  observer.observe(document.body || document.documentElement, { childList: true, subtree: true });

})();
