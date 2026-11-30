'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { ObjectId, MongoClient } = require('mongodb');
const { parseAnnotations } = require('../index');
const { runErasure } = require('../executor');
const { mongoDb, mongoRuleKeeper, toPlain, idFilter, collectionsOf } = require('../adapters/mongo');

const dir = path.join(__dirname, '..', 'examples', 'breezeblogs');
const graph = parseAnnotations(fs.readFileSync(path.join(dir, 'annotations.txt'), 'utf8'));
const data = JSON.parse(fs.readFileSync(path.join(dir, 'data.json'), 'utf8'));
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'erasure-mongo-'));

// Blog posts get real ObjectIds, and comments reference them as ObjectIds (as Mongoose would store them).
const POST = { p1: new ObjectId('64b000000000000000000001'), p2: new ObjectId('64b000000000000000000002'), p3: new ObjectId('64b000000000000000000003') };
function mongoShaped() {
  const d = structuredClone(data);
  d.blogposts = d.blogposts.map(p => ({ ...p, _id: POST[p._id] }));
  d.comments = d.comments.map(c => ({ ...c, post_id: POST[c.post_id] }));
  return d;
}

/* ---------- a tiny fake of the MongoDB driver (only what the adapter uses) ---------- */
const same = (a, b) => {
  if (a instanceof ObjectId || b instanceof ObjectId) return a instanceof ObjectId && b instanceof ObjectId && a.equals(b);
  if (a === undefined || a === null) return b === undefined || b === null;
  return JSON.stringify(a) === JSON.stringify(b);
};
const fits = (doc, filter) => Object.entries(filter).every(([k, v]) => (v && v.$in ? v.$in.some(x => same(doc[k], x)) : same(doc[k], v)));
function fakeClient(store, { beforeWrite } = {}) {
  const collection = name => {
    store[name] ??= [];
    const docs = () => store[name];
    return {
      async findOne(filter) { return docs().find(d => fits(d, filter)) ?? null; },
      find() { return { toArray: async () => [...docs()] }; },
      async deleteOne(filter) {
        if (beforeWrite) await beforeWrite(name, store, filter);
        const i = docs().findIndex(d => fits(d, filter));
        if (i >= 0) docs().splice(i, 1);
        return { deletedCount: i >= 0 ? 1 : 0 };
      },
      async deleteMany(filter) {
        const before = docs().length;
        store[name] = docs().filter(d => !fits(d, filter));
        return { deletedCount: before - store[name].length };
      },
      async updateOne(filter, update) {
        if (beforeWrite) await beforeWrite(name, store, filter);
        const d = docs().find(x => fits(x, filter));
        if (d) Object.assign(d, update.$set);
        return { matchedCount: d ? 1 : 0, modifiedCount: d ? 1 : 0 };
      },
    };
  };
  return { db: () => ({ collection }), close: async () => {} };
}

test('mongo adapter: value conversion helpers', () => {
  const id = new ObjectId('64b000000000000000000009');
  assert.deepEqual(toPlain({ _id: id, at: new Date('2026-01-01T00:00:00Z'), refs: [id], nested: { id } }),
    { _id: '64b000000000000000000009', at: '2026-01-01T00:00:00.000Z', refs: ['64b000000000000000000009'], nested: { id: '64b000000000000000000009' } });
  // a 24-hex string id may be stored as a string or an ObjectId; other ids only as strings
  assert.equal(idFilter('64b000000000000000000009')._id.$in.length, 2);
  assert.deepEqual(idFilter('u1'), { _id: { $in: ['u1'] } });
  assert.ok(collectionsOf(graph).includes('comments') && collectionsOf(graph).includes('principals'));
});

test('mongo adapter (fake driver): full erasure with ObjectId references', async () => {
  const store = mongoShaped();
  const db = await mongoDb({ graph, dbName: 'x', client: fakeClient(store) });
  const rulekeeper = mongoRuleKeeper({ db: db.db });
  const journalDir = tmp();
  const result = await runErasure('alice', { graph, db, rulekeeper, journalDir, requestId: 'm1' });

  assert.equal(result.verification.passed, true, JSON.stringify(result.verification));
  assert.ok(!store.principals.some(p => p.principal === 'alice'), 'principal revoked');
  assert.deepEqual(store.blogposts.map(p => p._id.toHexString()), [POST.p2.toHexString(), POST.p3.toHexString()]);
  assert.ok(store.blogposts.every(p => p._id instanceof ObjectId), 'ids keep their ObjectId type');
  assert.deepEqual(store.comments, []); // c1 (bob's, on alice's post, ObjectId reference) is deleted too
  assert.equal(store.messages.find(m => m._id === 'm1').sender, null);
  assert.deepEqual(store.users.map(u => u._id), ['u2', 'u3']);
  assert.deepEqual(fs.readdirSync(journalDir), ['m1.receipt.json']);
});

test('mongo adapter (fake driver): a doc changed between check and write is not touched', async () => {
  const store = mongoShaped();
  // Right before the write for c3, someone re-attributes c3 to bob: the raw-value filter no longer matches.
  const client = fakeClient(store, {
    // only when the write for c3 itself happens, i.e. after the adapter's own check passed
    beforeWrite: (name, s, filter) => { if (name === 'comments' && filter._id === 'c3') s.comments.find(c => c._id === 'c3').author = 'bob'; },
  });
  const db = await mongoDb({ graph, dbName: 'x', client });
  const result = await runErasure('alice', { graph, db, rulekeeper: mongoRuleKeeper({ db: db.db }), journalDir: tmp(), requestId: 'm2' });
  assert.ok(store.comments.some(c => c._id === 'c3' && c.author === 'bob'), 'c3 kept');
  assert.equal(result.verification.passed, false);
  // caught by the raw-value filter on the write, not by the earlier check
  assert.ok(result.verification.missed.some(m => m.doc === 'comments/c3' && m.note === 'doc changed during the step'));
});

/* ---------- real MongoDB: runs only when MONGO_URL is set (e.g. the docker compose mongo_db) ---------- */
const MONGO_URL = process.env.MONGO_URL;
test('mongo adapter (real MongoDB): erase alice in a scratch database', { skip: !MONGO_URL && 'set MONGO_URL to run' }, async () => {
  const dbName = `erasure_test_${process.pid}`;
  const client = await new MongoClient(MONGO_URL).connect();
  try {
    const scratch = client.db(dbName);
    for (const [c, docs] of Object.entries(mongoShaped())) if (docs.length) await scratch.collection(c).insertMany(docs);
    const db = await mongoDb({ graph, dbName, client });
    const result = await runErasure('alice', { graph, db, rulekeeper: mongoRuleKeeper({ db: db.db }), journalDir: tmp(), requestId: 'real1' });
    assert.equal(result.verification.passed, true, JSON.stringify(result.verification));
    assert.equal(await scratch.collection('users').countDocuments({ username: 'alice' }), 0);
    assert.equal(await scratch.collection('comments').countDocuments({}), 0);
    assert.equal((await scratch.collection('messages').findOne({ _id: 'm1' })).sender, null);
    assert.equal(await scratch.collection('blogposts').countDocuments({ _id: POST.p2 }), 1);
  } finally {
    await client.db(dbName).dropDatabase();
    await client.close();
  }
});
