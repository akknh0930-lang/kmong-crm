(() => {
  if (window.__KMONG_DB_API_HOOKED_V4__) return;
  window.__KMONG_DB_API_HOOKED_V4__ = true;

  const IGNORED_HOSTS = [
    'google-analytics.com',
    'googletagmanager.com',
    'doubleclick.net',
    'facebook.com',
    'facebook.net',
    'clarity.ms',
    'amplitude.com',
    'sentry.io',
    'datadoghq.com',
    'braze.com',
    'hotjar.com',
    'mixpanel.com',
    'channel.io',
    'adservice',
    'googlesyndication',
  ];

  const shouldCapture = (url) => {
    const u = String(url || '').toLowerCase();
    if (!u) return false;
    if (IGNORED_HOSTS.some((h) => u.includes(h))) return false;
    if (/\.(js|css|png|jpg|jpeg|gif|svg|webp|woff2?|ttf|ico)(\?|$)/.test(u)) return false;
    return u.startsWith('/') || u.includes('kmong') || u.includes('sendbird') || u.includes('/api') || u.includes('inbox') || u.includes('message') || u.includes('chat') || u.includes('order');
  };

  const emit = (url, data) => {
    try {
      window.postMessage(
        {
          __kmongDbHook: true,
          url: String(url || ''),
          data,
        },
        '*'
      );
    } catch (_) {}
  };

  const emitRateLimit = (url, status) => {
    try {
      window.postMessage(
        {
          __kmongDbHook: true,
          __kmongRateLimit: true,
          status: Number(status) || 403,
          url: String(url || ''),
        },
        '*'
      );
    } catch (_) {}
  };

  const origFetch = window.fetch;
  if (typeof origFetch === 'function') {
    window.fetch = async function (...args) {
      const res = await origFetch.apply(this, args);
      try {
        const url = typeof args[0] === 'string' ? args[0] : (args[0] && args[0].url) || '';
        if (shouldCapture(url)) {
          if (res.status === 403 || res.status === 429) {
            emitRateLimit(url, res.status);
          } else {
            const ct = (res.headers && res.headers.get('content-type')) || '';
            if (ct.includes('json') || ct.includes('text/plain')) {
              res.clone().text().then((txt) => {
                const t = (txt || '').trim();
                if (t.startsWith('{') || t.startsWith('[')) {
                  emit(url, JSON.parse(t));
                }
              }).catch(() => {});
            }
          }
        }
      } catch (_) {}
      return res;
    };
  }

  const origOpen = XMLHttpRequest.prototype.open;
  const origSend = XMLHttpRequest.prototype.send;
  XMLHttpRequest.prototype.open = function (method, url, ...rest) {
    this.__kmongHookUrl = String(url || '');
    return origOpen.call(this, method, url, ...rest);
  };
  XMLHttpRequest.prototype.send = function (...args) {
    this.addEventListener('load', () => {
      try {
        const u = this.__kmongHookUrl || '';
        if (!shouldCapture(u)) return;
        if (this.status === 403 || this.status === 429) {
          emitRateLimit(u, this.status);
          return;
        }
        if (typeof this.responseText === 'string') {
          const trimmed = this.responseText.trim();
          if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
            emit(u, JSON.parse(trimmed));
          }
        }
      } catch (_) {}
    });
    return origSend.apply(this, args);
  };
})();
