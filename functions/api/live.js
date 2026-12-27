// GET /api/live — lift status taken from the resort's official public Telegram channel.
// Anything that cannot be read with confidence is reported as "unknown", never as "open".
const CHANNEL = "elbrusresort";
const SOURCE_URL = `https://t.me/${CHANNEL}`;
const CACHE_SECONDS = 300;

const LIFTS = [
  { id: "azau-krugozor", re: /азау\s*[–—-]\s*кругозор/ },
  { id: "krugozor-mir", re: /кругозор\s*[–—-]\s*мир(?![а-яё\d-])/ },
  { id: "mir-garabashi", re: /мир\s*[–—-]\s*гарабаши/ }
];

const CLOSED_RE = /закрыт|не\s+работа|приостан|остановлен|не\s+функционир/;
const OPEN_RE = /открыт[ыао](?![а-яё])|доступн|(?<!не\s)работают|возобнов/;
const FUTURE_RE = /буд[еу]т|откроются|откроется|планиру|ориентировочно/;

function mskDay(date) {
  return new Date(date.getTime() + 3 * 3600 * 1000).toISOString().slice(0, 10);
}

function toLines(html) {
  return html
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<[^>]+>/g, "")
    .replace(/&nbsp;|&#160;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&#?\w+;/g, " ")
    .toLowerCase()
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean);
}

export function parsePosts(html) {
  return html.split("tgme_widget_message_wrap").slice(1).map((block) => {
    const time = block.match(/<time[^>]*datetime="([^"]+)"/);
    const text = block.match(/js-message_text"[^>]*>([\s\S]*?)<\/div>/);
    const post = block.match(/data-post="([^"]+)"/);
    return time && text
      ? { time: new Date(time[1]), lines: toLines(text[1]), url: post ? `https://t.me/${post[1]}` : SOURCE_URL }
      : null;
  }).filter(Boolean);
}

// Returns { liftId: "open" | "closed" | "unknown" } for the lifts this post speaks about.
export function readPost(lines) {
  const text = lines.join("\n");
  if (!/канатн|подъ[её]мник/.test(text)) return {};
  const result = {};
  let mode = null;
  for (const line of lines) {
    if (/вечер/.test(line)) break; // evening skiing is a separate schedule
    const closed = CLOSED_RE.test(line);
    const open = OPEN_RE.test(line);
    const about = LIFTS.filter((l) => l.re.test(line));
    if (closed || open) {
      mode = (closed && open) || FUTURE_RE.test(line) ? "unknown" : closed ? "closed" : "open";
      if (!about.length && mode !== "open" && /канатн|подъ[её]мник/.test(line)) {
        LIFTS.forEach((l) => { result[l.id] = mode; });
      }
    }
    if (mode) about.forEach((l) => { result[l.id] = mode; });
  }
  return result;
}

export function buildStatus(posts, now) {
  const today = mskDay(now);
  const lifts = {};
  LIFTS.forEach((l) => { lifts[l.id] = { status: "unknown", at: null, url: SOURCE_URL }; });
  posts
    .filter((p) => mskDay(p.time) === today && p.time <= now)
    .sort((a, b) => a.time - b.time)
    .forEach((p) => {
      Object.entries(readPost(p.lines)).forEach(([id, status]) => {
        lifts[id] = { status, at: p.time.toISOString(), url: p.url };
      });
    });
  return lifts;
}

export async function onRequestGet() {
  const headers = {
    "Access-Control-Allow-Origin": "*",
    "Content-Type": "application/json; charset=utf-8"
  };
  try {
    const res = await fetch(`https://t.me/s/${CHANNEL}`, {
      headers: { "User-Agent": "Mozilla/5.0" },
      cf: { cacheTtl: CACHE_SECONDS, cacheEverything: true }
    });
    if (!res.ok) throw new Error("source " + res.status);
    const posts = parsePosts(await res.text());
    if (!posts.length) throw new Error("no posts");
    return new Response(JSON.stringify({ ok: true, source: SOURCE_URL, lifts: buildStatus(posts, new Date()) }), {
      headers: { ...headers, "Cache-Control": `public, max-age=${CACHE_SECONDS}` }
    });
  } catch (err) {
    return new Response(JSON.stringify({ ok: false, source: SOURCE_URL }), {
      status: 502,
      headers: { ...headers, "Cache-Control": "no-store" }
    });
  }
}
