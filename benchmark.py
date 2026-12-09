import json, tracemalloc
from time import perf_counter
from collections import deque
from decimal import Decimal
from statistics import median
from main import Engine

def baseline(events):
    history=[]
    for t,a in events:
        history.append((t,a))
        active=[v for s,v in history if s>t-600]
        yield min(100,40*(len(active)>=5)+40*(a>=1000)+20*(sum(active)>=3000))

def optimized(events):
    e=Engine()
    for t,a in events: yield e.score('synthetic',a,t)

def run(n=3000):
    events=[(i,Decimal(10)) for i in range(n)]
    assert list(baseline(events))==list(optimized(events))
    result={}
    for f in (baseline,optimized):
        times=[]
        for _ in range(3):
            start=perf_counter(); list(f(events)); times.append(perf_counter()-start)
        tracemalloc.start()
        for _ in f(events): pass
        _,peak=tracemalloc.get_traced_memory();tracemalloc.stop()
        result[f.__name__]={'median_seconds':median(times),'peak_traced_bytes':peak}
    return {'events':n,'results':result}
if __name__=='__main__': print(json.dumps(run(),indent=2))
