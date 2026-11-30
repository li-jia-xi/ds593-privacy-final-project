#!/usr/bin/env node
'use strict';

/*
 * Erase one data subject from a MongoDB database.
 *
 *   node erase-mongo.js <subject> [--annotations file] [--uri mongodb://...] [--db name]
 *                       [--journal dir] [--request-id id] [--dry-run]
 *
 * --dry-run reads the live database and prints the plan without changing anything.
 * Without it: revoke access, execute with journal, verify, write a receipt.
 * Re-run with the same --request-id to resume an interrupted erasure.
 */

const fs = require('node:fs');
const path = require('node:path');
const { parseAnnotations, planErasure } = require('./index');
const { runErasure } = require('./executor');
const { mongoDb, mongoRuleKeeper } = require('./adapters/mongo');
const { printPlan } = require('./cli');

const USAGE = 'usage: node erase-mongo.js <subject> [--annotations file] [--uri url] [--db name] [--journal dir] [--request-id id] [--dry-run]';

function option(args, name, fallback) {
  const i = args.indexOf(name);
  if (i < 0) return fallback;
  const value = args[i + 1];
  args.splice(i, 2);
  return value;
}

async function main(argv) {
  const args = argv.slice(2);
  const dryRun = args.includes('--dry-run');
  if (dryRun) args.splice(args.indexOf('--dry-run'), 1);
  const annotations = option(args, '--annotations', path.join(__dirname, 'examples', 'breezeblogs', 'annotations.txt'));
  const uri = option(args, '--uri', process.env.MONGO_URL ?? 'mongodb://localhost:27017');
  const dbName = option(args, '--db', 'auth_demo');
  const journalDir = option(args, '--journal', path.join(process.cwd(), 'erasure-journal'));
  const requestId = option(args, '--request-id');
  const [subject] = args;
  if (!subject) throw new Error(USAGE);

  const graph = parseAnnotations(fs.readFileSync(annotations, 'utf8'));
  const db = await mongoDb({ uri, dbName, graph });
  try {
    if (dryRun) {
      printPlan(planErasure(graph, await db.snapshot(), subject));
      return;
    }
    const result = await runErasure(subject, { graph, db, rulekeeper: mongoRuleKeeper({ db: db.db }), journalDir, ...(requestId && { requestId }) });
    console.log(JSON.stringify(result.receipt, null, 2));
    if (!result.verification.passed) {
      console.log('\nVerification FAILED. Journal kept in', journalDir);
      console.log(JSON.stringify({ missed: result.verification.missed, leftOver: result.verification.leftOver, overDeleted: result.verification.overDeleted }, null, 2));
      process.exitCode = 1;
    }
  } finally {
    await db.close();
  }
}

main(process.argv).catch(err => { console.error(err.message); process.exitCode = 1; });
