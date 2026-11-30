const { MongoClient } = require('mongodb');
const fs = require('fs'); 

async function main() {
    //get username
    const inputName = process.argv[2];
    // If username is empty, alarm
    if(!inputName){
        console.log('Username is empty, please give a username. Usage: node erase.js <username>');
        process.exit(1);
    }

    console.log(inputName);

    //read annotations
    const text = fs.readFileSync('annotations.txt', 'utf8');
    if(!text){
        console.log('annotations.txt is empty');
        process.exit(1);
    }

    //split annotations.txt by line, and restore it into 'annotations'
    const lines = text.split('\n');  
    const annotations = []                      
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
    console.log('annotations:', annotations);

    //connect to database, find the inputName
    const client = new MongoClient('mongodb://localhost:27017');  // Prepare a client
    await client.connect();                 // connect
    const db = client.db('auth_demo');         // select database
    console.log('connected to', db.databaseName);

    const users = db.collection('users');
    const user = await users.findOne({username: inputName});
    if(user === null){
        console.log('User not found:', inputName);
        await client.close();
        process.exit(1);
    }
    console.log(user);

    await client.close();                   // close the connection
}

main();