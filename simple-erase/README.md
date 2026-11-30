# Deletion

This folder is for the deletion step: it deletes all data of one user in BreezeBlogs according to the annotations, verifies that the data is fully deleted, and times the deletion.

## Prerequisites

1. Node.js (download from https://nodejs.org, version ≥ 20.19): runs the script, npm included
2. Docker Desktop: runs the database. The MongoDB image is downloaded automatically the first time you run `docker compose up`.
3. Git

## Install
From the repository root, go into simple-erase and run npm install:
```
cd simple-erase
npm install
```
Note: in Windows PowerShell, use `npm.cmd install`.

## Start the database
Continue from the last step (you are now in simple-erase):
```
cd ../breezeblogs_rulekeeper
docker compose up -d mongo_db
```

Note: on a new computer the database is empty the first time. You need to import the data with Brian's mongodb_setup: follow "How to restore the data" at the end of this file, but skip the `dropDatabase()` line.

## Files

```
simple-erase/
├── erase.js            # Main script: count, delete, and verify a user's data
├── annotations.txt     # Ownership annotations: which collections and fields belong to a user
├── package.json        # generated after running `npm init -y`
├── package-lock.json   # generated after running `npm install mongodb`
├── .gitignore 
└── README.md          
```

## Usage
All terminal operations should be done in simple-erase, otherwise `annotations.txt` can't be found.

Dry run (nothing is deleted):
```
node erase.js <username> --dry-run
```
Delete:
```
node erase.js <username>
```
Suggestion: use --dry-run to check before deleting the data.


## Output
### Dry run
terminal input: 
```
node erase.js user_13 --dry-run
```
Outputs:
```
Before deletion:
principals: 1
entities: 1
users: 1
Dry run: nothing was deleted.
```
This command will count how many documents in each collection belong to the user, and then it will stop running. No data will be deleted.
### Deletion
terminal input: 
```
node erase.js user_13
```
Outputs
```
Before deletion:
principals: 1
entities: 1
users: 1
deleted principals: 1
deleted entities: 1
deleted users: 1
verified
took 20 ms
```
Delete the data.

Meaning of each line:
- `principals` / `entities` / `users` under `Before deletion:`: number of documents counted before deletion
- `deleted principals` / `deleted entities` / `deleted users`: number of documents actually deleted
- `verified`: the deletion is verified
- `took 20 ms`: running time (deletion + verification)

### If verification fails

If any document is left after deletion, the script prints which collection still has data, for example:

```
principals still has 1 left
took 30 ms
```

### Exit codes
Check it after running the script with `$LASTEXITCODE` (PowerShell) or `echo $?` (bash).

| Code | Meaning |
|------|---------|
| 0 | Deletion verified, or dry run finished |
| 1 | No username given, user not found, or verification failed |



## Annotations

`annotations.txt` tells the script which data belongs to a user. Each line has this format:
```
owned-by(<collection>, <field>, users.username)
```

Meaning: in `<collection>`, every document whose `<field>` value matches the user being deleted will be deleted. To cover more collections, just add a line to the file.

`consents` is kept on purpose and not deleted:
Based on GDPR Art. 7(1): keeping them proves that the user actually gave consent.

Lines starting with `#` are comments.

Future work: blogposts has no author field now. Once an author field is added, deletion of blogposts can be added.

## How to restore the data
Warning: `dropDatabase()` in the code below deletes the whole `auth_demo` database. The line after it restores the initial state.
```
cd ../breezeblogs_rulekeeper
docker cp mongodb_setup/collections breezeblogs_rulekeeper-mongo_db-1:/collections
docker cp mongodb_setup/init_db.sh breezeblogs_rulekeeper-mongo_db-1:/init_db.sh
docker exec breezeblogs_rulekeeper-mongo_db-1 mongo auth_demo --eval "db.dropDatabase()"
docker exec breezeblogs_rulekeeper-mongo_db-1 bash /init_db.sh
```

Windows fix: if the last command reports `$'\r': command not found`, run the command below first, then run the last command again:
```
docker exec breezeblogs_rulekeeper-mongo_db-1 sed -i "s/\r$//" /init_db.sh
```
