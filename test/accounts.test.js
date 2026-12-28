"use strict";

const assert = require("node:assert/strict");
const A = require("../accounts.js");

function memoryStorage() {
  const values = new Map();
  return {
    get length() { return values.size; },
    key(index) { return [...values.keys()][index] ?? null; },
    getItem(key) { return values.has(key) ? values.get(key) : null; },
    setItem(key, value) { values.set(String(key), String(value)); },
    removeItem(key) { values.delete(key); }
  };
}

const storage = memoryStorage();
const registry = A.createRegistry(storage);
assert.equal(registry.activeId(), "main");
assert.equal(registry.list()[0].name, "Main account");

const second = registry.create("Second account", 25000);
assert.equal(registry.activeId(), second.id);
assert.equal(registry.active().accountSize, 25000);
registry.setActive("main");
assert.equal(registry.activeId(), "main");
registry.update(second.id, { name: "Funded account", accountSize: 50000 });
assert.equal(registry.list().find(a => a.id === second.id).name, "Funded account");
registry.remove(second.id);
assert.equal(registry.list().length, 1);

console.log("accounts tests passed");
