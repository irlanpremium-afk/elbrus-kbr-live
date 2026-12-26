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

function escapeHtml(value) {
  return String(value ?? "")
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
  const chatId = env.CHAT_ID;
  if (!botToken || !chatId) {
    return jsonResponse({ ok: false, error: "Server configuration missing" }, 500);
  }

  let body;
  try {
    body = await request.json();
  } catch (err) {
    return jsonResponse({ ok: false, error: "Invalid JSON" }, 400);
  }

  const id = escapeHtml(body.id || "KBR-NEW");
  const service = escapeHtml(body.service || "—");
  const date = escapeHtml(body.date || "—");
  const qty = Number(body.qty) || 1;
  const total = Number(body.total) || 0;
  const name = escapeHtml(body.name || "");
  const contact = escapeHtml(body.contact || "");
  const lang = escapeHtml((body.lang || "ru").toUpperCase());
  const tgUser = escapeHtml(body.tgUser || "");

  if (!contact) {
    return jsonResponse({ ok: false, error: "Contact is required" }, 400);
  }

  const lines = [
    `🏔 <b>Новая заявка #${id}</b>`,
    ``,
    `<b>Услуга:</b> ${service}`,
    `<b>Дата:</b> ${date}`,
    `<b>Количество:</b> ${qty}`,
    `<b>Сумма:</b> ${total.toString().replace(/\B(?=(\d{3})+(?!\d))/g, " ")} ₽`
  ];

  if (name) {
    lines.push(`<b>Имя:</b> ${name}`);
  }
  lines.push(`<b>Контакт:</b> ${contact}`);
  if (tgUser) {
    lines.push(`<b>Telegram:</b> ${tgUser}`);
  }
  lines.push(`<b>Язык:</b> ${lang}`);

  const tgUrl = `https://api.telegram.org/bot${botToken}/sendMessage`;

  try {
    const tgRes = await fetch(tgUrl, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        chat_id: chatId,
        text: lines.join("\n"),
        parse_mode: "HTML",
        disable_web_page_preview: true,
        reply_markup: {
          inline_keyboard: [
            [{ text: "✅ Взять в работу", callback_data: `take:${id}` }]
          ]
        }
      })
    });

    const tgData = await tgRes.json();
    if (!tgRes.ok || !tgData.ok) {
      return jsonResponse({ ok: false, error: "Telegram API error" }, 502);
    }

    return jsonResponse({ ok: true, id });
  } catch (err) {
    return jsonResponse({ ok: false, error: "Upstream request failed" }, 502);
  }
}
