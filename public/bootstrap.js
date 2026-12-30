const status=document.querySelector('#status'),form=document.querySelector('#login');
async function boot(){
 if(!globalThis.AudioContext||!globalThis.AudioWorkletNode)throw Error('此浏览器不支持本地音频，请使用支持 AudioWorklet 的浏览器。');
 const r=await fetch('./session',{cache:'no-store'});
 if(!r.ok){form.hidden=false;status.textContent='输入你部署时设置的访问密钥。';return}
 form.hidden=true;await import('./engine/app.js');
 navigator.serviceWorker?.register('./sw.js?v=standalone-1',{scope:'./'}).catch(()=>{});
}
form.onsubmit=async e=>{e.preventDefault();try{const input=document.querySelector('#access-key');const r=await fetch('./session',{method:'POST',headers:{Authorization:`Bearer ${input.value}`}});input.value='';if(!r.ok)throw Error('访问密钥不正确，或请求来源不符。');await boot()}catch(e){status.textContent=e.message}};
document.querySelector('#logout').onclick=async()=>{await fetch('./session',{method:'DELETE'});location.reload()};
boot().catch(e=>status.textContent=e.message);
