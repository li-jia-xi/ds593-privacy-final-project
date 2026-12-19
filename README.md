# DS593 Privacy Final Project

A deletion framework built on **RuleKeeper**, a GDPR compliance tool by Ferreria et al. While the project does not incorporate anything **into** RuleKeeper, it adds extensions to the RuleKeeper manifest that accomodate deletion policies.

## Repository Structure

```
.
├── breezeblogs_rulekeeper/   # An successful implementation of RuleKeeper by Kalinowski et al.
├── deletion_project/         # The deletion project (Deletion from ownership labels derived from manifest)
├── failed_dummy_attempt/     # The failed attempt to implement RuleKeeper into a dummy application.
└── Other/                    # Claude generated artifacts (RuleKeeper README + Tutorial, Breezeblogs setup tutorial).
```

### Active Work

| Directory | Description |
|---|---|
| `/breezeblogs_rulekeeper` | A complete implementation of RuleKeeper by Kalinowski et al.  |
| `/deletion_project` | The actual project that works with breezeblogs. Consists of the deletion-engine and deletion-parser.  |

### failed_dummy_attempt

The directories below come from an earlier attempt to add RuleKeeper to a sample application. This attempt failed because of the difficulties in implementing RuleKeeper, but is kept as proof-of-work.

| Directory | Description |
|---|---|
| `/my-app` | The sample application (TinyShop) |
| `/gdpr` | The GDPR manifest for TinyShop |
| `/rulekeeper` | RuleKeeper files used in the dummy attempt |

### deletion_project

The deletion project consists of three parts: A parser, a policy checker (via building a data-ownership graph).
| Directory | Description |
|---|---|
| `/deletion-parser` | Contains the manifest parser, as well as a manifest with added notations that we would use for BreezeBlogs. |
| `/deletion-engine` | Contains the graph checker, as well as the deletion portion of the project. |

## How to run the project.
You will need Docker or Podman, Python, and Node.js.

### Step 0: Start BreezeBlogs

Step 1 and 2 do not actually require BreezeBlogs (only the manifest), so you can actually do this after step 2. You need Docker or Podman to do this step (my implementation uses Podman). From breezeblogs_rulekeeper, run:

```
podman compose up --build -d mongo_db rulekeeper_manager rulekeeper_middleware
```

This will create three containers: One mongo_db container with BreezeBlogs, one with the RuleKeeper Manager, and one with the RuleKeeper Middleware. You can turn this off by running:

```
podman compose down -v
```


### Step 1: Run the Parser:

From the deletion_project/deletion-parser, run:
```
python python.py gdpr_manifest_ideal.txt
```

This will create data-items.txt, which the graph checker and deletion portion read from. For more details on the parser, there is a README in deletion_project/deletion-parser.

### Step 2: Run the Graph Checker

From deletion_project/deletion-engine, you need to run npm install. Then run:

```
node graph.js
```

This performs a check on data-items.txt and produces a Data Ownership Graph.

### Step 3: Run the deletion engine

from deletion_project/deletion-engine, run:

```
node erase.js user_0
```

This will delete user_0 and anonymize all of user_0's blogposts (deletes the author field). For a list of users, check breezeblogs_rulekeeper/mongodb_setup/users.json

## Running Evaluation tests
You need podman, python 3, and npm. \
From root:
```
podman machine start
cd deletion_project/deletion engine
npm install

cd ../../breezeblogs_rulekeeper
podman compose build rulekeeper_manager rulekeeper_middleware breezeblogs

cd ../evaluation
python3 -m venv .venv
source .venv/bin/activate
pip install -r requirements.txt

podman run -d --name e3mongo -p 27018:27017 docker.io/library/mongo:4.4.6
```

Then, in a different terminal,
```
cd evaluation
source .venv/bin/activate
podman start e3mongo
```
for e1-e4, in order:
```
python -m e1_violations.test_violations

python -m e2_behavior.test_behavior

MONGO_PORT=27018 python -m e3_deletion.test_e3

MONGO_PORT=27018 python -m e4_overhead.deletion_timing

python -m e4_overhead.run_latency
```
run_latency takes hours to run.
to stop everything,
```
podman stop e3mongo
cd ../breezeblogs_rulekeeper
podman compose down -v
```
