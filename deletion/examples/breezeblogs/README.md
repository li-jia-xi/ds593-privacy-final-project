# BreezeBlogs example

The ownership annotations for BreezeBlogs and a small synthetic snapshot that exercises every
ownership case. How to run the module: [../../README.md](../../README.md). Why it works this way:
[../../DESIGN.md](../../DESIGN.md).

| File | What it is |
|---|---|
| `annotations.txt` | **Input** to the deletion module: one rule per line, says who owns what. Read by `index.js`. |
| `data.json` | Small made-up test data: 3 users (alice, bob, carol), a few documents per collection. Used by the tests, the demo and `plan:breezeblogs`. |
| `expected/after-alice.json` | The data after step 1 (erase alice), same layout as `data.json`. |
| `expected/after-alice-then-carol.json` | The data after step 2 (then erase carol). |
| `demo-sequence.js` | Demo (not a test), in memory on `data.json`: **1)** erase alice, **2)** erase carol. Prints the group collections after each step. |

```sh
npm run graph:breezeblogs   # the ownership graph built from annotations.txt
npm run plan:breezeblogs    # what erasing alice would do, with a reason per document (changes nothing)
npm run demo:breezeblogs    # erase alice, then carol
npm run expected:breezeblogs  # regenerate the two files in expected/
```

## 1. Collections and rules

**Existing** collections are in the real app (`../../../breezeblogs_rulekeeper/`). **NEW** ones exist only in
`data.json`: the real schema is flat (posts have no author; no comments, messages or groups), so we added them to
show every K9db ownership relation.

| Collection | Existing / NEW | Rule(s) | Ownership (K9db term) |
|---|---|---|---|
| `users` | existing | `data-subject(users, username)` | is the data subject (DATA_SUBJECT) |
| `blogposts` | existing (fields `author` and `mentioned` are NEW) | `owned-by(blogposts, author, users.username)` + `accessed-by(blogposts, mentioned, users.username)` + `on-delete(.., mentioned, anon, [..])` | → `users`, direct (OWNED_BY); ⇠ the mentioned user may access it, not owned (ACCESSED_BY) |
| `principals`, `entities` | existing (RuleKeeper) | `data-ownership(..)` | → `users`, direct (field holds the username) |
| `consents` | existing (RuleKeeper) | `data-ownership(..)` + `on-delete(.., retain)` | → `users`, direct |
| `advertisers` | existing | none | owned by nobody |
| `newsletters` | NEW | `owned-by(newsletters, email, users.email)` | → `users`, direct, matched by email (OWNED_BY) |
| `comments` | NEW | `owned-by(.., author, ..)` + `accesses(.., post_id, blogposts)` + `on-delete(.., post_id, delete)` | → `users`, direct (OWNED_BY); ⇢ `blogposts`, shared, not owned (ACCESSES) |
| `messages` | NEW | `owned-by` on `sender` and `receiver` + `on-delete(.., anon, [..])` | → `users` twice: joint (two OWNED_BY) |
| `memberships` | NEW | `owned-by(memberships, user, users.username)` | → `users`, direct (OWNED_BY) |
| `interest_groups` | NEW | `owns(memberships, group, interest_groups)` | → `memberships` → `users`: owned by all members (OWNS) |
| `group_posts` | NEW | `owned-by(.., group, interest_groups)` + `owned-by(.., author, ..)` + `on-delete(.., author, anon, [author])` | → `interest_groups` → `memberships` → `users`, indirect; and → `users`, direct: joint |
| `ad_impressions` | NEW | `owned-by(.., user, ..)` + `on-delete(.., user, anon, [user])` | → `users`, direct (OWNED_BY) |

`A → B` means "A is owned by the owner of B"; `⇢` means "A uses B, does not own it"; `⇠` means "the person
referenced may access A, does not own it". What happens on erasure (delete, anonymize, retain) is set by the
`on-delete` rules, not by the ownership. `blogposts.mentioned` and `messages` show the difference between
access and joint ownership: a post belongs only to its author, a message to both sides.

What each rule does on erasure: [../../README.md](../../README.md) section 5 and [DESIGN.md](../../DESIGN.md) section 2.
Section 2 below shows it on concrete data.

