// All card prices come from PkmnPrices (PKMN_API_KEY): TCGplayer prices by
// condition, and PSA values worked out from recent eBay sales.
const fs = require("fs");
const path = require("path");

const API = "https://api.pkmnprices.com/v1";
const HOUR = 3600 * 1000;
const RAW_FOR = 24 * HOUR;     // how long a saved price is used before asking again
const GRADED_FOR = 72 * HOUR;  // graded lookups cost the most credits
const RETRY_MISSING = 24 * HOUR;
const PER_MINUTE = 55;         // the plan allows 60
const MAX_WAIT = 20000;

const CELEBRATION = new Function(
  `${fs.readFileSync(path.join(__dirname, "celebration30.js"), "utf8")};return CELEBRATION30`
)();

class PriceError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}
const busy = () => new PriceError(429, "Prices are busy. Try again in a minute.");

// ── Calls to PkmnPrices ────────────────────────────────────────
const sent = []; // when each recent request was (or will be) made
let blockedUntil = 0;
async function call(url, count) {
  const key = process.env.PKMN_API_KEY;
  if (!key) throw new PriceError(503, "Prices aren't set up yet.");
  const now = Date.now();
  if (blockedUntil > now) throw busy();
  while (sent.length && sent[0] < now - 60000) sent.shift();
  const at = sent.length < PER_MINUTE ? now : sent[sent.length - PER_MINUTE] + 60000;
  if (at - now > MAX_WAIT) throw busy();
  sent.push(at);
  if (at > now) await new Promise((done) => setTimeout(done, at - now));

  const r = await fetch(API + url, { headers: { "X-API-Key": key }, signal: AbortSignal.timeout(15000) });
  count(Number(r.headers.get("x-credits-charged")) || 0);
  if (r.status === 429) {
    blockedUntil = Date.now() + Math.min(Number(r.headers.get("retry-after")) || 60, 600) * 1000;
    throw busy();
  }
  if (!r.ok) {
    console.error("prices:", r.status, url);
    throw new PriceError(502, "Couldn't get prices.");
  }
  return r.json();
}

// ── Saved answers ──────────────────────────────────────────────
const memory = new Map();
const running = new Map();
const TABLE = "CREATE TABLE IF NOT EXISTS price_cache (key TEXT PRIMARY KEY, data JSONB NOT NULL, at TIMESTAMPTZ NOT NULL)";
let tableReady;
async function saved(db, key) {
  if (!db) return memory.get(key);
  const q = await db();
  tableReady ||= q.query(TABLE).catch((e) => { tableReady = null; throw e; });
  await tableReady;
  const row = (await q.query("SELECT data, at FROM price_cache WHERE key = $1", [key])).rows[0];
  return row && { data: row.data, at: new Date(row.at).getTime() };
}
async function save(db, key, data) {
  if (!db) return memory.set(key, { data, at: Date.now() });
  await (await db()).query(
    `INSERT INTO price_cache (key, data, at) VALUES ($1, $2, now())
     ON CONFLICT (key) DO UPDATE SET data = $2, at = now()`,
    [key, JSON.stringify(data)]
  );
}
// Use the saved answer while it's fresh; if asking again fails, an old one still helps
async function cached(db, key, freshFor, load) {
  const old = await saved(db, key);
  if (old && Date.now() - old.at < (typeof freshFor === "function" ? freshFor(old.data) : freshFor)) return old.data;
  if (running.has(key)) return running.get(key);
  const job = load()
    .then(async (data) => { await save(db, key, data); return data; })
    .catch((e) => { if (old) return old.data; throw e; })
    .finally(() => running.delete(key));
  running.set(key, job);
  return job;
}

