# FraudScape-Risk-Engine

AI-assisted portfolio reconstruction; not original historical source code.

Rolling transaction window with illustrative heuristic risk scores. Uses synthetic data only. In-memory state is not persistent; inactive accounts are not globally evicted.

## Setup
Python 3.10+. Install dependencies: `pip install -r requirements.txt`.

## Tests
`python -m unittest -v`

## Documentation
See docs/design.md. Historical resume metrics are not independently reproduced.

API: `uvicorn app:app` then visit localhost:8000/docs.
