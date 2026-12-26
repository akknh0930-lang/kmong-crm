(() => {
  const PIN_STORE_KEY = 'kmong_online_pin';
  const LOCAL_DB_KEY = 'kmong_online_local_db';
  const CF_EXTERNAL_KEY = 'kmong_online_cf_external';
  const TG_LOCAL_KEY = 'kmong_online_tg_local';
  const STATUSES = ['미발송', '발송완료', '회신', '전환', '제외'];
  const E = () => window.KmongSimpleEngine;

  // Modes: 'cloud' (Cloudflare KV API) | 'ext' (Chrome Extension bridge) | 'local' (Browser localStorage / JSON upload)
  let syncMode = 'local';
  let apiBase = ''; // '' means same-origin Cloudflare Pages Functions
  let activePin = '';
  let extBridgeReady = false;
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
    el._t = setTimeout(() => el.classList.remove('show'), 2400);
  }

  function updateModeBadge() {
    const b = $('modeBadge');
    if (syncMode === 'cloud') {
      b.textContent = `☁️ 클라우드 실시간 연결됨 (${allItems.length}명)`;
      b.style.background = '#064e3b';
      b.style.color = '#86efac';
      $('btnLock').classList.remove('hidden');
    } else if (syncMode === 'ext') {
      b.textContent = `🧩 크롬 확장 자동 연결됨 (${allItems.length}명)`;
      b.style.background = '#1e3a8a';
      b.style.color = '#bfdbfe';
      $('btnLock').classList.add('hidden');
    } else {
      b.textContent = `🌐 온라인 어드민 (${allItems.length}명 · 브라우저 저장)`;
      b.style.background = '#334155';
      b.style.color = '#e2e8f0';
      $('btnLock').classList.add('hidden');
    }
  }

  // Extension bridge RPC helper (talks to web_bridge.js on GitHub Pages / Cloudflare Pages)
  const pendingExtReqs = new Map();
  let reqSeq = 1;

  function callExtBridge(action, payload = null, timeoutMs = 1500) {
    return new Promise((resolve, reject) => {
      const reqId = `req_${reqSeq++}_${Date.now()}`;
      const timer = setTimeout(() => {
        pendingExtReqs.delete(reqId);
        reject(new Error('bridge_timeout'));
      }, timeoutMs);
      pendingExtReqs.set(reqId, (res) => {
        clearTimeout(timer);
        resolve(res);
      });
      window.postMessage({ __kmongWebReq: true, reqId, action, payload }, '*');
    });
  }

  window.addEventListener('message', (event) => {
    if (event.origin !== location.origin || !event.data) return;
    if (event.data.__kmongWebRes && event.data.reqId && pendingExtReqs.has(event.data.reqId)) {
      const cb = pendingExtReqs.get(event.data.reqId);
      pendingExtReqs.delete(event.data.reqId);
      cb(event.data);
      return;
    }
    if (event.data.__kmongExtBridgeReady) {
      const wasReady = extBridgeReady;
      extBridgeReady = true;
      if (syncMode !== 'cloud') {
        if (event.data.db && Array.isArray(event.data.db.items)) {
          syncMode = 'ext';
          allItems = event.data.db.items;
          savedAt = event.data.db.savedAt || '';
          renderAll();
        } else if (!wasReady || allItems.length === 0) {
          loadFromExtBridge(false);
        }
      }
      return;
    }
    if (event.data.__kmongExtDbUpdated && syncMode !== 'cloud' && event.data.db) {
      extBridgeReady = true;
      syncMode = 'ext';
      allItems = Array.isArray(event.data.db.items) ? event.data.db.items : [];
      savedAt = event.data.db.savedAt || '';
      renderAll();
    }
  });

  async function apiFetch(path, options = {}) {
    const headers = { ...(options.headers || {}) };
    if (activePin) headers['X-CRM-Pin'] = activePin;
    if (options.body && !headers['Content-Type']) headers['Content-Type'] = 'application/json';
    const fullUrl = `${apiBase}${path}`;
    const resp = await fetch(fullUrl, { ...options, headers });
    let data = null;
    try { data = await resp.json(); } catch (_) {}
    if (!resp.ok) {
      const err = new Error((data && data.error) || `HTTP ${resp.status}`);
      err.status = resp.status;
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

  function renderAll() {
    updateModeBadge();
    renderQueue();
    renderViralAudit();
    renderAnalytics();
    refreshTelegramPreview();
  }

  async function loadCloudDb(showMsg = false) {
    const data = await apiFetch('/api/db', { method: 'GET' });
    allItems = Array.isArray(data.items) ? data.items : [];
    savedAt = data.savedAt || '';
    syncMode = 'cloud';
    renderAll();
    if (showMsg) toast(`클라우드에서 최신 고객 ${allItems.length}명을 불러왔어요!`);
  }

  async function loadFromExtBridge(showMsg = false) {
    try {
      const res = await callExtBridge('GET_DB', null, 1200);
      if (res && res.ok && res.db) {
        extBridgeReady = true;
        syncMode = 'ext';
        allItems = Array.isArray(res.db.items) ? res.db.items : [];
        savedAt = res.db.savedAt || '';
        renderAll();
        if (showMsg) toast(`크롬 확장 프로그램에서 ${allItems.length}명을 가져왔어요!`);
        return true;
      }
    } catch (_) {}
    return false;
  }

  function loadLocalDb() {
    try {
      const saved = JSON.parse(localStorage.getItem(LOCAL_DB_KEY) || 'null');
      if (saved && Array.isArray(saved.items)) {
        allItems = saved.items;
        savedAt = saved.savedAt || '';
      }
    } catch (_) {}
    renderAll();
  }

  async function persistAllOrItem(changedItem = null) {
    savedAt = new Date().toLocaleString('ko-KR');
    if (syncMode === 'cloud') {
      try {
        if (changedItem) {
          const res = await apiFetch('/api/db', { method: 'POST', body: JSON.stringify({ action: 'update_item', item: changedItem }) });
          savedAt = res.savedAt || savedAt;
        } else {
          const res = await apiFetch('/api/sync', { method: 'POST', body: JSON.stringify({ items: allItems, mode: 'merge', source: 'web' }) });
          allItems = res.items || allItems;
          savedAt = res.savedAt || savedAt;
        }
        toast('클라우드에 자동 저장됐어요 ✓');
      } catch (err) {
        toast(`저장 오류: ${err.message}`);
      }
      return;
    }

    if (syncMode === 'ext' && extBridgeReady) {
      try {
        await callExtBridge('SET_DB', { savedAt, items: allItems }, 1500);
        toast('크롬 확장 프로그램에 자동 저장됐어요 ✓');
        return;
      } catch (_) {}
    }

    try {
      localStorage.setItem(LOCAL_DB_KEY, JSON.stringify({ savedAt, count: allItems.length, items: allItems }));
      toast('이 브라우저에 저장됐어요 ✓');
    } catch (_) {}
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
    $('meta').textContent = `지금 보이는 고객 ${filtered.length}명 / 전체 ${actionable.length}명 · 🚨 빨리 연락 ${f.overdue48h}명 · 🎁 단골 추가제안 ${f.upsellGold}명 · 🎉 결제 성공 ${f.won}건 (${f.winRate}%) · 최근 정리: ${savedAt || '아직 없음'}`;

    const tbody = $('tbody');
    tbody.innerHTML = '';
    if (!filtered.length) {
      const diagHtml = (syncMode === 'ext' || extBridgeReady)
        ? `
          <div style="font-size:14.5px;font-weight:800;color:#1e3a8a;margin-bottom:6px;">✅ 크롬 확장 프로그램(v3.1) 연결 완료 · 고객 쌓이길 기다리는 중이에요!</div>
          <div class="muted">
            1) <a href="https://kmong.com/inboxes?inbox_group_id=&partner_id=" target="_blank" style="color:#2563eb;font-weight:700;">크몽 메시지함 열기 ↗</a> — 열기만 해도 화면의 고객이 자동으로 여기에 실시간 쌓입니다!<br/>
            2) 전체 고객을 쭉 모으려면 크롬 오른쪽 위 확장 아이콘 → 파란 <strong>[🔄 끝까지 자동 모으기]</strong> 버튼을 눌러주세요.<br/>
            3) 먼저 연습해 보시려면 오른쪽 위 노란 <strong>[🎯 10초 연습 데이터]</strong>를 눌러보세요!
          </div>
        `
        : `
          <div style="font-size:14.5px;font-weight:800;color:#b91c1c;margin-bottom:6px;">⚠️ 아직 이 크롬 창에서 확장 프로그램(v3.1)과 연결되지 않았어요!</div>
          <div class="muted">
            <strong>가장 흔한 원인 2가지 (10초 해결):</strong><br/>
            ① <strong>다른 크롬 창(기본 브라우저)으로 열린 경우</strong>: <strong>크몽이 켜진 크롬 창</strong>으로 가서 오른쪽 위 확장 아이콘 → <strong>[🌐 온라인 어드민 열기]</strong>를 눌러 열어주세요!<br/>
            ② <strong>아직 업데이트 전인 경우</strong>: 설치 폴더의 <strong>자동업데이트.bat</strong> 실행 → <code>chrome://extensions</code> 새로고침(<code>↻</code>) → 이 화면 <strong>F5</strong><br/>
            <span style="color:#475569;">(지금 바로 화면만 체험하려면 위 <strong>[🎯 10초 연습 데이터]</strong> 클릭)</span>
          </div>
        `;
      tbody.innerHTML = `<tr><td colspan="8" style="padding:26px;text-align:center;line-height:1.85;">${diagHtml}</td></tr>`;
      return;
    }

    const statusLabels = (E() && E().STATUS_LABELS) || {};
    filtered.forEach((it, idx) => {
      const a = it.analysis || {};
      const exp = E() && E().explainLeadSimply ? E().explainLeadSimply(it) : null;
      const tr = document.createElement('tr');
      if (it.outreach_status && it.outreach_status !== '미발송') tr.className = 'sent';
      const opts = STATUSES.map((st) => `<option value="${st}" ${it.outreach_status === st ? 'selected' : ''}>${escHtml(statusLabels[st] || st)}</option>`).join('');
      const greenHtml = (exp ? exp.simpleGreens : (a.green_flags || [])).map((g) => `<span class="flag-g">${escHtml(g)}</span>`).join('');
      const redHtml = (exp ? exp.simpleReds : (a.red_flags || [])).map((r) => `<span class="flag-r">${escHtml(r)}</span>`).join('');

      tr.innerHTML = `
        <td>${idx + 1}</td>
        <td>
          <span class="pill g-${escHtml(a.priority_grade)}">${escHtml(exp ? exp.simpleGrade : `${a.priority_grade}급`)}</span><br/>
          <span class="pill ${slaClass(a.sla_band, a.is_overdue_48h)}">${escHtml(exp ? exp.simpleSla : (a.sla_label || '일반'))}</span>
          <span class="pill score-pill">${a.lead_score != null ? a.lead_score : '-'}점</span>
        </td>
        <td>
          <span class="pill seg">${escHtml(exp ? exp.simpleType : a.customer_type)}</span><br/>
          <span class="muted">단계: ${escHtml(it.manual_stage || a.stage || '-')}</span>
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
          <div class="why-tip"><strong>💡 왜 먼저 연락할까요?</strong> ${escHtml(exp ? exp.whyNow : (a.action_strategy || ''))}</div>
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
          e.currentTarget.textContent = '복사 완료! 크몽에 붙여넣으세요';
          setTimeout(() => { e.currentTarget.textContent = '📋 멘트 복사'; }, 1500);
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
        await persistAllOrItem(it);
        renderAll();
      });

      let mt = null;
      tr.querySelector('.memo-in').addEventListener('input', (e) => {
        clearTimeout(mt);
        mt = setTimeout(async () => {
          it.memo = e.target.value;
          await persistAllOrItem(it);
        }, 500);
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
      <div class="kpi"><div class="kpi-lbl">📦 살펴본 크몽 채팅방</div><div class="kpi-val">${s.totalRooms}개</div><div class="kpi-sub">연락할 고객 ${s.actionableCount}명 · 크몽알림 제외 ${s.skipCount}명</div></div>
      <div class="kpi"><div class="kpi-lbl">💳 금액이 나온 고객</div><div class="kpi-val" style="color:#2563eb;">${s.pricedLeadCount}명</div><div class="kpi-sub">실제 결제 ${s.paidPriceCount} · 견적 얘기 ${s.quotedPriceCount} · 금액 안 나옴 ${s.unpricedLeadCount}</div></div>
      <div class="kpi"><div class="kpi-lbl">📏 보통 1건당 금액(중앙가)</div><div class="kpi-val" style="font-size:20px;">${fmtKrw(s.empiricalMedianPrice)}</div><div class="kpi-sub">평균 ${fmtKrw(s.empiricalAvgPrice)}</div></div>
      <div class="kpi"><div class="kpi-lbl">🔁 매달 반복할 가능성</div><div class="kpi-val" style="color:#16a34a;">${s.recurringLeadCount}명</div><div class="kpi-sub">월 관리 / 재주문 / 대행사</div></div>
    `;

    const simpleScenarioNames = {
      conservative: '보수 (적게 팔렸을 때)',
      base: '기준 (보통 수준일 때)',
      aggressive: '공격 (잘 팔렸을 때)',
    };

    $('viralSimTable').innerHTML = `
      <thead><tr><th>시나리오</th><th>가정 결제율 (단골/대행사/견적고민/단순문의)</th><th>예상 결제 건수</th><th>대화 속 금액 확인된 고객만 (1회 / 매달 / 3개월)</th><th>전체 고객 확장 계산 (1회 / 매달 / 3개월)</th></tr></thead>
      <tbody>${audit.simulation.map((sc) => `
        <tr>
          <td><strong>${escHtml(simpleScenarioNames[sc.key] || sc.name)}</strong></td>
          <td class="muted">${Math.round(sc.rates.기존거래처 * 100)}% / ${Math.round(sc.rates.대행사 * 100)}% / ${Math.round(sc.rates.견적이탈 * 100)}% / ${Math.round(sc.rates.단순문의 * 100)}%</td>
          <td><strong>${sc.expectedDeals}건</strong></td>
          <td><strong>${fmtKrw(sc.strictOneTimeRevenue)}</strong><br/><span class="muted">매달 +${fmtKrw(sc.strictMonthlyRecurring)} · 3개월 ${fmtKrw(sc.strict3MonthTotal)}</span></td>
          <td><strong style="color:#2563eb;">${fmtKrw(sc.extendedOneTimeRevenue)}</strong><br/><span class="muted">매달 +${fmtKrw(sc.extendedMonthlyRecurring)} · 3개월 ${fmtKrw(sc.extended3MonthTotal)}</span></td>
        </tr>
      `).join('')}</tbody>
    `;

    $('viralProdTable').innerHTML = audit.byProduct.length
      ? `<thead><tr><th>실제 물어본 상품</th><th>문의 수</th><th>금액 확인(결제)</th><th>최저 ~ 보통 ~ 최고 금액</th><th>반복</th><th>많은 업종</th><th>안 산 이유</th></tr></thead>
         <tbody>${audit.byProduct.map((p) => `<tr><td><strong>${escHtml(p.product)}</strong></td><td>${p.total}명</td><td>${p.pricedCount}명(${p.paidCount})</td><td>${p.pricedCount ? `${fmtKrw(p.minPrice)} ~ <strong>${fmtKrw(p.medianPrice)}</strong> ~ ${fmtKrw(p.maxPrice)}` : '금액 미언급'}</td><td>${p.recurringCount}명</td><td class="muted">${escHtml(p.topIndustries || '-')}</td><td class="muted">${escHtml(p.topDropReasons || '-')}</td></tr>`).join('')}</tbody>`
      : '<tbody><tr><td class="muted" style="padding:16px;">아직 불러온 크몽 데이터가 없어요.</td></tr></tbody>';

    $('viralTopTable').innerHTML = audit.topImmediateList.length
      ? `<thead><tr><th>#</th><th>우선순위</th><th>고객</th><th>물어본 상품</th><th>실제 금액</th><th>반복 여부</th><th>업종 · 안 산 이유</th><th>바로 실행</th></tr></thead>
         <tbody>${audit.topImmediateList.map((t, i) => `<tr><td>${t.rank}</td><td><span class="pill g-${escHtml(t.priority_grade)}">${escHtml(t.priority_grade === 'S' ? '⭐1순위' : `${t.priority_grade}순위`)} · ${t.lead_score}점</span></td><td><strong>${escHtml(t.nickname)}</strong></td><td>${escHtml(t.viral_products)}</td><td>${t.real_unit_price > 0 ? `<strong>${fmtKrw(t.real_unit_price)}</strong><br/><span class="muted">${escHtml(t.price_source)}</span>` : '아직 안 물어봄'}</td><td>${escHtml(t.repeat_cycle)}</td><td>${escHtml(t.industry)}<br/><span class="muted">${escHtml(t.drop_reason)}</span></td><td><a class="open-btn" href="${escHtml(t.inbox_url || '#')}" target="_blank" rel="noopener">채팅</a> <button class="copy-btn vcopy" data-i="${i}">멘트복사</button></td></tr>`).join('')}</tbody>`
      : '<tbody><tr><td class="muted" style="padding:16px;">바로 연락할 대상이 없습니다.</td></tr></tbody>';

    $('viralTopTable').querySelectorAll('.vcopy').forEach((btn) => {
      btn.addEventListener('click', () => {
        const t = audit.topImmediateList[Number(btn.dataset.i)];
        if (t) navigator.clipboard.writeText(t.custom_script || '').then(() => toast('멘트 복사됨! 크몽에 붙여넣으세요'));
      });
    });

    $('viralReportPreview').value = E().buildCtoAuditReport(audit, jobId);
    $('viralCmdPreview').value = sync.cmdPreview;
  }

  function renderAnalytics() {
    if (!E()) return;
    const { funnel, byIndustry, bySegment, topKeywords } = E().computeWinRates(allItems);
    $('kpiGrid').innerHTML = `
      <div class="kpi"><div class="kpi-lbl">🚨 빨리 연락해야 할 고객</div><div class="kpi-val" style="color:${funnel.overdue48h > 0 ? '#dc2626' : '#16a34a'};">${funnel.overdue48h}명</div><div class="kpi-sub">답장이 늦었거나 2일 넘게 안 챙긴 분</div></div>
      <div class="kpi"><div class="kpi-lbl">🎁 작업 끝난 단골 (추가제안)</div><div class="kpi-val" style="color:#d97706;">${funnel.upsellGold}명</div><div class="kpi-sub">가장 쉽게 재결제 나오는 구간</div></div>
      <div class="kpi"><div class="kpi-lbl">💬 답장 온 비율</div><div class="kpi-val">${funnel.replyRate}%</div><div class="kpi-sub">보낸 ${funnel.sent}명 중 ${funnel.replied}명 답장</div></div>
      <div class="kpi"><div class="kpi-lbl">🎉 실제 결제 성공률</div><div class="kpi-val" style="color:#2563eb;">${funnel.winRate}%</div><div class="kpi-sub">결제 성공 총 ${funnel.won}건</div></div>
    `;
    const maxF = Math.max(funnel.total, 1);
    $('funnelBox').innerHTML = [
      ['1) 전체 연락할 고객', funnel.total, '#334155'],
      ['2) 내가 멘트 보냄', funnel.sent, '#2563eb'],
      ['3) 고객이 답장 줌', funnel.replied, '#0284c7'],
      ['4) 🎉 실제 결제 성공!', funnel.won, '#16a34a'],
    ].map(([l, c, col]) => `<div class="funnel-row"><div class="funnel-lbl">${l}</div><div class="funnel-bar-bg"><div class="funnel-bar" style="width:${Math.max(5, Math.round((c / maxF) * 100))}%;background:${col};">${c}명</div></div></div>`).join('');

    const tbl = (id, rows, h) => {
      $(id).innerHTML = rows.length
        ? `<thead><tr><th>${h}</th><th>전체</th><th>연락함</th><th>답장옴</th><th>결제성공</th><th>결제율</th></tr></thead><tbody>${rows.map((r) => `<tr><td><strong>${escHtml(r.name)}</strong></td><td>${r.total}</td><td>${r.sent}</td><td>${r.replied}</td><td><strong>${r.won}</strong></td><td><strong>${r.winRate}%</strong></td></tr>`).join('')}</tbody>`
        : '<tbody><tr><td class="muted" style="padding:12px;">아직 데이터가 없어요</td></tr></tbody>';
    };
    tbl('industryTable', byIndustry, '업종');
    tbl('segmentTable', bySegment, '고객 유형');
    $('keywordTable').innerHTML = topKeywords.length
      ? `<thead><tr><th>자주 나온 키워드</th><th>언급 수</th><th>결제성공</th><th>결제율</th></tr></thead><tbody>${topKeywords.map((k) => `<tr><td>${escHtml(k.keyword)}</td><td>${k.total}</td><td>${k.won}</td><td><strong>${k.winRate}%</strong></td></tr>`).join('')}</tbody>`
      : '<tbody><tr><td class="muted" style="padding:12px;">키워드 없음</td></tr></tbody>';
  }

  function runQuoteCalc() {
    if (!E()) return;
    const res = E().calcKmongQuote(Number($('calcNet').value) || 500000, { hours: Number($('calcHours').value) || 0, feeRate: $('calcFeePct').value });
    $('quoteResult').innerHTML = `
      <div><strong>크몽에 부를 금액:</strong> <span style="color:#2563eb;font-weight:800;">${fmtKrw(res.grossPrice)}</span> (크몽 수수료 약 ${res.effectiveFeePct}% / ${fmtKrw(res.feeAmount)})</div>
      <div style="margin:6px 0;">• 저렴(라이트): <strong>${fmtKrw(res.ladder.basic)}</strong> · ⭐ 추천(스탠다드): <strong>${fmtKrw(res.ladder.standard)}</strong> · 고급(프리미엄): <strong>${fmtKrw(res.ladder.premium)}</strong></div>
      <pre class="script" style="max-width:none;">${escHtml(res.quoteText)}</pre>
      <button id="btnCopyQ" class="btn btn-green">📋 3단계 견적 문구 복사</button>
    `;
    $('btnCopyQ').addEventListener('click', () => navigator.clipboard.writeText(res.quoteText).then(() => toast('견적 문구 복사됨! 크몽 채팅창에 붙여넣으세요')));
  }

  function runPolicyLint(copySafe = false) {
    if (!E()) return;
    const inp = $('lintInput');
    const res = E().lintMessage(inp.value);
    if (!inp.value.trim()) { $('lintOutput').innerHTML = ''; return; }
    if (res.safe) {
      $('lintOutput').innerHTML = '<div class="lint-ok">✅ 위험한 단어가 없어요! 안심하고 크몽에 보내셔도 됩니다.</div>';
      if (copySafe) navigator.clipboard.writeText(inp.value).then(() => toast('복사 완료!'));
      return;
    }
    $('lintOutput').innerHTML = res.issues.map((i) => `<div class="lint-issue"><strong>🚨 "${escHtml(i.matched)}"</strong> (${escHtml(i.label)}) — ${escHtml(i.reason)}<br/>👉 이렇게 바꾸세요: <strong>${escHtml(i.suggestion)}</strong></div>`).join('') + `<pre class="script" style="max-width:none;">${escHtml(res.sanitized)}</pre>`;
    if (copySafe) { inp.value = res.sanitized; navigator.clipboard.writeText(res.sanitized).then(() => toast('안전한 말로 바꾸고 복사했어요!')); }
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
      <div class="score-hero"><div class="score-num">${r.totalScore}<span style="font-size:15px;">/100</span></div><div><strong>${r.grade}등급</strong><div style="font-size:11.5px;color:#cbd5e1;margin-top:3px;">${r.totalScore >= 85 ? '아주 잘 쓰셨어요!' : '아래 고칠 부분만 채우면 문의가 훨씬 늘어나요.'}</div></div></div>
      ${r.breakdown.map((b) => `<div class="funnel-row"><div class="funnel-lbl">${escHtml(b.name)}</div><div class="funnel-bar-bg"><div class="funnel-bar" style="width:${Math.max(8, Math.round((b.score / b.max) * 100))}%;">${b.score}/${b.max}</div></div></div>`).join('')}
      ${r.fixes.map((f, i) => `<div class="fix-item"><strong>${i + 1}.</strong> ${escHtml(f)}</div>`).join('') || '<div class="lint-ok">🎉 고칠 곳이 하나도 없어요!</div>'}
    `;
  }

  function refreshTelegramPreview() {
    if (!E()) return;
    $('tgPreview').value = E().buildTelegramDigest(allItems.map(hydrateAnalysis), { scope: $('tgScope').value || 'all', limit: 10 });
  }

  async function sendOnlineTelegram(text, overrideChatId) {
    const botToken = $('tgToken').value.trim();
    const chatId = (overrideChatId || $('tgChatId').value || '').trim();
    if (syncMode === 'cloud') {
      return apiFetch('/api/telegram', {
        method: 'POST',
        body: JSON.stringify({ botToken, chatId, text }),
      });
    }
    // Direct browser one-way sendMessage when running on GitHub Pages without Cloudflare backend
    if (!E() || !E().sendTelegramMessage) throw new Error('엔진 로드 오류');
    const res = await E().sendTelegramMessage({ botToken, chatId, text });
    if (!res.ok) throw new Error(res.error || '전송 실패');
    return res;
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

  async function tryUnlockCloud(pin, remember) {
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
      $('pinErr').textContent = err.message || '비밀번호가 맞지 않아요.';
    } finally {
      $('btnUnlock').disabled = false;
    }
  }

  // Event wiring
  $('pinForm').addEventListener('submit', (e) => {
    e.preventDefault();
    tryUnlockCloud($('pinInput').value, $('pinRemember').checked);
  });
  $('btnLock').addEventListener('click', () => {
    activePin = '';
    localStorage.removeItem(PIN_STORE_KEY);
    sessionStorage.removeItem(PIN_STORE_KEY);
    $('pinInput').value = '';
    $('appShell').classList.add('hidden');
    $('pinGate').classList.remove('hidden');
  });

  $('btnDemo').addEventListener('click', async () => {
    if (!E() || !E().getSamplePracticeItems) return;
    const demos = E().getSamplePracticeItems();
    const existingIds = new Set(allItems.map((x) => x.inbox_group_id));
    let added = 0;
    for (const d of demos) {
      if (!existingIds.has(d.inbox_group_id)) { allItems.unshift(d); added += 1; }
    }
    savedAt = new Date().toLocaleString('ko-KR');
    renderAll();
    toast(added ? `🎯 신입사원 연습 고객 ${added}명을 불러왔어요! 마음껏 눌러보세요.` : '연습 데이터가 이미 들어있어요!');
  });

  $('btnReload').addEventListener('click', async () => {
    if (syncMode === 'cloud') await loadCloudDb(true);
    else if (await loadFromExtBridge(true)) return;
    else { loadLocalDb(); toast('화면을 새로고침했어요!'); }
  });

  $('fileImportJson').addEventListener('change', async (e) => {
    const file = e.target.files && e.target.files[0];
    if (!file) return;
    try {
      const parsed = JSON.parse(await file.text());
      const items = Array.isArray(parsed) ? parsed : (Array.isArray(parsed.items) ? parsed.items : []);
      if (!items.length) throw new Error('JSON 안에 고객 목록(items)이 없어요.');
      const map = new Map(allItems.map((it) => [String(it.inbox_group_id), it]));
      for (const it of items) { if (it && it.inbox_group_id) map.set(String(it.inbox_group_id), it); }
      allItems = Array.from(map.values());
      await persistAllOrItem(null);
      renderAll();
      toast(`백업 파일 불러오기 완료! (총 ${allItems.length}명)`);
    } catch (err) {
      toast(`불러오기 실패: ${err.message}`);
    }
    e.target.value = '';
  });

  $('btnConnectCf').addEventListener('click', async () => {
    let url = ($('cfApiBase').value || '').trim().replace(/\/+$/, '');
    const pin = ($('cfApiPin').value || '').trim();
    if (!url || !pin) { $('cfConnStatus').textContent = '⚠️ 주소와 비밀번호(PIN)를 둘 다 넣어주세요.'; return; }
    if (!/^https?:\/\//i.test(url)) url = `https://${url}`;
    apiBase = url;
    activePin = pin;
    $('cfConnStatus').textContent = '클라우드 서버 연결 중...';
    try {
      await loadCloudDb(true);
      localStorage.setItem(CF_EXTERNAL_KEY, JSON.stringify({ url, pin }));
      $('cfConnStatus').textContent = `✅ 연결 완료! (${url})`;
      $('cfConnStatus').style.color = '#166534';
    } catch (err) {
      apiBase = ''; activePin = '';
      $('cfConnStatus').textContent = `⚠️ 연결 실패: ${err.message}`;
      $('cfConnStatus').style.color = '#b91c1c';
    }
  });

  $('btnClearCf').addEventListener('click', () => {
    localStorage.removeItem(CF_EXTERNAL_KEY);
    apiBase = ''; activePin = ''; syncMode = extBridgeReady ? 'ext' : 'local';
    $('cfApiBase').value = ''; $('cfApiPin').value = '';
    $('cfConnStatus').textContent = '클라우드 서버 연결을 해제했습니다.';
    updateModeBadge();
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
  $('btnViralCopy').addEventListener('click', () => navigator.clipboard.writeText($('viralReportPreview').value).then(() => toast('보고서 복사 완료!')));
  $('btnViralSendCto').addEventListener('click', async () => {
    $('viralSendStatus').textContent = '전송 중...';
    try {
      const res = await sendOnlineTelegram($('viralReportPreview').value.trim(), $('viralCtoChatId').value.trim());
      $('viralSendStatus').textContent = `✅ 텔레그램 보고 전송 완료! (${res.sentChunks || 1}건)`;
      $('viralSendStatus').style.color = '#166534';
    } catch (err) {
      $('viralSendStatus').textContent = `⚠️ ${err.message} (6번 탭에서 Bot Token을 먼저 넣어주세요!)`;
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
    toast('이 기기에 텔레그램 설정이 저장됐어요 ✓');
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
    const headers = ['우선순위', '점수', '지금상태', '고객유형', '단계', '고객이름', '업종', '메모', '관심키워드', '예산', '추천멘트', '채팅링크', '연락결과'];
    const lines = [headers.map(esc).join(','), ...rows.map((it) => {
      const a = it.analysis || {};
      return [a.priority_grade, a.lead_score ?? '', a.sla_label || '', a.customer_type, it.manual_stage || a.stage, it.nickname, a.industry, it.memo || '', a.mentioned_keywords_or_urls, a.estimated_budget, a.custom_script, it.inbox_url, it.outreach_status || '미발송'].map(esc).join(',');
    })];
    downloadBlob('\uFEFF' + lines.join('\r\n'), `kmong_online_${new Date().toISOString().slice(0, 10).replace(/-/g, '')}.csv`, 'text/csv;charset=utf-8;');
  });
  $('btnJson').addEventListener('click', () => {
    downloadBlob(JSON.stringify({ savedAt, count: allItems.length, items: allItems }, null, 2), `kmong_cloud_db_${new Date().toISOString().slice(0, 10).replace(/-/g, '')}.json`, 'application/json;charset=utf-8;');
  });

  // Smart Dual-Mode Boot:
  // 1) Check if running on Cloudflare Pages (same-origin /api/health returns JSON with ok:true)
  // 2) Else check external saved Cloudflare URL
  // 3) Else open immediately in Live Online Admin mode (auto-connecting to Chrome Extension bridge or localStorage!)
  (async () => {
    try {
      const savedTg = JSON.parse(localStorage.getItem(TG_LOCAL_KEY) || '{}');
      if (savedTg.botToken) $('tgToken').value = savedTg.botToken;
      if (savedTg.chatId) $('tgChatId').value = savedTg.chatId;
    } catch (_) {}

    let hasSameOriginCloud = false;
    try {
      const resp = await fetch('./api/health', { cache: 'no-store' });
      const ct = resp.headers.get('content-type') || '';
      if (resp.ok && ct.includes('application/json')) {
        const h = await resp.json();
        if (h && h.service === 'kmong-crm-online') {
          hasSameOriginCloud = true;
          apiBase = '';
          $('appShell').classList.add('hidden');
          $('pinGate').classList.remove('hidden');
          const missing = [];
          if (!h.pinConfigured) missing.push('환경변수 DASHBOARD_PIN');
          if (!h.kvBound) missing.push('KV 바인딩 KMONG_KV');
          if (missing.length) {
            $('gateHealth').className = 'gate-status warn';
            $('gateHealth').innerHTML = `⚠️ Cloudflare 설정 필요: <strong>${missing.join(', ')}</strong>`;
          } else {
            $('gateHealth').className = 'gate-status ok';
            $('gateHealth').textContent = `✅ Cloudflare 온라인 서버 연결 완료 (v${h.version})`;
          }
          if (h.telegramEnvConfigured) {
            $('tgEnvHint').textContent = '✅ Cloudflare 서버에 텔레그램 키가 이미 설정되어 있어요.';
          }
          const remembered = localStorage.getItem(PIN_STORE_KEY) || sessionStorage.getItem(PIN_STORE_KEY);
          if (remembered) {
            $('pinInput').value = remembered;
            tryUnlockCloud(remembered, Boolean(localStorage.getItem(PIN_STORE_KEY)));
          }
          return;
        }
      }
    } catch (_) {}

    if (!hasSameOriginCloud) {
      // Check saved external Cloudflare Pages URL
      try {
        const extCf = JSON.parse(localStorage.getItem(CF_EXTERNAL_KEY) || 'null');
        if (extCf && extCf.url && extCf.pin) {
          $('cfApiBase').value = extCf.url;
          $('cfApiPin').value = extCf.pin;
          apiBase = extCf.url;
          activePin = extCf.pin;
          await loadCloudDb(false);
          runQuoteCalc();
          return;
        }
      } catch (_) {
        apiBase = ''; activePin = '';
      }

      // Live Online Admin (GitHub Pages) — try Chrome Extension bridge first, fallback to browser localStorage
      runQuoteCalc();
      const gotExt = await loadFromExtBridge(false);
      if (!gotExt) {
        loadLocalDb();
        setTimeout(() => {
          if (syncMode !== 'cloud' && !extBridgeReady) loadFromExtBridge(false);
        }, 1500);
      }
    }
  })();
})();