// ── Finding the card ───────────────────────────────────────────
const plain = (s) => String(s || "").normalize("NFD").toLowerCase().replace(/[^a-z0-9]/g, "");
// "SV01: Scarlet & Violet" -> "scarletviolet"
const setKey = (s) => plain(String(s || "").replace(/^[^:]{1,10}:\s*/, ""));
const cardNumber = (s) => String(s || "").split("/")[0].trim().toUpperCase().replace(/^([A-Z]*)0+(?=\d)/, "$1");

// TCGplayer's product id for the ordinary printing (not 1st Edition or Shadowless)
function productId(d) {
  const listed = (d.variants_detailed || []).filter((v) => v.thirdParty?.tcgplayer);
  const plainest = listed.find((v) => !v.stamp?.length && v.subtype !== "shadowless") || listed[0];
  // Newer cards list it on the card itself instead
  return plainest?.thirdParty.tcgplayer || d.thirdParty?.tcgplayer ||
    Object.values(d.pricing?.tcgplayer || {}).find((v) => v?.productId)?.productId;
}

async function tcgdex(id) {
  const r = await fetch(`https://api.tcgdex.net/v2/en/cards/${id.includes("%") ? id : encodeURIComponent(id)}`,
    { signal: AbortSignal.timeout(10000) });
  if (!r.ok) throw new PriceError(r.status === 404 ? 404 : 502, "Couldn't look up that card.");
  return r.json();
}

// What one of the app's cards is: name, number, set and TCGplayer id
async function cardInfo(set, card) {
  if (set === "celebration") {
    const c = CELEBRATION.find((x) => x.id === card);
    if (!c) throw new PriceError(404, "No such card");
    const [number, total] = c.label.replace(/^CC\s*/, "").split("/");
    // Cards whose picture comes from TCGplayer carry the id in its address
    let tcgplayer = Number(/tcgplayer\.com\/.*\/(\d+)\.jpg$/.exec(c.img)?.[1]);
    if (!tcgplayer) tcgplayer = productId(await tcgdex(card).catch(() => ({})));
    return { name: c.n, number, total, set: "30th Celebration", tcgplayer };
  }
  const d = await tcgdex(set === "base" ? `base1-${card}` : card);
  return {
    name: d.name, number: d.localId, total: d.set?.cardCount?.official, set: d.set?.name,
    tcgplayer: productId(d),
  };
}

// The row from a name and number search that is in the same set
function bestMatch(card, rows) {
  const wanted = setKey(card.set);
  const anniversary = wanted.includes("30th");
  let best, top = 0;
  for (const row of rows) {
    if (cardNumber(row.number) !== cardNumber(card.number)) continue;
    const theirs = setKey(row.set?.name);
    let score = 0;
    if (theirs === wanted) score = 10;
    else if (anniversary) score = theirs.includes("30th") ? 6 : 0; // not the 25th "Celebrations"
    else if (theirs.includes(wanted) || wanted.includes(theirs)) score = 3;
    // A longer set name can be another set ("Base Set 2"), so the total has to agree
    if (score && Number(row.total_set_number) === Number(card.total)) score += 5;
    if (!anniversary && score === 3) score = 0;
    if (score > top) { best = row; top = score; }
  }
  return best;
}

async function findCard(db, set, card, count) {
  // "map2": matches saved before cards were looked up by TCGplayer id are redone
  const found = await cached(db, `map2:${set}:${card}`, (d) => (d.id ? Infinity : RETRY_MISSING), async () => {
    const info = await cardInfo(set, card);
    // The id picks out exactly one card, whatever the set is called or the card numbered
    if (info.tcgplayer) {
      const query = new URLSearchParams({ tcg_player_id: info.tcgplayer, language: "English" });
      const r = await call(`/cards?${query}`, count);
      const row = (r.data || []).find((x) => Number(x.tcg_player_id) === Number(info.tcgplayer));
      if (row) return { id: row.id };
    }
    const name = info.name.replace(/[δ★☆◇]/g, "").trim();
    const query = new URLSearchParams({ name, number: info.number, language: "English", per_page: "100" });
    const r = await call(`/cards?${query}`, count);
    return { id: bestMatch(info, r.data || [])?.id ?? null };
  });
  return found.id;
}

