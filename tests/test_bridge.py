import asyncio,hashlib,hmac,importlib.util,json,os,sys,tempfile,time,unittest
from unittest.mock import AsyncMock,patch
from types import SimpleNamespace
from pathlib import Path
sys.path.insert(0,str(Path(__file__).resolve().parents[1]/'backend'))
from bridge import Hub,State,Intent,make_app
from pydantic import ValidationError
from fastapi.testclient import TestClient

def state(sid):return dict(sessionId=sid,songId='private-id',playback='playing',position=dict(sectionId='verse1',phraseIndex=0),guitar=dict(style='gentle_strum',energy=.32),pendingIntent=None,eventCursor=0)
def event(sid,n,kind='section_started'):return dict(localSeq=n,type=kind,session_id=sid,phrase=0,section='verse1',timestamp=123456)
class JournalTests(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        self.tmp=tempfile.TemporaryDirectory();self.path=str(Path(self.tmp.name)/'journal.db');self.h=Hub(self.path);self.sid=self.h.claim('owner',None)
    async def asyncTearDown(self):self.h.db.close();self.tmp.cleanup()
    async def test_replay_restart_cursor(self):
        seq,cursor=await self.h.ingest('owner',state(self.sid),[event(self.sid,1,'user_started_singing')]);self.assertEqual(cursor,1)
        await self.h.ingest('owner',state(self.sid),[event(self.sid,1,'user_started_singing')]);self.assertEqual(self.h.cursor(),1)
        first=await self.h.events_after(0,0);self.assertEqual(len(first['events']),1);self.assertTrue((await self.h.events_after(first['cursor'],0))['timeout'])
        self.h.db.close();self.h=Hub(self.path);self.assertEqual(self.h.cursor(),1)
        await self.h.ingest('owner',state(self.sid),[event(self.sid,2)]);self.assertEqual((await self.h.events_after(1,0))['events'][0]['seq'],2)
    async def test_wait_no_lost_wakeup(self):
        task=asyncio.create_task(self.h.events_after(0,1000));await asyncio.sleep(.01);await self.h.ingest('owner',state(self.sid),[event(self.sid,1)]);self.assertEqual((await task)['cursor'],1)
    async def test_v2_compressed_events_and_legacy_cursor(self):
        await self.h.ingest('owner',state(self.sid),[event(self.sid,1,'song_started'),event(self.sid,2,'user_started_singing'),event(self.sid,3,'user_stopped_for_long'),event(self.sid,4,'user_resumed_singing')])
        r=await self.h.events_after(0,0);self.assertEqual([e['type'] for e in r['events']],['user_started_singing','user_stopped_for_long','user_resumed_singing']);self.assertEqual(r['cursor'],4)
        self.assertTrue((await self.h.events_after(4,0))['timeout'])
        with self.assertRaises(ValidationError):await self.h.ingest('owner',state(self.sid),[event(self.sid,5,'mic_energy')])
    async def test_gap_rejected_atomically(self):
        with self.assertRaises(ValueError):await self.h.ingest('owner',state(self.sid),[event(self.sid,1),event(self.sid,3)])
        self.assertEqual(self.h.cursor(),0)
    async def test_private_fields_and_low_level_events_rejected(self):
        with self.assertRaises(ValidationError):State.model_validate({**state(self.sid),'lyrics':'PRIVATE_CANARY'})
        with self.assertRaises(ValidationError):await self.h.ingest('owner',state(self.sid),[event(self.sid,1,'beat')])
        self.assertEqual(self.h.cursor(),0)
    async def test_owner_fencing_persists_after_restart(self):
        with self.assertRaises(ValueError):self.h.claim('second',None)
        self.h.db.close();self.h=Hub(self.path)
        with self.assertRaises(ValueError):self.h.claim('second',None)
        self.assertEqual(self.h.claim('owner',self.sid),self.sid)
        self.h.db.execute('UPDATE owner SET expires=0');self.h.db.commit();sid2=self.h.claim('second',None);self.assertNotEqual(sid2,self.sid)
        with self.assertRaises(ValueError):self.h.renew('owner')
        with self.assertRaises(ValueError):await self.h.ingest('owner',state(self.sid),[])
    async def test_global_sequence_across_sessions(self):
        await self.h.ingest('owner',state(self.sid),[event(self.sid,1)]);self.h.db.execute('UPDATE owner SET expires=0');self.h.db.commit();sid2=self.h.claim('second',None)
        await self.h.ingest('second',state(sid2),[event(sid2,1)]);self.assertEqual(self.h.cursor(),2)
    async def test_nine_mcp_tools(self):
        from mcp_client import mcp
        tools=await mcp.list_tools();self.assertEqual({t.name for t in tools},{'start','intent','wait','state','stop','fill','hold','tease','score'})
        schema=next(t for t in tools if t.name=='intent').inputSchema
        self.assertTrue({'harmony','session_id','target_phrase'}<=set(schema['properties']))
    async def test_harmonic_preview_is_bounded_and_private_fields_rejected(self):
        preview=dict(phraseIndex=1,sectionId='verse',mode='vocal',bars=[dict(barOffset=0,chords=[dict(chordIndex=0,chord='Cmaj7',originalChord='C',beatLength=4)])])
        raw={**state(self.sid),'harmony':[preview]};raw['guitar']['currentChord']='C'
        await self.h.ingest('owner',raw,[]);self.assertEqual(self.h.projection()['session']['harmony'][0]['bars'][0]['chords'][0]['chord'],'Cmaj7')
        for field in ['lyricCue','title','name','rawAudio']:
            private=json.loads(json.dumps(raw));private['harmony'][0]['bars'][0]['chords'][0][field]='PRIVATE_CANARY'
            with self.assertRaises(ValidationError):State.model_validate(private)
        for p in [-1,3]:
            invalid=json.loads(json.dumps(raw));invalid['harmony'][0]['phraseIndex']=p
            with self.assertRaises(ValidationError):State.model_validate(invalid)
        self.assertNotIn('PRIVATE_CANARY',self.h.owner()['state'])
    async def test_harmony_requires_binding_and_forbids_beat_control_or_lyrics(self):
        valid=dict(apply_at='next_phrase',session_id=self.sid,target_phrase=1,harmony=[dict(bar_offset=0,chord_index=0,chord='Cmaj7')])
        Intent.model_validate(valid)
        for key in ['session_id','target_phrase']:
            bad={**valid};bad.pop(key)
            with self.assertRaises(ValidationError):Intent.model_validate(bad)
        for key in ['beatStart','lyricCue','note']:
            bad=json.loads(json.dumps(valid));bad['harmony'][0][key]='PRIVATE_CANARY'
            with self.assertRaises(ValidationError):Intent.model_validate(bad)

class AuthTests(unittest.TestCase):
    def test_wait_returns_latest_bounded_state_without_adding_journal_events(self):
        with tempfile.TemporaryDirectory() as tmp:
            app=make_app(str(Path(tmp)/'db'),'fixture-secret','fixture-control','https://fixture.invalid')
            hub=app.state.hub;sid=hub.claim('fixture-owner',None);asyncio.run(hub.ingest('fixture-owner',state(sid),[]))
            with TestClient(app) as c:
                r=c.post('/control/wait',headers={'Authorization':'Bearer fixture-control'},json={'cursor':0,'timeoutMs':0})
                self.assertEqual(r.status_code,200);self.assertTrue(r.json()['timeout']);self.assertEqual(r.json()['events'],[]);self.assertEqual(r.json()['state']['session']['sessionId'],sid)
            hub.db.close()
    def test_handoff_is_private_and_at_most_once(self):
        with tempfile.TemporaryDirectory() as tmp:
            app=make_app(str(Path(tmp)/'db'),'fixture-secret','fixture-control','https://fixture.invalid',True)
            hub=app.state.hub;sid=hub.claim('fixture-owner',None);asyncio.run(hub.ingest('fixture-owner',state(sid),[]))
            exp=str(int(time.time())+600);cookie=exp+'.'+hmac.new(b'fixture-secret',exp.encode(),hashlib.sha256).hexdigest()
            client=AsyncMock();client.post.return_value=SimpleNamespace(raise_for_status=lambda:None)
            manager=AsyncMock();manager.__aenter__.return_value=client
            with patch.dict(os.environ,{'GUITAR_HANDOFF_URL':'https://fixture.invalid/handoff'}),patch('bridge.httpx.AsyncClient',return_value=manager),TestClient(app) as c:
                c.cookies.set('guitar_session',cookie)
                for _ in range(2):
                    result=c.post('/browser/handoff',headers={'origin':'https://fixture.invalid'},json={'owner':'fixture-owner','sessionId':sid});self.assertEqual(result.status_code,200);self.assertTrue(result.json()['delivered'])
                self.assertEqual(client.post.await_count,1);payload=client.post.call_args.kwargs['json'];self.assertEqual(set(payload),{'text'});self.assertIn('song_id=private-id',payload['text']);self.assertNotIn('lyricCue',payload['text'])
            hub.db.close()
    def test_http_and_ws_auth(self):
        with tempfile.TemporaryDirectory() as tmp:
            app=make_app(str(Path(tmp)/'db'),'fixture-secret','fixture-control','https://fixture.invalid')
            with TestClient(app) as c:
                self.assertEqual(c.get('/control/state').status_code,401)
                self.assertEqual(c.get('/control/state',headers={'Authorization':'Bearer fixture-control'}).status_code,200)
                self.assertEqual(c.post('/browser/handoff',json={}).status_code,401)
                with self.assertRaises(Exception):
                    with c.websocket_connect('/browser/ws',headers={'origin':'https://evil.invalid'}):pass
                self.assertEqual(c.post('/control/intent',headers={'Authorization':'Bearer fixture-control'},json={'apply_at':'next_bar','style':'fingerpick'}).status_code,422)
            app.state.hub.db.close()
if __name__=='__main__':unittest.main(verbosity=2)


