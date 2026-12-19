const fs = require('fs');
const path = require('path');

function main() {
    // 1. check whether --mermaid is given
    const mermaid = process.argv.includes('--mermaid');
    // 2. get the data-items file: the first argument that is not a --option,
    //  default: the parser output (BreezeBlogs); give a file for other examples, e.g. examples/accesses
    const args = process.argv.slice(2);
    const fileArg = args.find(a => !a.startsWith('--'));
    const itemsFile = fileArg || path.join(__dirname, '..', 'deletion-parser', 'data-items.txt');
    // 3. the expected edges (hand-written from the design), used by the check at the end
    //  file given: expected-edges.txt in the same folder; no file (BreezeBlogs): expected-edges-breezeblogs.txt here
    let expectedFile = path.join(__dirname, 'expected-edges-breezeblogs.txt');
    if (fileArg) {
        expectedFile = path.join(path.dirname(fileArg), 'expected-edges.txt');
    }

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

    // Step 3: build one edge for each row that has ownedBy, owns, accesses or accessedBy
    //  edges follow K9db's data ownership graph (DOG): they always point towards the data subject
    //  owned-by: same direction as the reference (blogposts.author -> users.username)
    //  owns: the other way round, still an owned-by edge (groups._id -> group_members.group_id,
    //   i.e. a group belongs to its members, although the reference is in group_members)
    //  accesses: the other way round, written as accessed-by (blogposts._id -> comments.blogpost_id,
    //   i.e. a blogpost is accessed by whoever owns the comment)
    //  accessedBy: same direction as the reference (shared_posts.shared_with -> users.username,
    //   i.e. a shared post is accessed by the user it is shared with)
    const edges = [];
    for (const it of items) {
        let type = '';
        let toName = '';
        let reversed = false;   // true when the edge is drawn against the reference
        if (it.ownedBy) {
            type = 'owned-by';
            toName = it.ownedBy;
        } else if (it.owns) {
            type = 'owned-by';
            toName = it.owns;
            reversed = true;
        } else if (it.accesses) {
            type = 'accessed-by';
            toName = it.accesses;
            reversed = true;
        } else if (it.accessedBy) {
            type = 'accessed-by';
            toName = it.accessedBy;
        } else {
            continue;   // this row has no edge
        }

        // find the row it points to, to get that row's collection and field
        const toRow = items.find(x => x.dataItem === toName);
        if (!toRow) {
            console.log(`Item not found: ${toName} (used by ${it.dataItem})`);
            process.exit(1);
        }
        if (reversed) {
            edges.push({ from: toRow.mapping, to: it.mapping, type: type, onDelete: it.onDelete });   // reversed, see above
        } else {
            edges.push({ from: it.mapping, to: toRow.mapping, type: type, onDelete: it.onDelete });
        }
    }

    // Step 3b: check that the owned-by edges have no cycle 
    // K9db requires the DOG to be acyclic and every path to end at a data subject (§4, §4.5)
    //  walk from each collection towards its owners; if we come back to a collection
    //  that is already on the current path, there is a cycle (A -> B -> A, or A -> A)
    const checked = [];                  // collections already checked, no cycle above them
    function walkUp(coll, path) {
        if (path.includes(coll)) {
            const cycle = path.slice(path.indexOf(coll)).concat(coll);
            console.log(`Cycle found: ${cycle.join(' -> ')}`);
            process.exit(1);
        }
        if (checked.includes(coll)) {
            return;
        }
        for (const e of edges) {
            if (e.type === 'owned-by' && e.from[0] === coll) {
                walkUp(e.to[0], path.concat(coll));
            }
        }
        checked.push(coll);
    }
    for (const e of edges) {
        walkUp(e.from[0], []);
    }

    // Step 4: turn each edge into one line, e.g. blogposts.author --owned-by (anonymize)--> users.username
    //  print them (text output only); the same lines are used by the check
    const edgeLines = [];
    for (const e of edges) {
        let label = e.type;
        if (e.onDelete) {
            label = `${e.type} (${e.onDelete})`;
        }
        edgeLines.push(`${e.from[0]}.${e.from[1]} --${label}--> ${e.to[0]}.${e.to[1]}`);
    }
    if (!mermaid) {
        for (const line of edgeLines) {
            console.log(line);
        }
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
    // text output: the level of each collection
    if (!mermaid) {
        console.log('');
        console.log('Levels (owned-by only):');
        for (const c of colls) {
            if (level[c] === undefined) {
                console.log(`${c}: not reached from ${root}`);
            } else {
                console.log(`${c}: ${level[c]}`);
            }
        }

        // Step 7: check the edges against the expected file
        //  order does not matter; spaces at both ends and empty lines are ignored
        console.log('');
        if (!fs.existsSync(expectedFile)) {
            console.log(`check: skipped (no expected file: ${expectedFile})`);
            return;
        }
        const expected = [];
        for (const raw of fs.readFileSync(expectedFile, 'utf8').split('\n')) {
            const line = raw.trim();
            if (line !== '') {
                expected.push(line);
            }
        }
        // missing = in the expected file but not built; extra = built but not in the expected file
        const missing = expected.filter(x => !edgeLines.includes(x));
        const extra = edgeLines.filter(x => !expected.includes(x));
        if (missing.length === 0 && extra.length === 0) {
            console.log(`check: correct (${edgeLines.length} edges)`);
            return;
        }
        console.log('check: wrong');
        for (const m of missing) {
            console.log(`missing: ${m}`);
        }
        for (const x of extra) {
            console.log(`extra:   ${x}`);
        }
        process.exit(1);
    }

    // Step 8 (--mermaid): print the graph as Mermaid text, to paste into mermaid.live
    //  first line = style settings; BT = bottom to top, so the data subject is at the top
    console.log('%%{init: {"theme": "default", "htmlLabels": true, '
        + '"themeVariables": {"edgeLabelBackground": "#ffffff"}, '
        + '"flowchart": {"htmlLabels": true, "curve": "linear", "nodeSpacing": 60, "rankSpacing": 70}}}%%');
    console.log('graph BT');
    // one node per collection, with its level
    for (const c of colls) {
        let label = '';
        if (c === root) {
            label = `${c}<br/>data subject`;
        } else if (level[c] === undefined) {
            label = `${c}<br/>not reached`;
        } else {
            label = `${c}<br/>level ${level[c]}`;
        }
        console.log(`    ${c}["${label}"]`);
    }
    // one arrow per edge: solid for owned-by, dashed for accessed-by
    for (const e of edges) {
        let label = `${e.from[1]} #8594; ${e.to[1]}`;   // #8594; = the arrow sign, plain ASCII so Windows won't garble it
        if (e.onDelete) {
            label = `${label}<br/>${e.onDelete}`;
        } else {
            label = `${label}<br/>${e.type}`;
        }
        let arrow = '-->';
        if (e.type === 'accessed-by') {
            arrow = '-.->';
        }
        console.log(`    ${e.from[0]} ${arrow}|"${label}"| ${e.to[0]}`);
    }
}

main();
