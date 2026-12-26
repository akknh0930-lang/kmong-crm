const STORAGE_KEY = 'kmong_simple_crm_db';
const TG_SETTINGS_KEY = 'kmong_tg_settings';
const CLOUD_SYNC_KEY = 'kmong_cloud_sync';

let autoSyncTimer = null;
let suppressNextAutoSync = false;

async function refreshBadge() {
  try {
    const st = await chrome.storage.local.get(STORAGE_KEY);
    const items = (st && st[STORAGE_KEY] && Array.isArray(st[STORAGE_KEY].items))
      ? st[STORAGE_KEY].items
      : [];

    let urgentCount = 0;
    for (const it of items) {
      const a = it && it.analysis;
      if (!a || a.priority_grade === 'SKIP' || it.outreach_status === '제외' || it.outreach_status === '전환') {
        continue;
      }
      if ((a.is_overdue_48h || a.sla_band === 'REPLY_URGENT' || a.sla_band === 'UPSELL_GOLD') && (!it.outreach_status || it.outreach_status === '미발송')) {
        urgentCount += 1;
      }
    }

    if (urgentCount > 0) {
      const text = urgentCount > 99 ? '99+' : String(urgentCount);
      await chrome.action.setBadgeText({ text });
      await chrome.action.setBadgeBackgroundColor({ color: '#dc2626' });
      if (chrome.action.setBadgeTextColor) {
        await chrome.action.setBadgeTextColor({ color: '#ffffff' });
      }
    } else {
      await chrome.action.setBadgeText({ text: '' });
    }
  } catch (_) {}
}

function normalizeUrl(raw) {
  let u = String(raw || '').trim().replace(/\/+$/, '');
  if (u && !/^https?:\/\//i.test(u)) u = `https://${u}`;
  return u;
}

async function getCloudConfig(override = {}) {
  const st = await chrome.storage.local.get(CLOUD_SYNC_KEY);
  const saved = (st && st[CLOUD_SYNC_KEY]) || {};
  return {
    url: normalizeUrl(override.url != null ? override.url : saved.url),
    pin: String(override.pin != null ? override.pin : (saved.pin || '')).trim(),
    autoSync: override.autoSync != null ? Boolean(override.autoSync) : Boolean(saved.autoSync),
  };
}

async function testCloudflare(override = {}) {
  const cfg = await getCloudConfig(override);
  if (!cfg.url || !cfg.pin) return { ok: false, error: 'Cloudflare URL과 접속 PIN을 입력해 주세요.' };
  const resp = await fetch(`${cfg.url}/api/db`, {
    method: 'GET',
    headers: { 'X-CRM-Pin': cfg.pin },
  });
  let data = null;
  try { data = await resp.json(); } catch (_) {}
  if (!resp.ok || !data || !data.ok) {
    return { ok: false, error: (data && data.error) || `HTTP ${resp.status}` };
  }
  return { ok: true, count: data.count || 0, savedAt: data.savedAt || '' };
}

async function pushToCloudflare(override = {}) {
  const cfg = await getCloudConfig(override);
  if (!cfg.url || !cfg.pin) return { ok: false, error: 'Cloudflare URL과 접속 PIN을 먼저 저장해 주세요.' };
  const st = await chrome.storage.local.get(STORAGE_KEY);
  const localItems = (st && st[STORAGE_KEY] && Array.isArray(st[STORAGE_KEY].items)) ? st[STORAGE_KEY].items : [];

  const resp = await fetch(`${cfg.url}/api/sync`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-CRM-Pin': cfg.pin,
    },
    body: JSON.stringify({
      items: localItems,
      mode: 'merge',
      source: 'chrome-ext',
    }),
  });
  let data = null;
  try { data = await resp.json(); } catch (_) {}
  if (!resp.ok || !data || !data.ok) {
    return { ok: false, error: (data && data.error) || `HTTP ${resp.status}` };
  }

  // Write merged cloud data back locally without re-triggering auto-sync loop
  if (Array.isArray(data.items)) {
    suppressNextAutoSync = true;
    await chrome.storage.local.set({
      [STORAGE_KEY]: {
        savedAt: data.savedAt || new Date().toLocaleString('ko-KR'),
        count: data.items.length,
        items: data.items,
      },
    });
  }
  return { ok: true, count: data.count || 0, savedAt: data.savedAt || '' };
}

async function pullFromCloudflare(override = {}) {
  const cfg = await getCloudConfig(override);
  if (!cfg.url || !cfg.pin) return { ok: false, error: 'Cloudflare URL과 접속 PIN을 먼저 저장해 주세요.' };
  const resp = await fetch(`${cfg.url}/api/db`, {
    method: 'GET',
    headers: { 'X-CRM-Pin': cfg.pin },
  });
  let data = null;
  try { data = await resp.json(); } catch (_) {}
  if (!resp.ok || !data || !data.ok) {
    return { ok: false, error: (data && data.error) || `HTTP ${resp.status}` };
  }
  const items = Array.isArray(data.items) ? data.items : [];
  suppressNextAutoSync = true;
  await chrome.storage.local.set({
    [STORAGE_KEY]: {
      savedAt: data.savedAt || new Date().toLocaleString('ko-KR'),
      count: items.length,
      items,
    },
  });
  refreshBadge();
  return { ok: true, count: items.length, savedAt: data.savedAt || '' };
}

