import json
import os 
import re
import subprocess
import sys
import tempfile
import time
from pathlib import Path
from . import config as C

#making this so I have one place to run erase.js graph.js and parser.py

took=re.compile(r"took (\d+) ms") #regex
#for erase.js
def _env(db_name:str,data_items) ->dict:
    return {**os.environ, "DB_NAME": db_name, "MONGO_URL": C.mongoURL, "DATA_ITEMS": str(data_items or C.dataitems)}

def erase(args: list[str], db_name: str, data_items=None,timeout:int =600)-> dict:
    time1=time.perf_counter()
    p=subprocess.run(["node", str(C.erasejs),*args], cwd=C.enginedir,env=_env(db_name,data_items),capture_output=True,text=True,timeout=timeout)
    m=took.search(p.stdout)
    #p.stdout is everything erase.js printed
    return {"code":p.returncode,"out":p.stdout+p.stderr,"wall_ms":(time.perf_counter()-time1)*1000, "took_ms":int(m.group(1)) if m else None}

#one node process + one db connection for all lines
def erase_interactive(lines: list[str], db_name: str, data_items=None,timeout:int =3600)-> dict:
    time1=time.perf_counter()
    p=subprocess.run(["node", str(C.erasejs),"--interactive"], cwd=C.enginedir,env=_env(db_name,data_items),input="\n".join(lines)+"\nexit\n",capture_output=True,text=True,timeout=timeout)
    #one "took N ms" per real deletion (dry runs and unknown users print none)
    return {"code":p.returncode,"out":p.stdout+p.stderr,"wall_ms":(time.perf_counter()-time1)*1000, "took_ms":[int(x) for x in took.findall(p.stdout)]}

def graph(data_items=None)->dict:
    args=[] if data_items is None else [str(data_items)]
    p=subprocess.run(["node",str(C.graphjs), *args],cwd=C.enginedir,capture_output=True,text=True, timeout=60)
    return {"code": p.returncode, "out": p.stdout+p.stderr}

#parser.py writes data-items.txt + quarantine.txt into the folder it runs in -> give it its own folder
def parse_manifest(manifest,out_dir: Path | None= None)->dict:
    out_dir=Path(out_dir or tempfile.mkdtemp(prefix="parser_")) #no folder= new temp folder
    p=subprocess.run([sys.executable, str(C.parserpy), str(Path(manifest).resolve())],cwd=out_dir,capture_output=True,text=True,timeout=60) #.resolve absolute path
    items_file = out_dir / "data-items.txt"
    quarantine = out_dir / "quarantine.txt"
    items=None #stays none if crash
    if items_file.exists():
        items = [json.loads(line) for line in items_file.read_text().splitlines() if line.strip()]
    return {"code":p.returncode,"out":p.stdout+p.stderr,"items":items,"items_file":items_file,"dir":out_dir,"quarantine":quarantine.read_text() if quarantine.exists() else ""}

#erase_interactive + parse_manifest fixes by claude