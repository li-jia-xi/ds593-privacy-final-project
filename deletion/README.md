# Deletion module (K9db-style ownership + correct erasure for BreezeBlogs)

Erases one data subject (GDPR Art. 17) from the BreezeBlogs MongoDB database:
works out **what** belongs to the person from ownership annotations, deletes or anonymizes it in a safe
order, **verifies** the result, and leaves a receipt without personal data.

- How to use it: this file.
- Why it works this way (decisions, erasure procedure): [DESIGN.md](DESIGN.md).
- The BreezeBlogs annotations, collection by collection: [examples/breezeblogs/README.md](examples/breezeblogs/README.md).
- Open questions and to-dos for the team: [TEAM_NOTES.md](TEAM_NOTES.md).

Node 18+. Run `npm install` once in this folder (only dependency: the `mongodb` driver).
Works on macOS, Linux and Windows (tested on Windows 11 and in a `node:20` Linux container).
The commands below use **macOS/Linux** syntax. On Windows PowerShell:

- write `npm.cmd` instead of `npm`;
- set the variable with `$env:MONGO_URL = "mongodb://localhost:27017"` instead of `export`.

## 1. Quick start

```sh
# 1. Start MongoDB (from ../breezeblogs_rulekeeper). It needs no build.
docker compose up -d mongo_db

# 2. Tests (18). With MONGO_URL set, one test also runs on the real MongoDB, in a scratch database it drops afterwards.
cd ../deletion
npm install
export MONGO_URL=mongodb://localhost:27017
npm test

# 3. Dry run on the real BreezeBlogs data: prints the plan, changes nothing.
node erase-mongo.js user_13 --dry-run
```

> **Known setup issues (see section 7):** the seed data may not be imported on Windows. For the full
> system, start only `mongo_db rulekeeper_manager rulekeeper_middleware`: the `breezeblogs` baseline does not build.

## 2. Command line: `erase-mongo.js`

```
node erase-mongo.js <subject> [--dry-run] [--annotations file] [--uri url] [--db name]
                              [--journal dir] [--request-id id]
```

| Option | Default | Meaning |
|---|---|---|
| `<subject>` | (required) | The person's identifier, i.e. the `key` field of the `data-subject` rule. For BreezeBlogs that is the **username** (`user_13`). |
| `--dry-run` | off | Plan only. Reads the database, prints what would happen and why, writes nothing. |
| `--annotations` | `examples/breezeblogs/annotations.txt` | Ownership annotations (section 5). |
| `--uri` | `$MONGO_URL` or `mongodb://localhost:27017` | MongoDB connection string. |
| `--db` | `auth_demo` | Database name. BreezeBlogs and RuleKeeper both use `auth_demo`. |
| `--journal` | `./erasure-journal` | Folder for the journal files and the receipt. |
| `--request-id` | random UUID | Pass the id of an interrupted run to **resume** it. |

Without `--dry-run` it **really deletes**:

1. revoke the subject's access (delete their `principals` record);
2. execute the steps;
3. verify;
4. print the receipt.

The exit code is 1 if verification fails. In that case the journal files are kept in `--journal`.

### Example output (dry run on the real data)

```
DELETE  users/...ff0a        is the data subject
DELETE  principals/...fb27   directly owned by subject
DELETE  entities/...d730     directly owned by subject
RETAIN  consents/...f395     on-delete retain (e.g. legal retention)
RETAIN  ...                  owned by someone else (user_14)          (x 208)
Summary: 3 delete, 0 anonymize, 209 retain
Warnings:
  ! Annotation uses blogposts.author, but no document has that field
  ! Annotation uses blogposts.mentioned, but no document has that field
```

The warnings are expected: the real BreezeBlogs posts have no author and no mentions (section 6).

## 3. Calling it from Node (e.g. an `app.js` endpoint or a test)

