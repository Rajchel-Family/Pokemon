// Time in the app, reported for the admin dashboard
(() => {
  const IDLE = 5 * 60 * 1000; // an untouched screen stops counting
  let seconds = 0, touched = Date.now(), ticked = Date.now();

  function send() {
    if (!Account.user) { seconds = 0; return; }
    const body = JSON.stringify({ user: Account.user, seconds: Math.round(seconds) });
    seconds = 0;
    fetch("/api/ping", { method: "POST", headers: { "Content-Type": "application/json" }, body, keepalive: true })
      .catch(() => {});
  }
  function tick() {
    const now = Date.now();
    // Capped, so a sleeping phone doesn't count as time in the app
    if (now - touched < IDLE) seconds += Math.min(now - ticked, 15000) / 1000;
    ticked = now;
  }
  for (const type of ["pointerdown", "keydown", "scroll", "touchstart"]) {
    addEventListener(type, () => { touched = Date.now(); }, { capture: true, passive: true });
  }
  setInterval(() => {
    if (document.hidden) return;
    tick();
    if (seconds >= 60) send();
  }, 10000);
  document.addEventListener("visibilitychange", () => {
    if (document.hidden) { tick(); send(); }
    else ticked = touched = Date.now();
  });
  addEventListener("load", send); // marks the user as seen
})();

// ── Dashboard ──────────────────────────────────────────────────
const Admin = { data: {}, loading: "" };

