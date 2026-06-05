(function() {
  const f = window.fetch;
  window.fetch = function(...a) {
    const u = a[0]?.url || a[0] || '';
    if(u.includes('analytics')||u.includes('tracking')) {
      return Promise.resolve(new Response('',{status:200}));
    }
    return f.apply(this,a);
  };
})();
