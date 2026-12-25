/**
 * Kmong Simple CRM v2.0.0 — Revenue Conversion Engine (100% local, zero server/API needed)
 * Incorporates battle-tested Fiverr / Upwork / DM-CRM sales logics:
 *  1. Stalled-thread SLA triage (REPLY_URGENT / UPSELL_GOLD / HOT 1-3d / WARM 4-14d / COLD 15d+)
 *  2. Post-delivery golden upsell & 3-tier pricing inquiry templates
 *  3. Kmong seller fee reverse calculator & 3-tier quote ladder generator
 *  4. Real-time direct-deal / off-platform policy violation linter (including disguised spellings)
 *  5. Green-flag / Red-flag 0-10 lead scoring & keyword/industry Win-Rate analytics
 *  6. Kmong service listing (Gig) 0-100 conversion audit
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

  // Policy violation rules (Fiverr/Kmong off-platform & disguised spelling detector)
  const POLICY_RULES = [
    {
      id: 'phone',
      severity: 'high',
      label: '전화번호 / 우회 번호',
      regex: /01[016789][-.\s]?\d{3,4}[-.\s]?\d{4}|공일공|영일영|공\s*일\s*공/gi,
      suggestion: '크몽 메시지로 안내드릴게요',
      reason: '외부 연락처 직접/우회 표기는 계정 제재 위험이 높습니다.',
    },
    {
      id: 'kakao',
      severity: 'high',
      label: '카카오톡 / 오픈채팅',
      regex: /카\s*카\s*오\s*톡|카\s*톡|ㅋ\s*ㅌ|오픈\s*채팅|오픈\s*카톡|옵챗|텔레그램|라인\s*아이디|인스타\s*디엠|DM\s*주세/gi,
      suggestion: '크몽 채팅창에서 바로 소통 가능해요',
      reason: '외부 메신저 유도는 크몽 직거래 정책 위반 대상입니다.',
    },
    {
      id: 'bank_direct',
      severity: 'high',
      label: '계좌이체 / 직거래 유도',
      regex: /직거래|외부\s*결제|계좌\s*이체|계좌번호|계좌로\s*입금|무통장\s*입금|수수료\s*빼고|현금\s*결제/gi,
      suggestion: '크몽 안전결제(맞춤결제창)로 진행해 드릴게요',
      reason: '외부 결제·수수료 우회 언급은 즉시 페널티 사유입니다.',
    },
    {
      id: 'email',
      severity: 'high',
      label: '이메일 주소',
      regex: /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}|네이버\s*메일|지메일\s*주소/gi,
      suggestion: '크몽 파일 첨부 기능으로 전달해 드릴게요',
      reason: '이메일 주소 공유는 외부 연락처 노출로 감지될 수 있습니다.',
    },
    {
      id: 'external_call',
      severity: 'medium',
      label: '외부 통화 / 줌 / 연락처 요청',
      regex: /연락처\s*(?:남겨|알려|보내|주세)|전화\s*(?:드리|주세|통화)|문자\s*주세|따로\s*연락|줌\s*미팅|구글\s*밋|zoom|디스코드|discord/gi,
      suggestion: '크몽 안심번호(또는 크몽 메시지)로 상담 가능합니다',
      reason: '외부 통화/화상 미팅 유도는 크몽 정책 주의 항목입니다.',
    },
  ];

  function buildInboxUrl(ig, pid) {
    const a = clean(ig);
    const b = clean(pid);
    if (!a && !b) return '';
    return `https://kmong.com/inboxes?inbox_group_id=${a}&partner_id=${b}`;
  }

  /**
   * Estimate days elapsed from Korean relative/absolute Kmong timestamp.
   * Returns null if unparseable.
   */
  function parseDaysSince(timeText, nowMs = Date.now()) {
    const t = clean(timeText);
    if (!t) return null;
    if (/방금|초\s*전/.test(t)) return 0;
    const minM = t.match(/(\d+)\s*분\s*전/);
    if (minM) return Number(minM[1]) / 1440;
    const hrM = t.match(/(\d+)\s*시간\s*전/);
    if (hrM) return Number(hrM[1]) / 24;
    if (/^(?:오전|오후)\s*\d{1,2}:\d{2}$|^\d{1,2}:\d{2}$/.test(t)) return 0.1;
    if (/^어제/.test(t)) return 1;
    if (/^그제/.test(t)) return 2;
    const dayM = t.match(/(\d+)\s*일\s*전/);
    if (dayM) return Number(dayM[1]);
    const wkM = t.match(/(\d+)\s*주\s*전/);
    if (wkM) return Number(wkM[1]) * 7;
    const moM = t.match(/(\d+)\s*개월\s*전/);
    if (moM) return Number(moM[1]) * 30;
    const yrM = t.match(/(\d+)\s*년\s*전/);
    if (yrM) return Number(yrM[1]) * 365;

    // YYYY.MM.DD or YY.MM.DD
    const fullDate = t.match(/(\d{2,4})[./-](\d{1,2})[./-](\d{1,2})/);
    if (fullDate) {
      let y = Number(fullDate[1]);
      if (y < 100) y += 2000;
      const dt = new Date(y, Number(fullDate[2]) - 1, Number(fullDate[3]));
      if (!Number.isNaN(dt.getTime())) {
        return Math.max(0, (nowMs - dt.getTime()) / 86400000);
      }
    }
    // MM.DD (assume current year, or previous year if future)
    const md = t.match(/^(\d{1,2})[./-](\d{1,2})$/);
    if (md) {
      const now = new Date(nowMs);
      let dt = new Date(now.getFullYear(), Number(md[1]) - 1, Number(md[2]));
      if (dt.getTime() > nowMs + 86400000) {
        dt = new Date(now.getFullYear() - 1, Number(md[1]) - 1, Number(md[2]));
      }
      return Math.max(0, (nowMs - dt.getTime()) / 86400000);
    }
    return null;
  }

  function isWithin24Hours(timeText) {
    const d = parseDaysSince(timeText);
    return d != null && d <= 1.2;
  }

  function isDormant(timeText) {
    const d = parseDaysSince(timeText);
    return d != null && d >= 30;
  }

  /**
   * Feature 2 + 3: Stalled-Thread SLA Triage & Post-Delivery Upsell Window
   */
  function computeSlaBand({ lastMsgAt, lastSender, stage, customerType, outreachStatus }) {
    if (customerType === '비타깃' || outreachStatus === '제외' || outreachStatus === '전환') {
      return {
        band: 'NONE',
        label: outreachStatus === '전환' ? '전환완료' : '제외',
        days: parseDaysSince(lastMsgAt),
        is_overdue_48h: false,
      };
    }

    const days = parseDaysSince(lastMsgAt);
    const d = days == null ? 0 : days;

    // Post-delivery golden upsell window (0 ~ 7 days after delivery)
    if (stage === '납품완료' && d <= 7 && outreachStatus !== '발송완료') {
      return {
        band: 'UPSELL_GOLD',
        label: '납품직후 업셀',
        days: Number(d.toFixed(1)),
        is_overdue_48h: d >= 2,
      };
    }

    // Buyer sent last message and we haven't replied yet
    if (lastSender === 'PARTNER' && d <= 14 && outreachStatus === '미발송') {
      return {
        band: 'REPLY_URGENT',
        label: d >= 2 ? '미답변 48h+' : '답변 시급',
        days: Number(d.toFixed(1)),
        is_overdue_48h: d >= 2 || d >= 0.25, // >6h unanswered buyer message flags attention
      };
    }

    // Quoted / active lead silent for 1 ~ 3 days -> HOT golden follow-up window
    if (d >= 1 && d <= 3.5) {
      return {
        band: 'HOT',
        label: `HOT (${Math.max(1, Math.round(d))}일)`,
        days: Number(d.toFixed(1)),
        is_overdue_48h: d >= 2 && outreachStatus === '미발송',
      };
    }

    // 4 ~ 14 days silent -> WARM context refresh needed
    if (d > 3.5 && d <= 14.5) {
      return {
        band: 'WARM',
        label: `WARM (${Math.round(d)}일)`,
        days: Number(d.toFixed(1)),
        is_overdue_48h: outreachStatus === '미발송',
      };
    }

    // 15+ days -> COLD fresh-angle re-entry
    if (d > 14.5) {
      return {
        band: 'COLD',
        label: `COLD (${Math.round(d)}일+)`,
        days: Number(d.toFixed(1)),
        is_overdue_48h: false,
      };
    }

    return {
      band: 'ACTIVE',
      label: '오늘 활성',
      days: Number(d.toFixed(1)),
      is_overdue_48h: false,
    };
  }

  /**
   * Feature 5: Green-Flag / Red-Flag 0-10 Lead Scoring
   */
  function scoreLeadSignals(room, messages = [], meta = {}) {
    const fullText = messages.map((m) => m.body || '').join('\n') || clean(room.last_msg_preview);
    const partnerText = messages.filter((m) => m.sender === 'PARTNER').map((m) => m.body || '').join('\n') || clean(room.last_msg_preview);
    const safeText = fullText.replace(NEGATIVE_ORDER_RE, ' ');

    let score = 5.0;
    const greenFlags = [];
    const redFlags = [];

    if (meta.isAgency) {
      score += 2.0;
      greenFlags.push('대행사/월 반복물량 (+2)');
    }
    if (meta.hasDelivered || meta.hasPaid) {
      score += 2.0;
      greenFlags.push('실제 결제·납품 이력 (+2)');
    }
    if (meta.budgets) {
      score += 1.5;
      greenFlags.push('구체적 예산 언급 (+1.5)');
    }
    if (meta.refs) {
      score += 1.0;
      greenFlags.push('URL·키워드 구체 공유 (+1)');
    }
    if (/일정|마감|까지|이번\s*주|다음\s*주|월\s*\d+회|장기|꾸준히|정기/.test(partnerText)) {
      score += 1.0;
      greenFlags.push('구체적 일정·지속 니즈 (+1)');
    }
    if (messages.length >= 6) {
      score += 0.5;
      greenFlags.push('깊은 상담 진행 (+0.5)');
    }
    if (room.is_starred) {
      score += 0.5;
      greenFlags.push('즐겨찾기 (+0.5)');
    }

    // Red flags
    if (/최저가|제일\s*싼|가장\s*저렴|무료로|공짜|서비스로\s*해주|깎아/.test(partnerText)) {
      score -= 2.0;
      redFlags.push('초저가/할인 압박 (-2)');
    }
    if (/오늘\s*당장|지금\s*바로\s*끝|몇\s*시간\s*내|당일\s*마감/.test(partnerText) && !meta.hasPaid) {
      score -= 1.0;
      redFlags.push('초급박 납기 (-1)');
    }
    if (messages.length <= 2 && partnerText.length <= 18 && /얼마|가격|견적|문의/.test(partnerText) && !meta.hasPaid && !meta.hasDelivered) {
      score -= 1.0;
      redFlags.push('단답 가격 찔러보기 (-1)');
    }
    if (/환불|취소|불만|클레임/.test(safeText) && !meta.hasDelivered) {
      score -= 1.5;
      redFlags.push('취소/환불 리스크 (-1.5)');
    }

    const finalScore = Math.max(0, Math.min(10, Math.round(score * 10) / 10));
    return { score: finalScore, greenFlags, redFlags };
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

  /**
   * Feature 2 + 3: Context & SLA-aware script builder
   */
  function buildScript({ nickname, customerType, stage, industry, refs, lastPartnerMsg, slaBand, isPriceQuestion }) {
    if (customerType === '비타깃') return '';
    const name = clean(nickname) ? `${clean(nickname).split(/\s+/)[0].slice(0, 15)}님` : '고객님';
    const topic = refs || (industry ? `${industry} 작업` : '진행 건');

    let raw = '';
    if (slaBand === 'UPSELL_GOLD') {
      // Fiverr Post-Delivery Upsell template (non-pushy, < 110 words)
      raw = `안녕하세요 ${name}, 지난번 전달드린 [${topic}] 결과물은 만족스럽게 활용하고 계신가요?\n혹시 다음 달 유지·보완이나 연관 추가 작업이 필요하실 때 기존 고객 전용 패키지로 가볍게 이어서 챙겨드릴 수 있어 편하게 말씀 남겨주세요!`;
    } else if (customerType === '대행사') {
      const focus = industry ? `(${industry}) ` : '';
      raw = `안녕하세요 ${name}, ${focus}클라이언트 프로젝트 실행 파트너가 필요하실 때 월 물량 기준 도매 단가와 전용 마감 라인으로 협업 가능합니다.\n필요하신 월 건수나 주력 업종만 크몽 메시지로 남겨주시면 대행사 전용 단가표 바로 안내드리겠습니다.`;
    } else if (customerType === '기존거래처') {
      raw = `안녕하세요 ${name}, 지난번 진행해 드린 [${topic}] 건은 잘 운영되고 계신가요?\n기존 거래 고객님 대상으로 현재 노출·상태 무료 점검을 도와드리고 있는데, 확인 후 보완이나 연장 진행안까지 가볍게 정리해 드릴까요?`;
    } else if (isPriceQuestion && (slaBand === 'REPLY_URGENT' || slaBand === 'ACTIVE')) {
      // Fiverr 3-tier pricing reply + 1 clarifying question
      raw = `안녕하세요 ${name}, 문의 감사합니다! 진행 범위에 따라 라이트(핵심 단건) / 스탠다드(표준 추천) / 프리미엄(집중·관리 포함) 3단계로 맞춤 구성해 드리고 있습니다.\n정확한 견적 안내를 위해 원하시는 목표(또는 참고 링크/일정) 1가지만 크몽 메시지로 알려주실 수 있을까요?`;
    } else if (slaBand === 'HOT') {
      // 1-3d golden window polite bump
      raw = `안녕하세요 ${name}, 지난번 안내드린 [${topic}] 견적 관련해 혹시 검토 중 궁금하시거나 일정·범위 조율이 필요한 부분이 있으실까요?\n예산에 맞춰 가볍게 시작하는 옵션도 가능하니 편하게 말씀 주세요!`;
    } else if (slaBand === 'COLD') {
      // 15d+ fresh-angle re-entry
      raw = `안녕하세요 ${name}, 예전에 문의 주셨던 ${industry || '프로젝트'} 관련해 최근 트렌드와 성과 사례가 업데이트되어 안부차 인사드립니다.\n혹시 지금 시점에 다시 검토 중이시라면 현재 상태 1포인트 무료 진단부터 부담 없이 봐드릴까요?`;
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

  function getQuickTemplates(room = {}, analysis = {}) {
    const nick = clean(room.nickname) ? `${clean(room.nickname).split(/\s+/)[0].slice(0, 15)}님` : '고객님';
    const topic = analysis.mentioned_keywords_or_urls || (analysis.industry ? `${analysis.industry} 작업` : '문의 건');
    return [
      {
        id: 'recommended',
        label: '맞춤 추천 멘트',
        text: analysis.custom_script || buildScript({ nickname: room.nickname, customerType: analysis.customer_type || '실광고주', stage: analysis.stage || '단순문의', industry: analysis.industry || '', refs: analysis.mentioned_keywords_or_urls || '', lastPartnerMsg: room.last_msg_preview || '', slaBand: analysis.sla_band || 'WARM' }),
      },
      {
        id: 'pricing3tier',
        label: '가격문의 3단 응답',
        text: `안녕하세요 ${nick}, 문의 감사합니다! 진행 범위에 따라 [라이트(단건)] / [스탠다드(표준 추천)] / [프리미엄(집중+관리)] 3가지로 구성해 드리고 있습니다.\n딱 맞는 패키지를 추천드릴 수 있게 원하시는 목표나 참고 링크 1가지만 크몽 메시지로 알려주실까요?`,
      },
      {
        id: 'upsell',
        label: '납품 직후 업셀',
        text: `안녕하세요 ${nick}, 전달드린 [${topic}] 결과물은 잘 적용되셨나요?\n기존 고객님께는 다음 달 유지·보완이나 연관 추가 작업을 전용 조건으로 챙겨드리고 있으니 필요하실 때 편하게 말씀 주세요!`,
      },
      {
        id: 'bump48h',
        label: '48h 견적 리마인드',
        text: `안녕하세요 ${nick}, 앞서 안내드린 [${topic}] 건 검토 중 궁금하신 점이나 범위·일정 조정이 필요하신 부분 있으실까요?\n부담 없는 라이트 옵션부터 시작도 가능하니 편하게 의견 남겨주세요!`,
      },
    ];
  }

  /**
   * Feature 4A: Kmong Fee Reverse Calculator & 3-Tier Quote Ladder
   * Kmong standard tiered commission estimate (VAT 10% included option)
   */
  function estimateKmongFee(grossPrice) {
    const g = Math.max(0, Number(grossPrice) || 0);
    // Kmong tiered fee structure (approximate):
    // <= 500,000 KRW: 20%, 500,001 ~ 2,000,000 KRW: 12%, > 2,000,000 KRW: 6%
    let fee = 0;
    if (g <= 500000) {
      fee = g * 0.20;
    } else if (g <= 2000000) {
      fee = 500000 * 0.20 + (g - 500000) * 0.12;
    } else {
      fee = 500000 * 0.20 + 1500000 * 0.12 + (g - 2000000) * 0.06;
    }
    return Math.round(fee);
  }

  function calcKmongQuote(targetNet, options = {}) {
    const net = Math.max(10000, Math.round(Number(targetNet) || 0));
    const hours = Math.max(0, Number(options.hours) || 0);
    const customFeeRate = options.feeRate != null && options.feeRate !== '' ? Number(options.feeRate) / 100 : null;

    let gross;
    let fee;
    if (customFeeRate != null && customFeeRate >= 0 && customFeeRate < 0.9) {
      gross = Math.ceil((net / (1 - customFeeRate)) / 1000) * 1000;
      fee = Math.round(gross * customFeeRate);
    } else {
      // Binary search for gross such that gross - estimateKmongFee(gross) >= net
      let lo = net;
      let hi = Math.ceil(net * 1.4);
      while (lo < hi) {
        const mid = Math.floor((lo + hi) / 2);
        if (mid - estimateKmongFee(mid) >= net) hi = mid;
        else lo = mid + 1;
      }
      gross = Math.ceil(lo / 1000) * 1000;
      fee = estimateKmongFee(gross);
    }

    const actualNet = gross - fee;
    const effectiveFeePct = gross > 0 ? Math.round((fee / gross) * 1000) / 10 : 0;
    const hourlyNet = hours > 0 ? Math.round(actualNet / hours) : 0;

    // 3-tier price ladder (Psychological anchoring: Basic 0.7x, Standard 1.0x [Anchor], Premium 1.6x)
    const roundMan = (v) => Math.max(10000, Math.round(v / 10000) * 10000);
    const basicPrice = roundMan(gross * 0.7);
    const standardPrice = roundMan(gross);
    const premiumPrice = roundMan(gross * 1.6);

    const fmt = (n) => `${Number(n).toLocaleString('ko-KR')}원`;
    const quoteText = [
      '요청하신 내용 기준으로 3가지 옵션을 정리해 드립니다. (크몽 안전결제 기준)',
      `1) 라이트 (${fmt(basicPrice)}) : 핵심 필수 작업 중심 · 빠른 1차 테스트용`,
      `2) 스탠다드 ★추천 (${fmt(standardPrice)}) : 표준 풀패키지 + 수정·피드백 포함`,
      `3) 프리미엄 (${fmt(premiumPrice)}) : 우선 마감 + 심화 확장 작업 + 사후 점검 포함`,
      '원하시는 옵션을 말씀해 주시면 바로 맞춤결제창 열어드리겠습니다!',
    ].join('\n');

    return {
      targetNet: net,
      grossPrice: gross,
      feeAmount: fee,
      effectiveFeePct,
      actualNet,
      hourlyNet,
      ladder: { basic: basicPrice, standard: standardPrice, premium: premiumPrice },
      quoteText,
    };
  }

  /**
   * Feature 4B: Real-Time Direct-Deal / Policy Violation Linter
   */
  function lintMessage(text) {
    const src = String(text || '');
    if (!src.trim()) return { safe: true, issues: [], sanitized: '' };

    const issues = [];
    let sanitized = src;

    for (const rule of POLICY_RULES) {
      const re = new RegExp(rule.regex.source, rule.regex.flags);
      let m;
      const seenMatches = new Set();
      while ((m = re.exec(src)) !== null) {
        const matched = m[0];
        const key = matched.toLowerCase();
        if (!seenMatches.has(key)) {
          seenMatches.add(key);
          issues.push({
            id: rule.id,
            severity: rule.severity,
            label: rule.label,
            matched,
            suggestion: rule.suggestion,
            reason: rule.reason,
          });
        }
      }
      sanitized = sanitized.replace(new RegExp(rule.regex.source, rule.regex.flags), rule.suggestion);
    }

    return {
      safe: issues.length === 0,
      highCount: issues.filter((i) => i.severity === 'high').length,
      issues,
      sanitized: sanitized.replace(/\s{2,}/g, ' ').trim(),
    };
  }

  /**
   * Feature 5B: Win-Rate & Funnel Analytics
   */
  function computeWinRates(items = []) {
    const actionable = items.filter((it) => it && it.analysis && it.analysis.priority_grade !== 'SKIP' && it.outreach_status !== '제외');
    const total = actionable.length;
    const sent = actionable.filter((it) => ['발송완료', '회신', '전환'].includes(it.outreach_status)).length;
    const replied = actionable.filter((it) => ['회신', '전환'].includes(it.outreach_status)).length;
    const won = actionable.filter((it) => it.outreach_status === '전환').length;
    const overdue48h = actionable.filter((it) => it.analysis && it.analysis.is_overdue_48h && it.outreach_status === '미발송').length;
    const upsellGold = actionable.filter((it) => it.analysis && it.analysis.sla_band === 'UPSELL_GOLD' && it.outreach_status !== '전환').length;

    const pct = (num, den) => (den > 0 ? Math.round((num / den) * 1000) / 10 : 0);

    const groupStats = (keyFn) => {
      const map = new Map();
      for (const it of actionable) {
        const k = keyFn(it) || '미분류';
        if (!map.has(k)) map.set(k, { name: k, total: 0, sent: 0, replied: 0, won: 0 });
        const row = map.get(k);
        row.total += 1;
        if (['발송완료', '회신', '전환'].includes(it.outreach_status)) row.sent += 1;
        if (['회신', '전환'].includes(it.outreach_status)) row.replied += 1;
        if (it.outreach_status === '전환') row.won += 1;
      }
      return Array.from(map.values())
        .map((r) => ({
          ...r,
          replyRate: pct(r.replied, r.sent || r.total),
          winRate: pct(r.won, r.sent || r.total),
        }))
        .sort((a, b) => (b.won - a.won) || (b.winRate - a.winRate) || (b.total - a.total));
    };

    // Keyword win-rate tracking
    const kwMap = new Map();
    for (const it of actionable) {
      const rawRefs = (it.analysis && it.analysis.mentioned_keywords_or_urls) || '';
      const tokens = rawRefs.split(/[,/]+/).map(clean).filter((t) => t.length >= 2 && !/^https?:\/\//i.test(t));
      for (const kw of tokens) {
        if (!kwMap.has(kw)) kwMap.set(kw, { keyword: kw, total: 0, won: 0 });
        const entry = kwMap.get(kw);
        entry.total += 1;
        if (it.outreach_status === '전환') entry.won += 1;
      }
    }
    const topKeywords = Array.from(kwMap.values())
      .map((k) => ({ ...k, winRate: pct(k.won, k.total) }))
      .sort((a, b) => (b.won - a.won) || (b.total - a.total))
      .slice(0, 10);

    return {
      funnel: {
        total,
        sent,
        replied,
        won,
        overdue48h,
        upsellGold,
        sendRate: pct(sent, total),
        replyRate: pct(replied, sent),
        winRate: pct(won, sent || total),
      },
      byIndustry: groupStats((it) => it.analysis && it.analysis.industry),
      bySegment: groupStats((it) => it.analysis && it.analysis.customer_type),
      bySla: groupStats((it) => (it.analysis && it.analysis.sla_label) || '일반'),
      topKeywords,
    };
  }

  /**
   * Feature 6: Kmong Service Listing (Gig) 0-100 Conversion Audit
   * 7-category rubric adapted from fiverr-gig-optimizer
   */
  function auditGigListing(input = {}) {
    const title = clean(input.title);
    const tags = String(input.tags || '').split(/[,\n#]+/).map(clean).filter(Boolean);
    const desc = String(input.description || '').trim();
    const pBasic = Number(input.basicPrice) || 0;
    const pStd = Number(input.standardPrice) || 0;
    const pPrem = Number(input.premiumPrice) || 0;
    const dBasic = clean(input.basicDesc);
    const dStd = clean(input.standardDesc);
    const dPrem = clean(input.premiumDesc);
    const faq = String(input.faq || '').trim();
    const reqs = String(input.requirements || '').trim();
    const mediaCount = Number(input.imageCount) || 0;
    const hasVideo = Boolean(input.hasVideo);

    const fixes = [];
    const breakdown = [];

    // 1. Title (20 pts)
    let titlePts = 0;
    if (title.length >= 12 && title.length <= 45) titlePts += 8;
    else if (title.length > 0) {
      titlePts += 4;
      fixes.push(title.length < 12 ? '제목이 너무 짧습니다 (15~40자 권장, 타깃+결과물 명시).' : `제목이 깁니다(${title.length}자). 모바일에서 잘리지 않게 40자 이내로 압축하세요.`);
    } else {
      fixes.push('서비스 제목을 입력하세요.');
    }
    if (/\d+|무료|보장|맞춤|전문|전환|매출|상위|완성|리포트|진단/.test(title)) titlePts += 6;
    else fixes.push('제목에 숫자(예: 3일 완성, 10건) 또는 고객이 얻는 구체적 결과(전환·상위노출·리포트)를 넣으세요.');
    if (!/해드립니다|최선|정성껏|저렴/.test(title) && title.length > 0) titlePts += 6;
    else if (title.length > 0) fixes.push('제목의 추상 표현("최선/정성껏/저렴")을 구체적 성과 표현으로 바꾸세요.');
    breakdown.push({ name: '제목 명확성·훅', score: titlePts, max: 20 });

    // 2. Tags (15 pts)
    let tagPts = 0;
    if (tags.length >= 5) tagPts += 10;
    else if (tags.length >= 3) {
      tagPts += 6;
      fixes.push(`검색 태그가 ${tags.length}개입니다. 크몽 검색 노출을 위해 5개 꽉 채우세요.`);
    } else {
      fixes.push('검색 태그를 최소 5개(핵심 키워드 + 세부 업종/목적 키워드) 입력하세요.');
    }
    const longTags = tags.filter((t) => t.length > 15);
    if (tags.length > 0 && longTags.length === 0) tagPts += 5;
    else if (longTags.length > 0) fixes.push(`태그가 너무 깁니다: ${longTags.join(', ')} (짧은 검색어 권장).`);
    breakdown.push({ name: '검색 태그 최적화', score: tagPts, max: 15 });

    // 3. Description (15 pts)
    let descPts = 0;
    if (desc.length >= 350) descPts += 5;
    else fixes.push(`상세 설명이 짧습니다(${desc.length}자). 최소 350자 이상으로 대상·제공내역·진행절차를 담으세요.`);
    const bullets = (desc.match(/(?:^|\n)\s*(?:[-•*✅✔▶]|\d+[.)])/g) || []).length;
    if (bullets >= 3) descPts += 5;
    else fixes.push('상세 설명에 글머리 기호(•, -, ✅) 3개 이상으로 제공 항목을 스캔하기 쉽게 정리하세요.');
    if (/문의|메시지|상담|진단|요청/.test(desc)) descPts += 5;
    else fixes.push('설명 하단에 명확한 행동유도(CTA: "결제 전 크몽 메시지로 링크 1개 보내주시면 무료 진단")를 넣으세요.');
    breakdown.push({ name: '상세설명·CTA', score: descPts, max: 15 });

    // 4. 3-Tier Packages (20 pts)
    let pkgPts = 0;
    if (pBasic > 0 && pStd > pBasic && pPrem > pStd) pkgPts += 10;
    else fixes.push('3단 패키지 가격이 STANDARD < DELUXE < PREMIUM 순으로 명확히 올라가게 구성하세요 (객단가 상승 핵심).');
    if (dBasic.length >= 10 && dStd.length >= 10 && dPrem.length >= 10 && dBasic !== dStd && dStd !== dPrem) pkgPts += 10;
    else fixes.push('3개 패키지의 제공 범위·차별화 포인트를 각각 다르게 구체적으로 적어주세요.');
    breakdown.push({ name: '3단 패키지 차별화', score: pkgPts, max: 20 });

    // 5. FAQ (10 pts)
    const faqLines = faq.split(/\n+/).map(clean).filter((l) => l.length >= 15);
    let faqPts = 0;
    if (faqLines.length >= 4) faqPts = 10;
    else if (faqLines.length >= 2) {
      faqPts = 6;
      fixes.push('FAQ(자주 묻는 질문)를 최소 3~4세트(환불/수정/준비물/기간) 추가해 구매 망설임을 없애세요.');
    } else {
      fixes.push('FAQ가 부족합니다. 의뢰인이 가장 많이 묻는 질문 3개 이상을 미리 답해두면 문의 전환율이 올라갑니다.');
    }
    breakdown.push({ name: '자주 묻는 질문(FAQ)', score: faqPts, max: 10 });

    // 6. Buyer Requirements (10 pts)
    let reqPts = 0;
    if (reqs.length >= 30) reqPts = 10;
    else if (reqs.length >= 10) {
      reqPts = 5;
      fixes.push('주문 전 의뢰인 준비사항(URL, 타깃, 참고 레퍼런스 등)을 좀 더 구체화하세요.');
    } else {
      fixes.push('주문 전 의뢰인 준비사항을 추가하면 불필요한 왕복과 작업 지연을 막을 수 있습니다.');
    }
    breakdown.push({ name: '사전 준비사항', score: reqPts, max: 10 });

    // 7. Visuals & Policy Cleanliness (10 pts)
    let visPts = 0;
    const lintCheck = lintMessage(`${title}\n${desc}\n${faq}`);
    if (mediaCount >= 3) visPts += 4;
    else fixes.push('포트폴리오·결과물 이미지를 최소 3장 이상(전/후 비교 또는 성과 캡처 포함) 등록하세요.');
    if (hasVideo) visPts += 3;
    else fixes.push('30초 이내 서비스 소개 영상/GIF를 추가하면 상위 경쟁자 대비 클릭률이 크게 올라갑니다.');
    if (lintCheck.safe) visPts += 3;
    else fixes.push(`정책 위반 의심 표현 감지됨: ${lintCheck.issues.map((i) => i.matched).join(', ')} → 즉시 제거하세요.`);
    breakdown.push({ name: '포트폴리오·정책안전', score: visPts, max: 10 });

    const totalScore = breakdown.reduce((s, b) => s + b.score, 0);
    const grade = totalScore >= 90 ? 'S' : totalScore >= 80 ? 'A' : totalScore >= 70 ? 'B' : totalScore >= 55 ? 'C' : 'D';
    return { totalScore, grade, breakdown, fixes, lintIssues: lintCheck.issues };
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
        lead_score: 0,
        green_flags: [],
        red_flags: ['플랫폼 알림 계정'],
        sla_band: 'NONE',
        sla_label: '제외',
        days_since_last: null,
        is_overdue_48h: false,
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
    const isPriceQuestion = /얼마|가격|견적|비용|단가/.test(clean(room.last_msg_preview) || safeText.slice(-120));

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

    const sla = computeSlaBand({
      lastMsgAt: room.last_msg_at,
      lastSender: room.last_sender,
      stage,
      customerType,
      outreachStatus: room.outreach_status || '미발송',
    });

    // Promote grade if urgent unanswered or golden post-delivery upsell
    if ((sla.band === 'UPSELL_GOLD' || sla.band === 'REPLY_URGENT') && grade !== 'S') {
      grade = 'S';
    }

    const scoring = scoreLeadSignals(room, messages, { isAgency, hasDelivered, hasPaid, budgets, refs });

    // v2.2.0 Real viral product / real KRW price / repeat cycle extraction (ZERO ALKO, ZERO fabricated price)
    const viralProducts = extractViralProducts(messages, `${room.last_msg_preview || ''}\n${refs}`);
    const priceInfo = extractRealPrices(messages, room.last_msg_preview || '');
    const orderEventCount = messages.filter((m) => m.is_order_event || PAID_RE.test(m.body || '')).length;
    const repeatCycle = extractRepeatCycle(messages, orderEventCount, isAgency);

    const dropParts = [];
    if (/비싸|부담|예산|할인|네고/.test(safeText)) dropParts.push('예산 부담');
    if (/내부\s*검토|대표님|팀장|회의|상의/.test(safeText)) dropParts.push('내부 검토');
    if (/타업체|비교|다른\s*곳/.test(safeText)) dropParts.push('타업체 비교');
    if (/보류|나중에|다음\s*달|시기|일정\s*미정/.test(safeText)) dropParts.push('시기/일정 보류');
    if (!dropParts.length && stage === '견적이탈' && room.last_sender === 'ME') dropParts.push('견적 후 미응답');
    const dropReason = dropParts.join(', ');

    let strategy = '';
    if (sla.band === 'UPSELL_GOLD') strategy = '납품직후 골든타임 · 비영업 톤 월관리/추가 업셀 제안';
    else if (sla.band === 'REPLY_URGENT') strategy = '응답 시급 · 3단 패키지 요약 + 니즈 확인 질문 1개 즉시 답변';
    else if (customerType === '대행사') strategy = '대행사(B2B도매) · 월 물량 실행 파트너 협업 제안';
    else if (customerType === '기존거래처') strategy = '기존거래처 · 노출/상태 무료 점검 후 연장·추가 제안';
    else if (sla.band === 'HOT') strategy = '견적 후 1~3일 골든타임 · 가벼운 리마인드 & 라이트 옵션 제시';
    else if (sla.band === 'COLD') strategy = '장기 잠수(15일+) · 최신 사례/트렌드 명분으로 재진입';
    else if (stage === '견적이탈') strategy = '견적이탈 실광고주 · 니즈 1줄 인용 + 무료 진단 1포인트';
    else strategy = '초기/휴면 리드 · 무료 진단 1포인트로 대화 재개';

    const partnerMsgs = messages.filter((m) => m.sender === 'PARTNER' && clean(m.body).length >= 6);
    const lastPartnerMsg = partnerMsgs.length ? partnerMsgs[partnerMsgs.length - 1].body : clean(room.last_msg_preview);

    const customScript = buildScript({
      nickname,
      customerType,
      stage,
      industry,
      refs: refs || (viralProducts.length ? viralProducts[0] : ''),
      lastPartnerMsg,
      slaBand: sla.band,
      isPriceQuestion,
    });

    return {
      customer_type: customerType,
      stage,
      industry,
      mentioned_keywords_or_urls: refs,
      estimated_budget: budgets,
      viral_products: viralProducts,
      paid_prices: priceInfo.paidPrices,
      quoted_prices: priceInfo.quotedPrices,
      real_unit_price: priceInfo.realUnitPrice,
      price_source: priceInfo.priceSource,
      repeat_cycle: repeatCycle,
      order_event_count: orderEventCount,
      drop_reason: dropReason,
      priority_grade: grade,
      action_strategy: strategy,
      custom_script: customScript,
      is_hot_24h: isWithin24Hours(room.last_msg_at),
      msg_count: messages.length,
      lead_score: scoring.score,
      green_flags: scoring.greenFlags,
      red_flags: scoring.redFlags,
      sla_band: sla.band,
      sla_label: sla.label,
      days_since_last: sla.days,
      is_overdue_48h: sla.is_overdue_48h,
    };
  }

  /**
   * Feature 7 (v2.1.0): Telegram One-Way Report Builder & Sender (sendMessage ONLY — never getUpdates)
   * Safe to run alongside any active polling bot (e.g., main PC bot) with zero conflict.
   */
  function splitTelegramChunks(text, maxLen = 3900) {
    const src = String(text || '');
    if (src.length <= maxLen) return [src];
    const chunks = [];
    let cur = '';
    for (const line of src.split('\n')) {
      if ((cur + '\n' + line).length > maxLen && cur) {
        chunks.push(cur.trim());
        cur = line;
      } else {
        cur = cur ? `${cur}\n${line}` : line;
      }
    }
    if (cur.trim()) chunks.push(cur.trim());
    return chunks;
  }

  function buildTelegramDigest(items = [], options = {}) {
    const scope = options.scope || 'all'; // 'all' | 'urgent' | 'upsell'
    const limit = Math.max(3, Math.min(30, Number(options.limit) || 10));
    const stats = computeWinRates(items);
    const f = stats.funnel;
    const actionable = items.filter((it) => it && it.analysis && it.analysis.priority_grade !== 'SKIP' && it.outreach_status !== '제외');

    const urgentList = actionable.filter((it) =>
      (!it.outreach_status || it.outreach_status === '미발송') &&
      (it.analysis.is_overdue_48h || it.analysis.sla_band === 'REPLY_URGENT')
    );
    const upsellList = actionable.filter((it) =>
      it.analysis.sla_band === 'UPSELL_GOLD' && it.outreach_status !== '전환'
    );
    const hotList = actionable.filter((it) =>
      it.analysis.sla_band === 'HOT' && (!it.outreach_status || it.outreach_status === '미발송')
    );

    const nowStr = new Date().toLocaleString('ko-KR');
    const lines = [
      `📊 [크몽 영업 CRM 리포트] (${nowStr})`,
      `• 전체 영업대상: ${f.total}명 | 전환: ${f.won}건 (수주율 ${f.winRate}%)`,
      `• 🚨 48h초과/응답시급: ${urgentList.length}명 | 💎 납품직후 업셀: ${upsellList.length}명 | 🔥 HOT(1~3일): ${hotList.length}명`,
      '',
    ];

    const fmtRow = (it, i) => {
      const a = it.analysis || {};
      const sc = a.lead_score != null ? `${a.lead_score}점` : '-';
      const extra = [a.industry, a.estimated_budget].filter(Boolean).join(' · ');
      const memo = it.memo ? ` | 메모: ${clean(it.memo).slice(0, 30)}` : '';
      const url = it.inbox_url ? `\n   👉 ${it.inbox_url}` : '';
      return `${i + 1}. [${a.priority_grade}급·${sc}·${a.sla_label || '일반'}] ${it.nickname || it.inbox_group_id}${extra ? ` (${extra})` : ''}${memo}${url}`;
    };

    if (scope === 'all' || scope === 'urgent') {
      lines.push(`🚨 즉시 응대 / 48h 초과 TOP (${Math.min(urgentList.length, limit)}/${urgentList.length}명)`);
      if (urgentList.length) urgentList.slice(0, limit).forEach((it, i) => lines.push(fmtRow(it, i)));
      else lines.push('   (해당 없음 — 잘 관리되고 있습니다!)');
      lines.push('');
    }

    if (scope === 'all' || scope === 'upsell') {
      lines.push(`💎 납품직후 업셀 골든타임 (${Math.min(upsellList.length, limit)}/${upsellList.length}명)`);
      if (upsellList.length) upsellList.slice(0, limit).forEach((it, i) => lines.push(fmtRow(it, i)));
      else lines.push('   (해당 없음)');
      lines.push('');
    }

    if (scope === 'all') {
      lines.push(`🔥 견적 후 1~3일 HOT 리마인드 (${Math.min(hotList.length, limit)}/${hotList.length}명)`);
      if (hotList.length) hotList.slice(0, limit).forEach((it, i) => lines.push(fmtRow(it, i)));
      else lines.push('   (해당 없음)');
    }

    return lines.join('\n').trim();
  }

  async function sendTelegramMessage({ botToken, chatId, text }) {
    const token = clean(botToken);
    const cid = clean(chatId);
    if (!token || !cid) {
      return { ok: false, error: 'Bot Token과 Chat ID를 모두 입력해 주세요.' };
    }
    const chunks = splitTelegramChunks(text, 3900);
    const endpoint = `https://api.telegram.org/bot${encodeURIComponent(token)}/sendMessage`;

    for (let i = 0; i < chunks.length; i++) {
      const resp = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          chat_id: cid,
          text: chunks[i],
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

  /**
   * Feature 8 (v2.2.0): 100% Real-Data-Only Kmong Viral Audit & 3-Scenario Revenue Simulator
   * STRICT RULES:
   *  - ZERO ALKO or external/unrelated products.
   *  - ZERO fabricated/assumed default unit prices.
   *  - All product names, paid/quoted unit prices, repeat cycles, industries, and drop reasons
   *    are extracted strictly from actual scraped Kmong chat messages.
   */
  const ALKO_EXCLUDE_RE = /\bALKO\b|알코\s*피클|피클\s*수집|pickle/gi;

  const VIRAL_PRODUCT_RULES = [
    ['블로그 배포/기자단', /블로그\s*배포|기자단|블로그\s*대량|포스팅\s*배포|블로그\s*포스팅/i],
    ['블로그 상위노출/최적화', /블로그\s*상위|최적화\s*블로그|상위\s*노출\s*블로그|건바이건|월보장\s*블로그/i],
    ['브랜드 블로그 운영', /브랜드\s*블로그|블로그\s*대행|블로그\s*관리|블로그\s*운영/i],
    ['네이버 플레이스 상위/관리', /플레이스|지도\s*상위|스마트플레이스|트래픽\s*작업|저장하기|영수증\s*리뷰|방문자\s*리뷰/i],
    ['카페 바이럴/침투', /카페\s*바이럴|카페\s*침투|맘카페|카페\s*배포|카페\s*글|커뮤니티\s*바이럴|핫딜\s*배포/i],
    ['언론 보도/기사 송출', /언론\s*보도|언론\s*홍보|기사\s*송출|보도\s*자료|뉴스\s*기사/i],
    ['지식인 바이럴', /지식인|지식iN|질문\s*답변\s*바이럴/i],
    ['인스타/스레드/SNS', /인스타|릴스|스레드|SNS\s*관리|팔로워|좋아요\s*작업/i],
    ['체험단/리뷰 마케팅', /체험단|블로그\s*체험|인스타\s*체험|구매평|포토\s*리뷰|스토어\s*리뷰/i],
    ['유튜브/쇼츠/영상 바이럴', /유튜브|쇼츠|숏폼|틱톡/i],
    ['검색광고/파워링크/SEO', /파워링크|검색광고|네이버\s*SEO|구글\s*SEO|백링크/i],
    ['원고 작성/콘텐츠 제작', /원고\s*작성|원고\s*대행|포스팅\s*원고|카드뉴스/i],
  ];

  function extractViralProducts(messages = [], extraText = '') {
    const raw = [
      ...messages.map((m) => m && m.body ? String(m.body) : ''),
      String(extraText || ''),
    ].join('\n').replace(ALKO_EXCLUDE_RE, ' ');

    const matched = [];
    for (const [label, re] of VIRAL_PRODUCT_RULES) {
      if (re.test(raw) && !matched.includes(label)) matched.push(label);
    }
    return matched;
  }

  function parseKrwAmount(rawStr) {
    const s = clean(rawStr).replace(/,/g, '');
    if (!s) return null;
    // e.g., 1.5억, 2천만원, 150만원, 55000원
    let m = s.match(/^(\d+(?:\.\d+)?)\s*억(?:\s*(\d+(?:\.\d+)?)\s*만)?\s*원?$/);
    if (m) {
      const val = Math.round(Number(m[1]) * 100000000 + (m[2] ? Number(m[2]) * 10000 : 0));
      return val >= 5000 && val <= 200000000 ? val : null;
    }
    m = s.match(/^(\d+(?:\.\d+)?)\s*천만\s*원?$/);
    if (m) {
      const val = Math.round(Number(m[1]) * 10000000);
      return val >= 5000 && val <= 200000000 ? val : null;
    }
    m = s.match(/^(\d+(?:\.\d+)?)\s*백만\s*원?$/);
    if (m) {
      const val = Math.round(Number(m[1]) * 1000000);
      return val >= 5000 && val <= 200000000 ? val : null;
    }
    m = s.match(/^(\d+(?:\.\d+)?)\s*만\s*원?$/);
    if (m) {
      const val = Math.round(Number(m[1]) * 10000);
      return val >= 5000 && val <= 200000000 ? val : null;
    }
    m = s.match(/^(\d{4,9})\s*원$/);
    if (m) {
      const val = Number(m[1]);
      return val >= 5000 && val <= 200000000 ? val : null;
    }
    return null;
  }

  function medianNum(nums) {
    const arr = nums.filter((n) => typeof n === 'number' && Number.isFinite(n) && n > 0).sort((a, b) => a - b);
    if (!arr.length) return null;
    const mid = Math.floor(arr.length / 2);
    return arr.length % 2 === 1 ? arr[mid] : Math.round((arr[mid - 1] + arr[mid]) / 2);
  }

  function avgNum(nums) {
    const arr = nums.filter((n) => typeof n === 'number' && Number.isFinite(n) && n > 0);
    if (!arr.length) return null;
    return Math.round(arr.reduce((s, n) => s + n, 0) / arr.length);
  }

  function extractRealPrices(messages = [], previewText = '') {
    const paidPrices = [];
    const quotedPrices = [];
    const extractFromText = (txt) => {
      const cleaned = String(txt || '').replace(ALKO_EXCLUDE_RE, ' ');
      const matches = cleaned.match(BUDGET_RE) || [];
      const vals = [];
      for (const tok of matches) {
        const v = parseKrwAmount(tok);
        if (v != null) vals.push(v);
      }
      return vals;
    };

    for (const m of messages) {
      const body = (m && m.body) || '';
      const vals = extractFromText(body);
      if (!vals.length) continue;
      if (m.is_order_event || ORDER_EVENT_RE.test(body) || PAID_RE.test(body)) {
        paidPrices.push(...vals);
      } else {
        quotedPrices.push(...vals);
      }
    }
    if (!paidPrices.length && !quotedPrices.length && previewText) {
      const vals = extractFromText(previewText);
      if (ORDER_EVENT_RE.test(previewText) || PAID_RE.test(previewText)) paidPrices.push(...vals);
      else quotedPrices.push(...vals);
    }

    const uniqPaid = [...new Set(paidPrices)];
    const uniqQuoted = [...new Set(quotedPrices)];
    let realUnitPrice = null;
    let priceSource = '미언급';
    if (uniqPaid.length) {
      realUnitPrice = medianNum(uniqPaid);
      priceSource = '실제결제';
    } else if (uniqQuoted.length) {
      realUnitPrice = medianNum(uniqQuoted);
      priceSource = '실제견적';
    }

    return {
      paidPrices: uniqPaid,
      quotedPrices: uniqQuoted,
      realUnitPrice,
      priceSource,
    };
  }

  function extractRepeatCycle(messages = [], orderEventCount = 0, isAgency = false) {
    const full = messages.map((m) => (m && m.body) || '').join('\n').replace(ALKO_EXCLUDE_RE, ' ');
    if (/매월|월\s*단위|월\s*결제|월\s*관리|월\s*보장|월\s*\d+\s*건|월\s*물량|매달|정기\s*진행|장기\s*거래|연장\s*진행/.test(full)) {
      return '월 정기/반복';
    }
    if (/매주|주\s*\d+\s*회|주간\s*단위/.test(full)) return '주 단위 반복';
    if (/3개월|6개월|분기|연간/.test(full)) return '분기/장기(3~6개월)';
    if (orderEventCount >= 2) return `재주문 확인(${orderEventCount}회)`;
    if (isAgency) return '대행사 반복물량 추정';
    if (/단건|1회성?|일회성|테스트\s*1건|한\s*번만/.test(full)) return '단건/1회성';
    return '미언급';
  }

  function hydrateRealAuditItem(it) {
    const a = it.analysis || {};
    const viralProducts = Array.isArray(a.viral_products) && a.viral_products.length
      ? a.viral_products
      : extractViralProducts([], `${it.last_msg_preview || ''}\n${a.mentioned_keywords_or_urls || ''}\n${it.memo || ''}`);

    let realUnitPrice = typeof a.real_unit_price === 'number' && a.real_unit_price > 0 ? a.real_unit_price : null;
    let priceSource = a.price_source || (realUnitPrice ? '실제견적' : '미언급');
    if (realUnitPrice == null && a.estimated_budget) {
      const p = extractRealPrices([], a.estimated_budget);
      realUnitPrice = p.realUnitPrice;
      priceSource = a.customer_type === '기존거래처' && realUnitPrice ? '실제결제' : p.priceSource;
    }

    const repeatCycle = a.repeat_cycle || (a.customer_type === '대행사' ? '대행사 반복물량 추정' : '미언급');
    const isRecurring = /월\s*정기|주\s*단위|분기|재주문|대행사\s*반복/.test(repeatCycle);

    return {
      ...it,
      _viralProducts: viralProducts,
      _realUnitPrice: realUnitPrice,
      _priceSource: priceSource,
      _repeatCycle: repeatCycle,
      _isRecurring: isRecurring,
    };
  }

  function buildRealViralAudit(items = []) {
    const totalRooms = Array.isArray(items) ? items.length : 0;
    const skipCount = (items || []).filter((it) => it && it.analysis && it.analysis.priority_grade === 'SKIP').length;
    const actionable = (items || [])
      .filter((it) => it && it.analysis && it.analysis.priority_grade !== 'SKIP' && it.outreach_status !== '제외')
      .map(hydrateRealAuditItem);

    const allObservedPrices = actionable.map((it) => it._realUnitPrice).filter((n) => n != null && n > 0);
    const paidPriceCount = actionable.filter((it) => it._priceSource === '실제결제' && it._realUnitPrice > 0).length;
    const quotedPriceCount = actionable.filter((it) => it._priceSource === '실제견적' && it._realUnitPrice > 0).length;
    const empiricalMedianPrice = medianNum(allObservedPrices) || 0;
    const empiricalAvgPrice = avgNum(allObservedPrices) || 0;
    const empiricalMinPrice = allObservedPrices.length ? Math.min(...allObservedPrices) : 0;
    const empiricalMaxPrice = allObservedPrices.length ? Math.max(...allObservedPrices) : 0;

    // 1. Product breakdown (strictly real observed viral products)
    const prodMap = new Map();
    for (const it of actionable) {
      const a = it.analysis || {};
      const prods = it._viralProducts.length ? it._viralProducts : ['바이럴 상품명 미특정(대화 본문 추가확인)'];
      for (const prod of prods) {
        if (!prodMap.has(prod)) {
          prodMap.set(prod, { product: prod, total: 0, prices: [], paidCount: 0, recurringCount: 0, industries: {}, drops: {} });
        }
        const row = prodMap.get(prod);
        row.total += 1;
        if (it._realUnitPrice > 0) row.prices.push(it._realUnitPrice);
        if (it._priceSource === '실제결제') row.paidCount += 1;
        if (it._isRecurring) row.recurringCount += 1;
        const ind = a.industry || '미분류';
        row.industries[ind] = (row.industries[ind] || 0) + 1;
        if (a.drop_reason) {
          for (const dr of a.drop_reason.split(',').map(clean).filter(Boolean)) {
            row.drops[dr] = (row.drops[dr] || 0) + 1;
          }
        }
      }
    }

    const topKeys = (obj, n = 2) => Object.entries(obj).sort((x, y) => y[1] - x[1]).slice(0, n).map(([k, v]) => `${k}(${v})`).join(', ');
    const byProduct = Array.from(prodMap.values())
      .map((r) => ({
        product: r.product,
        total: r.total,
        pricedCount: r.prices.length,
        paidCount: r.paidCount,
        minPrice: r.prices.length ? Math.min(...r.prices) : 0,
        medianPrice: medianNum(r.prices) || 0,
        avgPrice: avgNum(r.prices) || 0,
        maxPrice: r.prices.length ? Math.max(...r.prices) : 0,
        recurringCount: r.recurringCount,
        topIndustries: topKeys(r.industries, 2),
        topDropReasons: topKeys(r.drops, 2) || '-',
      }))
      .sort((a, b) => (b.pricedCount - a.pricedCount) || (b.total - a.total));

    // Product empirical median lookup (for strictly real observed product prices only)
    const prodMedianMap = new Map();
    for (const p of byProduct) {
      if (p.medianPrice > 0 && !p.product.startsWith('바이럴 상품명 미특정')) {
        prodMedianMap.set(p.product, p.medianPrice);
      }
    }

    // 2. Industry & Drop reason breakdowns
    const indMap = new Map();
    const dropMap = new Map();
    for (const it of actionable) {
      const a = it.analysis || {};
      const ind = a.industry || '미분류';
      if (!indMap.has(ind)) indMap.set(ind, { industry: ind, total: 0, prices: [], recurringCount: 0 });
      const ir = indMap.get(ind);
      ir.total += 1;
      if (it._realUnitPrice > 0) ir.prices.push(it._realUnitPrice);
      if (it._isRecurring) ir.recurringCount += 1;

      if (a.drop_reason) {
        for (const dr of a.drop_reason.split(',').map(clean).filter(Boolean)) {
          dropMap.set(dr, (dropMap.get(dr) || 0) + 1);
        }
      }
    }
    const byIndustry = Array.from(indMap.values())
      .map((r) => ({ industry: r.industry, total: r.total, pricedCount: r.prices.length, medianPrice: medianNum(r.prices) || 0, recurringCount: r.recurringCount }))
      .sort((a, b) => b.total - a.total);
    const byDropReason = Array.from(dropMap.entries())
      .map(([reason, count]) => ({ reason, count }))
      .sort((a, b) => b.count - a.count);

    // 3. 3-Scenario Revenue Simulation (Conservative / Base / Aggressive)
    // ZERO fabricated prices: if a lead has no price in chat, strictPricedOnly uses 0,
    // and extendedEmpirical ONLY uses the empirical median observed in THIS DB (0 if none observed).
    const SCENARIOS = [
      { key: 'conservative', name: '보수 (Conservative)', rates: { 기존거래처: 0.15, 대행사: 0.10, 견적이탈: 0.05, 단순문의: 0.02 } },
      { key: 'base', name: '기준 (Base)', rates: { 기존거래처: 0.30, 대행사: 0.20, 견적이탈: 0.12, 단순문의: 0.05 } },
      { key: 'aggressive', name: '공격 (Aggressive)', rates: { 기존거래처: 0.45, 대행사: 0.35, 견적이탈: 0.22, 단순문의: 0.10 } },
    ];

    const getRateBucket = (it) => {
      const a = it.analysis || {};
      if (a.customer_type === '대행사') return '대행사';
      if (a.customer_type === '기존거래처') return '기존거래처';
      if (a.stage === '견적이탈') return '견적이탈';
      return '단순문의';
    };

    const simulation = SCENARIOS.map((sc) => {
      let expectedDeals = 0;
      let strictRevenue = 0;
      let extendedRevenue = 0;
      let strictRecurringMonthly = 0;
      let extendedRecurringMonthly = 0;
      const byBucket = {
        기존거래처: { leads: 0, rate: sc.rates.기존거래처, deals: 0, strictRev: 0, extRev: 0 },
        대행사: { leads: 0, rate: sc.rates.대행사, deals: 0, strictRev: 0, extRev: 0 },
        견적이탈: { leads: 0, rate: sc.rates.견적이탈, deals: 0, strictRev: 0, extRev: 0 },
        단순문의: { leads: 0, rate: sc.rates.단순문의, deals: 0, strictRev: 0, extRev: 0 },
      };

      for (const it of actionable) {
        if (it.outreach_status === '전환') continue; // only unsent / open opportunity pool
        const bucket = getRateBucket(it);
        const rate = sc.rates[bucket];
        const directPrice = it._realUnitPrice > 0 ? it._realUnitPrice : 0;
        const prodMed = (it._viralProducts[0] && prodMedianMap.get(it._viralProducts[0])) || 0;
        const empPrice = directPrice || prodMed || empiricalMedianPrice || 0;

        expectedDeals += rate;
        strictRevenue += directPrice * rate;
        extendedRevenue += empPrice * rate;
        if (it._isRecurring) {
          strictRecurringMonthly += directPrice * rate;
          extendedRecurringMonthly += empPrice * rate;
        }
        byBucket[bucket].leads += 1;
        byBucket[bucket].deals += rate;
        byBucket[bucket].strictRev += directPrice * rate;
        byBucket[bucket].extRev += empPrice * rate;
      }

      return {
        key: sc.key,
        name: sc.name,
        rates: sc.rates,
        expectedDeals: Math.round(expectedDeals * 10) / 10,
        strictOneTimeRevenue: Math.round(strictRevenue),
        extendedOneTimeRevenue: Math.round(extendedRevenue),
        strictMonthlyRecurring: Math.round(strictRecurringMonthly),
        extendedMonthlyRecurring: Math.round(extendedRecurringMonthly),
        strict3MonthTotal: Math.round(strictRevenue + strictRecurringMonthly * 2),
        extended3MonthTotal: Math.round(extendedRevenue + extendedRecurringMonthly * 2),
        byBucket,
      };
    });

    // 4. Top Immediate Outreach List (ranked by SLA urgency, real observed price, lead score)
    const slaPri = { UPSELL_GOLD: 0, REPLY_URGENT: 1, HOT: 2, WARM: 3, ACTIVE: 4, COLD: 5, NONE: 6 };
    const topImmediateList = actionable
      .filter((it) => it.outreach_status !== '전환' && it.outreach_status !== '발송완료')
      .sort((x, y) => {
        const ax = x.analysis || {};
        const ay = y.analysis || {};
        const sx = slaPri[ax.sla_band] ?? 6;
        const sy = slaPri[ay.sla_band] ?? 6;
        if (sx !== sy) return sx - sy;
        if ((y._realUnitPrice || 0) !== (x._realUnitPrice || 0)) return (y._realUnitPrice || 0) - (x._realUnitPrice || 0);
        return (ay.lead_score || 0) - (ax.lead_score || 0);
      })
      .slice(0, 15)
      .map((it, idx) => {
        const a = it.analysis || {};
        return {
          rank: idx + 1,
          nickname: it.nickname || it.inbox_group_id,
          inbox_group_id: it.inbox_group_id,
          inbox_url: it.inbox_url || '',
          priority_grade: a.priority_grade || 'B',
          lead_score: a.lead_score ?? 5,
          sla_label: a.sla_label || '일반',
          customer_type: a.customer_type || '실광고주',
          stage: it.manual_stage || a.stage || '단순문의',
          industry: a.industry || '미분류',
          viral_products: it._viralProducts.length ? it._viralProducts.join(', ') : '미특정',
          real_unit_price: it._realUnitPrice || 0,
          price_source: it._priceSource,
          repeat_cycle: it._repeatCycle,
          drop_reason: a.drop_reason || '-',
          custom_script: a.custom_script || '',
        };
      });

    return {
      generatedAt: new Date().toISOString(),
      ruleCompliance: 'viral_products_only_no_alko_no_fabricated_price',
      summary: {
        totalRooms,
        actionableCount: actionable.length,
        skipCount,
        paidPriceCount,
        quotedPriceCount,
        pricedLeadCount: allObservedPrices.length,
        unpricedLeadCount: Math.max(0, actionable.length - allObservedPrices.length),
        empiricalMedianPrice,
        empiricalAvgPrice,
        empiricalMinPrice,
        empiricalMaxPrice,
        recurringLeadCount: actionable.filter((it) => it._isRecurring).length,
      },
      byProduct,
      byIndustry,
      byDropReason,
      simulation,
      topImmediateList,
    };
  }

  function buildCtoAuditReport(audit, jobId = 'job_20261225_040700_d4ed42f9') {
    const s = audit.summary;
    const fmt = (n) => (n > 0 ? `${Math.round(n).toLocaleString('ko-KR')}원` : '0원(표본없음)');
    const lines = [
      `📊 [크몽 실측 바이럴 DB 감사 · 매출 시뮬레이션 보고]`,
      `• 작업 ID: ${jobId}`,
      `• 원칙 준수: ALKO 100% 배제 / 임의 단가 0% / 크몽 실제 대화 근거`,
      `• 수집 표본: 총 ${s.totalRooms}방 (영업대상 ${s.actionableCount}명 · 비타깃 ${s.skipCount}명)`,
      `• 실측 단가 확인: ${s.pricedLeadCount}명 (실제결제 ${s.paidPriceCount} · 실제견적 ${s.quotedPriceCount} · 미언급 ${s.unpricedLeadCount})`,
      `• 실측 단가 분포: 중앙가 ${fmt(s.empiricalMedianPrice)} | 평균 ${fmt(s.empiricalAvgPrice)} (${fmt(s.empiricalMinPrice)} ~ ${fmt(s.empiricalMaxPrice)})`,
      `• 반복/정기 니즈 확인: ${s.recurringLeadCount}명`,
      '',
      '1️⃣ 실제 바이럴 상품별 실측 집계',
    ];

    if (audit.byProduct.length) {
      audit.byProduct.slice(0, 8).forEach((p, i) => {
        lines.push(`${i + 1}. ${p.product}: ${p.total}건 (단가확인 ${p.pricedCount}건 · 중앙가 ${fmt(p.medianPrice)} · 반복 ${p.recurringCount}건) | 업종: ${p.topIndustries || '-'} | 이탈: ${p.topDropReasons}`);
      });
    } else {
      lines.push('   (수집된 데이터 없음 — 크몽 메시지함에서 먼저 수집을 완료해 주세요)');
    }

    lines.push('', '2️⃣ 실측 매출 창출 시뮬레이션 (보수 / 기준 / 공격)');
    lines.push('※ 실측확인만 = 대화에 단가 직접 명시된 고객만 합산 | 표본중앙가확장 = 미언급 고객에 본 DB 실측 중앙가 적용');
    for (const sc of audit.simulation) {
      lines.push(`• ${sc.name}: 예상 ${sc.expectedDeals}건`);
      lines.push(`   - 실측확인만: 1회 ${fmt(sc.strictOneTimeRevenue)} / 월반복 +${fmt(sc.strictMonthlyRecurring)} (3개월 누적 ${fmt(sc.strict3MonthTotal)})`);
      lines.push(`   - 표본중앙가확장: 1회 ${fmt(sc.extendedOneTimeRevenue)} / 월반복 +${fmt(sc.extendedMonthlyRecurring)} (3개월 누적 ${fmt(sc.extended3MonthTotal)})`);
    }

    lines.push('', `3️⃣ 즉시 발송 TOP ${Math.min(10, audit.topImmediateList.length)} 리스트`);
    if (audit.topImmediateList.length) {
      audit.topImmediateList.slice(0, 10).forEach((t) => {
        const priceTxt = t.real_unit_price > 0 ? `${fmt(t.real_unit_price)}(${t.price_source})` : '단가미언급';
        lines.push(`${t.rank}. [${t.priority_grade}급·${t.lead_score}점·${t.sla_label}] ${t.nickname} | ${t.viral_products} | ${priceTxt} | ${t.repeat_cycle} | ${t.industry}`);
        if (t.drop_reason && t.drop_reason !== '-') lines.push(`   이탈사유: ${t.drop_reason}`);
        if (t.inbox_url) lines.push(`   👉 ${t.inbox_url}`);
      });
    } else {
      lines.push('   (즉시 발송 대상 없음)');
    }

    return lines.join('\n').trim();
  }

  function buildGimpoSyncScripts(audit, jobId = 'job_20261225_040700_d4ed42f9') {
    const compactPayload = {
      generatedAt: audit.generatedAt,
      jobId,
      ruleCompliance: audit.ruleCompliance,
      summary: audit.summary,
      byProduct: audit.byProduct.slice(0, 12),
      byIndustry: audit.byIndustry.slice(0, 10),
      byDropReason: audit.byDropReason.slice(0, 8),
      simulation: audit.simulation.map((sc) => ({
        key: sc.key,
        name: sc.name,
        expectedDeals: sc.expectedDeals,
        strictOneTimeRevenue: sc.strictOneTimeRevenue,
        extendedOneTimeRevenue: sc.extendedOneTimeRevenue,
        strictMonthlyRecurring: sc.strictMonthlyRecurring,
        extendedMonthlyRecurring: sc.extendedMonthlyRecurring,
        strict3MonthTotal: sc.strict3MonthTotal,
        extended3MonthTotal: sc.extended3MonthTotal,
      })),
      topImmediateList: audit.topImmediateList.slice(0, 15).map((t) => ({
        rank: t.rank,
        nickname: t.nickname,
        viral_products: t.viral_products,
        real_unit_price: t.real_unit_price,
        price_source: t.price_source,
        repeat_cycle: t.repeat_cycle,
        industry: t.industry,
        drop_reason: t.drop_reason,
        sla_label: t.sla_label,
        inbox_url: t.inbox_url,
      })),
    };

    const jsonStr = JSON.stringify(compactPayload, null, 2);
    const s = audit.summary;
    const baseSc = audit.simulation.find((x) => x.key === 'base') || { extendedOneTimeRevenue: 0, strictOneTimeRevenue: 0 };
    const completeSummary = `크몽 실측 바이럴 감사 완료(ALKO배제): 총${s.totalRooms}방(영업대상${s.actionableCount}명, 실측단가확인${s.pricedLeadCount}명, 기준시뮬 실측${baseSc.strictOneTimeRevenue.toLocaleString('ko-KR')}원/확장${baseSc.extendedOneTimeRevenue.toLocaleString('ko-KR')}원) · kmong_real_audit 동기화 완료`;

    // Safe Windows batch file that reads kmong_real_audit.json in same folder or Downloads and calls gangnam_bus_cli.py
    const batScript = [
      '@echo off',
      'setlocal',
      'chcp 65001 >nul',
      'set "NODE_DIR=C:\\Users\\김박사\\alko_gangnam_node"',
      'set "AUDIT_JSON=%~dp0kmong_real_audit.json"',
      'if not exist "%AUDIT_JSON%" set "AUDIT_JSON=%USERPROFILE%\\Downloads\\kmong_real_audit.json"',
      'if not exist "%AUDIT_JSON%" (',
      '  echo [오류] kmong_real_audit.json 파일을 찾을 수 없습니다. 대시보드에서 먼저 JSON을 저장해 주세요.',
      '  pause',
      '  exit /b 1',
      ')',
      'cd /d "%NODE_DIR%"',
      'echo [1/2] 김포 PC 동기화: note-set kmong_real_audit 실행 중...',
      'powershell -NoProfile -ExecutionPolicy Bypass -Command "$raw = Get-Content -LiteralPath $env:AUDIT_JSON -Raw -Encoding UTF8; & python gangnam_bus_cli.py note-set kmong_real_audit $raw"',
      'echo [2/2] 분산 큐 작업 완료 보고: ' + jobId,
      `python gangnam_bus_cli.py complete ${jobId} "${completeSummary.replace(/"/g, "'")}"`,
      'echo.',
      'echo ✅ 김포 PC 동기화 및 작업 완료 처리 끝!',
      'pause',
    ].join('\r\n');

    return {
      jsonText: jsonStr,
      batText: batScript,
      completeSummary,
      cmdPreview: `cd /d "C:\\Users\\김박사\\alko_gangnam_node" && python gangnam_bus_cli.py complete ${jobId} "${completeSummary.replace(/"/g, "'")}"`,
    };
  }

  /**
   * Feature 9 (v3.0.0): Feynman-Style Beginner Translation Layer
   * Explains every marketing term, lead priority, and exact next action in plain everyday Korean
   * so a brand-new employee can understand and act within 3 seconds.
   */
  const STATUS_LABELS = {
    '미발송': '⏳ 아직 안 보냄',
    '발송완료': '📤 멘트 보냄',
    '회신': '💬 답장 옴!',
    '전환': '🎉 결제 성공!',
    '제외': '🙈 연락 안 함',
  };

  const SIMPLE_GRADE_LABELS = {
    S: '⭐ 1순위 (제일 먼저!)',
    A: '👍 2순위 (좋음)',
    B: '🙂 3순위 (보통)',
    C: '💤 나중 (여유될 때)',
    SKIP: '제외',
  };

  const SIMPLE_TYPE_LABELS = {
    '대행사': '🏢 대행사 (매달 계속 맡길 큰손)',
    '기존거래처': '🤝 예전에 결제한 단골',
    '실광고주': '👤 일반 사장님 (직접 문의)',
    '비타깃': '크몽 안내/매니저',
  };

  function explainLeadSimply(item = {}) {
    const a = item.analysis || {};
    const band = a.sla_band || 'ACTIVE';
    const grade = a.priority_grade || 'B';
    const ctype = a.customer_type || '실광고주';
    const stage = item.manual_stage || a.stage || '단순문의';

    let simpleSla = '💬 오늘 대화한 고객';
    let whyNow = '일반 문의 고객이에요. 무료 점검을 제안하면서 대화를 이어가 보세요.';
    let nextStep = '① [멘트 복사] 클릭 → ② [채팅 열기]에서 붙여넣고 전송 → ③ 상태를 [📤 멘트 보냄]으로 변경';

    if (band === 'REPLY_URGENT') {
      simpleSla = '🚨 지금 바로 답장! (기다리는 중)';
      whyNow = '고객이 마지막으로 질문했는데 아직 답장을 안 했어요! 크몽은 빨리 답장할수록 검색 순위가 올라가요.';
      nextStep = '지금 당장 [멘트 복사]해서 바로 답장부터 보내주세요!';
    } else if (band === 'UPSELL_GOLD') {
      simpleSla = '🎁 작업 방금 끝난 단골 (추가 제안 찬스!)';
      whyNow = '방금 작업이 끝나서 우리를 가장 믿을 때예요. 다음 달 관리나 추가 작업을 부드럽게 물어보면 결제율이 제일 높아요!';
      nextStep = '영업 티 안 나는 아래 추천 멘트를 복사해서 안부 인사 겸 보내보세요.';
    } else if (band === 'HOT') {
      simpleSla = `🔥 견적 후 1~3일 (가장 잘 팔리는 골든타임!)`;
      whyNow = '견적을 받아보고 고민 중일 때예요. 이때 가볍게 한 번만 챙겨주면 결제로 이어질 확률이 가장 높아요!';
      nextStep = '부담 없는 2줄 안부 멘트를 복사해서 바로 보내보세요.';
    } else if (band === 'WARM') {
      simpleSla = `🌤️ 며칠째 조용함 (다시 말 걸기)`;
      whyNow = '시간이 조금 지나서 우리를 잊었을 수 있어요. 단순 안부 대신 "무료로 1가지만 봐드릴게요"라고 말 걸면 답장이 잘 와요.';
      nextStep = '아래 무료 진단 제안 멘트를 복사해서 보내보세요.';
    } else if (band === 'COLD') {
      simpleSla = `❄️ 보름 넘게 조용함 (가볍게 안부)`;
      whyNow = '오래전 문의라 부담 없이 "최근 사례가 나와서 안부 인사드려요" 정도로 가볍게 다시 말 걸어볼 타이밍이에요.';
      nextStep = '1순위·2순위 고객부터 다 끝낸 뒤 여유 있을 때 보내보세요.';
    }

    if (ctype === '대행사' && band !== 'REPLY_URGENT') {
      whyNow = '마케팅 대행사예요! 한 번 호흡이 맞으면 매달 여러 건을 계속 맡겨줄 수 있는 귀한 거래처니 꼭 정중하게 챙겨주세요.';
    } else if (ctype === '기존거래처' && band !== 'UPSELL_GOLD' && band !== 'REPLY_URGENT') {
      whyNow = '이미 우리에게 돈을 내고 써본 단골이에요! 새로 고객 찾는 것보다 단골에게 다시 팔기가 5배 더 쉬워요.';
    }

    const simpleGreens = (a.green_flags || []).map((g) => {
      if (g.includes('대행사')) return '✅ 매달 맡길 수 있는 대행사';
      if (g.includes('결제')) return '✅ 이미 결제해 본 단골';
      if (g.includes('예산')) return '✅ 예산을 직접 말씀하심 (진짜 살 의사 높음)';
      if (g.includes('URL')) return '✅ 홈페이지·키워드를 구체적으로 주심';
      if (g.includes('일정')) return '✅ 원하는 일정·정기 진행을 말씀하심';
      if (g.includes('깊은')) return '✅ 대화를 길게 나눠서 관심이 큼';
      if (g.includes('즐겨찾기')) return '✅ 중요 표시(별표) 해둔 고객';
      return `✅ ${g}`;
    });

    const simpleReds = (a.red_flags || []).map((r) => {
      if (r.includes('초저가')) return '⚠️ 너무 싸게만 해달라고 함 (무리하게 깎아주지 마세요!)';
      if (r.includes('초급박')) return '⚠️ 오늘 당장 급하게 원함 (가능한 일정인지 꼭 먼저 확인!)';
      if (r.includes('단답')) return '⚠️ "얼마예요?"만 짧게 물어봄 (저렴/추천/고급 3단계로 친절히 안내!)';
      if (r.includes('취소')) return '⚠️ 취소/환불 얘기가 있었음 (진행 범위를 명확히 적고 시작하세요)';
      return `⚠️ ${r}`;
    });

    return {
      simpleGrade: SIMPLE_GRADE_LABELS[grade] || `${grade}순위`,
      simpleType: SIMPLE_TYPE_LABELS[ctype] || ctype,
      simpleSla,
      simpleStage: stage,
      whyNow,
      nextStep,
      simpleGreens,
      simpleReds,
      statusLabel: STATUS_LABELS[item.outreach_status || '미발송'] || (item.outreach_status || '미발송'),
    };
  }

  function getSamplePracticeItems() {
    const samples = [
      {
        inbox_group_id: 'demo_101',
        partner_id: '9001',
        nickname: '[연습] 강남미소치과',
        last_msg_at: '2일 전',
        last_sender: 'ME',
        last_msg_preview: '작업물 발송 · 납품 완료 확인했습니다!',
        inbox_url: 'https://kmong.com/inboxes?inbox_group_id=demo_101&partner_id=9001',
        outreach_status: '미발송',
        memo: '플레이스 순위 반응 좋음 — 다음 달 관리 제안해보기',
        msgs: [
          { sender: 'PARTNER', body: '치과 네이버 플레이스 상위노출 월 관리 정기 진행 원합니다' },
          { sender: 'SYSTEM', body: '납품 완료 결제 완료 800,000원', is_order_event: 1 },
        ],
      },
      {
        inbox_group_id: 'demo_102',
        partner_id: '9002',
        nickname: '[연습] 성장마케팅대행사',
        last_msg_at: '3시간 전',
        last_sender: 'PARTNER',
        last_msg_preview: '안녕하세요, 블로그 배포 월 30건 도매 단가 얼마인가요?',
        inbox_url: 'https://kmong.com/inboxes?inbox_group_id=demo_102&partner_id=9002',
        outreach_status: '미발송',
        memo: '대행사 큰손 후보 — 꼭 빠르게 3단 안내 보내기',
        msgs: [
          { sender: 'PARTNER', body: '마케팅 대행사입니다. 월 물량 30건 블로그 배포 도매 견적 60만원대 가능할까요?' },
        ],
      },
      {
        inbox_group_id: 'demo_103',
        partner_id: '9003',
        nickname: '[연습] 홍대맛집사장님',
        last_msg_at: '2일 전',
        last_sender: 'ME',
        last_msg_preview: '안내드린 스탠다드 35만원 견적 확인 부탁드립니다',
        inbox_url: 'https://kmong.com/inboxes?inbox_group_id=demo_103&partner_id=9003',
        outreach_status: '미발송',
        memo: '',
        msgs: [
          { sender: 'PARTNER', body: '카페 바이럴이랑 블로그 체험단 비용이 35만원이면 조금 고민되네요 내부 검토해볼게요' },
        ],
      },
      {
        inbox_group_id: 'demo_104',
        partner_id: '9004',
        nickname: '[연습] 쇼핑몰김대표',
        last_msg_at: '8일 전',
        last_sender: 'ME',
        last_msg_preview: '검토 후 편하실 때 연락주세요',
        inbox_url: 'https://kmong.com/inboxes?inbox_group_id=demo_104&partner_id=9004',
        outreach_status: '발송완료',
        memo: '1차 안부 발송 완료',
        msgs: [
          { sender: 'PARTNER', body: '스마트스토어 리뷰 마케팅이랑 언론 보도 견적 문의드립니다' },
        ],
      },
    ];

    return samples.map((s) => {
      const analysis = analyzeLead(s, s.msgs);
      return {
        inbox_group_id: s.inbox_group_id,
        partner_id: s.partner_id,
        nickname: s.nickname,
        is_starred: s.inbox_group_id === 'demo_101' ? 1 : 0,
        last_msg_at: s.last_msg_at,
        last_msg_preview: s.last_msg_preview,
        last_sender: s.last_sender,
        inbox_url: s.inbox_url,
        crawl_status: 'DONE',
        outreach_status: s.outreach_status,
        memo: s.memo,
        manual_stage: '',
        recent_msgs: s.msgs,
        analysis,
        updated_at: new Date().toISOString(),
      };
    });
  }

  global.KmongSimpleEngine = {
    TIME_ONLY_RE,
    STATUS_BADGE_RE,
    ORDER_EVENT_RE,
    STATUS_LABELS,
    SIMPLE_GRADE_LABELS,
    SIMPLE_TYPE_LABELS,
    buildInboxUrl,
    parseDaysSince,
    computeSlaBand,
    scoreLeadSignals,
    getQuickTemplates,
    estimateKmongFee,
    calcKmongQuote,
    lintMessage,
    computeWinRates,
    auditGigListing,
    splitTelegramChunks,
    buildTelegramDigest,
    sendTelegramMessage,
    extractViralProducts,
    parseKrwAmount,
    extractRealPrices,
    extractRepeatCycle,
    buildRealViralAudit,
    buildCtoAuditReport,
    buildGimpoSyncScripts,
    explainLeadSimply,
    getSamplePracticeItems,
    analyzeLead,
    clean,
  };
})(typeof window !== 'undefined' ? window : globalThis);
