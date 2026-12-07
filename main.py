from collections import defaultdict, deque
from math import isfinite
class Engine:
    def __init__(self): self.windows=defaultdict(deque)
    def score(self, account, amount, time):
        if not account or not isfinite(amount) or amount<0 or not isfinite(time): raise ValueError('Invalid input')
        q=self.windows[account]
        if q and time<q[-1][0]: raise ValueError('Out of order')
        while q and q[0][0]<=time-600: q.popleft()
        q.append((time,amount))
        return min(100,40*(len(q)>=5)+40*(amount>=1000)+20*(sum(a for _,a in q)>=3000))
