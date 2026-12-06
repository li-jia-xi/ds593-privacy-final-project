const fs = require('fs');
const path = require('path');

function main() {
    // 1. get the data-items file: from the command line, or the parser output by default
    const itemsFile = process.argv[2] || path.join(__dirname, '..', 'deletion-parser', 'data-items.txt');

    // Step 1: read the file and split it into lines
    const text = fs.readFileSync(itemsFile, 'utf8');
    if (!text) {
        console.log('data-items file is empty:', itemsFile);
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
        const it = JSON.parse(line);
        // every row needs a mapping [collection, field], otherwise it can't be a node
        if (!Array.isArray(it.mapping) || it.mapping.length !== 2) {
            console.log(`Bad mapping in ${it.dataItem}: need [collection, field]`);
            process.exit(1);
        }
        items.push(it);
    }
    //console.log('items:', items);

    // Step 3: build one edge for each row that has ownedBy or accesses
    const edges = [];
    for (const it of items) {
        let type = '';
        let toName = '';
        if (it.ownedBy) {
            type = 'owned-by';
            toName = it.ownedBy;
        } else if (it.accesses) {
            type = 'accesses';
            toName = it.accesses;
        } else {
            continue;   // this row has no edge
        }

        // find the row it points to, to get that row's collection and field
        const toRow = items.find(x => x.dataItem === toName);
        if (!toRow) {
            console.log(`Item not found: ${toName} (used by ${it.dataItem})`);
            process.exit(1);
        }
        edges.push({ from: it.mapping, to: toRow.mapping, type: type, onDelete: it.onDelete });
    }

    // Step 4: print each edge, e.g. blogposts.author --owned-by (anonymize)--> users.username
    for (const e of edges) {
        let label = e.type;
        if (e.onDelete) {
            label = `${e.type} (${e.onDelete})`;
        }
        console.log(`${e.from[0]}.${e.from[1]} --${label}--> ${e.to[0]}.${e.to[1]}`);
    }

    // Step 5: BFS from the data subject's collection, only along owned-by edges
    //  level 0 = the data subject, level 1 = owned by it, level 2 = owned by level 1, ...
    const subject = items.find(it => it.dataSubject === 1);
    if (!subject) {
        console.log('No data subject found');
        process.exit(1);
    }
    const root = subject.mapping[0];    // e.g. "users"
    const level = {};                   // collection -> level
    level[root] = 0;
    const queue = [root];
    while (queue.length > 0) {
        const cur = queue.shift();      // take the first one in the queue
        for (const e of edges) {
            // edge child --owned-by--> cur: the child is one level further than cur
            const child = e.from[0];
            if (e.type === 'owned-by' && e.to[0] === cur && level[child] === undefined) {
                level[child] = level[cur] + 1;
                queue.push(child);
            }
        }
    }

    // Step 6: print the level of each collection
    //  a collection that is not reached is not deleted together with the user
    const colls = [];
    for (const it of items) {
        if (!colls.includes(it.mapping[0])) {
            colls.push(it.mapping[0]);
        }
    }
    console.log('');
    console.log('Levels (owned-by only):');
    for (const c of colls) {
        if (level[c] === undefined) {
            console.log(`${c}: not reached from ${root}`);
        } else {
            console.log(`${c}: ${level[c]}`);
        }
    }
}

main();
