/**
 * Lightweight all-in-one Kmong CRM v4 analysis engine (100% local, zero server/API needed).
 * - Strict anti-field-shift helpers & partner_id URL builder
 * - 1st-pass SKIP rule filter ('크몽', '매니저', '셀러성장')
 * - Existing-client protection ('발행 완료', '납품', '결제', '작업 완료', '세금계산서')
 * - Agency (B2B wholesale) tagging
 * - Segment-specific custom scripts with anti-direct-deal policy filter
 */
(function (global) {
  const clean = (v) => (v == null ? '' : String(v).replace(/\s+/g, ' ').trim());

  const TIME_ONLY_RE = /^(?:\d{2,4}[./-]\d{1,2}[./-]\d{1,2}(?:\s+\d{1,2}:\d{2})?|(?:오전|오후)\s*\d{1,2}:\d{2}|\d{1,2}:\d{2}|방금(?:\s*전)?|어제|그제|\d+\s*(?:초|분|시간|일|주|개월)\s*전)$/;
  const STATUS_BADGE_RE = /^(?:거래중|거래\s*완료|결제\s*완료|구매\s*확정|작업\s*중|진행\s*중|취소|환불|견적\s*요청|미답변|답변\s*대기|NEW|N|즐겨찾기)$/i;
  const ORDER_EVENT_RE = /결제\s*완료|결제가\s*완료|결제되었습니다|맞춤\s*결제|안전\s*결제|주문\s*번호|주문번호|주문서|거래가\s*시작|거래\s*시작|작업물\s*발송|작업물을\s*발송|납품\s*완료|납품했습니다|발행\s*완료|발행완료|작업\s*완료|작업완료|구매\s*확정|거래\s*완료|세금계산서|총\s*결제금액|결제\s*금액|주문\s*금액/i;

  const SKIP_NICK_RE = /크몽|매니저|셀러성장|kmong|고객센터|운영자/i;
  const NEGATIVE_ORDER_RE = /(?:진행\s*중인?\s*(?:주문|거래|작업)|주문\s*(?:내역|정보)?|결제\s*(?:내역|정보)?|거래\s*(?:내역|정보)?)\s*(?:이|가)?\s*(?:없음|없습니다|존재하지\s*않)/g;
  const DELIVERED_RE = /발행\s*완료|납품\s*완료|납품했|납품\s*드|작업\s*완료|작업물\s*발송|작업물을\s*발송|구매\s*확정|거래\s*완료|세금계산서/;
  const PAID_RE = /결제\s*완료|결제가\s*완료|결제되었습니다|결제했습니다|입금\s*완료|주문\s*번호|주문번호|거래가\s*시작|결제\s*진행/;
  const AGENCY_RE = /대행사|에이전시|agency|실행사|광고\s*대행|마케팅\s*대행|바이럴\s*사|클라이언트|광고주\s*분|광고주\s*쪽|도매|월\s*물량|월\s*\d+\s*건|대량\s*배포|실행\s*파트너|하청/i;
  const DIRECT_DEAL_RE = /01[016789][-.\s]?\d{3,4}[-.\s]?\d{4}|[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}|카톡|카카오톡|오픈채팅|오픈카톡|직거래|외부\s*결제|계좌\s*이체|계좌로\s*입금|전화번호|휴대폰\s*번호|연락처\s*(?:남겨|알려|보내|주세)|문자\s*주세|따로\s*연락/gi;
  const URL_RE = /https?:\/\/[^\s<>"'()]+|(?:www\.)?[a-zA-Z0-9-]+\.(?:co\.kr|kr|com|net|io|shop|store)(?:\/[^\s<>"'()]*)?/g;
  const BUDGET_RE = /\d{1,4}(?:,\d{3})*(?:\.\d+)?\s*(?:억|천만|백만|만)\s*원?|\d{1,3}(?:,\d{3})+\s*원|\d{5,9}\s*원/g;

  const INDUSTRIES = [
    ['병원/의료', /병원|의원|치과|피부과|성형외과|한의원|정형외과|안과|클리닉|임플란트/],
    ['법률/세무', /변호사|법무법인|법률|세무사|회계사|노무사|행정사/],
    ['쇼핑몰/이커머스', /쇼핑몰|스마트스토어|쿠팡|자사몰|이커머스|스토어|화장품|건강기능식품/],
    ['F&B/매장', /맛집|식당|카페|프랜차이즈|음식점|매장|플레이스|미용실|필라테스|헬스장/],
    ['부동산/시공', /부동산|분양|인테리어|시공|이사|청소|입주청소|철거|건축/],
    ['교육/학원', /학원|강의|교육|컨설팅|코칭|과외|어학원/],
    ['IT/개발', /앱\s*개발|웹\s*개발|SaaS|솔루션|프로그램|자동화|홈페이지/i],
    ['마케팅/대행', /대행사|마케팅|에이전시|실행사|광고\s*대행|블로그\s*배포|언론\s*홍보/],
  ];

  function buildInboxUrl(ig, pid) {
    const a = clean(ig);
    const b = clean(pid);
    if (!a && !b) return '';
    return `https://kmong.com/inboxes?inbox_group_id=${a}&partner_id=${b}`;
  }

  function isWithin24Hours(timeText) {
    const t = clean(timeText);
    if (!t) return false;
    if (/방금|초\s*전|분\s*전|시간\s*전|오전|오후|^\d{1,2}:\d{2}$/.test(t)) return true;
    const m = t.match(/(\d{4})[./-](\d{1,2})[./-](\d{1,2})/);
    if (m) {
      const dt = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
      return (Date.now() - dt.getTime()) <= 36 * 3600 * 1000;
    }
    return false;
  }

  function isDormant(timeText) {
    const t = clean(timeText);
    if (!t) return false;
    const dm = t.match(/(\d+)\s*일\s*전/);
    if (dm && Number(dm[1]) >= 30) return true;
    if (/개월\s*전/.test(t)) return true;
    const m = t.match(/(\d{4})[./-](\d{1,2})[./-](\d{1,2})/);
    if (m) {
      const dt = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
      return (Date.now() - dt.getTime()) >= 30 * 86400000;
    }
    return false;
  }

  function extractRefs(messages) {
    const full = messages.map((m) => m.body || '').join('\n');
    const found = [];
    const urls = full.match(URL_RE) || [];
    for (const u of urls) {
      const c = u.replace(/[.,;:!?)]+$/, '');
      if (!c.toLowerCase().includes('kmong.com') && !found.includes(c)) found.push(c);
    }
    const kwRe = /키워드\s*[:：\-]?\s*['"`]?([가-힣A-Za-z0-9\s,/]{2,35})['"`]?/g;
    let match;
    while ((match = kwRe.exec(full)) !== null) {
      const kw = clean(match[1]).replace(/^[,./]+|[,./]+$/g, '');
      if (kw.length >= 2 && !found.includes(kw)) found.push(kw);
    }
    return found.slice(0, 5).join(', ');
  }

  function buildScript({ nickname, customerType, stage, industry, refs, lastPartnerMsg }) {
    if (customerType === '비타깃') return '';
    const name = clean(nickname) ? `${clean(nickname).split(/\s+/)[0].slice(0, 15)}님` : '고객님';

    let raw = '';
    if (customerType === '대행사') {
      const focus = industry ? `(${industry}) ` : '';
      raw = `안녕하세요 ${name}, ${focus}클라이언트 프로젝트 실행 파트너가 필요하실 때 월 물량 기준 도매 단가와 전용 마감 라인으로 협업 가능합니다.\n필요하신 월 건수나 주력 업종만 크몽 메시지로 남겨주시면 대행사 전용 단가표 바로 안내드리겠습니다.`;
    } else if (customerType === '기존거래처') {
      const topic = refs || (industry ? `${industry} 작업` : '지난 진행 건');
      raw = `안녕하세요 ${name}, 지난번 진행해 드린 [${topic}] 건은 잘 운영되고 계신가요?\n기존 거래 고객님 대상으로 현재 노출·색인 상태 무료 점검을 도와드리고 있는데, 확인 후 보완이나 연장·추가 진행안까지 가볍게 정리해 드릴까요?`;
    } else {
      const quote = clean(lastPartnerMsg).slice(0, 42);
      const l1 = quote
        ? `안녕하세요 ${name}, 지난번 말씀 주신 "${quote}" (${industry || '문의 건'}) 관련해 안부 여쭙니다.`
        : `안녕하세요 ${name}, 지난번 문의 주신 ${industry || '크몽 프로젝트'} 건 진행 방향 정해지셨을지 확인차 연락드렸습니다.`;
      if (stage === '진행중') {
        raw = `${l1}\n현재 일정에 맞춰 순조롭게 진행 중이며, 추가 확인 사항은 크몽 메시지로 편하게 말씀해 주세요.`;
      } else {
        raw = `${l1}\n부담 없이 현재 상태의 핵심 개선 포인트 1가지만 무료 진단으로 먼저 짚어드릴 수 있습니다.\n확인 원하시는 링크나 핵심 키워드 1개만 크몽 메시지로 남겨주시면 바로 봐드리겠습니다!`;
      }
    }
    return raw.replace(DIRECT_DEAL_RE, '크몽 메시지').replace(/\s{2,}/g, ' ').trim();
  }

  function analyzeLead(room, messages = []) {
    const nickname = clean(room.nickname);

    // 1st-pass Rule Filter: Kmong system / manager accounts -> immediate SKIP
    if (SKIP_NICK_RE.test(nickname)) {
      return {
        customer_type: '비타깃',
        stage: '단순문의',
        industry: '플랫폼/운영',
        mentioned_keywords_or_urls: '',
        estimated_budget: '',
        drop_reason: '크몽 운영/매니저 계정',
        priority_grade: 'SKIP',
        action_strategy: '발송 제외',
        custom_script: '',
        is_hot_24h: false,
        msg_count: messages.length,
      };
    }

    const fullText = messages.map((m) => m.body || '').join('\n') || clean(room.last_msg_preview);
    const safeText = fullText.replace(NEGATIVE_ORDER_RE, ' ');
    const combined = `${nickname}\n${safeText}`;

    const hasOrder = messages.some((m) => m.is_order_event);
    const hasDelivered = DELIVERED_RE.test(safeText);
    const hasPaid = PAID_RE.test(safeText) || hasOrder;
    const isAgency = AGENCY_RE.test(combined);
    const hasQuote = /견적|단가|비용|금액|예산|패키지|일정|납기|제안/.test(safeText);

    let industry = '';
    for (const [label, re] of INDUSTRIES) {
      if (re.test(combined)) { industry = label; break; }
    }
    const refs = extractRefs(messages);
    const budgets = [...new Set((fullText.match(BUDGET_RE) || []).map(clean))].slice(0, 3).join(', ');

    let customerType = '실광고주';
    let stage = '단순문의';
    let grade = 'B';

    if (isAgency) {
      customerType = '대행사';
      stage = hasDelivered ? '납품완료' : (hasPaid ? '진행중' : (hasQuote ? '견적이탈' : '단순문의'));
      grade = 'S';
    } else if (hasDelivered) {
      customerType = '기존거래처';
      stage = '납품완료';
      grade = 'S';
    } else if (hasPaid) {
      customerType = '기존거래처';
      stage = '진행중';
      grade = 'A';
    } else if (hasQuote || budgets) {
      customerType = '실광고주';
      stage = '견적이탈';
      grade = (room.is_starred || budgets || isWithin24Hours(room.last_msg_at)) ? 'S' : 'A';
    } else if (isDormant(room.last_msg_at)) {
      customerType = '실광고주';
      stage = '장기휴면';
      grade = 'C';
    }

    const dropParts = [];
    if (/비싸|부담|예산|할인|네고/.test(safeText)) dropParts.push('예산 부담');
    if (/내부\s*검토|대표님|팀장|회의|상의/.test(safeText)) dropParts.push('내부 검토');
    if (/타업체|비교|다른\s*곳/.test(safeText)) dropParts.push('타업체 비교');
    if (!dropParts.length && stage === '견적이탈' && room.last_sender === 'ME') dropParts.push('견적 후 미응답');
    const dropReason = dropParts.join(', ');

    let strategy = '';
    if (customerType === '대행사') strategy = '대행사(B2B도매) · 월 물량 실행 파트너 협업 제안';
    else if (customerType === '기존거래처') strategy = '기존거래처 · 노출/색인 무료 점검 후 연장·추가 제안';
    else if (stage === '견적이탈') strategy = '견적이탈 실광고주 · 니즈 1줄 인용 + 무료 진단 1포인트';
    else strategy = '초기/휴면 리드 · 무료 진단 1포인트로 대화 재개';

    const partnerMsgs = messages.filter((m) => m.sender === 'PARTNER' && clean(m.body).length >= 6);
    const lastPartnerMsg = partnerMsgs.length ? partnerMsgs[partnerMsgs.length - 1].body : clean(room.last_msg_preview);

    const customScript = buildScript({
      nickname,
      customerType,
      stage,
      industry,
      refs,
      lastPartnerMsg,
    });

    return {
      customer_type: customerType,
      stage,
      industry,
      mentioned_keywords_or_urls: refs,
      estimated_budget: budgets,
      drop_reason: dropReason,
      priority_grade: grade,
      action_strategy: strategy,
      custom_script: customScript,
      is_hot_24h: isWithin24Hours(room.last_msg_at),
      msg_count: messages.length,
    };
  }

  global.KmongSimpleEngine = {
    TIME_ONLY_RE,
    STATUS_BADGE_RE,
    ORDER_EVENT_RE,
    buildInboxUrl,
    analyzeLead,
    clean,
  };
})(typeof window !== 'undefined' ? window : globalThis);
