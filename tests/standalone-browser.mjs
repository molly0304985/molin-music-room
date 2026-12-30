import {chromium} from 'playwright';
import {spawn} from 'node:child_process';
import {mkdtemp,rm,mkdir,readFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
import assert from 'node:assert/strict';
const data=await mkdtemp(join(tmpdir(),'guitar-test-')),port=process.env.TEST_PORT||'3088',origin=`http://localhost:${port}`;
const env={...process.env,GUITAR_BROWSER_KEY:'browser-fixture-'.repeat(4),GUITAR_CONTROL_KEY:'control-fixture-'.repeat(4),GUITAR_ORIGIN:origin,GUITAR_PORT:port,GUITAR_HOST:'127.0.0.1',GUITAR_DATA_DIR:data,GUITAR_MUSIC_ROOT:join(data,'music'),GUITAR_HANDOFF_URL:'',PYTHONUTF8:'1'};
const python=process.env.PYTHON||'python';
const server=spawn(python,['backend/server.py'],{env,stdio:['ignore','ignore','pipe']});let serviceErrors='';server.stderr.on('data',x=>serviceErrors+=x);
let browser,client;
const pending=new Map();let id=0,input='';
async function rpc(method,params){return new Promise((resolve,reject)=>{const n=++id,timer=setTimeout(()=>reject(Error('MCP timeout '+method)),70000);pending.set(n,{resolve,reject,timer});client.stdin.write(JSON.stringify({jsonrpc:'2.0',id:n,method,params})+'\n')})}
async function call(name,args={}){const r=await rpc('tools/call',{name,arguments:args});assert(!r.isError,JSON.stringify(r));return r.structuredContent??JSON.parse(r.content.find(x=>x.type==='text').text)}
try{
 for(let i=0;i<100;i++){try{if((await fetch(origin+'/healthz')).ok)break}catch{}if(i===99)throw Error(serviceErrors);await new Promise(r=>setTimeout(r,100))}
 client=spawn(python,['backend/mcp_client.py'],{env:{...env,GUITAR_CONTROL_URL:origin},stdio:['pipe','pipe','ignore']});
 client.stdout.on('data',x=>{input+=x;let i;while((i=input.indexOf('\n'))>=0){const line=input.slice(0,i);input=input.slice(i+1);try{const m=JSON.parse(line),p=pending.get(m.id);if(p){clearTimeout(p.timer);pending.delete(m.id);m.error?p.reject(Error(JSON.stringify(m.error))):p.resolve(m.result)}}catch{}}});
 await rpc('initialize',{protocolVersion:'2024-11-05',capabilities:{},clientInfo:{name:'guitar-test',version:'1'}});client.stdin.write(JSON.stringify({jsonrpc:'2.0',method:'notifications/initialized'})+'\n');
 const ts=await rpc('tools/list',{});assert.equal(ts.tools.length,9);assert(ts.tools.find(x=>x.name==='start').inputSchema.properties.progression);assert(ts.tools.find(x=>x.name==='start').inputSchema.properties.arrangement);
 browser=await chromium.launch({headless:true,...(process.env.CHROMIUM_PATH?{executablePath:process.env.CHROMIUM_PATH}:{})});
 const context=await browser.newContext({viewport:{width:393,height:659}}),page=await context.newPage(),errors=[];page.on('pageerror',e=>errors.push(e.message));
 await page.goto(origin+'/guitar/');await page.locator('#access-key').fill(env.GUITAR_BROWSER_KEY);await page.locator('#login button').click();await page.waitForFunction(()=>!document.querySelector('#hand').disabled);
 assert.equal(await page.locator('#upload-vocal').isChecked(),false);assert.equal(await page.locator('#record-vocal').isChecked(),false);
 await mkdir('evidence',{recursive:true});await page.screenshot({path:'evidence/portrait.png',fullPage:true});await page.setViewportSize({width:852,height:343});await page.screenshot({path:'evidence/landscape.png',fullPage:true});
 await page.locator('#mic').uncheck();await page.locator('#mode').selectOption('improv');await page.locator('#hand').click();await page.waitForFunction(()=>document.querySelector('#hand').textContent==='吉他已就绪');
 const progression=['Dm7','G7'].map(chord=>({chords:[{chord,beatLength:4}]}));
 assert.equal((await call('start',{song_id:'improv',bpm:120,bars_per_phrase:2,progression,arrangement:{bass_motion:'pedal',upper_motion:'drone',density:.55},seed:42})).status,'applied');
 await page.waitForFunction(()=>window.guitarDiagnostics.session.guitar.currentChord==='Dm7');const sid=(await call('state')).session.sessionId;
 await page.waitForFunction(()=>window.guitarDiagnostics.session.position.phraseIndex===1);assert.equal(await page.locator('#chord').textContent(),'Dm7');
 await page.locator('#wait').click();await page.waitForFunction(()=>window.guitarDiagnostics.session.playback==='vamping');const pos=await page.evaluate(()=>window.guitarDiagnostics.session.position.barIndex);
 await page.waitForTimeout(1000);assert.equal(await page.evaluate(()=>window.guitarDiagnostics.session.position.barIndex),pos);await page.locator('#resume').click();await page.waitForFunction(()=>window.guitarDiagnostics.session.playback==='playing');
 await call('stop',{style:'natural'});await page.waitForFunction(()=>window.guitarDiagnostics.session.playback==='ended');
 await page.waitForFunction(()=>document.querySelector('#record-status').textContent.includes('已保存到'));
 const journal=JSON.parse(await readFile(join(data,'music','recordings','journals',sid+'.json'),'utf8'));assert(journal.entries.some(x=>x.type==='finished'));
 const score={id:'original-smoke',bpm:120,key:'C',timeSignature:[4,4],sections:[{id:'a',name:'A',startBar:0,endBar:0}],bars:[{index:0,sectionId:'a',phraseIndex:0,chords:[{chord:'Cmaj7',beatStart:0,beatLength:4}]}]};
 await call('score',{action:'save',original:true,score});const job=await call('score',{action:'render',song_id:score.id});let result;
 for(let i=0;i<40;i++){result=await call('score',{action:'status',render_id:job.render_id});if(result.status!=='rendering')break;await page.waitForTimeout(500)}
 assert.equal(result.status,'completed',JSON.stringify(result));assert((await readFile(result.mp3_path)).length>1000);assert.equal(errors.length,0,errors.join(';'));
 console.log('PASS: independent login, 9 MCP tools, opening/repeat, vamp/resume, recording/audit, offline MP3, mobile layouts');
}finally{
 await browser?.close();client?.stdin.end();client?.kill();for(const p of pending.values())clearTimeout(p.timer);
 const closed=new Promise(r=>server.once('exit',r));server.kill();await closed;
 await rm(data,{recursive:true,force:true,maxRetries:5,retryDelay:200});
}
