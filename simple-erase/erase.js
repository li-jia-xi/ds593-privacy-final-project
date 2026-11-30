const { MongoClient } = require('mongodb');
const fs = require('fs'); 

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

    //read annotations
    const text = fs.readFileSync('annotations.txt', 'utf8');
    if(!text){
        console.log('annotations.txt is empty');
        process.exit(1);
    }

    //split annotations.txt by line, and store it into 'annotations'
    const lines = text.split('\n');  
    const annotations = [];                     
    for (const raw of lines) {             
        const line = raw.trim();            
        if (line === '' || line.startsWith('#')) {  
            continue;                     
        }

        const inside = line.slice(line.indexOf('(') + 1, line.indexOf(')')); 
        const parts = inside.split(','); 
        const collectionName = parts[0].trim(); 
        const fieldName = parts[1].trim(); 
        annotations.push({ collection: collectionName, field: fieldName });
    }
    //console.log('annotations:', annotations);

    //connect to database, find the inputName
    const client = new MongoClient('mongodb://localhost:27017');  // Prepare a client
    await client.connect();                 // connect
    const db = client.db('auth_demo');         // select database
    //console.log('connected to', db.databaseName);

    const users = db.collection('users');
    const user = await users.findOne({username: inputName});
    if(user === null){
        console.log('User not found:', inputName);
        await client.close();
        process.exit(1);
    }
    //console.log(user);

    console.log('Before deletion:');

    //count
    for (const annotation of annotations) {
        const coll = db.collection(annotation.collection);
        const n = await coll.countDocuments({ [annotation.field]: inputName });
        console.log(`${annotation.collection}: ${n}`);
    }
    // count the user document itself
    const nUsers = await users.countDocuments({ username: inputName });
    console.log(`users: ${nUsers}`);

    // dry run: only count, delete nothing
    if (dryRun) {
        console.log('Dry run: nothing was deleted.');
        await client.close();
        return;
    }

    //start timing
    const start = Date.now();

    // delete this user's documents in each annotated collection
    for (const annotation of annotations) {
        const coll = db.collection(annotation.collection);
        const result = await coll.deleteMany({ [annotation.field]: inputName });
        console.log(`deleted ${annotation.collection}: ${result.deletedCount}`);
    }

    // delete the user document itself, last
    const userResult = await users.deleteOne({username:inputName });
    console.log(`deleted users: ${userResult.deletedCount}`);

    //verified: all stuff is deleted or not
    let verified = true;
    for (const annotation of annotations){
        const coll = db.collection(annotation.collection);
        const left = await coll.countDocuments({ [annotation.field]: inputName }); //Record data that has not been deleted
        if (left != 0){
            console.log(`${annotation.collection} still has ${left} left`);
            verified = false;
        }
    }
    const userLeft = await users.countDocuments({username:inputName});
    if (userLeft != 0) {
        console.log(`users still has ${userLeft} left`);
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