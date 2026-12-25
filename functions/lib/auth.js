export const DB_KV_KEY = 'kmong_crm_db_v1';

export const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, X-CRM-Pin',
  'Access-Control-Max-Age': '86400',
};

export function jsonResponse(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      ...CORS_HEADERS,
    },
  });
}

export function handleOptions() {
  return new Response(null, { status: 204, headers: CORS_HEADERS });
}

function timingSafeEqual(a, b) {
  const enc = new TextEncoder();
  const ba = enc.encode(String(a || ''));
  const bb = enc.encode(String(b || ''));
  const len = Math.max(ba.length, bb.length);
  let diff = ba.length ^ bb.length;
  for (let i = 0; i < len; i++) {
    diff |= (ba[i] || 0) ^ (bb[i] || 0);
  }
  return diff === 0;
}

export function verifyPin(request, env) {
  const configuredPin = String((env && env.DASHBOARD_PIN) || '').trim();
  if (!configuredPin) {
    return {
      ok: false,
      response: jsonResponse(
        {
          ok: false,
          code: 'PIN_NOT_CONFIGURED',
          error: 'Cloudflare Pages 설정 > Environment variables에 DASHBOARD_PIN을 먼저 등록해 주세요.',
        },
        503
      ),
    };
  }

  const providedPin = String(request.headers.get('X-CRM-Pin') || '').trim();
  if (!providedPin || !timingSafeEqual(providedPin, configuredPin)) {
    return {
      ok: false,
      response: jsonResponse(
        { ok: false, code: 'UNAUTHORIZED', error: '접속 비밀번호(PIN)가 올바르지 않습니다.' },
        401
      ),
    };
  }
  return { ok: true };
}

export function verifyKv(env) {
  if (!env || !env.KMONG_KV) {
    return {
      ok: false,
      response: jsonResponse(
        {
          ok: false,
          code: 'KV_NOT_BOUND',
          error: 'Cloudflare Pages 설정 > Functions > KV namespace bindings에서 변수명 KMONG_KV를 연결해 주세요.',
        },
        503
      ),
    };
  }
  return { ok: true, kv: env.KMONG_KV };
}

const STATUS_RANK = { '미발송': 0, '발송완료': 1, '회신': 2, '전환': 3, '제외': 4 };

/**
 * Bi-directional smart merge by inbox_group_id:
 * - Preserves newer scraped fields while keeping non-empty memos, manual stages,
 *   and progressed outreach statuses edited from mobile/online web.
 */
export function mergeItems(existing = [], incoming = []) {
  const map = new Map();
  for (const it of Array.isArray(existing) ? existing : []) {
    if (it && it.inbox_group_id) map.set(String(it.inbox_group_id), { ...it });
  }

  for (const raw of Array.isArray(incoming) ? incoming : []) {
    if (!raw || !raw.inbox_group_id) continue;
    const key = String(raw.inbox_group_id);
    const prev = map.get(key);
    if (!prev) {
      map.set(key, { ...raw });
      continue;
    }

    const prevTs = String(prev.updated_at || '');
    const nextTs = String(raw.updated_at || '');
    const incomingNewer = nextTs >= prevTs;

    const base = incomingNewer ? { ...prev, ...raw } : { ...raw, ...prev };

    // Preserve user memo & manual stage if one side has it and the other is blank
    if (!base.memo && (prev.memo || raw.memo)) {
      base.memo = incomingNewer ? (raw.memo || prev.memo) : (prev.memo || raw.memo);
    }
    if (!base.manual_stage && (prev.manual_stage || raw.manual_stage)) {
      base.manual_stage = incomingNewer ? (raw.manual_stage || prev.manual_stage) : (prev.manual_stage || raw.manual_stage);
    }

    // Preserve explicit status progress unless newer record explicitly changed it
    const pSt = prev.outreach_status || '미발송';
    const nSt = raw.outreach_status || '미발송';
    if (!incomingNewer && (STATUS_RANK[pSt] ?? 0) > (STATUS_RANK[nSt] ?? 0)) {
      base.outreach_status = pSt;
    } else if (incomingNewer && nSt === '미발송' && pSt !== '미발송') {
      base.outreach_status = pSt;
    }

    // Preserve recent_msgs if incoming omitted them
    if ((!base.recent_msgs || !base.recent_msgs.length) && Array.isArray(prev.recent_msgs) && prev.recent_msgs.length) {
      base.recent_msgs = prev.recent_msgs;
    }

    map.set(key, base);
  }

  const gradeRank = (g) => ({ S: 1, A: 2, B: 3, C: 4, SKIP: 5 }[g] || 6);
  const merged = Array.from(map.values());
  merged.sort((a, b) => {
    const ga = gradeRank(a.analysis && a.analysis.priority_grade);
    const gb = gradeRank(b.analysis && b.analysis.priority_grade);
    if (ga !== gb) return ga - gb;
    if ((b.is_starred || 0) !== (a.is_starred || 0)) return (b.is_starred || 0) - (a.is_starred || 0);
    return String(b.updated_at || '').localeCompare(String(a.updated_at || ''));
  });
  return merged;
}
