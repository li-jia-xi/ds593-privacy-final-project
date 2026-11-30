'use strict';
// Demo: erase alice, then carol, on the BreezeBlogs draft snapshot.
// Shows joint ownership + OWNS: a group is kept while it has members, and is
// deleted (with all its posts) when its last member is erased.
// Run: node examples/breezeblogs/demo-sequence.js
const fs = require('node:fs');
const path = require('node:path');
const { parseAnnotations, planErasure, applyPlan } = require('../../index');

const graph = parseAnnotations(fs.readFileSync(path.join(__dirname, 'annotations.txt'), 'utf8'));
let data = JSON.parse(fs.readFileSync(path.join(__dirname, 'data.json'), 'utf8'));
const GROUP = ['interest_groups', 'memberships', 'group_posts'];

const showState = title => {
  console.log(`\n${title}`);
  for (const c of GROUP) {
    console.log(`  ${c.padEnd(16)} ${data[c].map(d => `${d._id}(${d.user ?? d.author ?? d.name ?? ''})`).join('  ') || '(empty)'}`);
  }
};

showState('Initial state (g1 members: alice, carol; g2 members: alice)');
for (const who of ['alice', 'carol']) {
  const plan = planErasure(graph, data, who);
  console.log(`\n== erase(${who}) ==`);
  for (const d of plan.decisions.filter(x => GROUP.includes(x.collection) && x.owners.includes(who))) {
    const fields = d.fields?.length ? ` [${d.fields}]` : '';
    console.log(`  ${(d.action.toUpperCase() + fields).padEnd(20)} ${`${d.collection}/${d.id}`.padEnd(22)} ${d.reason}`);
  }
  data = applyPlan(data, plan);
  showState(`State after erasing ${who}`);
}
