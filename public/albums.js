const list=document.querySelector('#album-list'),status=document.querySelector('#status');

// 琴房名字、署名、起始日期:跟琴房主页「设置 → 琴房」里存的那份走,没存过就用原来的字。
try{
 const room=Object.assign({name:'茉林琴房',owners:'',since:''},JSON.parse(localStorage.getItem('molin.room')||'{}'));
 const parts=[room.since?room.since+' 起':'',room.owners,room.name].filter(Boolean);
 const ded=document.querySelector('.dedication');if(ded)ded.textContent=parts.join(' · ');
 const kick=document.querySelector('.kicker');
 if(kick&&room.name&&room.name!=='茉林琴房')kick.textContent=room.name;
 if(room.name)document.title='歌集 · '+room.name;
}catch{}
function fmt(sec){if(sec==null)return'';const m=Math.floor(sec/60),s=Math.round(sec%60);return m+'分'+String(s).padStart(2,'0')+'秒'}
function esc(t){return String(t).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]))}
let DATA=[];

async function load(){
 try{
  const r=await fetch('./api/recordings',{cache:'no-store'});
  if(r.status===401){status.textContent='还没连接吉他——去琴房主页输入访问密钥,回来这页就有歌了。';return}
  if(!r.ok)throw Error('读取失败('+r.status+')');
  DATA=(await r.json()).recordings;
  status.hidden=true;render();
 }catch(e){status.textContent=e.message}
}

function render(){
 if(!DATA.length){list.innerHTML='<p class="album-empty">还没有录好的曲子。第一首,从琴房开始。</p>';return}
 const rows=[...DATA].sort((a,b)=>(b.starred-a.starred)||((b.date+b.sid).localeCompare(a.date+a.sid)));
 list.innerHTML='';
 for(const t of rows)list.appendChild(card(t));
}

function card(t){
 const name=t.title||t.song_id;
 const el=document.createElement('article');
 el.className='album-card'+(t.starred?' starred':'');
 el.innerHTML=
  '<div class="album-head"><h2>'+(t.starred?'⭐ ':'')+esc(name)+'</h2><span class="album-date">'+esc(t.date)+'</span></div>'
 +'<p class="album-meta">'
 +  (t.complete?'<span class="badge">母带 '+fmt(t.duration_sec)+'</span>':'<span class="badge pending">未完成 · 缺轨</span>')
 +  (t.has_vocal?'<span class="badge voice">含人声</span>':'')
 +  '<span class="badge dim">'+esc(t.song_id)+'</span>'
 +'</p>'
 +(t.complete&&t.mix_bytes?'<audio controls preload="none" src="./api/recordings/'+t.sid+'/mix.mp3"></audio>':'')
 +'<div class="album-row">'
 +  '<input class="album-title" maxlength="60" placeholder="给它起个名…" value="'+esc(t.title)+'">'
 +  '<button type="button" class="album-btn save">存名字</button>'
 +  (t.complete&&t.mix_bytes?'<a class="album-btn dl" href="./api/recordings/'+t.sid+'/mix.mp3" download="mix-'+t.date+'.mp3">下载</a>':'')
 +  '<button type="button" class="album-btn pin'+(t.starred?' starred':'')+'">'+(t.starred?'★ 已置顶':'☆ 置顶')+'</button>'
 +  '<button type="button" class="album-btn del">删除</button>'
 +'</div>';

 el.querySelector('.save').onclick=async()=>{
  const input=el.querySelector('.album-title');
  const r=await fetch('./api/recordings/'+t.sid+'/title',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({title:input.value})});
  if(r.ok){t.title=input.value.trim()||t.song_id;input.dataset.saved='1';input.placeholder='已保存';el.querySelector('h2').textContent=(t.starred?'⭐ ':'')+esc(t.title)}
  else{const j=await r.json().catch(()=>({}));status.hidden=false;status.textContent='没存上:'+(j.detail||r.status)}
 };
 el.querySelector('.pin').onclick=async()=>{
  const r=await fetch('./api/recordings/'+t.sid+'/star',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({starred:!t.starred})});
  if(r.ok){t.starred=!t.starred;render()}
 };
 const del=el.querySelector('.del');
 del.onclick=async()=>{
  if(!del.dataset.arm){
   del.dataset.arm='1';del.textContent='确认删除?';del.classList.add('armed');
   setTimeout(()=>{if(del.isConnected){del.dataset.arm='';del.textContent='删除';del.classList.remove('armed')}},4000);
   return;
  }
  const r=await fetch('./api/recordings/'+t.sid,{method:'DELETE'});
  if(r.ok){DATA=DATA.filter(x=>x.sid!==t.sid);render()}
  else{const j=await r.json().catch(()=>({}));status.hidden=false;status.textContent='没删成:'+(j.detail||r.status)}
 };
 return el;
}

load();
