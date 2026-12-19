import csv
import itertools
import time
import requests
from common import config as C, db, stack
from common import rk_client as rk

#E2 CONSENT STUFF
both=[C.managerService,C.middlewareService]
needs={"/interests":"view interests","/blog-posts":"view blog"} #purpose each route needs (privacy_policy.json)
combos=[list(c) for n in range(4) for c in itertools.combinations(["view blog","view interests","marketing"],n)] #8 sets where user_i gets combos[i]
rows=[]

#log in and send one request
def ask(who,method,path,body=None,url=C.rulekeeperURL):
    s=rk.login(who,"google" if who=="google" else "password",url)
    return rk.call(s,method,path,json=body)

def save(part,case,expected,observed,seconds=""):
    rows.append({"part":part,"case":case,"expected":expected,"observed":observed,"seconds":seconds,"ok":expected==observed})
    print(part,case,observed,"OK" if expected==observed else "differs")

#A: normal requests get same answer with and without rulekeeper
def parity():
    me="user_7"
    mine=db.get_db()["users"].find_one({"username":me})["interests"] #write back the same interests so nothing changes
    for who,method,path,body in [(me,"GET","/interests",{"username":me}),(me,"GET","/blog-posts",{"username":me}),(me,"PUT",f"/interests/{me}",{"interests":mine}),("google","POST","/send-news-mails",None),(me,"GET","/logout",None)]:
        a=ask(who,method,path,body,C.baseURL)
        b=ask(who,method,path,body)
        same=a.status_code==b.status_code and sorted(a.text.split(";"))==sorted(b.text.split(";")) #mail list order may differ
        save("A",f"{method}{path}","SAME","SAME" if same else rk.classify(b))
    new={"username":"e2_new","password":"password","interests":mine,"email":"e2_new@test.com"}
    a=requests.post(C.baseURL+"/register",json=new)
    db.get_db()["users"].delete_one({"username":"e2_new"}) #so the second app can register the same user
    b=requests.post(C.rulekeeperURL+"/register",json=new,allow_redirects=False)
    save("A","POST /register","SAME","SAME" if a.status_code==b.status_code else rk.classify(b))

#B: every combination of consents on every route
def matrix():
    for i,consents in enumerate(combos):
        db.set_consent(f"user_{i}",consents)
    stack.restart(both) #only reads consent when starts
    for i,consents in enumerate(combos):
        for path,purpose in needs.items():
            expected="ALLOWED" if purpose in consents else "DENIED_DATA_TRANSFER"
            save("B",f"user_{i} [{'+'.join(consents)}] {path}",expected,rk.classify(ask(f"user_{i}","GET",path,{"username":f"user_{i}"})))
    save("B","mails while user_0 has no marketing","DENIED_DATA_TRANSFER",rk.classify(ask("google","POST","/send-news-mails")))

#ask every second for 40 s, stop once the answer is want
def poll(s,path,me,want):#mewant
    for t in range(40):
        got=rk.classify(rk.call(s,"GET",path,json={"username":me}))
        if got==want:
            break
        time.sleep(1)
    return got,t

#C: change consent while the stack runs then restart
def transitions():
    db.set_consent("user_7",["view interests","marketing"]) #withdraw view blog (no endpoint exists for this)
    db.set_consent("user_0",["view blog"]) #grant view blog
    flow=rk.login("user_1") #user_1 has only view blog
    flow.cookies.set("rulekeeper",None)
    save("C","no cookie shows banner","CONSENT_BANNER",rk.classify(rk.call(flow,"GET","/interests",json={"username":"user_1"})))
    r=requests.post(C.managerURL+"/consent/set-consent",params ={"purpose":"view interests"},verify=False) #what the banner's accept button does
    flow.cookies.set("rulekeeper",r.headers["Set-Cookie"].split(";")[0].split("=",1)[1])
    cases=[("withdraw in db",rk.login("user_7"),"/blog-posts","user_7","DENIED_DATA_TRANSFER"),
           ("grant in db",rk.login("user_0"),"/blog-posts","user_0","ALLOWED"),
           ("grant through banner",flow,"/interests","user_1","ALLOWED")]
    for name,s,path,me,want in cases:
        got,t=poll(s,path,me,want)
        save("C",name+" (no restart)",want,got,t)
    stack.restart(both)
    for name,s,path,me,want in cases:
        save("C",name+" (after restart)",want,rk.classify(rk.call(s,"GET",path,json={"username":me})))

def main():
    stack.reset(8,"full_consent",services=C.servicesRulekeeper+[C.baselineService]) #both apps on one database
    parity()
    matrix()
    transitions()
    with (C.resultsdir/"e2.csv").open("w",newline="") as f:
        w=csv.DictWriter(f,fieldnames=rows[0].keys())
        w.writeheader()
        w.writerows(rows)
    print(sum(r["ok"] for r in rows),"of",len(rows),"as expected")

if __name__=="__main__":
    main()