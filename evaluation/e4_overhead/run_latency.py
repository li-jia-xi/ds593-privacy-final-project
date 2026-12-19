import csv
import json
import os
import subprocess
import sys
from common import config as C, stack

userCounts=[50,100,500]
scenarios=["full_consent","half_consent","no_consent"]
repeats=3
duration=180 #seconds measured, after the warm-up
outdir=C.resultsdir/"e4"

#a run only counts if locust wrote an aggregated row
def stats_ok(name):
    f=outdir/f"{name}_stats.csv"
    if not f.exists():
        return False
    with f.open(newline="") as fh:
        for row in csv.DictReader(fh):
            if row.get("Name")=="Aggregated":
                return int(row.get("Request Count") or 0)>0
    return False

#one run
def run(cfg,users,scenario,rep):
    conf=C.e4Configs[cfg]
    name=f"{cfg}_{users}_{scenario}_{rep}"
    if (outdir/f"{name}_done.json").exists(): #already ran restart skips (only written for valid runs)
        return
    print("running",name)
    warmup=60+users//10 #ramp-up takes users/10 sec, plus 60 sec
    info={"config":cfg,"desc":conf["desc"],"users":users,"scenario":scenario,"repeat":rep,"warmup_s":warmup,"duration_s":duration}
    try:
        stack.reset(users,scenario,services=conf["services"],url=conf["url"])
        env={**os.environ,"EVAL_ENFORCED":"0" if cfg=="A" else "1","EVAL_WARMUP_S":str(warmup)}
        p=subprocess.run([sys.executable,"-m","locust","-f",str(conf["locustfile"]),"--headless","--host",conf["url"],"-u",str(users),"-r","10","-t",f"{warmup+duration}s","--csv",str(outdir/name),"--csv-full-history","--only-summary"],env=env,capture_output=True,text=True)
        (outdir/f"{name}_log.txt").write_text(p.stdout+p.stderr)
        info["locust_code"]=p.returncode
        if not stats_ok(name):
            raise RuntimeError(f"no valid stats in {name}_stats.csv (see {name}_log.txt)")
    except Exception as e: #one bad run 
        info["error"]=f"{type(e).__name__}: {e}"
        (outdir/f"{name}_failed.json").write_text(json.dumps(info))
        print("FAILED",name,"-",info["error"])
        return
    (outdir/f"{name}_failed.json").unlink(missing_ok=True) #an earlier failure of this run is now fixed
    (outdir/f"{name}_done.json").write_text(json.dumps(info))

def main():
    global userCounts,repeats,duration,outdir
    args=sys.argv[1:]
    #--pilot: one run per config in own folder
    if "--pilot" in args:
        userCounts,repeats,duration,outdir=[50],1,60,C.resultsdir/"e4_pilot"
    cfgs=[a for a in args if a!="--pilot"] or ["A","B","C"]
    outdir.mkdir(parents=True,exist_ok=True)
    for cfg in cfgs:
        conf=C.e4Configs[cfg]
        swap=conf["policy"] is not None and conf["policy"]!=C.policyf #B: diff policy than the one in place
        #always build
        if swap:
            stack.use_policy(conf["policy"]) #copies the policy in first
        else:
            stack.build([s for s in conf["services"] if s!=C.mongoService]) #nothing to build bc of mongo
        try:
            for users in userCounts:
                for scenario in (["full_consent"] if cfg=="A" else scenarios): #no rulekeeper means consent doesnt matter
                    for rep in range(repeats):
                        run(cfg,users,scenario,rep)
        finally:
            if swap:
                stack.restore_policy()
    stack.compose("down","-v")

if __name__=="__main__":
    main()