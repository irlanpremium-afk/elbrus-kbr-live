const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type",
  "Content-Type": "application/json; charset=utf-8"
};

function jsonResponse(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: CORS_HEADERS
  });
}

const ALLOWED_ORIGIN = /^https:\/\/(irlanpremium-afk\.github\.io|([a-z0-9-]+\.)?elbrus-kbr-live\.pages\.dev)$/;

// Best effort: memory is per server instance, so this only slows down simple floods.
const RATE_LIMIT = 5;
const RATE_WINDOW_MS = 10 * 60 * 1000;
const recentByIp = new Map();

function isRateLimited(ip) {
  const now = Date.now();
  if (recentByIp.size > 5000) recentByIp.clear();
  const recent = (recentByIp.get(ip) || []).filter((ts) => now - ts < RATE_WINDOW_MS);
  if (recent.length >= RATE_LIMIT) return true;
  recent.push(now);
  recentByIp.set(ip, recent);
  return false;
}

// PARTNER_CHATS is a Cloudflare variable, e.g. {"partner-rental-azau": "123456789"}.
// Chat IDs are never accepted from the browser.
function getPartnerChatId(env, partnerId) {
  try {
    const chats = JSON.parse(env.PARTNER_CHATS || "{}");
    const chatId = Object.hasOwn(chats, partnerId) ? String(chats[partnerId]).trim() : "";
    return /^-?\d+$/.test(chatId) ? chatId : "";
  } catch (err) {
    return "";
  }
}

function escapeHtml(value, maxLength = 200) {
  return String(value ?? "")
    .slice(0, maxLength)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

export async function onRequestOptions() {
  return new Response(null, {
    status: 204,
    headers: CORS_HEADERS
  });
}

export async function onRequestPost(context) {
  const { request, env } = context;

  const botToken = env.BOT_TOKEN;
  // Owner sees every lead. CHAT_ID is the fallback until OWNER_CHAT_ID is set.
  const chatId = env.OWNER_CHAT_ID || env.CHAT_ID;
  if (!botToken || !chatId) {
    return jsonResponse({ ok: false, error: "Server configuration missing" }, 500);
  }

  if (!ALLOWED_ORIGIN.test(request.headers.get("Origin") || "")) {
    return jsonResponse({ ok: false, error: "Forbidden" }, 403);
  }

  let body;
  try {
    body = await request.json();
  } catch (err) {
    body = null;
  }
  if (!body || typeof body !== "object") {
    return jsonResponse({ ok: false, error: "Invalid JSON" }, 400);
  }

  const id = /^KBR-\d{1,8}$/.test(body.id) ? body.id : "KBR-NEW";
  const service = escapeHtml(body.service || "—");
  const partnerId = escapeHtml(body.partner_id || "");
  const partnerName = escapeHtml(body.partner_name || "");
  const partnerChatId = getPartnerChatId(env, String(body.partner_id || ""));
  const date = escapeHtml(body.date || "—");
  const qty = Math.min(Math.max(Math.trunc(Number(body.qty)) || 1, 1), 15);
  const total = Math.min(Math.max(Math.trunc(Number(body.total)) || 0, 0), 9999999);
  const name = escapeHtml(body.name || "");
  const contact = escapeHtml(body.contact || "");
  const lang = escapeHtml(String(body.lang || "ru").toUpperCase(), 5);
  const tgUser = escapeHtml(body.tgUser || "");

  if (!contact) {
    return jsonResponse({ ok: false, error: "Contact is required" }, 400);
  }

  if (isRateLimited(request.headers.get("CF-Connecting-IP") || "unknown")) {
    return jsonResponse({ ok: false, error: "Too many requests" }, 429);
  }

  const lines = [
    `🏔 <b>${body.demo === true ? "ТЕСТ (демо) • " : ""}Новая заявка #${id}</b>`,
    ``,
    `<b>Услуга:</b> ${service}`
  ];
  if (partnerName || partnerId) {
    const partnerLabel = partnerName && partnerId
      ? `${partnerName} (${partnerId})`
      : (partnerName || partnerId);
    lines.push(`<b>Партнёр:</b> ${partnerLabel}`);
  }
  lines.push(`<b>Дата:</b> ${date}`);
  lines.push(`<b>Количество:</b> ${qty}`);
  lines.push(`<b>Сумма:</b> ${total ? total.toString().replace(/\B(?=(\d{3})+(?!\d))/g, " ") + " ₽" : "по запросу"}`);

  if (name) {
    lines.push(`<b>Имя:</b> ${name}`);
  }
  lines.push(`<b>Контакт:</b> ${contact}`);
  if (tgUser) {
    lines.push(`<b>Telegram:</b> ${tgUser}`);
  }
  lines.push(`<b>Язык:</b> ${lang}`);

  const messageText = lines.join("\n");

  async function send(toChatId, text, buttons) {
    try {
      const res = await fetch(`https://api.telegram.org/bot${botToken}/sendMessage`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          chat_id: toChatId,
          text,
          parse_mode: "HTML",
          disable_web_page_preview: true,
          ...(buttons ? { reply_markup: { inline_keyboard: [buttons] } } : {})
        })
      });
      const data = await res.json();
      return Boolean(res.ok && data.ok);
    } catch (err) {
      return false;
    }
  }

  // The vendor gets only their own lead, in a private chat with the bot.
  let partnerDelivered = null;
  if (partnerChatId && body.demo !== true) {
    partnerDelivered = await send(partnerChatId, messageText, [
      { text: "✅ Принять", callback_data: `ok:${id}` },
      { text: "❌ Не могу", callback_data: `no:${id}` }
    ]);
  }

  const routing = partnerDelivered === true
    ? "📨 Отправлено партнёру, ждём ответа"
    : partnerDelivered === false
      ? "⚠️ Партнёру НЕ доставлено, передайте вручную"
      : "👉 Партнёр не подключён, передайте вручную";
  const ownerDelivered = await send(chatId, `${messageText}\n\n${routing}`);

  if (!ownerDelivered && !partnerDelivered) {
    return jsonResponse({ ok: false, error: "Delivery failed" }, 502);
  }
  return jsonResponse({ ok: true, id });
}
