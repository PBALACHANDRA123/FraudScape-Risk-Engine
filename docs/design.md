# Design

Per-account deque and Decimal running total. Amortized constant window maintenance under bounded arithmetic; explicit eviction scans accounts in O(A). Eviction requires a trusted monotonic event-time watermark and is not automatically scheduled. In-memory single-process API only. Benchmark compares against a deliberately simple full-history scan, not a historical implementation.
