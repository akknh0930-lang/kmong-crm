const STORAGE_KEY = 'kmong_simple_crm_db';
const GIG_DRAFT_KEY = 'kmong_gig_audit_draft';
const TG_SETTINGS_KEY = 'kmong_tg_settings';
const STATUSES = ['미발송', '발송완료', '회신', '전환', '제외'];
const E = () => window.KmongSimpleEngine;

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

function hydrateAnalysis(it) {
  // Backfill v2.0 fields gracefully for items collected under v1.x
  const a = it.analysis || {};
  if (a.sla_band == null && E()) {
    const sla = E().computeSlaBand({
      lastMsgAt: it.last_msg_at,
      lastSender: it.last_sender,
      stage: it.manual_stage || a.stage,
      customerType: a.customer_type,
      outreachStatus: it.outreach_status || '미발송',
    });
    a.sla_band = sla.band;
    a.sla_label = sla.label;
    a.days_since_last = sla.days;
    a.is_overdue_48h = sla.is_overdue_48h;
  }
  if (a.lead_score == null && E()) {
    const sc = E().scoreLeadSignals(it, [], {
      isAgency: a.customer_type === '대행사',
      hasDelivered: a.stage === '납품완료',
      hasPaid: a.customer_type === '기존거래처',
      budgets: a.estimated_budget,
      refs: a.mentioned_keywords_or_urls,
    });
    a.lead_score = sc.score;
    a.green_flags = sc.greenFlags;
    a.red_flags = sc.redFlags;
  }
  it.analysis = a;
  return it;
}

function getActionable() {
  return allItems
    .map(hydrateAnalysis)
    .filter((it) => it.analysis && it.analysis.priority_grade !== 'SKIP' && it.outreach_status !== '제외');
}

async function saveAll() {
  await chrome.storage.local.set({ [STORAGE_KEY]: { savedAt, count: allItems.length, items: allItems } });
  try { chrome.runtime.sendMessage({ type: 'REFRESH_BADGE' }); } catch (_) {}
}

function slaClass(band, isOverdue) {
  if (band === 'REPLY_URGENT' || isOverdue) return 'sla-urgent';
  if (band === 'UPSELL_GOLD') return 'sla-upsell';
  if (band === 'HOT') return 'sla-hot';
  if (band === 'WARM') return 'sla-warm';
  return 'sla-cold';
}

function renderQueue() {
  const actionable = getActionable();
  const q = searchQuery.trim().toLowerCase();

  const filtered = actionable.filter((it) => {
    const a = it.analysis || {};
    if (currentFilter === 'UNSENT' && it.outreach_status && it.outreach_status !== '미발송') return false;
    if (currentFilter === 'URGENT' && !(a.is_overdue_48h || a.sla_band === 'REPLY_URGENT')) return false;
    if (currentFilter === 'UPSELL_GOLD' && a.sla_band !== 'UPSELL_GOLD') return false;
    if (['HOT', 'WARM', 'COLD'].includes(currentFilter) && a.sla_band !== currentFilter) return false;
    if ((currentFilter === 'S' || currentFilter === 'A') && a.priority_grade !== currentFilter) return false;
    if ((currentFilter === '기존거래처' || currentFilter === '대행사') && a.customer_type !== currentFilter) return false;
    if (q) {
      const hay = `${it.nickname} ${a.industry} ${a.mentioned_keywords_or_urls} ${a.custom_script} ${it.memo || ''}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });

  // Sort urgent / upsell / highest lead_score first inside each grade
  const slaRank = { REPLY_URGENT: 0, UPSELL_GOLD: 1, HOT: 2, WARM: 3, ACTIVE: 4, COLD: 5, NONE: 6 };
  filtered.sort((x, y) => {
    const ax = x.analysis || {};
    const ay = y.analysis || {};
    const rx = slaRank[ax.sla_band] ?? 6;
    const ry = slaRank[ay.sla_band] ?? 6;
    if (rx !== ry) return rx - ry;
    return (ay.lead_score || 0) - (ax.lead_score || 0);
  });

  const stats = E() ? E().computeWinRates(allItems) : null;
  const f = stats ? stats.funnel : { overdue48h: 0, upsellGold: 0, winRate: 0, sent: 0, won: 0 };
  document.getElementById('meta').textContent =
    `표시 ${filtered.length}명 / 영업대상 ${actionable.length}명 · 🚨 48h경보 ${f.overdue48h}명 · 💎 업셀골든 ${f.upsellGold}명 · 전환 ${f.won}건 (${f.winRate}%) · 갱신: ${savedAt || '-'}`;

  const tbody = document.getElementById('tbody');
  tbody.innerHTML = '';

  filtered.forEach((it, idx) => {
    const a = it.analysis || {};
    const exp = E() && E().explainLeadSimply ? E().explainLeadSimply(it) : null;
    const statusLabels = (E() && E().STATUS_LABELS) || {};
    const tr = document.createElement('tr');
    if (it.outreach_status && it.outreach_status !== '미발송') tr.className = 'sent';

    const opts = STATUSES.map((st) => `<option value="${st}" ${it.outreach_status === st ? 'selected' : ''}>${escHtml(statusLabels[st] || st)}</option>`).join('');
    const greenHtml = (exp ? exp.simpleGreens : (a.green_flags || [])).map((g) => `<span class="flag-g">${escHtml(g)}</span>`).join('');
    const redHtml = (exp ? exp.simpleReds : (a.red_flags || [])).map((r) => `<span class="flag-r">${escHtml(r)}</span>`).join('');
    const stageText = it.manual_stage || a.stage || '-';

    tr.innerHTML = `
      <td>${idx + 1}</td>
      <td>
        <span class="pill g-${escHtml(a.priority_grade)}">${escHtml(exp ? exp.simpleGrade : `${a.priority_grade}급`)}</span><br/>
        <span class="pill ${slaClass(a.sla_band, a.is_overdue_48h)}">${escHtml(exp ? exp.simpleSla : (a.sla_label || '일반'))}</span>
        <span class="pill score-pill">${a.lead_score != null ? a.lead_score : '-'}점</span>
      </td>
      <td>
        <span class="pill seg">${escHtml(exp ? exp.simpleType : a.customer_type)}</span><br/>
        <span class="muted">현재: ${escHtml(stageText)}</span>
      </td>
      <td>
        <strong>${escHtml(it.nickname || it.inbox_group_id)}</strong><br/>
        <span class="muted">업종: ${escHtml(a.industry || '미분류')}</span>
        <input class="memo-in" type="text" placeholder="메모 적기 (자동저장)..." value="${escHtml(it.memo || '')}" />
      </td>
      <td>
        <div>${greenHtml}${redHtml}</div>
        <div style="margin-top:4px;">관심: ${escHtml(a.mentioned_keywords_or_urls || '대화 참고')}</div>
        <div class="muted">예산: ${escHtml(a.estimated_budget || '아직 안 물어봄')}</div>
      </td>
      <td>
        <div style="font-size:11.5px;color:#1e3a8a;background:#eff6ff;padding:5px 7px;border-radius:6px;margin-bottom:5px;line-height:1.45;">
          <strong>💡 왜 먼저 연락할까요?</strong> ${escHtml(exp ? exp.whyNow : (a.action_strategy || ''))}
        </div>
        <pre class="script">${escHtml(a.custom_script || '')}</pre>
        <button class="copy-btn">📋 멘트 복사</button>
      </td>
      <td>
        <a class="open-btn" href="${escHtml(it.inbox_url || '#')}" target="_blank" rel="noopener">채팅 열기</a>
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
      // Recalculate SLA band on status change
      if (E()) {
        const sla = E().computeSlaBand({
          lastMsgAt: it.last_msg_at,
          lastSender: it.last_sender,
          stage: it.manual_stage || a.stage,
          customerType: a.customer_type,
          outreachStatus: it.outreach_status,
        });
        a.sla_band = sla.band;
        a.sla_label = sla.label;
        a.is_overdue_48h = sla.is_overdue_48h;
      }
      await saveAll();
      renderQueue();
      renderAnalytics();
    });

    let mTimer = null;
    tr.querySelector('.memo-in').addEventListener('input', (e) => {
      clearTimeout(mTimer);
      mTimer = setTimeout(async () => {
        it.memo = e.target.value;
        await saveAll();
      }, 400);
    });

    tbody.appendChild(tr);
  });
}

