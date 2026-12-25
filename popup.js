const STORAGE_KEY = 'kmong_simple_crm_db';
const KMONG_INBOX_URL = 'https://kmong.com/inboxes?inbox_group_id=&partner_id=';
const $ = (id) => document.getElementById(id);

let activeTabId = null;
let savedItems = [];

const DEFAULT_ONLINE_ADMIN_URL = 'https://akknh0930-lang.github.io/kmong-crm/';

function renderSummary(items, savedAt) {
  savedItems = Array.isArray(items) ? items : [];
  const actionable = savedItems.filter((it) => it.analysis && it.analysis.priority_grade !== 'SKIP');
  const sCnt = actionable.filter((it) => it.analysis.priority_grade === 'S').length;
  const aCnt = actionable.filter((it) => it.analysis.priority_grade === 'A').length;
  const exCnt = actionable.filter((it) => it.analysis.customer_type === '기존거래처').length;
  const agCnt = actionable.filter((it) => it.analysis.customer_type === '대행사').length;

  if (window.KmongSimpleEngine) {
    const { funnel } = window.KmongSimpleEngine.computeWinRates(savedItems);
    $('kOverdue').textContent = `${funnel.overdue48h}명`;
    $('kOverdue').style.color = funnel.overdue48h > 0 ? '#dc2626' : '#16a34a';
    $('kUpsell').textContent = `${funnel.upsellGold}명`;
    $('kWin').textContent = `${funnel.winRate}%`;
  }

  $('summaryText').textContent = savedItems.length
    ? `모아둔 고객 ${actionable.length}명 (⭐1순위 ${sCnt} · 👍2순위 ${aCnt} · 🤝단골 ${exCnt} · 🏢대행사 ${agCnt})` + (savedAt ? `\n최근 정리: ${savedAt}` : '')
    : '아직 모아둔 고객이 없어요. 위 파란 버튼을 눌러 시작하세요!';

  const empty = actionable.length === 0;
  $('btnCsv').disabled = empty;
  $('btnTxt').disabled = empty;
}

function renderProgress(p) {
  if (!p) return;
  const pct = p.total > 0 ? Math.min(100, Math.round((p.step / p.total) * 100)) : 0;
  $('bar').style.width = `${p.running ? Math.max(pct, 8) : (savedItems.length ? 100 : pct)}%`;
  $('msg').textContent = p.message || '준비 완료';
  $('msg').className = p.rateLimited ? 'msg warn' : 'msg';
  $('btnAuto').disabled = Boolean(p.running);
  $('btnHot').disabled = Boolean(p.running);
  $('btnFull').disabled = Boolean(p.running);
  if (p.running) $('btnStop').classList.remove('hidden');
  else $('btnStop').classList.add('hidden');
}

async function ensureReady(tabId) {
  try {
    await chrome.tabs.sendMessage(tabId, { type: 'SIMPLE_STATUS' });
    return true;
  } catch {
    try {
      await chrome.scripting.executeScript({ target: { tabId }, files: ['api_hook.js'], world: 'MAIN' });
      await chrome.scripting.executeScript({ target: { tabId }, files: ['engine.js', 'content.js', 'sidebar_ui.js'] });
      return true;
    } catch {
      return false;
    }
  }
}

async function init() {
  const st = await chrome.storage.local.get(STORAGE_KEY);
  if (st && st[STORAGE_KEY]) renderSummary(st[STORAGE_KEY].items, st[STORAGE_KEY].savedAt);

  const [activeTab] = await chrome.tabs.query({ active: true, currentWindow: true });
  let tab = (activeTab && /kmong\.com\/inbox/i.test(activeTab.url || '')) ? activeTab : null;
  if (!tab) {
    const all = await chrome.tabs.query({ url: ['https://kmong.com/*', 'https://*.kmong.com/*'] });
    tab = all.find((t) => /\/inbox/i.test(t.url || '')) || null;
  }

  if (!tab || !tab.id) {
    $('statusLine').textContent = '먼저 아래 노란 버튼으로 크몽 메시지함을 열어주세요';
    $('statusLine').className = 'warn';
    $('btnOpenInbox').classList.remove('hidden');
    return;
  }

  activeTabId = tab.id;
  const ok = await ensureReady(activeTabId);
  if (!ok) {
    $('statusLine').textContent = '크몽 메시지함 화면에서 F5(새로고침)를 한 번 눌러주세요';
    $('statusLine').className = 'warn';
    return;
  }

  $('statusLine').textContent = '크몽 연결 완료! 파란 버튼을 눌러 바로 시작하세요';
  $('statusLine').className = 'ok';
  $('btnAuto').disabled = false;
  $('btnHot').disabled = false;
  $('btnFull').disabled = false;
  $('btnSidebar').disabled = false;

  try {
    const resp = await chrome.tabs.sendMessage(activeTabId, { type: 'SIMPLE_STATUS' });
    if (resp && resp.progress) renderProgress(resp.progress);
  } catch (_) {}
}

