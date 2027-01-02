// Sign-in and syncing. Signed out, cards stay in this browser only.
// Signed in, the server holds the collection and this browser keeps a copy
// plus any changes that haven't been sent yet, so it works offline.
const Account = (() => {
  // Where each set is kept in this browser
  const NAMED = { base: "basesetOwned", celebration: "celebration30Owned" };
  const storeKey = (set) => NAMED[set] || `set:${set}`;
  const read = (key, fallback) => {
    try { return JSON.parse(localStorage.getItem(key)) ?? fallback; } catch (e) { return fallback; }
  };
  const write = (key, value) => { try { localStorage.setItem(key, JSON.stringify(value)); } catch (e) {} };
  const drop = (key) => { try { localStorage.removeItem(key); } catch (e) {} };

  let user = read("account", null);
  let available = !!user;
  let status = "";
  let admin = false; // only decides what to show; the server checks for itself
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
    admin = false;
    name ? write("account", name) : drop("account");
    onChange();
  }

  // Later changes to the same card replace earlier ones
  function record(set, card, owned) {
    if (!user) return;
    const q = queue();
    q[`${set}|${card}`] = [owned, ++seq];
    if (!owned) delete q[`${set}|${card}|qty`];
    write(queueKey(), q);
  }

  // Number of copies. Re-added at the end, so it's sent after the card itself
  function recordQty(set, card, n) {
    if (!user) return;
    const q = queue();
    delete q[`${set}|${card}|qty`];
    q[`${set}|${card}|qty`] = [n, ++seq];
    write(queueKey(), q);
  }

  // price is [grade, value], or null to clear it
  function recordValue(set, card, price) {
    if (!user) return;
    const q = queue();
    q[`${set}|${card}|value`] = [price, ++seq];
    write(queueKey(), q);
  }

  function recordCollecting(set, on) {
    if (!user) return;
    const q = queue();
    q[`${set}||collecting`] = [on, ++seq];
    write(queueKey(), q);
  }

  // Ids of the sets with anything saved under this prefix ("" is signed out)
  function localSets(prefix) {
    const found = new Set();
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      if (!key.startsWith(prefix)) continue;
      const m = /^(?:(basesetOwned)|(celebration30Owned)|set:([^:]+?))(?:Values|Counts)?$/.exec(key.slice(prefix.length));
      if (m) found.add(m[1] ? "base" : m[2] ? "celebration" : m[3]);
    }
    return found;
  }

  async function flush() {
    while (user) {
      const batch = Object.entries(queue()).slice(0, 500);
      if (!batch.length) return;
      const ops = batch.map(([k, [data]]) => {
        const [set, card, kind] = k.split("|");
        if (kind === "collecting") return { set, collecting: data };
        if (!kind) return { set, card, owned: data };
        if (kind === "qty") return { set, card, qty: data };
        return { set, card, price: data && { grade: data[0], value: data[1] } };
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
    admin = !!me.admin;
    write("account", user);
    const unsent = Object.entries(queue());
    const sets = new Set([...Object.keys(me.owned), ...Object.keys(me.values || {}), ...localSets(`acct:${user}:`)]);
    for (const [k] of unsent) if (!k.endsWith("||collecting")) sets.add(k.split("|")[0]);
    for (const set of sets) {
      const key = storeKey(set);
      const cards = new Set((me.owned[set] || []).map((c) => toStored(set, c)));
      const values = { ...me.values?.[set] };
      const counts = { ...me.counts?.[set] };
      for (const [k, [data]] of unsent) {
        const [s, card, kind] = k.split("|");
        if (s !== set || kind === "collecting") continue;
        if (kind === "value") data ? (values[card] = data) : delete values[card];
        else if (kind === "qty") counts[card] = data;
        else if (data) cards.add(toStored(set, card));
        else { cards.delete(toStored(set, card)); delete counts[card]; }
      }
      write(storageKey(`${key}Counts`), counts);
      write(storageKey(key), [...cards]);
      write(storageKey(`${key}Values`), values);
    }
    const collecting = { ...me.collecting };
    for (const [k, [on]] of unsent) {
      const [set, , kind] = k.split("|");
      if (kind === "collecting") collecting[set] = on;
    }
    write(storageKey("collecting"), collecting);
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
    const values = [];
    for (const set of localSets("")) {
      const key = storeKey(set);
      for (const card of read(key, [])) ops.push([set, String(card)]);
      for (const [card, price] of Object.entries(read(`${key}Values`, {}))) values.push([set, card, price]);
    }
    const flag = `acct:${user}:imported`;
    const picks = Object.entries(read("collecting", {}));
    if ((!ops.length && !picks.length) || read(flag, false)) return;
    write(flag, true);
    if (!confirm(`Add the ${ops.length} cards marked on this device (and your starred sets) to ${user}'s account?`)) return;
    for (const [set, on] of picks) recordCollecting(set, on);
    for (const [set, card] of ops) record(set, card, true);
    for (const [set, card, price] of values) recordValue(set, card, price);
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
    const keys = [...localSets(`acct:${user}:`)].flatMap((s) => [storeKey(s), `${storeKey(s)}Values`, `${storeKey(s)}Counts`]);
    for (const key of [...keys, "queue", "collecting"]) drop(`acct:${user}:${key}`);
    status = "";
    setUser(null);
    return true;
  }

  async function deleteAccount(password) {
    await chain; // let anything being saved finish first
    await api("/api/delete-account", { user, password });
    for (const key of Object.keys(localStorage)) if (key.startsWith(`acct:${user}:`)) drop(key);
    status = "";
    setUser(null);
  }

  function start(callback) {
    onChange = callback;
    onChange();
    sync();
    addEventListener("online", sync);
    document.addEventListener("visibilitychange", () => { if (!document.hidden) sync(); });
  }

  return {
    start, record, recordQty, recordValue, recordCollecting, push, signIn, signOut, deleteAccount, storageKey,
    get user() { return user; },
    get admin() { return !!user && admin; },
    get available() { return available; },
    get status() { return status; },
  };
})();
