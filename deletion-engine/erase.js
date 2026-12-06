const { MongoClient } = require('mongodb');
const fs = require('fs'); 
const path = require('path');

async function main() {
    //get username
    const inputName = process.argv[2];
    // 1. If username is empty, alarm
    if(!inputName){
        console.log('Username is empty, please give a username. Usage: node erase.js <username>');
        process.exit(1);
    }   
    // 2. check whether --dry-run is given
    const dryRun = process.argv.includes('--dry-run');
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


    //connect to database, find the inputName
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

    const users = db.collection(subjectColl);
    const user = await users.findOne({ [subjectField]: inputName });
    if (user === null) {
        console.log('User not found in database:', inputName);
        await client.close();
        process.exit(1);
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
        await client.close();
        return;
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

    await client.close();                   // close the connection

    if (!verified){
        process.exit(1);
    }
}

main();
