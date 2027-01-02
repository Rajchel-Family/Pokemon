// Accounts and saved collections, stored in Postgres (DATABASE_URL).
const crypto = require("crypto");
const fs = require("fs");
const path = require("path");
const { promisify } = require("util");
const { Pool } = require("pg");
const { scanCard } = require("./scan");

const scrypt = promisify(crypto.scrypt);
const SESSION_DAYS = 90;
const MAX_BODY = 64 * 1024;
const MAX_PHOTO_BODY = 3 * 1024 * 1024;
// Each scan costs money, so there is a cap for everyone together as well as per account
const SCANS_PER_DAY = Number(process.env.SCAN_DAILY_LIMIT) || 300;
const MAX_OPS = 1000;

// Only real sets and cards can be saved
const read = (file) => fs.readFileSync(path.join(__dirname, file), "utf8");
const ids = (file) => [...read(file).matchAll(/"id":"([^"]+)"/g)].map((m) => m[1]);
const CARDS = {
  base: new Set(Array.from({ length: 102 }, (_, i) => String(i + 1))),
  celebration: new Set(ids("celebration30.js")),
};
const SETS = new Set(ids("catalog.js")); // also holds era ids, which are harmless
const MAX_ROWS = 60000; // per account: more than every card there is

// Other sets' card ids are "<set id>-<number>"
function validCard(set, card) {
  if (Object.hasOwn(CARDS, set)) return CARDS[set].has(card);
  return SETS.has(set) && typeof card === "string" && card.startsWith(`${set}-`) && /^[\w.\-!?%]{1,40}$/.test(card);
}

const SCHEMA = `
  CREATE TABLE IF NOT EXISTS users (
    id SERIAL PRIMARY KEY,
    username TEXT NOT NULL UNIQUE,
    password_hash TEXT NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
  );
  CREATE TABLE IF NOT EXISTS sessions (
    token_hash TEXT PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    expires_at TIMESTAMPTZ NOT NULL
  );
  CREATE TABLE IF NOT EXISTS owned (
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    set_id TEXT NOT NULL,
    card_id TEXT NOT NULL,
    PRIMARY KEY (user_id, set_id, card_id)
  );
  -- The price the user picked for a card (e.g. near mint or PSA 10)
  CREATE TABLE IF NOT EXISTS card_values (
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    set_id TEXT NOT NULL,
    card_id TEXT NOT NULL,
    grade TEXT NOT NULL,
    value NUMERIC(12,2) NOT NULL,
    PRIMARY KEY (user_id, set_id, card_id)
  );
  -- Sets the user starred (or un-starred)
  CREATE TABLE IF NOT EXISTS collecting (
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    set_id TEXT NOT NULL,
    collecting BOOLEAN NOT NULL,
    PRIMARY KEY (user_id, set_id)
  );
`;

const GRADES = new Set(["nm", "lp", "mp", "psa10", "psa9", "psa8", "psa7", "psa6", "market", "low", "mid"]);
const validPrice = (p) =>
  p === null || (p && GRADES.has(p.grade) && Number.isFinite(p.value) && p.value >= 0 && p.value < 1e9);

let pool;
let ready;
function db() {
  if (!pool) {
    pool = new Pool({ connectionString: process.env.DATABASE_URL, max: 5, connectionTimeoutMillis: 5000 });
    pool.on("error", (e) => console.error("database:", e.message));
  }
  // Create the tables on first use; try again next time if the database was down
  ready ||= pool.query(SCHEMA).catch((e) => { ready = null; throw e; });
  return ready.then(() => pool);
}

class HttpError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}

// ── Rate limiting (in memory, per server process) ──────────────
const hits = new Map();
function limit(key, max, minutes) {
  const now = Date.now();
  let h = hits.get(key);
  if (!h || h.reset < now) hits.set(key, (h = { n: 0, reset: now + minutes * 60000 }));
  if (++h.n > max) throw new HttpError(429, "Too many tries. Wait a few minutes.");
}
setInterval(() => {
  for (const [k, h] of hits) if (h.reset < Date.now()) hits.delete(k);
}, 600000).unref();
const clientIp = (req) => req.headers["x-real-ip"] || req.socket.remoteAddress;

