# RuleKeeper

RuleKeeper checks, at development time and on every request, that a Node.js web application handles personal data the way its privacy policy says it does.

You describe your policy in a small GDPR manifest: what personal data you hold, why you hold it, and which endpoints may touch it. RuleKeeper then does two things:

- **Before deployment**, static analysis compares your code with the manifest.
- **At runtime**, middleware intercepts Express requests and Mongoose queries, and blocks anything the policy doesn't allow.

The target stack is MERN (MongoDB, Express, React, Node.js).

> [!WARNING]
> **This is a research prototype, not a production compliance product.** It has hard-coded development settings and several known bugs, and part of the consent flow doesn't work (see [Known limitations](#known-limitations)). Using it does not by itself make an application GDPR compliant.

**New here?** Read [How it works](#how-it-works), try the [five-minute demo](#try-it-in-five-minutes), then follow **[TUTORIAL.md](TUTORIAL.md)** to add RuleKeeper to an existing application.

## How it works

```mermaid
flowchart TB
    subgraph offline["Offline: development time"]
        M["GDPR manifest<br/>(DSL text file)"] --> P["Parser"]
        P --> C["Policy JSON"]
        P --> V["Declared data per operation"]
        S["Your app as one JS file"] --> A["Static analysis engine<br/>(graph + Neo4j queries)"]
        A --> F["Actual data per operation"]
        V --> D{"Do they match?"}
        F --> D
    end

    subgraph runtime["Runtime"]
        MG["RuleKeeper Manager<br/>compiles Rego to WebAssembly<br/>holds principals, entities, consents"]
        DB[("Manager MongoDB")]
        subgraph app["Your Express app"]
            MW["RuleKeeper Middleware<br/>Express + Mongoose hooks"]
        end
        ADB[("App MongoDB")]
        DB --> MG
        MG -- "policies + data (socket.io over TLS)" --> MW
        MW --> ADB
    end

    C --> MG
```

For each request, the middleware applies these checks in order:

| # | Check | Question it answers | When it runs |
|---|-------|---------------------|--------------|
| 1 | Consent cookie | Does this data subject's `rulekeeper` cookie cover the operation's purpose? | Express middleware |
| 2 | Access control | May this user's role call this endpoint? | Express middleware |
| 3 | Data ownership | Who owns the data? On `save`/`remove`, is a data subject touching only their own record? | Mongoose hooks |
| 4 | Data transfer | Is the access lawful? See below. | Before writes, after reads |

The data transfer check evaluates three GDPR principles, defined in `RuleKeeper Manager/policies/rego/rules/`:

- **Data minimization:** the operation touches no personal data beyond the maximum set for its purpose.
- **Purpose limitation:** the data was collected for the operation's purpose.
- **Lawfulness of processing:** where the purpose's lawful basis is `consent` or `contract`, the data subjects have consented.

A denied request gets an HTTP `404`, not a `403`.

## Repository layout

| Path | What it is | Language |
|------|------------|----------|
| `Parser/` | Turns the manifest into JSON | TypeScript |
| `RuleKeeper Manager/` | HTTPS and socket.io service. Compiles policies with OPA, stores principals and consents, and serves the consent banner | Node.js, Rego |
| `RuleKeeper Middleware/` | Library you `require` from your app | Node.js |
| `Static Analysis Engine/parser/` | Builds a code property graph from one JavaScript file | Node.js |
| `Static Analysis Engine/neo4j-custom/` | Docker environment that loads the graph into Neo4j | Shell, Docker |
| `Static Analysis Engine/queries/` | Queries that extract the data each endpoint touches | Python |
| `Use Cases/` | Applications wired up to RuleKeeper: `webus`, `leb`, `blog-app`, `amazona`, `habitica` | Node.js |
| `Usability Tests/` | User-study guide, Vagrant VM, and an encrypted archive with a working offline pipeline | Mixed |

`Usability Tests/Guide.pdf` is the best original description of the manifest and the offline workflow. The archive's password is in `Usability Tests/Vagrantfile`.

## Requirements

| Tool | Needed for | Version notes |
|------|-----------|---------------|
| Linux, or WSL2 on Windows | Everything | The Manager's shell commands assume a Unix shell. Clone inside Linux so scripts keep LF line endings |
| Node.js | Everything | The usability VM used Node 14. No version is pinned |
| [OPA](https://www.openpolicyagent.org/) | Manager | **Use a version below 1.0.** 0.40.0 and 0.70.0 compile the policies; 1.4.2 rejects them because the Rego lacks the `if` keyword |
| MongoDB | Manager and your app | Two databases |
| Docker, Python 3, `neo4j` Python driver | Static analysis only | The image uses Neo4j 4.2.1 |

## Try it in five minutes

This demo needs only Node.js and OPA. It parses a manifest and asks the policy two questions, with no database or application.

```bash
git clone https://github.com/mafsbaptista/rulekeeper.git
cd rulekeeper/Parser
npm install
mkdir -p inputs outputs

cat > inputs/demo.txt <<'EOF'
data-item(customer email)
personal-data-item(customer email)
purpose(order fulfilment)
collected-for(customer email, [order fulfilment])
max-personal-data(order fulfilment, [customer email])
lawfulness-base(order fulfilment, consent)
map-data(customer email, orders, email)
operation(place order)
map-operation(place order, POST /orders)
executed-for(place order, order fulfilment)
EOF

npm start -- -i demo.txt
```

Next, reshape the output into what the policies read and add one user. The file name `/tmp/demo-policy.json` is only an example.

```bash
node -e '
const m = JSON.parse(require("fs").readFileSync("outputs/demo.txt"));
const loc = {};
for (const { data, table, column } of m["data-location"]) (loc[table] ??= {})[column] = { data };
require("fs").writeFileSync("/tmp/demo-policy.json", JSON.stringify({
  ...m, maximum_data: m["maximum-data"], data_location: loc,
  principals: { alice: { role: "customer", entity: "alice" } },
  entities: { alice: { roles: ["Data Subject"] } },
  consents: { alice: { purposes: ["order fulfilment"] } },
}));'

cd "../RuleKeeper Manager/policies/rego"
echo '{"principal":"alice","operation":"POST /orders","table":"orders","data":["email"]}' > /tmp/in.json
opa eval -d policies/rulekeeper.rego -d rules -d utils -d /tmp/demo-policy.json \
  -i /tmp/in.json -f raw 'data.rulekeeper.allow'    # true: alice consented
```

Now pretend Alice withdrew her consent:

```bash
sed -i 's/"purposes":\["order fulfilment"\]}}/"purposes":[]}}/' /tmp/demo-policy.json
opa eval -d policies/rulekeeper.rego -d rules -d utils -d /tmp/demo-policy.json \
  -i /tmp/in.json -f raw 'data.rulekeeper.allow'    # false: no consent, no access
```

## Manifest reference

A manifest is a text file of rules. Rule keywords must be followed directly by `(`.

| Rule | Meaning | Used by |
|------|---------|---------|
| `data-item(<item>)` | Names a piece of data | Reference only |
| `personal-data-item(<item>)` | Marks an item as personal data | Runtime |
| `map-data(<item>, <collection>, <field>)` | Says where an item is stored. Nested fields use dots | Runtime, analysis |
| `data-ownership(<collection>, <field>)` | Marks a collection as personal, and which field identifies its owner | Runtime |
| `purpose(<purpose>)` | Names a processing purpose | Reference only |
| `collected-for(<item>, [<purposes>])` | Purposes an item was collected for | Runtime |
| `collected-for-new(<purpose>, [<items>])` | The same relation, grouped by purpose | Analysis |
| `max-personal-data(<purpose>, [<items>])` | Most data a purpose may touch | Runtime |
| `lawfulness-base(<purpose>, <base>)` | Lawful basis. `consent` and `contract` require recorded consent; any other value skips the consent check | Runtime |
| `operation(<operation>)` | Names an operation | Reference only |
| `map-operation(<operation>, <METHOD> <path>)` | Ties an operation to a route, such as `GET /orders/:id` | Runtime, analysis |
| `executed-for(<operation>, <purpose>)` | The operation's purpose | Runtime, analysis |
| `role-operations(<role>, [<operations>])` | Operations a role may call. The role `all` means anyone, including anonymous users | Runtime |

`rbac-role`, `principal`, `entity`, `gdpr-roles`, `principal-represents` and `purpose-consent` also parse, but the runtime ignores them. It reads users and consents from the Manager's MongoDB instead.

> [!IMPORTANT]
> - **There are two manifest dialects.** In this repo's `Parser/`, `collected-for` takes `(<item>, [<purposes>])`. `Guide.pdf` and the archive use `collected-for(<purpose>, [<items>])`, which is `collected-for-new` here.
> - **An unknown rule silently ends parsing.** The parser prints `Error parsing rule ...`, then writes output containing only the rules before it. This includes comments, because the DSL has no comment syntax.

## Middleware API

```js
const rulekeeper = require('../rulekeeper/RuleKeeper Middleware');
const { sessionManagement } = require('../rulekeeper/RuleKeeper Middleware/api');
```

| Call | Purpose |
|------|---------|
| `rulekeeper.init(mongoose)` | Installs the Mongoose hooks and connects to the Manager. **Call it before loading your models** |
| `rulekeeper.addContext(app)` | Adds the context, cookie, and access-control middleware. **Call it after authentication and before your routes** |
| `sessionManagement.initSession(res, username)` | Tells RuleKeeper who the user is. Call it from your authentication middleware |
| `rulekeeper.markAsInternalQuery()` | Intended to exempt the current request's queries from policy checks. It sets `rulekeeper.isInternalQuery`, but the hooks read `isInternalQuery`, so test it before relying on it |
| `rulekeeper.measureRequestTime(app)` | Appends timings to `results/benchmark.csv` |

`addMongooseMiddleware`, `initRuleKeeper`, `addContextMiddleware`, `contextMiddlewareHandler` and `accessControlMiddlewareHandler` are lower-level versions for apps that need finer control over ordering, as `Use Cases/habitica` does.

`api.userManagement` also exports `new_user`, `change_role`, `change_entity` and `remove_principal`, but **these currently have no effect**, because the Manager has no handlers for the events they send.

## Configuration

**Manager:** copy `.env.example` to `.env`.

| Variable | Default | Meaning |
|----------|---------|---------|
| `DATABASE` | `mongodb://localhost:27017/rulekeeper_db` | Manager database |
| `REGO_DIR`, `REGO_RULES_DIR`, `REGO_UTILS_DIR` | `policies/rego/...` | Policy sources |
| `WASM_DIR` | `policies/wasm` | Compiled policies. Must already exist |
| `DATA_DIR`, `DATA_FILE` | `policies/data`, `policies/data/data.json` | Generated user data |
| `PRIVACY_POLICY_FILE` | `policies/data/privacy_policy.json` | Your policy. **You must create this file** |
| `PORT` | `3031` | HTTPS port |

**Your app:** set `SERVER_URL=https://localhost:3031` in its `.env`. The file is read relative to the directory you start the app from.

**Files the repo doesn't include:**

| Path | Contents |
|------|----------|
| `RuleKeeper Manager/utils/server.key`, `utils/server.cert` | TLS key pair |
| `RuleKeeper Middleware/config/server.cert` | Copy of the certificate |
| `RuleKeeper Manager/policies/wasm/`, `policies/data/` | Empty directories to start with |
| `RuleKeeper Middleware/pep/policies/` | Empty directory to start with |
| `results/` in your app's working directory | Empty directory; the middleware fails on load without it |

Without these, the components crash on startup. [TUTORIAL.md](TUTORIAL.md) creates each one. To see middleware logs, run your app with `DEBUG='RULEKEEPER*'`.

## Known limitations

**Enforcement gaps**

- Query reads and updates don't enforce ownership. A data subject with consent can read another subject's data. Only `save` and `remove` compare the record's owner with the caller.
- A collection with no `data-ownership` rule skips the data checks entirely, and any field with no `map-data` rule is invisible to the policy.
- Anything outside the Mongoose hooks is unprotected, including raw driver calls, and `aggregate`, `insertMany` and `bulkWrite`.
- If a read returns several documents, only the first document's fields are checked.
- The `rulekeeper` cookie is unsigned Base64, so a client can edit it. It only gates the banner; consent is enforced from the Manager's data.

**Consent and user management**

- The consent banner doesn't work end to end. It records consent against a cookie rather than a data subject, and the Manager then throws while updating `data.json`. Consents need to be seeded (see the tutorial).
- Anonymous users never reach the banner, so any personal-data operation that needs consent is denied for them.
- Adding a user requires a database insert and a Manager restart.
- A logged-in user who isn't in the Manager's data causes an error on every request.

**Development-only settings**

- `https://localhost:3031` is hard-coded in the CORS setup and the compiled banner.
- The middleware connects with `rejectUnauthorized: false`, and the consent cookie's domain is fixed to `localhost`.

**Routing**

- A fixed route called with a query string, such as `/items?page=2`, doesn't match its route. It is treated as `GET null` and denied. Routes with a `:param` are not affected.
- A trailing slash that isn't in the route is also denied.

**Static analysis**

- It reads **one file** with a limited JavaScript subset. `async`/`await`, template literals, and object spread all fail with an error, and the tool produces an empty graph. `class`, `for`, `for...of` and `try` parse, but their bodies appear to be dropped.
- It sees route paths as written, so a mount prefix from `app.use('/api', router)` is invisible.
- `Static Analysis Engine/neo4j-custom/run_neo4j.sh` is broken in this repo: `$NEO4J_CONTAINER` is split across two lines. Use the copy in the usability archive.
- The archive's manifest diff can miss problems: it effectively checks only an operation's last column, and it skips operations missing from the manifest. The tutorial includes a stricter comparison script.

**Stale code**

- `Use Cases/leb` calls `userManagement.addPrincipal`, which doesn't exist.
- `Use Cases/habitica` calls `initRuleKeeper(app)`, which ignores its argument.
- `RuleKeeper Manager/api/dpo_policy.js` isn't routed.
- `Parser/bin/www` refers to an `app` file that doesn't exist.

## Publication

M. Ferreira, T. Brito, J. Fragoso Santos, and N. Santos, "RuleKeeper: GDPR-Aware Personal Data Compliance for Web Frameworks," *2023 IEEE Symposium on Security and Privacy (SP)*. DOI: [10.1109/SP46215.2023.10179395](https://doi.org/10.1109/SP46215.2023.10179395).

## License

The repository root has no license file. Check with the authors before reusing the code.
