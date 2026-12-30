import asyncio,json,sys,tempfile,unittest
from pathlib import Path
sys.path.insert(0,str(Path(__file__).resolve().parents[1]/'backend'))
from composition_schema import AuthoredComposition
from bridge import Start,Intent,EngineLog
from music_files import MusicFiles
from offline_render import OfflineRenderer

class ArrangementTests(unittest.IsolatedAsyncioTestCase):
    def test_arrangement_contract(self):
        a={'bass_motion':'pedal','upper_motion':'open_resonance','density':.55,'melody':[{'bar':0,'beat':1.5,'dur':2.5,'pitch':'E4','phrase_accent':1.4}]}
        Start(song_id='improv',bars_per_phrase=1,progression=[{'chords':[{'chord':'C','beatLength':4}]}],arrangement=a,seed=42)
        with self.assertRaises(Exception):Intent(apply_at='next_phrase',arrangement=a)
        with self.assertRaises(Exception):Start(song_id='improv',arrangement={**a,'private_field':'canary'})
        with self.assertRaises(Exception):Start(song_id='improv',arrangement={**a,'density':1.1})
    async def test_synthetic_capo_arrangement_renders_with_decisions(self):
        score=json.loads((Path(__file__).resolve().parents[1]/'examples/arrangement-study.json').read_text(encoding='utf-8'))
        AuthoredComposition.model_validate(score)
        with tempfile.TemporaryDirectory() as root:
            files=MusicFiles(root,EngineLog,AuthoredComposition);files.save_score(score)
            renderer=OfflineRenderer(files);job=renderer.start(score['id'],'fingerpick',.32,42)
            await renderer.tasks[job['render_id']]
            result=renderer.status(job['render_id']);self.assertEqual(result['status'],'completed',result)
            folder=Path(result['path']);log=json.loads((folder/'engine-log.json').read_text(encoding='utf-8'))['entries']
            self.assertTrue(any(x['type']=='arrangement' for x in log))
            self.assertEqual(len([x for x in log if x['type']=='note' and x['voice']=='melody']),3)
            self.assertEqual(json.loads((folder/'mix-settings.json').read_text())['preset'],'room-v2')

if __name__=='__main__':unittest.main()
