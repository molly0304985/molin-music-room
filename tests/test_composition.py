import asyncio,json,math,sys,tempfile,unittest,wave,array,subprocess
from pathlib import Path
sys.path.insert(0,str(Path(__file__).resolve().parents[1]/'backend'))
from composition_schema import AuthoredComposition
from bridge import EngineLog,Intent,Hub,State
from music_files import MusicFiles
from offline_render import OfflineRenderer

def fixture():
    notes=[dict(beat=0,string=5,fret=3,dur=1,voice='bass'),dict(beat=0,string=2,fret=1,dur=2,voice='melody',vel=.7),dict(beat=1,string=4,fret=2,dur=1,voice='bass'),dict(beat=1.5,string=3,fret=0,dur=1.5,voice='inner'),dict(beat=2,string=6,fret=3,dur=1,voice='bass'),dict(beat=2.5,string=2,fret=1,dur=1.5,voice='melody'),dict(beat=3,string=4,fret=2,dur=1,voice='bass'),dict(beat=3.5,string=3,fret=0,dur=.5,voice='inner')]
    return dict(id='v3-original-proof',bpm=120,key='C',timeSignature=[4,4],sections=[dict(id='loud',name='A',startBar=0,endBar=1,style='fingerpick',dyn='f'),dict(id='quiet',name='B',startBar=2,endBar=3,style='fingerpick',dyn='pp',rit={'from':2,'to':3,'target_bpm':60})],bars=[dict(index=i,sectionId='loud' if i<2 else 'quiet',phraseIndex=i//2,chords=[dict(chord='Cmaj7',beatStart=0,beatLength=4)],notes=notes) for i in range(4)])

class CompositionTests(unittest.IsolatedAsyncioTestCase):
    async def test_phrase_wait_wakes_without_journal_and_preserves_events(self):
        from test_bridge import state,event
        with tempfile.TemporaryDirectory() as root:
            h=Hub(str(Path(root)/'db'));sid=h.claim('owner',None);s=state(sid);s['mode']='improv'
            await h.ingest('owner',s,[])
            task=asyncio.create_task(h.events_after(0,1000,1,sid));await asyncio.sleep(.01)
            s['position']['phraseIndex']=1;await h.ingest('owner',s,[])
            self.assertTrue((await task)['phrase_reached']);self.assertEqual(h.cursor(),0)
            await h.ingest('owner',s,[event(sid,1)])
            result=await h.events_after(0,0,1,sid);self.assertEqual(result['cursor'],1);self.assertEqual(len(result['events']),1)
            with self.assertRaises(Exception):await h.events_after(1,0,1,'other-session')
            h.db.close()
    async def test_real_note_log_dynamics_tempo_and_stereo(self):
        with tempfile.TemporaryDirectory() as root:
            files=MusicFiles(root,EngineLog,AuthoredComposition);s=fixture();files.save_score(s);r=OfflineRenderer(files);job=r.start(s['id'],'normal_strum',.32,42);await r.tasks[job['render_id']];result=r.status(job['render_id']);self.assertEqual(result['status'],'completed',result)
            folder=Path(result['path']);log=json.loads((folder/'engine-log.json').read_text())['entries'];actual=[n for n in log if n['type']=='note' and n['bar']==0]
            self.assertEqual(sorted((n['beat'],n['string'],n['fret'],n['voice']) for n in actual),sorted((n['beat'],n['string'],n['fret'],n['voice']) for n in s['bars'][0]['notes']))
            bars=[x for x in log if x['type']=='bar'];self.assertEqual(bars[3]['duration_ms'],4000)
            self.assertEqual([x for x in log if x['type']=='chord'][-1]['chord'],'Cmaj7')
            with wave.open(str(folder/'guitar.wav')) as w:
                self.assertEqual(w.getframerate(),48000);samples=array.array('h',w.readframes(w.getnframes()))
            def rms(start,end):
                v=samples[int(start*48000):int(end*48000)];return math.sqrt(sum(x*x for x in v)/len(v))
            db=20*math.log10(rms(2.05,3.95)/rms(4.05,5.95));self.assertGreaterEqual(db,6)
            info=json.loads(subprocess.check_output(['ffprobe','-v','error','-show_entries','stream=sample_rate,channels','-of','json',str(folder/'mix.mp3')]))['streams'][0]
            self.assertEqual(info['sample_rate'],'48000');self.assertEqual(info['channels'],2)
    def test_reject_invalid_notes_and_private_fields(self):
        for patch in [dict(string=7),dict(fret=20),dict(beat=4),dict(technique='nh',fret=3),dict(technique='sl'),dict(lyrics='private')]:
            s=fixture();s['bars'][0]['notes'][0].update(patch)
            with self.assertRaises(Exception):AuthoredComposition.model_validate(s)
        s=fixture();s['bars'][0]['notes'][0]['beat']=1/3;AuthoredComposition.model_validate(s)
    def test_improv_accepts_material_but_not_meter_or_fermata(self):
        bar=dict(chords=[dict(chord='Bbmaj7',beatLength=4)],notes=[dict(beat=0,string=1,fret=1,dur=1,voice='melody')],texture='travis',dyn='p')
        Intent.model_validate(dict(apply_at='next_phrase',session_id='a',target_phrase=2,progression=[bar]))
        bar['notes'][0]['fermata']=True
        with self.assertRaises(Exception):Intent.model_validate(dict(apply_at='next_phrase',session_id='a',target_phrase=2,progression=[bar]))

if __name__=='__main__':unittest.main()
