# Manifest rules and data-items.txt format

This file is the interface between the parser and the deletion engine: which rules the manifest can have, and what the parser writes to `data-items.txt`.

## 1. Components

The parser (`deletion-parser/parser.py`) reads the GDPR manifest and writes the ownership rules to `deletion-parser/data-items.txt`. Two scripts in `deletion-engine` read that file:
```
manifest --(parser.py)--> data-items.txt --(erase.js)--> delete / anonymize a user's data
                                         --(graph.js)--> ownership graph + check
```
- `erase.js` only handles one level of ownership: every `owned-by` must point directly to the data subject. If an `ownedBy` points to anything else (e.g., list items owned by reading lists), erase.js stops before deleting anything.
- `graph.js` handles several levels, but it only builds and checks the graph. It does not delete anything.

## 2. New lines in the manifest

Added to `gdpr_manifest_ideal.txt` (BreezeBlogs):

```
data-subject(user username)
owned-by(blogposts author, user username)
on-delete(blogposts author, anonymize)
```
Each data reference is written as `<item> <field>`, the same style as the rest of the manifest.

- `data-subject(<item> <field>)`: the root of the graph. It names the data item that holds the person to be erased, and the field that identifies them. e.g., the person is in `user`, identified by `username`.
- `owned-by(<item> <field>, <owner> <field>)`: the left side belongs to the right side. e.g., a document in `blogposts` belongs to the `user` whose `username` equals its `author`. The owner is not necessarily a user.
- `on-delete(<item> <field>, delete | anonymize)`: what to do with the left side of an `owned-by` line when its owner is erased. `delete` removes the document; `anonymize` keeps the document but removes the owner field (`$unset`). Whoever writes the manifest chooses which one fits their app, e.g., keeping blogposts but removing the author.

### Rules only supported by graph.js

`owns`, `accesses` and `accessed-by` come from K9db. Only graph.js supports them: the parser does not write them to `data-items.txt`, and erase.js ignores them. The manifests in [examples](examples/README.md) use them, with a hand-written `data-items.txt`.

```
owns(groupmembers group_id, groups id)
accesses(comments blogpost_id, blogposts id)
accessed-by(sharedposts shared_with, user username)
```

- `owns(<item> <field>, <other> <field>)`: the left side points to the right side, but the right side belongs to the left side. e.g., a group belongs to its members, although the reference is in `groupmembers`.
- `accesses(<item> <field>, <other> <field>)`: the left side can see the right side, but does not own it. e.g., a comment points to a blogpost.
- `accessed-by(<item> <field>, <other> <field>)`: the right side can see the left side, but does not own it. e.g., a shared post can be seen by the user it is shared with.

Deletion never follows `accesses` or `accessed-by`.

## 3. Writing rules

- One rule per line.
- Every non-empty line must have exactly one pair of brackets. Otherwise the parser stops with a `ValueError`.
- These lines go at the end of the manifest, after the `data-item` and `map-data` lines. They refer to data items defined earlier, and a data item that is not defined yet causes a `KeyError`.
- The parser skips rules it does not recognize and records them in `quarantine.txt`.
- If an `owned-by` line has no `on-delete`, the default is `delete`.
- Every `on-delete` must come after its `owned-by` line (same item and field). Reading `owned-by` sets `onDelete` to `delete`, so an `on-delete` written before it is silently overwritten.
- In the examples, an `on-delete` can also follow an `owns` line. graph.js only shows it on the edge.
- The data subject's own record needs no `on-delete` (see section 5).

## 4. Format of data-items.txt

Parser output for BreezeBlogs (one JSON object per line):

```
{"dataItem": "user username", "dataSubject": 1, "mapping": ["users", "username"]}
{"dataItem": "blogposts author", "dataSubject": 0, "mapping": ["blogposts", "author"], "ownedBy": "user username", "onDelete": "anonymize"}
```

Meaning of each key:
- `dataItem`: the name of this data in the manifest, written as `<item> <field>`. Other lines use it to point to this one (see `ownedBy`).
- `dataSubject`: `1` if this is the data subject (the person to be erased), `0` otherwise. There should be exactly one line with `1`.
- `mapping`: where the data is stored in MongoDB, as `[collection, field]`. e.g., the item `user` is stored in the collection `users`.
- `ownedBy`: the `dataItem` of the owner. Only lines with an `owned-by` rule have it.
- `onDelete`: `delete` or `anonymize`. Every line with `ownedBy` has it: the parser sets it to `delete` when it reads `owned-by`, and an `on-delete` line can change it.

Only in the hand-written files of the examples (read by graph.js):
- `owns` / `accesses` / `accessedBy`: the `dataItem` on the right side of the `owns` / `accesses` / `accessed-by` rule. A line has at most one of `ownedBy`, `owns`, `accesses` and `accessedBy`. A line with `owns` can also have `onDelete`.
- A line without any of these four keys is only the target of other lines (e.g., `groups id`). The parser does not output such lines, except for the data subject.

## 5. What erase.js does by itself

- `principals` and `entities`: RuleKeeper's own tables, so they are not in the manifest. erase.js always deletes the user's documents in them (fields `principal` and `entity`).
- If a line has `ownedBy`, but its `onDelete` is missing or is not `delete` / `anonymize` (e.g., a typo), erase.js prints `Unsupported onDelete` and stops. Nothing is deleted.
- The data subject's own record (e.g., the user in `users`) is deleted last, after all owned data.