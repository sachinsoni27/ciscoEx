/**
 * Results Reporter for Corporate LMS Compliance Auditor
 * Formats compliance auditing and inspection findings uniformly
 */

const COLOR_ORDER = ['HIGH', 'MEDIUM', 'INFO', 'ERROR'];

class AuditResult {
  constructor(color, category, description, options = {}) {
    this.color = color;
    this.category = category;
    this.description = description;
    this.timestamp = options.timestamp || new Date().toISOString();
    this.url = options.url || window.location.href;
    this.details = options.details || null;
    this.screenshot = options.screenshot || null;
    this.notes = options.notes || null;
  }

  toJSON() {
    return {
      color: this.color,
      category: this.category,
      description: this.description,
      timestamp: this.timestamp,
      url: this.url,
      details: this.details,
      screenshot: this.screenshot,
      notes: this.notes
    };
  }
}

// Utility for consistent result creation and IPC dispatch
window.createAuditResult = function(color, category, description, options = {}) {
  const result = new AuditResult(color, category, description, options);
  
  chrome.runtime.sendMessage({
    action: 'addResult',
    result: result.toJSON()
  }).catch(() => {});
  
  return result;
};
