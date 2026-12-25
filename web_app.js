(() => {
  const PIN_STORE_KEY = 'kmong_online_pin';
  const TG_LOCAL_KEY = 'kmong_online_tg_local';
  const STATUSES = ['미발송', '발송완료', '회신', '전환', '제외'];
  const E = () => window.KmongSimpleEngine;

  let activePin = '';
  let allItems = [];
  let savedAt = '';
  let currentFilter = 'ALL';
  let searchQuery = '';
  let lastViralAudit = null;
  let lastGimpoSync = null;

  const $ = (id) => document.getElementById(id);
  const escHtml = (s) => String(s == null ? '' : s)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  const fmtKrw = (n) => (n > 0 ? `${Math.round(n).toLocaleString('ko-KR')}원` : '0원(표본없음)');

  function toast(msg) {
    const el = $('toast');
    el.textContent = msg;
    el.classList.add('show');
    clearTimeout(el._t);
    el._t = setTimeout(() => el.classList.remove('show'), 2200);
  }

  async function apiFetch(path, options = {}) {
    const headers = { ...(options.headers || {}) };
    if (activePin) headers['X-CRM-Pin'] = activePin;
    if (options.body && !headers['Content-Type']) headers['Content-Type'] = 'application/json';
    const resp = await fetch(path, { ...options, headers });
    let data = null;
    try { data = await resp.json(); } catch (_) {}
    if (!resp.ok) {
      const err = new Error((data && data.error) || `HTTP ${resp.status}`);
      err.status = resp.status;
      err.code = data && data.code;
      throw err;
    }
    return data;
  }

  function hydrateAnalysis(it) {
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
    return allItems.map(hydrateAnalysis).filter((it) => it.analysis && it.analysis.priority_grade !== 'SKIP' && it.outreach_status !== '제외');
  }

  function slaClass(band, isOverdue) {
    if (band === 'REPLY_URGENT' || isOverdue) return 'sla-urgent';
    if (band === 'UPSELL_GOLD') return 'sla-upsell';
    if (band === 'HOT') return 'sla-hot';
    if (band === 'WARM') return 'sla-warm';
    return 'sla-cold';
  }

  async function loadCloudDb(showMsg = false) {
    const data = await apiFetch('/api/db', { method: 'GET' });
    allItems = Array.isArray(data.items) ? data.items : [];
    savedAt = data.savedAt || '';
    $('cloudBadge').textContent = `☁️ Cloudflare KV (${allItems.length}방)`;
    renderQueue();
    renderViralAudit();
    renderAnalytics();
    refreshTelegramPreview();
    if (showMsg) toast(`최신 DB 불러옴 (${allItems.length}방)`);
  }

  async function saveSingleItem(it) {
    try {
      const res = await apiFetch('/api/db', {
        method: 'POST',
        body: JSON.stringify({ action: 'update_item', item: it }),
      });
      savedAt = res.savedAt || savedAt;
      toast('클라우드에 저장됨 ✓');
    } catch (err) {
      toast(`저장 실패: ${err.message}`);
    }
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

    const slaRank = { REPLY_URGENT: 0, UPSELL_GOLD: 1, HOT: 2, WARM: 3, ACTIVE: 4, COLD: 5, NONE: 6 };
    filtered.sort((x, y) => {
      const rx = slaRank[x.analysis && x.analysis.sla_band] ?? 6;
      const ry = slaRank[y.analysis && y.analysis.sla_band] ?? 6;
      if (rx !== ry) return rx - ry;
      return ((y.analysis && y.analysis.lead_score) || 0) - ((x.analysis && x.analysis.lead_score) || 0);
    });

    const f = E() ? E().computeWinRates(allItems).funnel : { overdue48h: 0, upsellGold: 0, won: 0, winRate: 0 };
    $('meta').textContent = `표시 ${filtered.length}명 / 영업대상 ${actionable.length}명 · 🚨 48h경보 ${f.overdue48h}명 · 💎 업셀골든 ${f.upsellGold}명 · 전환 ${f.won}건 (${f.winRate}%) · 동기화: ${savedAt || '아직 없음'}`;

    const tbody = $('tbody');
    tbody.innerHTML = '';
    if (!filtered.length) {
      tbody.innerHTML = '<tr><td colspan="8" class="muted" style="padding:24px;text-align:center;">표시할 고객이 없습니다. 크롬 확장 프로그램에서 클라우드 동기화를 켜거나 상단 [📥 JSON 올리기]로 백업 파일을 올려주세요.</td></tr>';
      return;
    }

    filtered.forEach((it, idx) => {
      const a = it.analysis || {};
      const tr = document.createElement('tr');
      if (it.outreach_status && it.outreach_status !== '미발송') tr.className = 'sent';
      const opts = STATUSES.map((st) => `<option value="${st}" ${it.outreach_status === st ? 'selected' : ''}>${st}</option>`).join('');
      const greenHtml = (a.green_flags || []).map((g) => `<span class="flag-g">🟢 ${escHtml(g)}</span>`).join('');
      const redHtml = (a.red_flags || []).map((r) => `<span class="flag-r">🔴 ${escHtml(r)}</span>`).join('');

      tr.innerHTML = `
        <td>${idx + 1}</td>
        <td>
          <span class="pill g-${escHtml(a.priority_grade)}">${escHtml(a.priority_grade)}급</span>
          <span class="pill score-pill">${a.lead_score != null ? a.lead_score : '-'}점</span><br/>
          <span class="pill ${slaClass(a.sla_band, a.is_overdue_48h)}">${escHtml(a.sla_label || '일반')}</span>
        </td>
        <td><span class="pill seg">${escHtml(a.customer_type)}</span><br/><span class="muted">${escHtml(it.manual_stage || a.stage || '-')}</span></td>
        <td>
          <strong>${escHtml(it.nickname || it.inbox_group_id)}</strong><br/>
          <span class="muted">${escHtml(a.industry || '-')}</span>
          <input class="memo-in" type="text" placeholder="메모 입력..." value="${escHtml(it.memo || '')}" />
        </td>
        <td>
          <div>${greenHtml}${redHtml}</div>
          <div style="margin-top:4px;">${escHtml(a.mentioned_keywords_or_urls || '-')}</div>
          <div class="muted">예산: ${escHtml(a.estimated_budget || '미언급')}</div>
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
          e.currentTarget.textContent = '복사됨!';
          setTimeout(() => { e.currentTarget.textContent = '멘트 복사'; }, 1000);
        });
      });

      tr.querySelector('.status-sel').addEventListener('change', async (e) => {
        it.outreach_status = e.target.value;
        if (E()) {
          const sla = E().computeSlaBand({
            lastMsgAt: it.last_msg_at, lastSender: it.last_sender,
            stage: it.manual_stage || a.stage, customerType: a.customer_type, outreachStatus: it.outreach_status,
          });
          a.sla_band = sla.band; a.sla_label = sla.label; a.is_overdue_48h = sla.is_overdue_48h;
        }
        await saveSingleItem(it);
        renderQueue();
        renderAnalytics();
      });

      let mt = null;
      tr.querySelector('.memo-in').addEventListener('input', (e) => {
        clearTimeout(mt);
        mt = setTimeout(async () => {
          it.memo = e.target.value;
          await saveSingleItem(it);
        }, 600);
      });

      tbody.appendChild(tr);
    });
  }

  function renderViralAudit() {
    if (!E() || !E().buildRealViralAudit) return;
    const audit = E().buildRealViralAudit(allItems.map(hydrateAnalysis));
    lastViralAudit = audit;
    const jobId = ($('viralJobId').value || 'job_20261225_150053_6ad2a20d').trim();
    const sync = E().buildGimpoSyncScripts(audit, jobId);
    lastGimpoSync = sync;
    const s = audit.summary;

    $('viralKpiGrid').innerHTML = `
      <div class="kpi"><div class="kpi-lbl">📦 실측 수집 대화방</div><div class="kpi-val">${s.totalRooms}방</div><div class="kpi-sub">영업대상 ${s.actionableCount}명 · 비타깃 ${s.skipCount}명</div></div>
      <div class="kpi"><div class="kpi-lbl">💳 실측 단가 확인</div><div class="kpi-val" style="color:#2563eb;">${s.pricedLeadCount}명</div><div class="kpi-sub">결제 ${s.paidPriceCount} · 견적 ${s.quotedPriceCount} · 미언급 ${s.unpricedLeadCount}</div></div>
      <div class="kpi"><div class="kpi-lbl">📏 실측 중앙가</div><div class="kpi-val" style="font-size:20px;">${fmtKrw(s.empiricalMedianPrice)}</div><div class="kpi-sub">평균 ${fmtKrw(s.empiricalAvgPrice)}</div></div>
      <div class="kpi"><div class="kpi-lbl">🔁 반복 · 정기</div><div class="kpi-val" style="color:#16a34a;">${s.recurringLeadCount}명</div><div class="kpi-sub">월 정기 / 재주문 / 대행사</div></div>
    `;

    $('viralSimTable').innerHTML = `
      <thead><tr><th>시나리오</th><th>전환율 가정(기존/대행/이탈/단순)</th><th>예상성사</th><th>실측확인만 (1회 / 월반복 / 3개월)</th><th>표본중앙가확장 (1회 / 월반복 / 3개월)</th></tr></thead>
      <tbody>${audit.simulation.map((sc) => `
        <tr>
          <td><strong>${escHtml(sc.name)}</strong></td>
          <td class="muted">${Math.round(sc.rates.기존거래처 * 100)}% / ${Math.round(sc.rates.대행사 * 100)}% / ${Math.round(sc.rates.견적이탈 * 100)}% / ${Math.round(sc.rates.단순문의 * 100)}%</td>
          <td><strong>${sc.expectedDeals}건</strong></td>
          <td><strong>${fmtKrw(sc.strictOneTimeRevenue)}</strong><br/><span class="muted">월반복 +${fmtKrw(sc.strictMonthlyRecurring)} · 3개월 ${fmtKrw(sc.strict3MonthTotal)}</span></td>
          <td><strong style="color:#2563eb;">${fmtKrw(sc.extendedOneTimeRevenue)}</strong><br/><span class="muted">월반복 +${fmtKrw(sc.extendedMonthlyRecurring)} · 3개월 ${fmtKrw(sc.extended3MonthTotal)}</span></td>
        </tr>
      `).join('')}</tbody>
    `;

    $('viralProdTable').innerHTML = audit.byProduct.length
      ? `<thead><tr><th>실제 바이럴 상품명</th><th>문의</th><th>단가확인(결제)</th><th>최소~중앙~최대</th><th>반복</th><th>업종</th><th>이탈사유</th></tr></thead>
         <tbody>${audit.byProduct.map((p) => `<tr><td><strong>${escHtml(p.product)}</strong></td><td>${p.total}</td><td>${p.pricedCount}(${p.paidCount})</td><td>${p.pricedCount ? `${fmtKrw(p.minPrice)} ~ <strong>${fmtKrw(p.medianPrice)}</strong> ~ ${fmtKrw(p.maxPrice)}` : '-'}</td><td>${p.recurringCount}</td><td class="muted">${escHtml(p.topIndustries || '-')}</td><td class="muted">${escHtml(p.topDropReasons || '-')}</td></tr>`).join('')}</tbody>`
      : '<tbody><tr><td class="muted" style="padding:16px;">수집된 크몽 데이터가 없습니다.</td></tr></tbody>';

    $('viralTopTable').innerHTML = audit.topImmediateList.length
      ? `<thead><tr><th>#</th><th>등급·SLA</th><th>고객</th><th>바이럴 상품</th><th>실측 단가</th><th>반복</th><th>업종·이탈</th><th>실행</th></tr></thead>
         <tbody>${audit.topImmediateList.map((t, i) => `<tr><td>${t.rank}</td><td><span class="pill g-${escHtml(t.priority_grade)}">${escHtml(t.priority_grade)}급·${t.lead_score}점</span><br/><span class="pill seg">${escHtml(t.sla_label)}</span></td><td><strong>${escHtml(t.nickname)}</strong></td><td>${escHtml(t.viral_products)}</td><td>${t.real_unit_price > 0 ? `<strong>${fmtKrw(t.real_unit_price)}</strong><br/><span class="muted">${escHtml(t.price_source)}</span>` : '미언급'}</td><td>${escHtml(t.repeat_cycle)}</td><td>${escHtml(t.industry)}<br/><span class="muted">${escHtml(t.drop_reason)}</span></td><td><a class="open-btn" href="${escHtml(t.inbox_url || '#')}" target="_blank" rel="noopener">열기</a> <button class="copy-btn vcopy" data-i="${i}">복사</button></td></tr>`).join('')}</tbody>`
      : '<tbody><tr><td class="muted" style="padding:16px;">즉시 발송 대상이 없습니다.</td></tr></tbody>';

    $('viralTopTable').querySelectorAll('.vcopy').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        const t = audit.topImmediateList[Number(btn.dataset.i)];
        if (t) navigator.clipboard.writeText(t.custom_script || '').then(() => toast('멘트 복사됨!'));
      });
    });

    $('viralReportPreview').value = E().buildCtoAuditReport(audit, jobId);
    $('viralCmdPreview').value = sync.cmdPreview;
  }

  function renderAnalytics() {
    if (!E()) return;
    const { funnel, byIndustry, bySegment, topKeywords } = E().computeWinRates(allItems);
    $('kpiGrid').innerHTML = `
      <div class="kpi"><div class="kpi-lbl">🚨 48h 초과 · 미응답</div><div class="kpi-val" style="color:${funnel.overdue48h > 0 ? '#dc2626' : '#16a34a'};">${funnel.overdue48h}명</div></div>
      <div class="kpi"><div class="kpi-lbl">💎 납품직후 업셀</div><div class="kpi-val" style="color:#d97706;">${funnel.upsellGold}명</div></div>
      <div class="kpi"><div class="kpi-lbl">💬 회신율</div><div class="kpi-val">${funnel.replyRate}%</div><div class="kpi-sub">${funnel.replied}/${funnel.sent}</div></div>
      <div class="kpi"><div class="kpi-lbl">🏆 실제 수주율</div><div class="kpi-val" style="color:#2563eb;">${funnel.winRate}%</div><div class="kpi-sub">전환 ${funnel.won}건</div></div>
    `;
    const maxF = Math.max(funnel.total, 1);
    $('funnelBox').innerHTML = [
      ['전체 영업대상', funnel.total, '#334155'],
      ['발송완료', funnel.sent, '#2563eb'],
      ['고객 회신', funnel.replied, '#0284c7'],
      ['최종 전환', funnel.won, '#16a34a'],
    ].map(([l, c, col]) => `<div class="funnel-row"><div class="funnel-lbl">${l}</div><div class="funnel-bar-bg"><div class="funnel-bar" style="width:${Math.max(5, Math.round((c / maxF) * 100))}%;background:${col};">${c}명</div></div></div>`).join('');

    const tbl = (id, rows, h) => {
      $(id).innerHTML = rows.length
        ? `<thead><tr><th>${h}</th><th>전체</th><th>발송</th><th>회신</th><th>전환</th><th>수주율</th></tr></thead><tbody>${rows.map((r) => `<tr><td><strong>${escHtml(r.name)}</strong></td><td>${r.total}</td><td>${r.sent}</td><td>${r.replied}</td><td><strong>${r.won}</strong></td><td>${r.winRate}%</td></tr>`).join('')}</tbody>`
        : '<tbody><tr><td class="muted" style="padding:12px;">데이터 없음</td></tr></tbody>';
    };
    tbl('industryTable', byIndustry, '업종');
    tbl('segmentTable', bySegment, '세그먼트');
    $('keywordTable').innerHTML = topKeywords.length
      ? `<thead><tr><th>키워드</th><th>언급</th><th>전환</th><th>수주율</th></tr></thead><tbody>${topKeywords.map((k) => `<tr><td>${escHtml(k.keyword)}</td><td>${k.total}</td><td>${k.won}</td><td><strong>${k.winRate}%</strong></td></tr>`).join('')}</tbody>`
      : '<tbody><tr><td class="muted" style="padding:12px;">키워드 없음</td></tr></tbody>';
  }

  function runQuoteCalc() {
    if (!E()) return;
    const res = E().calcKmongQuote(Number($('calcNet').value) || 500000, { hours: Number($('calcHours').value) || 0, feeRate: $('calcFeePct').value });
    $('quoteResult').innerHTML = `
      <div><strong>제시 견적가:</strong> <span style="color:#2563eb;font-weight:800;">${fmtKrw(res.grossPrice)}</span> (수수료 약 ${res.effectiveFeePct}% / ${fmtKrw(res.feeAmount)})</div>
      <div style="margin:6px 0;">라이트 <strong>${fmtKrw(res.ladder.basic)}</strong> · 스탠다드 <strong>${fmtKrw(res.ladder.standard)}</strong> · 프리미엄 <strong>${fmtKrw(res.ladder.premium)}</strong></div>
      <pre class="script" style="max-width:none;">${escHtml(res.quoteText)}</pre>
      <button id="btnCopyQ" class="btn btn-green">3단 견적 복사</button>
    `;
    $('btnCopyQ').addEventListener('click', () => navigator.clipboard.writeText(res.quoteText).then(() => toast('견적 문구 복사됨!')));
  }

  function runPolicyLint(copySafe = false) {
    if (!E()) return;
    const inp = $('lintInput');
    const res = E().lintMessage(inp.value);
    if (!inp.value.trim()) { $('lintOutput').innerHTML = ''; return; }
    if (res.safe) {
      $('lintOutput').innerHTML = '<div class="lint-ok">✅ 정책 위반 표현 없음!</div>';
      if (copySafe) navigator.clipboard.writeText(inp.value).then(() => toast('복사됨!'));
      return;
    }
    $('lintOutput').innerHTML = res.issues.map((i) => `<div class="lint-issue"><strong>"${escHtml(i.matched)}"</strong> (${escHtml(i.label)}) → 추천: <strong>${escHtml(i.suggestion)}</strong></div>`).join('') + `<pre class="script" style="max-width:none;">${escHtml(res.sanitized)}</pre>`;
    if (copySafe) { inp.value = res.sanitized; navigator.clipboard.writeText(res.sanitized).then(() => toast('안전 치환 후 복사됨!')); }
  }

  function runGigAudit() {
    if (!E()) return;
    const r = E().auditGigListing({
      title: $('gigTitle').value, tags: $('gigTags').value, description: $('gigDesc').value,
      basicPrice: $('gigP1').value, standardPrice: $('gigP2').value, premiumPrice: $('gigP3').value,
      basicDesc: $('gigD1').value, standardDesc: $('gigD2').value, premiumDesc: $('gigD3').value,
      faq: $('gigFaq').value, requirements: $('gigReqs').value, imageCount: $('gigImgCnt').value, hasVideo: $('gigHasVideo').checked,
    });
    $('auditResult').innerHTML = `
      <div class="score-hero"><div class="score-num">${r.totalScore}<span style="font-size:15px;">/100</span></div><div><strong>${r.grade}등급</strong></div></div>
      ${r.breakdown.map((b) => `<div class="funnel-row"><div class="funnel-lbl">${escHtml(b.name)}</div><div class="funnel-bar-bg"><div class="funnel-bar" style="width:${Math.max(8, Math.round((b.score / b.max) * 100))}%;">${b.score}/${b.max}</div></div></div>`).join('')}
      ${r.fixes.map((f, i) => `<div class="fix-item"><strong>${i + 1}.</strong> ${escHtml(f)}</div>`).join('') || '<div class="lint-ok">감점 항목 없음!</div>'}
    `;
  }

  function refreshTelegramPreview() {
    if (!E()) return;
    $('tgPreview').value = E().buildTelegramDigest(allItems.map(hydrateAnalysis), { scope: $('tgScope').value || 'all', limit: 10 });
  }

  async function sendOnlineTelegram(text, overrideChatId) {
    const botToken = $('tgToken').value.trim();
    const chatId = (overrideChatId || $('tgChatId').value || '').trim();
    return apiFetch('/api/telegram', {
      method: 'POST',
      body: JSON.stringify({ botToken, chatId, text }),
    });
  }

  function downloadBlob(content, filename, mime) {
    const blob = new Blob([content], { type: mime });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url; a.download = filename; a.click();
    setTimeout(() => URL.revokeObjectURL(url), 10000);
  }

  function switchView(v) {
    document.querySelectorAll('.nav-tab').forEach((b) => b.classList.toggle('active', b.dataset.view === v));
    document.querySelectorAll('.view').forEach((el) => el.classList.toggle('active', el.id === `view-${v}`));
    if (v === 'viral') renderViralAudit();
    if (v === 'analytics') renderAnalytics();
    if (v === 'tools') runQuoteCalc();
    if (v === 'telegram') refreshTelegramPreview();
  }

  async function tryUnlock(pin, remember) {
    activePin = String(pin || '').trim();
    $('pinErr').textContent = '';
    $('btnUnlock').disabled = true;
    try {
      await loadCloudDb(false);
      if (remember) localStorage.setItem(PIN_STORE_KEY, activePin);
      else sessionStorage.setItem(PIN_STORE_KEY, activePin);
      $('pinGate').classList.add('hidden');
      $('appShell').classList.remove('hidden');
      runQuoteCalc();
    } catch (err) {
      activePin = '';
      localStorage.removeItem(PIN_STORE_KEY);
      sessionStorage.removeItem(PIN_STORE_KEY);
      $('pinErr').textContent = err.message || '인증 실패';
    } finally {
      $('btnUnlock').disabled = false;
    }
  }

  // Event wiring
  $('pinForm').addEventListener('submit', (e) => {
    e.preventDefault();
    tryUnlock($('pinInput').value, $('pinRemember').checked);
  });
  $('btnLock').addEventListener('click', () => {
    activePin = '';
    localStorage.removeItem(PIN_STORE_KEY);
    sessionStorage.removeItem(PIN_STORE_KEY);
    $('pinInput').value = '';
    $('appShell').classList.add('hidden');
    $('pinGate').classList.remove('hidden');
  });
  $('btnReload').addEventListener('click', () => loadCloudDb(true));

  $('fileImportJson').addEventListener('change', async (e) => {
    const file = e.target.files && e.target.files[0];
    if (!file) return;
    try {
      const parsed = JSON.parse(await file.text());
      const items = Array.isArray(parsed) ? parsed : (Array.isArray(parsed.items) ? parsed.items : []);
      if (!items.length) throw new Error('JSON 안에 items 배열이 없습니다.');
      const res = await apiFetch('/api/sync', {
        method: 'POST',
        body: JSON.stringify({ items, mode: 'merge', source: 'web-import' }),
      });
      allItems = res.items || [];
      savedAt = res.savedAt || '';
      $('cloudBadge').textContent = `☁️ Cloudflare KV (${allItems.length}방)`;
      renderQueue(); renderViralAudit(); renderAnalytics(); refreshTelegramPreview();
      toast(`JSON 병합 동기화 완료! (총 ${allItems.length}방)`);
    } catch (err) {
      toast(`JSON 가져오기 실패: ${err.message}`);
    }
    e.target.value = '';
  });

  document.querySelectorAll('.nav-tab').forEach((b) => b.addEventListener('click', () => switchView(b.dataset.view)));
  document.querySelectorAll('#filterTabs .tab').forEach((b) => b.addEventListener('click', () => {
    document.querySelectorAll('#filterTabs .tab').forEach((x) => x.classList.remove('active'));
    b.classList.add('active');
    currentFilter = b.dataset.filter;
    renderQueue();
  }));
  $('searchBox').addEventListener('input', (e) => { searchQuery = e.target.value || ''; renderQueue(); });
  $('viralJobId').addEventListener('change', renderViralAudit);
  $('btnViralCopy').addEventListener('click', () => navigator.clipboard.writeText($('viralReportPreview').value).then(() => toast('보고서 복사됨!')));
  $('btnViralSendCto').addEventListener('click', async () => {
    $('viralSendStatus').textContent = '전송 중...';
    try {
      const res = await sendOnlineTelegram($('viralReportPreview').value.trim(), $('viralCtoChatId').value.trim());
      $('viralSendStatus').textContent = `✅ CTO 보고 전송 완료! (${res.sentChunks || 1}건)`;
      $('viralSendStatus').style.color = '#166534';
    } catch (err) {
      $('viralSendStatus').textContent = `⚠️ ${err.message}`;
      $('viralSendStatus').style.color = '#b91c1c';
    }
  });
  $('btnDownloadAuditJson').addEventListener('click', () => { if (lastGimpoSync) downloadBlob(lastGimpoSync.jsonText, 'kmong_real_audit.json', 'application/json;charset=utf-8;'); });
  $('btnDownloadSyncBat').addEventListener('click', () => { if (lastGimpoSync) downloadBlob(lastGimpoSync.batText, 'sync_to_gimpo.bat', 'application/x-msdos-program;charset=utf-8;'); });

  $('btnCalcQuote').addEventListener('click', runQuoteCalc);
  $('btnRunLint').addEventListener('click', () => runPolicyLint(false));
  $('btnCopySafe').addEventListener('click', () => runPolicyLint(true));
  $('lintInput').addEventListener('input', () => runPolicyLint(false));
  $('btnRunAudit').addEventListener('click', runGigAudit);
  $('btnFillSample').addEventListener('click', () => {
    $('gigTitle').value = '병원·치과 네이버 플레이스 상위노출 30일 책임 관리 + 리포트';
    $('gigTags').value = '플레이스상위노출, 병원마케팅, 네이버SEO, 로컬광고, 치과마케팅';
    $('gigDesc').value = '매출로 이어지는 실전 네이버 플레이스 최적화 서비스입니다.\n\n• 1단계: 경쟁 병원 5곳 무료 진단\n• 2단계: 키워드·사진·소식 최적화\n• 3단계: 매주 순위 리포트 제공\n\n결제 전 크몽 메시지로 링크 1개 보내주시면 무료 진단해 드립니다!';
    $('gigP1').value = 150000; $('gigP2').value = 350000; $('gigP3').value = 650000;
    $('gigD1').value = '정밀 진단 + 핵심 세팅 1회'; $('gigD2').value = '세팅 + 30일 관리 + 리포트'; $('gigD3').value = '전담 집중 관리 + 블로그 연계';
    $('gigFaq').value = 'Q. 기간은? A. 3일 내 초기 세팅 완료.\nQ. 세금계산서? A. 크몽 안전결제 발행 가능.\nQ. 수정? A. 2회 무료.\nQ. 지방도 가능? A. 전국 동일 가능.';
    $('gigReqs').value = '플레이스 링크, 목표 키워드 3개, 경쟁 업체 1곳';
    $('gigImgCnt').value = 5; $('gigHasVideo').checked = true;
    runGigAudit();
  });

  $('tgScope').addEventListener('change', refreshTelegramPreview);
  $('btnTgRefresh').addEventListener('click', refreshTelegramPreview);
  $('btnTgSaveLocal').addEventListener('click', () => {
    localStorage.setItem(TG_LOCAL_KEY, JSON.stringify({ botToken: $('tgToken').value.trim(), chatId: $('tgChatId').value.trim() }));
    toast('이 기기에 텔레그램 설정 저장됨');
  });
  $('btnTgSendNow').addEventListener('click', async () => {
    $('tgSendStatus').textContent = '전송 중...';
    try {
      const res = await sendOnlineTelegram($('tgPreview').value.trim());
      $('tgSendStatus').textContent = `✅ 텔레그램 전송 완료! (${res.sentChunks || 1}건)`;
      $('tgSendStatus').style.color = '#166534';
    } catch (err) {
      $('tgSendStatus').textContent = `⚠️ ${err.message}`;
      $('tgSendStatus').style.color = '#b91c1c';
    }
  });

  $('btnCsv').addEventListener('click', () => {
    const rows = getActionable();
    const esc = (v) => `"${String(v == null ? '' : v).replace(/"/g, '""')}"`;
    const headers = ['우선순위', '점수', 'SLA', '세그먼트', '단계', '닉네임', '업종', '메모', '키워드/URL', '예산', '멘트', '링크', '상태'];
    const lines = [headers.map(esc).join(','), ...rows.map((it) => {
      const a = it.analysis || {};
      return [a.priority_grade, a.lead_score ?? '', a.sla_label || '', a.customer_type, it.manual_stage || a.stage, it.nickname, a.industry, it.memo || '', a.mentioned_keywords_or_urls, a.estimated_budget, a.custom_script, it.inbox_url, it.outreach_status || '미발송'].map(esc).join(',');
    })];
    downloadBlob('\uFEFF' + lines.join('\r\n'), `kmong_online_${new Date().toISOString().slice(0, 10).replace(/-/g, '')}.csv`, 'text/csv;charset=utf-8;');
  });
  $('btnTxt').addEventListener('click', () => {
    const txt = $('viralReportPreview').value || '';
    downloadBlob('\uFEFF' + txt, `kmong_report_${new Date().toISOString().slice(0, 10).replace(/-/g, '')}.txt`, 'text/plain;charset=utf-8;');
  });
  $('btnJson').addEventListener('click', () => {
    downloadBlob(JSON.stringify({ savedAt, count: allItems.length, items: allItems }, null, 2), `kmong_cloud_db_${new Date().toISOString().slice(0, 10).replace(/-/g, '')}.json`, 'application/json;charset=utf-8;');
  });

  // Boot: check Cloudflare /api/health and auto-unlock if PIN remembered
  (async () => {
    try {
      const savedTg = JSON.parse(localStorage.getItem(TG_LOCAL_KEY) || '{}');
      if (savedTg.botToken) $('tgToken').value = savedTg.botToken;
      if (savedTg.chatId) $('tgChatId').value = savedTg.chatId;
    } catch (_) {}

    try {
      const h = await fetch('/api/health').then((r) => r.json());
      const missing = [];
      if (!h.pinConfigured) missing.push('환경변수 DASHBOARD_PIN');
      if (!h.kvBound) missing.push('KV 바인딩 KMONG_KV');
      if (missing.length) {
        $('gateHealth').className = 'gate-status warn';
        $('gateHealth').innerHTML = `⚠️ Cloudflare Pages 초기 설정 필요:<br/><strong>${missing.join(', ')}</strong>을 설정 후 다시 배포해 주세요.`;
      } else {
        $('gateHealth').className = 'gate-status ok';
        $('gateHealth').textContent = `✅ Cloudflare KV + PIN 보안 정상 연결됨 (v${h.version})`;
      }
      if (h.telegramEnvConfigured) {
        $('tgEnvHint').textContent = '✅ Cloudflare 서버 환경변수(TELEGRAM_BOT_TOKEN/CHAT_ID)가 설정되어 있습니다.';
      }
    } catch {
      $('gateHealth').className = 'gate-status warn';
      $('gateHealth').textContent = '⚠️ Cloudflare Pages Functions(/api/health)에 연결할 수 없습니다. Cloudflare Pages로 배포해 접속해 주세요.';
    }

    const remembered = localStorage.getItem(PIN_STORE_KEY) || sessionStorage.getItem(PIN_STORE_KEY);
    if (remembered) {
      $('pinInput').value = remembered;
      tryUnlock(remembered, Boolean(localStorage.getItem(PIN_STORE_KEY)));
    }
  })();
})();
