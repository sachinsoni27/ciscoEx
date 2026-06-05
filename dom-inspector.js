/**
 * DOM Inspector for Corporate LMS Compliance Auditor & QA Inspector
 * Performs passive security analysis on page load, reports findings, and injects API interceptors.
 */

(function() {
  console.log('[DOM Inspector] Initialized');
  
  // Inject the API request/response interceptor into the page context (MAIN world) immediately
  injectInterceptor();

  // Run passive audits once the page has loaded
  if (document.readyState === 'complete') {
    passiveInspection();
  } else {
    window.addEventListener('load', passiveInspection, { once: true });
  }
  
  function injectInterceptor() {
    const code = `
      (function() {
        if (window.__qa_api_interceptor_loaded) return;
        window.__qa_api_interceptor_loaded = true;
        console.log('[QA API Interceptor] Patched fetch and XMLHttpRequest in page context');

        const originalFetch = window.fetch;
        window.fetch = async function(...args) {
          const start = Date.now();
          let url = args[0];
          let options = args[1] || {};
          
          let method = options.method || 'GET';
          if (typeof url === 'object' && url !== null) {
            method = url.method || method;
            url = url.url || url.href || url.toString();
          }
          
          let reqBody = null;
          if (options.body) {
            if (typeof options.body === 'string') {
              reqBody = options.body;
            } else if (options.body instanceof URLSearchParams) {
              reqBody = options.body.toString();
            } else {
              reqBody = '[Object / Binary Body]';
            }
          }

          const reqHeaders = {};
          if (options.headers) {
            if (options.headers instanceof Headers) {
              options.headers.forEach((v, k) => { reqHeaders[k] = v; });
            } else if (Array.isArray(options.headers)) {
              options.headers.forEach(([k, v]) => { reqHeaders[k] = v; });
            } else {
              Object.assign(reqHeaders, options.headers);
            }
          }

          try {
            const response = await originalFetch.apply(this, args);
            const responseClone = response.clone();
            let resBody = '';
            try {
              resBody = await responseClone.text();
            } catch(e) {
              resBody = '[Binary/Unreadable Response]';
            }
            
            const resHeaders = {};
            response.headers.forEach((v, k) => {
              resHeaders[k] = v;
            });

            window.dispatchEvent(new CustomEvent('PageAPIRequest', {
              detail: {
                method,
                url: String(url),
                requestHeaders: reqHeaders,
                requestBody: reqBody,
                status: response.status,
                responseHeaders: resHeaders,
                responseBody: resBody,
                duration: Date.now() - start,
                timestamp: start
              }
            }));
            return response;
          } catch (err) {
            window.dispatchEvent(new CustomEvent('PageAPIRequest', {
              detail: {
                method,
                url: String(url),
                requestHeaders: reqHeaders,
                requestBody: reqBody,
                status: 'Failed',
                responseHeaders: {},
                responseBody: err.message,
                duration: Date.now() - start,
                timestamp: start,
                error: true
              }
            }));
            throw err;
          }
        };

        const originalXHR = window.XMLHttpRequest;
        window.XMLHttpRequest = function() {
          const xhr = new originalXHR();
          const start = Date.now();
          let method = 'GET';
          let url = '';
          const reqHeaders = {};
          let reqBody = null;

          const open = xhr.open;
          xhr.open = function(m, u, ...args) {
            method = m;
            url = u;
            return open.apply(this, [m, u, ...args]);
          };

          const setRequestHeader = xhr.setRequestHeader;
          xhr.setRequestHeader = function(header, value) {
            reqHeaders[header] = value;
            return setRequestHeader.apply(this, [header, value]);
          };

          const send = xhr.send;
          xhr.send = function(body) {
            if (body) {
              reqBody = typeof body === 'string' ? body : '[Object / Binary Body]';
            }
            xhr.addEventListener('load', () => {
              let resBody = '';
              try {
                resBody = xhr.responseText;
              } catch(e) {
                resBody = '[Binary/Unreadable Response]';
              }
              
              const resHeaders = {};
              const rawHeaders = xhr.getAllResponseHeaders() || '';
              rawHeaders.trim().split(/[\\r\\n]+/).forEach(line => {
                const parts = line.split(': ');
                const header = parts.shift();
                const value = parts.join(': ');
                if (header) resHeaders[header] = value;
              });

              window.dispatchEvent(new CustomEvent('PageAPIRequest', {
                detail: {
                  method,
                  url: String(url),
                  requestHeaders: reqHeaders,
                  requestBody: reqBody,
                  status: xhr.status,
                  responseHeaders: resHeaders,
                  responseBody: resBody,
                  duration: Date.now() - start,
                  timestamp: start
                }
              }));
            });

            xhr.addEventListener('error', () => {
              window.dispatchEvent(new CustomEvent('PageAPIRequest', {
                detail: {
                  method,
                  url: String(url),
                  requestHeaders: reqHeaders,
                  requestBody: reqBody,
                  status: 'Failed',
                  responseHeaders: {},
                  responseBody: 'Network Error',
                  duration: Date.now() - start,
                  timestamp: start,
                  error: true
                }
              }));
            });

            return send.apply(this, arguments);
          };
          return xhr;
        };

        // Listen for requests to execute fetches in page context (shares cookies & credentials)
        window.addEventListener('ExecutePageFetchRequest', async (e) => {
          const { id, url, method, headers, body } = e.detail;
          try {
            const res = await originalFetch(url, {
              method,
              headers,
              body: ['GET', 'HEAD'].includes(method.toUpperCase()) ? undefined : body
            });
            const resBody = await res.text();
            const resHeaders = {};
            res.headers.forEach((v, k) => {
              resHeaders[k] = v;
            });
            window.dispatchEvent(new CustomEvent('ExecutePageFetchResponse', {
              detail: { id, status: res.status, statusText: res.statusText, headers: resHeaders, body: resBody }
            }));
          } catch (err) {
            window.dispatchEvent(new CustomEvent('ExecutePageFetchResponse', {
              detail: { id, error: true, message: err.message }
            }));
          }
        });
      })();
    `;
    const el = document.createElement('script');
    el.textContent = code;
    (document.head || document.documentElement).appendChild(el);
    el.remove();
  }

  // Receive API logs from the page context and send them to background.js
  window.addEventListener('PageAPIRequest', (e) => {
    chrome.runtime.sendMessage({
      action: 'mergeDetailedApiLog',
      detail: e.detail
    }).catch(() => {});
  });

  function passiveInspection() {
    const results = [];
    
    // Check iframes for sandbox attributes
    document.querySelectorAll('iframe').forEach((iframe, i) => {
      const sandbox = iframe.getAttribute('sandbox');
      const src = iframe.getAttribute('src') || 'about:blank';
      
      if (!sandbox) {
        results.push({
          color: 'MEDIUM',
          category: 'DOM Inspection',
          description: `Iframe #${i} missing sandbox attribute (src: ${src.substring(0, 80)})`,
          timestamp: new Date().toISOString()
        });
      }
    });
    
    // Check insecure script loads over HTTP
    document.querySelectorAll('script[src]').forEach(script => {
      const src = script.getAttribute('src') || '';
      if (src.startsWith('http://') && !src.includes('localhost') && !src.includes('127.0.0.1')) {
        results.push({
          color: 'MEDIUM',
          category: 'DOM Inspection',
          description: `Script loaded over insecure HTTP: ${src.substring(0, 100)}`,
          timestamp: new Date().toISOString()
        });
      }
    });
    
    // Check Content Security Policy meta tags
    const cspMeta = document.querySelector('meta[http-equiv="Content-Security-Policy"]');
    if (cspMeta) {
      results.push({
        color: 'INFO',
        category: 'DOM Inspection',
        description: `CSP found: ${cspMeta.getAttribute('content').substring(0, 150)}`,
        timestamp: new Date().toISOString()
      });
    } else {
      results.push({
        color: 'INFO',
        category: 'DOM Inspection',
        description: 'No CSP meta tag present in HTML — check response headers for CSP policies',
        timestamp: new Date().toISOString()
      });
    }
    
    // Check for window postMessage event listener declarations
    const scripts = document.querySelectorAll('script');
    let hasMessageListener = false;
    scripts.forEach(s => {
      if ((s.textContent || '').includes('addEventListener("message"') ||
          (s.textContent || '').includes("addEventListener('message'")) {
        hasMessageListener = true;
      }
    });
    
    if (hasMessageListener) {
      results.push({
        color: 'INFO',
        category: 'DOM Inspection',
        description: 'Page registers message event listeners — verify origin validation for cross-document messaging',
        timestamp: new Date().toISOString()
      });
    }
    
    // Report findings to the background service worker
    if (results.length > 0) {
      chrome.runtime.sendMessage({ action: 'passiveResults', results }).catch(() => {});
    }
  }
})();
