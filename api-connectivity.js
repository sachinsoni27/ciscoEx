/**
 * API Connectivity Helper for Corporate LMS Compliance Auditor & QA Inspector
 * Manual API verification is performed through the QA Test Request Client in the popup dashboard.
 * 
 * This file serves as a reference for configured paths storage.
 */

console.log('[Compliance Auditor] API connectivity handler loaded');

// Helper to validate and standardise URL formatting
window.isValidUrl = function(string) {
  try {
    new URL(string);
    return true;
  } catch (_) {
    return false;  
  }
};
