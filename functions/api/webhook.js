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

export async function onRequestPost(context) {
  const { request, env } = context;
  const botToken = env.BOT_TOKEN;
  if (!botToken) {
    return jsonOk();
  }

  let update;
  try {
    update = await request.json();
  } catch (err) {
    return jsonOk();
  }

  const cq = update && update.callback_query;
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
