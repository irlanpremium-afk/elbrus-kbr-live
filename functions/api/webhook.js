function jsonOk() {
  return new Response(JSON.stringify({ ok: true }), {
    status: 200,
    headers: { "Content-Type": "application/json; charset=utf-8" }
  });
}

function escapeHtml(value) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

async function callTelegram(botToken, method, payload) {
  try {
    await fetch(`https://api.telegram.org/bot${botToken}/${method}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload)
    });
  } catch (err) {}
}

// Vendor pressed "accept" or "can't" in their private chat: tell the owner.
async function handleVendorAnswer(env, cq) {
  const answer = cq.data.match(/^(ok|no):(KBR-(?:\d{1,8}|NEW))$/);
  const msg = cq.message;
  if (!answer || !msg || !msg.chat || !msg.message_id) return;

  let vendorId;
  try {
    const chats = JSON.parse(env.PARTNER_CHATS || "{}");
    vendorId = Object.keys(chats).find((key) => String(chats[key]).trim() === String(msg.chat.id));
  } catch (err) {}
  if (!vendorId) return;

  const accepted = answer[1] === "ok";
  const id = answer[2];
  await callTelegram(env.BOT_TOKEN, "editMessageText", {
    chat_id: msg.chat.id,
    message_id: msg.message_id,
    // A declined lead no longer shows the client's contact to the vendor.
    text: accepted
      ? `${escapeHtml(msg.text || "")}\n\n✅ <b>Вы приняли заявку.</b> Свяжитесь с клиентом.`
      : `❌ Заявка #${id}: вы отказались.`,
    parse_mode: "HTML",
    disable_web_page_preview: true,
    reply_markup: { inline_keyboard: [] }
  });
  await callTelegram(env.BOT_TOKEN, "sendMessage", {
    chat_id: env.OWNER_CHAT_ID || env.CHAT_ID,
    text: accepted
      ? `✅ Заявка #${id}: партнёр ${escapeHtml(vendorId)} принял.`
      : `❌ Заявка #${id}: партнёр ${escapeHtml(vendorId)} не может. Передайте другому.`,
    parse_mode: "HTML"
  });
  await callTelegram(env.BOT_TOKEN, "answerCallbackQuery", {
    callback_query_id: cq.id,
    text: accepted ? "Заявка ваша!" : "Понятно, передадим другому"
  });
}

// Someone pressed Start: greet them and give the owner the chat ID (needed for PARTNER_CHATS).
async function handleStart(env, msg) {
  const from = msg.from || {};
  const name = [from.first_name, from.last_name].filter(Boolean).join(" ").trim() || "без имени";
  const username = from.username ? ` (@${from.username})` : "";
  await callTelegram(env.BOT_TOKEN, "sendMessage", {
    chat_id: msg.chat.id,
    text: "Здравствуйте! Это «Эльбрус & КБР Live».\n\nТуристам: откройте гид кнопкой меню.\nПартнёрам: всё готово, после добавления карточки ваши заявки будут приходить сюда."
  });
  await callTelegram(env.BOT_TOKEN, "sendMessage", {
    chat_id: env.OWNER_CHAT_ID || env.CHAT_ID,
    text: `👤 Start в боте: ${escapeHtml(name)}${escapeHtml(username)}\nID чата: <code>${msg.chat.id}</code>`,
    parse_mode: "HTML"
  });
}

export async function onRequestPost(context) {
  const { request, env } = context;
  const botToken = env.BOT_TOKEN;
  if (!botToken) {
    return jsonOk();
  }

  // Active once WEBHOOK_SECRET is set in Cloudflare and passed to setWebhook as secret_token.
  if (env.WEBHOOK_SECRET && request.headers.get("X-Telegram-Bot-Api-Secret-Token") !== env.WEBHOOK_SECRET) {
    return new Response("Forbidden", { status: 403 });
  }

  let update;
  try {
    update = await request.json();
  } catch (err) {
    return jsonOk();
  }

  const started = update && update.message;
  if (started && started.chat && started.chat.type === "private" && /^\/start(\s|$)/.test(started.text || "")) {
    await handleStart(env, started);
    return jsonOk();
  }

  const cq = update && update.callback_query;
  if (cq && typeof cq.data === "string" && /^(ok|no):/.test(cq.data)) {
    await handleVendorAnswer(env, cq);
    return jsonOk();
  }
  // "take:" buttons exist only on old group messages.
  if (!cq || typeof cq.data !== "string" || !cq.data.startsWith("take:")) {
    return jsonOk();
  }

  const from = cq.from || {};
  const fullName = [from.first_name, from.last_name].filter(Boolean).join(" ").trim() || "Гид";
  const guideLabel = from.username
    ? `${escapeHtml(fullName)} (@${escapeHtml(from.username)})`
    : escapeHtml(fullName);

  const msg = cq.message;
  const apiBase = `https://api.telegram.org/bot${botToken}`;

  if (msg && msg.chat && msg.message_id) {
    const originalText = escapeHtml(msg.text || "");
    const updatedText = `${originalText}\n\n✅ <b>Взял в работу:</b> ${guideLabel}`;

    try {
      await fetch(`${apiBase}/editMessageText`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          chat_id: msg.chat.id,
          message_id: msg.message_id,
          text: updatedText,
          parse_mode: "HTML",
          disable_web_page_preview: true,
          reply_markup: { inline_keyboard: [] }
        })
      });
    } catch (err) {}
  }

  try {
    await fetch(`${apiBase}/answerCallbackQuery`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        callback_query_id: cq.id,
        text: "Заявка закреплена за вами!"
      })
    });
  } catch (err) {}

  return jsonOk();
}
