'use strict';

/*
 * Ownership graph + erasure planner (the "what to erase" half of the deletion module).
 *
 * WHAT IT DOES
 *   Input:  the annotations (annotations.txt), a snapshot of the data ({ collection: [docs] }),
 *           and the person to erase.
 *   Output: an erasure PLAN: for every document, a decision (delete / anonymize / unlink / retain),
 *           the reason in words, the ownership path behind it, a safe deletion order, and warnings.
 *
 * WHAT IT DOES NOT DO
 *   It never touches a database. Executing the plan is executor.js. This file is pure computation,
 *   so a plan can be shown as a dry run, tested on JSON files, and recomputed after an erasure
 *   (executor.js plans again on the erased database to check that nothing is left).
 *
 * HOW IT WORKS (the parts of this file, in order)
 *   Part 1  parseAnnotations + validateGraph: annotation text -> data ownership graph (DOG).
 *           Bad annotations (unknown rule, cycle, no path to a data subject, wrong on-delete)
 *           are rejected with an error: better no erasure than one based on wrong rules.
 *   Part 2  ownershipPaths, toMermaid: print or draw the graph (display only).
 *   Part 3  planErasure: walk the graph over the actual documents and decide per document.
 *           Suspicious data (dangling or unresolved references, annotated fields that no document
 *           has, mismatches with the RuleKeeper manifest) produces warnings, not errors.
 *   Part 4  applyPlan: apply a plan to an in-memory COPY of the data ("what it would look like").
 *
 * Why each rule is decided the way it is: DESIGN.md section 2.
 *
 * ANNOTATION RULES (one per line, '#' starts a comment). They use RuleKeeper's rule(arg, ...)
 * syntax but live in a separate file, because RuleKeeper's parser stops at the first rule it
 * does not know.
 *
 *   data-subject(C, key)            docs in C are people (K9db DATA_SUBJECT)
 *   data-ownership(C, f)            C.f holds the subject's identifier, e.g. an email
 *                                   (same meaning as RuleKeeper's existing rule)
 *   owned-by(C, f, T)               C.f references T._id; owners of that T doc own
 *                                   this C doc (K9db OWNED_BY). Chains = indirect.
 *   owns(C, f, T)                   C.f references T._id; owners of the C doc also
 *                                   own the referenced T doc (K9db OWNS)
 *   accesses(C, f, T)               C.f references T._id, but ownership does NOT
 *                                   flow: T is a shared resource (K9db ACCESSES)
 *   accessed-by(C, f, T)            C.f references T._id: owners of that T doc may access
 *                                   this C doc but do not own it (K9db ACCESSED_BY)
 *   T may also be written T.key (e.g. users.email): then C.f holds the value of
 *   T.key instead of T._id (identifiers are compared after trim + lowercase).
 *   on-delete(C, f, delete)         what happens to a C doc when the owner reached
 *   on-delete(C, f, anon, [a, b])   through C.f is erased (K9db ON DEL). Default:
 *   on-delete(C, f, retain)         delete.
 *   on-delete(C, f, delete|unlink)  on an accesses(C, f, T) edge: when the T doc C.f points
 *                                   at is deleted, also delete the C doc, or set C.f to null.
 *                                   Without it the C doc is kept and the reference dangles.
 *   on-delete(C, f, anon|retain)    on an accessed-by(C, f, T) edge: when the person who may
 *                                   access the C doc is erased, clear C.f (default, anon) or keep it.
 */

// ===========================================================================================
// Part 1. Annotations -> data ownership graph
// ===========================================================================================

const NAME = /^[A-Za-z_][A-Za-z0-9_]*$/;
const ARITY = {
  'data-subject': [2], 'data-ownership': [2], 'owned-by': [3], owns: [3], accesses: [3], 'accessed-by': [3], 'on-delete': [3, 4],
};
const SUBJECT = '$subject';
const REF = /^[A-Za-z_][A-Za-z0-9_]*\.[A-Za-z_][A-Za-z0-9_]*$/;  // T.key