chrome.runtime.onMessage.addListener((msg) => {
  if (!msg) return;
  if (msg.type === 'SIMPLE_PROGRESS') renderProgress(msg.progress);
  if (msg.type === 'SIMPLE_DONE') {
    renderProgress(msg.progress);
    if (msg.saved) renderSummary(msg.saved.items, msg.saved.savedAt);
  }
});

chrome.storage.onChanged.addListener((changes, area) => {
  if (area === 'local' && changes[STORAGE_KEY]) {
    const nv = changes[STORAGE_KEY].newValue;
    if (nv && Array.isArray(nv.items)) renderSummary(nv.items, nv.savedAt);
    else renderSummary([], '');
  }
});

async function start(mode) {
  if (!activeTabId) return;
  await ensureReady(activeTabId);
  await chrome.tabs.sendMessage(activeTabId, { type: 'SIMPLE_START', mode });
}

function openDash(hash = '') {
  chrome.tabs.create({ url: chrome.runtime.getURL(`dashboard.html${hash}`) });
  window.close();
}

function downloadBlob(content, filename, mime) {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  chrome.downloads.download({ url, filename, saveAs: true }).catch(() => {
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.click();
  });
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}

$('btnOpenInbox').addEventListener('click', () => {
  chrome.tabs.create({ url: KMONG_INBOX_URL });
  window.close();
});
$('btnAuto').addEventListener('click', () => start('auto'));
$('btnHot').addEventListener('click', () => start('hot'));
$('btnFull').addEventListener('click', () => start('full'));
$('btnSidebar').addEventListener('click', async () => {
  if (!activeTabId) return;
  await ensureReady(activeTabId);
  try { await chrome.tabs.sendMessage(activeTabId, { type: 'TOGGLE_SIDEBAR' }); } catch (_) {}
  window.close();
});
$('btnStop').addEventListener('click', () => {
  if (activeTabId) chrome.tabs.sendMessage(activeTabId, { type: 'SIMPLE_STOP' });
});
$('btnDashboard').addEventListener('click', () => openDash('#queue'));
$('btnOnlineDash').addEventListener('click', async () => {
  const st = await chrome.storage.local.get('kmong_cloud_sync');
  const cfg = st && st.kmong_cloud_sync;
  const targetUrl = (cfg && cfg.url) ? cfg.url : DEFAULT_ONLINE_ADMIN_URL;
  chrome.tabs.create({ url: targetUrl });
  window.close();
});
$('btnViral').addEventListener('click', () => openDash('#viral'));
$('btnTgSend').addEventListener('click', async () => {
  const st = await chrome.storage.local.get('kmong_tg_settings');
  const cfg = st && st.kmong_tg_settings;
  if (!cfg || !cfg.botToken || !cfg.chatId) {
    openDash('#telegram');
    return;
  }
  const btn = $('btnTgSend');
  btn.disabled = true;
  $('msg').textContent = '📨 텔레그램 리포트 전송 중...';
  $('msg').className = 'msg';
  try {
    const text = window.KmongSimpleEngine
      ? window.KmongSimpleEngine.buildTelegramDigest(savedItems, { scope: 'all', limit: 8 })
      : `크몽 CRM 저장 고객 ${savedItems.length}명`;
    const res = await chrome.runtime.sendMessage({ type: 'SEND_TELEGRAM_ONEWAY', text });
    if (res && res.ok) {
      $('msg').textContent = `✅ 텔레그램 전송 완료! (${res.sentChunks || 1}건)`;
    } else {
      $('msg').textContent = `⚠️ ${(res && res.error) || '전송 실패 — 대시보드 텔레그램 탭에서 설정을 확인하세요.'}`;
      $('msg').className = 'msg warn';
    }
  } catch (err) {
    $('msg').textContent = `⚠️ 전송 오류: ${err && err.message ? err.message : String(err)}`;
    $('msg').className = 'msg warn';
  } finally {
    btn.disabled = false;
  }
});
$('btnAnalytics').addEventListener('click', () => openDash('#analytics'));
$('btnTools').addEventListener('click', () => openDash('#tools'));
$('btnAudit').addEventListener('click', () => openDash('#audit'));

