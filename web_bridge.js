(() => {
  if (window.__KMONG_ONLINE_BRIDGE_V31__) return;
  window.__KMONG_ONLINE_BRIDGE_V31__ = true;

  const STORAGE_KEY = 'kmong_simple_crm_db';
  const CLOUD_SYNC_KEY = 'kmong_cloud_sync';
  const VERSION = '3.1.1';

  const markDom = () => {
    try {
      if (document.documentElement) {
        document.documentElement.setAttribute('data-kmong-ext-version', VERSION);
      }
    } catch (_) {}
  };

  const pushReadyAndDb = async () => {
    markDom();
    try {
      const st = await chrome.storage.local.get([STORAGE_KEY, CLOUD_SYNC_KEY]);
      const db = (st && st[STORAGE_KEY]) || { savedAt: '', count: 0, items: [] };
      const cloud = (st && st[CLOUD_SYNC_KEY]) || {};
      window.postMessage({ __kmongExtBridgeReady: true, version: VERSION, db, cloud }, '*');
    } catch (_) {
      window.postMessage({ __kmongExtBridgeReady: true, version: VERSION }, '*');
    }
  };

  window.addEventListener('message', async (event) => {
    if (event.origin !== location.origin || !event.data || !event.data.__kmongWebReq) return;
    const { reqId, action, payload } = event.data;
    try {
      if (action === 'PING') {
        window.postMessage({ __kmongWebRes: true, reqId, ok: true, version: VERSION }, '*');
        return;
      }
      if (action === 'GET_DB') {
        const st = await chrome.storage.local.get([STORAGE_KEY, CLOUD_SYNC_KEY]);
        const db = (st && st[STORAGE_KEY]) || { savedAt: '', count: 0, items: [] };
        const cloud = (st && st[CLOUD_SYNC_KEY]) || {};
        window.postMessage({ __kmongWebRes: true, reqId, ok: true, version: VERSION, db, cloud }, '*');
        return;
      }
      if (action === 'SET_DB' && payload && Array.isArray(payload.items)) {
        const nextDb = {
          savedAt: payload.savedAt || new Date().toLocaleString('ko-KR'),
          count: payload.items.length,
          items: payload.items,
        };
        await chrome.storage.local.set({ [STORAGE_KEY]: nextDb });
        try { chrome.runtime.sendMessage({ type: 'REFRESH_BADGE' }); } catch (_) {}
        window.postMessage({ __kmongWebRes: true, reqId, ok: true, db: nextDb }, '*');
        return;
      }
    } catch (err) {
      window.postMessage({ __kmongWebRes: true, reqId, ok: false, error: String(err) }, '*');
    }
  });

  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === 'local' && changes[STORAGE_KEY]) {
      window.postMessage({
        __kmongExtDbUpdated: true,
        version: VERSION,
        db: changes[STORAGE_KEY].newValue || { savedAt: '', count: 0, items: [] },
      }, '*');
    }
  });

  pushReadyAndDb();
  setTimeout(pushReadyAndDb, 350);
  setTimeout(pushReadyAndDb, 1200);
  setTimeout(pushReadyAndDb, 2800);
})();
