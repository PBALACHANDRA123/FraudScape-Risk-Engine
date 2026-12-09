import unittest
from fastapi.testclient import TestClient
from app import app
class API(unittest.TestCase):
    def test_transaction(self):
        c=TestClient(app)
        self.assertEqual(c.post('/transaction',json={'account':'api-test','amount':10,'timestamp':1}).json(),{'risk_score':0})
        self.assertEqual(c.post('/transaction',json={'account':'api-test','amount':-1,'timestamp':2}).status_code,400)
    def test_cleanup(self):
        from main import Engine
        e=Engine(); e.score('old',1,0); e.score('new',1,500)
        self.assertEqual(e.evict_inactive(600),1)
        self.assertNotIn('old',e.totals)
        self.assertIn('new',e.windows)
