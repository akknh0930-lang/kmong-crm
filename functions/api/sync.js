import { DB_KV_KEY, handleOptions, jsonResponse, mergeItems, verifyKv, verifyPin } from '../lib/auth.js';

export async function onRequestOptions() {
  return handleOptions();
}

export async function onRequestPost({ request, env }) {
  const auth = verifyPin(request, env);
  if (!auth.ok) return auth.response;
  const kvCheck = verifyKv(env);
  if (!kvCheck.ok) return kvCheck.response;

  let body;
  try {
    body = await request.json();
  } catch {
    return jsonResponse({ ok: false, error: '잘못된 JSON 요청입니다.' }, 400);
  }

  const incoming = Array.isArray(body && body.items) ? body.items : [];
  const mode = (body && body.mode) === 'replace' ? 'replace' : 'merge';

  const saved = (await kvCheck.kv.get(DB_KV_KEY, 'json')) || { savedAt: '', count: 0, items: [] };
  const existing = Array.isArray(saved.items) ? saved.items : [];
  const finalItems = mode === 'replace' ? incoming : mergeItems(existing, incoming);

  const nextPayload = {
    savedAt: new Date().toLocaleString('ko-KR', { timeZone: 'Asia/Seoul' }),
    count: finalItems.length,
    lastSource: (body && body.source) || 'unknown',
    items: finalItems,
  };

  await kvCheck.kv.put(DB_KV_KEY, JSON.stringify(nextPayload));
  return jsonResponse({ ok: true, ...nextPayload });
}
