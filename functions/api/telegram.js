import { handleOptions, jsonResponse, verifyPin } from '../lib/auth.js';

export async function onRequestOptions() {
  return handleOptions();
}

function splitChunks(text, maxLen = 3900) {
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

// One-way sendMessage ONLY (never calls getUpdates -> zero conflict with external polling bots)
export async function onRequestPost({ request, env }) {
  const auth = verifyPin(request, env);
  if (!auth.ok) return auth.response;

  let body;
  try {
    body = await request.json();
  } catch {
    return jsonResponse({ ok: false, error: '잘못된 JSON 요청입니다.' }, 400);
  }

  const botToken = String((body && body.botToken) || (env && env.TELEGRAM_BOT_TOKEN) || '').trim();
  const chatId = String((body && body.chatId) || (env && env.TELEGRAM_CHAT_ID) || '').trim();
  const text = String((body && body.text) || '').trim();

  if (!botToken || !chatId || !text) {
    return jsonResponse(
      { ok: false, error: 'Bot Token, Chat ID, 전송 내용을 모두 확인해 주세요. (Cloudflare 환경변수 TELEGRAM_BOT_TOKEN/TELEGRAM_CHAT_ID 설정 가능)' },
      400
    );
  }

  const chunks = splitChunks(text, 3900);
  const endpoint = `https://api.telegram.org/bot${encodeURIComponent(botToken)}/sendMessage`;

  for (const chunk of chunks) {
    const resp = await fetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        chat_id: chatId,
        text: chunk,
        disable_web_page_preview: true,
      }),
    });
    let data = null;
    try { data = await resp.json(); } catch (_) {}
    if (!resp.ok || !data || !data.ok) {
      const desc = (data && data.description) || `HTTP ${resp.status}`;
      return jsonResponse({ ok: false, error: `텔레그램 전송 실패: ${desc}` }, 502);
    }
  }

  return jsonResponse({ ok: true, sentChunks: chunks.length });
}
