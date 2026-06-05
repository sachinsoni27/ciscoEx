/**
 * Content Extractor for Corporate LMS Compliance Auditor & QA Inspector
 * Handles recursive Shadow DOM traversal, storage readouts, and page context fetches.
 */

console.log('[Compliance Auditor] Content extractor loaded');

// Listen for messages from popup and background service worker
chrome.runtime.onMessage.addListener((request, sender, sendResponse) => {
  if (request.action === 'runAudit') {
    runAudit(request.jobType).then(results => {
      sendResponse({ results });
    });
    return true;
  }

  if (request.action === 'getStorageDetails') {
    getStorageDetails().then(details => {
      sendResponse(details);
    }).catch(err => {
      sendResponse({ error: err.message });
    });
    return true;
  }

  if (request.action === 'traverseFullDOM') {
    try {
      const rootEl = document.querySelector('app-root') || document.body;
      const domTree = traverseDOM(rootEl);
      sendResponse({ tree: domTree });
    } catch(err) {
      sendResponse({ error: err.message });
    }
    return true;
  }

  if (request.action === 'executePageFetch') {
    const requestId = Math.random().toString(36).substr(2, 9);
    
    const onResponse = (e) => {
      if (e.detail.id === requestId) {
        window.removeEventListener('ExecutePageFetchResponse', onResponse);
        sendResponse(e.detail);
      }
    };
    
    window.addEventListener('ExecutePageFetchResponse', onResponse);
    
    // Send message to page-context script
    window.dispatchEvent(new CustomEvent('ExecutePageFetchRequest', {
      detail: {
        id: requestId,
        url: request.url,
        method: request.method,
        headers: request.headers,
        body: request.body
      }
    }));
    return true; // Keep async channel open
  }
});

/**
 * Centrally coordinates different audits requested by the popup
 */
async function runAudit(jobType) {
  const results = [];
  chrome.runtime.sendMessage({ action: 'startAudit', jobType });
  
  try {
    switch (jobType) {
      case 'full':
        results.push(...await extractShadowContent());
        results.push(...await checkStorageData());
        results.push(...await inspectDOMStructure());
        break;
        
      case 'extract-content':
        results.push(...await extractShadowContent());
        break;
        
      case 'check-storage':
        results.push(...await checkStorageData());
        break;
        
      case 'inspect-dom':
        results.push(...await inspectDOMStructure());
        break;
    }
  } catch (e) {
    results.push({
      color: 'ERROR',
      category: 'Extractor Error',
      description: `Error during ${jobType} extraction: ${e.message}`,
      timestamp: new Date().toISOString()
    });
  }
  
  // Forward results to background service worker
  results.forEach(r => {
    chrome.runtime.sendMessage({ action: 'addResult', result: r }).catch(() => {});
  });
  
  chrome.runtime.sendMessage({ action: 'endAudit' });
  return results;
}

/**
 * Extract content from Shadow DOM elements recursively and look for assessment/data cues
 */
