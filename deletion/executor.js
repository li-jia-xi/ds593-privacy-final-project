'use strict';

/*
 * Erasure executor (the "do it safely, and prove it" half of the deletion module).
 *
 * WHAT IT DOES
 *   Asks index.js for the plan (what to erase), applies it to the database step by step, checks
 *   the result, and writes a receipt. It decides nothing about ownership itself: every
 *   "delete / anonymize / keep" decision comes from index.js.
 *
 * WHAT IT DOES NOT DO
 *   It does not talk to MongoDB directly: the database is passed in (adapters/mongo.js for the
 *   real one, adapters/memory.js for tests). It does not check who is allowed to request an
 *   erasure: that belongs to the app endpoint (RuleKeeper).
 *
 * THE STEPS (DESIGN.md section 3 explains why each one is needed)
 *   0. revoke the subject's access in RuleKeeper (no new data while we erase)
 *   1. read a snapshot, compute the plan, write two journal files:
 *        <id>.plan.json      every affected doc + full ownership chain (why)
 *        <id>.worklist.json  ordered steps by collection/_id, each with a status
 *   2. run the steps one by one as an internal (system) operation; every step carries a
 *      condition (the reference values it was planned on), so a doc that changed since
 *      planning is skipped, never wrongly deleted; mark each step done
 *   3. verify: a) every step against the database   b) plan again: must find nothing left
 *      c) nothing outside the plan disappeared
 *      The subject's own row (users/alice) is deleted only AFTER verification passes: while it
 *      exists, ownership can still be traced from it (e.g. comments.author -> users.username),
 *      so planning again finds data created during the erasure, and a re-run can finish the job.
 *   4. write a receipt without personal data; delete the journal files (only if verified)
 *
 * If it stops half-way (crash), call it again with the same requestId: it resumes from the
 * first pending step of the worklist. All steps are idempotent.
 *
 * The database and RuleKeeper are passed in, so tests can use in-memory fakes:
 *   db.snapshot()                                   -> { collection: [docs with string _id] }
 *   db.get(collection, id)                          -> doc or null
 *   db.deleteWhere(collection, id, condition)       -> number of docs deleted (0 or 1)
 *   db.setNullWhere(collection, id, fields, cond.)  -> number of docs modified (0 or 1)
 *   rulekeeper.revokeAccess(subject)                -> e.g. RuleKeeper's remove_principal
 */

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { planErasure, norm } = require('./index');

const ACTIVE = ['delete', 'anonymize', 'unlink'];  // decisions that change the database

/**
 * Erases one person (steps 0-4 above). Returns { requestId, receipt, verification, files }.
 * verification.passed is false if anything was missed, left over or deleted outside the plan;
 * the journal files are then kept, and calling again with the same requestId resumes.
 */
async function runErasure(subjectInput, { graph, db, rulekeeper, journalDir, requestId = crypto.randomUUID(), now = () => new Date() }) {
  const subject = norm(subjectInput);
  const files = {
    plan: path.join(journalDir, `${requestId}.plan.json`),
    worklist: path.join(journalDir, `${requestId}.worklist.json`),
    receipt: path.join(journalDir, `${requestId}.receipt.json`),
  };
  fs.mkdirSync(journalDir, { recursive: true });

  // 0. Revoke first, also on resume (idempotent).
  await rulekeeper.revokeAccess(subject);

  // 1. Plan + journal, unless we are resuming an interrupted run.
  let journal;
  if (fs.existsSync(files.worklist)) {
    journal = readJson(files.worklist);
    if (journal.subject !== subject) throw new Error(`Request ${requestId} belongs to another subject`);
  } else {
    const plan = planErasure(graph, await db.snapshot(), subject);
    writeJson(files.plan, {
      requestId, subject, createdAt: now().toISOString(), summary: plan.summary,
      decisions: plan.decisions.map(d => ({ doc: `${d.collection}/${d.id}`, action: d.action, fields: d.fields, owners: d.owners, path: d.path, reason: d.reason })),
      warnings: plan.warnings,
    });
    const data = await db.snapshot();
    journal = {
      requestId, subject, startedAt: now().toISOString(), summary: plan.summary,
      // Only collection/_id of every doc at planning time (no content), to detect over-deletion.
      docsAtPlanning: Object.entries(data).flatMap(([c, docs]) => docs.map(d => `${c}/${d._id}`)),
      steps: buildSteps(graph, plan, data),
    };
    writeJson(files.worklist, journal);
  }

  // 2. Execute pending steps in order (the subject's own row last); save the journal after every step.
  const execute = async steps => {
    for (const step of steps.filter(s => s.status === 'pending')) {
      Object.assign(step, await runStep(db, step));
      writeJson(files.worklist, journal);
    }
  };
  await execute(journal.steps.filter(s => !s.final));

  // 3. Verify; only then remove the subject's own row, and check that too.
  let verification = await verify(graph, db, subject, journal);
  if (verification.passed) {
    await execute(journal.steps.filter(s => s.final));
    verification = await verify(graph, db, subject, journal);
  }

  // 4. Receipt (counts only, no identifiers), then remove the journal if all is well.
  const count = (pred) => journal.steps.filter(pred).length;
  const receipt = {
    requestId,
    startedAt: journal.startedAt,
    finishedAt: now().toISOString(),
    deleted: count(s => s.op === 'delete' && s.status === 'done'),
    anonymized: count(s => s.op === 'set-null' && s.kind === 'anonymize' && s.status === 'done'),
    unlinked: count(s => s.op === 'set-null' && s.kind === 'unlink' && s.status === 'done'),
    retained: journal.summary.retain,
    skipped: count(s => s.status === 'skipped'),
    verification: { passed: verification.passed, missed: verification.missed.length, overDeleted: verification.overDeleted.length, leftOver: verification.leftOver.length },
  };
  writeJson(files.receipt, receipt);
  if (verification.passed) {
    fs.rmSync(files.plan, { force: true });
    fs.rmSync(files.worklist, { force: true });
  }
  // Journal files are kept when verification fails, so the problem can be inspected and the request re-run.
  return { requestId, receipt, verification, files };
}

