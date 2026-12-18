# Adding RuleKeeper to an existing application

This tutorial takes an existing Express and Mongoose application from no privacy enforcement to one where RuleKeeper blocks requests that break its privacy policy.

It uses a small example shop, TinyShop. Each step tells you what to change for your own application.

**Allow about half a day.** Most of that goes on Step 1 and Step 2, which are about understanding your data. The wiring itself is short.

> [!WARNING]
> RuleKeeper is a research prototype. Use this tutorial for evaluation, coursework, or a staging environment, not production. Some steps work around bugs, and these are marked **Workaround**. RuleKeeper helps you enforce a policy, but it can't tell you whether that policy is legally sound, and it doesn't handle access requests, erasure, or retention.

## What has been tested

These instructions were written from the source code, and the parts below were then run on Linux with Node 22:

| Part | Status |
|------|--------|
| Parser, using the exact TinyShop manifest in this tutorial | Run |
| `manifest-to-policy.js` and `compare-analysis.js` | Run |
| OPA build of both policies, using the Manager's build command | Run with OPA 0.70.0 |
| Every policy decision in the Step 9 table | Run with `opa eval` on the Rego source, not on the compiled WebAssembly |
| Static analysis graph generation, and its syntax limits | Run |
| Manager and Middleware running with MongoDB and a real app | **Not run.** Their steps come from reading the code and the `Use Cases/` apps |
| Neo4j container and Python queries | **Not run** |

The test environment couldn't install the npm dependencies or run MongoDB or Docker. Expect to do some debugging on the untested steps, and use [Troubleshooting](#troubleshooting) when you do.

## Is your application a good fit?

RuleKeeper needs all of these:

- **Express** routes and **Mongoose** models.
- **Authentication** that gives you a stable user ID on each request.
- A **single Node.js app** with one MongoDB connection through Mongoose.

Personal-data routes also need to go through Mongoose calls that trigger hooks: `save`, `create`, `find`, `findOne`, `findById`, `count*`, `distinct`, and `update*`/`findOneAndUpdate`/`replaceOne`.

These cases will be bypassed or will work badly:

| If your app... | Then... |
|----------------|---------|
| Uses `aggregate`, `insertMany`, `bulkWrite`, or the raw driver | Those queries skip policy checks |
| Has anonymous users submitting personal data | Consent-based operations are denied |
| Reads fixed URLs with query strings, like `/items?page=2` | Those requests are denied. See Step 7 |
| Uses a frontend on another origin | RuleKeeper's hard-coded CORS setting gets in the way |

## The example application

TinyShop is a typical small Express app:

```js
// models/order.js
const orderSchema = new mongoose.Schema({
  customer_name: String,
  customer_email: String,
  address: String,
  product: String,
});
module.exports = mongoose.model('orders', orderSchema);

// models/newsletter.js: e_mail
// models/product.js: title, price
```

| Endpoint | Who calls it | What it does |
|----------|--------------|--------------|
| `GET /products` | Anyone | Lists products |
| `POST /orders` | Customers | Creates an order |
| `GET /orders/:id` | Customers, staff | Shows an order |
| `POST /newsletter` | Customers | Subscribes an email address |
| `GET /marketing/export` | Staff | Exports email addresses for a campaign |

TinyShop's privacy policy says order details are used only to fulfil orders, and marketing uses only newsletter subscribers. But the developer who wrote `/marketing/export` queried `orders`, because it had more email addresses:

```js
router.get('/marketing/export', (req, res) => {
  Order.find({}, 'customer_email', (err, orders) => res.json(orders));
});
```

That's a purpose-limitation violation, and by the end of this tutorial RuleKeeper will block it.

## Step 0: Set up your workspace

Keep RuleKeeper next to your application, not inside it:

```text
workspace/
├── rulekeeper/   clone of this repository
├── my-app/       your application
└── gdpr/         your manifest, policy, and helper scripts
```

**On Windows, do all of this inside WSL2**, in the Linux file system (for example `~/workspace`, not `/mnt/c/...`). A Windows checkout converts shell scripts to CRLF, and the Manager's OPA command also relies on Unix shell quoting.

```bash
mkdir -p ~/workspace/gdpr && cd ~/workspace
git clone https://github.com/mafsbaptista/rulekeeper.git
```

Install OPA. **It must be below version 1.0**, because the policies don't compile on 1.x.