function renderAnalytics() {
  if (!E()) return;
  const { funnel, byIndustry, bySegment, topKeywords } = E().computeWinRates(allItems);

  document.getElementById('kpiGrid').innerHTML = `
    <div class="kpi">
      <div class="kpi-lbl">🚨 48h 초과 · 미응답 경보</div>
      <div class="kpi-val" style="color:${funnel.overdue48h > 0 ? '#dc2626' : '#16a34a'};">${funnel.overdue48h}명</div>
      <div class="kpi-sub">지금 바로 리마인드 필요한 리드</div>
    </div>
    <div class="kpi">
      <div class="kpi-lbl">💎 납품직후 업셀 기회</div>
      <div class="kpi-val" style="color:#d97706;">${funnel.upsellGold}명</div>
      <div class="kpi-sub">납품 후 7일 이내 최고 전환 구간</div>
    </div>
    <div class="kpi">
      <div class="kpi-lbl">💬 회신율 (회신 / 발송)</div>
      <div class="kpi-val">${funnel.replyRate}%</div>
      <div class="kpi-sub">${funnel.replied}명 회신 / ${funnel.sent}명 발송</div>
    </div>
    <div class="kpi">
      <div class="kpi-lbl">🏆 실제 수주율 (Win-Rate)</div>
      <div class="kpi-val" style="color:#2563eb;">${funnel.winRate}%</div>
      <div class="kpi-sub">총 전환(결제) ${funnel.won}건</div>
    </div>
  `;

  const maxF = Math.max(funnel.total, 1);
  const fRows = [
    ['전체 영업대상', funnel.total, '#334155'],
    ['영업 발송완료', funnel.sent, '#2563eb'],
    ['고객 회신', funnel.replied, '#0284c7'],
    ['최종 전환(결제)', funnel.won, '#16a34a'],
  ];
  document.getElementById('funnelBox').innerHTML = fRows.map(([lbl, cnt, color]) => {
    const w = Math.max(4, Math.round((cnt / maxF) * 100));
    const pct = Math.round((cnt / maxF) * 1000) / 10;
    return `
      <div class="funnel-row">
        <div class="funnel-lbl">${lbl}</div>
        <div class="funnel-bar-bg"><div class="funnel-bar" style="width:${w}%;background:${color};">${cnt}명 (${pct}%)</div></div>
      </div>
    `;
  }).join('');

  const renderGroupTable = (elId, rows, labelHdr) => {
    const el = document.getElementById(elId);
    if (!rows.length) {
      el.innerHTML = '<tbody><tr><td class="muted">아직 수집된 데이터가 없습니다.</td></tr></tbody>';
      return;
    }
    el.innerHTML = `
      <thead><tr><th>${labelHdr}</th><th>전체</th><th>발송</th><th>회신</th><th>전환</th><th>수주율</th></tr></thead>
      <tbody>
        ${rows.map((r) => `
          <tr>
            <td><strong>${escHtml(r.name)}</strong></td>
            <td>${r.total}</td>
            <td>${r.sent}</td>
            <td>${r.replied}</td>
            <td><strong>${r.won}</strong></td>
            <td><span class="pill ${r.winRate >= 20 ? 'g-S' : 'seg'}">${r.winRate}%</span></td>
          </tr>
        `).join('')}
      </tbody>
    `;
  };

  renderGroupTable('industryTable', byIndustry, '업종');
  renderGroupTable('segmentTable', bySegment, '세그먼트');

  const kwTbl = document.getElementById('keywordTable');
  kwTbl.innerHTML = topKeywords.length
    ? `<thead><tr><th>키워드</th><th>언급 건수</th><th>전환</th><th>수주율</th></tr></thead>
       <tbody>${topKeywords.map((k) => `<tr><td>${escHtml(k.keyword)}</td><td>${k.total}</td><td>${k.won}</td><td><strong>${k.winRate}%</strong></td></tr>`).join('')}</tbody>`
    : '<tbody><tr><td class="muted">수집된 키워드가 아직 없습니다.</td></tr></tbody>';
}

