from main import Engine
import unittest
class Tests(unittest.TestCase):
    def test_window(self):
        e=Engine()
        for i in range(4): self.assertEqual(e.score('a',10,i),0)
        self.assertEqual(e.score('a',10,4),40)
        self.assertEqual(e.score('a',10,604),0)
    def test_invalid(self):
        with self.assertRaises(ValueError): Engine().score('a',-1,0)