```js
const fs = require('fs');
const { parseAnnotations, planErasure } = require('./deletion/index');
const { runErasure } = require('./deletion/executor');
const { mongoDb, mongoRuleKeeper } = require('./deletion/adapters/mongo');

const graph = parseAnnotations(fs.readFileSync('deletion/examples/breezeblogs/annotations.txt', 'utf8'));
const db = await mongoDb({ uri: 'mongodb://localhost:27017', dbName: 'auth_demo', graph });
// To reuse an existing connection: mongoDb({ client: mongoClient, dbName, graph }); then close() does not close it.

// Dry run: plan only
const plan = planErasure(graph, await db.snapshot(), 'user_13');

// Real erasure
const result = await runErasure('user_13', {
  graph, db,
  rulekeeper: mongoRuleKeeper({ db: db.db }),   // optional: { api } also calls RuleKeeper's remove_principal
  journalDir: './erasure-journal',
  // requestId: '...'                           // same id = resume an interrupted run
});
await db.close();
```

### Inputs

| Function | Arguments |
|---|---|
| `parseAnnotations(text)` | Annotation file content. Throws on unknown or malformed rules, on cycles, and on chains that do not reach a data subject. |
| `mongoDb({ uri, dbName, graph, client?, collections? })` | Opens the database. `collections` defaults to every collection named in the annotations. |
| `planErasure(graph, snapshot, subject, { manifestText? })` | `snapshot` = `{ collection: [docs] }` (from `db.snapshot()` or a JSON file). `manifestText` optionally cross-checks against the RuleKeeper manifest. |
| `runErasure(subject, { graph, db, rulekeeper, journalDir, requestId?, now? })` | `rulekeeper` needs one method: `revokeAccess(subject)`. `now` is for tests. |

### Outputs

`planErasure` returns:

```js
{
  subject, mode, warnings: [...],
  summary: { delete: 12, anonymize: 5, retain: 16 },
  deletionOrder: ['group_posts/gp2', ...],            // farthest from the subject first
  decisions: [{
    collection: 'comments', id: 'c1', action: 'delete',          // delete | anonymize | unlink | retain
    owners: ['bob'], fields: [...] /* anonymize/unlink only */,
    reason: 'depends on deleted blogposts/p1 via comments.post_id (accesses + on-delete delete); owned by bob',
    path: 'comments/c1 -> blogposts/p1 -> users/u1',
  }, ...],
}
```

`runErasure` returns `{ requestId, receipt, verification, files }`:

```js
receipt = {            // also written to <journalDir>/<requestId>.receipt.json; contains no personal data
  requestId, startedAt, finishedAt,
  deleted: 12, anonymized: 5, unlinked: 0, retained: 16, skipped: 0,
  verification: { passed: true, missed: 0, overDeleted: 0, leftOver: 0 },
}
verification = { passed, missed: [...], leftOver: [...], overDeleted: [...] }   // details, with ids
```

- `missed`: a planned step did not take effect, e.g. the document changed since planning.
- `leftOver`: planning again finds data still owned by the subject, e.g. created during the erasure.
- `overDeleted`: a document disappeared without a delete step.

## 4. Other commands (no database needed)

```sh
npm run graph:breezeblogs   # ownership graph of the extended BreezeBlogs example
npm run plan:breezeblogs    # dry run "erase alice" on examples/breezeblogs/data.json
npm run demo:breezeblogs    # erase alice, then carol: shared group kept, then deleted
node cli.js graph examples/breezeblogs/annotations.txt --format mermaid   # diagram source
node cli.js apply examples/breezeblogs/annotations.txt examples/breezeblogs/data.json alice   # snapshot after erasure (JSON)
```

## 5. Annotation rules

The annotations are kept in a **separate file**, not in the RuleKeeper manifest: RuleKeeper's parser stops at the
first rule it does not know.