const dollars = (n) => (n > 0 && n < 0.01 ? "<$0.01" : fmt(n));
const many = (n) => n.toLocaleString("en-US");
const duration = (s) => (s < 60 ? `${s}s` : s < 3600 ? `${Math.round(s / 60)}m` : `${(s / 3600).toFixed(1)}h`);
const when = (d) => (d ? new Date(d).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" }) : "never");
const stat = (label, value, note) => `<div><dt>${label}</dt><dd>${value}${note ? `<small>${note}</small>` : ""}</dd></div>`;

const apiStats = (u) =>
  stat("AI scans", many(u.scans), `${many(u.tokens_in + u.tokens_out)} tokens`) +
  stat("AI cost (est.)", dollars(u.scan_cost)) +
  stat("PkmnPrices credits", many(u.pkmnprices));

function quotaHtml(q) {
  if (!q || q.error) return `<p class="note">${esc(q?.error || "Not available.")}</p>`;
  const share = q.limit ? Math.min(100, (q.used / q.limit) * 100) : 0;
  const resets = q.resets ? new Date(q.resets).toLocaleString("en-US", { weekday: "short", hour: "numeric", minute: "2-digit" }) : "";
  return `<div class="quota">
      <div class="bar" role="img" aria-label="${Math.round(share)}% of today's credits used"><div style="width:${share}%;${share >= 80 ? "background:var(--need)" : ""}"></div></div>
    </div><dl class="stats">
      ${stat("Used today", many(q.used), `${share > 0 && share < 1 ? "under 1" : Math.round(share)}% of ${many(q.limit)}`)}
      ${stat("Left today", many(q.remaining), resets && `resets ${resets}`)}
      ${stat("Plan", esc(String(q.plan || "").replace(/^./, (c) => c.toUpperCase())))}
    </dl>`;
}

function overviewHtml(d) {
  const t = d.totals;
  const time = d.all.seconds;
  return `<dl class="stats">
      ${stat("Users", many(t.users), `${many(t.newUsers)} new this week`)}
      ${stat("Active this week", many(t.active))}
      ${stat("Time in app", duration(time), t.users ? `${duration(Math.round(time / t.users))} per user` : "")}
      ${stat("Cards collected", many(t.cards), t.users ? `${many(Math.round(t.cards / t.users))} per user` : "")}
      ${stat("Collection value", fmt(t.value))}
    </dl>
    ${heading("PkmnPrices daily credits")}${quotaHtml(d.quota)}
    ${heading("API use, last 30 days")}<dl class="stats">${apiStats(d.month)}</dl>
    ${heading("API use, all time")}<dl class="stats">${apiStats(d.all)}</dl>
    <p class="note">Signed-out visitors: ${many(d.guests.pkmnprices)} PkmnPrices credits (included above). Usage is counted from when this dashboard was added.</p>
    ${heading("Users")}<div class="rows">${d.users.map((u) => `<a href="#/admin/${u.id}">
      <div><b>${esc(u.username)}${u.owner ? " · owner" : u.admin ? " · admin" : ""}</b><span>${many(u.cards)} cards · ${duration(u.seconds)} · seen ${when(u.seen)}</span></div>
      <div><b>${many(u.scans)} scans</b><span>${dollars(u.scan_cost)}</span></div></a>`).join("")}</div>`;
}

function userHtml(d) {
  const u = d.user;
  const role = d.owner && !u.owner
    ? `<button class="pill" data-role="${u.admin ? "" : "1"}">${u.admin ? "Remove admin" : "Make admin"}</button>` : "";
  return `<div class="profile-card"><div><b>${esc(u.username)}</b><span>${u.owner ? "Owner" : u.admin ? "Admin" : "User"} · joined ${when(u.joined)} · seen ${when(u.seen)}</span></div>${role}</div>
    <dl class="stats">
      ${stat("Time in app", duration(u.seconds))}
      ${stat("Cards collected", many(u.cards))}
      ${stat("Collection value", fmt(u.value))}
    </dl>
    ${heading("API use, all time")}<dl class="stats">${apiStats(u)}</dl>
    ${heading("Cards by set")}<div class="rows">${d.sets.map((s) => `<div><div><b>${esc(ALL_SETS.get(s.set)?.title || s.set)}</b></div><div>${many(s.cards)}</div></div>`).join("") || `<p class="note">No cards yet.</p>`}</div>
    ${heading("Last 30 days")}<div class="rows">${d.days.map((x) => `<div>
      <div><b>${when(`${x.date}T12:00:00`)}</b><span>${duration(x.seconds)} in app</span></div>
      <div><b>${many(x.scans)} scans · ${dollars(x.scan_cost)}</b><span>${many(x.pkmnprices)} price credits</span></div></div>`).join("") || `<p class="note">Nothing recorded yet.</p>`}</div>`;
}

// Draws what is already loaded at once; fetches again on each new visit
function renderAdmin(id) {
  const key = id ? `user?id=${encodeURIComponent(id)}` : "overview";
  const draw = () => {
    const d = Admin.data[key];
    main.innerHTML = !d ? `<div class="empty">Loading…</div>`
      : d.error ? `<div class="empty">${esc(d.error)}</div>`
      : id ? userHtml(d) : overviewHtml(d);
  };
  draw();
  if (Admin.loading === key) return;
  Admin.loading = key;
  loadAdmin(key).then(() => { if (view === "admin" && Admin.loading === key) draw(); });
}
async function loadAdmin(key) {
  try {
    const r = await fetch(`/api/admin/${key}`);
    const d = await r.json().catch(() => ({}));
    Admin.data[key] = r.ok ? d : { error: d.error || "Something went wrong." };
  } catch (e) {
    Admin.data[key] = { error: "Can't reach the server." };
  }
}
// Leaving the dashboard means the next visit loads fresh numbers
addEventListener("hashchange", () => { Admin.loading = ""; });
addEventListener("click", async (e) => {
  const button = e.target.closest("[data-role]");
  if (!button || view !== "admin") return;
  button.disabled = true;
  const r = await fetch("/api/admin/role", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ id: Number(adminUser), admin: !!button.dataset.role }),
  }).catch(() => null);
  if (!r?.ok) alert("Couldn't change that. Try again.");
  Admin.loading = "";
  renderAdmin(adminUser);
});
