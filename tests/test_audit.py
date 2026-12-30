import hashlib,hmac,json,os,sys,tempfile,time,unittest,uuid
from pathlib import Path
from unittest.mock import patch
from fastapi.testclient import TestClient
sys.path.insert(0,str(Path(__file__).resolve().parents[1]/'backend'))
from bridge import make_app,Start

class AuditTests(unittest.TestCase):
    def test_opening_validation(self):
        b={'chords':[{'chord':'Dm7','beatLength':4}]}
        Start.model_validate(dict(song_id='improv',bars_per_phrase=1,progression=[b]))
        for args in [dict(song_id='song',progression=[b]),dict(song_id='improv',bars_per_phrase=2,progression=[b]),dict(song_id='improv',progression=[{**b,'lyrics':'private'}])]:
            with self.assertRaises(Exception):Start.model_validate(args)
    def test_log_persists_without_audio_and_is_prefix_monotonic(self):
        with tempfile.TemporaryDirectory() as root,patch.dict(os.environ,{'GUITAR_MUSIC_ROOT':root}):
            app=make_app(str(Path(root)/'db'),'secret','key','https://fixture.invalid')
            with TestClient(app) as c:
                sid=str(uuid.uuid4());url='/browser/recordings/'+sid+'/log';headers={'origin':'https://fixture.invalid'}
                log=dict(version=1,session_id=sid,song_id='improv',sample_rate=24000,truncated=False,entries=[dict(type='start',at_ms=0,bpm=60)])
                self.assertEqual(c.put(url,json=log,headers=headers).status_code,401)
                exp=str(int(time.time())+600);c.cookies.set('guitar_session',exp+'.'+hmac.new(b'secret',exp.encode(),hashlib.sha256).hexdigest())
                self.assertEqual(c.put(url,json=log,headers=headers).status_code,200)
                path=Path(root)/'recordings'/'journals'/(sid+'.json');self.assertTrue(path.exists());self.assertFalse((Path(root)/'recordings'/'.index').exists())
                newer={**log,'entries':log['entries']+[dict(type='finished',at_ms=5000,reason='agent_stop')]};self.assertEqual(c.put(url,json=newer,headers=headers).status_code,200)
                self.assertEqual(c.put(url,json=log,headers=headers).status_code,200);self.assertEqual(len(json.loads(path.read_text())['entries']),2)
                bad={**newer,'entries':[dict(type='start',at_ms=99),newer['entries'][1]]};self.assertEqual(c.put(url,json=bad,headers=headers).status_code,409)
                self.assertEqual(c.put(url,json={**newer,'lyrics':'private'},headers=headers).status_code,422)