async function extractShadowContent() {
  const results = [];
  const appRoot = document.querySelector('app-root') || document.body;
  
  if (!appRoot) {
    results.push({
      color: 'INFO',
      category: 'Content Extraction',
      description: 'Root element not found.',
      timestamp: new Date().toISOString()
    });
    return results;
  }
  
  try {
    results.push({
      color: 'INFO',
      category: 'Content Extraction',
      description: `Targeting root component <${appRoot.tagName.toLowerCase()}> for Shadow DOM extraction`,
      timestamp: new Date().toISOString()
    });
    
    let extractedCount = 0;
    let componentTypes = new Set();
    
    function extractText(root, depth = 0) {
      if (!root || depth > 12) return;
      
      const allElements = root.querySelectorAll('*');
      allElements.forEach(el => {
        componentTypes.add(el.tagName.toLowerCase());
        
        if (el.shadowRoot) {
          extractedCount++;
          extractText(el.shadowRoot, depth + 1);
        }
      });
    }
    
    // Traverse standard DOM & Shadow Roots
    extractText(appRoot);
    if (appRoot.shadowRoot) {
      extractedCount++;
      extractText(appRoot.shadowRoot);
    }
    
    results.push({
      color: 'INFO',
      category: 'Content Extraction',
      description: `Traversed ${extractedCount} nested shadow host components. Extracted tag types: ${[...componentTypes].slice(0, 15).join(', ')}`,
      details: { componentCount: extractedCount, componentTypes: [...componentTypes] },
      timestamp: new Date().toISOString()
    });
    
    // Check for Angular mcq/assessment component patterns in Shadow DOMs
    const qaComponents = [];
    function findQAComponents(root) {
      if (!root) return;
      const all = root.querySelectorAll('*');
      all.forEach(el => {
        const tag = el.tagName.toLowerCase();
        if (tag.includes('mcq') || tag.includes('quiz') || 
            tag.includes('assessment') || tag.includes('question') ||
            tag.includes('exam') || tag.includes('survey')) {
          qaComponents.push(tag);
        }
        if (el.shadowRoot) findQAComponents(el.shadowRoot);
      });
    }
    findQAComponents(appRoot);
    if (appRoot.shadowRoot) findQAComponents(appRoot.shadowRoot);
    
    if (qaComponents.length > 0) {
      results.push({
        color: 'INFO',
        category: 'Content Extraction',
        description: `Found ${qaComponents.length} active question/assessment tags in Shadow DOM: ${[...new Set(qaComponents)].join(', ')}`,
        details: qaComponents,
        timestamp: new Date().toISOString()
      });
    }
    
    // Check for compliance-relevant data attributes (e.g. data-answer, data-correct)
    const dataAttrs = [];
    function checkAttributes(root) {
      if (!root) return;
      const all = root.querySelectorAll('*');
      all.forEach(el => {
        Array.from(el.attributes || []).forEach(attr => {
          const name = attr.name.toLowerCase();
          const val = (attr.value || '').toLowerCase();
          if (name.startsWith('data-') && 
              (val.includes('answer') || val.includes('correct') ||
               val.includes('solution') || val.includes('key') ||
               val.includes('token') || val.includes('secret') ||
               val.includes('bypass') || val.includes('debug'))) {
            dataAttrs.push({
              element: el.tagName.toLowerCase(),
              attribute: attr.name,
              valuePreview: (attr.value || '').substring(0, 50)
            });
          }
        });
        if (el.shadowRoot) checkAttributes(el.shadowRoot);
      });
    }
    checkAttributes(appRoot);
    if (appRoot.shadowRoot) checkAttributes(appRoot.shadowRoot);
    
    if (dataAttrs.length > 0) {
      results.push({
        color: 'MEDIUM',
        category: 'Content Extraction',
        description: `Found ${dataAttrs.length} data-attributes containing QA keywords (e.g. 'answer', 'correct')`,
        details: dataAttrs.slice(0, 15),
        timestamp: new Date().toISOString()
      });
    }
    
  } catch (e) {
    results.push({
      color: 'ERROR',
      category: 'Content Extraction',
      description: `Error extracting shadow content: ${e.message}`,
      timestamp: new Date().toISOString()
    });
  }
  
  return results;
}

/**
 * Audits Storage data (localStorage, sessionStorage, document.cookie) for sensitive patterns
 */
