# Deletion design (BreezeBlogs + RuleKeeper)

Why the deletion module works the way it does. How to use it: [README.md](README.md).

## 1. Pieces

| File | Role |
|---|---|
| `index.js` | Parses ownership annotations, builds the data ownership graph (DOG), computes an erasure **plan** (dry run). |
| `executor.js` | Runs a plan against a database with a journal, verification and a receipt. |
| `adapters/memory.js` | In-memory database + RuleKeeper used by tests and demos. |
| `adapters/mongo.js` | MongoDB database adapter + access revocation (direct driver, see section 3a). |
| `erase-mongo.js` | Command line: `node erase-mongo.js alice --dry-run` (plan on the live DB) or a real erasure. |
| `examples/breezeblogs/` | BreezeBlogs annotations and a small example dataset ([README](examples/breezeblogs/README.md)). |

## 2. Annotation semantics

- **Delete wins over anonymize.** A document with no other owner is deleted if any ownership path
  says delete, and anonymized only if all say anon. Otherwise a post in a deleted group would survive,
  pointing at nothing.
- **Shared data goes with its last owner.** A jointly owned document is kept, minus the erased owner's
  fields, until its last owner is erased (demo: erase alice, then carol).
- **Comments go with their post.** `accesses(comments, post_id, blogposts)` + `on-delete(comments, post_id, delete)`:
  a comment without its post has no context. This is the only case where another person's data
  (bob's comment) is deleted, so it needs an explicit rule and the plan names the owner.
  Alternative: `unlink` (keep the comment, set `post_id` to null).
- **Mentions give access, not ownership.** `accessed-by(blogposts, mentioned, users.username)`: erasing
  the mentioned user clears `mentioned` (`anon`, default) or keeps it (`retain`); `delete` is rejected.
  Unlike joint ownership (`messages`), the post stays with its author.
- **Consent records are kept** (`retain`), including the username: proof that consent was given
  (GDPR Art. 7(1)). Alternative: `delete`, like `principals` and `entities`.
- **Advertisers are not erased** with a user: the collection is not annotated (section 5).
- **Interest groups are their own collections** (`interest_groups` + `memberships`, K9db's OWNS): a group
  must be a document to be owned by its members; `users.interests` is only a list of strings.
- **References may use any key field**, e.g. `owned-by(newsletters, email, users.email)`, compared
  after trim + lowercase.

## 3. Erasure procedure

```
0. Revoke the subject's access: delete their RuleKeeper principal record (best effort, section 3a).
1. Read a snapshot, compute the plan, write two journal files:
     <request>.plan.json      every affected document + full ownership chain (why)
     <request>.worklist.json  ordered steps by collection/_id, each with a status
2. Execute the steps one by one as a system operation (directly through the MongoDB driver,
   section 3a), each with a condition; mark each step done.
3. Verify: a) every step against the database
           b) plan again on the current database: nothing may be left
           c) nothing that existed at planning time disappeared without a delete step
   Then delete the subject's own row (e.g. users/alice) and verify again.
4. Write a receipt without personal data. Delete the journal files only if verification passed.
```

Why each part:

- **Revoke first.** The goal is that the subject cannot create new data during the erasure.
  In the current RuleKeeper this only partly works (section 3a), so data created anyway is caught
  by verification b). The erasure itself runs as a system operation: deleting bob's comment is not
  an operation alice is allowed to do.
- **Steps reference `collection/_id`.** MongoDB `_id`s are unique and never reused; deleting a
  document does not renumber others. Journal files contain identifiers only, no content.
- **Conditional steps.** A step only applies if the document still has the reference values it
  was planned on (e.g. `{_id, author: "alice"}`). A document changed since planning is skipped
  and reported, never deleted by mistake. Errors can only cause missed deletions, which the
  verification reports.
- **Order: farthest from the subject first, subject row last.** If the run stops half-way,
  everything left can still be reached from the subject, so a re-run finds it. The subject's row
  is removed only after verification passed: once it is gone, references such as
  `comments.author -> users.username` no longer resolve, and planning again could not find data
  created during the erasure (found by a test).
- **Resume.** Calling the executor again with the same request id continues from the first
  pending step. All steps are idempotent (deleting a missing document counts as done).
- **Two-way verification.** Checking the worklist proves the listed steps happened; planning again
  finds what is not on the list (data created between planning and execution).
- **Receipt.** GDPR accountability (Art. 5(2)): we can show that the request was handled. It holds
  only counts, timestamps and the verification result. If verification fails, the journal files
  are kept so the problem can be inspected and the request re-run.

## 3a. Talking to MongoDB

- **The executor uses the MongoDB driver directly**, not RuleKeeper's Mongoose hooks. Erasure is a
  system operation; who may *trigger* it is still checked by RuleKeeper in the app's endpoint.
  This keeps the deletion package independent of RuleKeeper's internals (request context,
  hooks), in line with the plan to share the manifest and keep implementations separate. It also
  works for collections without a Mongoose model.
