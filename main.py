from collections import defaultdict, deque
from math import isfinite
from decimal import Decimal

class Engine:
    def __init__(self):
        self.windows = defaultdict(deque)
        self.totals = defaultdict(Decimal)

    def score(self, account, amount, time):
        if not account or not isfinite(amount) or amount < 0 or not isfinite(time):
            raise ValueError('Invalid input')
        q = self.windows[account]
        if q and time < q[-1][0]:
            raise ValueError('Out of order')
        while q and q[0][0] <= time - 600:
            self.totals[account] -= q.popleft()[1]
        amount = Decimal(str(amount))
        q.append((time, amount))
        self.totals[account] += amount
        return min(100, 40*(len(q)>=5) + 40*(amount>=1000) + 20*(self.totals[account]>=3000))

    def evict_inactive(self, watermark):
        """Explicit global event-time watermark; callers must not replay older events."""
        if not isfinite(watermark):
            raise ValueError('Invalid watermark')
        expired = [a for a, q in self.windows.items() if q[-1][0] <= watermark - 600]
        for a in expired:
            del self.windows[a]
            del self.totals[a]
        return len(expired)