// TAB 3: Quote Calculator & Policy Linter
function runQuoteCalc() {
  if (!E()) return;
  const net = Number(document.getElementById('calcNet').value) || 500000;
  const hours = Number(document.getElementById('calcHours').value) || 0;
  const feeRate = document.getElementById('calcFeePct').value;
  const res = E().calcKmongQuote(net, { hours, feeRate });
  const fmt = (n) => `${Number(n).toLocaleString('ko-KR')}원`;

  document.getElementById('quoteResult').innerHTML = `
    <div style="display:grid;grid-template-columns:repeat(2,1fr);gap:8px;margin-bottom:10px;">
      <div><strong>제시해야 할 견적가:</strong> <span style="color:#2563eb;font-size:15px;font-weight:800;">${fmt(res.grossPrice)}</span></div>
      <div><strong>예상 크몽 수수료:</strong> ${fmt(res.feeAmount)} (약 ${res.effectiveFeePct}%)</div>
      <div><strong>예상 실수령액:</strong> <span style="color:#16a34a;font-weight:800;">${fmt(res.actualNet)}</span></div>
      <div><strong>시간당 순수익:</strong> ${res.hourlyNet ? fmt(res.hourlyNet) + '/시간' : '-'}</div>
    </div>
    <div style="margin-bottom:8px;">
      <strong>3단 패키지 사다리:</strong>
      라이트 <strong>${fmt(res.ladder.basic)}</strong> ·
      스탠다드(추천) <strong>${fmt(res.ladder.standard)}</strong> ·
      프리미엄 <strong>${fmt(res.ladder.premium)}</strong>
    </div>
    <pre class="script" style="max-width:none;">${escHtml(res.quoteText)}</pre>
    <button id="btnCopyQuoteText" class="btn btn-green">3단 견적 멘트 복사</button>
  `;
  document.getElementById('btnCopyQuoteText').addEventListener('click', (e) => {
    navigator.clipboard.writeText(res.quoteText).then(() => {
      e.currentTarget.textContent = '복사 완료!';
      setTimeout(() => { e.currentTarget.textContent = '3단 견적 멘트 복사'; }, 1000);
    });
  });
}

function runPolicyLint(copySanitized = false) {
  if (!E()) return;
  const input = document.getElementById('lintInput');
  const res = E().lintMessage(input.value);
  const out = document.getElementById('lintOutput');

  if (!input.value.trim()) {
    out.innerHTML = '<div class="muted">검사할 문구를 입력해 주세요.</div>';
    return;
  }

  if (res.safe) {
    out.innerHTML = '<div class="lint-ok">✅ 정책 위반 의심 표현이 없습니다. 안심하고 크몽 메시지로 발송하세요!</div>';
    if (copySanitized) navigator.clipboard.writeText(input.value);
    return;
  }

  out.innerHTML = `
    <div style="font-weight:800;color:#b91c1c;margin-bottom:6px;">⚠️ 총 ${res.issues.length}건 감지 (고위험 ${res.highCount}건)</div>
    ${res.issues.map((i) => `
      <div class="lint-issue">
        <strong>[${i.severity === 'high' ? '고위험' : '주의'}] "${escHtml(i.matched)}"</strong> (${escHtml(i.label)})<br/>
        <span class="muted" style="color:#991b1b;">${escHtml(i.reason)}</span><br/>
        → 추천 대체: <strong>${escHtml(i.suggestion)}</strong>
      </div>
    `).join('')}
    <div style="margin-top:8px;">
      <div style="font-weight:700;margin-bottom:4px;">✨ 안전 치환 결과:</div>
      <pre class="script" style="max-width:none;">${escHtml(res.sanitized)}</pre>
    </div>
  `;

  if (copySanitized) {
    input.value = res.sanitized;
    navigator.clipboard.writeText(res.sanitized);
  }
}

// TAB 4: Gig 0-100 Audit
function getGigFormValues() {
  return {
    title: document.getElementById('gigTitle').value,
    tags: document.getElementById('gigTags').value,
    description: document.getElementById('gigDesc').value,
    basicPrice: document.getElementById('gigP1').value,
    standardPrice: document.getElementById('gigP2').value,
    premiumPrice: document.getElementById('gigP3').value,
    basicDesc: document.getElementById('gigD1').value,
    standardDesc: document.getElementById('gigD2').value,
    premiumDesc: document.getElementById('gigD3').value,
    faq: document.getElementById('gigFaq').value,
    requirements: document.getElementById('gigReqs').value,
    imageCount: document.getElementById('gigImgCnt').value,
    hasVideo: document.getElementById('gigHasVideo').checked,
  };
}