async function checkStorageData() {
  const results = [];
  const sensitivePatterns = ['token', 'jwt', 'auth', 'key', 'secret', 'session', 'password', 'credential', 'api_key', 'access_token', 'refresh_token', 'xsrf', 'csrf', 'sid'];
  
  // local storage check
  try {
    let matchedLocal = [];
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      const val = localStorage.getItem(key) || '';
      const match = sensitivePatterns.find(p => key.toLowerCase().includes(p) || val.toLowerCase().includes(p));
      if (match) {
        matchedLocal.push({ key, valPreview: val.substring(0, 80) });
      }
    }
    if (matchedLocal.length > 0) {
      results.push({
        color: 'MEDIUM',
        category: 'Storage Check',
        description: `localStorage holds ${matchedLocal.length} keys containing authentication/credential keywords`,
        details: matchedLocal,
        timestamp: new Date().toISOString()
      });
    }
  } catch(e) {}

  // session storage check
  try {
    let matchedSession = [];
    for (let i = 0; i < sessionStorage.length; i++) {
      const key = sessionStorage.key(i);
      const val = sessionStorage.getItem(key) || '';
      const match = sensitivePatterns.find(p => key.toLowerCase().includes(p) || val.toLowerCase().includes(p));
      if (match) {
        matchedSession.push({ key, valPreview: val.substring(0, 80) });
      }
    }
    if (matchedSession.length > 0) {
      results.push({
        color: 'INFO',
        category: 'Storage Check',
        description: `sessionStorage holds ${matchedSession.length} keys containing authentication/credential keywords`,
        details: matchedSession,
        timestamp: new Date().toISOString()
      });
    }
  } catch(e) {}

  // check cookies (client accessible ones)
  try {
    const cookies = document.cookie.split(';').map(c => c.trim()).filter(Boolean);
    let matchedCookies = [];
    cookies.forEach(c => {
      const [name, val] = c.split('=');
      const decodedVal = decodeURIComponent(val || '');
      const match = sensitivePatterns.find(p => name.toLowerCase().includes(p) || decodedVal.toLowerCase().includes(p));
      if (match) {
        matchedCookies.push({ name, valPreview: decodedVal.substring(0, 50) });
      }
    });
    if (matchedCookies.length > 0) {
      results.push({
        color: 'MEDIUM',
        category: 'Storage Check',
        description: `Found ${matchedCookies.length} client-accessible cookies containing credentials/auth tags`,
        details: matchedCookies,
        timestamp: new Date().toISOString()
      });
    }
  } catch(e) {}

  return results;
}

/**
 * Audits DOM structure for security-relevant code pattern occurrences
 */
async function inspectDOMStructure() {
  const results = [];
  
  // check scripts for trust bypasses or hardcoded keys
  try {
    const scripts = document.querySelectorAll('script');
    let bypasses = [];
    
    scripts.forEach((s, idx) => {
      const content = s.textContent || '';
      
      // Look for Angular's bypassSecurityTrust HTML / CSS / URL functions
      const trustBypassMatches = content.match(/bypassSecurityTrust(Html|Css|Script|Url|ResourceUrl)/gi);
      if (trustBypassMatches) {
        bypasses.push({ scriptIndex: idx, matches: trustBypassMatches });
      }
    });

    if (bypasses.length > 0) {
      results.push({
        color: 'MEDIUM',
        category: 'DOM Inspection',
        description: `Angular DOM Sanitizer Bypasses found in ${bypasses.length} page script block(s)`,
        details: bypasses,
        timestamp: new Date().toISOString()
      });
    }
  } catch(e) {}

  return results;
}

/**
 * Returns complete storage data for LocalStorage, SessionStorage, Cookies, and IndexedDB
 */
async function getStorageDetails() {
  const local = {};
  for (let i = 0; i < localStorage.length; i++) {
    const k = localStorage.key(i);
    local[k] = localStorage.getItem(k);
  }

  const session = {};
  for (let i = 0; i < sessionStorage.length; i++) {
    const k = sessionStorage.key(i);
    session[k] = sessionStorage.getItem(k);
  }

  const cookies = {};
  document.cookie.split(';').forEach(c => {
    const parts = c.split('=');
    const name = parts.shift().trim();
    if (name) {
      cookies[name] = decodeURIComponent(parts.join('='));
    }
  });

  const indexedDBData = await getIndexedDBDetails();

  return {
    localStorage: local,
    sessionStorage: session,
    cookies: cookies,
    indexedDB: indexedDBData
  };
}

/**
 * Scans page origin for IndexedDB schemas, record counts, and sample keys
 */
