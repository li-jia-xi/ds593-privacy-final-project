from bson import ObjectId
from common import config as C, db

TARGET = "alice" #the user erase.js deletes in E3

#fixed, readable ids: first digit = collection (1 users, 2 blogposts, 3 consents, 4 principals, 5 entities, 6 advertisers)
def oid(n: int) -> ObjectId:
    return ObjectId(f"{n:024d}")


dataset = {
    "users": [
        ({"_id": oid(101), "username": "alice", "password": "password", "interests": ["Travel", "Food"], "email": "alice@test.com"},
         "delete", "the data subject's own record"),
        ({"_id": oid(102), "username": "bob", "password": "password", "interests": ["Travel"], "email": "bob@test.com"},
         "keep", "unrelated user"),
        ({"_id": oid(103), "username": "alice_2", "password": "password", "interests": ["Food"], "email": "alice_2@test.com"},
         "keep", "prefix trap: name starts with 'alice' but is a different user"),
        ({"_id": oid(104), "username": "carol", "password": "password", "interests": [], "email": "carol@test.com"},
         "keep", "unrelated user with no posts"),
    ],
    "blogposts": [
        ({"_id": oid(201), "interest": "Travel", "content": "A" * 200, "author": "alice"},
         "anonymize:author", "directly owned, on-delete anonymize"),
        ({"_id": oid(202), "interest": "Food", "content": "B" * 200, "author": "alice"},
         "anonymize:author", "directly owned, different interest"),
        ({"_id": oid(203), "interest": "Travel", "content": "Notes from alice on her trip", "author": "alice"},
         "anonymize:author", "owned AND mentions alice in content: author removed, mention stays"),
        ({"_id": oid(204), "interest": "Travel", "content": "C" * 200, "author": "bob"},
         "keep", "someone else's post"),
        ({"_id": oid(205), "interest": "Food", "content": "I agree with alice about this", "author": "bob"},
         "keep", "mentions alice but owned by bob: not alice's data to delete"),
        ({"_id": oid(206), "interest": "Food", "content": "D" * 200, "author": "alice_2"},
         "keep", "prefix trap: post by alice_2"),
        ({"_id": oid(207), "interest": "Travel", "content": "E" * 200},
         "keep", "already anonymized (no author field): must not be touched"),
    ],
    "consents": [
        ({"_id": oid(301), "dataSubject": "alice", "purposes": ["marketing", "view blog", "view interests"]},
         "delete", "alice's consent record (erase.js does not handle consents yet: expect MISSED)"),
        ({"_id": oid(302), "dataSubject": "bob", "purposes": ["view blog"]},
         "keep", "unrelated consent"),
        ({"_id": oid(303), "dataSubject": "alice_2", "purposes": ["marketing"]},
         "keep", "prefix trap"),
        ({"_id": oid(304), "dataSubject": "carol", "purposes": []},
         "keep", "user who withdrew everything"),
    ],
    "principals": [
        ({"_id": oid(401), "entity": "alice", "principal": "alice", "role": "User"},
         "delete", "RuleKeeper principal for alice"),
        ({"_id": oid(402), "entity": "bob", "principal": "bob", "role": "User"}, "keep", "unrelated"),
        ({"_id": oid(403), "entity": "alice_2", "principal": "alice_2", "role": "User"}, "keep", "prefix trap"),
        ({"_id": oid(404), "entity": "carol", "principal": "carol", "role": "User"}, "keep", "unrelated"),
        ({"_id": oid(405), "entity": "Advertisers", "principal": "google", "role": "Advertiser"},
         "keep", "advertiser: shared, not owned by any user"),
    ],
    "entities": [
        ({"_id": oid(501), "entity": "alice", "roles": ["Data Subject"]}, "delete", "RuleKeeper entity for alice"),
        ({"_id": oid(502), "entity": "bob", "roles": ["Data Subject"]}, "keep", "unrelated"),
        ({"_id": oid(503), "entity": "alice_2", "roles": ["Data Subject"]}, "keep", "prefix trap"),
        ({"_id": oid(504), "entity": "carol", "roles": ["Data Subject"]}, "keep", "unrelated"),
        ({"_id": oid(505), "entity": "Advertisers", "roles": ["Data Processor", "Data Controller"]},
         "keep", "advertiser entity"),
    ],
    "advertisers": [
        ({"_id": oid(601), "username": "google", "password": "google"}, "keep", "not owned by any user"),
    ],
}

expected={TARGET:{(coll,doc["_id"]):action for coll,entries in dataset.items() for doc,action,reason in entries if action!="keep"}}
targets=[TARGET] #for test_e3

reasons={(coll,doc["_id"]):reason for coll,entries in dataset.items() for doc,action,reason in entries} #expectations for each doc

#drop insert fresh data so every run is the same
def build(name:str=C.e3DBName):
    db.client().drop_database(name)
    database=db.get_db(name)
    for coll,entries in dataset.items():
        database[coll].insert_many([doc for doc,action,reason in entries]) #only the document, not the label
    return database

if __name__=="__main__":
    d=build()
    print({c:d[c].count_documents({}) for c in dataset}) #check inserted

    
#dataset written by claude