// ── Passwords and sessions ─────────────────────────────────────
async function hashPassword(password, salt = crypto.randomBytes(16)) {
  const key = await scrypt(password, salt, 64);
  return `${salt.toString("hex")}:${key.toString("hex")}`;
}
async function checkPassword(password, stored) {
  const again = await hashPassword(password, Buffer.from(stored.split(":")[0], "hex"));
  return crypto.timingSafeEqual(Buffer.from(again), Buffer.from(stored));
}
const sha = (s) => crypto.createHash("sha256").update(s).digest("hex");
const readToken = (req) => /(?:^|;\s*)session=([a-f0-9]{64})/.exec(req.headers.cookie || "")?.[1];

function cookie(req, value, maxAge) {
  const secure = req.headers["x-forwarded-proto"] === "https" ? "; Secure" : "";
  return `session=${value}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAge}${secure}`;
}

async function startSession(req, res, userId) {
  const token = crypto.randomBytes(32).toString("hex");
  const q = await db();
  await q.query("DELETE FROM sessions WHERE expires_at < now()");
  await q.query(
    "INSERT INTO sessions (token_hash, user_id, expires_at) VALUES ($1, $2, now() + make_interval(days => $3))",
    [sha(token), userId, SESSION_DAYS]
  );
  res.setHeader("Set-Cookie", cookie(req, token, SESSION_DAYS * 86400));
}

async function currentUser(req) {
  const token = readToken(req);
  if (!token) return null;
  const q = await db();
  const r = await q.query(
    `SELECT u.id, u.username FROM sessions s JOIN users u ON u.id = s.user_id
     WHERE s.token_hash = $1 AND s.expires_at > now()`,
    [sha(token)]
  );
  return r.rows[0] || null;
}

// ── Requests ───────────────────────────────────────────────────
async function readJson(req, max = MAX_BODY) {
  // Requiring JSON also stops other websites posting forms with your cookie
  if (!/^application\/json\b/.test(req.headers["content-type"] || "")) {
    throw new HttpError(415, "Expected JSON");
  }
  const chunks = [];
  let size = 0;
  for await (const c of req) {
    size += c.length;
    if (size > max) throw new HttpError(413, "Request too large");
    chunks.push(c);
  }
  try { return JSON.parse(Buffer.concat(chunks).toString() || "{}") || {}; }
  catch (e) { throw new HttpError(400, "Bad JSON"); }
}

function credentials(body) {
  const username = String(body.username || "").trim().toLowerCase();
  const password = String(body.password || "");
  if (!/^[a-z0-9_]{3,20}$/.test(username)) {
    throw new HttpError(400, "Username: 3–20 letters, numbers or _");
  }
  if (password.length < 8 || password.length > 200) {
    throw new HttpError(400, "Password must be at least 8 characters");
  }
  return { username, password };
}

