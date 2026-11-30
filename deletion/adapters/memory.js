'use strict';

/*
 * In-memory stand-ins for MongoDB and RuleKeeper, used by the tests and the demo.
 * They log every call, so tests can check the order of operations, and they accept
 * a `beforeWrite(n, store)` hook to inject faults (crash, concurrent writes, bugs).
 */

const { matches } = require('../executor');

function memoryDb(data, { beforeWrite, log = [] } = {}) {
  const store = structuredClone(data);
  let writes = 0;
  const find = (collection, id) => (store[collection] ?? []).find(d => String(d._id) === String(id));
  const hook = async () => { writes += 1; if (beforeWrite) await beforeWrite(writes, store); };
  return {
    store,
    log,
    async snapshot() { return structuredClone(store); },
    async get(collection, id) { const d = find(collection, id); return d ? structuredClone(d) : null; },
    async deleteWhere(collection, id, condition) {
      await hook();
      log.push(`delete ${collection}/${id}`);
      const docs = store[collection] ?? [];
      const i = docs.findIndex(d => String(d._id) === String(id) && matches(d, condition));
      if (i < 0) return 0;
      docs.splice(i, 1);
      return 1;
    },
    async setNullWhere(collection, id, fields, condition) {
      await hook();
      log.push(`set-null ${collection}/${id} [${fields}]`);
      const d = find(collection, id);
      if (!d || !matches(d, condition)) return 0;
      fields.forEach(f => { d[f] = null; });
      return 1;
    },
  };
}

function memoryRuleKeeper(log = []) {
  const revoked = new Set();
  return {
    revoked,
    log,
    async revokeAccess(subject) { revoked.add(subject); log.push(`revoke ${subject}`); },
  };
}

module.exports = { memoryDb, memoryRuleKeeper };
