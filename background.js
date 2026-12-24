const STORAGE_KEY = 'kmong_simple_crm_db';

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

chrome.runtime.onInstalled.addListener(() => { refreshBadge(); });
chrome.runtime.onStartup.addListener(() => { refreshBadge(); });
chrome.storage.onChanged.addListener((changes, area) => {
  if (area === 'local' && changes[STORAGE_KEY]) refreshBadge();
});
chrome.runtime.onMessage.addListener((msg) => {
  if (msg && (msg.type === 'SIMPLE_DONE' || msg.type === 'REFRESH_BADGE')) {
    refreshBadge();
  }
});
