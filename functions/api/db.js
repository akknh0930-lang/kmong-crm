import { DB_KV_KEY, handleOptions, jsonResponse, mergeItems, verifyKv, verifyPin } from '../lib/auth.js';

export async function onRequestOptions() {
  return handleOptions();
}

export async function onRequestGet({ request, env }) {
  const auth = verifyPin(request, env);
  if (!auth.ok) return auth.response;
  const kvCheck = verifyKv(env);
  if (!kvCheck.ok) return kvCheck.response;

  const saved = await kvCheck.kv.get(DB_KV_KEY, 'json');
  const payload = saved && Array.isArray(saved.items)
    ? saved
    : { savedAt: '', count: 0, items: [] };
  return jsonResponse({ ok: true, ...payload });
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

  const action = body && body.action ? String(body.action) : 'update_item';
  const saved = (await kvCheck.kv.get(DB_KV_KEY, 'json')) || { savedAt: '', count: 0, items: [] };
  let items = Array.isArray(saved.items) ? saved.items : [];

  if (action === 'clear') {
    items = [];
  } else if (action === 'replace' && Array.isArray(body.items)) {
    items = body.items;
  } else if (action === 'update_item' && body.item && body.item.inbox_group_id) {
    const incoming = { ...body.item, updated_at: new Date().toISOString() };
    items = mergeItems(items, [incoming]);
  } else {
    return jsonResponse({ ok: false, error: '지원하지 않는 action입니다.' }, 400);
  }

  const nextPayload = {
    savedAt: new Date().toLocaleString('ko-KR', { timeZone: 'Asia/Seoul' }),
    count: items.length,
    items,
  };
  await kvCheck.kv.put(DB_KV_KEY, JSON.stringify(nextPayload));
  return jsonResponse({ ok: true, ...nextPayload });
}