async function getIndexedDBDetails() {
  if (!window.indexedDB || !window.indexedDB.databases) {
    return { error: 'IndexedDB databases() API not supported' };
  }
  
  try {
    const dbList = await window.indexedDB.databases();
    const result = [];
    
    for (const dbInfo of dbList) {
      const dbData = { name: dbInfo.name, version: dbInfo.version, stores: [] };
      
      await new Promise((resolve) => {
        const openRequest = window.indexedDB.open(dbInfo.name, dbInfo.version);
        
        openRequest.onsuccess = async (e) => {
          const db = e.target.result;
          const storeNames = Array.from(db.objectStoreNames);
          
          for (const storeName of storeNames) {
            const storeData = { name: storeName, count: 0, sampleRecords: [] };
            
            try {
              const tx = db.transaction(storeName, 'readonly');
              const store = tx.objectStore(storeName);
              
              // Get record count
              const countReq = store.count();
              await new Promise(rCount => {
                countReq.onsuccess = () => { storeData.count = countReq.result; rCount(); };
                countReq.onerror = () => rCount();
              });

              // Read up to 5 sample entries
              const cursorReq = store.openCursor();
              let count = 0;
              await new Promise(rCursor => {
                cursorReq.onsuccess = (ev) => {
                  const cursor = ev.target.result;
                  if (cursor && count < 5) {
                    storeData.sampleRecords.push({
                      key: String(cursor.key),
                      value: typeof cursor.value === 'object' ? JSON.stringify(cursor.value) : String(cursor.value)
                    });
                    count++;
                    cursor.continue();
                  } else {
                    rCursor();
                  }
                };
                cursorReq.onerror = () => rCursor();
              });
            } catch (err) {
              storeData.error = err.message;
            }
            dbData.stores.push(storeData);
          }
          db.close();
          resolve();
        };

        openRequest.onerror = () => {
          dbData.error = 'Failed to open database';
          resolve();
        };
      });
      result.push(dbData);
    }
    return result;
  } catch (err) {
    return { error: err.message };
  }
}

/**
 * Traverses standard DOM and Shadow Roots recursively to build a complete JSON representation of the page
 */
function traverseDOM(node) {
  if (!node) return null;

  const tagName = node.tagName ? node.tagName.toLowerCase() : '';
  const nodeData = {
    tag: tagName || (node.nodeType === 3 ? '#text' : '#node'),
    id: node.id || null,
    classes: node.classList ? Array.from(node.classList) : [],
    attributes: {}
  };

  if (node.attributes) {
    for (const attr of node.attributes) {
      nodeData.attributes[attr.name] = attr.value;
    }
  }

  const children = [];

  // 1. Recursive Shadow DOM traversal
  if (node.shadowRoot) {
    nodeData.shadowRoot = true;
    for (const child of node.shadowRoot.children) {
      const childData = traverseDOM(child);
      if (childData) children.push(childData);
    }
  }

  // 2. recursive iframe same-origin traversal
  if (tagName === 'iframe') {
    try {
      if (node.contentDocument && node.contentDocument.body) {
        nodeData.iframeSameOrigin = true;
        for (const child of node.contentDocument.body.children) {
          const childData = traverseDOM(child);
          if (childData) children.push(childData);
        }
      }
    } catch (e) {
      nodeData.iframeSameOrigin = false;
      nodeData.iframeError = 'Cross-origin block';
    }
  }

  // 3. Normal children traversal
  if (node.children) {
    for (const child of node.children) {
      const childData = traverseDOM(child);
      if (childData) children.push(childData);
    }
  }

  if (children.length > 0) {
    nodeData.children = children;
  } else {
    // Only capture text node value if no children to keep JSON tidy
    const text = Array.from(node.childNodes)
      .filter(child => child.nodeType === 3)
      .map(child => child.textContent.trim())
      .filter(Boolean)
      .join(' ');
      
    if (text) {
      nodeData.text = text.length > 150 ? text.substring(0, 150) + '...' : text;
    }
  }

  return nodeData;
}