// Identifiers are compared after trimming and lower-casing, so " Alice@Example.com"
// and "alice@example.com" are the same person.
const norm = value => String(value).trim().toLowerCase();
const asList = value => (Array.isArray(value) ? value : value === undefined || value === null || value === '' ? [] : [value]);

/** Splits "a, [b, c], d" into ['a', ['b', 'c'], 'd']. */
function splitArgs(body) {
  const args = [];
  let current = '';
  let inArray = false;
  let array = null;
  const flush = () => {
    const token = current.trim();
    current = '';
    return token;
  };
  for (const ch of body) {
    if (ch === '[' && !inArray) { inArray = true; array = []; flush(); continue; }
    if (ch === ']' && inArray) { const t = flush(); if (t) array.push(t); inArray = false; continue; }
    if (ch === ',') {
      const t = flush();
      if (inArray) { if (t) array.push(t); } else if (array) { args.push(array); array = null; } else args.push(t);
      continue;
    }
    current += ch;
  }
  const last = flush();
  if (array) args.push(array); else if (last || args.length) args.push(last);
  return args;
}

/** Parses "rule(args)" lines. Unknown rules are an error (unlike RuleKeeper, which silently stops). */
function parseRules(text, { knownRules = ARITY, strict = true } = {}) {
  const rules = [];
  text.split(/\r?\n/).forEach((raw, index) => {
    const line = raw.replace(/#.*/, '').trim();
    if (!line) return;
    const match = /^([a-z-]+)\s*\((.*)\)$/.exec(line);
    if (!match) { if (strict) throw new Error(`Line ${index + 1}: malformed rule: ${line}`); return; }
    const [, rule, body] = match;
    if (!Object.hasOwn(knownRules, rule)) { if (strict) throw new Error(`Line ${index + 1}: unknown rule: ${rule}`); return; }
    const args = splitArgs(body);
    if (knownRules[rule] && !knownRules[rule].includes(args.length)) {
      throw new Error(`Line ${index + 1}: ${rule} expects ${knownRules[rule].join(' or ')} arguments, got ${args.length}`);
    }
    rules.push({ rule, args, line: index + 1 });
  });
  return rules;
}

/**
 * Turns the annotation text into the graph. Uses only the annotations, not the data.
 * The graph has three parts:
 *   subjects  which collection holds the people, and the field that identifies them
 *   edges     one edge per owned-by / owns / accesses / accessed-by / data-ownership rule.
 *             Only edges of type 'owner' pass ownership on; 'access' and 'accessor' edges never
 *             make anyone an owner. All owner edges point toward the data subject: owns(C, f, T)
 *             is stored reversed (T -> C, reverse: true) so finding owners needs one kind of walk.
 *   onDelete  "C.f" -> what to do when the owner reached through C.f is erased
 * Then validateGraph checks it; any problem stops here with an error.
 */
function parseAnnotations(text) {
  const subjects = new Map();   // collection -> key field
  const edges = [];             // { type: 'owner' | 'access' | 'accessor', rule, from, field, to, key, reverse? }
  const onDelete = new Map();   // "C.f" -> { action, fields }
  const seen = new Set();

  for (const { rule, args, line } of parseRules(text)) {
    const names = args.filter(a => !Array.isArray(a));
    const valid = (a, i) => NAME.test(a) || (i === 2 && REF.test(a));
    if (names.some((a, i) => !valid(a, i)) && rule !== 'on-delete') throw new Error(`Line ${line}: invalid name in ${rule}`);
    if (rule === 'data-subject') {
      if (subjects.size) throw new Error(`Line ${line}: only one data-subject collection is supported`);
      subjects.set(args[0], args[1]);
      continue;
    }
    if (rule === 'on-delete') {
      const [collection, field, action, fields = []] = args;
      if (!['delete', 'anon', 'retain', 'unlink'].includes(action)) throw new Error(`Line ${line}: on-delete action must be delete, anon, retain or unlink`);
      if (action === 'anon' && (!Array.isArray(fields) || !fields.length)) throw new Error(`Line ${line}: anon needs a [field, ...] list`);
      onDelete.set(`${collection}.${field}`, { action, fields: Array.isArray(fields) ? fields : [], line });
      continue;
    }
    const [collection, field, targetRef] = args;
    const [target, key = '_id'] = (targetRef ?? '').split('.');
    const signature = `${collection}.${field}`;
    if (seen.has(signature)) throw new Error(`Line ${line}: ${signature} is annotated twice`);
    seen.add(signature);
    if (rule === 'data-ownership') edges.push({ type: 'owner', rule, from: collection, field, to: SUBJECT });
    if (rule === 'owned-by') edges.push({ type: 'owner', rule, from: collection, field, to: target, key });
    // OWNS points against the reference: the target is owned by whoever owns the referencing doc.
    if (rule === 'owns') edges.push({ type: 'owner', rule, from: target, field, to: collection, reverse: true, key });
    if (rule === 'accesses') edges.push({ type: 'access', rule, from: collection, field, to: target, key });
    // ACCESSED_BY: the referenced person may access this doc, but does not own it.
    if (rule === 'accessed-by') edges.push({ type: 'accessor', rule, from: collection, field, to: target, key });
  }

  const graph = { subjects, edges, onDelete };
  validateGraph(graph);
  return graph;
}

/**
 * Rejects graphs that would make an erasure wrong:
 *  - an ownership chain that never reaches a data subject (e.g. a misspelled collection name):
 *    its documents could never be erased;
 *  - a cycle (A owned by B, B owned by A): finding owners would never end;
 *  - an on-delete that matches no annotation, or an action that does not fit the edge
 *    (e.g. delete on accessed-by: the document is not that person's to delete).
 */
function validateGraph({ subjects, edges, onDelete }) {
  const ownerEdges = edges.filter(e => e.type === 'owner');
  const owned = new Set([...subjects.keys(), ...ownerEdges.map(e => e.from)]);

  // Well-formed (K9db 4.5): every ownership edge must lead to something that is itself owned.
  for (const e of ownerEdges) {
    if (e.to !== SUBJECT && !owned.has(e.to)) {
      throw new Error(`Ownership chain ${e.from} -> ${e.to} does not reach a data subject (${e.to} has no owner)`);
    }
  }
  for (const e of edges.filter(edge => edge.type === 'accessor')) {
    if (!owned.has(e.to)) throw new Error(`accessed-by ${e.from}.${e.field} -> ${e.to} does not reach a data subject (${e.to} has no owner)`);
  }
  // No cycles among ownership edges (a data-subject collection ends a chain).
  const state = new Map();
  const visit = node => {
    if (subjects.has(node) || node === SUBJECT) return;
    if (state.get(node) === 'visiting') throw new Error(`Ownership cycle involving ${node}`);
    if (state.get(node) === 'done') return;
    state.set(node, 'visiting');
    ownerEdges.filter(e => e.from === node).forEach(e => visit(e.to));
    state.set(node, 'done');
  };
  owned.forEach(visit);

  for (const [key, rule] of onDelete) {
    const [collection, field] = key.split('.');
    if (ownerEdges.some(e => !e.reverse && e.from === collection && e.field === field)) {
      if (rule.action === 'unlink') throw new Error(`Line ${rule.line}: unlink is only allowed on an accesses annotation`);
      continue;
    }
    if (edges.some(e => e.type === 'accessor' && e.from === collection && e.field === field)) {
      if (!['anon', 'retain'].includes(rule.action)) throw new Error(`Line ${rule.line}: on an accessed-by annotation, on-delete must be anon or retain (the data is not the person's)`);
      continue;
    }
    if (edges.some(e => e.type === 'access' && e.from === collection && e.field === field)) {
      if (!['delete', 'unlink'].includes(rule.action)) throw new Error(`Line ${rule.line}: on an accesses annotation, on-delete must be delete or unlink`);
      continue;
    }
    throw new Error(`Line ${rule.line}: on-delete(${collection}, ${field}) does not match an ownership, accesses or accessed-by annotation`);
  }
}

// ===========================================================================================
// Part 2. Display only (npm run graph:breezeblogs, --format mermaid)
// ===========================================================================================

/** All ownership paths from each collection to a data subject, for display. */
function ownershipPaths(graph) {
  const result = {};
  const nodes = new Set(graph.edges.flatMap(e => [e.from, e.to]).filter(n => n !== SUBJECT));
  graph.subjects.forEach((_, c) => nodes.add(c));
  const walk = (node, path) => {
    if (node === SUBJECT || graph.subjects.has(node)) return [[...path, node === SUBJECT ? 'subject' : node]];
    const out = graph.edges.filter(e => e.type === 'owner' && e.from === node);
    return out.flatMap(e => walk(e.to, [...path, e.reverse ? `${node}<-${e.to}.${e.field}` : `${node}.${e.field}`]));
  };
  for (const node of nodes) {
    if (graph.subjects.has(node)) { result[node] = ['is the data subject']; continue; }
    const paths = walk(node, []).map(p => p.join(' -> '));
    result[node] = paths.length ? paths : ['no owner (shared / not personal)'];
  }
  return result;
}

/** Mermaid flowchart of the DOG (renders on GitHub and in many Markdown viewers). */
function toMermaid(graph) {
  const lines = ['flowchart LR'];
  const subjectLabel = graph.subjects.size ? null : 'data subject (identifier value, e.g. email)';
  if (subjectLabel) lines.push(`  subject(("${subjectLabel}"))`);
  for (const [c, key] of graph.subjects) lines.push(`  ${c}(("${c} (data subject, ${key})"))`);
  for (const e of graph.edges) {
    const to = e.to === SUBJECT ? 'subject' : e.to;
    if (e.type === 'access') lines.push(`  ${e.from} -. "${e.field} (accesses, not owned)" .-> ${to}`);
    else if (e.type === 'accessor') lines.push(`  ${e.from} -. "${e.field} (accessed-by, not owned)" .-> ${to}`);
    else if (e.reverse) lines.push(`  ${e.from} -- "owned via ${e.to}.${e.field} (owns)" --> ${to}`);
    else lines.push(`  ${e.from} -- "${e.field} (owner)" --> ${to}`);
  }
  return lines.join('\n');
}

// ===========================================================================================
// Part 3. Erasure plan
// ===========================================================================================

/**
 * Plans the erasure of one person. Changes nothing (dry run).
 * data: { collection: [ { _id: 'string', ... } ] }   (ObjectIds serialized as strings)
 *
 * For every document, first find its owners by following the owner edges up to the people
 * (makeContext), then decide, checking these cases in order:
 *   (a) the person is not an owner but may access it (accessed-by)  -> anonymize the reference,
 *                                                                      or retain if on-delete says so
 *   (b) the person is not an owner                                  -> retain (someone else's,
 *                                                                      shared, or nobody's)
 *   (c) the person owns it together with someone else (joint)       -> keep it for the others,
 *                                                                      clear the person's fields
 *   (d) an on-delete on the person's path says retain               -> retain (e.g. consent records)
 *   (e) every path from the person says anon                        -> anonymize
 *   (f) otherwise                                                   -> delete. If one path says
 *       delete and another says anon, delete wins: a post in a group that is deleted would
 *       otherwise be left pointing at nothing (DESIGN.md section 2).
 * Then cascadeAccesses adds documents that depend on a deleted one (bob's comment under alice's
 * deleted post), and finishErasure adds the deletion order and the warnings.
 */
function planErasure(graph, data, subjectInput, { manifestText } = {}) {
  const subject = norm(subjectInput);
  if (!subject) throw new Error('Subject identifier is empty');
  const { index, lookup, resolve, ownersOf, referrers, warnings } = makeContext(graph, data);
  // Only to explain a 'retain' in words: does one of the person's own docs use this doc
  // through an accesses edge (e.g. their comment on bob's post)? Then the doc is shared, not theirs.
  const accessedBySubject = (collection, doc) => {
    const hit = referrers(collection, doc._id, 'access').find(r => ownersOf(r.collection, r.doc).has(subject));
    return hit ? `${hit.collection}.${hit.field}` : null;
  };
  // accessed-by: fields of this doc through which the subject may access it (without owning it),
  // and the fields to clear for them (on-delete anon; the default is to clear the field itself).
  const accessorRules = (collection, doc) => graph.edges
    .filter(e => e.type === 'accessor' && e.from === collection)
    .filter(e => asList(doc[e.field]).some(v => resolve(e.to, e.key, v).some(t => ownersOf(e.to, t).has(subject))))
    .map(e => ({ via: `${collection}.${e.field}`, ...(graph.onDelete.get(`${collection}.${e.field}`) ?? { action: 'anon', fields: [e.field] }) }));
  const decisions = [];
  for (const [collection, byId] of index) {
    for (const doc of byId.values()) {
      const owners = ownersOf(collection, doc);
      const mine = owners.get(subject);
      const others = [...owners.keys()].filter(id => id !== subject);
      const base = { collection, id: String(doc._id), owners: [...owners.keys()] };
      const access = accessorRules(collection, doc);
      const accessAnon = access.filter(r => r.action === 'anon').flatMap(r => r.fields);
      // (a) not an owner, but may access it (e.g. a post that mentions the person)
      if (!mine && access.length) {
        const vias = access.map(r => r.via).join(', ');
        const whose = others.length ? `owned by ${others.join(', ')}` : 'no owner';
        decisions.push(accessAnon.length
          ? { ...base, action: 'anonymize', fields: [...new Set(accessAnon)], reason: `subject may access it via ${vias} (accessed-by), not an owner: kept, reference removed; ${whose}` }
          : { ...base, action: 'retain', reason: `subject may access it via ${vias} (accessed-by), not an owner: on-delete retain; ${whose}` });
        continue;
      }
      // (b) not an owner: never changed
      if (!mine) {
        const accessed = accessedBySubject(collection, doc);
        decisions.push({ ...base, action: 'retain',
          reason: accessed ? `shared resource: subject only accesses it via ${accessed}`
            : others.length ? `owned by someone else (${others.join(', ')})`
              : 'no owner: not personal data / not annotated' });
        continue;
      }
      // The person owns it. One on-delete rule per path through which they own it (default: delete).
      const rules = [...mine.via].map(via => graph.onDelete.get(via) ?? { action: 'delete', fields: [] });
      const anonFields = [...new Set(rules.filter(r => r.action === 'anon').flatMap(r => r.fields))];
      const keptFields = [...new Set([...anonFields, ...accessAnon])]; // fields to clear if the doc is kept
      const path = mine.path.join(' -> ');
      if (others.length) {
        // (c) joint ownership: kept for the other owner(s)
        decisions.push({ ...base, action: keptFields.length ? 'anonymize' : 'retain', fields: keptFields, path,
          reason: `jointly owned with ${others.join(', ')}: kept for the other owner(s)` });
      } else if (rules.some(r => r.action === 'retain')) {
        // (d) on-delete retain
        decisions.push({ ...base, action: 'retain', path, reason: 'on-delete retain (e.g. legal retention)' });
      } else if (anonFields.length && !rules.some(r => r.action === 'delete')) {
        // (e) anonymize only when every path from the person says anon. If another path says
        // delete (e.g. the doc's group is being deleted), deleting wins: keeping it would dangle.
        decisions.push({ ...base, action: 'anonymize', fields: keptFields, path, reason: 'on-delete anon: keep the doc, remove the identity' });
      } else {
        // (f) delete
        const reason = mine.via.has('self') ? 'is the data subject'
          : path.split(' -> ').length > 2 ? 'indirectly owned by subject' : 'directly owned by subject';
        decisions.push({ ...base, action: 'delete', path, reason });
      }
    }
  }
  // Documents that depend on a deleted one (accesses + on-delete delete|unlink).
  cascadeAccesses(graph, decisions, { lookup, resolve, warnings });
  return finishErasure(graph, data, subject, decisions, { index, lookup, resolve, ownersOf, warnings, manifestText });
}

/**
 * Follows accesses edges that carry on-delete(C, f, delete|unlink): when a doc is deleted,
 * docs that depend on it (e.g. other people's comments on a deleted post) are deleted too,
 * or their reference is set to null. Repeats until nothing changes (a cascade can cascade).
 * These docs may belong to someone else: the reason says so explicitly.
 */
function cascadeAccesses(graph, decisions, { lookup, resolve, warnings }) {
  const rules = graph.edges
    .filter(e => e.type === 'access' && graph.onDelete.has(`${e.from}.${e.field}`))
    .map(e => ({ e, action: graph.onDelete.get(`${e.from}.${e.field}`).action }));
  if (!rules.length) return;
  const byDoc = new Map(decisions.map(d => [`${d.collection}/${d.id}`, d]));
  let changed = true;
  while (changed) {
    changed = false;
    for (const { e, action } of rules) {
      for (const d of decisions.filter(x => x.collection === e.from && x.action !== 'delete')) {
        const doc = lookup(d.collection, d.id);
        const gone = asList(doc[e.field]).flatMap(v => resolve(e.to, e.key, v))
          .map(t => byDoc.get(`${e.to}/${t._id}`)).find(t => t?.action === 'delete');
        if (!gone || d.fields?.includes(e.field)) continue;
        const target = `${gone.collection}/${gone.id}`;
        if (d.path && d.action === 'retain' && !d.reason.startsWith('jointly')) {
          warnings.push(`${d.collection}/${d.id} must be retained but depends on deleted ${target}: kept, reference dangles`);
          continue;
        }
        const whose = d.owners.length ? `owned by ${d.owners.join(', ')}` : 'no owner';
        const why = `depends on deleted ${target} via ${e.from}.${e.field} (accesses + on-delete ${action}); ${whose}`;
        if (action === 'delete') {
          Object.assign(d, { action: 'delete', fields: undefined, path: `${d.collection}/${d.id} -> ${gone.path ?? target}`, reason: why });
        } else {
          Object.assign(d, { action: 'unlink', fields: [...new Set([...(d.fields ?? []), e.field])], reason: why });
        }
        changed = true;
      }
    }
  }
}

/**
 * Preparation for planning: indexes the snapshot by collection and _id, and provides
 *   ownersOf(collection, doc) -> Map(person -> { via: Set("C.f"), path: [...] })
 * i.e. who owns this document, through which field(s), and the chain of documents up to them.
 * It follows the owner edges recursively (a group post -> its group -> the memberships -> users).
 * References that point at nothing are recorded as warnings (possible orphaned data).
 */
function makeContext(graph, data) {
  if (!data || typeof data !== 'object' || Array.isArray(data)) throw new Error('Data must be { collection: [docs] }');
  const warnings = [];
  const index = new Map();
  for (const [collection, docs] of Object.entries(data)) {
    if (!Array.isArray(docs)) throw new Error(`${collection} must be an array`);
    const byId = new Map();
    for (const doc of docs) {
      if (!doc || doc._id === undefined) throw new Error(`${collection}: every document needs an _id`);
      if (byId.has(String(doc._id))) throw new Error(`${collection}: duplicate _id ${doc._id}`);
      byId.set(String(doc._id), doc);
    }
    index.set(collection, byId);
  }
  const lookup = (collection, id) => index.get(collection)?.get(String(id));
  // A reference value -> the referenced docs (by _id, or by another key field such as email).
  const resolve = (collection, key, value) => (key === '_id' || key === undefined
    ? [lookup(collection, value)].filter(Boolean)
    : [...(index.get(collection)?.values() ?? [])].filter(d => asList(d[key]).map(norm).includes(norm(value))));
  // Does `value` (from a referencing field) point at `doc` under edge e?
  const pointsAt = (e, value, doc) => {
    const key = e.key ?? '_id';
    return key === '_id' ? String(value) === String(doc._id) : asList(doc[key]).map(norm).includes(norm(value));
  };
  const label = (collection, doc) => `${collection}/${doc._id}`;

  // owners(collection, doc) -> Map(subjectId -> { via: Set("C.f"), path: [...] })
  const memo = new Map();
  function ownersOf(collection, doc, stack = new Set()) {
    const key = label(collection, doc);
    if (memo.has(key)) return memo.get(key);
    if (stack.has(key)) return new Map();
    stack.add(key);
    const owners = new Map();
    const add = (id, via, path) => {
      if (!owners.has(id)) owners.set(id, { via: new Set(), path });
      owners.get(id).via.add(via);
    };
    if (graph.subjects.has(collection)) add(norm(doc[graph.subjects.get(collection)]), 'self', [key]);

    for (const e of graph.edges.filter(edge => edge.type === 'owner' && edge.from === collection)) {
      const via = `${collection}.${e.field}`;
      if (e.reverse) {
        // owns(S, f, collection): docs of S whose f points at this doc own it.
        for (const source of index.get(e.to)?.values() ?? []) {
          if (!asList(source[e.field]).some(v => pointsAt(e, v, doc))) continue;
          for (const [id, o] of ownersOf(e.to, source, stack)) add(id, `${e.to}.${e.field}`, [key, ...o.path]);
        }
        continue;
      }
      for (const value of asList(doc[e.field])) {
        if (e.to === SUBJECT) { add(norm(value), via, [key, `subject:${norm(value)}`]); continue; }
        const parents = resolve(e.to, e.key, value);
        if (!parents.length) { warnings.push(`Unresolved reference ${key}.${e.field} -> ${e.to}${e.key && e.key !== '_id' ? '.' + e.key : ''}=${value} (possible orphaned data)`); continue; }
        for (const parent of parents) for (const [id, o] of ownersOf(e.to, parent, stack)) add(id, via, [key, ...o.path]);
      }
    }
    stack.delete(key);
    memo.set(key, owners);
    return owners;
  }
  // Docs that reference (collection, id) through an edge of the given type.
  const referrers = (collection, id, type) => {
    const target = lookup(collection, id);
    if (!target) return [];
    return graph.edges
      .filter(e => e.type === type && !e.reverse && e.to === collection)
      .flatMap(e => [...(index.get(e.from)?.values() ?? [])]
        .filter(source => asList(source[e.field]).some(v => pointsAt(e, v, target)))
        .map(source => ({ collection: e.from, doc: source, field: e.field })));
  };
  return { index, lookup, resolve, ownersOf, referrers, warnings };
}

/**
 * Last part of every plan: the deletion order and the warnings.
 *  - Deletion order: farthest from the person first, their own row last (DESIGN.md section 3).
 *  - A kept document that would point at a deleted one (dangling reference) -> warning.
 *  - Annotated fields that no document has (usually a typo) -> warning (checkFields).
 *  - With the RuleKeeper manifest: personal data with no owner, or a different owner field -> warning.
 */
function finishErasure(graph, data, subject, decisions, { lookup, resolve, warnings, manifestText }) {
  // A kept doc that still points at a deleted doc would dangle: flag it for review.
  const deleted = new Set(decisions.filter(d => d.action === 'delete').map(d => `${d.collection}/${d.id}`));
  for (const d of decisions.filter(x => x.action !== 'delete')) {
    const doc = lookup(d.collection, d.id);
    for (const e of graph.edges.filter(edge => edge.from === d.collection && !edge.reverse && edge.to !== SUBJECT)) {
      if (d.fields?.includes(e.field)) continue; // this reference is anonymized away
      for (const value of asList(doc[e.field])) {
        for (const target of resolve(e.to, e.key, value)) {
          if (deleted.has(`${e.to}/${target._id}`)) warnings.push(`Kept ${d.collection}/${d.id}.${e.field} would point at deleted ${e.to}/${target._id}`);
        }
      }
    }
  }

  checkFields(graph, data, warnings);
  if (manifestText) crossCheckManifest(graph, data, manifestText, warnings);

  const deletes = decisions.filter(d => d.action === 'delete');
  return {
    mode: 'dry-run (nothing is deleted)',
    subject,
    summary: Object.fromEntries(['delete', 'anonymize', 'unlink', 'retain'].map(a => [a, decisions.filter(d => d.action === a).length]).filter(([a, n]) => a !== 'unlink' || n)),
    decisions,
    // Farthest from the subject first (longest ownership path). If a run stops half-way, everything
    // left can still be reached from the subject, so a re-run finds it. A kept doc may point at an
    // already-deleted one for a moment; that is accepted (see DESIGN.md, section 3).
    deletionOrder: deletes.sort((a, b) => b.path.split(' -> ').length - a.path.split(' -> ').length).map(d => `${d.collection}/${d.id}`),
    warnings: [...new Set(warnings)],
  };
}

/** Annotated fields that no document actually has usually mean a typo or a renamed model field. */
function checkFields(graph, data, warnings) {
  const fields = [...graph.edges.map(e => (e.reverse ? [e.to, e.field] : [e.from, e.field]))];
  for (const [c, key] of graph.subjects) fields.push([c, key]);
  for (const [collection, field] of fields) {
    const docs = data[collection];
    if (docs === undefined) { warnings.push(`Annotated collection ${collection} is not in the data`); continue; }
    if (docs.length && !docs.some(doc => Object.hasOwn(doc, field))) warnings.push(`Annotation uses ${collection}.${field}, but no document has that field`);
  }
}

/**
 * Compares with the RuleKeeper GDPR manifest:
 *  - collections holding personal data (personal-data-item + map-data) but with no owner -> would be missed;
 *  - RuleKeeper's data-ownership column vs ours;
 *  - manifest columns that no document has (e.g. a field renamed in the model).
 */
function crossCheckManifest(graph, data, manifestText, warnings) {
  const known = { 'personal-data-item': null, 'map-data': null, 'data-ownership': null };
  const rules = parseRules(manifestText, { knownRules: known, strict: false });
  const personal = new Set(rules.filter(r => r.rule === 'personal-data-item').map(r => r.args[0]));
  const owned = new Set([...graph.subjects.keys(), ...graph.edges.filter(e => e.type === 'owner').map(e => e.from)]);
  const fieldMissing = (collection, field) => data[collection]?.length && !data[collection].some(doc => Object.hasOwn(doc, field));

  for (const { args: [item, collection, field] } of rules.filter(r => r.rule === 'map-data')) {
    if (personal.has(item) && !owned.has(collection)) warnings.push(`Manifest: personal data "${item}" is in ${collection}, which has no ownership annotation (erasure would miss it)`);
    if (fieldMissing(collection, field)) warnings.push(`Manifest: map-data(${item}) points at ${collection}.${field}, but no document has that field`);
  }
  for (const { args: [collection, field] } of rules.filter(r => r.rule === 'data-ownership')) {
    const ours = graph.edges.find(e => e.rule === 'data-ownership' && e.from === collection);
    if (ours && ours.field !== field) warnings.push(`Manifest: RuleKeeper says the owner of ${collection} is in "${field}", annotations say "${ours.field}"`);
    if (fieldMissing(collection, field)) warnings.push(`Manifest: data-ownership(${collection}, ${field}) but no document has that field`);
  }
}

// ===========================================================================================
// Part 4. Simulate a plan in memory (demo, expected/ files, tests)
// ===========================================================================================

/**
 * Applies a plan to a copy of the snapshot and returns the "after" state:
 * deleted docs are removed; anonymized / unlinked fields are set to null; `update`
 * decisions set new values. The input is not modified.
 */
function applyPlan(data, plan) {
  const byDoc = new Map(plan.decisions.map(d => [`${d.collection}/${d.id}`, d]));
  const after = {};
  for (const [collection, docs] of Object.entries(data)) {
    after[collection] = [];
    for (const doc of docs) {
      const d = byDoc.get(`${collection}/${doc._id}`);
      if (d?.action === 'delete') continue;
      const copy = structuredClone(doc);
      if (d && ['anonymize', 'unlink'].includes(d.action)) d.fields.forEach(f => { copy[f] = null; });
      if (d?.action === 'update') Object.assign(copy, structuredClone(d.set));
      after[collection].push(copy);
    }
  }
  return after;
}

module.exports = { parseAnnotations, planErasure, applyPlan, makeContext, ownershipPaths, toMermaid, parseRules, norm };
