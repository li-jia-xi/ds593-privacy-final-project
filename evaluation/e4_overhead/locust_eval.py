import json
import os
import sys
from pathlib import Path
from locust import HttpUser, task, events 
import gevent
import requests
sys.path.insert(0,str(Path(__file__).resolve().parents[1])) #so locust can find common/
from common import config as C

enforced=os.environ.get("EVAL_ENFORCED","1")=="1" #0 = baseline
warmup=int(os.environ.get("EVAL_WARMUP_S","60")) #seocnds thrown away at start

users=json.loads((C.collectiondir/"users.json").read_text())
consents={c["dataSubject"]:c["purposes"] for c in json.loads((C.collectiondir/"consents.json").read_text())}
allGave=all("marketing" in consents[u["username"]] for u in users) #mails only allowed if everyone gave marketing

#what this request should do, True = served (200), False = denied by rulekeeper
def expect(allowed):
    return allowed or not enforced

#stats name, chosen before request
def label(path,allowed):
    return path if expect(allowed) else f"{path} [denied]"

#success = 200 if allowed, rulekeeper denial if no
def check(r,allowed):
    if expect(allowed):
        ok=r.status_code==200
    else:
        ok=r.status_code==404 and "Data Transfer not allowed" in (r.text or "")
    if ok:
        r.success()
    else:
        r.failure(f"got {r.status_code}")

class User(HttpUser):
    def on_start(self):
        u=users.pop()
        self.username=u["username"]
        self.consents=consents[self.username]

    @task
    def user_task(self):
        self.client.cookies.clear()
        with self.client.post("/login",json={"username":self.username,"password":"password","uuid":""},catch_response=True) as r:
            check(r,True)
        adCookie=requests.post(self.host+"/login",json={"username":"google","password":"google"}).cookies #not timed, like the authors
        blog="view blog" in self.consents
        with self.client.get("/blog-posts",json={"username":self.username},name=label("/blog-posts",blog),catch_response=True) as r:
            check(r,blog)
        interests="view interests" in self.consents
        with self.client.get("/interests",json={"username":self.username},name=label("/interests",interests),catch_response=True) as r:
            check(r,interests)
        with self.client.post("/send-news-mails",cookies=adCookie,name=label("/send-news-mails",allGave),catch_response=True) as r:
            check(r,allGave)

#reset stats
@events.test_start.add_listener
def start(environment,**kw):
    gevent.spawn_later(warmup,environment.stats.reset_all)