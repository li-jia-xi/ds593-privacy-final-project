'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { parseAnnotations, planErasure, applyPlan } = require('../index');

const dir = path.join(__dirname, '..', 'examples', 'breezeblogs');
const graph = parseAnnotations(fs.readFileSync(path.join(dir, 'annotations.txt'), 'utf8'));
const data = JSON.parse(fs.readFileSync(path.join(dir, 'data.json'), 'utf8'));
const actions = plan => Object.fromEntries(plan.decisions.map(d => [`${d.collection}/${d.id}`, d.action]));

test('BreezeBlogs draft: erase alice covers every ownership relation', () => {
  const plan = planErasure(graph, data, 'Alice');
  const a = actions(plan);
  // direct, key-field reference (email, case-insensitive), subject row, RuleKeeper DB
  for (const k of ['users/u1', 'blogposts/p1', 'newsletters/n1', 'comments/c2', 'comments/c3', 'principals/pr1', 'entities/e1']) assert.equal(a[k], 'delete', k);
  // OWNS: alice is the only member of g2 -> group and its posts go (indirect)
  assert.equal(a['interest_groups/g2'], 'delete');
  assert.equal(a['group_posts/gp3'], 'delete');
  // OWNS: g1 still has carol -> kept; alice's post in it loses its author
  assert.equal(a['interest_groups/g1'], 'retain');
  assert.equal(a['group_posts/gp1'], 'anonymize');
  assert.equal(a['group_posts/gp2'], 'retain');
  // joint ownership: messages kept for bob, alice's side anonymized
  assert.deepEqual(plan.decisions.find(d => d.id === 'm1').fields, ['sender']);
  assert.deepEqual(plan.decisions.find(d => d.id === 'm2').fields, ['receiver']);
  // anonymize-on-delete and retain
  assert.equal(a['ad_impressions/ai1'], 'anonymize');
  assert.equal(a['consents/k1'], 'retain');
  // shared / unowned / other people's data untouched
  for (const k of ['blogposts/p3', 'messages/m3', 'users/u2', 'advertisers/a1']) assert.equal(a[k], 'retain', k);
  // accessed-by: bob's post p2 mentions alice -> kept for bob, mention cleared; alice's own post p1
  // mentions bob, but bob only may access it, so it is still deleted
  const p2 = plan.decisions.find(d => d.id === 'p2');
  assert.equal(p2.action, 'anonymize');
  assert.deepEqual(p2.fields, ['mentioned']);
  assert.match(p2.reason, /accessed-by/);
  // accesses + on-delete delete: bob's comment on alice's deleted post goes too, and the
  // plan says it is bob's data, deleted because the post it depends on is gone
  const c1 = plan.decisions.find(d => d.id === 'c1');
  assert.equal(c1.action, 'delete');
  assert.deepEqual(c1.owners, ['bob']);
  assert.match(c1.reason, /depends on deleted blogposts\/p1/);
  assert.ok(!plan.warnings.some(w => w.includes('dangle') || w.includes('would point at')));
  // children first: the comment is deleted before the post it points at
  assert.ok(plan.deletionOrder.indexOf('comments/c1') < plan.deletionOrder.indexOf('blogposts/p1'));

  const after = applyPlan(data, plan);
  assert.equal(after.users.length, 2);
  assert.equal(after.messages.find(m => m._id === 'm1').sender, null);
});

test('BreezeBlogs draft: a shared group disappears only when its last member is erased', () => {
  const groupState = d => Object.fromEntries(['interest_groups', 'group_posts']
    .map(c => [c, d[c].map(x => (c === 'group_posts' ? `${x._id}:${x.author ?? 'null'}` : x._id))]));
  const afterAlice = applyPlan(data, planErasure(graph, data, 'alice'));
  // g1 still has carol: kept; alice's post gp1 kept without author; g2 + gp3 gone
  assert.deepEqual(groupState(afterAlice), { interest_groups: ['g1'], group_posts: ['gp1:null', 'gp2:carol'] });

  const plan = planErasure(graph, afterAlice, 'carol');
  const afterCarol = applyPlan(afterAlice, plan);
  // last member gone -> group and all its posts (including alice's anonymized one) deleted
  assert.deepEqual(groupState(afterCarol), { interest_groups: [], group_posts: [] });
  assert.equal(actions(plan)['group_posts/gp1'], 'delete');
});

test('accesses on-delete: unlink keeps the comment but clears the reference; anon/retain are rejected', () => {
  const text = fs.readFileSync(path.join(dir, 'annotations.txt'), 'utf8');
  const unlinkGraph = parseAnnotations(text.replace('on-delete(comments, post_id, delete)', 'on-delete(comments, post_id, unlink)'));
  const plan = planErasure(unlinkGraph, data, 'alice');
  const c1 = plan.decisions.find(d => d.id === 'c1');
  assert.equal(c1.action, 'unlink');
  assert.deepEqual(c1.fields, ['post_id']);
  assert.equal(applyPlan(data, plan).comments.find(c => c._id === 'c1').post_id, null);

  // without any on-delete the comment is kept and the dangling reference is reported
  const plain = planErasure(parseAnnotations(text.replace('on-delete(comments, post_id, delete)', '')), data, 'alice');
  assert.equal(actions(plain)['comments/c1'], 'retain');
  assert.ok(plain.warnings.some(w => w.includes('comments/c1.post_id')));

  assert.throws(() => parseAnnotations(text.replace('on-delete(comments, post_id, delete)', 'on-delete(comments, post_id, retain)')), /delete or unlink/);
  assert.throws(() => parseAnnotations(`${text}\non-delete(comments, author, unlink)\n`), /only allowed on an accesses/);
});

test('expected/ snapshots match what the planner produces (erase alice, then carol)', () => {
  // If this fails after an intended change, regenerate with: npm run expected:breezeblogs
  const expected = name => JSON.parse(fs.readFileSync(path.join(dir, 'expected', name), 'utf8'));
  const afterAlice = applyPlan(data, planErasure(graph, data, 'alice'));
  assert.deepEqual(afterAlice, expected('after-alice.json'));
  assert.deepEqual(applyPlan(afterAlice, planErasure(graph, afterAlice, 'carol')), expected('after-alice-then-carol.json'));
});

test('accessed-by vs joint ownership: a mention gives no ownership, a message does', () => {
  // erasing bob: alice's post p1 only mentions bob -> unchanged (alice still owns it);
  // messages with bob are jointly owned -> kept for the other side, bob's side cleared
  const plan = planErasure(graph, data, 'bob');
  const a = actions(plan);
  assert.equal(a['blogposts/p1'], 'anonymize');
  assert.deepEqual(plan.decisions.find(d => d.id === 'p1').fields, ['mentioned']);
  assert.equal(a['blogposts/p2'], 'delete');                 // bob's own post, although it mentions alice
  assert.deepEqual(plan.decisions.find(d => d.id === 'm1').fields, ['receiver']);

  // on-delete retain keeps the mention and reports the dangling reference
  const text = fs.readFileSync(path.join(dir, 'annotations.txt'), 'utf8');
  const keep = planErasure(parseAnnotations(text.replace('on-delete(blogposts, mentioned, anon, [mentioned])', 'on-delete(blogposts, mentioned, retain)')), data, 'alice');
  assert.equal(actions(keep)['blogposts/p2'], 'retain');
  assert.ok(keep.warnings.some(w => w.includes('blogposts/p2.mentioned would point at deleted users/u1')));
});
