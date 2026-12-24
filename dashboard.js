const STORAGE_KEY = 'kmong_simple_crm_db';
const STATUSES = ['미발송', '발송완료', '회신', '전환', '제외'];

let allItems = [];
let savedAt = '';
let currentFilter = 'ALL';
let searchQuery = '';

function escHtml(s) {
  return String(s == null ? '' : s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function getActionable() {
  return allItems.filter((it) => it.analysis && it.analysis.priority_grade !== 'SKIP' && it.outreach_status !== '제외');
}

function render() {
  const actionable = getActionable();
  const q = searchQuery.trim().toLowerCase();

  const filtered = actionable.filter((it) => {
    const a = it.analysis || {};
    if (currentFilter === 'UNSENT' && it.outreach_status && it.outreach_status !== '미발송') return false;
    if (currentFilter === 'HOT' && !a.is_hot_24h) return false;
    if ((currentFilter === 'S' || currentFilter === 'A') && a.priority_grade !== currentFilter) return false;
    if ((currentFilter === '기존거래처' || currentFilter === '대행사') && a.customer_type !== currentFilter) return false;
    if (q) {
      const hay = `${it.nickname} ${a.industry} ${a.mentioned_keywords_or_urls} ${a.custom_script}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });

  const sCnt = actionable.filter((it) => it.analysis.priority_grade === 'S').length;
  const hotCnt = actionable.filter((it) => it.analysis.is_hot_24h).length;
  const sentCnt = actionable.filter((it) => it.outreach_status && it.outreach_status !== '미발송').length;
  document.getElementById('meta').textContent =
    `표시 ${filtered.length}명 / 전체 영업대상 ${actionable.length}명 (S급 ${sCnt} · 24h 핫리드 ${hotCnt} · 발송완료 ${sentCnt}) · 최근 갱신: ${savedAt || '-'}`;

  const tbody = document.getElementById('tbody');
  tbody.innerHTML = '';

  filtered.forEach((it, idx) => {
    const a = it.analysis || {};
    const tr = document.createElement('tr');
    if (it.outreach_status && it.outreach_status !== '미발송') tr.className = 'sent';

    const opts = STATUSES.map((st) => `<option value="${st}" ${it.outreach_status === st ? 'selected' : ''}>${st}</option>`).join('');
    tr.innerHTML = `
      <td>${idx + 1}</td>
      <td>
        <span class="pill g-${escHtml(a.priority_grade)}">${escHtml(a.priority_grade)}급</span>
        ${a.is_hot_24h ? '<br><span class="pill hot">24h HOT</span>' : ''}
      </td>
      <td><span class="pill seg">${escHtml(a.customer_type)}</span><br><span class="muted">${escHtml(a.stage)}</span></td>
      <td><strong>${escHtml(it.nickname || it.inbox_group_id)}</strong><br><span class="muted">${escHtml(a.industry || '-')}</span></td>
      <td>
        <div>${escHtml(a.mentioned_keywords_or_urls || '-')}</div>
        <div class="muted">예산: ${escHtml(a.estimated_budget || '미언급')} · 메시지 ${a.msg_count || 0}건</div>
      </td>
      <td>
        <div class="muted" style="margin-bottom:4px;">${escHtml(a.action_strategy || '')}</div>
        <pre class="script">${escHtml(a.custom_script || '')}</pre>
        <button class="copy-btn">멘트 복사</button>
      </td>
      <td>
        <a class="open-btn" href="${escHtml(it.inbox_url || '#')}" target="_blank" rel="noopener">대화 열기</a>
        <div class="muted" style="margin-top:4px;">${escHtml(it.last_msg_at || '')}</div>
      </td>
      <td><select class="status-sel">${opts}</select></td>
    `;

    tr.querySelector('.copy-btn').addEventListener('click', (e) => {
      navigator.clipboard.writeText(a.custom_script || '').then(() => {
        const btn = e.currentTarget;
        btn.textContent = '복사됨!';
        setTimeout(() => { btn.textContent = '멘트 복사'; }, 1000);
      });
    });

    tr.querySelector('.status-sel').addEventListener('change', async (e) => {
      it.outreach_status = e.target.value;
      await chrome.storage.local.set({ [STORAGE_KEY]: { savedAt, count: allItems.length, items: allItems } });
      render();
    });

    tbody.appendChild(tr);
  });
}

function downloadBlob(content, filename, mime) {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}

document.querySelectorAll('#filterTabs .tab').forEach((btn) => {
  btn.addEventListener('click', () => {
    document.querySelectorAll('#filterTabs .tab').forEach((b) => b.classList.remove('active'));
    btn.classList.add('active');
    currentFilter = btn.dataset.filter;
    render();
  });
});

document.getElementById('searchBox').addEventListener('input', (e) => {
  searchQuery = e.target.value || '';
  render();
});

document.getElementById('btnCsv').addEventListener('click', () => {
  const rows = getActionable();
  const headers = ['우선순위', '세그먼트', '단계', '닉네임', '업종', '언급키워드/URL', '추정예산', '추천전략', '맞춤멘트', '대화URL', '최근시각', '발송상태'];
  const esc = (v) => `"${String(v == null ? '' : v).replace(/"/g, '""')}"`;
  const lines = [
    headers.map(esc).join(','),
    ...rows.map((it) => {
      const a = it.analysis || {};
      return [
        a.priority_grade, a.customer_type, a.stage, it.nickname, a.industry,
        a.mentioned_keywords_or_urls, a.estimated_budget, a.action_strategy,
        a.custom_script, it.inbox_url, it.last_msg_at, it.outreach_status || '미발송',
      ].map(esc).join(',');
    }),
  ];
  const ts = new Date().toISOString().slice(0, 10).replace(/-/g, '');
  downloadBlob('\uFEFF' + lines.join('\r\n'), `kmong_outreach_${ts}.csv`, 'text/csv;charset=utf-8;');
});

document.getElementById('btnTxt').addEventListener('click', () => {
  const rows = getActionable();
  const lines = [
    '==================================================',
    `크몽 영업 우선 공략 리스트 (총 ${rows.length}명)`,
    '==================================================',
    '',
  ];
  rows.forEach((it, i) => {
    const a = it.analysis || {};
    lines.push(`[${i + 1}] [${a.priority_grade}급 | ${a.customer_type} | ${a.stage}] ${it.nickname} (${a.industry || '-'})`);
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

chrome.storage.local.get(STORAGE_KEY).then((st) => {
  if (st && st[STORAGE_KEY]) {
    allItems = st[STORAGE_KEY].items || [];
    savedAt = st[STORAGE_KEY].savedAt || '';
  }
  render();
});
