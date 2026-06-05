/**
 * pt_handler.js — Iframe-aware
 * For Packet Tracer items: scroll, wait, then return
 * Clicks the > arrow to advance and mark complete.
 */
window.PTHandler = {

  async complete(doc = document) {
    NetAcadLogger.pt('Packet Tracer item — acknowledging...');

    // Scroll through the page/iframe
    const scrollEl = doc.documentElement || doc.body;
    if (scrollEl) {
      scrollEl.scrollTop = scrollEl.scrollHeight / 2;
    }
    window.scrollTo({ top: document.body.scrollHeight / 2, behavior: 'smooth' });
    
    await NetAcadDelay.fixed(1000);
    
    if (scrollEl) {
      scrollEl.scrollTop = scrollEl.scrollHeight;
    }
    window.scrollTo({ top: document.body.scrollHeight, behavior: 'smooth' });

    // Wait (PT items need a moment to register)
    await NetAcadDelay.human();

    // Look for any "Launch PT" style buttons and click them (marks as opened)
    const launchBtns = [...doc.querySelectorAll('a, button')].filter(el => {
      const t = (el.textContent || '').toLowerCase();
      return t.includes('packet tracer') || t.includes('launch') || t.includes('download') || t.includes('simulation');
    });
    
    if (launchBtns.length > 0) {
      NetAcadLogger.pt('Found PT launch link inside frame — simulating click to register activity');
      launchBtns[0].dispatchEvent(new MouseEvent('mouseover', { bubbles: true }));
      NetAcadDOM.simulateClick(launchBtns[0]);
    } else {
      // Check if there are launch links on outer document too
      const outerLaunchBtns = [...document.querySelectorAll('a, button')].filter(el => {
        const t = (el.textContent || '').toLowerCase();
        return t.includes('packet tracer') || t.includes('launch') || t.includes('download') || t.includes('simulation');
      });
      if (outerLaunchBtns.length > 0) {
        NetAcadLogger.pt('Found PT launch link on outer page — simulating click');
        outerLaunchBtns[0].dispatchEvent(new MouseEvent('mouseover', { bubbles: true }));
        NetAcadDOM.simulateClick(outerLaunchBtns[0]);
      }
    }

    NetAcadLogger.pt('PT item acknowledged — ready to advance');
    return true;
  }
};
