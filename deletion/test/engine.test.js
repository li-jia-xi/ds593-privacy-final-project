'use strict';
// Engine-level checks that do not depend on one example: the parser rejects bad annotations,
// the planner warns about suspicious data, and planning never changes its input.
// Ownership semantics (direct, indirect, joint, OWNS, accesses, anon, retain) are tested on the
// BreezeBlogs example in breezeblogs.test.js.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { parseAnnotations, planErasure } = require('../index');

const dir = path.join(__dirname, '..', 'examples', 'breezeblogs');
const annotations = fs.readFileSync(path.join(dir, 'annotations.txt'), 'utf8');
const loadData = () => JSON.parse(fs.readFileSync(path.join(dir, 'data.json'), 'utf8'));

test('rejects malformed or ill-formed annotations', () => {
  assert.throws(() => parseAnnotations('owned-by(a, b)'), /expects 3/);
  assert.throws(() => parseAnnotations('owner-of(a, b)'), /unknown rule/);
  assert.throws(() => parseAnnotations('owned-by(comments, post_id, blogposts)'), /does not reach a data subject/);
  assert.throws(() => parseAnnotations('owned-by(a, f, b)\nowned-by(b, f, a)'), /cycle/);
  assert.throws(() => parseAnnotations('data-ownership(consents, dataSubject)\non-delete(consents, name, delete)'), /does not match/);
  assert.throws(() => parseAnnotations('data-ownership(entities, entity)\ndata-ownership(entities, entity)'), /twice/);
  assert.throws(() => parseAnnotations('data-ownership(entities, entity)\non-delete(entities, entity, anon)'), /anon needs/);
  assert.throws(() => parseAnnotations('data-subject(users, username)\ndata-subject(advertisers, name)'), /only one data-subject/);
  // accessed-by must reach a data subject, and its on-delete cannot delete someone else's data
  assert.throws(() => parseAnnotations('data-subject(users, username)\naccessed-by(blogposts, mentioned, tags)'), /does not reach a data subject/);
  assert.throws(() => parseAnnotations('data-subject(users, username)\naccessed-by(blogposts, mentioned, users.username)\non-delete(blogposts, mentioned, delete)'), /anon or retain/);
});

test('warns about annotated fields that no document has, and about orphans', () => {
  const graph = parseAnnotations('data-subject(users, username)\nowned-by(blogposts, author, users.username)');
  const data = { users: [{ _id: 'u1', username: 'alice' }], blogposts: [{ _id: 'p', writer: 'alice' }, { _id: 'q', author: 'ghost' }] };
  const plan = planErasure(graph, data, 'alice');
  assert.ok(plan.warnings.some(w => w.includes('Unresolved reference blogposts/q.author')));

  // A typo in a field name silently misses data; the warning is what makes it visible.
  const typo = planErasure(parseAnnotations('data-ownership(newsletters, e_mail)'), { newsletters: [{ _id: 'n', email: 'a@x' }] }, 'a@x');
  assert.ok(typo.warnings.some(w => w.includes('newsletters.e_mail, but no document has that field')));
  assert.equal(typo.summary.delete, 0);
});

test('manifest cross-check catches a field name that differs from the annotations', () => {
  const graph = parseAnnotations('data-ownership(newsletters, email)');
  const manifestText = 'personal-data-item(subscriber email)\nmap-data(subscriber email, newsletters, e_mail)\ndata-ownership(newsletters, e_mail)';
  const plan = planErasure(graph, { newsletters: [{ _id: 'n1', email: 'a@x' }] }, 'a@x', { manifestText });
  assert.ok(plan.warnings.some(w => w.includes('"e_mail", annotations say "email"')));
  assert.ok(plan.warnings.some(w => w.includes('newsletters.e_mail, but no document has that field')));
});

test('the subject is matched after trim and lower-casing; planning does not modify its input', () => {
  const graph = parseAnnotations(annotations);
  const data = loadData();
  const before = JSON.stringify(data);
  const plan = planErasure(graph, data, '  ALICE ');
  assert.equal(plan.decisions.find(d => d.collection === 'users' && d.action === 'delete').id, 'u1');
  assert.equal(JSON.stringify(data), before);
});
