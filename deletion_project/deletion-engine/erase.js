const { MongoClient } = require('mongodb');
const fs = require('fs'); 
const path = require('path');
const readline = require('readline');     // read commands typed in the terminal

// parse one command input: one username and an optional --dry-run; anything else is refused
//  returns { name, dryRun }, or { error } if the command is not valid
function parseCommand(words) {
    let name = '';
    let dryRun = false;
    for (const w of words) {
        if (w === '--dry-run') {
            dryRun = true;
        } else if (w.startsWith('--')) {    // wrong case: a typo like --dryrun must not delete anything
            return { error: `Unknown option: ${w} (the only option is --dry-run). Nothing was deleted.` };
        } else if (name !== '') {   // wrong case: more than one username
            return { error: 'Please give only one username at a time. Nothing was deleted.' };
        } else {
            name = w;
        }
    }
    if (name === '') {   // wrong case: no username
        return { error: 'Username is empty, please give a username.' };
    }
    return { name: name, dryRun: dryRun };
}

// erase one user: find, count, then (unless dry run) delete or anonymize, verify and time it
//  returns true if it finished fine (dry run, or deletion verified), false otherwise
async function eraseOne(db, rules, subjectColl, subjectField, inputName, dryRun) {
    const users = db.collection(subjectColl);
    const user = await users.findOne({ [subjectField]: inputName });
    if (user === null) {
        console.log('User not found in database:', inputName);
        return false;   // do not exit: in interactive mode one wrong username must not stop the engine
    }
    //console.log(user);

    console.log('Before deletion:');


    //count
    for (const rule of rules) {
        const coll = db.collection(rule.collection);
        const n = await coll.countDocuments({ [rule.field]: inputName });
        console.log(`${rule.collection}: ${n}`);
    }
    // count the data subject's own document
    const nUsers = await users.countDocuments({ [subjectField]: inputName });
    console.log(`${subjectColl}: ${nUsers}`);

    // dry run: only count, delete nothing
    if (dryRun) {
        console.log('Dry run: nothing was deleted.');
        return true;
    }

    //start timing
    const start = Date.now();


    // apply each rule(data-items.txt): anonymize keeps the document, else deletes it
    for (const rule of rules) {
        const coll = db.collection(rule.collection);
        if (rule.onDelete === 'anonymize') {
            const result = await coll.updateMany(
                { [rule.field]: inputName },        // same filter as deleteMany
                { $unset: { [rule.field]: '' } }    // remove the field, keep the document
            );
            console.log(`anonymized ${rule.collection}: ${result.modifiedCount}`);
        } else {
            const result = await coll.deleteMany({ [rule.field]: inputName });
            console.log(`deleted ${rule.collection}: ${result.deletedCount}`);
        }
    }

    // delete the data subject's own document, last
    const userResult = await users.deleteOne({ [subjectField]: inputName });
    console.log(`deleted ${subjectColl}: ${userResult.deletedCount}`);

    //verified: all stuff is deleted or not
    let verified = true;
    for (const rule of rules){
        const coll = db.collection(rule.collection);
        const left = await coll.countDocuments({ [rule.field]: inputName }); //Record data that has not been deleted
        if (left != 0){
            console.log(`${rule.collection} still has ${left} left`);
            verified = false;
        }
    }
    const userLeft = await users.countDocuments({ [subjectField]: inputName });
    if (userLeft != 0) {
        console.log(`${subjectColl} still has ${userLeft} left`);
        verified = false;
    }
    if (verified) {
        console.log('verified');
    }

    const ms = Date.now() - start;
    console.log(`took ${ms} ms`);
    //end timing

    return verified;
}

