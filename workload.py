"""Generate a replayable synthetic workload and measure engine latency only."""
import json
import platform
import random
from pathlib import Path
from statistics import median
from time import perf_counter_ns
from engine import evaluate


def generate(seed=42):
    rng = random.Random(seed)
    rows = []
    for _ in range(980):
        # Uneven activity, right-skewed purchase amounts, two peak periods.
        center = rng.choice([12, 19])
        second = int(rng.gauss(center*3600, 4800)) % 86400
        account = f"user-{int(120*rng.random()**1.6):03}"
        cents = min(200000, max(1, int(rng.lognormvariate(8, 1.15))))
        rows.append(dict(account=account, time=second, cents=cents))
    for i in range(4):
        for j in range(5):
            rows.append(dict(account=f"burst-{i}", time=42000+i*300+j*15, cents=26000))
    return {"transactions": sorted(rows, key=lambda x:x["time"])}


if __name__ == "__main__":
    data = generate()
    Path("workload.json").write_text(json.dumps(data, indent=2)+"\n")
    for _ in range(25):
        evaluate(data)
    times = []
    for _ in range(300):
        start = perf_counter_ns()
        result = evaluate(data)
        times.append((perf_counter_ns()-start)/1e6)
    print(json.dumps(dict(source="synthetic seed 42", platform=platform.system(),
                          arch=platform.machine(), python=platform.python_version(),
                          rows_per_batch=1000, repetitions=len(times), warmup=25,
                          median_ms=median(times), p95_ms=sorted(times)[284],
                          flagged=sum(bool(x["signals"]) for x in result["transactions"])),indent=2))
