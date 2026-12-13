"""Independent daily batches. This measures throughput, never fraud accuracy."""
import json, platform, time
from engine import evaluate
from workload import generate

def replay():
    durations, flags = [], 0
    for seed in range(100):
        batch = generate(seed)
        start = time.perf_counter_ns()
        rows = evaluate(batch)["transactions"]
        durations.append((time.perf_counter_ns()-start)/1e6)
        assert len(rows) == 1000
        flags += sum(bool(r["signals"]) for r in rows)
    return dict(source="synthetic seeds 0 through 99", rows=100000, flagged=flags,
                p95_batch_ms=sorted(durations)[94], batch_size=1000,
                python=platform.python_version(), arch=platform.machine())
if __name__ == "__main__":
    print(json.dumps(replay()))
