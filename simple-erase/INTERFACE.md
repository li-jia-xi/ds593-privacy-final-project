# Ownership rules in the manifest (interface between parser and deletion)

## 1. Who does what

Brian's parser reads the GDPR manifest and writes the ownership rules to a JSON file. Jiaxi's deletion code reads that JSON file, builds an ownership graph, and deletes a user's data by walking the graph.
```
manifest --(Brian's parser)--> rules JSON --(Jiaxi's code)--> graph --> deletion
```

## 2. New lines in the manifest

To be added to `gdpr_manifest_ideal.txt` (BreezeBlogs):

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

- `accesses(<item> <field>, <other> <field>)`: the item reads another item's data but does not own it, so deletion never follows an `accesses` edge.
BreezeBlogs does not use it. TODO: confirm the format.

## 3. Rules

- One rule per line.
- If an `owned-by` line has no `on-delete`, the default is `delete`.
- Every `on-delete` must match an existing `owned-by` line (same item and field).
- These lines go at the end of the manifest. The original parser stops at the first line it doesn't recognize, so putting them last lets it read everything before them.
- The data subject's own record needs no `on-delete`. It is always deleted, and always last.

## 4. What the parser outputs (JSON file)

Full example for BreezeBlogs. Names are already the real collection and field names in the database, not the manifest names.

```json
{
  "dataSubject": { "collection": "users", "field": "username" },
  "rules": [
    {
      "collection": "blogposts",
      "field": "author",
      "ownedBy": { "collection": "users", "field": "username" },
      "onDelete": "anonymize"
    }
  ],
  "accesses": []
}
```

- Each `owned-by` line becomes one object in `rules`. `onDelete` is always present (the parser fills in `delete` when the manifest has none).
- `accesses` lines go in a separate list, because deletion never follows them.
BreezeBlogs has none, so the list is empty.

## 5. Questions for Brian
- Is this division of labor okay (parser outputs JSON, deletion code reads it)?
- Can the parser translate manifest names to real collection and field names
  (using `map-data`)?
- Is one JSON file okay as the output? What should it be called, and where should it go?