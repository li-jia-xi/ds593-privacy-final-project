import os
from pathlib import Path


eroot = Path(__file__).resolve().parents[1]
rroot = eroot.parent

#RULEKEEPER AND BREEZEBLOGS
rulekeeperdir = rroot / "breezeblogs_rulekeeper"
appdir = rulekeeperdir / "breezeblogs" #app
collectiondir = rulekeeperdir / "mongodb_setup" / "collections" #seed json
policyf = appdir / "privacy_policy.json" #policy being enforced

#FOR DELETION
enginedir = rroot / "deletion_project" / "deletion-engine" 
erasejs = enginedir / "erase.js" #one user deletion
graphjs = enginedir / "graph.js" #builds/checks graph
complexex = enginedir / "complex-example" #ownership ex
cycleex = enginedir / "cycle-example" #ex to be rejected
parserdir = rroot / "deletion_project" / "deletion-parser"
parserpy = parserdir / "parser.py" #manifest into data-items.txt
manifestideal = parserdir / "gdpr_manifest_ideal.txt" #manifest with ownership lines
dataitems = parserdir / "data-items.txt" #what erase.js reads

#RESULTS
resultsdir = eroot / "eval_results"
resultsdir.mkdir(exist_ok=True)

#RUNNING
rulekeeperURL = "http://localhost:3000" #breezeblogs rulekeeper middleware
baseURL = "http://localhost:3002" #breezeblogs no rulekeeper
managerURL = "https://localhost:3031" #rulekeeper manager


#MONGO
mongoHost = os.environ.get("MONGO_HOST", "localhost")
mongoPort = int(os.environ.get("MONGO_PORT", "27017"))
mongoURL  = os.environ.get("MONGO_URL", f"mongodb://{mongoHost}:{mongoPort}")
dbName    = os.environ.get("DB_NAME", "auth_demo")   # the app's database
e3DBName  = "e3_test"                                # separate database for deletion tests 

e4DBName = "e4_deletion"

#CONSENTS (RuleKeeperManager/models/consents.js; same auth_demo database as the app)
consentsColl = "consents"
consentSubject = "dataSubject"
consentPurposes = "purposes"

#COMPOSE
composeCmd = ["podman", "compose"] #list, so subprocess.run needs no shell
composeDir = rulekeeperdir #docker-compose.yml and the Dockerfiles are here: run compose from this folder
composeFile = composeDir / "docker-compose.yml"
composeProject = "breezeblogs_rulekeeper" #default = folder name; containers are named <project>-<service>-1

#SERVICES (names from docker-compose.yml)
mongoService = "mongo_db"
managerService = "rulekeeper_manager"
middlewareService = "rulekeeper_middleware" #breezeblogs + rulekeeper, port 3000
baselineService = "breezeblogs" #breezeblogs without rulekeeper, port 3002

servicesBaseline = [mongoService, baselineService]
servicesRulekeeper = [mongoService, managerService, middlewareService]

#WAITING FOR THE STACK
readyTimeout = 180 #s; the middleware alone sleeps 30 s before it starts
readyPoll = 3 #s between checks

#POLICY VERSIONS
#the manager COPIES privacy_policy.json at build time (Dockerfile_manager),
#so switching policy = put the file at policyf, then rebuild rulekeeper_manager
policydir = eroot / "policies"
policyOriginal = policydir / "privacy_policy_original.json" #git show 449936a, before the author field
policyCurrent = policyf #with blogposts author (commit 304e556)

#LOCUST FILES (the authors')
locustRulekeeper = rulekeeperdir / "locustfile.py"
locustBaseline = rulekeeperdir / "locust_without_rulekeeper.py"
#ours: used for every E4 config (the authors' files hide failures and reset stats at a fixed 180 s)
locustEval = eroot / "e4_overhead" / "locust_eval.py"

#E4 CONFIGS: one place that says what each label means
e4Configs = {
    "A": {"desc": "baseline, no rulekeeper", "services": servicesBaseline, "url": baseURL,
          "policy": None, "locustfile": locustEval},
    "B": {"desc": "rulekeeper, original policy", "services": servicesRulekeeper, "url": rulekeeperURL,
          "policy": policyOriginal, "locustfile": locustEval},
    "C": {"desc": "rulekeeper, policy with author/ownership", "services": servicesRulekeeper, "url": rulekeeperURL,
          "policy": policyCurrent, "locustfile": locustEval},
    #D (deletion timing) runs erase.js against e4DBName, no stack config needed
}

#disclaimer - from mongo onwards was extrapolated by claude