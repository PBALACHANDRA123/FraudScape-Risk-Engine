import sqlite3, unittest
from review import setup,queue,resolve,listing
class Cases(unittest.TestCase):
    def setUp(self):
        self.db=sqlite3.connect(':memory:')
        self.addCleanup(self.db.close)
        setup(self.db)
        self.tx=dict(account='a',time=1,id='tx1',cents=52000)
    def test_review_once(self):
        for _ in range(2):
            queue(self.db,dict(transactions=[self.tx]))
        self.assertEqual(len(listing(self.db)),1)
        key=listing(self.db)[0]['id']
        resolve(self.db,key,'escalate')
        self.assertEqual(listing(self.db)[0]['status'],'escalate')
        with self.assertRaises(ValueError):
            resolve(self.db,key,'dismiss')
    def test_collision_rolls_back(self):
        with self.assertRaises(ValueError):
            queue(self.db,dict(transactions=[self.tx,dict(self.tx,cents=99000)]))
        self.assertEqual(listing(self.db),[])
