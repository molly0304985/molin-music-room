import asyncio,json,os,sys,tempfile,unittest,wave
from pathlib import Path
sys.path.insert(0,str(Path(__file__).resolve().parents[1]/'backend'))
from bridge import EngineLog,AuthoredScore
from music_files import MusicFiles
from offline_render import OfflineRenderer

class OfflineTests(unittest.IsolatedAsyncioTestCase):
    async def test_real_samples_without_browser(self):
        with tempfile.TemporaryDirectory() as root:
            files=MusicFiles(root,EngineLog,AuthoredScore)
            score=dict(id='offline-original-test',bpm=120,key='C',timeSignature=[4,4],sections=[dict(id='a',name='A',startBar=0,endBar=1)],bars=[dict(index=i,sectionId='a',phraseIndex=i,chords=[dict(chord=c,beatStart=0,beatLength=4)]) for i,c in enumerate(['Cmaj7','Dm7'])])
            files.save_score(score);renderer=OfflineRenderer(files)
            job=renderer.start(score['id'],'fingerpick',.4,42)
            with self.assertRaises(Exception):renderer.start(score['id'],'fingerpick',.4,42)
            await renderer.tasks[job['render_id']]
            result=renderer.status(job['render_id']);self.assertEqual(result['status'],'completed',result)
            self.assertEqual(result['finishReason'],'score_end');self.assertGreater(result['peak'],.001)
            folder=Path(result['path']);self.assertGreater((folder/'mix.mp3').stat().st_size,1000)
            self.assertFalse((folder/'vocal.wav').exists())
            with wave.open(str(folder/'guitar.wav')) as w:self.assertEqual(w.getframerate(),48000);self.assertGreater(w.getnframes(),96000)
            log=json.loads((folder/'engine-log.json').read_text());self.assertTrue(any(x['type']=='finished' and x['reason']=='score_end' for x in log['entries']))
            self.assertEqual(OfflineRenderer(files).status(job['render_id'])['status'],'completed')
            files.atomic(folder/'render-status.json',b'{"status":"rendering"}')
            self.assertEqual(OfflineRenderer(files).status(job['render_id'])['status'],'failed')

if __name__=='__main__':unittest.main()
