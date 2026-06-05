/**
 * logger.js — Real-time log relay to popup UI and in-page overlay
 */
window.NetAcadLogger = {
  _listeners: [],
  _logs: [],

  ICONS: {
    info:    'ℹ️',
    success: '✅',
    warning: '⚠️',
    error:   '❌',
    start:   '🚀',
    video:   '▶️',
    survey:  '📝',
    exam:    '📋',
    ai:      '🤖',
    lock:    '🔓',
    pt:      '🔬',
    done:    '🎉',
    skip:    '⏭️',
    nav:     '📌'
  },

  log(message, level = 'info') {
    const ts = new Date().toLocaleTimeString('en-US', { hour12: false });
    const icon = this.ICONS[level] || 'ℹ️';
    const entry = { ts, icon, message, level, time: Date.now() };
    this._logs.push(entry);

    // Relay to background (popup reads from storage)
    chrome.runtime.sendMessage({
      type: 'log',
      message: `[${ts}] ${icon}  ${message}`,
      level
    }).catch(() => {});

    // Update in-page overlay
    this._updateOverlay(entry);

    console.log(`[NetAcad Pro] [${ts}] ${icon} ${message}`);
  },

  info(msg)    { this.log(msg, 'info'); },
  success(msg) { this.log(msg, 'success'); },
  warning(msg) { this.log(msg, 'warning'); },
  error(msg)   { this.log(msg, 'error'); },
  start(msg)   { this.log(msg, 'start'); },
  video(msg)   { this.log(msg, 'video'); },
  survey(msg)  { this.log(msg, 'survey'); },
  exam(msg)    { this.log(msg, 'exam'); },
  ai(msg)      { this.log(msg, 'ai'); },
  lock(msg)    { this.log(msg, 'lock'); },
  pt(msg)      { this.log(msg, 'pt'); },
  done(msg)    { this.log(msg, 'done'); },
  skip(msg)    { this.log(msg, 'skip'); },
  nav(msg)     { this.log(msg, 'nav'); },

  progress(current, total, label = '') {
    chrome.runtime.sendMessage({
      type: 'progress',
      current,
      total,
      text: `${current}/${total}`
    }).catch(() => {});
    this._updateProgressBar(current, total, label);
  },

  done_all() {
    chrome.runtime.sendMessage({ type: 'done' }).catch(() => {});
  },

  // ─── In-page overlay ──────────────────────────────────────────────────────

  _ensureOverlay() {
    let overlay = document.getElementById('__netacad_log_overlay__');
    if (!overlay) {
      overlay = document.createElement('div');
      overlay.id = '__netacad_log_overlay__';
      overlay.style.cssText = `
        position: fixed; bottom: 20px; right: 20px; z-index: 2147483647;
        background: rgba(10,10,30,0.95); backdrop-filter: blur(10px);
        border: 1px solid #1a6644; border-radius: 12px;
        padding: 14px 16px; min-width: 340px; max-width: 420px;
        max-height: 300px; overflow: hidden; display: flex;
        flex-direction: column; gap: 6px;
        font-family: 'Segoe UI', 'Consolas', monospace; font-size: 12px;
        box-shadow: 0 8px 40px rgba(0,200,100,0.15);
      `;
      // Header
      const header = document.createElement('div');
      header.style.cssText = 'color:#00e676;font-weight:700;font-size:13px;border-bottom:1px solid #1a6644;padding-bottom:6px;margin-bottom:2px;display:flex;justify-content:space-between;align-items:center';
      header.innerHTML = '<span>⚡ NetAcad Auto-Complete Pro</span><span id="__netacad_close__" style="cursor:pointer;color:#666;font-size:16px">✕</span>';
      overlay.appendChild(header);
      // Log area
      const logArea = document.createElement('div');
      logArea.id = '__netacad_log_area__';
      logArea.style.cssText = 'overflow-y:auto;flex:1;display:flex;flex-direction:column;gap:3px;';
      overlay.appendChild(logArea);
      document.body.appendChild(overlay);

      document.getElementById('__netacad_close__')?.addEventListener('click', () => overlay.remove());
    }
    return overlay;
  },

  _updateOverlay(entry) {
    try {
      const overlay = this._ensureOverlay();
      const logArea = overlay.querySelector('#__netacad_log_area__');
      const row = document.createElement('div');
      const colors = {
        success: '#00e676', error: '#ff5252', warning: '#ffab40',
        start: '#40c4ff', done: '#69f0ae', ai: '#ce93d8',
        info: '#90a4ae', video: '#80cbc4', survey: '#ffcc02',
        exam: '#ff8a65', lock: '#a5d6a7', pt: '#80deea', skip: '#78909c', nav: '#b0bec5'
      };
      const color = colors[entry.level] || '#90a4ae';
      row.style.cssText = `color:${color};line-height:1.4;word-break:break-word;`;
      row.textContent = `[${entry.ts}] ${entry.icon} ${entry.message}`;
      logArea.appendChild(row);
      logArea.scrollTop = logArea.scrollHeight;
      // Keep last 50 entries visible
      while (logArea.children.length > 50) logArea.removeChild(logArea.firstChild);
    } catch (e) {}
  },

  _updateProgressBar(current, total, label) {
    try {
      let bar = document.getElementById('__netacad_progress_bar__');
      if (!bar) {
        bar = document.createElement('div');
        bar.id = '__netacad_progress_bar__';
        bar.style.cssText = `
          position: fixed; top: 0; left: 0; right: 0; z-index: 2147483646;
          height: 4px; background: #0a1a0a;
        `;
        const fill = document.createElement('div');
        fill.id = '__netacad_progress_fill__';
        fill.style.cssText = `height:100%;background:linear-gradient(90deg,#00e676,#00bcd4);transition:width 0.5s ease;width:0%`;
        bar.appendChild(fill);
        document.body.appendChild(bar);
      }
      const pct = total > 0 ? (current / total) * 100 : 0;
      const fill = document.getElementById('__netacad_progress_fill__');
      if (fill) fill.style.width = pct + '%';
      if (current >= total && total > 0) {
        setTimeout(() => bar.remove(), 3000);
      }
    } catch (e) {}
  },

  hideOverlay() {
    document.getElementById('__netacad_log_overlay__')?.remove();
    document.getElementById('__netacad_progress_bar__')?.remove();
  }
};
