/* Mosaic accounts — separate journals per trading account.
 * The registry lists accounts; each account's trades live under their own storage key.
 * The first account ("main") keeps the original key, so existing journals need no migration. */
(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.MosaicAccounts = api.createRegistry(root.localStorage);
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";

  const REGISTRY_KEY = "mosaic.accounts.v1";
  const LEGACY_TRADES_KEY = "mosaic.trade-journal.v1";
  const TRADES_PREFIX = `${LEGACY_TRADES_KEY}.`;

  const tradesKeyFor = id => (id === "main" ? LEGACY_TRADES_KEY : `${TRADES_PREFIX}${id}`);

  function cleanName(value) {
    const name = String(value ?? "").replace(/\s+/g, " ").trim();
    if (!name) throw new Error("Give the account a name.");
    if (name.length > 40) throw new Error("Account names can be up to 40 characters.");
    return name;
  }
  function cleanSize(value) {
    if (value === null || value === undefined || value === "") return null;
    const size = Number(value);
    if (!Number.isFinite(size) || size <= 0) throw new Error("Account size must be a positive number, or left empty.");
    return size;
  }

  function createRegistry(storage) {
    let data = load();

    function read(key) { try { return storage.getItem(key); } catch (error) { return null; } }
    function write(key, value) { try { storage.setItem(key, value); return true; } catch (error) { console.error("Could not save accounts.", error); return false; } }
    function allKeys() {
      const keys = [];
      try { for (let i = 0; i < storage.length; i++) keys.push(storage.key(i)); } catch (error) { /* ignore */ }
      return keys;
    }

    function load() {
      let parsed = null;
      try { parsed = JSON.parse(read(REGISTRY_KEY) || "null"); } catch (error) { console.error("Could not read accounts.", error); }
      let accounts = parsed && Array.isArray(parsed.accounts)
        ? parsed.accounts.filter(a => a && typeof a.id === "string" && /^[a-z0-9]{1,24}$/i.test(a.id) && typeof a.name === "string" && a.name.trim())
          .map(a => ({ id: a.id, name: a.name.trim().slice(0, 40), accountSize: Number(a.accountSize) > 0 ? Number(a.accountSize) : null, created: a.created || null }))
        : [];
      if (!accounts.length) {
        accounts = [{ id: "main", name: "Main account", accountSize: null, created: null }];
        // Registry lost or never created: re-attach any journals stored under account keys.
        allKeys().filter(k => k && k.startsWith(TRADES_PREFIX)).forEach((key, i) => {
          const id = key.slice(TRADES_PREFIX.length);
          if (/^[a-z0-9]{1,24}$/i.test(id) && !accounts.some(a => a.id === id)) accounts.push({ id, name: `Recovered account ${i + 1}`, accountSize: null, created: null });
        });
      }
      const active = parsed && accounts.some(a => a.id === parsed.active) ? parsed.active : accounts[0].id;
      return { accounts, active };
    }

    function save() { return write(REGISTRY_KEY, JSON.stringify({ v: 1, active: data.active, accounts: data.accounts })); }
    const find = id => data.accounts.find(a => a.id === id);
    function assertUnique(name, exceptId) {
      if (data.accounts.some(a => a.id !== exceptId && a.name.toLowerCase() === name.toLowerCase())) throw new Error("You already have an account with that name.");
    }
    function newId() {
      for (;;) {
        const id = `a${Math.random().toString(36).slice(2, 10)}`;
        if (id !== "main" && !find(id)) return id;
      }
    }

    return {
      list: () => data.accounts.map(a => ({ ...a })),
      activeId: () => data.active,
      active: () => ({ ...find(data.active) }),
      tradesKey: id => tradesKeyFor(id || data.active),
      setActive(id) {
        if (!find(id)) throw new Error("That account no longer exists.");
        data.active = id; save();
      },
      create(name, accountSize) {
        const clean = cleanName(name); assertUnique(clean);
        const account = { id: newId(), name: clean, accountSize: cleanSize(accountSize), created: new Date().toISOString().slice(0, 10) };
        data.accounts.push(account); data.active = account.id; save();
        return { ...account };
      },
      update(id, changes) {
        const account = find(id);
        if (!account) throw new Error("That account no longer exists.");
        if ("name" in changes) { const clean = cleanName(changes.name); assertUnique(clean, id); account.name = clean; }
        if ("accountSize" in changes) account.accountSize = cleanSize(changes.accountSize);
        save();
        return { ...account };
      },
      remove(id) {
        if (data.accounts.length < 2) throw new Error("You need at least one account.");
        if (!find(id)) throw new Error("That account no longer exists.");
        data.accounts = data.accounts.filter(a => a.id !== id);
        try { storage.removeItem(tradesKeyFor(id)); } catch (error) { console.error("Could not remove the account's trades.", error); }
        if (data.active === id) data.active = data.accounts[0].id;
        save();
        return data.active;
      },
      tradeCount(id) {
        try { const list = JSON.parse(read(tradesKeyFor(id)) || "[]"); return Array.isArray(list) ? list.length : 0; } catch (error) { return 0; }
      }
    };
  }

  return { createRegistry, cleanName, cleanSize, tradesKeyFor, LEGACY_TRADES_KEY, REGISTRY_KEY };
});
