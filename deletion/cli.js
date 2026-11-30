#!/usr/bin/env node
'use strict';

const fs = require('fs');
const { parseAnnotations, planErasure, applyPlan, ownershipPaths, toMermaid } = require('./index');

const USAGE = `Usage:
  node cli.js graph   <annotations.txt> [--format text|mermaid|json]
  node cli.js plan    <annotations.txt> <data.json> <subject> [--manifest <manifest.txt>] [--format text|json]
  node cli.js apply   <annotations.txt> <data.json> <subject>      (after-erasure snapshot as JSON)`;

function option(args, name) {
  const i = args.indexOf(name);
  if (i === -1) return undefined;
  const value = args[i + 1];
  args.splice(i, 2);
  return value;
}

function printGraph(graph) {
  console.log('Ownership edges (always point toward the data subject):');
  for (const e of graph.edges) {
    const to = e.to === '$subject' ? 'data subject' : e.to;
    if (e.type === 'access') console.log(`  ${e.from}.${e.field} ··> ${to}   [accesses: shared, NOT owned]`);
    else if (e.type === 'accessor') console.log(`  ${e.from}.${e.field} ··> ${to}   [accessed-by: may access, NOT owned]`);
    else if (e.reverse) console.log(`  ${e.from} ──> ${to}   [owns: owned by whoever owns ${e.to}.${e.field}]`);
    else console.log(`  ${e.from}.${e.field} ──> ${to}   [${e.rule}]`);
  }
  if (graph.onDelete.size) {
    console.log('\nOn delete:');
    for (const [key, r] of graph.onDelete) console.log(`  ${key}: ${r.action}${r.fields.length ? ` [${r.fields.join(', ')}]` : ''}`);
  }
  console.log('\nOwnership paths per collection:');
  for (const [c, paths] of Object.entries(ownershipPaths(graph))) console.log(`  ${c.padEnd(14)} ${paths.join('  |  ')}`);
}

// Same layout as examples/breezeblogs/data.json: one document per line, so snapshots can be diffed line by line.
function formatSnapshot(data) {
  const doc = d => JSON.stringify(d).replace(/^\{(.*)\}$/, '{ $1 }').replace(/","/g, '", "').replace(/":/g, '": ')
    .replace(/,(?=["{[\dnft])/g, ', ');
  const collections = Object.entries(data).map(([c, docs]) => (docs.length
    ? `  ${JSON.stringify(c)}: [\n${docs.map(d => `    ${doc(d)}`).join(',\n')}\n  ]`
    : `  ${JSON.stringify(c)}: []`));
  return `{\n${collections.join(',\n')}\n}`;
}

const ORDER = { DELETE: 0, ANONYMIZE: 1, UNLINK: 2, UPDATE: 3, RETAIN: 4 };

function printPlan(plan, title) {
  console.log(`${title ?? `erase(${plan.subject})`}  —  ${plan.mode}\n`);
  const rows = plan.decisions.map(d => [
    d.action.toUpperCase() + (d.fields?.length ? ` [${d.fields.join(', ')}]` : '') + (d.set ? ` ${JSON.stringify(d.set)}` : ''),
    `${d.collection}/${d.id}`,
    d.reason,
  ]);
  const widths = [0, 1].map(i => Math.max(0, ...rows.map(r => r[i].length)));
  rows.sort((a, b) => ORDER[a[0].split(' ')[0]] - ORDER[b[0].split(' ')[0]]);
  for (const r of rows) console.log(`  ${r[0].padEnd(widths[0])}  ${r[1].padEnd(widths[1])}  ${r[2]}`);
  const withPath = plan.decisions.filter(d => d.path && d.path.split(' -> ').length > 2);
  if (withPath.length) {
    console.log('\nWhy (ownership paths):');
    for (const d of withPath) console.log(`  ${d.path}`);
  }
  console.log(`\nSummary: ${Object.entries(plan.summary).map(([k, v]) => `${v} ${k}`).join(', ') || 'no changes'}`);
  if (plan.deletionOrder) console.log(`Deletion order (farthest from subject first): ${plan.deletionOrder.join(', ') || '(none)'}`);
  if (plan.warnings?.length) {
    console.log('\nWarnings:');
    plan.warnings.forEach(w => console.log(`  ! ${w}`));
  }
}

function main(argv) {
  const args = argv.slice(2);
  const format = option(args, '--format') ?? 'text';
  const manifestPath = option(args, '--manifest');
  const [command, annotationsPath, dataPath, subject] = args;
  if (!command || !annotationsPath) throw new Error(USAGE);
  const graph = parseAnnotations(fs.readFileSync(annotationsPath, 'utf8'));
  const manifestText = manifestPath ? fs.readFileSync(manifestPath, 'utf8') : undefined;
  const data = dataPath ? JSON.parse(fs.readFileSync(dataPath, 'utf8')) : undefined;

  if (command === 'graph') {
    if (format === 'mermaid') console.log(toMermaid(graph));
    else if (format === 'json') console.log(JSON.stringify({ edges: graph.edges, onDelete: Object.fromEntries(graph.onDelete), paths: ownershipPaths(graph) }, null, 2));
    else printGraph(graph);
    return;
  }
  if (command === 'plan' || command === 'apply') {
    if (!data || !subject) throw new Error(USAGE);
    const plan = planErasure(graph, data, subject, { manifestText });
    // apply: print the snapshot as it would look after erasure (in memory only, nothing is written).
    if (command === 'apply') console.log(formatSnapshot(applyPlan(data, plan)));
    else if (format === 'json') console.log(JSON.stringify(plan, null, 2));
    else printPlan(plan);
    return;
  }
  throw new Error(USAGE);
}

if (require.main === module) {
  try {
    main(process.argv);
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}

module.exports = { printPlan };
