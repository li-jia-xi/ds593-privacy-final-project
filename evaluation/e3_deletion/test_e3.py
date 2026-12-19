import csv
from common import config as C, db, engine
from e3_deletion.build_dataset import expected, targets, build
from e3_deletion.snapshot import diff, leftover_scan



#snapshot into erase.js into snapshot into compare with expected

#what should happen + what diff() saw
def verdict(exp:str,d:dict) -> str:
    status,fields=d["status"],d["fields"]
    if status=="added":
        return "UNEXPECTED_INSERT" #nothing should be added(?) i dont even know how this would happen but might as well
    if exp=="delete":
        return "OK" if status=="deleted" else "MISSED"
    if exp.startswith("anonymize:"):
        field=exp.split(":",1)[1] #"anonymize:author" should just be "author"
        if status=="changed" and fields==[field]:
            return "OK"
        if status=="deleted":
            return "WRONG_ACTION_DELETED" #removed instead of anonymized
        if status=="unchanged":
            return "MISSED"
        return "WRONG_ACTION_FIELDS" #other fields changed too
    #exp=="keep"
    if status=="unchanged":
        return "OK"
    if status=="deleted":
        return "ACCIDENTAL_DELETE"
    return "ACCIDENTAL_CHANGE"

def main():
    rows=[]
    for target in targets:
        database=build() #fresh data
        before=db.snapshot(database)
        r=engine.erase([target],C.e3DBName)
        after=db.snapshot(database)
        print(f"--- erase.js{target} (exit {r['code']}, took {r['took_ms']} ms)")
        print(r["out"].strip(),"\n")
        for coll,docs in diff(before,after).items():
            for _id,d in docs.items():
                exp=expected[target].get((coll,_id),"keep") #not listed = keep
                v=verdict(exp,d)
                rows.append({"target":target,"collection":coll,"_id":str(_id),"expected":exp,"observed":d["status"],"fields":";".join(d["fields"]),"verdict":v,"erase_exit":r["code"],"erase_ms":r["took_ms"]})
                if v!="OK":
                    print(f"{v:22} {coll}/{_id} expected={exp} observed={d['status']}{d['fields']}")
        #anything still pointing at the target, anywhere in the database
        for hit in leftover_scan(after,target):
            kind=f"LEFTOVER_{hit['kind'].upper()}"
            rows.append({"target":target,"collection":hit["collection"],"_id":str(hit["_id"]),"expected":"-","observed":"still present","fields":hit["field"],"verdict":kind,"erase_exit":r["code"],"erase_ms":r["took_ms"]})
            print(f"  {kind:22} {hit['collection']}/{hit['_id']} field={hit['field']}")
    out=C.resultsdir /"e3.csv"
    with out.open("w",newline="") as f:
        w=csv.DictWriter(f,fieldnames=list(rows[0]))
        w.writeheader()
        w.writerows(rows)
    problems=[row for row in rows if row["verdict"] not in ("OK","LEFTOVER_MENTION")] #mentions are info only
    print(f"\n{len(problems)} problems ->{out}")

if __name__=="__main__":
    main()