- **Types.** The planner sees plain JSON (ObjectId -> hex string, Date -> ISO string). Writes never
  use converted values: the adapter loads the raw document, checks the step's condition, and
  writes with a filter built from the raw values (`{_id, author: <raw>}`), so a document changed
  between check and write is not touched (tested).
- **Revoking access.** RuleKeeper's `remove_principal` only emits a `remove-user` event that the
  Manager does not handle (`RuleKeeperManager/events/EventManager.js` listens only to
  `new-anonymous-entity`). The adapter therefore also deletes the subject's `principals` records.
  **Checked on the running system: this is not enough.** The middleware keeps principals in memory and is
  never told about the deletion, so RuleKeeper keeps allowing the erased user until the manager restarts.
  After a restart it fails with a 500 error instead of "Access Denied" (README.md section 7). In practice the
  user is still locked out: their data is gone and login fails. Data they create during the erasure is
  caught by planning again (verification b). The revoke step should therefore be read as best effort; the
  verification is what guarantees completeness.
- One database: BreezeBlogs and RuleKeeper both use `auth_demo`.

## 4. Tests

| Design point | Test (`test/executor.test.js` unless noted) |
|---|---|
| Revoke before any write; journal removed; receipt has no personal data | `revokes access before any write ...` |
| Conditional steps | a comment re-attributed after planning is skipped and reported, not deleted |
| Data created during the erasure | caught by planning again; subject row kept; a second run finishes it |
| Crash and resume | the fake database fails on write 5; the same request id resumes and passes |
| Verification works | a database that does not really delete (missed), or deletes too much (over-deleted) |
| MongoDB types (fake driver, `test/mongo.test.js`) | full erasure with ObjectId references; a change between check and write is caught by the raw-value filter |
| Real MongoDB (runs with `MONGO_URL` set) | full erasure in a scratch database `erasure_test_<pid>`, dropped afterwards |

Plan-level tests: `test/breezeblogs.test.js` (every ownership relation, accesses + on-delete,
accessed-by vs joint ownership, sequential erasure, the `expected/` snapshots) and
`test/engine.test.js` (ill-formed annotations are rejected; warnings; planning does not modify its input).
On the running system (MongoDB + RuleKeeper), an erasure was run by hand: see section 3a and README.md.

## 5. Limitations

- **One kind of data subject.** Only one `data-subject` collection is supported, so advertisers
  cannot be erased as people in their own right.
- **No data export.** GDPR Art. 15 (access requests) is not implemented; `ACCESSED_BY`, whose main
  use in K9db is export, is used here for erasure only.
- **Free text is not inspected.** Anonymizing clears the annotated fields only: a message kept for bob
  with `sender: null` still contains alice's name if she wrote it in the text.
- **List fields are cleared as a whole.** Anonymizing a field that holds several people (e.g. several
  mentions) would also remove the others; the example uses one mention per post.
- **No transactions.** Instead of a MongoDB transaction we rely on the deletion order, the journal,
  idempotent steps and verification (section 3). A crash leaves a partial erasure until it is resumed.
- **Revoking access in RuleKeeper is best effort** (section 3a): completeness comes from verification.
- **Over-deletion check may report false alarms.** A document that another user deletes during the
  erasure also counts as "disappeared without a delete step".
- **The example is extended.** The real BreezeBlogs schema is flat (posts have no author; no comments,
  messages or groups). The extra collections exist only in the example data
  ([examples/breezeblogs/README.md](examples/breezeblogs/README.md)).
- **Expected warning.** A newsletter subscriber without an account produces an "unresolved reference"
  warning: their row cannot be linked to a user, so it is never erased with one.
