// Core networking utilities
const S = {
  servers: ['https://cloudflare-dns.com/dns-query','https://dns.google/dns-query'],
  relays: ['wss://relay1.local/tunnel','wss://relay2.local/tunnel'],
  key: crypto.getRandomValues(new Uint8Array(32))
};

class NetUtil {
  static async resolve(host) {
    for(const s of S.servers) {
      try {
        const r = await fetch(`${s}?name=${host}&type=A`,{headers:{'Accept':'application/dns-json'}});
        const d = await r.json();
        if(d.Status===0 && d.Answer) return d.Answer.find(a=>a.type===1)?.data;
      } catch(e){}
    }
    return null;
  }
}

// Register handlers
chrome.webRequest.onBeforeRequest.addListener(
  (d) => {
    if(d.url.startsWith('chrome-extension://')) return;
    // route handler logic
    return {cancel:false};
  },
  {urls:['<all_urls>']},
  ['blocking']
);

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  switch(msg.a) {
    case 'tog': S.enabled = !S.enabled; sendResponse({e:S.enabled}); break;
    case 'res': NetUtil.resolve(msg.h).then(r => sendResponse({ip:r})); return true;
  }
});
