import { handleOptions, jsonResponse } from '../lib/auth.js';

export async function onRequestOptions() {
  return handleOptions();
}

export async function onRequestGet({ env }) {
  return jsonResponse({
    ok: true,
    service: 'kmong-crm-online',
    version: '2.4.0',
    pinConfigured: Boolean(env && String(env.DASHBOARD_PIN || '').trim()),
    kvBound: Boolean(env && env.KMONG_KV),
    telegramEnvConfigured: Boolean(env && env.TELEGRAM_BOT_TOKEN && env.TELEGRAM_CHAT_ID),
  });
}