| Rule | K9db | Meaning |
|---|---|---|
| `data-subject(C, key)` | `DATA_SUBJECT` | Documents in `C` are people, identified by `C.key`. |
| `data-ownership(C, f)` | — | `C.f` holds the person's identifier (as in RuleKeeper). |
| `owned-by(C, f, T)` or `owned-by(C, f, T.k)` | `OWNED_BY` | `C.f` references a `T` document (by `_id`, or by field `k`). Its owner owns this document. Chains give indirect ownership. |
| `owns(C, f, T)` | `OWNS` | The owner of the `C` document also owns the referenced `T` document (e.g. memberships own groups). |
| `accesses(C, f, T)` | `ACCESSES` | `C` uses `T` but does not own it. |
| `accessed-by(C, f, T)` | `ACCESSED_BY` | The owner of the referenced `T` document may access this `C` document but does not own it (e.g. a user mentioned in a post). |
| `on-delete(C, f, delete \| retain \| unlink)`, `on-delete(C, f, anon, [fields])` | `ON DEL` | What happens to a `C` document when the owner reached through `C.f` is erased. The default is `delete`. `unlink` (set `C.f` to null) is only for `accesses`. On `accessed-by`, only `anon` (the default: clear `C.f`) or `retain` is allowed: the document is not that person's. |

Rules for combining:

- A document with several owners is kept until its last owner is erased.
- If any ownership path says delete, delete wins over anon.
- Identifiers are compared after trim and lower-casing.

## 6. Examples

| Folder | What it is |
|---|---|
| [`examples/breezeblogs/`](examples/breezeblogs/README.md) | **The example.** BreezeBlogs extended with collections that exercise every case: comments, messages, newsletters, interest groups, memberships, group posts and ad impressions. It also includes RuleKeeper's `principals` / `entities` / `consents`. Synthetic data: users alice, bob, carol. |

**Real app vs. extended example.** The real BreezeBlogs schema is flat:

- `users {username, password, interests, email}`
- `blogposts {interest, content}`, with no author
- `advertisers`

On the real data the module can only delete the user row and their RuleKeeper records. We use the real app to show
that the erasure runs and verifies on the actual system. We use the extended example to show the ownership cases
(joint, indirect, OWNS, dependent comments, anonymize, retain).

## 7. Known issues

| Issue | Workaround |
|---|---|
| A plain `docker compose up --build` fails: `Dockerfile_breezeblogs` (the baseline **without** RuleKeeper) still uses the EOL `ubuntu:23.04` sources (apt returns 404). The manager and middleware Dockerfiles already switch to `old-releases.ubuntu.com`. | Start the RuleKeeper stack only: `docker compose up --build -d mongo_db rulekeeper_manager rulekeeper_middleware`. The baseline (needed for latency comparisons) needs the same one-line `sed` after `FROM`. |
| On Windows with `core.autocrlf=true`, `auth_demo` stays empty: `mongodb_setup/init_db.sh` is checked out with CRLF line endings (`$'\r': command not found` in `docker logs`). Mac/Linux are not affected. | `docker exec breezeblogs_rulekeeper-mongo_db-1 bash -c "tr -d '\r' < /docker-entrypoint-initdb.d/mongorestore.sh \| bash"`. Fix: a `.gitattributes` with `*.sh text eol=lf`. |
| RuleKeeper's `remove_principal` only emits an event nobody handles. | The module deletes the `principals` record directly (but see the next row). |
| Deleting the principal does not reach the RuleKeeper middleware (in-memory copy, never refreshed for principals): RuleKeeper keeps allowing the erased user until the manager restarts, then fails with HTTP 500. | The user is still locked out (data gone, login 401). A fix belongs in RuleKeeper: the manager should handle `remove-user` and push the updated principals, and `DataHelper.getPrincipalContext` should deny an unknown principal instead of throwing. |

## 8. Files

| File | Role |
|---|---|
| `index.js` | Annotation parser, ownership graph, erasure planner (pure, no database). |
| `executor.js` | `runErasure`: revoke, journal, conditional steps, verification, receipt, resume. |
| `adapters/mongo.js` | MongoDB driver adapter and access revocation. |
| `adapters/memory.js` | In-memory database for tests and demos. |
| `erase-mongo.js` | Command line for MongoDB. |
| `cli.js` | Command line for JSON snapshots (graph, plan, apply). |
| `test/` | `node --test`: annotation checks (`engine`), plan semantics (`breezeblogs`), executor (crash and resume, races, verification), MongoDB adapter (`mongo`). |
