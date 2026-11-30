# Notes for the team (deletion module)

Temporary file: things in Jiaxi's deletion work that need your input or action. The easiest way to
answer is a comment in the pull request (e.g. "all OK except consent: prefer delete"); or edit this file and tick the box. Once everything is settled, this file is deleted; the other documents already describe
the current design.

- How to run the module: [README.md](README.md). Why it is designed this way: [DESIGN.md](DESIGN.md).
- The example, collection by collection: [examples/breezeblogs/README.md](examples/breezeblogs/README.md).
- Status: 18 tests pass, including one against real MongoDB; also checked in a Linux container.

## 1. Design choices to confirm (everyone)

Each row is what the code does **now**. If you agree, tick it; if not, say which alternative you prefer.

| | Choice | What we do now | Why | Alternative |
|---|---|---|---|---|
| [ ] | Where the annotations live | A separate file next to the manifest (`examples/breezeblogs/annotations.txt`), same `rule(args)` syntax | RuleKeeper's manifest parser stops at the first rule it does not know | Put them in `gdpr_manifest.txt` and teach RuleKeeper's parser to skip them |
| [x] | Real app vs. example | **Decided (Nov 29).** Real app as is; every ownership case on the example data | Adding `author` means setting up RuleKeeper again: not worth it | — |
| [ ] | Other people's comments under a deleted post | Deleted with the post; the plan names the real owner (bob) | Most platforms do this; a comment without its post has no context | `unlink`: keep the comment, set `post_id` to null (one-word change) |
| [ ] | Messages | Jointly owned: erasing the sender keeps the message for the receiver, sender set to null | Like most chat apps | `accessed-by` on the receiver: the message belongs to the sender only and is deleted with them |
| [ ] | Consent records | Kept, including the username | Proof that consent was given (GDPR Art. 7(1)) | Delete them like `principals` and `entities` |
| [ ] | Interest groups | New `interest_groups` + `memberships` collections | A group must be its own document to be owned by its members (K9db OWNS) | Reuse `users.interests` (then groups cannot be modeled) |
| [ ] | Advertisers | Not erased with a user | One kind of data subject only | Support a second data-subject collection (more work) |
| [ ] | How the executor writes to MongoDB | MongoDB driver directly, not RuleKeeper's Mongoose hooks | Erasure is a system operation (it deletes bob's comment, which alice may not); no dependence on RuleKeeper internals | Go through RuleKeeper's hooks |
| [ ] | Revoking the user's access | Delete their `principals` record directly | RuleKeeper's `remove_principal` does nothing (see 2.3) | Fix RuleKeeper first (2.3) |
| [ ] | How the erasure is started in the demo | Command line: `node erase-mongo.js <username>` | Works now, no app change | An endpoint in `app.js`, e.g. `POST /erase-me` (about 10 lines, README section 3) |
| [ ] | Split | Jiaxi: annotations, graph, planner, executor, MongoDB adapter (already written) | Ivan's split has Jiaxi on annotation format + graph builder | Hand the executor / adapter / endpoint to someone else |
| [ ] | CI | None yet | | A small GitHub Actions workflow running `deletion/` tests on Windows, macOS and Linux |
| [ ] | Dates | Code working by Dec 5; presentation Dec 8-10; report Dec 11 | | |

## 2. Brian: issues in the BreezeBlogs / RuleKeeper files

We did not change any of these files; we worked around each issue.

- [ ] **2.1 `Dockerfile_breezeblogs` does not build.** It is the baseline without RuleKeeper. It lacks the
  `old-releases.ubuntu.com` sed line that the manager and middleware Dockerfiles already have, so `apt-get`
  returns 404, and a plain `docker compose up --build` fails. Ivan needs this image for the latency
  baseline. Fix: the same one line after `FROM`.
- [ ] **2.2 Seed import fails on Windows.** Git checks out `mongodb_setup/init_db.sh` with CRLF, so `auth_demo`
  stays empty (`$'\r': command not found` in `docker logs`). Fix: a root `.gitattributes` with
  `*.sh text eol=lf`. Mac and Linux are not affected.
- [ ] **2.3 RuleKeeper never removes a user.** The middleware emits `remove-user`, but the manager's
  `EventManager.js` only handles `new-anonymous-entity`. On the running system (section 4): after an erasure,
  RuleKeeper kept allowing the erased user; after a manager restart it crashed with HTTP 500 instead of
  "Access Denied". The user is still locked out in practice (data gone, login fails). A fix in RuleKeeper:
  1. the manager handles `remove-user`: delete the principal and broadcast `update-data` type `principals`;
  2. `DataHelper.getPrincipalContext` returns "unknown principal" instead of throwing.
  Fix it, or report it as a limitation of the prototype?
- [ ] **2.4 `gdpr_manifest.txt` is out of sync (low priority).** It came with the BreezeBlogs code from the
  original authors. RuleKeeper does not read it at runtime: `Dockerfile_manager` copies
  `breezeblogs/privacy_policy.json`, which matches `app.js` and has the role permissions. The `.txt` differs:
  it maps subscribe / unsubscribe to routes that `app.js` does not have, uses `/interests/:username` and
  `/blog-posts/:username` where the app uses `/interests` and `/blog-posts`, and has no role rules. Nothing
  breaks; our module reads the `.txt` only for an optional cross-check. Keep it as is, or update it to match?

## 3. Ivan

- [ ] **Mac check:** run `cd deletion && npm install && npm test` once. You should see 17 passing and
  1 skipped. The skipped one needs `MONGO_URL`.
- [ ] Would you like to own the **end-to-end checks** on the running system as part of the tests and latency
  work? These are: an erased user's requests are rejected (see 2.3), and erasure timing. The command is
  `node erase-mongo.js <username>` (README section 2). A first manual run is in section 4. Restore the data
  afterwards: drop `auth_demo` and re-run the seed import.
- [ ] `examples/breezeblogs/data.json` covers every ownership case; feel free to use it in tests.

## 4. Results so far

| Check | Result |
|---|---|
| Real-MongoDB erasure test (scratch DB) | pass |
| Dry run on real data (`user_13`) | 3 delete, 0 anonymize, 209 retain; warns that posts have no `author` |
| Erasure on the running system (`user_13`, 2026-11-28) | 757 ms end to end, verification passed. Deleted user row + entity (the principal is removed in the revoke step). `user_14` unaffected. |
| Erased user's requests after erasure | Blocked, but **by the app, not by RuleKeeper**: `/interests` and `/blog-posts` return 404 "User not found", and login returns 401. RuleKeeper's access check kept saying **allow** for `user_13` for the whole 60 s. |
| Why RuleKeeper still allows | The middleware keeps principals in memory (`pep/PolicyManager.js`). It is refreshed only by `install-data` on (re)connect, or by `update-data`, which the manager sends for consents and anonymous entities only. Deleting a principal in MongoDB never reaches it: it never expires. |
| After restarting the manager | The middleware gets fresh data, but a request with `user_13`'s old cookie now **crashes**: HTTP 500 `TypeError: Cannot read properties of undefined (reading 'entity')` at `pep/DataHelper.js:20`, instead of a clean "Access Denied". |
| Tests on macOS | (waiting for Ivan) |
