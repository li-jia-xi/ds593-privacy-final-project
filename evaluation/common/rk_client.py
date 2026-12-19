import base64
import json
import requests
from . import config as C

#which check from rulekeeper middleware
messages={
    "Access Denied: Data Transfer not allowed.":"DENIED_DATA_TRANSFER", #no consent / too much data / wrong purpose
    "Principal does own the data":"DENIED_OWNERSHIP", #someone elses data
    "Access Denied: Operation not allowed":"DENIED_ACCESS_CONTROL", #wrong role
    "Missing context in request":"MISSING_CONTEXT", #endpoint not in policy
}

def classify(resp):
    if "/consent/banner" in resp.headers.get("Location",""):
        return "CONSENT_BANNER" #cookie had no consent
    for text,outcome in messages.items():
        if text in resp.text:
            return outcome
    if resp.status_code==200:
        return "ALLOWED"
    return f"OTHER_{resp.status_code}"

#log in and session keeps same cookies
def login(username,password="password",base=C.rulekeeperURL):
    s=requests.Session()
    r=s.post(base+"/login",json={"username":username,"password":password,"uuid":""})
    r.raise_for_status()
    s.base=base
    return s

#one request NO REDIRECTS
def call(s,method,path,**kw):
    return s.request(method,s.base+path,allow_redirects=False,timeout=15,**kw)

#replace the consent cookie for a violation check 
def forge_cookie(s,purposes):
    s.cookies.set("rulekeeper",None)
    s.cookies.set("rulekeeper",base64.b64encode(json.dumps({"purpose":purposes,"uuid":""}).encode()).decode())
    return s