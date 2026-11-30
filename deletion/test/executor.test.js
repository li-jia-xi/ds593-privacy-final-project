'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { parseAnnotations } = require('../index');
const { runErasure } = require('../executor');
const { memoryDb, memoryRuleKeeper } = require('../adapters/memory');

const dir = path.join(__dirname, '..', 'examples', 'breezeblogs');
const graph = parseAnnotations(fs.readFileSync(path.join(dir, 'annotations.txt'), 'utf8'));
const data = JSON.parse(fs.readFileSync(path.join(dir, 'data.json'), 'utf8'));
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'erasure-'));
const ids = (store, c) => store[c].map(d => d._id);

function setup(options = {}) {
  const log = [];
  return { db: memoryDb(data, { ...options, log }), rulekeeper: memoryRuleKeeper(log), journalDir: tmp(), log };
}

test('executor: revokes access before any write, erases, verifies, leaves only a receipt', async () => {
  const { db, rulekeeper, journalDir, log } = setup();
  const result = await runErasure('alice', { graph, db, rulekeeper, journalDir, requestId: 'r1' });

  assert.equal(log[0], 'revoke alice');
  assert.ok(log.slice(1).every(l => !l.startsWith('revoke')));
  assert.equal(result.verification.passed, true, JSON.stringify(result.verification));

  assert.deepEqual(ids(db.store, 'users'), ['u2', 'u3']);
  assert.deepEqual(ids(db.store, 'comments'), []); // c2, c3 are alice's; c1 depends on her post
  assert.equal(db.store.messages.find(m => m._id === 'm1').sender, null);
  assert.equal(db.store.messages.find(m => m._id === 'm1').receiver, 'bob');
  assert.deepEqual(ids(db.store, 'interest_groups'), ['g1']);
  assert.deepEqual(ids(db.store, 'consents'), ['k1', 'k2']); // retained

  // journal files removed, receipt kept and free of personal data
  assert.deepEqual(fs.readdirSync(journalDir), ['r1.receipt.json']);
  const receiptText = fs.readFileSync(path.join(journalDir, 'r1.receipt.json'), 'utf8');
  for (const personal of ['alice', 'bob', 'carol', '@example.com', 'u1', 'p1']) assert.ok(!receiptText.includes(personal), personal);
  const receipt = JSON.parse(receiptText);
  assert.equal(receipt.deleted, result.receipt.deleted);
  assert.equal(receipt.deleted, 12);
  assert.equal(receipt.anonymized, 5);
});

test('executor: a doc that changed after planning is skipped, not deleted, and reported', async () => {
  const { db, rulekeeper, journalDir } = setup({
    // after planning, before the first write: c3 is now attributed to bob
    beforeWrite: (n, store) => { if (n === 1) store.comments.find(c => c._id === 'c3').author = 'bob'; },
  });
  const result = await runErasure('alice', { graph, db, rulekeeper, journalDir, requestId: 'r2' });
  assert.ok(db.store.comments.some(c => c._id === 'c3'), 'c3 must not be deleted');
  assert.equal(result.verification.passed, false);
  assert.ok(result.verification.missed.some(m => m.doc === 'comments/c3' && m.note === 'doc changed since planning'));
  // journal kept for inspection when verification fails
  assert.ok(fs.existsSync(path.join(journalDir, 'r2.worklist.json')));
});

test('executor: data created during the erasure is caught by planning again', async () => {
  const { db, rulekeeper, journalDir } = setup({
    beforeWrite: (n, store) => { if (n === 1) store.comments.push({ _id: 'c9', author: 'alice', post_id: 'p2', text: 'posted meanwhile' }); },
  });
  const result = await runErasure('alice', { graph, db, rulekeeper, journalDir, requestId: 'r3' });
  assert.equal(result.verification.passed, false);
  assert.deepEqual(result.verification.leftOver.map(l => l.doc), ['comments/c9']);
  // verification failed, so alice's own row is kept: her data can still be traced from it
  assert.ok(db.store.users.some(u => u._id === 'u1'));
  // running the same request again only touches what is left, then passes
  const again = await runErasure('alice', { graph, db, rulekeeper, journalDir, requestId: 'r3b' });
  assert.equal(again.verification.passed, true);
  assert.ok(!db.store.comments.some(c => c._id === 'c9'));
});

test('executor: a crash half-way is resumed from the worklist with the same requestId', async () => {
  let crash = true;
  const { db, rulekeeper, journalDir } = setup({
    beforeWrite: (n) => { if (crash && n === 5) throw new Error('connection lost'); },
  });
  await assert.rejects(runErasure('alice', { graph, db, rulekeeper, journalDir, requestId: 'r4' }), /connection lost/);
  const worklist = JSON.parse(fs.readFileSync(path.join(journalDir, 'r4.worklist.json'), 'utf8'));
  assert.equal(worklist.steps.filter(s => s.status === 'done').length, 4);

  crash = false;
  const result = await runErasure('alice', { graph, db, rulekeeper, journalDir, requestId: 'r4' });
  assert.equal(result.verification.passed, true, JSON.stringify(result.verification));
  assert.deepEqual(ids(db.store, 'users'), ['u2', 'u3']);
  assert.deepEqual(fs.readdirSync(journalDir), ['r4.receipt.json']);
});

test('executor: verification catches a database that does not really delete, or deletes too much', async () => {
  // bug 1: deleteWhere reports success for blogposts/p1 but keeps it
  const lazy = setup();
  const realDelete = lazy.db.deleteWhere;
  lazy.db.deleteWhere = async (c, id, cond) => (c === 'blogposts' && id === 'p1' ? 1 : realDelete(c, id, cond));
  const r1 = await runErasure('alice', { graph, ...lazy, requestId: 'r5' });
  assert.equal(r1.verification.passed, false);
  assert.ok(r1.verification.missed.some(m => m.doc === 'blogposts/p1'));

  // bug 2: deleting alice's post also removes bob's post p2
  const greedy = setup({ beforeWrite: (n, store) => { if (n === 6) store.blogposts = store.blogposts.filter(p => p._id !== 'p2'); } });
  const r2 = await runErasure('alice', { graph, ...greedy, requestId: 'r6' });
  assert.equal(r2.verification.passed, false);
  assert.deepEqual(r2.verification.overDeleted, ['blogposts/p2']);
  assert.equal(r2.receipt.verification.overDeleted, 1);
});
