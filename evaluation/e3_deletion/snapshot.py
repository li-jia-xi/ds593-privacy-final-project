import re

def diff(before, after):
    out = {}
    all_colls =[]
    for coll in before:
        all_colls.append(coll)
    for coll in after:
        if coll not in before:
            all_colls.append(coll)
    all_colls.sort()

    for coll in all_colls:
        b= before.get(coll, {})
        a= after.get(coll, {})
        res= {}

        #every doc from before
        for id in b:
            if id not in a:
                res[id] = {"status": "deleted", "fields": []}
            else:
                changed = []
                #fields removed or changed
                for k in b[id]:
                    if k not in a[id] or b[id][k] != a[id][k]:
                        changed.append(k)
                #fields after
                for k in a[id]:
                    if k not in b[id]:
                        changed.append(k)
                changed.sort()
                if changed:
                    res[id] = {"status": "changed", "fields": changed}
                else:
                    res[id] = {"status": "unchanged", "fields": []}

        #only after added
        for id in a:
            if id not in b:
                res[id] = {"status": "added", "fields": []}

        out[coll] = res
    return out



#list
def makelist(obj, path, out):
    if type(obj) == str:
        out.append((path, obj))
    elif type(obj) == dict:
        for k in obj:
            if path == "":
                makelist(obj[k], k, out)
            else:
                makelist(obj[k], path + "." + k, out)
    elif type(obj) == list:
        for i in range(len(obj)):
            makelist(obj[i], path + "[" +str(i) +"]", out)


def leftover_scan(snap, username):
    hits = []
    for coll in snap:
        for _id in snap[coll]:
            strings = []
            makelist(snap[coll][_id], "", strings)
            for path, text in strings:
                if path == "_id":
                    continue
                if text == username:
                    hits.append({"collection": coll, "_id": _id, "field": path, "kind": "exact"})
                elif re.search(rf"\b{re.escape(username)}\b",text):
                    hits.append({"collection": coll, "_id": _id, "field": path, "kind": "mention"})
    return hits