function setGigFormValues(v) {
  if (!v) return;
  document.getElementById('gigTitle').value = v.title || '';
  document.getElementById('gigTags').value = v.tags || '';
  document.getElementById('gigDesc').value = v.description || '';
  document.getElementById('gigP1').value = v.basicPrice || '';
  document.getElementById('gigP2').value = v.standardPrice || '';
  document.getElementById('gigP3').value = v.premiumPrice || '';
  document.getElementById('gigD1').value = v.basicDesc || '';
  document.getElementById('gigD2').value = v.standardDesc || '';
  document.getElementById('gigD3').value = v.premiumDesc || '';
  document.getElementById('gigFaq').value = v.faq || '';
  document.getElementById('gigReqs').value = v.requirements || '';
  document.getElementById('gigImgCnt').value = v.imageCount != null ? v.imageCount : 3;
  document.getElementById('gigHasVideo').checked = Boolean(v.hasVideo);
}

async function runGigAudit() {
  if (!E()) return;
  const v = getGigFormValues();
  await chrome.storage.local.set({ [GIG_DRAFT_KEY]: v });
  const r = E().auditGigListing(v);

  document.getElementById('auditResult').innerHTML = `
    <div class="score-hero">
      <div class="score-num">${r.totalScore}<span style="font-size:16px;color:#cbd5e1;">/100</span></div>
      <div>
        <div style="font-size:16px;font-weight:800;">종합 등급: ${escHtml(r.grade)}등급</div>
        <div style="font-size:12px;color:#cbd5e1;margin-top:3px;">${r.totalScore >= 85 ? '전환 구조가 매우 탄탄합니다!' : '아래 개선 항목을 반영하면 클릭→문의 전환율이 올라갑니다.'}</div>
      </div>
    </div>
    <div style="margin-bottom:14px;">
      ${r.breakdown.map((b) => {
        const pct = Math.round((b.score / b.max) * 100);
        const col = pct >= 80 ? '#16a34a' : pct >= 50 ? '#f59e0b' : '#dc2626';
        return `
          <div class="funnel-row">
            <div class="funnel-lbl" style="width:130px;">${escHtml(b.name)}</div>
            <div class="funnel-bar-bg"><div class="funnel-bar" style="width:${Math.max(8, pct)}%;background:${col};">${b.score} / ${b.max}</div></div>
          </div>
        `;
      }).join('')}
    </div>
    <h3 style="font-size:13.5px;margin:0 0 8px;">🔧 우선 수정 포인트 (${r.fixes.length}건)</h3>
    ${r.fixes.length
      ? r.fixes.map((f, i) => `<div class="fix-item"><strong>${i + 1}.</strong> ${escHtml(f)}</div>`).join('')
      : '<div class="lint-ok">🎉 감점 항목이 없습니다! 완벽한 전환 구조입니다.</div>'}
  `;
}

// Export helpers
function downloadBlob(content, filename, mime) {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}

// View switching (also supports hash #viral, #analytics, #tools, #audit, #telegram)
function switchView(viewName) {
  document.querySelectorAll('.nav-tab').forEach((b) => b.classList.toggle('active', b.dataset.view === viewName));
  document.querySelectorAll('.view').forEach((v) => v.classList.toggle('active', v.id === `view-${viewName}`));
  if (viewName === 'viral') renderViralAudit();
  if (viewName === 'analytics') renderAnalytics();
  if (viewName === 'tools') runQuoteCalc();
  if (viewName === 'telegram') refreshTelegramPreview();
}

// TAB 5: Telegram One-Way Report (sendMessage only — never getUpdates)
function refreshTelegramPreview() {
  if (!E()) return;
  const scope = document.getElementById('tgScope').value || 'all';
  const digest = E().buildTelegramDigest(allItems.map(hydrateAnalysis), { scope, limit: 10 });
  document.getElementById('tgPreview').value = digest;
}

async function sendViaBackground(text) {
  const botToken = document.getElementById('tgToken').value.trim();
  const chatId = document.getElementById('tgChatId').value.trim();
  if (!botToken || !chatId) {
    return { ok: false, error: 'Bot Token과 Chat ID를 먼저 입력해 주세요.' };
  }
  return chrome.runtime.sendMessage({
    type: 'SEND_TELEGRAM_ONEWAY',
    botToken,
    chatId,
    text,
  });
}

document.getElementById('btnToggleToken').addEventListener('click', (e) => {
  const inp = document.getElementById('tgToken');
  const isPwd = inp.type === 'password';
  inp.type = isPwd ? 'text' : 'password';
  e.currentTarget.textContent = isPwd ? '숨기기' : '보기';
});

document.getElementById('btnTgSave').addEventListener('click', async () => {
  const botToken = document.getElementById('tgToken').value.trim();
  const chatId = document.getElementById('tgChatId').value.trim();
  const statusEl = document.getElementById('tgStatus');
  if (!botToken || !chatId) {
    statusEl.textContent = '⚠️ Bot Token과 Chat ID를 모두 입력해 주세요.';
    statusEl.style.color = '#b91c1c';
    return;
  }
  await chrome.storage.local.set({ [TG_SETTINGS_KEY]: { botToken, chatId } });
  statusEl.textContent = '✅ 이 PC 크롬 로컬 저장소에만 안전하게 저장되었습니다. (이제 팝업에서도 1클릭 발송 가능)';
  statusEl.style.color = '#166534';
});

