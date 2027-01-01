// Sign-in and syncing. Signed out, cards stay in this browser only.
// Signed in, the server holds the collection and this browser keeps a copy
// plus any changes that haven't been sent yet, so it works offline.
const Account = (() => {
  const SETS_KEYS = { base: "basesetOwned", celebration: "celebration30Owned" };
  const read = (key, fallback) => {
    try { return JSON.parse(localStorage.getItem(key)) ?? fallback; } catch (e) { return fallback; }
  };
  const write = (key, value) => { try { localStorage.setItem(key, JSON.stringify(value)); } catch (e) {} };
  const drop = (key) => { try { localStorage.removeItem(key); } catch (e) {} };

  let user = read("account", null);
  let available = !!user;
  let status = "";
  let onChange = () => {};
  let chain = Promise.resolve();
  let seq = Date.now();

  const storageKey = (key) => (user ? `acct:${user}:${key}` : key);
  const queueKey = () => `acct:${user}:queue`;
  const queue = () => read(queueKey(), {});
  const pending = () => (user ? Object.keys(queue()).length : 0);
  const toStored = (set, card) => (set === "base" ? Number(card) : card);

  async function api(path, body) {
    const r = await fetch(path, body && {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    const data = await r.json().catch(() => ({}));
    if (!r.ok) throw Object.assign(new Error(data.error || "Server error"), { status: r.status });
    return data;
  }

  function setUser(name) {
    user = name;
    name ? write("account", name) : drop("account");
    onChange();
  }

  // Later changes to the same card replace earlier ones
  function record(set, card, owned) {
    if (!user) return;
    const q = queue();
    q[`${set}|${card}`] = [owned, ++seq];
    write(queueKey(), q);
  }

  async function flush() {
    while (user) {
      const batch = Object.entries(queue()).slice(0, 500);
      if (!batch.length) return;
      const ops = batch.map(([k, [owned]]) => {
        const [set, card] = k.split("|");
        return { set, card, owned };
      });
      await api("/api/owned", { user, ops });
      const q = queue();
      // Keep anything changed again while this was being sent
      for (const [k, [, n]] of batch) if (q[k]?.[1] === n) delete q[k];
      write(queueKey(), q);
    }
  }

  async function pull() {
    const me = await api("/api/me");
    available = true;
    if (!me.user) {
      if (user) { status = "You were signed out. Sign in again."; setUser(null); }
      else onChange();
      return;
    }
    user = me.user;
    write("account", user);
    const unsent = Object.entries(queue());
    for (const [set, key] of Object.entries(SETS_KEYS)) {
      const cards = new Set((me.owned[set] || []).map((c) => toStored(set, c)));
      for (const [k, [owned]] of unsent) {
        const [s, card] = k.split("|");
        if (s === set) owned ? cards.add(toStored(set, card)) : cards.delete(toStored(set, card));
      }
      write(storageKey(key), [...cards]);
    }
    onChange();
  }

  // Runs one at a time, so an older reply can't overwrite a newer change
  function run(task) {
    chain = chain.then(task).then(
      () => { if (status.startsWith("Can't")) { status = ""; onChange(); } },
      (e) => {
        if (e.status === 401) { status = "You were signed out. Sign in again."; setUser(null); }
        else if (e.status === 503 || e.status === 404) { if (!user) available = false; }
        else status = "Can't reach the server. Changes are kept on this device.";
        onChange();
      }
    );
    return chain;
  }
  const push = () => run(flush);
  const sync = () => run(async () => { await flush(); await pull(); });

  // Offer to copy cards marked while signed out into the account, once
  function importGuest() {
    const ops = [];
    for (const [set, key] of Object.entries(SETS_KEYS)) {
      for (const card of read(key, [])) ops.push([set, String(card)]);
    }
    const flag = `acct:${user}:imported`;
    if (!ops.length || read(flag, false)) return;
    write(flag, true);
    if (!confirm(`Add the ${ops.length} cards marked on this device to ${user}'s account?`)) return;
    for (const [set, card] of ops) record(set, card, true);
  }

  async function signIn(mode, username, password) {
    const r = await api(`/api/${mode}`, { username, password });
    status = "";
    setUser(r.user);
    importGuest();
    await sync();
  }

  async function signOut() {
    await push();
    if (pending() && !confirm(`${pending()} changes haven't been saved to your account. Sign out and lose them?`)) return false;
    await api("/api/logout", {});
    for (const key of [...Object.values(SETS_KEYS), "queue"]) drop(`acct:${user}:${key}`);
    status = "";
    setUser(null);
    return true;
  }

  function start(callback) {
    onChange = callback;
    onChange();
    sync();
    addEventListener("online", sync);
    document.addEventListener("visibilitychange", () => { if (!document.hidden) sync(); });
  }

  return {
    start, record, push, signIn, signOut, storageKey,
    get user() { return user; },
    get available() { return available; },
    get status() { return status; },
  };
})();
