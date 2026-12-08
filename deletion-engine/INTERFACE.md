# Ownership rules in the manifest (interface between parser and deletion)

## 1. Components

The parser (`deletion-parser/parser.py`) reads the GDPR manifest and writes the ownership rules to `deletion-parser/data-items.txt`. The deletion script (`deletion-engine/erase.js`) reads that file and deletes or anonymizes a user's data.
```
manifest --(parser.py)--> data-items.txt --(erase.js)--> deletion
```
erase.js only handles one level of ownership: every `owned-by` must point directly to the data subject. If an `ownedBy` points to anything else (for example, comments owned by blogposts), erase.js stops before deleting anything.

## 2. New lines in the manifest

Added to `gdpr_manifest_ideal.txt` (BreezeBlogs):

```
data-subject(user username)
owned-by(blogposts author, user username)
on-delete(blogposts author, anonymize)
```
Each data reference is written as `<item> <field>`, the same style as the rest of the manifest.

- `data-subject(<item> <field>)`: the root of the graph. It names the data-item that holds the person to be erased, and the field that identifies them. e.g., the person is in `user`, identified by `username`.
- `owned-by(<item> <field>, <owner> <field>)`: the left side belongs to the right side. e.g., a document in `blogposts` belongs to the `user` whose `username` equals its `author`. The `owner` is not necessarily a user.
- `on-delete(<item> <field>, delete | anonymize)`: what to do with the left side of an `owned-by` line when its owner is erased. `delete` removes the document; `anonymize` keeps the document but removes the owner field (`$unset`). Whoever writes the manifest chooses which one fits their app, e.g., keeping blog posts but removing the author.

### Only for the small example

```
accesses(newsletter email, user email)
```

- `accesses(<item> <field>, <other> <field>)`: the item reads another item's data but does not own it, so deletion never follows an `accesses` edge.(not supported by code yet)

## 3. Rules

- One rule per line.
- If an `owned-by` line has no `on-delete`, the default is `delete`.
- Every `on-delete` must come after its `owned-by` line (same item and field). Reading `owned-by` sets `onDelete` to `delete`, so an `on-delete` written before it is silently overwritten.
- These lines go at the end of the manifest. The parser skips lines it doesn't recognize, so it does not stop early; but these lines refer to data items defined earlier in the manifest, and a data item that is not defined yet causes a `KeyError`.
- The data subject's own record needs no `on-delete`. It is always deleted, and always last.


## 4. What the parser outputs (data-items.txt)

Actual output for BreezeBlogs (one JSON object per line):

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

## 5. What erase.js adds by itself

- `principals` and `entities`: RuleKeeper's own tables, so they are not in the manifest. erase.js always deletes the user's documents in them (fields `principal` and `entity`).
- If a line has `ownedBy` but no `onDelete`, erase.js deletes the documents (same as `delete`). This does not happen with the current parser, which always writes `onDelete`; it is a safeguard in case the file is written by hand or by another tool.
- The data subject's own record (e.g., the user in `users`) is deleted last, after all owned data.
