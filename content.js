(() => {
  if (window.__KMONG_SIMPLE_CRM__) return;
  window.__KMONG_SIMPLE_CRM__ = true;

  const STORAGE_KEY = 'kmong_simple_crm_db';
  const dbMap = new Map();
  let threadApiMsgs = [];
  let capturing = false;
  let running = false;
  let stopFlag = false;
  let rateLimitedStatus = 0;

  let progress = {
    running: false,
    mode: 'hot',
    step: 0,
    total: 0,
    doneCount: 0,
    skippedCount: 0,
    rateLimited: false,
    message: '대기 중',
  };

  const E = () => window.KmongSimpleEngine;
  const clean = (v) => (v == null ? '' : String(v).replace(/\s+/g, ' ').trim());
  const asId = (v) => (v == null || typeof v === 'boolean' ? '' : String(v).trim());
  const rawSleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const sleep = async (ms) => {
    const end = Date.now() + ms;
    while (Date.now() < end) {
      if (stopFlag || rateLimitedStatus) break;
      await rawSleep(Math.min(200, Math.max(20, end - Date.now())));
    }
  };
  const randomSleep = (a, b) => sleep(Math.floor(a + Math.random() * Math.max(300, b - a)));

  const parseParams = (href) => {
    try {
      const u = new URL(href, location.origin);
      return {
        ig: u.searchParams.get('inbox_group_id') || u.searchParams.get('inboxGroupId') || '',
        pid: u.searchParams.get('partner_id') || u.searchParams.get('partnerId') || '',
      };
    } catch {
      return { ig: '', pid: '' };
    }
  };

  const isVisible = (el) => {
    if (!el || el.nodeType !== 1) return false;
    const s = getComputedStyle(el);
    if (s.display === 'none' || s.visibility === 'hidden' || Number(s.opacity) === 0) return false;
    const r = el.getBoundingClientRect();
    return r.width > 0 && r.height > 0;
  };

  const isScrollable = (el) => {
    if (!el || el === document.body || el === document.documentElement || !isVisible(el)) return false;
    const s = getComputedStyle(el);
    return ['auto', 'scroll', 'overlay'].includes(s.overflowY) && el.clientHeight >= 150;
  };

  const findSidebar = () => {
    const maxW = Math.min(560, Math.floor(innerWidth * 0.48));
    const link = document.querySelector('a[href*="inbox_group_id"], a[href*="partner_id"], [data-inbox-group-id], [data-partner-id]');
    if (link) {
      let p = link.parentElement;
      while (p && p !== document.body) {
        const r = p.getBoundingClientRect();
        if (isScrollable(p) && r.width <= maxW && r.left < innerWidth * 0.42) return p;
        p = p.parentElement;
      }
    }
    const timeHintRe = /(오전|오후)\s*\d{1,2}:\d{2}|\d+\s*(분|시간|일)\s*전|어제|오늘|\d{1,2}[./-]\d{1,2}/;
    const cands = Array.from(document.querySelectorAll('div, ul, section, aside, nav'))
      .filter(isScrollable)
      .map((el) => {
        const r = el.getBoundingClientRect();
        const rowHits = Array.from(el.querySelectorAll('li, a, [role="listitem"], [role="button"], div'))
          .slice(0, 60)
          .filter((c) => {
            const cr = c.getBoundingClientRect();
            return cr.height >= 40 && cr.height <= 180 && cr.width >= 140 && timeHintRe.test(c.innerText || '');
          }).length;
        return { el, r, rowHits };
      })
      .filter(({ r }) => r.width >= 180 && r.width <= maxW && r.height >= 240 && r.left < innerWidth * 0.42)
      .sort((a, b) => (b.rowHits - a.rowHits) || (b.el.scrollHeight - a.el.scrollHeight) || (a.r.left - b.r.left));
    return cands.length ? cands[0].el : null;
  };

  const findChatPane = (sidebar) => {
    const minLeft = sidebar ? Math.max(sidebar.getBoundingClientRect().right - 25, 160) : Math.floor(innerWidth * 0.18);
    const cands = Array.from(document.querySelectorAll('div, main, section, ul'))
      .filter((el) => {
        if (!isVisible(el)) return false;
        if (sidebar && (el === sidebar || el.contains(sidebar) || sidebar.contains(el))) return false;
        const r = el.getBoundingClientRect();
        return r.left >= minLeft && r.width >= 260 && r.height >= 200;
      })
      .map((el) => ({ el, r: el.getBoundingClientRect(), scrollable: isScrollable(el) }))
      .sort((a, b) => (Number(b.scrollable) - Number(a.scrollable)) || ((b.r.width * b.r.height) - (a.r.width * a.r.height)));
    return cands.length ? cands[0].el : null;
  };

  const findRightPanel = (sidebar, chatPane) => {
    if (!chatPane) return null;
    const cr = chatPane.getBoundingClientRect();
    if (cr.right > innerWidth - 150) return null;
    const cands = Array.from(document.querySelectorAll('aside, section, div'))
      .filter((el) => {
        if (!isVisible(el)) return false;
        if (el === chatPane || el.contains(chatPane) || chatPane.contains(el)) return false;
        if (sidebar && (el === sidebar || el.contains(sidebar) || sidebar.contains(el))) return false;
        const r = el.getBoundingClientRect();
        return r.left >= cr.right - 25 && r.width >= 160 && r.height >= 200;
      })
      .sort((a, b) => (b.getBoundingClientRect().width * b.getBoundingClientRect().height) - (a.getBoundingClientRect().width * a.getBoundingClientRect().height));
    return cands.length ? cands[0] : null;
  };

  const getSidebarRows = (sidebar) => {
    let items = Array.from(document.querySelectorAll(
      'a[href*="inbox_group_id"], a[href*="partner_id"], [data-inbox-group-id], [data-partner-id]'
    )).filter(isVisible);
    if (items.length < 2 && sidebar) {
      const cands = Array.from(sidebar.querySelectorAll('li, [role="listitem"], [role="button"], a, div'))
        .filter((el) => {
          if (!isVisible(el)) return false;
          const r = el.getBoundingClientRect();
          const txt = clean(el.innerText);
          return r.width >= 140 && r.height >= 44 && r.height <= 190 && txt.length >= 2 && txt.length <= 450;
        });
      items = cands.filter((el) => !cands.some((o) => o !== el && el.contains(o)));
    }
    return items;
  };

  const parseRowStrict = (el) => {
    const eng = E();
    const a = el.matches('a[href]') ? el : el.querySelector('a[href]');
    const href = (a && a.getAttribute('href')) || el.getAttribute('href') || '';
    const { ig: uIg, pid: uPid } = parseParams(href);
    const ig = asId(el.getAttribute('data-inbox-group-id') || (el.dataset && el.dataset.inboxGroupId) || uIg);
    const pid = asId(el.getAttribute('data-partner-id') || (el.dataset && el.dataset.partnerId) || uPid);

    const nickEl = el.querySelector('[class*="nickname"], [class*="partner"], [class*="user-name"], [class*="username"], [class*="name"], strong, h3, h4');
    const timeEl = el.querySelector('time, [class*="time"], [class*="date"], [class*="created"]');
    const msgEl = el.querySelector('[class*="last-message"], [class*="lastMessage"], [class*="message"], [class*="preview"], [class*="content"], [class*="desc"]');
    const starEl = el.querySelector('[class*="star"][class*="active"], [class*="starred"], [aria-pressed="true"]');

    let nickname = nickEl ? clean(nickEl.innerText) : '';
    let lastMsgAt = timeEl ? clean(timeEl.innerText) : '';
    let preview = (msgEl && msgEl !== nickEl && msgEl !== timeEl) ? clean(msgEl.innerText) : '';

    if (eng.TIME_ONLY_RE.test(nickname) || eng.STATUS_BADGE_RE.test(nickname) || /^\d+$/.test(nickname)) nickname = '';
    if (eng.TIME_ONLY_RE.test(preview) || eng.STATUS_BADGE_RE.test(preview) || /^\d+$/.test(preview)) preview = '';
    if (lastMsgAt && !eng.TIME_ONLY_RE.test(lastMsgAt) && !/^\d{4}-\d{2}-\d{2}/.test(lastMsgAt)) {
      if (!preview) preview = lastMsgAt;
      lastMsgAt = '';
    }

    if (!nickname || !preview || !lastMsgAt) {
      const lines = (el.innerText || '').split(/\r?\n/).map(clean).filter(Boolean);
      const nonMeta = [];
      for (const ln of lines) {
        if (eng.STATUS_BADGE_RE.test(ln) || /^\d{1,3}\+?$/.test(ln)) continue;
        if (eng.TIME_ONLY_RE.test(ln)) { if (!lastMsgAt) lastMsgAt = ln; continue; }
        nonMeta.push(ln);
      }
      if (!nickname && nonMeta.length) nickname = nonMeta.shift();
      else if (nickname && nonMeta[0] === nickname) nonMeta.shift();
      if (!preview && nonMeta.length) preview = nonMeta[0];
    }

    const keyId = ig || (pid ? `pid_${pid}` : (nickname ? `name_${nickname.replace(/\s+/g, '')}` : ''));
    if (!keyId) return null;
    return {
      inbox_group_id: keyId,
      partner_id: pid,
      nickname,
      is_starred: starEl ? 1 : 0,
      last_msg_at: lastMsgAt,
      last_msg_preview: preview,
      last_sender: '',
      inbox_url: eng.buildInboxUrl(keyId, pid),
    };
  };

  const extractChatBubbles = (chatPane, sidebar) => {
    const eng = E();
    if (!chatPane || !isVisible(chatPane)) return [];
    const cr = chatPane.getBoundingClientRect();
    const centerX = cr.left + cr.width / 2;
    const ignore = new Set(['TEXTAREA', 'INPUT', 'SCRIPT', 'STYLE', 'SVG', 'NAV', 'NOSCRIPT']);
    const out = [];

    const walk = (node) => {
      if (!node || node.nodeType !== 1 || ignore.has(node.tagName) || !isVisible(node)) return;
      const kids = Array.from(node.children).filter((c) => !ignore.has(c.tagName) && isVisible(c));
      const hasBlock = kids.some((c) => ['block', 'flex', 'grid', 'list-item', 'table'].includes(getComputedStyle(c).display));
      if (!hasBlock) {
        const body = clean(node.innerText);
        if (body.length < 2 || /^(전송|보내기|파일 첨부|신고하기|차단하기|읽음|안읽음|메시지 입력)$/.test(body)) return;
        const r = node.getBoundingClientRect();
        const cx = r.left + r.width / 2;
        const cls = `${node.className || ''} ${(node.parentElement && node.parentElement.className) || ''}`.toLowerCase();
        const isOrder = eng.ORDER_EVENT_RE.test(body);
        let sender = 'PARTNER';
        if (isOrder || /system|notice|order|payment|card/.test(cls) || (Math.abs(cx - centerX) < 28 && r.width > cr.width * 0.55)) {
          sender = 'SYSTEM';
        } else if (/mine|my-|me-|right|sent|outgoing|seller/.test(cls) || (cx > centerX + 35 && r.right > cr.right - 90)) {
          sender = 'ME';
        }
        out.push({ sender, body, is_order_event: isOrder ? 1 : 0 });
        return;
      }
      for (const c of kids) walk(c);
    };
    walk(chatPane);

    const rightPanel = findRightPanel(sidebar, chatPane);
    if (rightPanel) {
      (rightPanel.innerText || '').split(/\r?\n/).map(clean).forEach((ln) => {
        if (ln.length >= 2 && (eng.ORDER_EVENT_RE.test(ln) || ln.includes('원'))) {
          out.push({ sender: 'SYSTEM', body: ln, is_order_event: eng.ORDER_EVENT_RE.test(ln) ? 1 : 0 });
        }
      });
    }
    return out;
  };

  const extractApiMsgs = (node, out, depth = 0) => {
    const eng = E();
    if (!node || depth > 10) return;
    if (Array.isArray(node)) { node.forEach((x) => extractApiMsgs(x, out, depth + 1)); return; }
    if (typeof node !== 'object') return;
    const keys = Object.keys(node).map((k) => k.toLowerCase());
    const hasTxt = keys.some((k) => ['message', 'content', 'text', 'body', 'msg'].includes(k));
    const hasMeta = keys.some((k) => ['sender_id', 'senderid', 'user_id', 'userid', 'created_at', 'createdat', 'message_id', 'custom_type'].includes(k));
    const isRow = keys.some((k) => ['last_message', 'lastmessage', 'unread_count'].includes(k));
    if (hasTxt && hasMeta && !isRow) {
      const body = clean(node.message ?? node.content ?? node.text ?? node.body ?? node.msg ?? '');
      if (body.length >= 2) {
        const isOrder = eng.ORDER_EVENT_RE.test(body);
        const sender = isOrder ? 'SYSTEM' : (node.is_mine || node.isMine ? 'ME' : 'PARTNER');
        out.push({ sender, body, is_order_event: isOrder ? 1 : 0 });
      }
      return;
    }
    for (const v of Object.values(node)) {
      if (v && typeof v === 'object') extractApiMsgs(v, out, depth + 1);
    }
  };

  const extractApiInboxRooms = (node, out, depth = 0) => {
    const eng = E();
    if (!node || !eng || depth > 8) return;
    if (Array.isArray(node)) { node.forEach((x) => extractApiInboxRooms(x, out, depth + 1)); return; }
    if (typeof node !== 'object') return;
    const ig = asId(node.inbox_group_id ?? node.inboxGroupId ?? node.group_id ?? node.groupId);
    const partnerObj = (node.partner && typeof node.partner === 'object') ? node.partner : null;
    const pid = asId(node.partner_id ?? node.partnerId ?? (partnerObj && (partnerObj.id ?? partnerObj.user_id ?? partnerObj.userid)));
    const nick = clean(
      node.partner_nickname ?? node.partnerNickname ?? node.nickname ?? node.username ??
      (partnerObj && (partnerObj.nickname ?? partnerObj.username ?? partnerObj.name)) ?? ''
    );
    const lmObj = (node.last_message && typeof node.last_message === 'object')
      ? node.last_message
      : ((node.lastMessage && typeof node.lastMessage === 'object') ? node.lastMessage : null);
    const preview = clean(
      (typeof node.last_message === 'string' ? node.last_message : '') ||
      (typeof node.lastMessage === 'string' ? node.lastMessage : '') ||
      (lmObj && (lmObj.message ?? lmObj.content ?? lmObj.text ?? lmObj.body)) ||
      node.last_msg_preview || ''
    );
    const lastAt = clean(
      node.last_message_at ?? node.lastMessageAt ?? node.updated_at ?? node.updatedAt ??
      (lmObj && (lmObj.created_at ?? lmObj.createdAt)) ?? ''
    );
    if ((ig || pid) && (nick || preview)) {
      const keyId = ig || `pid_${pid}`;
      out.push({
        inbox_group_id: keyId,
        partner_id: pid,
        nickname: nick || (ig ? `고객_${ig}` : `고객_${pid}`),
        is_starred: (node.is_starred || node.isStarred || node.starred) ? 1 : 0,
        last_msg_at: lastAt,
        last_msg_preview: preview,
        last_sender: '',
        inbox_url: eng.buildInboxUrl(keyId, pid),
      });
      return;
    }
    for (const v of Object.values(node)) {
      if (v && typeof v === 'object') extractApiInboxRooms(v, out, depth + 1);
    }
  };

  let passivePersistTimer = null;
  let passiveThreadMsgs = [];
  let passiveActiveKey = '';

  const schedulePassivePersist = () => {
    clearTimeout(passivePersistTimer);
    passivePersistTimer = setTimeout(() => {
      if (!running) persist();
    }, 900);
  };

  const upsertListRoom = (room) => {
    const eng = E();
    if (!room || !room.inbox_group_id || !eng) return false;
    const prev = dbMap.get(room.inbox_group_id);
    if (prev) {
      let dirty = false;
      if (room.nickname && (!prev.nickname || prev.nickname.startsWith('고객_'))) { prev.nickname = room.nickname; dirty = true; }
      if (room.partner_id && !prev.partner_id) { prev.partner_id = room.partner_id; dirty = true; }
      if (room.inbox_url && (!prev.inbox_url || prev.inbox_url.includes('inbox_group_id=&'))) { prev.inbox_url = room.inbox_url; dirty = true; }
      if (room.last_msg_at && room.last_msg_at !== prev.last_msg_at) { prev.last_msg_at = room.last_msg_at; dirty = true; }
      if (room.last_msg_preview && clean(room.last_msg_preview) !== clean(prev.last_msg_preview)) {
        prev.last_msg_preview = room.last_msg_preview;
        if (prev.crawl_status !== 'DONE') {
          const seedMsgs = [{ sender: 'PARTNER', body: room.last_msg_preview, is_order_event: eng.ORDER_EVENT_RE.test(room.last_msg_preview) ? 1 : 0 }];
          prev.analysis = eng.analyzeLead({ ...prev, ...room }, seedMsgs);
          prev.recent_msgs = compactMsgs(seedMsgs);
        }
        prev.updated_at = new Date().toISOString();
        dirty = true;
      }
      return dirty;
    }

    const seedMsgs = room.last_msg_preview
      ? [{ sender: 'PARTNER', body: room.last_msg_preview, is_order_event: eng.ORDER_EVENT_RE.test(room.last_msg_preview) ? 1 : 0 }]
      : [];
    const analysis = eng.analyzeLead({ ...room, outreach_status: '미발송' }, seedMsgs);
    dbMap.set(room.inbox_group_id, {
      ...room,
      crawl_status: 'LIST_ONLY',
      outreach_status: analysis.priority_grade === 'SKIP' ? '제외' : '미발송',
      memo: '',
      manual_stage: '',
      recent_msgs: compactMsgs(seedMsgs),
      analysis,
      updated_at: new Date().toISOString(),
    });
    return true;
  };

  window.addEventListener('message', (event) => {
    if (event.source !== window || !event.data || !event.data.__kmongDbHook) return;
    if (event.data.__kmongRateLimit) {
      if (running && !rateLimitedStatus) {
        rateLimitedStatus = Number(event.data.status) || 403;
        stopFlag = true;
        progress.rateLimited = true;
        progress.message = `⚠️ 크몽 채팅 요청 제한(${rateLimitedStatus}) 감지 · 즉시 중단하고 지금까지 모은 고객을 저장 중...`;
        notify();
      }
      return;
    }
    if (capturing) {
      extractApiMsgs(event.data.data, threadApiMsgs);
      return;
    }
    // Passive auto-capture while user simply browses or replies on Kmong (zero extra HTTP requests!)
    if (!running && /\/inboxes/i.test(location.pathname || '')) {
      const foundRooms = [];
      extractApiInboxRooms(event.data.data, foundRooms);
      if (foundRooms.length) {
        let changed = false;
        for (const rm of foundRooms) {
          if (upsertListRoom(rm)) changed = true;
        }
        if (changed) schedulePassivePersist();
      }
      const curParams = parseParams(location.href);
      const curKey = curParams.ig || (curParams.pid ? `pid_${curParams.pid}` : '');
      if (curKey) {
        if (curKey !== passiveActiveKey) {
          passiveActiveKey = curKey;
          passiveThreadMsgs = [];
        }
        const before = passiveThreadMsgs.length;
        extractApiMsgs(event.data.data, passiveThreadMsgs);
        if (passiveThreadMsgs.length > before) {
          if (passiveThreadMsgs.length > 60) passiveThreadMsgs = passiveThreadMsgs.slice(-60);
          schedulePassiveActiveCapture();
        }
      }
    }
  });

  const dispatchClick = (el) => {
    el.scrollIntoView({ block: 'center' });
    const target = el.querySelector('a[href], [role="button"]') || el;
    const r = target.getBoundingClientRect();
    const opts = { bubbles: true, cancelable: true, view: window, clientX: r.left + r.width / 2, clientY: r.top + r.height / 2, button: 0 };
    try {
      target.dispatchEvent(new PointerEvent('pointerdown', opts));
      target.dispatchEvent(new MouseEvent('mousedown', opts));
      target.dispatchEvent(new PointerEvent('pointerup', opts));
      target.dispatchEvent(new MouseEvent('mouseup', opts));
      target.dispatchEvent(new MouseEvent('click', opts));
    } catch {
      target.click();
    }
  };

  const findRowEl = async (room, sidebar) => {
    const normNick = clean(room.nickname).replace(/\s+/g, '').toLowerCase();
    const matchNow = () => {
      if (room.inbox_group_id && !room.inbox_group_id.startsWith('pid_') && !room.inbox_group_id.startsWith('name_')) {
        const d = document.querySelector(`a[href*="inbox_group_id=${room.inbox_group_id}"], [data-inbox-group-id="${room.inbox_group_id}"]`);
        if (d && isVisible(d)) return d;
      }
      if (room.partner_id) {
        const d = document.querySelector(`a[href*="partner_id=${room.partner_id}"], [data-partner-id="${room.partner_id}"]`);
        if (d && isVisible(d)) return d;
      }
      if (normNick) {
        for (const el of getSidebarRows(sidebar)) {
          const p = parseRowStrict(el);
          if (p && clean(p.nickname).replace(/\s+/g, '').toLowerCase() === normNick) return el;
        }
      }
      return null;
    };
    let found = matchNow();
    if (found) return found;
    if (sidebar) {
      sidebar.scrollTop = 0;
      await sleep(650);
      for (let i = 0; i < 45; i++) {
        if (stopFlag || rateLimitedStatus) return null;
        found = matchNow();
        if (found) return found;
        const prev = sidebar.scrollTop;
        sidebar.scrollTop = Math.min(sidebar.scrollTop + Math.max(sidebar.clientHeight * 0.75, 280), sidebar.scrollHeight);
        if (sidebar.scrollTop <= prev + 3) break;
        await randomSleep(650, 1050);
      }
    }
    return null;
  };

  const scrapeMessages = async (room, sidebar, minDelay, maxDelay) => {
    if (stopFlag || rateLimitedStatus) return { messages: [], opened: false, aborted: true };
    const rowEl = await findRowEl(room, sidebar);
    if (!rowEl || stopFlag || rateLimitedStatus) return { messages: [], opened: false, aborted: Boolean(stopFlag || rateLimitedStatus) };

    const prevPane = findChatPane(sidebar);
    const prevSig = prevPane ? clean(prevPane.innerText).slice(0, 240) : '';
    const prevUrl = location.href;

    threadApiMsgs = [];
    capturing = true;

    try {
      dispatchClick(rowEl);
      let changed = false;
      const deadline = Date.now() + 3000;
      while (Date.now() < deadline) {
        if (stopFlag || rateLimitedStatus) return { messages: [], opened: false, aborted: true };
        await sleep(250);
        if (stopFlag || rateLimitedStatus) return { messages: [], opened: false, aborted: true };
        const curPane = findChatPane(sidebar);
        const curSig = curPane ? clean(curPane.innerText).slice(0, 240) : '';
        if (threadApiMsgs.length > 0 || (curSig && curSig !== prevSig) || location.href !== prevUrl) {
          changed = true;
          await sleep(600);
          break;
        }
      }
      if (stopFlag || rateLimitedStatus) return { messages: [], opened: false, aborted: true };

      const params = parseParams(location.href);
      if (params.ig) room.inbox_group_id = params.ig;
      if (params.pid) room.partner_id = params.pid;
      room.inbox_url = E().buildInboxUrl(room.inbox_group_id, room.partner_id);

      const chatPane = findChatPane(sidebar);
      const chunks = [];
      const seen = new Set();

      const snap = (prepend = false) => {
        const list = extractChatBubbles(chatPane, sidebar);
        const novel = [];
        for (const m of list) {
          const k = `${m.sender}|${m.body.slice(0, 120)}`;
          if (!seen.has(k)) { seen.add(k); novel.push(m); }
        }
        if (novel.length) {
          if (prepend) chunks.unshift(novel);
          else chunks.push(novel);
        }
        return novel.length;
      };

      snap(false);
      // Only scroll up gently (at most 3 times) if initial screen has fewer than 12 messages
      let stale = 0;
      for (let up = 0; up < 3; up++) {
        if (stopFlag || rateLimitedStatus || !chatPane) break;
        if (chunks.flat().length + threadApiMsgs.length >= 12) break;
        const prevH = chatPane.scrollHeight;
        chatPane.scrollTop = 0;
        try {
          chatPane.dispatchEvent(new Event('scroll', { bubbles: true }));
          chatPane.dispatchEvent(new WheelEvent('wheel', { deltaY: -500, bubbles: true }));
        } catch (_) {}
        await randomSleep(900, 1350);
        if (stopFlag || rateLimitedStatus) return { messages: [], opened: false, aborted: true };
        const added = snap(true);
        if (added > 0 || chatPane.scrollHeight > prevH + 10) stale = 0;
        else if (++stale >= 2) break;
      }

      if (rateLimitedStatus) return { messages: [], opened: false, aborted: true };

      const merged = chunks.flat();
      for (const am of threadApiMsgs) {
        const k = `${am.sender}|${am.body.slice(0, 120)}`;
        if (!seen.has(k)) { seen.add(k); merged.push(am); }
      }
      const recent30 = merged.slice(-30);
      if (recent30.length > 0) room.last_sender = recent30[recent30.length - 1].sender;

      await randomSleep(minDelay, maxDelay);
      return { messages: recent30, opened: changed || recent30.length > 0, aborted: Boolean(rateLimitedStatus) };
    } finally {
      capturing = false;
    }
  };

  const gradeRank = (g) => ({ S: 1, A: 2, B: 3, C: 4, SKIP: 5 }[g] || 6);

  const hydrate = async () => {
    try {
      const st = await chrome.storage.local.get(STORAGE_KEY);
      const saved = st && st[STORAGE_KEY];
      if (saved && Array.isArray(saved.items)) {
        for (const it of saved.items) {
          if (it && it.inbox_group_id && !dbMap.has(it.inbox_group_id)) {
            dbMap.set(it.inbox_group_id, it);
          }
        }
      }
    } catch (_) {}
  };

  const persist = async () => {
    const items = Array.from(dbMap.values());
    items.sort((a, b) => {
      const ga = gradeRank(a.analysis && a.analysis.priority_grade);
      const gb = gradeRank(b.analysis && b.analysis.priority_grade);
      if (ga !== gb) return ga - gb;
      if ((b.is_starred || 0) !== (a.is_starred || 0)) return (b.is_starred || 0) - (a.is_starred || 0);
      return (b.updated_at || '').localeCompare(a.updated_at || '');
    });
    const payload = { savedAt: new Date().toLocaleString('ko-KR'), count: items.length, items };
    try { await chrome.storage.local.set({ [STORAGE_KEY]: payload }); } catch (_) {}
    return payload;
  };

  // On-page floating progress pill (visible while collecting or on 403 alert even after popup closes)
  let pillEl = null;
  const ensurePill = () => {
    if (pillEl && document.contains(pillEl)) return pillEl;
    pillEl = document.createElement('div');
    pillEl.id = 'kmong-crm-auto-pill';
    pillEl.style.cssText = [
      'position:fixed', 'left:16px', 'bottom:16px', 'z-index:2147483641',
      'background:#0f172a', 'color:#f8fafc', 'border:1px solid #334155',
      'border-radius:10px', 'padding:10px 13px', 'max-width:410px',
      'box-shadow:0 8px 24px rgba(15,23,42,.35)', 'font-family:"Malgun Gothic",-apple-system,sans-serif',
      'font-size:12px', 'line-height:1.45', 'display:none', 'align-items:center', 'gap:10px',
    ].join(';');
    pillEl.innerHTML = `
      <div style="flex:1;min-width:0;">
        <div id="kmongPillTitle" style="font-weight:800;font-size:12px;color:#93c5fd;">크몽 CRM 안전 수집</div>
        <div id="kmongPillMsg" style="margin-top:2px;word-break:keep-all;">대기 중</div>
      </div>
      <button id="kmongPillBtn" style="border:none;border-radius:7px;padding:6px 10px;font-weight:700;font-size:11.5px;cursor:pointer;background:#dc2626;color:#fff;white-space:nowrap;">중지</button>
    `;
    document.documentElement.appendChild(pillEl);
    pillEl.querySelector('#kmongPillBtn').addEventListener('click', () => {
      if (running) {
        stopFlag = true;
        progress.message = '중지 요청됨 · 현재 작업 마무리 후 저장 중...';
        updatePill();
      } else {
        pillEl.style.display = 'none';
      }
    });
    return pillEl;
  };

  const updatePill = () => {
    try {
      const el = ensurePill();
      const titleEl = el.querySelector('#kmongPillTitle');
      const msgEl = el.querySelector('#kmongPillMsg');
      const btnEl = el.querySelector('#kmongPillBtn');

      if (!progress.running && !progress.rateLimited && !progress.doneCount && progress.message === '대기 중') {
        el.style.display = 'none';
        return;
      }
      el.style.display = 'flex';
      if (progress.rateLimited) {
        el.style.background = '#7f1d1d';
        el.style.borderColor = '#ef4444';
        titleEl.textContent = '⚠️ 크몽 요청 제한 감지 · 즉시 중단됨';
        titleEl.style.color = '#fecaca';
      } else if (progress.cooldownLeftSec > 0) {
        el.style.background = '#1e293b';
        el.style.borderColor = '#3b82f6';
        titleEl.textContent = `⏳ 403 방지 자동 휴식 중 (${progress.round || 1}회차 완료)`;
        titleEl.style.color = '#93c5fd';
      } else if (progress.running) {
        el.style.background = '#0f172a';
        el.style.borderColor = '#334155';
        titleEl.textContent = progress.mode === 'auto'
          ? `🔄 안전 연속 자동 수집 (${progress.round || 1}회차 · 누적 ${progress.doneCount || 0}명)`
          : '🛡️ 크몽 안전 수집 진행 중';
        titleEl.style.color = '#86efac';
      } else {
        el.style.background = '#064e3b';
        el.style.borderColor = '#10b981';
        titleEl.textContent = '✅ 크몽 수집 완료';
        titleEl.style.color = '#a7f3d0';
      }
      msgEl.textContent = progress.message || '';
      btnEl.textContent = progress.running ? '중지' : '닫기';
      btnEl.style.background = progress.running ? '#dc2626' : '#334155';
    } catch (_) {}
  };

  const notify = () => {
    updatePill();
    try { chrome.runtime.sendMessage({ type: 'SIMPLE_PROGRESS', progress: { ...progress } }); } catch (_) {}
  };

  const formatMmSs = (sec) => {
    const s = Math.max(0, Math.ceil(sec));
    const m = Math.floor(s / 60);
    const r = s % 60;
    return `${String(m).padStart(2, '0')}:${String(r).padStart(2, '0')}`;
  };

  const compactMsgs = (msgs = []) => msgs.slice(-20).map((m) => ({
    sender: m.sender || 'PARTNER',
    body: clean(m.body).slice(0, 500),
    is_order_event: m.is_order_event ? 1 : 0,
  }));

  const run = async (mode = 'hot') => {
    if (running) return;
    running = true;
    stopFlag = false;
    rateLimitedStatus = 0;
    await hydrate();

    const isAuto = mode === 'auto';
    const isFull = mode === 'full' || isAuto;
    const hotScanLimit = 25;
    const batchLimit = isFull ? 20 : 15;
    const maxRounds = isAuto ? 60 : 1;
    // Polite human-like delays to avoid Kmong temporary 403 rate-limits
    const minDelay = isFull ? 4200 : 3200;
    const maxDelay = isFull ? 7200 : 5200;

    let wakeLock = null;
    if (isAuto && navigator.wakeLock && typeof navigator.wakeLock.request === 'function') {
      try { wakeLock = await navigator.wakeLock.request('screen'); } catch (_) {}
    }

    progress = {
      running: true,
      mode,
      round: 1,
      step: 0,
      total: batchLimit,
      doneCount: 0,
      skippedCount: 0,
      cooldownLeftSec: 0,
      rateLimited: false,
      message: isAuto
        ? '🔄 안전 연속 수집 시작 (20명 수집 → 자동 90초 휴식 반복)...'
        : (isFull ? '안전 이어하기: 신규/미수집 20명 탐색 중...' : '최근 25개 대화 확인 중...'),
    };
    notify();

    try {
      const sidebar = findSidebar();
      let lastScrollAnchor = 0;
      let totalSkippedAll = 0;
      let totalScannedAll = 0;
      let reachedAnyCap = false;
      let finishedAllNaturally = false;

      for (let round = 1; round <= maxRounds; round++) {
        if (stopFlag || rateLimitedStatus) break;
        progress.round = round;
        progress.cooldownLeftSec = 0;

        if (sidebar) {
          // On round 2+, start near previous scroll anchor instead of re-scrolling from top every round
          const startPos = round === 1 ? 0 : Math.max(0, lastScrollAnchor - Math.floor((sidebar.clientHeight || 400) * 0.8));
          sidebar.scrollTop = startPos;
        }
        await sleep(550);

        const seenIg = new Set();
        const queue = [];
        let scannedCount = 0;
        let roundSkipped = 0;
        let reachedBatchCap = false;
        let listDirty = false;
        const maxScrolls = isAuto ? 240 : (isFull ? 80 : 5);
        let stale = 0;

        for (let s = 0; s <= maxScrolls; s++) {
          if (stopFlag || rateLimitedStatus) break;
          for (const el of getSidebarRows(sidebar)) {
            const r = parseRowStrict(el);
            if (!r || seenIg.has(r.inbox_group_id)) continue;
            seenIg.add(r.inbox_group_id);
            scannedCount += 1;

            const prev = dbMap.get(r.inbox_group_id);
            const unchanged = prev
              && prev.crawl_status === 'DONE'
              && clean(prev.last_msg_preview) === clean(r.last_msg_preview);
            if (unchanged) {
              prev.last_msg_at = r.last_msg_at || prev.last_msg_at;
              roundSkipped += 1;
            } else {
              // Save list-level customer record immediately so data accumulates from second 1
              if (upsertListRoom(r)) listDirty = true;
              if (queue.length < batchLimit) {
                queue.push(r);
              } else {
                reachedBatchCap = true;
              }
            }

            if (!isFull && scannedCount >= hotScanLimit) break;
          }

          if (listDirty) {
            listDirty = false;
            await persist();
          }

          progress.step = Math.min(queue.length, batchLimit);
          progress.total = batchLimit;
          progress.message = isAuto
            ? `[${round}회차] 목록 확인 중... (발견 ${scannedCount}명 · 전체저장 ${dbMap.size}명 · 이번 배치 ${queue.length}/${batchLimit}명)`
            : `목록 확인 중... (발견 ${scannedCount}명 · 전체저장 ${dbMap.size}명 · 상세수집 ${queue.length}/${batchLimit}명)`;
          notify();

          if (queue.length >= batchLimit) {
            reachedBatchCap = true;
            if (sidebar) lastScrollAnchor = sidebar.scrollTop;
            break;
          }
          if (!isFull && scannedCount >= hotScanLimit) break;
          if (s === maxScrolls || !sidebar) break;

          const prevTop = sidebar.scrollTop;
          const prevH = sidebar.scrollHeight;
          sidebar.scrollTop = Math.min(sidebar.scrollTop + Math.max(sidebar.clientHeight * 0.85, 350), sidebar.scrollHeight);
          await randomSleep(1400, 2200);
          if (sidebar.scrollTop > prevTop + 5 || sidebar.scrollHeight > prevH + 5) stale = 0;
          else if (++stale >= 3) break;
        }

        if (sidebar && !reachedBatchCap) lastScrollAnchor = sidebar.scrollTop;
        totalScannedAll = Math.max(totalScannedAll, scannedCount);
        totalSkippedAll = Math.max(totalSkippedAll, roundSkipped);
        progress.skippedCount = totalSkippedAll;

        if (rateLimitedStatus || stopFlag) break;

        if (queue.length === 0) {
          finishedAllNaturally = true;
          break;
        }

        progress.step = 0;
        progress.total = queue.length;
        let roundDone = 0;

        for (let i = 0; i < queue.length; i++) {
          if (stopFlag || rateLimitedStatus) break;
          const room = queue[i];
          progress.step = i + 1;
          progress.message = isAuto
            ? `[${round}회차 · ${i + 1}/${queue.length}] 안전 수집 중 · ${room.nickname || room.inbox_group_id} (누적 ${progress.doneCount}명)`
            : `안전 수집 중 (${i + 1}/${queue.length}) · ${room.nickname || room.inbox_group_id}`;
          notify();

          const prev = dbMap.get(room.inbox_group_id);
          const eng = E();
          let msgs = [];
          let opened = false;
          let aborted = false;
          if (/크몽|매니저|셀러성장|kmong|고객센터|운영자/i.test(room.nickname)) {
            opened = true;
          } else {
            const res = await scrapeMessages(room, sidebar, minDelay, maxDelay);
            msgs = res.messages;
            opened = res.opened;
            aborted = Boolean(res.aborted);
          }

          // Do not save an incomplete record if aborted by 403/429 or manual stop
          if (rateLimitedStatus || aborted) break;

          const analysis = eng.analyzeLead(
            { ...room, outreach_status: (prev && prev.outreach_status) || '미발송' },
            msgs
          );
          const preservedStatus = (prev && prev.outreach_status && prev.outreach_status !== '미발송')
            ? prev.outreach_status
            : (analysis.priority_grade === 'SKIP' ? '제외' : '미발송');

          dbMap.set(room.inbox_group_id, {
            ...room,
            crawl_status: opened ? 'DONE' : 'ERROR',
            outreach_status: preservedStatus,
            memo: (prev && prev.memo) || '',
            manual_stage: (prev && prev.manual_stage) || '',
            recent_msgs: msgs.length ? compactMsgs(msgs) : ((prev && prev.recent_msgs) || []),
            analysis,
            updated_at: new Date().toISOString(),
          });

          if (opened) {
            progress.doneCount += 1;
            roundDone += 1;
          }
          await persist();
        }

        if (rateLimitedStatus || stopFlag) break;

        if (!reachedBatchCap) {
          finishedAllNaturally = true;
          break;
        }
        reachedAnyCap = true;

        // If single-batch mode ('full' or 'hot'), stop after 1 batch
        if (!isAuto || round >= maxRounds) break;

        // Auto-Cooldown between rounds (85 ~ 100s natural randomized rest, interruptible within 200ms)
        const cooldownSec = Math.floor(85 + Math.random() * 16);
        for (let left = cooldownSec; left > 0; left--) {
          if (stopFlag || rateLimitedStatus) break;
          progress.cooldownLeftSec = left;
          progress.message = `⏳ 403 방지 자동 휴식 중... 다음 ${round + 1}회차까지 ${formatMmSs(left)} (누적 ${progress.doneCount}명 저장됨)`;
          notify();
          await sleep(1000);
        }
        progress.cooldownLeftSec = 0;
        if (stopFlag || rateLimitedStatus) break;
      }

      if (rateLimitedStatus) {
        progress.rateLimited = true;
        progress.cooldownLeftSec = 0;
        progress.message = `⚠️ 크몽 요청 제한(${rateLimitedStatus}) 감지되어 즉시 멈췄습니다. 지금까지 ${dbMap.size}명 저장됨 · 5~10분 뒤 다시 [이어하기] 해주세요.`;
      } else if (stopFlag) {
        progress.cooldownLeftSec = 0;
        progress.message = `중지됨 (이번 ${progress.doneCount}명 · 전체 ${dbMap.size}명 저장 · 다음 실행 시 자동으로 이어하기)`;
      } else if (finishedAllNaturally && totalScannedAll === 0 && progress.doneCount === 0) {
        progress.message = `⚠️ 크몽 대화 목록을 못 찾았어요 (목록창=${sidebar ? '감지됨' : '미감지'}). 크몽 메시지함(kmong.com/inboxes)에서 F5 새로고침 후 다시 눌러주세요.`;
      } else if (finishedAllNaturally && progress.doneCount === 0) {
        progress.message = `이미 최신 상태입니다! (기존 ${totalSkippedAll}명 변동 없음 · 전체 ${dbMap.size}명 저장됨)`;
      } else if (finishedAllNaturally) {
        progress.message = `🎉 전체 수집 완료! 총 ${progress.doneCount}명 신규·최신화 (전체 ${dbMap.size}명 저장됨)`;
      } else if (reachedAnyCap) {
        progress.message = `✅ 안전 1회분(${progress.doneCount}명) 저장 완료! (전체 ${dbMap.size}명) 1~2분 쉬었다가 다시 누르거나 [🔄 끝까지 자동 모으기]를 이용하세요.`;
      } else {
        progress.message = `완료! 신규·최신화 ${progress.doneCount}명 · 전체 ${dbMap.size}명 저장됨`;
      }
    } catch (err) {
      progress.message = `오류: ${err && err.message ? err.message : String(err)}`;
    } finally {
      if (wakeLock) {
        try { await wakeLock.release(); } catch (_) {}
      }
      running = false;
      progress.running = false;
      progress.cooldownLeftSec = 0;
      const saved = await persist();
      notify();
      try { chrome.runtime.sendMessage({ type: 'SIMPLE_DONE', progress: { ...progress }, saved }); } catch (_) {}
    }
  };

  // Passive Auto-Capture: automatically accumulates sidebar rooms & opened chats while user browses Kmong (0 extra requests!)
  let passiveActiveTimer = null;
  let lastPassiveUrl = '';
  let lastPassiveRowCount = -1;

  const passiveScanSidebar = () => {
    if (running || !/\/inboxes/i.test(location.pathname || '')) return;
    const sidebar = findSidebar();
    const rows = getSidebarRows(sidebar);
    if (!rows.length) return;
    let changed = false;
    for (const el of rows) {
      const r = parseRowStrict(el);
      if (r && upsertListRoom(r)) changed = true;
    }
    if (changed) schedulePassivePersist();
  };

  const passiveCaptureActiveRoom = () => {
    if (running || !/\/inboxes/i.test(location.pathname || '')) return;
    const eng = E();
    if (!eng) return;
    const params = parseParams(location.href);
    const keyId = params.ig || (params.pid ? `pid_${params.pid}` : '');
    if (!keyId) return;

    const sidebar = findSidebar();
    const chatPane = findChatPane(sidebar);
    const domMsgs = extractChatBubbles(chatPane, sidebar);
    const seen = new Set();
    const merged = [];
    for (const m of [...domMsgs, ...passiveThreadMsgs]) {
      const k = `${m.sender}|${clean(m.body).slice(0, 120)}`;
      if (m.body && !seen.has(k)) {
        seen.add(k);
        merged.push(m);
      }
    }
    if (!merged.length) return;

    const prev = dbMap.get(keyId);
    // Find matching sidebar row to get accurate nickname/time if not yet present
    let rowMeta = null;
    for (const el of getSidebarRows(sidebar)) {
      const p = parseRowStrict(el);
      if (p && (p.inbox_group_id === keyId || (params.pid && p.partner_id === params.pid))) {
        rowMeta = p;
        break;
      }
    }

    const recent30 = merged.slice(-30);
    const room = {
      inbox_group_id: keyId,
      partner_id: params.pid || (rowMeta && rowMeta.partner_id) || (prev && prev.partner_id) || '',
      nickname: (rowMeta && rowMeta.nickname) || (prev && prev.nickname) || `고객_${keyId}`,
      is_starred: (rowMeta && rowMeta.is_starred) || (prev && prev.is_starred) || 0,
      last_msg_at: (rowMeta && rowMeta.last_msg_at) || (prev && prev.last_msg_at) || '오늘',
      last_msg_preview: (rowMeta && rowMeta.last_msg_preview) || recent30[recent30.length - 1].body || (prev && prev.last_msg_preview) || '',
      last_sender: recent30[recent30.length - 1].sender || (prev && prev.last_sender) || '',
      inbox_url: eng.buildInboxUrl(keyId, params.pid || (prev && prev.partner_id) || ''),
    };

    const analysis = eng.analyzeLead(
      { ...room, outreach_status: (prev && prev.outreach_status) || '미발송' },
      recent30
    );
    const preservedStatus = (prev && prev.outreach_status && prev.outreach_status !== '미발송')
      ? prev.outreach_status
      : (analysis.priority_grade === 'SKIP' ? '제외' : '미발송');

    dbMap.set(keyId, {
      ...room,
      crawl_status: 'DONE',
      outreach_status: preservedStatus,
      memo: (prev && prev.memo) || '',
      manual_stage: (prev && prev.manual_stage) || '',
      recent_msgs: compactMsgs(recent30),
      analysis,
      updated_at: new Date().toISOString(),
    });
    schedulePassivePersist();
  };

  function schedulePassiveActiveCapture() {
    clearTimeout(passiveActiveTimer);
    passiveActiveTimer = setTimeout(passiveCaptureActiveRoom, 1200);
  }

  // Keep dbMap synced if user edits memos/status in Online Admin or Sidebar
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === 'local' && changes[STORAGE_KEY]) {
      const nv = changes[STORAGE_KEY].newValue;
      if (nv && Array.isArray(nv.items)) {
        for (const it of nv.items) {
          if (!it || !it.inbox_group_id) continue;
          const cur = dbMap.get(it.inbox_group_id);
          if (!cur) {
            dbMap.set(it.inbox_group_id, it);
          } else {
            if (it.memo !== undefined) cur.memo = it.memo;
            if (it.manual_stage !== undefined) cur.manual_stage = it.manual_stage;
            if (it.outreach_status !== undefined) cur.outreach_status = it.outreach_status;
          }
        }
      }
    }
  });

  // Start lightweight passive observer on Kmong inbox pages
  if (/\/inboxes/i.test(location.pathname || '')) {
    hydrate().then(() => {
      setTimeout(() => { passiveScanSidebar(); passiveCaptureActiveRoom(); }, 1500);
      setTimeout(() => { passiveScanSidebar(); passiveCaptureActiveRoom(); }, 4000);
    });
    setInterval(() => {
      if (running || !/\/inboxes/i.test(location.pathname || '')) return;
      const sidebar = findSidebar();
      const rows = getSidebarRows(sidebar);
      if (rows.length !== lastPassiveRowCount) {
        lastPassiveRowCount = rows.length;
        passiveScanSidebar();
      }
      if (location.href !== lastPassiveUrl) {
        lastPassiveUrl = location.href;
        const p = parseParams(location.href);
        const k = p.ig || (p.pid ? `pid_${p.pid}` : '');
        if (k !== passiveActiveKey) {
          passiveActiveKey = k;
          passiveThreadMsgs = [];
        }
        passiveScanSidebar();
        schedulePassiveActiveCapture();
      }
    }, 2500);
  }

  chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
    if (!msg || !msg.type) return;
    if (msg.type === 'SIMPLE_STATUS') {
      sendResponse({ ok: true, progress: { ...progress } });
      return true;
    }
    if (msg.type === 'SIMPLE_START') {
      run(msg.mode || 'hot');
      sendResponse({ ok: true });
      return true;
    }
    if (msg.type === 'SIMPLE_STOP') {
      stopFlag = true;
      sendResponse({ ok: true });
      return true;
    }
    if (msg.type === 'SIMPLE_CLEAR') {
      dbMap.clear();
      sendResponse({ ok: true });
      return true;
    }
  });
})();
