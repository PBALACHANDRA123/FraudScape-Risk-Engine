from fastapi import FastAPI, HTTPException
from pydantic import BaseModel
from threading import Lock
from main import Engine
app=FastAPI(); engine=Engine(); lock=Lock()
class Transaction(BaseModel):
    account:str
    amount:float
    timestamp:float
@app.post("/transaction")
def score(t:Transaction):
    try:
        with lock: return {"risk_score":engine.score(t.account,t.amount,t.timestamp)}
    except ValueError as e: raise HTTPException(400,str(e)) from e