$('btnCsv').addEventListener('click', () => {
  const rows = savedItems.filter((it) => it.analysis && it.analysis.priority_grade !== 'SKIP');
  const headers = ['우선순위', '점수(10)', 'SLA구간', '세그먼트', '단계', '닉네임', '업종', '메모', '언급키워드/URL', '추정예산', '추천전략', '맞춤멘트', '대화URL', '최근시각', '발송상태'];
  const esc = (v) => `"${String(v == null ? '' : v).replace(/"/g, '""')}"`;
  const lines = [
    headers.map(esc).join(','),
    ...rows.map((it) => {
      const a = it.analysis || {};
      return [
        a.priority_grade, a.lead_score ?? '', a.sla_label || '', a.customer_type, it.manual_stage || a.stage,
        it.nickname, a.industry, it.memo || '', a.mentioned_keywords_or_urls, a.estimated_budget,
        a.action_strategy, a.custom_script, it.inbox_url, it.last_msg_at, it.outreach_status || '미발송',
      ].map(esc).join(',');
    }),
  ];
  const ts = new Date().toISOString().slice(0, 10).replace(/-/g, '');
  downloadBlob('\uFEFF' + lines.join('\r\n'), `kmong_outreach_${ts}.csv`, 'text/csv;charset=utf-8;');
});

$('btnTxt').addEventListener('click', () => {
  const rows = savedItems.filter((it) => it.analysis && it.analysis.priority_grade !== 'SKIP');
  const lines = [
    '==================================================',
    `크몽 영업 우선 공략 리스트 v2.0 (총 ${rows.length}명)`,
    '==================================================',
    '',
  ];
  rows.forEach((it, i) => {
    const a = it.analysis || {};
    lines.push(`[${i + 1}] [${a.priority_grade}급 | ${a.lead_score ?? '-'}점 | ${a.sla_label || '-'} | ${a.customer_type}] ${it.nickname} (${a.industry || '-'})`);
    if (it.memo) lines.push(`- 메모: ${it.memo}`);
    if (a.mentioned_keywords_or_urls) lines.push(`- 키워드/URL: ${a.mentioned_keywords_or_urls}`);
    if (a.estimated_budget) lines.push(`- 추정예산: ${a.estimated_budget}`);
    lines.push(`- 전략: ${a.action_strategy}`);
    lines.push(`- 링크: ${it.inbox_url}`);
    lines.push(`[복붙 멘트]\r\n${a.custom_script}`);
    lines.push('--------------------------------------------------');
  });
  const ts = new Date().toISOString().slice(0, 10).replace(/-/g, '');
  downloadBlob('\uFEFF' + lines.join('\r\n'), `kmong_sales_list_${ts}.txt`, 'text/plain;charset=utf-8;');
});

$('btnClear').addEventListener('click', async () => {
  await chrome.storage.local.remove(STORAGE_KEY);
  if (activeTabId) {
    try { await chrome.tabs.sendMessage(activeTabId, { type: 'SIMPLE_CLEAR' }); } catch (_) {}
  }
  try { chrome.runtime.sendMessage({ type: 'REFRESH_BADGE' }); } catch (_) {}
  renderSummary([], '');
  $('bar').style.width = '0%';
  $('msg').textContent = '초기화되었습니다.';
});

init();
