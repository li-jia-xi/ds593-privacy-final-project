import csv
import random
from common import config as C, db, engine

sizes=[100,1000,10000] #users in the database
postsPerUser=5
deletes=10 #users deleted per size /mode
outfile=C.resultsdir/"e4_deletion.csv"

#database with n users
def build(n):
    db.client().drop_database(C.e4DBName)
    d=db.get_db(C.e4DBName)
    names=[f"user_{i}" for i in range(n)]
    d.users.insert_many([{"username":u,"password":"password","email":u+"@test.com","interests":["Travel"]} for u in names])
    d.blogposts.insert_many([{"interest":"Travel","content":"x"*200,"author":u} for u in names for _ in range(postsPerUser)])
    d.principals.insert_many([{"entity":u,"principal":u,"role":"User"} for u in names])
    d.entities.insert_many([{"entity":u,"roles":["Data Subject"]} for u in names])
    d.consents.insert_many([{"dataSubject":u,"purposes":["view blog"]} for u in names])
    return names

def main():
    rows=[]
    for n in sizes:
        names=build(n)
        picked=random.Random(n).sample(names,2*deletes) #same users every run
        #one process per user, basicallywhat one erasure request costs on its own
        for u in picked[:deletes]:
            r=engine.erase([u],C.e4DBName)
            rows.append({"users":n,"mode":"single","user":u,"code":r["code"],"took_ms":r["took_ms"],"wall_ms":round(r["wall_ms"])})
        #one node process for many users no node start or connect per user
        r=engine.erase_interactive(picked[deletes:],C.e4DBName)
        if len(r["took_ms"])!=deletes:
            print("warning: expected",deletes,"timings, got",len(r["took_ms"]))
        for u,t in zip(picked[deletes:],r["took_ms"]):
            rows.append({"users":n,"mode":"interactive","user":u,"code":r["code"],"took_ms":t,"wall_ms":round(r["wall_ms"]/deletes)})
        left=db.get_db(C.e4DBName).users.count_documents({"username":{"$in":picked}})
        print(n,"users done,",left,"picked users left (should be 0)")
    with outfile.open("w",newline="") as f:
        w=csv.DictWriter(f,fieldnames=rows[0].keys())
        w.writeheader()
        w.writerows(rows)
    print("wrote",outfile)

if __name__=="__main__":
    main()