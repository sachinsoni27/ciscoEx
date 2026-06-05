/**
 * injector.js — Listens for messages from popup/background and dispatches actions
 */
console.log('[NetAcad Pro] Content scripts loaded on:', window.location.href);

// ─── Message listener ──────────────────────────────────────────────────────

chrome.runtime.onMessage.addListener((request, sender, sendResponse) => {
  console.log('[NetAcad Pro] Received message:', request.action);

  if (request.action === 'completeAll' || request.action === 'startAll') {
    const settings = request.settings || {};
    NetAcadMain.start(settings).then(() => {
      sendResponse({ success: true });
    }).catch(e => {
      sendResponse({ success: false, error: e.message });
    });
    return true; // Keep channel open for async response
  }

  if (request.action === 'completePage' || request.action === 'autoComplete') {
    const settings = request.settings || {};
    NetAcadMain.completeCurrentPage(settings).then((result) => {
      sendResponse({ success: true, result });
    }).catch(e => {
      sendResponse({ success: false, error: e.message });
    });
    return true;
  }

  if (request.action === 'pause') {
    NetAcadMain.pause();
    sendResponse({ success: true });
  }

  if (request.action === 'resume') {
    NetAcadMain.resume();
    sendResponse({ success: true });
  }

  if (request.action === 'stop') {
    NetAcadMain.stop();
    sendResponse({ success: true });
  }

  if (request.action === 'checkStatus') {
    sendResponse({
      loaded: true,
      running: NetAcadMain._running,
      url: window.location.href
    });
  }

  // Debug: scan and log what items are found without processing them
  if (request.action === 'debugScan') {
    const items = CourseNavigator._collectCourseItems();
    NetAcadLogger.info(`=== DEBUG SCAN: Found ${items.length} items ===`);
    items.forEach((item, i) => {
      NetAcadLogger.info(`  [${i+1}] [${item.type}] ${item.completed ? '✅' : '⬜'} ${item.label}`);
    });
    if (items.length === 0) {
      NetAcadLogger.warning('No items found! Dumping all left-panel links:');
      const links = [...document.querySelectorAll('a')].filter(a => {
        const r = a.getBoundingClientRect();
        return r.left < 350 && r.width > 0 && a.textContent.trim().length > 3;
      }).slice(0, 20);
      links.forEach(l => NetAcadLogger.info(`  LINK: ${l.textContent.trim().slice(0, 60)} | ${l.href.slice(0,80)}`));
    }
    sendResponse({ success: true, count: items.length });
  }

  return false;
});

// ─── Auto-run on page load if enabled ──────────────────────────────────────

(async function autoRunOnLoad() {
  // Wait for page to fully settle
  await new Promise(r => {
    if (document.readyState === 'complete') return r();
    window.addEventListener('load', r, { once: true });
  });
  await NetAcadDelay.fixed(3000); // Extra wait for SPA routing

  const stored = await chrome.storage.local.get(['xaiApiKey', 'autoRun', 'completionSpeed', 'skipCompleted']);

  if (stored.xaiApiKey && stored.autoRun === true) {
    // Only auto-run on course curriculum pages
    const url = window.location.href;
    if (url.includes('netacad.com') && (url.includes('curriculum') || url.includes('launch') || url.includes('course'))) {
      NetAcadLogger.info('Auto-run enabled — starting in 3 seconds...');
      await NetAcadDelay.fixed(3000);
      NetAcadMain.start({
        apiKey: stored.xaiApiKey,
        speed: stored.completionSpeed || 'normal',
        skipCompleted: stored.skipCompleted !== false
      });
    }
  }
})();
