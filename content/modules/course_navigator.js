/**
 * course_navigator.js — v3: Sequential Arrow Navigation
 *
 * Instead of scraping the sidebar (which fails due to Angular/Shadow DOM),
 * we simply keep clicking the RIGHT ARROW > to advance through every item,
 * handling each page type as we go. Much more reliable.
 */
window.CourseNavigator = {

  _paused:  false,
  _stopped: false,
  _settings: {},

  pause()  { this._paused = true;  NetAcadLogger.warning('Paused'); },
  resume() { this._paused = false; NetAcadLogger.info('Resumed'); },
  stop()   { this._stopped = true; NetAcadLogger.warning('Stopped'); },

  /**
   * Main run: navigate forward through every course item via the > arrow.
   */
  async run(settings = {}) {
    this._settings = settings;
    this._paused   = false;
    this._stopped  = false;

    if (settings.speed) NetAcadDelay.setSpeed(settings.speed);

    NetAcadLogger.start('Starting sequential navigation through course items...');
    await NetAcadDelay.fixed(2000);

    let itemsProcessed = 0;
    let noArrowCount   = 0;
    const MAX_ITEMS    = 200; // safety cap
    const MAX_NO_ARROW = 5;   // give up after 5 consecutive misses

    while (itemsProcessed < MAX_ITEMS) {
      if (this._stopped) break;
      while (this._paused) await NetAcadDelay.fixed(1000);

      // 1. Wait for content to be ready
      await NetAcadDelay.fixed(2000);

      // 2. Get current page title
      const pageTitle = this._getPageTitle();
      NetAcadLogger.nav(`Current item: ${pageTitle}`);

      // 3. Process the current page
      await this._processCurrentPage();

      // 4. Update sidebar count for logging
      const progress = this._getSidebarProgress();
      if (progress) NetAcadLogger.info(`Sidebar progress: ${progress}`);

      // 5. Click the right arrow to advance
      const arrow = await this._findNextArrow();
      if (!arrow) {
        noArrowCount++;
        NetAcadLogger.warning(`No next arrow found (${noArrowCount}/${MAX_NO_ARROW}) — waiting...`);
        if (noArrowCount >= MAX_NO_ARROW) {
          // Check if course is complete
          if (this._isCourseComplete()) {
            NetAcadLogger.done('All items complete! No more navigation arrows.');
          } else {
            NetAcadLogger.warning('Could not find next arrow. Course may be at the end or a special page.');
          }
          break;
        }
        await NetAcadDelay.fixed(3000);
        continue;
      }

      noArrowCount = 0;
      itemsProcessed++;
      NetAcadLogger.success(`Completed: ${pageTitle}`);
      NetAcadLogger.progress(itemsProcessed, itemsProcessed + 1, pageTitle); // approximate

      // Click the arrow
      NetAcadDOM.simulateClick(arrow);
      await NetAcadDelay.fixed(3000); // wait for next page to load
    }

    NetAcadLogger.done(`🎉 Course navigation complete! Processed ${itemsProcessed} items.`);
    NetAcadLogger.done_all();
    return { completed: itemsProcessed, total: itemsProcessed };
  },

  // ── Detect and process the current page ──────────────────────────────────

  _getContentFrame() {
    const iframes = [...document.querySelectorAll('iframe')];
    for (const iframe of iframes) {
      try {
        const src = iframe.src || '';
        // Skip known third-party/marketing/cookie/chat iframes
        if (/onetrust|cookielaw|doubleclick|google|facebook|marketo|analytics|salesforce|liveagent/i.test(src)) {
          continue;
        }
        
        const iDoc = iframe.contentDocument || iframe.contentWindow?.document;
        if (iDoc) {
          return iframe;
        }
      } catch (e) {
        // Cross-origin content frame
      }
    }
    return null;
  },

  _getContentContext() {
    const frame = this._getContentFrame();
    if (frame) {
      try {
        const iDoc = frame.contentDocument || frame.contentWindow?.document;
        if (iDoc) {
          return {
            doc: iDoc,
            url: frame.src || window.location.href,
            isIframe: true
          };
        }
      } catch (e) {
        return {
          doc: document,
          url: frame.src || window.location.href,
          isIframe: true,
          crossOrigin: true
        };
      }
    }
    return {
      doc: document,
      url: window.location.href,
      isIframe: false
    };
  },

  _hasVideoElement(doc) {
    if (!doc) return false;
    if (doc.querySelector('video')) return true;
    
    // Check inside child iframes
    const iframes = [...doc.querySelectorAll('iframe')];
    for (const f of iframes) {
      try {
        const src = f.src || '';
        // If the frame's URL points to Brightcove, YouTube, Vimeo, or generic player, it's a video
        if (/brightcove|player|video|youtube|vimeo|vjs|play/i.test(src)) {
          return true;
        }

        const iDoc = f.contentDocument || f.contentWindow?.document;
        if (iDoc && iDoc.querySelector('video')) {
          return true;
        }
      } catch (e) {
        // Cross-origin iframe — if the URL matches video pattern, treat as video
        const src = f.src || '';
        if (/brightcove|player|video|youtube|vimeo|vjs|play/i.test(src)) {
          return true;
        }
      }
    }
    return false;
  },

  async _processCurrentPage() {
    const ctx = this._getContentContext();
    const url = ctx.url.toLowerCase();
    const title = this._getPageTitle(ctx).toLowerCase();
    
    // Safety check for body content
    let body = '';
    if (ctx.isIframe && !ctx.crossOrigin) {
      body = ctx.doc.body?.textContent?.toLowerCase() || '';
    } else if (!ctx.isIframe) {
      const mainContent = document.querySelector('main, #main-content, #content, .content, .main-content, app-root');
      body = mainContent?.textContent?.toLowerCase() || '';
    }

    NetAcadLogger.info(`Classifying page: Title="${title}" URL="${url.slice(0, 80)}"`);

    // 1. Survey Detection (url, title, or body specific to survey but not curriculum list)
    const isSurvey = url.includes('survey') || 
                     title.includes('survey') || 
                     (body.includes('end of course survey') && !body.includes('modules') && !body.includes('curriculum'));

    if (isSurvey) {
      NetAcadLogger.survey('Survey detected — auto-filling...');
      await SurveyHandler.complete(this._settings.apiKey || '');
      return;
    }

    // 2. Locked exam
    if (body.includes('locked content') || body.includes('content is locked')) {
      NetAcadLogger.lock('Locked content — waiting for prerequisites...');
      await ExamHandler.waitForUnlock(20000, ctx.doc);
      return;
    }

    // 3. Final exam / quiz with questions
    const hasQuestions = !!ctx.doc.querySelector('input[type="radio"], input[type="checkbox"]');
    const isExam = hasQuestions && 
                   (url.includes('exam') || url.includes('quiz') || 
                    title.includes('exam') || title.includes('quiz') || 
                    body.includes('question 1') || body.includes('final exam'));

    if (isExam) {
      NetAcadLogger.exam('Exam/quiz detected — asking Grok...');
      await ExamHandler.complete(this._settings.apiKey || '', ctx.doc);
      return;
    }

    // 4. Video Detection (with retry and nested/cross-origin iframe checks)
    let hasVideo = this._hasVideoElement(ctx.doc) || title.includes('video') || url.includes('video');
    if (!hasVideo) {
      // Small wait/retry in case player iframe loads asynchronously
      await NetAcadDelay.fixed(1500);
      hasVideo = this._hasVideoElement(ctx.doc) || title.includes('video') || url.includes('video');
    }

    if (hasVideo) {
      NetAcadLogger.video('Video detected — simulating watch...');
      await VideoHandler.complete(ctx.doc);
      return;
    }

    // 5. Packet Tracer (has .pkt/pkz links or keyword in title/body)
    const hasPT = !!ctx.doc.querySelector('a[href*=".pkt"], a[href*=".pkz"]') ||
                  title.includes('packet tracer') || title.includes(' pt ') ||
                  body.includes('packet tracer activity') || url.includes('packettracer');
    if (hasPT) {
      NetAcadLogger.pt('Packet Tracer item — acknowledging...');
      await PTHandler.complete(ctx.doc);
      return;
    }

    // 6. Default: reading/text — just scroll
    NetAcadLogger.info('Reading item — scrolling through...');
    window.scrollTo({ top: document.body.scrollHeight / 2, behavior: 'smooth' });
    await NetAcadDelay.fixed(800);
    window.scrollTo({ top: document.body.scrollHeight, behavior: 'smooth' });
    await NetAcadDelay.fixed(1000);
  },

  // ── Find the right-arrow > navigation button ──────────────────────────────

  async _findNextArrow() {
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
      const el = NetAcadDOM.deepQuery(document, sel);
      if (el && NetAcadDOM.isVisible(el) && !el.disabled) return el;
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
      const el = NetAcadDOM.deepQuery(document, sel);
      if (el && NetAcadDOM.isVisible(el) && !el.disabled) return el;
    }

    // Strategy 3: Find by position (right-side button) + icon/text
    const allClickable = [
      ...document.querySelectorAll('button:not([disabled]), a[href]')
    ];
    const vw = window.innerWidth;
    const vh = window.innerHeight;

    // Look for the > chevron on the right side of the page
    const rightArrow = allClickable.find(el => {
      const rect = el.getBoundingClientRect();
      if (!NetAcadDOM.isVisible(el)) return false;
      if (el.disabled) return false;

      const isRightSide = rect.left > vw * 0.55;
      const isMiddleVertically = rect.top > 100 && rect.top < vh * 0.9;
      const isSmall = rect.width > 0 && rect.width < 120 && rect.height < 120;

      const text = (el.textContent?.trim() || el.getAttribute('aria-label') || '').toLowerCase();
      const hasSVG = !!el.querySelector('svg');

      // Must be on right side AND (look like an arrow OR have an SVG)
      const looksLikeArrow =
        text === '>' || text === '›' || text === '→' || text === 'next' ||
        text === '' && hasSVG; // icon-only button

      return isRightSide && isMiddleVertically && isSmall && looksLikeArrow;
    });

    if (rightArrow) return rightArrow;

    // Strategy 4: Any button/link containing SVG chevron on right side
    const svgBtns = allClickable.filter(el => {
      const rect = el.getBoundingClientRect();
      if (!NetAcadDOM.isVisible(el) || el.disabled) return false;
      const isRight = rect.left > vw * 0.6 && rect.width < 150;
      const hasSVG  = !!el.querySelector('svg, i[class*="chevron"], i[class*="arrow"], i[class*="next"]');
      return isRight && hasSVG;
    });
    if (svgBtns.length > 0) {
      // Pick the one closest to the vertical center
      svgBtns.sort((a, b) => {
        const ra = a.getBoundingClientRect();
        const rb = b.getBoundingClientRect();
        return Math.abs(ra.top - vh / 2) - Math.abs(rb.top - vh / 2);
      });
      return svgBtns[0];
    }

    // Strategy 5: Keyboard navigation as last resort
    return null;
  },

  // ── Helpers ───────────────────────────────────────────────────────────────

  _getPageTitle(ctx) {
    const context = ctx || this._getContentContext();
    const doc = context.doc || document;
    
    // Get the course title to filter it out
    const courseTitle = (document.title || '').trim();
    const courseHeader = document.querySelector('h1, h2')?.textContent?.trim() || '';

    // Search for header or title inside the active context first
    const selectors = [
      '.sco-title', '.item-title', '.page-title', '.content-title',
      'h1', 'h2', 'h3',
      '.breadcrumb-item.active', '.breadcrumb .active',
      '[class*="title"]', '[class*="header"]'
    ];

    for (const sel of selectors) {
      const els = doc.querySelectorAll(sel);
      for (const el of els) {
        if (!NetAcadDOM.isVisible(el)) continue;
        const text = el.textContent?.trim();
        if (!text || text.length < 3) continue;
        
        // Skip course title or main course header text
        if (text === courseTitle || text === courseHeader) continue;
        if (courseTitle.includes(text) || courseHeader.includes(text)) continue;
        
        // Skip common UI/menu labels
        if (/menu|navigation|course|modules|curriculum|help/i.test(text)) continue;
        
        return text.slice(0, 80);
      }
    }
    
    // Fallback: if we are in an iframe, try the frame's document title
    if (context.isIframe && context.doc?.title) {
      const t = context.doc.title.trim();
      if (t && !t.includes('netacad') && !t.includes('launch')) return t;
    }

    return 'Course Item';
  },

  _getSidebarProgress() {
    // Look for progress indicators like "3/7", "50%", etc.
    const progressEls = document.querySelectorAll('[class*="progress"], [class*="count"]');
    for (const el of progressEls) {
      const t = el.textContent?.trim();
      if (t && /\d+\/\d+|\d+%/.test(t)) return t;
    }
    return null;
  },

  _isCourseComplete() {
    const body = document.body?.textContent?.toLowerCase() || '';
    return body.includes('course complete') || body.includes('congratulations') ||
      body.includes('all modules complete') || body.includes('100%');
  },

  // Legacy method used by content_main.js
  async _completeReadingItem() {
    window.scrollTo({ top: document.body.scrollHeight, behavior: 'smooth' });
    await NetAcadDelay.fixed(1500);
    const arrow = await this._findNextArrow();
    if (arrow) {
      NetAcadDOM.simulateClick(arrow);
      await NetAcadDelay.fixed(2000);
      return true;
    }
    return false;
  },

  // ── Debug scan (used by injector) ────────────────────────────────────────
  _collectCourseItems() {
    // Returns a summary for debug; actual navigation uses arrow-based approach
    const arrow = this._findNextArrow();
    const title = this._getPageTitle();
    const url = window.location.href;

    NetAcadLogger.info(`Current page: ${title}`);
    NetAcadLogger.info(`URL: ${url.slice(0, 100)}`);
    NetAcadLogger.info(`Has video: ${!!document.querySelector('video')}`);
    NetAcadLogger.info(`Has iframe: ${!!document.querySelector('iframe')}`);
    NetAcadLogger.info(`Has questions: ${!!document.querySelector('input[type="radio"]')}`);

    // Count sidebar items visible
    const sidebarItems = [...document.querySelectorAll('*')].filter(el => {
      const rect = el.getBoundingClientRect();
      const t = el.textContent?.trim() || '';
      return rect.left < 350 && rect.width > 10 && /^\d+\.\d+/.test(t);
    }).length;
    NetAcadLogger.info(`Sidebar numbered items visible: ${sidebarItems}`);

    // Report right arrow status
    Promise.resolve(this._findNextArrow()).then(arrowEl => {
      if (arrowEl) {
        const r = arrowEl.getBoundingClientRect();
        NetAcadLogger.success(`✅ Right arrow (>) found at x:${Math.round(r.left)}, y:${Math.round(r.top)} — navigation will work!`);
        NetAcadLogger.info(`Arrow element: <${arrowEl.tagName} class="${arrowEl.className?.slice(0,40)}" aria-label="${arrowEl.getAttribute('aria-label') || ''}">`);
      } else {
        NetAcadLogger.error('❌ Right arrow (>) NOT found — check page manually');
        // Dump right-side elements
        const rightEls = [...document.querySelectorAll('button, a')].filter(el => {
          const r = el.getBoundingClientRect();
          return r.left > window.innerWidth * 0.6 && r.width > 0 && r.width < 200;
        }).slice(0, 10);
        rightEls.forEach(el => {
          const r = el.getBoundingClientRect();
          NetAcadLogger.info(`  Right el: <${el.tagName}> "${el.textContent?.trim().slice(0,30)}" class="${el.className?.slice(0,40)}" x:${Math.round(r.left)}`);
        });
      }
    });

    return []; // navigation is arrow-based now, not list-based
  }
};
