"""Local case queue for synthetic payments. Raw payment details are never stored."""
import argparse, hashlib, json, sqlite3, sys
from contextlib import closing
from engine import evaluate

def queue(db,payload):
    results=evaluate(payload)["transactions"]
    with db:
        for tx,result in zip(payload["transactions"],results):
            if not result["signals"]:
                continue
            txid=tx.get('id')
            if not isinstance(txid,str) or not txid.strip() or len(txid)>100:
                raise ValueError("Flagged payments require a stable synthetic id")
            key=hashlib.sha256(txid.encode()).hexdigest()
            fingerprint=hashlib.sha256(json.dumps(tx,sort_keys=True).encode()).hexdigest()
            db.execute("INSERT OR IGNORE INTO cases VALUES (?,?,?,?)",
                       (key,fingerprint,result["score"],json.dumps(result["signals"])))
            if db.execute("SELECT fingerprint FROM cases WHERE id=?",(key,)).fetchone()[0]!=fingerprint:
                raise ValueError("ID reused with different payment data")
    return results

def setup(db):
    db.executescript("""
    CREATE TABLE IF NOT EXISTS cases(id TEXT PRIMARY KEY,fingerprint TEXT,score INTEGER,reasons TEXT);
    CREATE TABLE IF NOT EXISTS decisions(id TEXT UNIQUE,decision TEXT CHECK(decision IN ('dismiss','escalate')),
       recorded_at TEXT DEFAULT CURRENT_TIMESTAMP);
    """)

def resolve(db,key,decision):
    if decision not in ('dismiss','escalate'):
        raise ValueError('Unknown decision')
    with db:
        if not db.execute("INSERT OR IGNORE INTO decisions(id,decision) SELECT id,? FROM cases WHERE id=?",(decision,key)).rowcount:
            raise ValueError("Case missing or already reviewed")

def listing(db):
    return [dict(id=k,score=s,signals=json.loads(r),status=d or 'pending',at=t)
            for k,s,r,d,t in db.execute("SELECT id,score,reasons,decision,recorded_at FROM cases LEFT JOIN decisions USING(id) ORDER BY score DESC,id")]

if __name__=='__main__':
    p=argparse.ArgumentParser()
    p.add_argument("action",choices=["ingest","list","escalate","dismiss"])
    p.add_argument("--case")
    p.add_argument("--db",default="review.sqlite3")
    a=p.parse_args()
    with closing(sqlite3.connect(a.db)) as db:
        setup(db)
        if a.action=="ingest":
            queue(db,json.load(sys.stdin))
        elif a.action!="list":
            resolve(db,a.case,a.action)
        print(json.dumps(listing(db),indent=2))
