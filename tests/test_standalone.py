import os,sys,tempfile,unittest
from pathlib import Path
from unittest.mock import patch
from fastapi.testclient import TestClient
sys.path.insert(0,str(Path(__file__).resolve().parents[1]/'backend'))
from server import create_app

class StandaloneTests(unittest.TestCase):
    def test_login_origin_asset_control_and_logout(self):
        with tempfile.TemporaryDirectory() as d,patch.dict(os.environ,{'GUITAR_BROWSER_KEY':'b'*40,'GUITAR_CONTROL_KEY':'c'*40,'GUITAR_ORIGIN':'http://localhost:3072','GUITAR_DATA_DIR':d,'GUITAR_MUSIC_ROOT':d+'/music'}):
            with TestClient(create_app(),base_url='http://localhost:3072') as c:
                self.assertEqual(c.get('/guitar/').status_code,200)
                self.assertEqual(c.get('/guitar/engine/app.js').status_code,401)
                headers={'Origin':'http://localhost:3072','Authorization':'Bearer '+'b'*40}
                self.assertEqual(c.post('/guitar/session',headers={**headers,'Origin':'https://wrong.invalid'}).status_code,403)
                self.assertEqual(c.post('/guitar/session',headers=headers).status_code,204)
                self.assertEqual(c.get('/guitar/engine/app.js').status_code,200)
                self.assertEqual(c.get('/guitar/api/scores').status_code,200)
                self.assertEqual(c.get('/control/state').status_code,401)
                self.assertEqual(c.get('/control/state',headers={'Authorization':'Bearer '+'c'*40}).status_code,200)
                self.assertEqual(c.get('/control/state',headers={'Host':'127.0.0.1:3072','Authorization':'Bearer '+'c'*40}).status_code,200)
                self.assertEqual(c.get('/control/state',headers={'Host':'127.0.0.1:3072'}).status_code,401)
                self.assertEqual(c.delete('/guitar/session',headers={'Origin':'http://localhost:3072'}).status_code,204)
                self.assertEqual(c.get('/guitar/engine/app.js').status_code,401)
                self.assertEqual(c.get('/guitar/',headers={'Host':'wrong.invalid'}).status_code,400)
