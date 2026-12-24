const STORAGE_KEY = 'kmong_simple_crm_db';
const TG_SETTINGS_KEY = 'kmong_tg_settings';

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

chrome.runtime.onInstalled.addListener(() => { refreshBadge(); });
chrome.runtime.onStartup.addListener(() => { refreshBadge(); });
chrome.storage.onChanged.addListener((changes, area) => {
  if (area === 'local' && changes[STORAGE_KEY]) refreshBadge();
});
chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (!msg) return;
  if (msg.type === 'SIMPLE_DONE' || msg.type === 'REFRESH_BADGE') {
    refreshBadge();
    return;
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