async function main() {
    // 1. check whether --interactive is given (keep running, read usernames typed in the terminal)
    const args = process.argv.slice(2);
    const interactive = args.includes('--interactive');
    // wrong case: --interactive does not take a username or other options
    if (interactive && args.length > 1) {
        console.log('Use --interactive alone: node erase.js --interactive');
        process.exit(1);
    }
    // 2. one-time mode: get the username and --dry-run from the command line
    let inputName = '';
    let dryRun = false;
    if (!interactive) {
        const cmd = parseCommand(args);
        // if the command is not valid (no username, typo, two usernames), alarm and stop
        if (cmd.error) {
            console.log(cmd.error, 'Usage: node erase.js <username> [--dry-run], or node erase.js --interactive');
            process.exit(1);
        }
        inputName = cmd.name;
        dryRun = cmd.dryRun;
    }
    // 3. print inputName
    //console.log(inputName);

    // 4. config: read from environment variables, fall back to defaults
    const mongoUrl  = process.env.MONGO_URL  || 'mongodb://localhost:27017';
    const dbName    = process.env.DB_NAME    || 'auth_demo';
    const itemsFile = process.env.DATA_ITEMS || path.join(__dirname, '..', 'deletion-parser', 'data-items.txt');


    // Step 1: read the parser output and split it into lines
    const text = fs.readFileSync(itemsFile, 'utf8');
    if (!text) {
        console.log('data-items.txt is empty:', itemsFile);
        process.exit(1);
    }
    const lines = text.split('\n');

    // Step 2: parse each non-empty line as JSON, collect into items
    const items = [];
    for (const raw of lines) {
        const line = raw.trim();
        if (line === '' || line.startsWith('#')) {
            continue;
        }
        items.push(JSON.parse(line));
    }
    //console.log('items:', items);
    
    // Step 3: find the data subject row, take its collection and field
    const subject = items.find(it => it.dataSubject === 1);
    if (!subject) {
        console.log('No data subject found in data-items.txt');
        process.exit(1);
    }
    const subjectColl  = subject.mapping[0];    // e.g. "users"
    const subjectField = subject.mapping[1];    // e.g. "username"
    //console.log(subjectColl, subjectField)
    //process.exit(0)

    // Step 4: build one rule for each row owned by the data subject
    const rules = [];
    for (const it of items) {
        if (it === subject || !it.ownedBy) {
            continue;
        }
        if (it.ownedBy !== subject.dataItem) {  // multi-level ownership is not handled
            console.log('Unsupported ownedBy:', it.ownedBy, '- nothing was deleted');
            process.exit(1);
        }
        // only delete or anonymize is allowed, a typo must not fall into the delete branch
        if (it.onDelete !== 'delete' && it.onDelete !== 'anonymize') {
            console.log('Unsupported onDelete:', it.onDelete, '- nothing was deleted');
            process.exit(1);
        }
        rules.push({ collection: it.mapping[0], field: it.mapping[1], onDelete: it.onDelete });
    }


    // RuleKeeper's own tables, the same for every app
    rules.push({ collection: 'principals', field: 'principal' });
    rules.push({ collection: 'entities',   field: 'entity' });
    //console.log('rules:', rules);


    // Step 5: connect to the database once (in interactive mode the connection stays open)
    const client = new MongoClient(mongoUrl);   // prepare a client
    await client.connect();     // connect
    const db = client.db(dbName);   // select database
    //console.log('connected to', db.databaseName);

    
    // check the database exists, otherwise a wrong DB_NAME looks like "user not found"
    const dbList = await client.db().admin().listDatabases();
    let dbExists = false;
    for (const d of dbList.databases) {
        if (d.name === dbName) {
            dbExists = true;
        }
    }
    if (!dbExists) {
        console.log('Database not found:', dbName, '(check DB_NAME)');
        await client.close();
        process.exit(1);
    }

    // check the subject collection exists in this database
    const colls = await db.listCollections({ name: subjectColl }).toArray();
    if (colls.length === 0) {
        console.log(`Collection not found: ${dbName}.${subjectColl}`);
        await client.close();
        process.exit(1);
    }


    // Step 6: one-time mode (same as before): erase one user, close, exit code 1 if it failed
    if (!interactive) {
        const ok = await eraseOne(db, rules, subjectColl, subjectField, inputName, dryRun);
        await client.close(); // close the connection
        if (!ok) {
            process.exit(1);
        }
        return;
    }

    // Step 7: interactive mode: keep the connection open, erase one user per line until "exit"
    console.log(`Deletion engine ready. Loaded ${rules.length} rules from data-items.txt.`);
    console.log(`Type a username (${subjectColl}.${subjectField}) to delete it, add --dry-run to only count, or type exit to quit.`);
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout, prompt: 'erase> ' });
    let rlClosed = false;                       // set to true once the input ends (Ctrl+C, Ctrl+D, or piped input runs out)
    rl.on('close', () => { rlClosed = true; });
    rl.on('SIGINT', () => rl.close());  // Ctrl+C also quits, and still closes the connection
    rl.prompt();
    for await (const raw of rl) {   // one typed line each time
        const words = raw.trim().split(/\s+/).filter(w => w !== '');
        if (words.length === 1 && words[0] === 'exit') {
            break;
        }
        if (words.length > 0) {    // an empty line is ignored
            const cmd = parseCommand(words);
            if (cmd.error) {
                console.log(cmd.error);
            } else {
                try {
                    await eraseOne(db, rules, subjectColl, subjectField, cmd.name, cmd.dryRun);
                } catch (err) {    // e.g. the database went down: report it, keep running
                    console.log('Error:', err.message);
                }
            }
        }
        if (!rlClosed) {    // the input may have ended while a deletion was running
            rl.prompt();
        }
    }
    if (!rlClosed) {
        rl.close();
    }
    await client.close();    // close the connection
    console.log('Connection closed. Bye.');
}

main();