```bash
curl -L -o opa https://github.com/open-policy-agent/opa/releases/download/v0.70.0/opa_linux_amd64_static
chmod +x opa && sudo mv opa /usr/local/bin/
opa version
```

You also need MongoDB running on `localhost:27017`. The usability VM used Node 14, so if you hit Node errors, try that version.

## Step 1: Inventory your data

Fill in these three lists before you write any rules.

**1. Every personal field, and which collection it's in.** Include anything that can identify a person, not just names and emails.

| Item | Collection | Field | Personal? |
|------|------------|-------|-----------|
| customer name | `orders` | `customer_name` | Yes |
| customer email | `orders` | `customer_email` | Yes |
| shipping address | `orders` | `address` | Yes |
| subscriber email | `newsletters` | `e_mail` | Yes |
| product title | `products` | `title` | No |
| product price | `products` | `price` | No |

> [!IMPORTANT]
> Use the real **collection** name, not the model name. Mongoose pluralizes model names, so `mongoose.model('newsletter', ...)` is stored in `newsletters`. Run `db.getCollectionNames()` in `mongosh` to check. A wrong name fails silently: RuleKeeper won't treat that collection as personal, and won't check it. The Webus manifest in the usability archive shows this trap, using `newsletter` for a model that Mongoose would store as `newsletters`.

**2. Every purpose and its lawful basis.** Take these from your privacy policy.

| Purpose | Lawful basis | Data it may use |
|---------|--------------|-----------------|
| order fulfilment | consent | customer name, customer email, shipping address |
| marketing | consent | subscriber email |

A basis of `consent` or `contract` requires a consent record for the purpose. Any other value skips that check. Deciding which basis applies is a legal question, so ask whoever owns your privacy policy.

**3. Every route.** List **all** of them, including ones with no personal data, because an unmapped route is always denied. For each one, note the operation name, purpose, and allowed roles. List the full path, including any `app.use('/prefix', ...)` mount.

**Who owns each record?** Find the field that identifies the data subject. For TinyShop, that's `customer_email` in `orders`. The value in that field must exactly equal the user's **entity** name in Step 6.

## Step 2: Write the manifest

Save this as `gdpr/tinyshop.txt`:

```text
data-item(customer name)
data-item(customer email)
data-item(shipping address)
data-item(subscriber email)
data-item(product title)
data-item(product price)

personal-data-item(customer name)
personal-data-item(customer email)
personal-data-item(shipping address)
personal-data-item(subscriber email)

purpose(order fulfilment)
purpose(marketing)

collected-for(customer name, [order fulfilment])
collected-for(customer email, [order fulfilment])
collected-for(shipping address, [order fulfilment])
collected-for(subscriber email, [marketing])

collected-for-new(order fulfilment, [customer name, customer email, shipping address])
collected-for-new(marketing, [subscriber email])

max-personal-data(order fulfilment, [customer name, customer email, shipping address])
max-personal-data(marketing, [subscriber email])

lawfulness-base(order fulfilment, consent)
lawfulness-base(marketing, consent)

map-data(customer name, orders, customer_name)
map-data(customer email, orders, customer_email)
map-data(shipping address, orders, address)
map-data(subscriber email, newsletters, e_mail)
map-data(product title, products, title)
map-data(product price, products, price)

data-ownership(orders, customer_email)
data-ownership(newsletters, e_mail)

operation(list products)
operation(place order)
operation(view order)
operation(subscribe to newsletter)
operation(export marketing list)

map-operation(list products, GET /products)
map-operation(place order, POST /orders)
map-operation(view order, GET /orders/:id)
map-operation(subscribe to newsletter, POST /newsletter)
map-operation(export marketing list, GET /marketing/export)

executed-for(place order, order fulfilment)
executed-for(view order, order fulfilment)
executed-for(subscribe to newsletter, marketing)
executed-for(export marketing list, marketing)

role-operations(all, [list products])
role-operations(customer, [place order, view order, subscribe to newsletter])
role-operations(staff, [view order, export marketing list])
```