document.getElementById('btnTgTest').addEventListener('click', async () => {
  const statusEl = document.getElementById('tgStatus');
  statusEl.textContent = '테스트 메시지 전송 중...';
  statusEl.style.color = '#475569';
  const res = await sendViaBackground('✅ [크몽 간편 영업 CRM v2.1] 단방향 텔레그램 알림 연동 테스트 성공!\n(sendMessage 전용 · 메인 PC 봇과 충돌 없음)');
  if (res && res.ok) {
    statusEl.textContent = '✅ 연결 테스트 성공! 텔레그램에서 메시지를 확인해 주세요.';
    statusEl.style.color = '#166534';
  } else {
    statusEl.textContent = `⚠️ ${(res && res.error) || '전송 실패'} (봇에게 먼저 /start를 1회 보내두셔야 합니다.)`;
    statusEl.style.color = '#b91c1c';
  }
});

document.getElementById('btnTgReset').addEventListener('click', async () => {
  await chrome.storage.local.remove(TG_SETTINGS_KEY);
  document.getElementById('tgToken').value = '';
  document.getElementById('tgChatId').value = '';
  const statusEl = document.getElementById('tgStatus');
  statusEl.textContent = '저장된 텔레그램 키를 삭제했습니다.';
  statusEl.style.color = '#64748b';
});

document.getElementById('tgScope').addEventListener('change', refreshTelegramPreview);
document.getElementById('btnTgRefresh').addEventListener('click', refreshTelegramPreview);

document.getElementById('btnTgSendNow').addEventListener('click', async () => {
  const out = document.getElementById('tgSendStatus');
  const text = document.getElementById('tgPreview').value.trim();
  if (!text) {
    out.textContent = '⚠️ 전송할 내용이 비어 있습니다.';
    out.style.color = '#b91c1c';
    return;
  }
  out.textContent = '📨 텔레그램 전송 중...';
  out.style.color = '#475569';
  const res = await sendViaBackground(text);
  if (res && res.ok) {
    out.textContent = `✅ 텔레그램 전송 완료! (${res.sentChunks || 1}건 발송됨)`;
    out.style.color = '#166534';
  } else {
    out.textContent = `⚠️ ${(res && res.error) || '전송 실패'}`;
    out.style.color = '#b91c1c';
  }
});

document.querySelectorAll('.nav-tab').forEach((btn) => {
  btn.addEventListener('click', () => switchView(btn.dataset.view));
});

document.querySelectorAll('#filterTabs .tab').forEach((btn) => {
  btn.addEventListener('click', () => {
    document.querySelectorAll('#filterTabs .tab').forEach((b) => b.classList.remove('active'));
    btn.classList.add('active');
    currentFilter = btn.dataset.filter;
    renderQueue();
  });
});

document.getElementById('searchBox').addEventListener('input', (e) => {
  searchQuery = e.target.value || '';
  renderQueue();
});

document.getElementById('btnCalcQuote').addEventListener('click', runQuoteCalc);
document.getElementById('btnRunLint').addEventListener('click', () => runPolicyLint(false));
document.getElementById('btnCopySafe').addEventListener('click', () => runPolicyLint(true));
document.getElementById('lintInput').addEventListener('input', () => runPolicyLint(false));
document.getElementById('btnRunAudit').addEventListener('click', runGigAudit);

document.getElementById('btnFillSample').addEventListener('click', () => {
  setGigFormValues({
    title: '병원·치과 네이버 플레이스 상위노출 30일 책임 관리 + 리포트',
    tags: '플레이스상위노출, 병원마케팅, 네이버SEO, 로컬광고, 치과마케팅',
    description: '매출로 이어지는 실전 네이버 플레이스 최적화 서비스입니다.\n\n• 1단계: 현재 키워드 순위 및 경쟁 병원 5곳 무료 정밀 진단\n• 2단계: 대표 키워드·세부 키워드 재설계 및 사진/소식 최적화\n• 3단계: 매주 금요일 순위 변동 및 유입 전환 리포트 제공\n• 4단계: 이탈 방지 리뷰 응답 템플릿 및 연장 맞춤 제안\n\n결제 전 크몽 메시지로 플레이스 링크 1개만 보내주시면 현재 문제점 1가지를 무료로 진단해 드립니다!',
    basicPrice: 150000,
    standardPrice: 350000,
    premiumPrice: 650000,
    basicDesc: '현재 플레이스 정밀 진단 + 핵심 세팅 1회 완성',
    standardDesc: '핵심 세팅 + 30일 상위노출 관리 + 주간 리포트',
    premiumDesc: '전담 마케터 집중 관리 + 블로그/리뷰 연계 + 월간 전략 컨설팅',
    faq: 'Q. 작업 기간은 얼마나 걸리나요? A. 결제 후 24시간 내 진단을 시작하며 3일 내 초기 세팅을 완료합니다.\nQ. 세금계산서 발행이 가능한가요? A. 크몽 안전결제를 통해 즉시 발행 가능합니다.\nQ. 수정은 몇 회까지 가능한가요? A. 스탠다드 기준 2회 무료 수정 포함입니다.\nQ. 지방 매장도 가능한가요? A. 전국 모든 지역 동일하게 데이터 기반 관리가 가능합니다.',
    requirements: '네이버 플레이스 링크(URL), 목표 핵심 키워드 3개, 경쟁 업체 1곳 링크',
    imageCount: 5,
    hasVideo: true,
  });
  runGigAudit();
});

