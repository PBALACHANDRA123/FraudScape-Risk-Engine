import unittest
from main import Engine

class Extended(unittest.TestCase):
    def test_isolation_and_expiry(self):
        e = Engine()
        for i in range(5): e.score('a', 600, i)
        self.assertEqual(e.score('b', 1, 4), 0)
        self.assertEqual(e.score('a', 1, 604), 0)
    def test_order(self):
        e = Engine(); e.score('a', 1, 2)
        with self.assertRaises(ValueError): e.score('a', 1, 1)