The [manifest reference](README.md#manifest-reference) explains each rule. Some mistakes won't raise an error, so check for these:

| Mistake | What happens |
|---------|--------------|
| A personal collection has no `data-ownership` rule | The whole collection is skipped by the data checks |
| A personal field has no `map-data` rule | That field is invisible to the policy, and allowed |
| An operation has no `executed-for` rule | Personal-data access through it is denied |
| A comment or unknown rule | Parsing stops there, and every later rule is lost. The DSL has no comments |
| A space before `(`, as in `data-item (x)` | Same as above |
| Item names differ, like `customer email` and `customer e-mail` | The rules don't link up, and the request is denied |
| Following `collected-for` from `Guide.pdf` | The arguments are reversed. See the [dialect note](README.md#manifest-reference) |

## Step 3: Parse the manifest and create the policy

The parser reads from `inputs/` and writes to `outputs/`, relative to the directory it runs in.

```bash
cd ~/workspace/rulekeeper/Parser
npm install
mkdir -p inputs outputs
cp ~/workspace/gdpr/tinyshop.txt inputs/
npm start -- -i tinyshop.txt
```

Check that nothing printed `Error parsing rule`. You should now have `outputs/tinyshop.txt` and `outputs/tinyshop.txt-verifier`.

**Workaround:** the parser's output isn't in the format the policies read. Two keys have different names, `data-location` has a different structure, and the repo has no converter. Save this as `gdpr/manifest-to-policy.js`:

```js
#!/usr/bin/env node
// Converts RuleKeeper Parser output into the privacy_policy.json the Manager reads.
// Usage: node manifest-to-policy.js <parser-output> <privacy_policy.json>
const fs = require('fs');

const [input, output] = process.argv.slice(2);
if (!input || !output) {
  console.error('Usage: node manifest-to-policy.js <parser-output> <privacy_policy.json>');
  process.exit(1);
}
const manifest = JSON.parse(fs.readFileSync(input, 'utf8'));

// Parser: [{ data, table, column }]  ->  Policy: { table: { column: { data } } }
const dataLocation = {};
for (const { data, table, column } of manifest['data-location']) {
  dataLocation[table] = dataLocation[table] || {};
  dataLocation[table][column] = { data };
}

const policy = {
  personal_data_items: manifest.personal_data_items,
  data_purposes: manifest.data_purposes,
  maximum_data: manifest['maximum-data'],
  data_location: dataLocation,
  operation_endpoints: manifest.operation_endpoints,
  operation_purposes: manifest.operation_purposes,
  role_operations: manifest.role_operations,
  lawfulness_bases: manifest.lawfulness_bases,
  personal_data_tables: manifest.personal_data_tables,
};

fs.writeFileSync(output, JSON.stringify(policy, null, 2));
console.log(`Wrote ${output}`);
```

Run it, sending the result to the Manager's data directory:

```bash
cd ~/workspace/rulekeeper
mkdir -p "RuleKeeper Manager/policies/data"
node ../gdpr/manifest-to-policy.js Parser/outputs/tinyshop.txt \
  "RuleKeeper Manager/policies/data/privacy_policy.json"
```

## Step 4 (optional): Check the code against the manifest

Static analysis catches problems before deployment, such as `POST /orders` starting to store a field the manifest doesn't allow. **It takes real effort to set up**, so you can skip to Step 5 and come back later. The runtime doesn't depend on it.

**1. Flatten your app into one file.** The analyzer reads one file, and doesn't follow `require` calls to your routes or controllers. The `app-single-file.js` files in `Use Cases/` are examples. Models can stay as `require` calls, but put the routes and handlers in one file.

The file has to fit the analyzer's syntax. Results from running it:

| Syntax | Result |
|--------|--------|
| `async`, `await`, template literals | Fails, and leaves an empty graph |
| Object spread `{...a}`, optional chaining `a?.b` | Fails with a parse error |
| `return` outside a function | Fails with a parse error |
| `class`, `for`, `for...of`, `try` | Parses, but the graph is almost empty, so the body seems to be dropped |
| Callbacks, `.then()`, arrow functions, destructuring, `if`, ternaries | Works |

Stay close to this shape, and pass the query argument as a variable:

```js
const express = require('express');
const mongoose = require('mongoose');
require('./models/order');
const Order = mongoose.model('orders');
const app = express();
const router = express.Router();

router.post('/orders', function (req, res) {
  const { name, email, address, product } = req.body;
  const order = { customer_name: name, customer_email: email, address: address, product: product };
  Order.create(order, (err, doc) => {
    if (err) { res.sendStatus(400); return; }
    res.json(doc);
  });
});

app.use(router);
module.exports = app;
```

Write the full path in each route, so that it matches `map-operation`. A mount prefix is invisible to the analyzer.

**2. Extract the tools from the usability archive.** The repo's `run_neo4j.sh` is broken, so use the archive's copy. Extract it outside the repo:

```bash
cd ~/workspace
grep -o 'unzip -P [a-z0-9]*' "rulekeeper/Usability Tests/Vagrantfile"     # prints the password
unzip -P <password> "rulekeeper/Usability Tests/1d19019a9a1358794b.zip" -d analysis-tools
```

**3. Generate the graph.**

```bash
cd ~/workspace/analysis-tools/rulekeeper/js-cpg/parser
npm install
node parser.js ~/workspace/gdpr/app-single-file.js --csv
wc -l graphs/graph_nodes.csv      # a single line means the graph is empty: check the output for errors
```

**4. Start Neo4j.** This needs Docker. The script reads your sudo password from `.config`, so put it in that file, and don't commit it anywhere.

```bash
cd ../neo4j-custom
echo 'password=<your-sudo-password>' > .config
./run_full.sh
```

The first run builds an image. Wait for `Started.`, and leave it running.

**5. Run the queries** in a second terminal:

```bash
pip3 install neo4j
cd ~/workspace/analysis-tools/rulekeeper/js-cpg/queries
python3 rulekeeper.py > ~/workspace/gdpr/analysis.json
```

Open `analysis.json` and check that it contains only JSON, because this script version can also print debug lines. Remove any lines before the opening `{`.

**6. Compare the two.** Don't rely on the archive's `Difference: Set(0)` output. Its check effectively looks only at each operation's last column and skips operations missing from the manifest. Save this stricter version as `gdpr/compare-analysis.js`:

```js
#!/usr/bin/env node
// Compares what the code does (static analysis) with what the manifest allows.
// Usage: node compare-analysis.js <analysis.json> <parser-output-verifier>
// Exits 1 if anything needs attention.
const fs = require('fs');

const [analysisFile, verifierFile] = process.argv.slice(2);
const analysis = JSON.parse(fs.readFileSync(analysisFile, 'utf8')).data_operations;
const declared = JSON.parse(fs.readFileSync(verifierFile, 'utf8')).data_operations;

const key = ({ table, column }) => `${table}.${column}`;
const allowed = new Map();
for (const { operation, data } of declared) allowed.set(operation, new Set(data.map(key)));

let problems = 0;
const report = (message) => { problems += 1; console.log(message); };

for (const { operation, data } of analysis) {
  const permitted = allowed.get(operation);
  if (!permitted) {
    report(`UNDECLARED  ${operation} touches ${data.map(key).join(', ')} (ignore if none of it is personal data)`);
    continue;
  }
  for (const item of data) {
    if (item.column === '*' || item.column === 'unknown') {
      report(`REVIEW      ${operation} touches ${key(item)}: the analyzer could not list the columns`);
    } else if (!permitted.has(key(item))) {
      report(`EXCESS      ${operation} touches ${key(item)}, which the manifest does not allow`);
    }
  }
}

console.log(problems ? `${problems} item(s) to review` : 'Code and manifest agree');
process.exit(problems ? 1 : 0);
```

```bash
cd ~/workspace/gdpr
node compare-analysis.js analysis.json ../rulekeeper/Parser/outputs/tinyshop.txt-verifier
```

Example output:

```text
EXCESS      POST /orders touches orders.credit_card, which the manifest does not allow
UNDECLARED  GET /products touches products.* (ignore if none of it is personal data)
2 item(s) to review
```

For each `EXCESS` line, change either the code or the policy. If you change the policy, the privacy policy text has to change too. `UNDECLARED` is normal for routes with no personal data.

TinyShop's `/marketing/export` route should appear here too. The analyzer reads the query's filter, not its projection, so expect `REVIEW  GET /marketing/export touches orders.*` rather than a precise column. A `REVIEW` line on a table the operation's purpose doesn't cover is a real finding.

## Step 5: Set up the Manager

The Manager compiles your policy and sends it to your app.

**1. Install and configure.**

```bash
cd ~/workspace/rulekeeper/"RuleKeeper Manager"
npm install
cp .env.example .env
mkdir -p policies/wasm policies/data
```

**2. Create a TLS certificate.** The repo doesn't include one. The same certificate goes to the middleware.

```bash
openssl req -x509 -newkey rsa:2048 -nodes -days 365 -subj "/CN=localhost" \
  -keyout utils/server.key -out utils/server.cert
cp utils/server.cert "../RuleKeeper Middleware/config/server.cert"
```

Don't start the Manager yet: it needs users first.

## Step 6: Register your users and consents

RuleKeeper needs to know three things about each user:

- **Principal:** the login ID that your app passes to RuleKeeper.
- **Entity:** the legal person they represent. For a customer, this must equal the value in the ownership field, so TinyShop uses their email. All staff share one entity, the company.
- **Consents:** the purposes that a data subject has agreed to.

**Workaround:** the user-management API has no effect, and the consent banner doesn't link consent to a user. Add this data directly. Save it as `gdpr/seed.js`:

```js
const rk = db.getSiblingDB('rulekeeper_db');
rk.principals.deleteMany({});
rk.entities.deleteMany({});
rk.consents.deleteMany({});

rk.principals.insertMany([
  { principal: 'alice@example.com', role: 'customer', entity: 'alice@example.com' },
  { principal: 'bob@example.com', role: 'customer', entity: 'bob@example.com' },
  { principal: 'sam', role: 'staff', entity: 'tinyshop' },
]);

rk.entities.insertMany([
  { entity: 'alice@example.com', roles: ['Data Subject'] },
  { entity: 'bob@example.com', roles: ['Data Subject'] },
  { entity: 'tinyshop', roles: ['Data Controller'] },
]);

// Alice agreed to both purposes. Bob agreed to order fulfilment only.
rk.consents.insertMany([
  { dataSubject: 'alice@example.com', purposes: ['order fulfilment', 'marketing'] },
  { dataSubject: 'bob@example.com', purposes: ['order fulfilment'] },
]);
```

```bash
mongosh ~/workspace/gdpr/seed.js
```

Use `mongosh` for this, not the Manager's Mongoose models. The `entities` schema declares `role`, but the code reads `roles`, so Mongoose would drop the field.

For a real application with existing users, write a one-off script that generates these documents from your user collection, using genuine consent records. **Only record consent that people actually gave.**

Valid GDPR roles are `Data Subject`, `Data Controller`, `Data Processor`, and `Third Party`. The policy's consent check for non-subjects covers only `Data Controller` and `Data Processor`, so a `Third Party` is denied on consent-based purposes.

Start the Manager in its own terminal, and leave it running:

```bash
cd ~/workspace/rulekeeper/"RuleKeeper Manager"
DEBUG='RuleKeeper*' npm start
```

Check that `policies/wasm/` now contains `access_control.wasm` and `rulekeeper.wasm`, and that `policies/data/data.json` exists. If the process exits immediately, OPA is probably missing from your `PATH`.

## Step 7: Add the middleware to your app

**1. Prepare the middleware.**

```bash
cd ~/workspace/rulekeeper/"RuleKeeper Middleware"
npm install
mkdir -p pep/policies
```

**2. Prepare your app.** Run these from your app's directory, which must also be the directory you start it from.

```bash
cd ~/workspace/my-app
mkdir -p results
echo 'SERVER_URL=https://localhost:3031' >> .env
```

The `results/` folder is required: the middleware opens `results/benchmark.csv` on load, and fails if the folder is missing.

**3. Change your startup code.** The order matters, and here's TinyShop's `app.js` with the new lines marked:

```js
const express = require('express');
const mongoose = require('mongoose');
const cookieParser = require('cookie-parser');
require('dotenv').config({ path: '.env' });

const rulekeeper = require('../rulekeeper/RuleKeeper Middleware');                        // NEW
const { sessionManagement } = require('../rulekeeper/RuleKeeper Middleware/api');         // NEW

const app = express();

// Must run BEFORE any model is compiled, or the hooks are not installed.
rulekeeper.init(mongoose);                                                                // NEW

require('./models/order');
require('./models/newsletter');
require('./models/product');

app.use(cookieParser());
app.use(express.json());

// Your authentication goes here. It must run BEFORE addContext.
// This header is for the demo only. Use your real session or JWT check.
app.use((req, res, next) => {
  const username = req.get('x-demo-user');
  if (username) sessionManagement.initSession(res, username);                             // NEW
  next();
});

// Must run AFTER authentication and BEFORE your routes.
rulekeeper.addContext(app);                                                               // NEW

app.use('/', require('./routes'));

mongoose.connect(process.env.DATABASE, { useUnifiedTopology: true, useNewUrlParser: true });
module.exports = app;
```

Here's how the same step looks with your real authentication, adapted from `Use Cases/leb/controllers/authentication.js`:

```js
const decoded = jwt.verify(token, secret);
sessionManagement.initSession(res, decoded.id);   // decoded.id must match a principal from Step 6
next();
```

Apps using `express-jwt` with a `req.payload.id` field don't need `initSession`, because RuleKeeper reads that value directly.

**4. Set the consent cookie.** For data subjects, the middleware checks a `rulekeeper` cookie before each operation with a purpose. Without it, the middleware redirects to the banner. **Workaround:** because the banner doesn't record consent properly, set the cookie at login from your real consent records. This is the approach in `Use Cases/leb`:

```js
function setConsentCookie(res, purposes) {
  const value = Buffer.from(JSON.stringify({ purpose: purposes })).toString('base64');
  res.cookie('rulekeeper', value, { maxAge: 24 * 60 * 60 * 1000 });
}
```

**5. Check your routes.**

- A fixed route called with a query string is denied, because `/items?page=2` doesn't match `/items`. Move the value into the path (`/items/page/:page`), or into a POST body.
- A trailing slash that isn't in the route is denied too.

**6. Check your Mongoose version.** The middleware declares Mongoose `^5.12`, and the use cases use 5.x and 6.x. Versions 7 and later haven't been tried.

**7. Check your CORS setup.** `addContext` adds a CORS policy for `https://localhost:3031` only. If a browser frontend on another origin calls your API, you'll need to change `RuleKeeper Middleware/hooks/context.js` in your own fork.

## Step 8: Start everything

Start in this order, with the Manager already running:

```bash
cd ~/workspace/my-app
DEBUG='RULEKEEPER*' node bin/www
```

Look for these log lines:

```text
[Event Manager]: Event Manager connected to https://localhost:3031
[Policy Manager]: Wrote policy data.
[Policy Manager]: Wrote policy access_control.wasm
[Policy Manager]: Wrote policy rulekeeper.wasm
```

Wait for them before sending traffic. Until the policies arrive, requests fail.

## Step 9: Verify enforcement

Add some test data through your app or `mongosh`, then create a cookie to use for customers:

```bash
COOKIE="rulekeeper=$(echo -n '{"purpose":["order fulfilment","marketing"]}' | base64 -w0)"
```

Now send a few requests:

```bash
# Allowed: public route
curl -i localhost:3000/products

# Allowed: Alice places her own order
curl -i -X POST localhost:3000/orders \
  -H 'x-demo-user: alice@example.com' -H "Cookie: $COOKIE" -H 'Content-Type: application/json' \
  -d '{"name":"Alice","email":"alice@example.com","address":"1 Main St","product":"Book"}'

# Denied: Bob never consented to marketing
curl -i -X POST localhost:3000/newsletter \
  -H 'x-demo-user: bob@example.com' -H "Cookie: $COOKIE" -H 'Content-Type: application/json' \
  -d '{"e_mail":"bob@example.com"}'

# Denied: the bug from the start of this tutorial
curl -i localhost:3000/marketing/export -H 'x-demo-user: sam'
```

Here are the decisions to expect. The tests evaluated each policy directly:

| Scenario | Policy | Result | Why |
|----------|--------|--------|-----|
| Anonymous, `GET /products` | Access control | Allow | The role `all` includes it |
| Anonymous, `POST /orders` | Access control | **Deny** | No role |
| Alice, `POST /orders` | Access control | Allow | Customers may call it |
| Sam, `POST /orders` | Access control | **Deny** | Not in the staff role |
| Alice, `GET /marketing/export` | Access control | **Deny** | Customers may not call it |
| Alice writes her order | Data transfer | Allow | Purpose matches and she consented |
| Bob writes to `newsletters` | Data transfer | **Deny** | No consent to `marketing` |
| Alice writes to `newsletters` | Data transfer | Allow | She consented to `marketing` |
| Sam, `GET /marketing/export`, reads `orders.customer_email` | Data transfer | **Deny** | Collected for order fulfilment, not marketing |
| Sam, `GET /marketing/export`, reads `newsletters.e_mail` | Data transfer | Allow | Collected for marketing, subject consented |
| Sam, `GET /orders/:id`, Bob's order | Data transfer | Allow | Bob consented to order fulfilment |
| `POST /newsletter` touches `orders.address` | Data transfer | **Deny** | Exceeds the purpose's data |

Denied requests return `404` with an `Access Denied` message. This means you must look at the body or logs to tell them apart from a real `404`.

To fix TinyShop's bug, change the route to read from `newsletters`, and the export is then allowed, for consenting subscribers only:

```js
router.get('/marketing/export', (req, res) => {
  Newsletter.find({}, 'e_mail', (err, subscribers) => res.json(subscribers));
});
```

If one subscriber in the results has no marketing consent, the whole request is denied, not just that record. So filter your query down to consenting subscribers.

Remember what **isn't** enforced. A logged-in customer can currently read another customer's order through `GET /orders/:id`, because query reads don't check ownership, so keep your app's own authorization checks. Keep them for `update*` too.

## Keeping it up to date

**When the policy changes:** edit `gdpr/tinyshop.txt`, repeat Step 3, then restart the Manager and your app. The Manager's `npm start` clears and rebuilds the compiled policies.

**When you add a route:** add its `operation`, `map-operation`, `executed-for`, and `role-operations` rules. Otherwise it returns `404`.

**When you add a personal field:** add `data-item`, `personal-data-item`, `map-data`, and `collected-for` rules, and add it to `max-personal-data`.

**When a user signs up or changes consent:** update `rulekeeper_db`, then restart the Manager. The app receives the new data when it reconnects. This doesn't scale past a demo. To go further, you could add a socket handler for the `new-user` event to `RuleKeeper Manager/events/EventManager.js` in your own fork.

## Troubleshooting

| Symptom | Likely cause | Fix |
|---------|--------------|-----|
| `Error parsing rule ...` | Comment, typo, or a space before `(` | Fix that line. Rules after it were lost |
| `` `if` keyword is required `` | OPA 1.x | Install a version below 1.0 |
| Manager exits at startup | `opa` isn't on the `PATH` | Check `which opa` |
| Manager: `ENOENT` for `utils/server.key` | No TLS files | Step 5 |
| Manager: `ENOENT` for `privacy_policy.json` | No policy, or wrong working directory | Step 3. Start from the Manager's folder |
| `opa build` or `tar` errors on `policies/wasm` | Directory is missing | `mkdir -p policies/wasm` |
| App: `ENOENT` for `results/benchmark.csv` | No `results/` folder in the working directory | Step 7 |
| App: `ENOENT` for `server.cert` | Certificate wasn't copied | Step 5 |
| App: `ENOENT` for `pep/policies` | Directory is missing | Step 7 |
| `Data file not found` or `.wasm not found` once at startup | Normal on first run | Wait for `Wrote policy data` |
| `Cannot read properties of null` on requests | Policies haven't arrived | Check that the Manager is running, and wait for the Step 8 logs |
| `Cannot read properties of undefined (reading 'entity')` | User isn't in `principals` | Step 6, then restart the Manager |
| `307` redirect to `/consent/banner` | No `rulekeeper` cookie for this purpose | Step 7 |
| Crash in `Buffer.from` on a request | Cookie missing, and no `Referer` header (common with `curl`) | Send the cookie |
| `Operation not allowed` on every request | `addContext` runs before auth, or the principal isn't passed | Check Step 7's order, and log `res.locals.rulekeeper` |
| `Operation not allowed` on one route | Unmapped route, query string, trailing slash, or missing role | The middleware log shows the operation string. `GET null` means no route matched |
| `Data Transfer not allowed` | Missing consent, purpose mismatch, or excess data | Compare the operation's fields with `max-personal-data` and `collected-for` |
| Policy never blocks anything | Hooks weren't installed, or wrong collection name | Call `init` before loading models. Check `data-ownership` names |
| Request hangs after denial | Your handler's promise never resolves because the hook ended the response | Expected for this prototype |
| Consent seems to be ignored | `entities` documents have `role`, not `roles` | Reseed with `mongosh` |
| Manager crashes after the banner's Submit | Known bug: `updateDataFile` calls `.push` on an object | Don't use the banner. Seed consents |
| Graph file has one line | The analyzer hit unsupported syntax | Check Step 4's table |
| Scripts fail with `$'\r': command not found` | CRLF line endings | Clone inside WSL, not Windows |