document.getElementById('btnCsv').addEventListener('click', () => {
  const rows = getActionable();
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

document.getElementById('btnTxt').addEventListener('click', () => {
  const rows = getActionable();
  const lines = [
    '==================================================',
    `크몽 영업 우선 공략 리스트 v2.1 (총 ${rows.length}명)`,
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

document.getElementById('btnJson').addEventListener('click', () => {
  const ts = new Date().toISOString().slice(0, 10).replace(/-/g, '');
  const payload = { savedAt, count: allItems.length, items: allItems };
  downloadBlob(JSON.stringify(payload, null, 2), `kmong_crm_db_${ts}.json`, 'application/json;charset=utf-8;');
});

// TAB 6: Real Viral Audit & Gimpo PC Sync (v2.2.0 — ZERO ALKO, ZERO fabricated price)
let lastViralAudit = null;
let lastGimpoSync = null;

function fmtKrw(n) {
  return n > 0 ? `${Math.round(n).toLocaleString('ko-KR')}원` : '0원(표본없음)';
}

function renderViralAudit() {
  if (!E() || !E().buildRealViralAudit) return;
  const audit = E().buildRealViralAudit(allItems.map(hydrateAnalysis));
  lastViralAudit = audit;
  const jobId = (document.getElementById('viralJobId').value || 'job_20261225_040700_d4ed42f9').trim();
  const sync = E().buildGimpoSyncScripts(audit, jobId);
  lastGimpoSync = sync;
  const s = audit.summary;

  document.getElementById('viralKpiGrid').innerHTML = `
    <div class="kpi">
      <div class="kpi-lbl">📦 실측 수집 대화방</div>
      <div class="kpi-val">${s.totalRooms}방</div>
      <div class="kpi-sub">영업대상 ${s.actionableCount}명 · 비타깃 ${s.skipCount}명</div>
    </div>
    <div class="kpi">
      <div class="kpi-lbl">💳 실측 단가 확인</div>
      <div class="kpi-val" style="color:#2563eb;">${s.pricedLeadCount}명</div>
      <div class="kpi-sub">실제결제 ${s.paidPriceCount} · 실제견적 ${s.quotedPriceCount} · 미언급 ${s.unpricedLeadCount}</div>
    </div>
    <div class="kpi">
      <div class="kpi-lbl">📏 실측 중앙 / 평균 단가</div>
      <div class="kpi-val" style="font-size:20px;">${fmtKrw(s.empiricalMedianPrice)}</div>
      <div class="kpi-sub">평균 ${fmtKrw(s.empiricalAvgPrice)} (${fmtKrw(s.empiricalMinPrice)} ~ ${fmtKrw(s.empiricalMaxPrice)})</div>
    </div>
    <div class="kpi">
      <div class="kpi-lbl">🔁 반복 · 정기 니즈</div>
      <div class="kpi-val" style="color:#16a34a;">${s.recurringLeadCount}명</div>
      <div class="kpi-sub">월 정기 / 재주문 / 대행사 반복</div>
    </div>
  `;

  document.getElementById('viralSimTable').innerHTML = `
    <thead>
      <tr>
        <th>시나리오</th>
        <th>세그먼트 전환율 가정 (기존/대행사/견적이탈/단순)</th>
        <th>예상 성사</th>
        <th>실측 단가 확인분만 (1회 / 월반복 / 3개월)</th>
        <th>표본 중앙가 확장 (1회 / 월반복 / 3개월)</th>
      </tr>
    </thead>
    <tbody>
      ${audit.simulation.map((sc) => `
        <tr>
          <td><strong>${escHtml(sc.name)}</strong></td>
          <td class="muted">${Math.round(sc.rates.기존거래처 * 100)}% / ${Math.round(sc.rates.대행사 * 100)}% / ${Math.round(sc.rates.견적이탈 * 100)}% / ${Math.round(sc.rates.단순문의 * 100)}%</td>
          <td><strong>${sc.expectedDeals}건</strong></td>
          <td>
            <strong>${fmtKrw(sc.strictOneTimeRevenue)}</strong><br/>
            <span class="muted">월반복 +${fmtKrw(sc.strictMonthlyRecurring)} · 3개월 ${fmtKrw(sc.strict3MonthTotal)}</span>
          </td>
          <td>
            <strong style="color:#2563eb;">${fmtKrw(sc.extendedOneTimeRevenue)}</strong><br/>
            <span class="muted">월반복 +${fmtKrw(sc.extendedMonthlyRecurring)} · 3개월 ${fmtKrw(sc.extended3MonthTotal)}</span>
          </td>
        </tr>
      `).join('')}
    </tbody>
  `;

  document.getElementById('viralProdTable').innerHTML = audit.byProduct.length
    ? `
      <thead><tr><th>실제 바이럴 상품명</th><th>문의</th><th>단가확인(결제)</th><th>최소 ~ 중앙 ~ 최대 단가</th><th>반복</th><th>주요 업종</th><th>주요 이탈사유</th></tr></thead>
      <tbody>
        ${audit.byProduct.map((p) => `
          <tr>
            <td><strong>${escHtml(p.product)}</strong></td>
            <td>${p.total}건</td>
            <td>${p.pricedCount}건 (${p.paidCount})</td>
            <td>${p.pricedCount ? `${fmtKrw(p.minPrice)} ~ <strong>${fmtKrw(p.medianPrice)}</strong> ~ ${fmtKrw(p.maxPrice)}` : '<span class="muted">단가 미언급</span>'}</td>
            <td>${p.recurringCount}건</td>
            <td class="muted">${escHtml(p.topIndustries || '-')}</td>
            <td class="muted">${escHtml(p.topDropReasons || '-')}</td>
          </tr>
        `).join('')}
      </tbody>
    `
    : '<tbody><tr><td class="muted">아직 수집된 크몽 대화가 없습니다. 크몽 메시지함에서 [🛡️ 안전 수집]을 먼저 실행해 주세요.</td></tr></tbody>';

  const topTbl = document.getElementById('viralTopTable');
  topTbl.innerHTML = audit.topImmediateList.length
    ? `
      <thead><tr><th>#</th><th>등급·SLA</th><th>고객</th><th>실제 바이럴 상품</th><th>실측 단가</th><th>반복주기</th><th>업종·이탈사유</th><th>실행</th></tr></thead>
      <tbody>
        ${audit.topImmediateList.map((t, idx) => `
          <tr>
            <td>${t.rank}</td>
            <td><span class="pill g-${escHtml(t.priority_grade)}">${escHtml(t.priority_grade)}급 · ${t.lead_score}점</span><br/><span class="pill seg">${escHtml(t.sla_label)}</span></td>
            <td><strong>${escHtml(t.nickname)}</strong><br/><span class="muted">${escHtml(t.customer_type)} · ${escHtml(t.stage)}</span></td>
            <td>${escHtml(t.viral_products)}</td>
            <td>${t.real_unit_price > 0 ? `<strong>${fmtKrw(t.real_unit_price)}</strong><br/><span class="muted">${escHtml(t.price_source)}</span>` : '<span class="muted">미언급</span>'}</td>
            <td>${escHtml(t.repeat_cycle)}</td>
            <td>${escHtml(t.industry)}<br/><span class="muted">${escHtml(t.drop_reason)}</span></td>
            <td>
              <a class="open-btn" href="${escHtml(t.inbox_url || '#')}" target="_blank" rel="noopener">열기</a>
              <button class="copy-btn viral-copy-script" data-idx="${idx}" style="margin-top:4px;">멘트복사</button>
            </td>
          </tr>
        `).join('')}
      </tbody>
    `
    : '<tbody><tr><td class="muted">즉시 발송 대상이 없습니다.</td></tr></tbody>';

  topTbl.querySelectorAll('.viral-copy-script').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      const t = audit.topImmediateList[Number(btn.dataset.idx)];
      if (!t) return;
      navigator.clipboard.writeText(t.custom_script || '').then(() => {
        const b = e.currentTarget;
        b.textContent = '복사됨!';
        setTimeout(() => { b.textContent = '멘트복사'; }, 1000);
      });
    });
  });

  document.getElementById('viralReportPreview').value = E().buildCtoAuditReport(audit, jobId);
  document.getElementById('viralCmdPreview').value = sync.cmdPreview;
}

document.getElementById('btnViralRefresh').addEventListener('click', renderViralAudit);
document.getElementById('viralJobId').addEventListener('change', renderViralAudit);

document.getElementById('btnViralCopy').addEventListener('click', (e) => {
  const txt = document.getElementById('viralReportPreview').value;
  navigator.clipboard.writeText(txt).then(() => {
    const b = e.currentTarget;
    b.textContent = '복사 완료!';
    setTimeout(() => { b.textContent = '📋 보고서 복사'; }, 1000);
  });
});

document.getElementById('btnViralSendCto').addEventListener('click', async () => {
  const out = document.getElementById('viralSendStatus');
  const chatId = (document.getElementById('viralCtoChatId').value || '8285810002').trim();
  const text = document.getElementById('viralReportPreview').value.trim();
  const st = await chrome.storage.local.get(TG_SETTINGS_KEY);
  const botToken = (st && st[TG_SETTINGS_KEY] && st[TG_SETTINGS_KEY].botToken) || document.getElementById('tgToken').value.trim();
  if (!botToken) {
    out.textContent = '⚠️ 먼저 [📨 텔레그램 리포트] 탭에서 Bot Token을 로컬 저장해 주세요.';
    out.style.color = '#b91c1c';
    return;
  }
  out.textContent = `📨 CTO(${chatId})께 실측 보고서 전송 중...`;
  out.style.color = '#475569';
  const res = await chrome.runtime.sendMessage({
    type: 'SEND_TELEGRAM_ONEWAY',
    botToken,
    chatId,
    text,
  });
  if (res && res.ok) {
    out.textContent = `✅ CTO(${chatId})께 텔레그램 보고 완료! (${res.sentChunks || 1}건 발송됨)`;
    out.style.color = '#166534';
  } else {
    out.textContent = `⚠️ ${(res && res.error) || '전송 실패'}`;
    out.style.color = '#b91c1c';
  }
});

document.getElementById('btnDownloadAuditJson').addEventListener('click', () => {
  if (!lastGimpoSync) renderViralAudit();
  if (lastGimpoSync) downloadBlob(lastGimpoSync.jsonText, 'kmong_real_audit.json', 'application/json;charset=utf-8;');
});

document.getElementById('btnDownloadSyncBat').addEventListener('click', () => {
  if (!lastGimpoSync) renderViralAudit();
  if (lastGimpoSync) downloadBlob(lastGimpoSync.batText, 'sync_to_gimpo.bat', 'application/x-msdos-program;charset=utf-8;');
});

document.getElementById('btnCopyViralCmd').addEventListener('click', (e) => {
  const txt = document.getElementById('viralCmdPreview').value;
  navigator.clipboard.writeText(txt).then(() => {
    const b = e.currentTarget;
    b.textContent = '복사됨!';
    setTimeout(() => { b.textContent = '명령어 복사'; }, 1000);
  });
});

const CLOUD_SYNC_KEY = 'kmong_cloud_sync';

function getCfInputs() {
  let url = (document.getElementById('cfUrl').value || '').trim().replace(/\/+$/, '');
  if (url && !/^https?:\/\//i.test(url)) url = `https://${url}`;
  return {
    url,
    pin: (document.getElementById('cfPin').value || '').trim(),
    autoSync: Boolean(document.getElementById('cfAutoSync').checked),
  };
}

document.getElementById('btnCfSave').addEventListener('click', async () => {
  const cfg = getCfInputs();
  const stEl = document.getElementById('cfStatus');
  if (!cfg.url || !cfg.pin) {
    stEl.textContent = '⚠️ Cloudflare URL과 접속 PIN을 모두 입력해 주세요.';
    stEl.style.color = '#b91c1c';
    return;
  }
  await chrome.storage.local.set({ [CLOUD_SYNC_KEY]: cfg });
  stEl.textContent = '✅ Cloudflare 온라인 동기화 설정이 저장되었습니다. (수집·수정 시 자동 동기화)';
  stEl.style.color = '#166534';
});

document.getElementById('btnCfTest').addEventListener('click', async () => {
  const cfg = getCfInputs();
  const stEl = document.getElementById('cfStatus');
  stEl.textContent = 'Cloudflare 서버 연결 테스트 중...';
  stEl.style.color = '#475569';
  const res = await chrome.runtime.sendMessage({ type: 'CLOUD_SYNC_TEST', ...cfg });
  if (res && res.ok) {
    stEl.textContent = `✅ 연결 성공! 클라우드 KV 저장 고객: ${res.count}방 (최근 동기화: ${res.savedAt || '-'})`;
    stEl.style.color = '#166534';
  } else {
    stEl.textContent = `⚠️ 연결 실패: ${(res && res.error) || 'URL/PIN을 확인해 주세요.'}`;
    stEl.style.color = '#b91c1c';
  }
});

document.getElementById('btnCfPush').addEventListener('click', async () => {
  const cfg = getCfInputs();
  const stEl = document.getElementById('cfStatus');
  stEl.textContent = '☁️ 클라우드 KV로 병합 동기화 중...';
  stEl.style.color = '#475569';
  const res = await chrome.runtime.sendMessage({ type: 'CLOUD_SYNC_PUSH', ...cfg });
  if (res && res.ok) {
    const st = await chrome.storage.local.get(STORAGE_KEY);
    if (st && st[STORAGE_KEY]) {
      allItems = st[STORAGE_KEY].items || [];
      savedAt = st[STORAGE_KEY].savedAt || '';
      renderQueue(); renderViralAudit(); renderAnalytics();
    }
    stEl.textContent = `✅ 클라우드 동기화 완료! 총 ${res.count}방 (${res.savedAt || ''})`;
    stEl.style.color = '#166534';
  } else {
    stEl.textContent = `⚠️ 동기화 실패: ${(res && res.error) || '오류'}`;
    stEl.style.color = '#b91c1c';
  }
});

document.getElementById('btnCfPull').addEventListener('click', async () => {
  const cfg = getCfInputs();
  const stEl = document.getElementById('cfStatus');
  stEl.textContent = '📥 클라우드 KV에서 최신 DB 가져오는 중...';
  stEl.style.color = '#475569';
  const res = await chrome.runtime.sendMessage({ type: 'CLOUD_SYNC_PULL', ...cfg });
  if (res && res.ok) {
    const st = await chrome.storage.local.get(STORAGE_KEY);
    if (st && st[STORAGE_KEY]) {
      allItems = st[STORAGE_KEY].items || [];
      savedAt = st[STORAGE_KEY].savedAt || '';
      renderQueue(); renderViralAudit(); renderAnalytics(); refreshTelegramPreview();
    }
    stEl.textContent = `✅ 클라우드에서 ${res.count}방 불러오기 완료!`;
    stEl.style.color = '#166534';
  } else {
    stEl.textContent = `⚠️ 불러오기 실패: ${(res && res.error) || '오류'}`;
    stEl.style.color = '#b91c1c';
  }
});

document.getElementById('btnCfOpen').addEventListener('click', () => {
  const cfg = getCfInputs();
  if (!cfg.url) {
    document.getElementById('cfStatus').textContent = '⚠️ 먼저 Cloudflare URL을 입력해 주세요.';
    return;
  }
  window.open(cfg.url, '_blank', 'noopener');
});

chrome.storage.local.get([STORAGE_KEY, GIG_DRAFT_KEY, TG_SETTINGS_KEY, CLOUD_SYNC_KEY]).then((st) => {
  if (st && st[STORAGE_KEY]) {
    allItems = st[STORAGE_KEY].items || [];
    savedAt = st[STORAGE_KEY].savedAt || '';
  }
  if (st && st[GIG_DRAFT_KEY]) {
    setGigFormValues(st[GIG_DRAFT_KEY]);
  }
  if (st && st[TG_SETTINGS_KEY]) {
    document.getElementById('tgToken').value = st[TG_SETTINGS_KEY].botToken || '';
    document.getElementById('tgChatId').value = st[TG_SETTINGS_KEY].chatId || '';
    if (st[TG_SETTINGS_KEY].botToken && st[TG_SETTINGS_KEY].chatId) {
      document.getElementById('tgStatus').textContent = '🔒 저장된 로컬 텔레그램 설정이 로드되었습니다.';
    }
  }
  if (st && st[CLOUD_SYNC_KEY]) {
    document.getElementById('cfUrl').value = st[CLOUD_SYNC_KEY].url || '';
    document.getElementById('cfPin').value = st[CLOUD_SYNC_KEY].pin || '';
    document.getElementById('cfAutoSync').checked = st[CLOUD_SYNC_KEY].autoSync !== false;
    if (st[CLOUD_SYNC_KEY].url) {
      document.getElementById('cfStatus').textContent = `☁️ 연결 대상: ${st[CLOUD_SYNC_KEY].url} (${st[CLOUD_SYNC_KEY].autoSync !== false ? '자동 동기화 켜짐' : '수동'})`;
    }
  }
  renderQueue();
  renderViralAudit();
  renderAnalytics();
  runQuoteCalc();
  refreshTelegramPreview();

  const hash = (location.hash || '').replace('#', '');
  if (['queue', 'viral', 'analytics', 'tools', 'audit', 'telegram'].includes(hash)) {
    switchView(hash);
  }
});