/**
 * One step per affected doc. Anonymize/unlink first, then deletes in the plan's order
 * (farthest from the subject first, so an interrupted run can still find the rest).
 */
function buildSteps(graph, plan, data) {
  const byDoc = new Map(Object.entries(data).flatMap(([c, docs]) => docs.map(d => [`${c}/${d._id}`, d])));
  const decisions = new Map(plan.decisions.map(d => [`${d.collection}/${d.id}`, d]));
  const condition = (collection, doc, skip = []) => {
    // The reference values the decision was based on: if any of them changed, skip.
    const fields = graph.edges.filter(e => e.from === collection && !e.reverse).map(e => e.field);
    graph.subjects.forEach((key, c) => { if (c === collection) fields.push(key); });
    return Object.fromEntries([...new Set(fields)].filter(f => !skip.includes(f) && Object.hasOwn(doc, f)).map(f => [f, doc[f]]));
  };
  const steps = [];
  for (const d of plan.decisions.filter(x => x.action === 'anonymize' || x.action === 'unlink')) {
    const doc = byDoc.get(`${d.collection}/${d.id}`);
    steps.push({ op: 'set-null', kind: d.action, collection: d.collection, id: d.id, fields: d.fields, condition: condition(d.collection, doc), status: 'pending' });
  }
  for (const key of plan.deletionOrder) {
    const d = decisions.get(key);
    const final = d.reason === 'is the data subject';
    steps.push({ op: 'delete', collection: d.collection, id: d.id, condition: condition(d.collection, byDoc.get(key)), status: 'pending', ...(final && { final }) });
  }
  steps.sort((a, b) => Number(Boolean(a.final)) - Number(Boolean(b.final))); // stable: subject row(s) last
  return steps.map((s, i) => ({ n: i + 1, ...s }));
}

async function runStep(db, step) {
  const doc = await db.get(step.collection, step.id);
  if (!doc) {
    // Already gone: a delete that was done before a crash, or someone else removed it.
    return step.op === 'delete' ? { status: 'done', note: 'already gone' } : { status: 'skipped', note: 'doc no longer exists' };
  }
  if (!matches(doc, step.condition)) return { status: 'skipped', note: 'doc changed since planning' };
  const n = step.op === 'delete'
    ? await db.deleteWhere(step.collection, step.id, step.condition)
    : await db.setNullWhere(step.collection, step.id, step.fields, step.condition);
  return n === 1 ? { status: 'done' } : { status: 'skipped', note: 'doc changed during the step' };
}

/**
 * a) every step: deleted docs are gone, anonymized/unlinked fields are null;
 *    skipped steps count as missed (someone has to look at them).
 * b) plan again on the current database: nothing may be left to delete/anonymize/unlink.
 * c) over-deletion: docs that existed at planning time and are gone now, without a delete
 *    step. (Could also be concurrent activity by other users: reported, to be checked.)
 */
async function verify(graph, db, subject, { steps, docsAtPlanning }) {
  const missed = [];
  const finalPending = new Set(steps.filter(s => s.final && s.status === 'pending').map(s => `${s.collection}/${s.id}`));
  for (const s of steps.filter(x => !finalPending.has(`${x.collection}/${x.id}`))) {
    const doc = await db.get(s.collection, s.id);
    const ok = s.status === 'done' && (s.op === 'delete' ? !doc : !doc || s.fields.every(f => doc[f] === null || doc[f] === undefined));
    if (!ok) missed.push({ step: s.n, doc: `${s.collection}/${s.id}`, op: s.op, status: s.status, note: s.note });
  }
  const after = await db.snapshot();
  const leftOver = planErasure(graph, after, subject).decisions
    .filter(d => ACTIVE.includes(d.action) && !finalPending.has(`${d.collection}/${d.id}`))
    .map(d => ({ doc: `${d.collection}/${d.id}`, action: d.action, reason: d.reason }));
  const planned = new Set(steps.filter(s => s.op === 'delete').map(s => `${s.collection}/${s.id}`));
  // (docs in finalPending are still present, so they never count as over-deleted)
  const present = new Set(Object.entries(after).flatMap(([c, docs]) => docs.map(d => `${c}/${d._id}`)));
  const overDeleted = docsAtPlanning.filter(k => !present.has(k) && !planned.has(k));
  return { passed: !missed.length && !leftOver.length && !overDeleted.length, missed, leftOver, overDeleted };
}

const matches = (doc, condition) => Object.entries(condition).every(([f, v]) => JSON.stringify(doc[f]) === JSON.stringify(v));
const readJson = file => JSON.parse(fs.readFileSync(file, 'utf8'));
const writeJson = (file, value) => fs.writeFileSync(file, `${JSON.stringify(value, null, 2)}\n`);

module.exports = { runErasure, buildSteps, matches };
