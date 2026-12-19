import shutil
import subprocess
import sys
import time
import requests
from . import config as C
from . import db

#run podman compose in the folder with .yml file
def compose(*args):
    subprocess.run(C.composeCmd+list(args),cwd=C.composeDir,check=True)

def build(services=C.servicesRulekeeper):
    compose("build",*services)

#fresh test data + empty database + containers started
def reset(users,scenario,services=C.servicesRulekeeper,url=C.rulekeeperURL):
    subprocess.run([sys.executable,"generate_testdata.py",str(users),scenario],cwd=C.rulekeeperdir,check=True)
    compose("down","-v")
    compose("up","-d",C.mongoService)
    db.wait_for_mongo()
    compose("up","-d","--no-deps",*services)
    wait_ready(url)

def restart(services,url=C.rulekeeperURL):
    compose("restart",*services)
    wait_ready(url)

#wait until app answers, then for policy load from manager
def wait_ready(url=C.rulekeeperURL):
    for _ in range(C.readyTimeout//C.readyPoll):
        try:
            requests.get(url+"/logout",timeout=3)
            time.sleep(10)
            return
        except requests.RequestException:
            time.sleep(C.readyPoll)
    raise TimeoutError(f"{url} not answering")

backup=C.policydir / "privacy_policy_current.json" #copy of the real policy while another one is in use

#put a different policy in place
def use_policy(policy_file):
    #leftover backup means last one still exists
    if backup.exists():
        raise RuntimeError(f"{backup} already exists: run restore_policy() first")
    shutil.copyfile(C.policyf,backup)
    shutil.copyfile(policy_file,C.policyf)
    build()

#put the real policy back
def restore_policy():
    if not backup.exists(): #nothing swapped, do nothing
        return
    shutil.copyfile(backup,C.policyf)
    backup.unlink()
    build()