// ── Prices ─────────────────────────────────────────────────────
const CONDITIONS = { "Near Mint": "nm", "Lightly Played": "lp", "Moderately Played": "mp" };
const VARIANTS = ["holofoil", "unlimitedholofoil", "normal", "unlimited", "reverseholofoil"];

// One printing of the card: the ordinary one, not 1st Edition, where there is a choice
function rawPrices(prices) {
  const byVariant = new Map();
  for (const p of prices || []) {
    const key = CONDITIONS[p.condition];
    if (p.source !== "tcgplayer" || !key || typeof p.market_price !== "number") continue;
    if (!byVariant.has(p.variant)) byVariant.set(p.variant, {});
    byVariant.get(p.variant)[key] = p.market_price;
  }
  const rank = (v) => {
    const i = VARIANTS.indexOf(plain(v));
    return i >= 0 ? i : plain(v).includes("1st") ? 99 : 50;
  };
  const variant = [...byVariant.keys()].sort((a, b) => rank(a) - rank(b))[0];
  return { variant: variant || null, ...byVariant.get(variant) };
}

const median = (list) => {
  const s = [...list].sort((a, b) => a - b);
  const mid = s.length >> 1;
  return Math.round((s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2) * 100) / 100;
};

// The middle price of the last few sales at each PSA grade
async function gradedPrices(id, variant, count) {
  const firstEdition = plain(variant).includes("1st");
  const out = {};
  for (const grade of ["10", "9", "8", "7", "6"]) {
    const query = new URLSearchParams({
      graded: "true", grader: "PSA", grade, period: "365", sort: "date_desc", limit: "10",
      sale_type: "auction,fixed_price",
    });
    const r = await call(`/cards/${id}/listings/ebay?${query}`, count);
    const sales = (r.data || []).filter((s) =>
      s.currency === "USD" && typeof s.price === "number" && s.attribution !== "shared" &&
      (firstEdition || !/1st|shadowless/i.test(`${s.variant} ${s.title}`)));
    if (sales.length) out[`psa${grade}`] = median(sales.map((s) => s.price));
  }
  return out;
}

// { nm, lp, mp, market, psa10 ... psa6 }; prices that don't exist are left out
async function cardPrices({ set, card, graded, db, count }) {
  const id = await findCard(db, set, card, count);
  if (!id) return {};
  const { variant, ...raw } = await cached(db, `raw:${id}`, RAW_FOR, async () =>
    rawPrices((await call(`/cards/${id}?currency=usd`, count)).prices));
  // "market" keeps values picked before the switch up to date
  const out = { ...raw, ...(raw.nm !== undefined && { market: raw.nm }) };
  if (graded) {
    try {
      Object.assign(out, await cached(db, `psa:${id}`, GRADED_FOR, () => gradedPrices(id, variant, count)));
    } catch (e) {
      if (!Object.keys(out).length) throw e;
      out.gradedFailed = true; // still show the raw prices
    }
  }
  return out;
}

// Today's credits on the PkmnPrices plan. Asking costs none, and still works once they run out
async function quota() {
  const key = process.env.PKMN_API_KEY;
  if (!key) return { error: "PKMN_API_KEY isn't set." };
  try {
    const r = await fetch(`${API}/quota`, { headers: { "X-API-Key": key }, signal: AbortSignal.timeout(8000) });
    if (!r.ok) return { error: `PkmnPrices answered ${r.status}.` };
    const q = await r.json();
    return {
      plan: q.plan, limit: q.credits_limit, used: q.credits_used,
      remaining: q.credits_remaining, resets: q.resets_at,
    };
  } catch (e) {
    return { error: "Couldn't reach PkmnPrices." };
  }
}

module.exports = { cardPrices, quota };
