import csv
from common import config as C, db, stack
from common import rk_client as rk


#try every violation and check which rulekeeper check stopped. User 0 no consent user 1 and 3 gave all 3
yes,no,other="user_1","user_0","user_3"

#(id, who logs in, method, path, body, expected)
cases=[
    ("V1",no,"GET","/blog-posts",{"username":no},"DENIED_DATA_TRANSFER"), #no consent
    ("V3","google","POST","/send-news-mails",None,"DENIED_DATA_TRANSFER"), #not everyone gave marketing
    ("V4",yes,"GET","/test-purpose-limitation",{"username":yes},"DENIED_DATA_TRANSFER"), #wrong purpose
    ("V5",yes,"GET","/test-maximum-data",{"username":yes},"DENIED_DATA_TRANSFER"), #more data than the purpose allows
    ("V6",yes,"POST","/send-news-mails",None,"DENIED_ACCESS_CONTROL"), #user on the advertiser's route
    ("V7","google","GET","/interests",{"username":yes},"DENIED_ACCESS_CONTROL"), #advertiser on a user route
    ("V8",yes,"GET","/interests",{"username":yes},"CONSENT_BANNER"), #no rulekeeper cookie
    ("V9",yes,"GET","/interests",{"username":other},"DENIED_OWNERSHIP"), #someone elses data
    ("V10",no,"GET","/interests",{"username":no},"DENIED_DATA_TRANSFER"), #forged cookie claiming consent
    ("V11a",yes,"PUT",f"/interests/{other}",{"interests":["Hacked"]},"DENIED_ACCESS_CONTROL"), #routes not in the policy
    ("V11b",yes,"POST",f"/send-news-mails/{other}",None,"DENIED_ACCESS_CONTROL"),
    ("V11c",yes,"GET","/protected",None,"DENIED_ACCESS_CONTROL"),]

#every case once and making sure v11 didnt change database
def run(cfg,rows):
    stack.reset(20,"half_consent")
    for vid,who,method,path,body,expected in cases:
        s=rk.login(who,"google" if who=="google" else "password")
        if vid=="V8":
            s.cookies.set("rulekeeper", None) #remove consent cookie
        if vid=="V10":
            rk.forge_cookie(s,["view blog","view interests","marketing"]) #claim consent the manager has no record of
        observed=rk.classify(rk.call(s, method,path,json=body))
        rows.append({"config":cfg,"id":vid,"request":f"{method} {path}","expected":expected,"observed":observed,"ok":observed==expected})
        print(cfg,vid,observed,"OK" if observed==expected else "differs")
    hacked=db.get_db()["users"].find_one({"username":other})["interests"]==["Hacked"]
    rows.append({"config":cfg,"id":"V11a-db","request":f"{other} interests","expected":"unchanged","observed":"changed" if hacked else "unchanged","ok":not hacked})

def main():
    rows=[]
    run("C",rows) #already current policy
    stack.use_policy(C.policyOriginal) #B: copy the original policy 
    try:
        run("B",rows)
    finally:
        stack.restore_policy() #put current policy in and build 
    with (C.resultsdir/"e1.csv").open("w",newline="") as f:
        w=csv.DictWriter(f,fieldnames=rows[0].keys())
        w.writeheader()
        w.writerows(rows)
    print(sum(r["ok"] for r in rows),"of",len(rows),"as expected")

if __name__=="__main__":
    main()