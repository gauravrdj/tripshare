// Telegram notifications with Approve / Decline buttons.
// Needs TELEGRAM_BOT_TOKEN (from @BotFather) and TELEGRAM_CHAT_ID (yours).
// Optional everywhere: without them, approvals still work inside the app.

const TOKEN = process.env.TELEGRAM_BOT_TOKEN || '';
const CHAT_ID = process.env.TELEGRAM_CHAT_ID || '';
const API_BASE = process.env.TELEGRAM_API_BASE || 'https://api.telegram.org'; // overridable for tests

export const hasToken = Boolean(TOKEN);
export const enabled = Boolean(TOKEN && CHAT_ID);

export const escapeHtml = (s) =>
  String(s ?? '').replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' })[c]);

async function call(method, body) {
  if (!TOKEN) return null;
  try {
    const res = await fetch(`${API_BASE}/bot${TOKEN}/${method}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(10_000),
    });
    const data = await res.json();
    if (!data.ok) console.warn(`Telegram ${method} failed: ${data.description}`);
    return data.ok ? data.result : null;
  } catch (err) {
    console.warn(`Telegram ${method} failed: ${err.message}`);
    return null;
  }
}

/** Message to the admin. Resolves with the message id (or null). */
export async function notify(html, buttons) {
  if (!enabled) return null;
  const msg = await call('sendMessage', {
    chat_id: CHAT_ID,
    text: html,
    parse_mode: 'HTML',
    link_preview_options: { is_disabled: true },
    ...(buttons ? { reply_markup: { inline_keyboard: buttons } } : {}),
  });
  return msg?.message_id ?? null;
}

/** Replace a notification's text and remove its buttons (after a decision). */
export function settle(messageId, html) {
  if (!enabled || !messageId) return null;
  return call('editMessageText', { chat_id: CHAT_ID, message_id: messageId, text: html, parse_mode: 'HTML' });
}

export const answerButton = (callbackId, text) =>
  call('answerCallbackQuery', { callback_query_id: callbackId, text });

export const reply = (chatId, html) => call('sendMessage', { chat_id: chatId, text: html, parse_mode: 'HTML' });

export const isAdminChat = (id) => Boolean(CHAT_ID) && String(id) === String(CHAT_ID);

export const setWebhook = (url, secret) =>
  call('setWebhook', { url, secret_token: secret, allowed_updates: ['message', 'callback_query'] });
