'use strict';

/*
 * MongoDB adapters for the executor (design option A: the erasure is a system operation
 * that talks to MongoDB directly; it does not go through RuleKeeper's Mongoose hooks).
 * Who may *trigger* an erasure is still decided by RuleKeeper, in the app's endpoint.
 *
 * Type handling: the planner works on plain JSON (string _ids). MongoDB stores ObjectIds,
 * Dates, etc. So:
 *   - snapshot()/get() convert every value to plain JSON (ObjectId -> hex string, Date -> ISO);
 *   - writes never trust converted values: they first load the raw document, check the
 *     condition on its plain form, then write with a filter made of the RAW values
 *     ({ _id, author: <raw>, ... }). If the document changed in between, the filter does not
 *     match and nothing is written (the executor reports the step as skipped).
 */

const { MongoClient, ObjectId } = require('mongodb');
const { matches } = require('../executor');
const { norm } = require('../index');

/** ObjectId / Date / nested values -> plain JSON values. */
function toPlain(value) {
  if (value === null || value === undefined) return value;
  if (value instanceof ObjectId) return value.toHexString();
  if (value instanceof Date) return value.toISOString();
  if (Array.isArray(value)) return value.map(toPlain);
  if (typeof value === 'object') {
    if (typeof value.toHexString === 'function') return value.toHexString(); // ObjectId from another bson copy
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, toPlain(v)]));
  }
  return value;
}

/** A string _id may be stored as a string or as an ObjectId: match both. */
function idFilter(id) {
  const candidates = [String(id)];
  if (ObjectId.isValid(String(id)) && String(id).length === 24) candidates.push(new ObjectId(String(id)));
  return { _id: { $in: candidates } };
}

/** Collections the annotations mention (both sides of every edge, plus subjects). */
function collectionsOf(graph) {
  const names = new Set(graph.subjects.keys());
  for (const e of graph.edges) { names.add(e.from); if (e.to !== '$subject') names.add(e.to); }
  return [...names];
}

/**
 * Database adapter. `collections` defaults to every collection the annotations mention;
 * a collection that does not exist yet is simply empty.
 */
async function mongoDb({ uri, dbName, graph, collections = graph ? collectionsOf(graph) : undefined, client: given }) {
  if (!collections) throw new Error('mongoDb: pass `graph` or `collections`');
  const client = given ?? await new MongoClient(uri).connect();
  const db = client.db(dbName);
  const raw = (collection, id) => db.collection(collection).findOne(idFilter(id));
  // Filter = the raw document's _id plus the raw values of the condition fields.
  const guard = (doc, condition) => ({ _id: doc._id, ...Object.fromEntries(Object.keys(condition).map(f => [f, doc[f]])) });

  return {
    db,
    async snapshot() {
      const data = {};
      for (const c of collections) data[c] = (await db.collection(c).find({}).toArray()).map(toPlain);
      return data;
    },
    async get(collection, id) {
      const doc = await raw(collection, id);
      return doc ? toPlain(doc) : null;
    },
    async deleteWhere(collection, id, condition) {
      const doc = await raw(collection, id);
      if (!doc || !matches(toPlain(doc), condition)) return 0;
      return (await db.collection(collection).deleteOne(guard(doc, condition))).deletedCount;
    },
    async setNullWhere(collection, id, fields, condition) {
      const doc = await raw(collection, id);
      if (!doc || !matches(toPlain(doc), condition)) return 0;
      const set = Object.fromEntries(fields.map(f => [f, null]));
      // matchedCount, not modifiedCount: fields that are already null count as done (idempotent).
      return (await db.collection(collection).updateOne(guard(doc, condition), { $set: set })).matchedCount;
    },
    async close() { if (!given) await client.close(); },
  };
}

/**
 * Access revocation. RuleKeeper's own remove_principal only emits a 'remove-user' event that
 * the Manager does not handle (RuleKeeperManager/events/EventManager.js), so we also delete the
 * subject's principal records directly. `api` (optional) = RuleKeeperMiddleware/api, if loaded.
 */
function mongoRuleKeeper({ db, api, principals = 'principals', field = 'principal' }) {
  return {
    async revokeAccess(subject) {
      if (api?.userManagement?.remove_principal) api.userManagement.remove_principal(subject);
      const docs = await db.collection(principals).find({}).toArray();
      const ids = docs.filter(d => norm(d[field] ?? '') === norm(subject)).map(d => d._id);
      if (ids.length) await db.collection(principals).deleteMany({ _id: { $in: ids } });
      return ids.length;
    },
  };
}

module.exports = { mongoDb, mongoRuleKeeper, toPlain, idFilter, collectionsOf };
