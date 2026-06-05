/**
 * dom_helpers.js — Shadow DOM traversal and interaction helpers
 */
window.NetAcadDOM = {

  /**
   * Wait for a selector to appear in DOM (including shadow roots)
   */
  waitForElement(selector, timeout = 10000, root = document) {
    return new Promise((resolve) => {
      const check = () => {
        const el = this.deepQuery(root, selector);
        if (el) return resolve(el);
      };
      check();
      const obs = new MutationObserver(() => {
        const el = this.deepQuery(root, selector);
        if (el) { obs.disconnect(); resolve(el); }
      });
      obs.observe(root.body || root, { childList: true, subtree: true });
      setTimeout(() => { obs.disconnect(); resolve(null); }, timeout);
    });
  },

  /**
   * Deep Shadow DOM query — finds first match across all shadow roots
   */
  deepQuery(root, selector) {
    if (!root) return null;
    // Direct query
    try {
      const direct = (root.querySelector || (() => null)).call(root, selector);
      if (direct) return direct;
    } catch (e) {}
    // Traverse shadow roots
    const hosts = root.querySelectorAll ? Array.from(root.querySelectorAll('*')) : [];
    for (const el of hosts) {
      if (el.shadowRoot) {
        const found = this.deepQuery(el.shadowRoot, selector);
        if (found) return found;
      }
    }
    return null;
  },

  /**
   * Deep Shadow DOM queryAll
   */
  deepQueryAll(root, selector) {
    const results = [];
    if (!root) return results;
    try {
      results.push(...Array.from((root.querySelectorAll || (() => [])).call(root, selector)));
    } catch (e) {}
    const hosts = root.querySelectorAll ? Array.from(root.querySelectorAll('*')) : [];
    for (const el of hosts) {
      if (el.shadowRoot) {
        results.push(...this.deepQueryAll(el.shadowRoot, selector));
      }
    }
    return results;
  },

  /**
   * Get all shadow roots in the tree
   */
  getAllShadowRoots(root = document) {
    const roots = [];
    const traverse = (node) => {
      if (!node) return;
      if (node.shadowRoot) {
        roots.push(node.shadowRoot);
        traverse(node.shadowRoot);
      }
      const children = Array.from(node.children || []);
      children.forEach(traverse);
    };
    traverse(root.body || root);
    return roots;
  },

  /**
   * Find element by text content (partial match)
   */
  findByText(root, selector, text) {
    const els = this.deepQueryAll(root, selector);
    return els.find(el => el.textContent?.toLowerCase().includes(text.toLowerCase())) || null;
  },

  /**
   * Simulate realistic click with mouse events
   */
  simulateClick(el) {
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
      return false;
    }
  },

  /**
   * Smooth scroll to bottom of page / element
   */
  scrollToBottom(el = document.documentElement) {
    el.scrollTo({ top: el.scrollHeight, behavior: 'smooth' });
    return NetAcadDelay.fixed(1200);
  },

  /**
   * Scroll element into view smoothly
   */
  scrollIntoView(el) {
    if (!el) return;
    el.scrollIntoView({ behavior: 'smooth', block: 'center' });
    return NetAcadDelay.fixed(600);
  },

  /**
   * Check if element is visible
   */
  isVisible(el) {
    if (!el) return false;
    const rect = el.getBoundingClientRect();
    return rect.width > 0 && rect.height > 0 &&
      window.getComputedStyle(el).display !== 'none' &&
      window.getComputedStyle(el).visibility !== 'hidden';
  },

  /**
   * Get NetAcad page structure roots
   */
  getPageRoots() {
    const appRoot = document.querySelector('app-root');
    if (!appRoot?.shadowRoot) return { appRoot: null, pageView: null };
    const pageView = appRoot.shadowRoot.querySelector('page-view');
    return {
      appRoot,
      appShadow: appRoot.shadowRoot,
      pageView,
      pageShadow: pageView?.shadowRoot || null
    };
  },

  /**
   * Find the main content area
   */
  getContentArea() {
    // Try multiple approaches for NetAcad's SPA structure
    const selectors = [
      '.page-content', '.content-wrapper', '[data-testid="content"]',
      'article', 'main', '.module-content'
    ];
    for (const sel of selectors) {
      const el = this.deepQuery(document, sel);
      if (el) return el;
    }
    return document.body;
  },

  /**
   * Wait for page navigation to complete
   */
  async waitForNavigation(timeout = 8000) {
    await NetAcadDelay.fixed(500);
    return new Promise((resolve) => {
      let settled = false;
      const done = () => { if (!settled) { settled = true; resolve(); } };
      setTimeout(done, timeout);
      // Also resolve on DOM change settling
      let timer;
      const obs = new MutationObserver(() => {
        clearTimeout(timer);
        timer = setTimeout(done, 1500);
      });
      obs.observe(document.body, { childList: true, subtree: true });
      setTimeout(() => obs.disconnect(), timeout);
    });
  }
};