## 2. Example: erase alice, then carol

Everything here runs in memory on JSON files; no database is involved.

| | Where |
|---|---|
| Starting data | [`data.json`](data.json) |
| Step 1: erase alice | `node cli.js apply examples/breezeblogs/annotations.txt examples/breezeblogs/data.json alice` |
| Result of step 1 | [`expected/after-alice.json`](expected/after-alice.json) |
| Step 2: erase carol (input: result of step 1) | `node cli.js apply examples/breezeblogs/annotations.txt examples/breezeblogs/expected/after-alice.json carol` |
| Result of step 2 | [`expected/after-alice-then-carol.json`](expected/after-alice-then-carol.json) |

Run the commands from `deletion/`. The result files use the same layout as `data.json` (one document per line),
so `diff data.json expected/after-alice.json` (in this folder) shows exactly what step 1 changed. A test
(`test/breezeblogs.test.js`) checks that the files still match what the code produces; after an intended change,
regenerate them with `npm run expected:breezeblogs`.

Data of other users is never changed, except where the rules ask for it: comments under a deleted post, the
erased user's side of a shared document, and mentions of the erased user.

### Starting data

| Who | What they have in `data.json` |
|---|---|
| alice | user u1; post p1 (mentions bob); newsletter subscription n1 (stored as `Alice@Example.com`); comments c2 (on bob's post p2) and c3 (on her own post p1); messages m1 (to bob) and m2 (from bob); member of group g1 (with carol) and of group g2 (alone); group posts gp1 (in g1) and gp3 (in g2); ad impression ai1; RuleKeeper records pr1, e1 and consent k1 |
| bob | user u2; post p2 (**mentions alice**); comment c1 **on alice's post p1**; message m3 (to carol); ad impression ai2; RuleKeeper records pr2, e2, k2 |
| carol | user u3; member of g1; group post gp2 (in g1) |
| nobody | post p3 (no author); newsletter n2 (email with no account); advertiser a1 |

### Step 1: erase alice (12 delete, 5 anonymize, 16 retain) → `expected/after-alice.json`

- **Her own data is deleted:** her user row (last), posts (p1, although it mentions bob: being mentioned gives
  no ownership), newsletter subscription (n1, matched despite the
  different case), comments (c2, c3), memberships (ms1, ms3), RuleKeeper records (pr1, e1).
- **Other people's comments under her deleted posts are deleted too** (bob's c1 under p1).
- **A group where she was the only member is deleted, with all its posts** (g2, gp3).
- **A group that still has other members is kept;** her posts in it stay with `author: null` (g1, gp1).
- **Documents shared with another person are kept for that person,** with her side set to `null` (messages m1, m2).
- **Posts by others that mention her are kept,** with `mentioned: null` (bob's p2).
- **Records kept for another purpose lose her name** (ad impression ai1, kept for billing).
- **Kept unchanged:** her consent record (k1, proof of consent), all other data of other users, data owned by nobody
  (p3, n2, a1).

### Step 2: erase carol → `expected/after-alice-then-carol.json`

- **The last member leaves, so the group is deleted with all its posts** (g1, gp2), including alice's post gp1
  that was anonymized in step 1.
- Her user row and membership (u3, ms2) are deleted; message m3 is kept for bob with `receiver: null`.

Expected warning: newsletter `n2` belongs to an email with no account (`stranger@example.com`), so the planner
reports an unresolved reference.

## 3. Not shown in this example

These cases are supported but not part of `data.json`; they are tested instead.

| Case | Where it is tested |
|---|---|
| `on-delete(.., unlink)`: keep a comment under a deleted post, set `post_id` to null | `test/breezeblogs.test.js` (rule swapped in the test) |
| `on-delete(.., retain)` on `accessed-by`: keep the mention, the reference dangles | `test/breezeblogs.test.js` |
| A jointly owned message deleted after both sides are erased | same logic as a group losing its last member (section 2, step 2) |
| Ill-formed annotations (cycles, no path to a data subject, wrong `on-delete`) | `test/engine.test.js` |