function scheduleAutoSync() {
  clearTimeout(autoSyncTimer);
  autoSyncTimer = setTimeout(async () => {
    try {
      const cfg = await getCloudConfig();
      if (!cfg.autoSync || !cfg.url || !cfg.pin) return;
      await pushToCloudflare(cfg);
    } catch (_) {}
  }, 3500);
}

// One-way sendMessage ONLY (never calls getUpdates -> zero conflict with external polling bots)
async function sendTelegramOneWay({ botToken, chatId, text }) {
  const token = String(botToken || '').trim();
  const cid = String(chatId || '').trim();
  if (!token || !cid) return { ok: false, error: 'Bot Token과 Chat ID를 먼저 저장해 주세요.' };

  const chunks = [];
  const src = String(text || '');
  if (src.length <= 3900) {
    chunks.push(src);
  } else {
    let cur = '';
    for (const line of src.split('\n')) {
      if ((cur + '\n' + line).length > 3900 && cur) {
        chunks.push(cur.trim());
        cur = line;
      } else {
        cur = cur ? `${cur}\n${line}` : line;
      }
    }
    if (cur.trim()) chunks.push(cur.trim());
  }

  const endpoint = `https://api.telegram.org/bot${encodeURIComponent(token)}/sendMessage`;
  for (const chunk of chunks) {
    const resp = await fetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        chat_id: cid,
        text: chunk,
        disable_web_page_preview: true,
      }),
    });
    let data = null;
    try { data = await resp.json(); } catch (_) {}
    if (!resp.ok || !data || !data.ok) {
      const desc = (data && data.description) || `HTTP ${resp.status}`;
      return { ok: false, error: `텔레그램 전송 실패: ${desc}` };
    }
  }
  return { ok: true, sentChunks: chunks.length };
}

async function injectBridgeIntoOpenAdminTabs() {
  try {
    const tabs = await chrome.tabs.query({
      url: ['https://akknh0930-lang.github.io/*', 'https://*.pages.dev/*'],
    });
    for (const t of tabs) {
      if (t && t.id) {
        try {
          await chrome.scripting.executeScript({ target: { tabId: t.id }, files: ['web_bridge.js'] });
        } catch (_) {}
      }
    }
  } catch (_) {}
}

chrome.runtime.onInstalled.addListener(() => { refreshBadge(); injectBridgeIntoOpenAdminTabs(); });
chrome.runtime.onStartup.addListener(() => { refreshBadge(); injectBridgeIntoOpenAdminTabs(); });
chrome.storage.onChanged.addListener((changes, area) => {
  if (area === 'local' && changes[STORAGE_KEY]) {
    refreshBadge();
    if (suppressNextAutoSync) {
      suppressNextAutoSync = false;
    } else {
      scheduleAutoSync();
    }
  }
});

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (!msg) return;
  if (msg.type === 'SIMPLE_DONE' || msg.type === 'REFRESH_BADGE') {
    refreshBadge();
    if (msg.type === 'SIMPLE_DONE') scheduleAutoSync();
    return;
  }
  if (msg.type === 'CLOUD_SYNC_TEST') {
    testCloudflare(msg).then(sendResponse).catch((e) => sendResponse({ ok: false, error: String(e) }));
    return true;
  }
  if (msg.type === 'CLOUD_SYNC_PUSH') {
    pushToCloudflare(msg).then(sendResponse).catch((e) => sendResponse({ ok: false, error: String(e) }));
    return true;
  }
  if (msg.type === 'CLOUD_SYNC_PULL') {
    pullFromCloudflare(msg).then(sendResponse).catch((e) => sendResponse({ ok: false, error: String(e) }));
    return true;
  }
  if (msg.type === 'SEND_TELEGRAM_ONEWAY') {
    (async () => {
      try {
        let token = msg.botToken;
        let chatId = msg.chatId;
        if (!token || !chatId) {
          const st = await chrome.storage.local.get(TG_SETTINGS_KEY);
          const cfg = (st && st[TG_SETTINGS_KEY]) || {};
          token = token || cfg.botToken;
          chatId = chatId || cfg.chatId;
        }
        const res = await sendTelegramOneWay({ botToken: token, chatId, text: msg.text });
        sendResponse(res);
      } catch (err) {
        sendResponse({ ok: false, error: err && err.message ? err.message : String(err) });
      }
    })();
    return true;
  }
});
