import asyncio,hashlib,hmac,io,json,os,sys,tempfile,time,unittest,uuid,wave
from pathlib import Path
from unittest.mock import patch
sys.path.insert(0,str(Path(__file__).resolve().parents[1]/'backend'))
from bridge import make_app,Hub
from fastapi.testclient import TestClient

def wav_bytes():
    out=io.BytesIO()
    with wave.open(out,'wb') as w:w.setnchannels(1);w.setsampwidth(2);w.setframerate(24000);w.writeframes(b'\x00\x00'*24000)
    return out.getvalue()
class MusicTests(unittest.TestCase):
    def test_record_tracks_consent_auth_lyrics_and_mp3(self):
        with tempfile.TemporaryDirectory() as folder,patch.dict(os.environ,{'GUITAR_MUSIC_ROOT':folder}):
            app=make_app(str(Path(folder)/'db'),'secret','key','https://fixture.invalid')
            with TestClient(app) as c:
                sid=str(uuid.uuid4());url='/browser/recordings/'+sid;headers={'origin':'https://fixture.invalid'}
                self.assertEqual(c.post(url+'/begin',json={'song_id':'fixture'}).status_code,401)
                exp=str(int(time.time())+600);c.cookies.set('guitar_session',exp+'.'+hmac.new(b'secret',exp.encode(),hashlib.sha256).hexdigest())
                self.assertEqual(c.post(url+'/begin',headers=headers,json={'song_id':'fixture','upload_vocal':False}).status_code,200)
                self.assertEqual(c.put(url+'/vocal.wav',headers=headers,content=wav_bytes()).status_code,403)
                self.assertEqual(c.put(url+'/guitar.wav',headers=headers,content=wav_bytes()).status_code,200)
                log={'version':1,'session_id':sid,'song_id':'fixture','sample_rate':24000,'truncated':False,'entries':[{'type':'finished','at_ms':1000,'reason':'user_stop'}]}
                self.assertEqual(c.put(url+'/engine-log.json',headers=headers,json={**log,'lyrics':'PRIVATE'}).status_code,422)
                self.assertEqual(c.put(url+'/engine-log.json',headers=headers,json=log).status_code,200)
                done=c.post(url+'/finish',headers=headers);self.assertEqual(done.status_code,200,done.text)
                self.assertTrue((Path(done.json()['path'])/'mix.mp3').stat().st_size>1000)
                self.assertEqual(c.get(url+'/mix.mp3').status_code,200)
                self.assertEqual(c.post(url+'/finish',headers=headers).json(),done.json())
                self.assertEqual(c.post(url+'/begin',headers=headers,json={'song_id':'fixture','upload_vocal':True}).status_code,409)
                self.assertEqual(c.put(url+'/other.wav',headers=headers,content=wav_bytes()).status_code,404)
            app.state.hub.db.close()
    def test_original_score_save_get_revision_and_lyric_rejection(self):
        with tempfile.TemporaryDirectory() as folder,patch.dict(os.environ,{'GUITAR_MUSIC_ROOT':folder}):
            app=make_app(str(Path(folder)/'db'),'secret','key','https://fixture.invalid');headers={'Authorization':'Bearer key'}
            score={'id':'original','title':'Original','key':'C','bpm':60,'timeSignature':[4,4],'sections':[{'id':'a','name':'A','startBar':0,'endBar':0}],'bars':[{'index':0,'sectionId':'a','phraseIndex':0,'chords':[{'chord':'Cmaj7','beatStart':0,'beatLength':4}]}]}
            with TestClient(app) as c:
                self.assertEqual(c.post('/control/score',headers=headers,json={'action':'save','score':score}).status_code,422)
                for bpm in [60,70]:
                    score['bpm']=bpm;r=c.post('/control/score',headers=headers,json={'action':'save','original':True,'score':score});self.assertEqual(r.status_code,200,r.text)
                self.assertEqual(len(list((Path(folder)/'scores/revisions').glob('*.json'))),1)
                r=c.post('/control/score',headers=headers,json={'action':'get','song_id':'original'});self.assertEqual(r.json()['bpm'],70)
                score['bars'][0]['lyricCue']='PRIVATE';self.assertEqual(c.post('/control/score',headers=headers,json={'action':'save','original':True,'score':score}).status_code,422)
            app.state.hub.db.close()
    def test_expired_same_owner_reconnect_without_new_session_but_replaced_owner_fenced(self):
        with tempfile.TemporaryDirectory() as folder:
            h=Hub(str(Path(folder)/'db'));sid=h.claim('owner',None);h.db.execute('UPDATE owner SET expires=0');h.db.commit();self.assertEqual(h.claim('owner',sid),sid)
            h.db.execute('UPDATE owner SET expires=0');h.db.commit();other=h.claim('other',None);self.assertNotEqual(other,sid)
            with self.assertRaises(ValueError):h.claim('owner',sid)
            h.db.close()
if __name__=='__main__':unittest.main(verbosity=2)