const routes = {
  "GET /api/me": async (req) => {
    const user = await currentUser(req);
    if (!user) return { user: null };
    const q = await db();
    const r = await q.query("SELECT set_id, card_id FROM owned WHERE user_id = $1", [user.id]);
    const owned = {};
    for (const row of r.rows) (owned[row.set_id] ||= []).push(row.card_id);
    const v = await q.query("SELECT set_id, card_id, grade, value FROM card_values WHERE user_id = $1", [user.id]);
    const values = {};
    for (const row of v.rows) (values[row.set_id] ||= {})[row.card_id] = [row.grade, Number(row.value)];
    const c = await q.query("SELECT set_id, collecting FROM collecting WHERE user_id = $1", [user.id]);
    const collecting = Object.fromEntries(c.rows.map((row) => [row.set_id, row.collecting]));
    return { user: user.username, owned, values, collecting };
  },

  "POST /api/signup": async (req, res) => {
    const { username, password } = credentials(await readJson(req));
    limit(`signup:${clientIp(req)}`, 10, 60);
    const q = await db();
    const r = await q.query(
      "INSERT INTO users (username, password_hash) VALUES ($1, $2) ON CONFLICT (username) DO NOTHING RETURNING id",
      [username, await hashPassword(password)]
    );
    if (!r.rows.length) throw new HttpError(409, "That username is taken");
    await startSession(req, res, r.rows[0].id);
    return { user: username };
  },

  "POST /api/login": async (req, res) => {
    const { username, password } = credentials(await readJson(req));
    limit(`login-ip:${clientIp(req)}`, 30, 15);
    limit(`login:${clientIp(req)}:${username}`, 8, 15);
    const q = await db();
    const r = await q.query("SELECT id, password_hash FROM users WHERE username = $1", [username]);
    const row = r.rows[0];
    // Hash even for unknown names so both failures take the same time
    const ok = row ? await checkPassword(password, row.password_hash) : (await hashPassword(password), false);
    if (!ok) throw new HttpError(401, "Wrong username or password");
    await startSession(req, res, row.id);
    return { user: username };
  },

  "POST /api/logout": async (req, res) => {
    await readJson(req);
    const token = readToken(req);
    if (token) await (await db()).query("DELETE FROM sessions WHERE token_hash = $1", [sha(token)]);
    res.setHeader("Set-Cookie", cookie(req, "", 0));
    return { user: null };
  },

  // { image: base64 JPEG } -> what the card is and where it is in the app
  "POST /api/scan": async (req) => {
    const user = await currentUser(req);
    if (!user) throw new HttpError(401, "Sign in to scan cards");
    const { image } = await readJson(req, MAX_PHOTO_BODY);
    limit(`scan:${user.id}`, 40, 60);
    limit("scan:all", SCANS_PER_DAY, 24 * 60);
    return scanCard(image);
  },

  // Changes: { user, ops: [{ set, card, owned } or { set, card, price }] }
  // price is { grade, value }, or null to clear it. { set, collecting } stars a set
  "POST /api/owned": async (req) => {
    const body = await readJson(req);
    const user = await currentUser(req);
    // The name check stops one account's unsent changes landing in another
    if (!user || user.username !== body.user) throw new HttpError(401, "Sign in again");
    if (!Array.isArray(body.ops) || body.ops.length > MAX_OPS) throw new HttpError(400, "Bad request");
    const ops = body.ops.filter((o) => {
      if (!o || typeof o.set !== "string") return false;
      if (o.collecting !== undefined) return SETS.has(o.set) && typeof o.collecting === "boolean";
      return validCard(o.set, o.card) &&
        (o.price === undefined ? typeof o.owned === "boolean" : validPrice(o.price));
    });
    const client = await (await db()).connect();
    try {
      await client.query("BEGIN");
      for (const o of ops) {
        if (o.collecting !== undefined) {
          await client.query(
            `INSERT INTO collecting (user_id, set_id, collecting) VALUES ($1, $2, $3)
             ON CONFLICT (user_id, set_id) DO UPDATE SET collecting = $3`,
            [user.id, o.set, o.collecting]
          );
          continue;
        }
        if (o.price !== undefined) {
          if (o.price) {
            await client.query(
              `INSERT INTO card_values (user_id, set_id, card_id, grade, value) VALUES ($1, $2, $3, $4, $5)
               ON CONFLICT (user_id, set_id, card_id) DO UPDATE SET grade = $4, value = $5`,
              [user.id, o.set, o.card, o.price.grade, o.price.value]
            );
          } else {
            await client.query(
              "DELETE FROM card_values WHERE user_id = $1 AND set_id = $2 AND card_id = $3",
              [user.id, o.set, o.card]
            );
          }
          continue;
        }
        await client.query(
          o.owned
            ? "INSERT INTO owned (user_id, set_id, card_id) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING"
            : "DELETE FROM owned WHERE user_id = $1 AND set_id = $2 AND card_id = $3",
          [user.id, o.set, o.card]
        );
      }
      const total = await client.query(
        `SELECT (SELECT count(*) FROM owned WHERE user_id = $1) +
                (SELECT count(*) FROM card_values WHERE user_id = $1) AS n`,
        [user.id]
      );
      if (Number(total.rows[0].n) > MAX_ROWS) throw new HttpError(413, "Collection is too large");
      await client.query("COMMIT");
    } catch (e) {
      await client.query("ROLLBACK").catch(() => {});
      throw e;
    } finally {
      client.release();
    }
    return { saved: ops.length };
  },
};

async function handleApi(req, res, pathname) {
  let status = 200;
  let body;
  try {
    const route = routes[`${req.method} ${pathname}`];
    if (!route) throw new HttpError(404, "Not found");
    if (!process.env.DATABASE_URL) throw new HttpError(503, "Accounts are not set up");
    body = await route(req, res);
  } catch (e) {
    // Errors with a status (ours and the scanner's) are safe to show
    if (!e.status) console.error(e);
    status = e.status || 500;
    body = { error: e.status ? e.message : "Server error" };
  }
  res.writeHead(status, { "Content-Type": "application/json", "Cache-Control": "no-store" });
  res.end(JSON.stringify(body));
}

module.exports = { handleApi };
