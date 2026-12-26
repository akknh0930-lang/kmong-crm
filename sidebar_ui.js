(() => {
  if (window.__KMONG_CRM_SIDEBAR_V2__) return;
  window.__KMONG_CRM_SIDEBAR_V2__ = true;

  const STORAGE_KEY = 'kmong_simple_crm_db';
  const STAGES = ['신규문의', '견적제시', '협의중', '진행중', '납품완료', '견적이탈', '장기휴면'];
  const STATUSES = ['미발송', '발송완료', '회신', '전환', '제외'];

  const isInboxPage = () => /\/inboxes/i.test(location.pathname || '');
  const E = () => window.KmongSimpleEngine;
  const clean = (v) => (v == null ? '' : String(v).replace(/\s+/g, ' ').trim());

  let hostEl = null;
  let shadow = null;
  let isOpen = false;
  let activeKey = '';
  let cachedItems = [];
  let cachedSavedAt = '';
  let activeInputEl = null;

  const parseUrlIds = () => {
    try {
      const u = new URL(location.href);
      return {
        ig: clean(u.searchParams.get('inbox_group_id') || u.searchParams.get('inboxGroupId')),
        pid: clean(u.searchParams.get('partner_id') || u.searchParams.get('partnerId')),
      };
    } catch {
      return { ig: '', pid: '' };
    }
  };

  const loadDb = async () => {
    try {
      const st = await chrome.storage.local.get(STORAGE_KEY);
      const data = st && st[STORAGE_KEY];
      cachedItems = (data && Array.isArray(data.items)) ? data.items : [];
      cachedSavedAt = (data && data.savedAt) || '';
    } catch {
      cachedItems = [];
    }
  };

  const saveDb = async () => {
    const payload = {
      savedAt: new Date().toLocaleString('ko-KR'),
      count: cachedItems.length,
      items: cachedItems,
    };
    try {
      await chrome.storage.local.set({ [STORAGE_KEY]: payload });
      chrome.runtime.sendMessage({ type: 'REFRESH_BADGE' }).catch(() => {});
    } catch (_) {}
  };

  const findActiveRecord = () => {
    const { ig, pid } = parseUrlIds();
    if (!ig && !pid) return null;
    return cachedItems.find((it) =>
      (ig && String(it.inbox_group_id) === ig) ||
      (pid && String(it.partner_id) === pid)
    ) || null;
  };

  const findChatInput = () => {
    if (activeInputEl && document.contains(activeInputEl)) return activeInputEl;
    const candidates = Array.from(document.querySelectorAll('textarea, [contenteditable="true"]'))
      .filter((el) => {
        const r = el.getBoundingClientRect();
        return r.width > 160 && r.height > 20 && r.left > window.innerWidth * 0.15;
      });
    return candidates[candidates.length - 1] || null;
  };

  const insertIntoChat = async (text) => {
    const el = findChatInput();
    if (el) {
      el.focus();
      if (el.tagName === 'TEXTAREA' || el.tagName === 'INPUT') {
        const setter = Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, 'value')?.set;
        if (setter) setter.call(el, text);
        else el.value = text;
        el.dispatchEvent(new Event('input', { bubbles: true }));
        el.dispatchEvent(new Event('change', { bubbles: true }));
      } else {
        el.textContent = text;
        el.dispatchEvent(new InputEvent('input', { bubbles: true, data: text }));
      }
      showToast('채팅 입력창에 바로 넣었습니다!');
      checkInputPolicy(el);
      return true;
    }
    try {
      await navigator.clipboard.writeText(text);
      showToast('클립보드에 복사했습니다! (Ctrl+V)');
    } catch {
      showToast('복사 실패 — 텍스트를 직접 선택해 주세요.');
    }
    return false;
  };

  const esc = (s) => String(s == null ? '' : s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');

  const showToast = (msg) => {
    if (!shadow) return;
    const t = shadow.getElementById('crmToast');
    if (!t) return;
    t.textContent = msg;
    t.classList.add('show');
    clearTimeout(t._timer);
    t._timer = setTimeout(() => t.classList.remove('show'), 2200);
  };

  const mountUi = () => {
    if (hostEl || !isInboxPage()) return;
    hostEl = document.createElement('div');
    hostEl.id = 'kmong-crm-v2-host';
    hostEl.style.cssText = 'position:fixed;top:0;right:0;z-index:2147483640;pointer-events:none;font-family:"Malgun Gothic",-apple-system,sans-serif;';
    shadow = hostEl.attachShadow({ mode: 'open' });

    shadow.innerHTML = `
      <style>
        * { box-sizing: border-box; font-family: "Malgun Gothic", -apple-system, sans-serif; }
        .toggle-btn {
          pointer-events: auto;
          position: fixed;
          right: 0;
          top: 46%;
          transform: translateY(-50%);
          background: #0f172a;
          color: #fff;
          border: 1px solid #334155;
          border-right: none;
          border-radius: 10px 0 0 10px;
          padding: 12px 9px;
          cursor: pointer;
          font-weight: 700;
          font-size: 12px;
          writing-mode: vertical-rl;
          letter-spacing: 1px;
          box-shadow: -3px 4px 14px rgba(15,23,42,.25);
          display: flex;
          align-items: center;
          gap: 6px;
        }
        .toggle-btn:hover { background: #1e293b; }
        .badge-dot {
          background: #dc2626;
          color: #fff;
          font-size: 10px;
          padding: 2px 4px;
          border-radius: 99px;
          writing-mode: horizontal-tb;
        }
        .panel {
          pointer-events: auto;
          position: fixed;
          top: 56px;
          right: 12px;
          width: 330px;
          max-height: calc(100vh - 76px);
          background: #f8fafc;
          border: 1px solid #cbd5e1;
          border-radius: 12px;
          box-shadow: 0 12px 32px rgba(15,23,42,.22);
          display: none;
          flex-direction: column;
          overflow: hidden;
          color: #0f172a;
          font-size: 12px;
        }
        .panel.open { display: flex; }
        .hdr {
          background: #0f172a;
          color: #fff;
          padding: 10px 12px;
          display: flex;
          justify-content: space-between;
          align-items: center;
        }
        .hdr h2 { margin: 0; font-size: 13.5px; }
        .hdr-sub { font-size: 10.5px; color: #93c5fd; margin-top: 2px; }
        .close-btn {
          background: #1e293b;
          color: #cbd5e1;
          border: none;
          border-radius: 6px;
          padding: 4px 8px;
          cursor: pointer;
          font-size: 12px;
        }
        .body {
          padding: 10px;
          overflow-y: auto;
          display: flex;
          flex-direction: column;
          gap: 9px;
        }
        .card {
          background: #fff;
          border: 1px solid #e2e8f0;
          border-radius: 9px;
          padding: 9px;
        }
        .card-title {
          font-weight: 700;
          font-size: 11.5px;
          color: #334155;
          margin-bottom: 6px;
          display: flex;
          justify-content: space-between;
          align-items: center;
        }
        .row { display: flex; gap: 6px; align-items: center; flex-wrap: wrap; }
        .pill {
          display: inline-block;
          padding: 2px 7px;
          border-radius: 99px;
          font-size: 10.5px;
          font-weight: 700;
        }
        .p-red { background: #fee2e2; color: #b91c1c; }
        .p-gold { background: #fef3c7; color: #92400e; }
        .p-blue { background: #dbeafe; color: #1d4ed8; }
        .p-green { background: #dcfce7; color: #166534; }
        .p-gray { background: #e2e8f0; color: #475569; }
        .flag-g { background: #ecfdf5; color: #047857; border: 1px solid #a7f3d0; padding: 2px 6px; border-radius: 6px; font-size: 10.5px; }
        .flag-r { background: #fef2f2; color: #b91c1c; border: 1px solid #fecaca; padding: 2px 6px; border-radius: 6px; font-size: 10.5px; }
        select, input, textarea {
          width: 100%;
          border: 1px solid #cbd5e1;
          border-radius: 6px;
          padding: 6px 8px;
          font-size: 12px;
          background: #fff;
          color: #0f172a;
        }
        textarea { resize: vertical; min-height: 54px; line-height: 1.4; }
        .grid2 { display: grid; grid-template-columns: 1fr 1fr; gap: 6px; }
        .btn {
          border: none;
          border-radius: 7px;
          padding: 6px 9px;
          font-size: 11.5px;
          font-weight: 700;
          cursor: pointer;
        }
        .btn-blue { background: #2563eb; color: #fff; }
        .btn-dark { background: #1e293b; color: #fff; }
        .btn-green { background: #16a34a; color: #fff; }
        .btn-soft { background: #eff6ff; color: #1d4ed8; border: 1px solid #bfdbfe; text-align: left; }
        .btn-soft:hover { background: #dbeafe; }
        .tpl-list { display: flex; flex-direction: column; gap: 5px; }
        .quote-res {
          margin-top: 6px;
          background: #f8fafc;
          border: 1px solid #e2e8f0;
          border-radius: 6px;
          padding: 7px;
          font-size: 11px;
          line-height: 1.5;
        }
        .muted { color: #64748b; font-size: 11px; }
        .lint-bar {
          pointer-events: auto;
          position: fixed;
          right: 14px;
          bottom: 14px;
          width: 340px;
          background: #fef2f2;
          border: 2px solid #ef4444;
          border-radius: 10px;
          padding: 9px 11px;
          box-shadow: 0 8px 24px rgba(185,28,28,.25);
          display: none;
          z-index: 2147483645;
          color: #7f1d1d;
          font-size: 11.5px;
        }
        .lint-bar.show { display: block; }
        .lint-title { font-weight: 800; margin-bottom: 4px; display: flex; justify-content: space-between; }
        .toast {
          pointer-events: none;
          position: fixed;
          right: 20px;
          bottom: 20px;
          background: #0f172a;
          color: #fff;
          padding: 8px 14px;
          border-radius: 8px;
          font-size: 12px;
          font-weight: 700;
          opacity: 0;
          transition: opacity .2s;
          z-index: 2147483646;
        }
        .toast.show { opacity: 1; }
      </style>

      <button id="crmToggle" class="toggle-btn" title="크몽 영업 도우미 열기/닫기">
        <span>도우미</span>
        <span id="toggleBadge" class="badge-dot" style="display:none;">0</span>
      </button>

      <aside id="crmPanel" class="panel">
        <div class="hdr">
          <div>
            <h2>🧑‍🏫 크몽 영업 도우미 v3.1.1</h2>
            <div id="hdrSub" class="hdr-sub">현재 채팅 고객을 자동으로 분석해 드려요</div>
          </div>
          <button id="crmClose" class="close-btn">닫기 ✕</button>
        </div>
        <div id="crmBody" class="body"></div>
      </aside>

      <div id="lintBar" class="lint-bar">
        <div class="lint-title">
          <span>🚨 잠깐! 크몽 금지어 감지 (계정 정지 주의)</span>
          <button id="lintDismiss" style="background:none;border:none;color:#991b1b;cursor:pointer;font-weight:700;">✕</button>
        </div>
        <div id="lintDetail" style="line-height:1.45;margin-bottom:6px;"></div>
        <button id="lintFixBtn" class="btn btn-dark" style="width:100%;">✨ 안전한 문장으로 1초 만에 바꾸기</button>
      </div>

      <div id="crmToast" class="toast"></div>
    `;

    document.documentElement.appendChild(hostEl);

    shadow.getElementById('crmToggle').addEventListener('click', async () => {
      isOpen = !isOpen;
      shadow.getElementById('crmPanel').classList.toggle('open', isOpen);
      if (isOpen) {
        await loadDb();
        renderPanel();
      }
    });
    shadow.getElementById('crmClose').addEventListener('click', () => {
      isOpen = false;
      shadow.getElementById('crmPanel').classList.remove('open');
    });
    shadow.getElementById('lintDismiss').addEventListener('click', () => {
      shadow.getElementById('lintBar').classList.remove('show');
    });
  };

  const updateToggleBadge = () => {
    if (!shadow) return;
    const b = shadow.getElementById('toggleBadge');
    if (!b) return;
    const urgent = cachedItems.filter((it) => {
      const a = it && it.analysis;
      return a && a.priority_grade !== 'SKIP' && (!it.outreach_status || it.outreach_status === '미발송') &&
        (a.is_overdue_48h || a.sla_band === 'REPLY_URGENT' || a.sla_band === 'UPSELL_GOLD');
    }).length;
    if (urgent > 0) {
      b.textContent = urgent > 99 ? '99+' : String(urgent);
      b.style.display = 'inline-block';
    } else {
      b.style.display = 'none';
    }
  };

  const renderPanel = () => {
    if (!shadow || !isOpen) return;
    const body = shadow.getElementById('crmBody');
    const hdrSub = shadow.getElementById('hdrSub');
    const eng = E();
    const rec = findActiveRecord();
    const { ig, pid } = parseUrlIds();

    const overdueCount = cachedItems.filter((it) => it.analysis && it.analysis.is_overdue_48h && (!it.outreach_status || it.outreach_status === '미발송')).length;
    hdrSub.textContent = `모아둔 고객 ${cachedItems.length}명 · 🚨 빨리 연락 ${overdueCount}명`;

    if (!rec) {
      body.innerHTML = `
        <div class="card">
          <div class="card-title">🧑‍🏫 왼쪽에서 고객 채팅방을 눌러보세요</div>
          <div class="muted" style="line-height:1.55;">
            ${ig || pid
              ? '아직 목록에 없는 새 고객이에요! 위쪽 크롬 퍼즐(🧩)에서 <strong>[최근 25명만 빠르게]</strong>를 한 번 누르거나, 아래 3단계 가격 계산기를 바로 써보세요.'
              : '왼쪽 목록에서 아무 고객이나 클릭하면 <strong>① 어떤 고객인지 ② 지금 무슨 말을 보내면 되는지</strong>를 3초 만에 알려드려요!'}
          </div>
        </div>
        ${renderQuoteCardHtml()}
      `;
      wireQuoteCalc(body);
      return;
    }

    const a = rec.analysis || {};
    const exp = eng && eng.explainLeadSimply ? eng.explainLeadSimply(rec) : null;
    const statusLabels = (eng && eng.STATUS_LABELS) || {};
    const curStage = rec.manual_stage || a.stage || '신규문의';
    const curStatus = rec.outreach_status || '미발송';
    const slaClass = (a.sla_band === 'REPLY_URGENT' || a.is_overdue_48h) ? 'p-red'
      : a.sla_band === 'UPSELL_GOLD' ? 'p-gold'
      : a.sla_band === 'HOT' ? 'p-blue'
      : 'p-gray';

    const greenHtml = (exp ? exp.simpleGreens : (a.green_flags || [])).map((f) => `<span class="flag-g">${esc(f)}</span>`).join('');
    const redHtml = (exp ? exp.simpleReds : (a.red_flags || [])).map((f) => `<span class="flag-r">${esc(f)}</span>`).join('');
    const templates = eng ? eng.getQuickTemplates(rec, a) : [];

    body.innerHTML = `
      <div class="card" style="background:#eff6ff;border-color:#bfdbfe;">
        <div class="card-title" style="color:#1e3a8a;">
          <span>🧑‍🏫 ${esc(rec.nickname || rec.inbox_group_id)} · 3초 요약</span>
          <span class="pill p-blue">${esc(exp ? exp.simpleGrade : `${a.priority_grade || 'B'}급`)}</span>
        </div>
        <div class="row" style="margin-bottom:6px;">
          <span class="pill ${slaClass}">${esc(exp ? exp.simpleSla : (a.sla_label || '일반'))}</span>
          <span class="pill p-gray">${esc(exp ? exp.simpleType : (a.customer_type || '일반 고객'))}</span>
          ${a.industry ? `<span class="pill p-green">${esc(a.industry)}</span>` : ''}
        </div>
        <div style="font-size:11.5px;color:#1e293b;line-height:1.5;background:#fff;padding:7px 8px;border-radius:7px;border:1px solid #dbeafe;margin-bottom:6px;">
          <strong>💡 왜 먼저 챙길까요?</strong><br/>${esc(exp ? exp.whyNow : (a.action_strategy || ''))}
        </div>
        ${(greenHtml || redHtml) ? `<div class="row" style="margin-bottom:4px;">${greenHtml}${redHtml}</div>` : ''}
        <div class="muted">관심 주제: ${esc(a.mentioned_keywords_or_urls || '대화 참고')} · 예산: ${esc(a.estimated_budget || '아직 안 물어봄')}</div>
      </div>

      <div class="card">
        <div class="card-title">⚡ 1초 만에 채팅창에 멘트 넣기</div>
        <div class="muted" style="margin-bottom:6px;">아래 버튼을 누르면 크몽 입력창에 글이 자동으로 들어가요. 확인 후 엔터만 치세요!</div>
        <div class="tpl-list">
          ${templates.map((t, idx) => `<button class="btn btn-soft tpl-btn" data-idx="${idx}">💬 ${esc(t.label)} 바로 넣기</button>`).join('')}
        </div>
      </div>

      <div class="card">
        <div class="card-title">📝 진행 상태 체크 · 한 줄 메모</div>
        <div class="grid2" style="margin-bottom:6px;">
          <div>
            <div class="muted" style="margin-bottom:2px;">지금 어디까지 왔나요?</div>
            <select id="sbStage">
              ${STAGES.map((st) => `<option value="${st}" ${curStage === st ? 'selected' : ''}>${st}</option>`).join('')}
            </select>
          </div>
          <div>
            <div class="muted" style="margin-bottom:2px;">연락 결과</div>
            <select id="sbStatus">
              ${STATUSES.map((st) => `<option value="${st}" ${curStatus === st ? 'selected' : ''}>${esc(statusLabels[st] || st)}</option>`).join('')}
            </select>
          </div>
        </div>
        <textarea id="sbMemo" placeholder="잊지 않을 메모를 적으세요 (예: 월 5건 희망, 다음주 화요일 다시 연락)...">${esc(rec.memo || '')}</textarea>
        <div class="muted" id="memoSaved" style="margin-top:3px;text-align:right;">적으면 자동 저장돼요</div>
      </div>

      ${renderQuoteCardHtml()}
    `;

    body.querySelector('#sbStage').addEventListener('change', async (e) => {
      rec.manual_stage = e.target.value;
      if (rec.analysis) rec.analysis.stage = e.target.value;
      await saveDb();
      showToast(`단계 저장: ${e.target.value}`);
    });

    body.querySelector('#sbStatus').addEventListener('change', async (e) => {
      rec.outreach_status = e.target.value;
      await saveDb();
      updateToggleBadge();
      showToast(`상태 저장: ${statusLabels[e.target.value] || e.target.value}`);
    });

    let memoTimer = null;
    body.querySelector('#sbMemo').addEventListener('input', (e) => {
      const hint = body.querySelector('#memoSaved');
      hint.textContent = '저장 중...';
      clearTimeout(memoTimer);
      memoTimer = setTimeout(async () => {
        rec.memo = e.target.value;
        await saveDb();
        hint.textContent = '자동 저장 완료 ✓';
      }, 400);
    });

    body.querySelectorAll('.tpl-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        const t = templates[Number(btn.dataset.idx)];
        if (t && t.text) insertIntoChat(t.text);
      });
    });

    wireQuoteCalc(body);
  };

  const renderQuoteCardHtml = () => `
    <div class="card">
      <div class="card-title">💰 3단계 가격표 자동 계산기</div>
      <div class="muted" style="margin-bottom:6px;">손에 쥐고 싶은 금액만 넣으면 크몽 수수료를 더해서 <strong>저렴 / 추천 / 고급 3개 가격표</strong>를 자동으로 써드려요!</div>
      <div class="grid2" style="margin-bottom:6px;">
        <input id="qNet" type="number" step="10000" value="300000" placeholder="실수령 목표(원)" />
        <button id="qCalcBtn" class="btn btn-blue">가격표 만들기</button>
      </div>
      <div id="qOut" class="quote-res" style="display:none;"></div>
    </div>
  `;

  const wireQuoteCalc = (root) => {
    const btn = root.querySelector('#qCalcBtn');
    const netIn = root.querySelector('#qNet');
    const out = root.querySelector('#qOut');
    if (!btn || !netIn || !out || !E()) return;

    const runCalc = () => {
      const res = E().calcKmongQuote(Number(netIn.value) || 300000);
      const fmt = (n) => `${Number(n).toLocaleString('ko-KR')}원`;
      out.style.display = 'block';
      out.innerHTML = `
        <div><strong>크몽에 부를 금액:</strong> ${fmt(res.grossPrice)} (수수료 약 ${res.effectiveFeePct}% / ${fmt(res.feeAmount)})</div>
        <div style="margin:4px 0;">
          • 저렴(라이트): <strong>${fmt(res.ladder.basic)}</strong><br/>
          • ⭐ 추천(스탠다드): <strong>${fmt(res.ladder.standard)}</strong><br/>
          • 고급(프리미엄): <strong>${fmt(res.ladder.premium)}</strong>
        </div>
        <button id="qInsertBtn" class="btn btn-green" style="width:100%;margin-top:4px;">💬 3단계 견적 문구 바로 넣기</button>
      `;
      out.querySelector('#qInsertBtn').addEventListener('click', () => insertIntoChat(res.quoteText));
    };

    btn.addEventListener('click', runCalc);
  };

  // Real-time Chat Input Policy Linter (Feature 4B)
  let lintTimer = null;
  let lastLintResult = null;
  let lastLintTarget = null;

  const checkInputPolicy = (el) => {
    if (!shadow || !E() || !isInboxPage() || !el) return;
    const text = (el.tagName === 'TEXTAREA' || el.tagName === 'INPUT') ? (el.value || '') : (el.innerText || el.textContent || '');
    const bar = shadow.getElementById('lintBar');
    if (!bar) return;

    const res = E().lintMessage(text);
    if (res.safe) {
      bar.classList.remove('show');
      lastLintResult = null;
      return;
    }

    lastLintResult = res;
    lastLintTarget = el;
    const detail = shadow.getElementById('lintDetail');
    detail.innerHTML = res.issues.slice(0, 3).map((i) =>
      `<div>• <strong>"${esc(i.matched)}"</strong> (${esc(i.label)}) → 추천: <u>${esc(i.suggestion)}</u></div>`
    ).join('');
    bar.classList.add('show');
  };

  document.addEventListener('input', (e) => {
    if (!isInboxPage()) return;
    const t = e.target;
    if (!t || (t.tagName !== 'TEXTAREA' && !t.isContentEditable)) return;
    activeInputEl = t;
    clearTimeout(lintTimer);
    lintTimer = setTimeout(() => checkInputPolicy(t), 220);
  }, true);

  const wireLintFix = () => {
    if (!shadow) return;
    const btn = shadow.getElementById('lintFixBtn');
    if (!btn || btn._wired) return;
    btn._wired = true;
    btn.addEventListener('click', () => {
      if (!lastLintResult || !lastLintTarget) return;
      insertIntoChat(lastLintResult.sanitized);
      shadow.getElementById('lintBar').classList.remove('show');
    });
  };

  // Watch URL changes (SPA navigation between chat rooms)
  const watchRoomSwitch = () => {
    setInterval(async () => {
      if (!isInboxPage()) return;
      if (!hostEl) {
        mountUi();
        wireLintFix();
        await loadDb();
        updateToggleBadge();
      }
      const { ig, pid } = parseUrlIds();
      const key = `${ig}|${pid}`;
      if (key !== activeKey) {
        activeKey = key;
        if (isOpen) {
          await loadDb();
          renderPanel();
        }
      }
    }, 800);
  };

  chrome.storage.onChanged.addListener(async (changes, area) => {
    if (area === 'local' && changes[STORAGE_KEY]) {
      await loadDb();
      updateToggleBadge();
      if (isOpen) renderPanel();
    }
  });

  chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
    if (msg && msg.type === 'TOGGLE_SIDEBAR') {
      if (!hostEl) { mountUi(); wireLintFix(); }
      if (shadow) {
        isOpen = !isOpen;
        shadow.getElementById('crmPanel').classList.toggle('open', isOpen);
        if (isOpen) loadDb().then(renderPanel);
      }
      sendResponse({ ok: true, isOpen });
      return true;
    }
  });

  if (isInboxPage()) {
    mountUi();
    wireLintFix();
    loadDb().then(updateToggleBadge);
  }
  watchRoomSwitch();
})();
