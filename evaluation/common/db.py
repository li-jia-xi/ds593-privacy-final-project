import time 
from functools import lru_cache
from pymongo import MongoClient
from pymongo.errors import PyMongoError
from . import config as C

@lru_cache(maxsize=1) #one connection
def client() -> MongoClient:
    return MongoClient(C.mongoURL, serverSelectionTimeoutMS=3000)

def get_db(name:str = C.dbName): #database
    return client()[name]
#timeout in config
def wait_for_mongo(timeout: float=C.readyTimeout,name:str = C.dbName, coll: str = "users") ->None:
    deadline = time.time() + timeout
    while time.time() <deadline:
        try:
            if get_db(name)[coll].estimated_document_count()>0:
                return
        except PyMongoError:
            pass
        time.sleep(C.readyPoll)
    raise TimeoutError("not ready") 

#every collection, found at runtime (never a fixed list: unknown leftovers like consents must show up)
#returns {collection: {_id: document}}; accepts a database name or a Database object
def snapshot(database) -> dict:
    db = get_db(database) if isinstance(database, str) else database
    return {
        name: {doc["_id"]: doc for doc in db[name].find()}
        for name in sorted(db.list_collection_names()) #sorted: same order every run
        if not name.startswith("system.") #mongo's internal collections
    }

#purposes the user consented to; None = no consent record at all (not the same as [] = withdrew everything)
def get_consent(username: str, name: str = C.dbName) -> list[str] | None:
    doc = get_db(name)[C.consentsColl].find_one({C.consentSubject: username})
    if doc is None:
        return None
    return list(doc.get(C.consentPurposes, []))

#replace the user's purposes; [] withdraws all consent. creates the record if there is none (upsert)
def set_consent(username: str, purposes: list[str], name: str = C.dbName) -> None:
    if isinstance(purposes, str): #set_consent("u", "marketing") would store a string, not a list
        raise TypeError("purposes must be a list, e.g. ['marketing']")
    get_db(name)[C.consentsColl].update_many(
        {C.consentSubject: username},
        {"$set": {C.consentPurposes: list(purposes)}},
        upsert=True,
    )

#snapshot, get_consent, and set_consent extrapolation + bugfixes by claude