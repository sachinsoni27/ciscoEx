/**
 * content_main.js — Main orchestrator
 */
window.NetAcadMain = {

  _running: false,

  /**
   * Full course: navigate through ALL items via right-arrow
   */
  async start(settings = {}) {
    if (this._running) {
      NetAcadLogger.warning('Already running!');
      return;
    }
    this._running = true;
    NetAcadLogger.start('🚀 NetAcad Auto-Complete Pro started!');

    try {
      await CourseNavigator.run(settings);
    } catch (e) {
      NetAcadLogger.error(`Fatal error: ${e.message}`);
      chrome.runtime.sendMessage({ type: 'error' }).catch(() => {});
    } finally {
      this._running = false;
    }
  },

  /**
   * Current page only: process this page + click > once
   */
  async completeCurrentPage(settings = {}) {
    NetAcadLogger.start('Processing current page...');
    CourseNavigator._settings = settings;

    await CourseNavigator._processCurrentPage();

    // Click next arrow to advance
    const arrow = await CourseNavigator._findNextArrow();
    if (arrow) {
      NetAcadLogger.success('Clicking next arrow to advance...');
      NetAcadDOM.simulateClick(arrow);
      await NetAcadDelay.fixed(2000);
      NetAcadLogger.success('Page complete!');
    } else {
      NetAcadLogger.warning('No next arrow found — may be last item or special page');
    }
    return true;
  },

  pause()  { CourseNavigator.pause(); },
  resume() { CourseNavigator.resume(); },
  stop()   { CourseNavigator.stop(); this._running = false; }
};
