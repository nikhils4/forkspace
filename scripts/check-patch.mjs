// What a window builds from patches must equal the step on the server, whatever changed: npm run check:patch
import assert from 'node:assert/strict';const{slim,applyPatch,forgetSent}=await import('../shared/nodepatch.ts');
let patches=0,full=0;for(let seed=1;seed<=300;seed++){let x=seed*7919;const r=n=>(x=(x*1103515245+12345)%2147483648)%n;forgetSent();
 const n={id:'a',kind:'turn',status:'running',events:[],prompt:'p'};const wins=[];const join=()=>wins.push(JSON.parse(JSON.stringify(n)));join();
 const subs=()=>n.events.filter(e=>e.sub);
 for(let i=0;i<120;i++){for(let k=r(4);k>=0;k--){const c=r(13),e=n.events;if(c<3)e.push({t:'text',text:'w'+i});else if(c===3)e.push({t:'tool',id:'t'+i,name:'Bash',input:{}});else if(c===4&&e.length)e[r(e.length)].result='out'+i;else if(c===5&&e.length)e.at(-1).text='é🧪'+i;else if(c===6&&e.length)e.splice(r(e.length),1);else if(c===7)n.title='t'+i;else if(c===8)delete n.title;
   // Sub-agents: one starts, does things, has a result filled in, its oldest actions are dropped, or it says where it is.
   else if(c===9)e.push({t:'tool',id:'s'+i,name:'Agent',input:{},sub:r(2)?[]:[{t:'text',text:'first'}]});
   else if(c===10&&subs().length){const s=subs()[r(subs().length)];s.sub.push(r(2)?{t:'text',text:'did'+i}:{t:'tool',id:'u'+i,name:'Read',input:{}})}
   else if(c===11&&subs().length){const s=subs()[r(subs().length)];if(s.sub.length)r(3)?(s.sub[r(s.sub.length)].result='res'+i):(s.sub.splice(0,1+r(s.sub.length)),s.subCut=(s.subCut??0)+1)}
   else if(c===12&&subs().length){const s=subs()[r(subs().length)];r(4)?(s.subNow='now'+i):(s.sub=[{t:'text',text:'other'+i}])}}
  if(r(25)===0)n.status=['running','waiting','done'][r(3)];if(r(20)===0)join();
  const m=JSON.parse(JSON.stringify(slim({type:'node',node:n})));m.type==='node'?full++:patches++;
  for(let w=0;w<wins.length;w++){const was=wins[w];wins[w]=m.type==='node'?m.node:applyPatch(was,m);assert.ok(wins[w]);assert.deepEqual(wins[w],JSON.parse(JSON.stringify(n)))}}}
// A sub-agent doing one more thing sends that one thing, not everything it did before.
forgetSent();const big={id:'b',kind:'turn',status:'running',prompt:'p',events:[{t:'tool',id:'s',name:'Agent',input:{},sub:Array.from({length:200},(_,i)=>({t:'tool',id:'r'+i,name:'Read',input:{},result:'x'.repeat(500)}))}]};
let win=JSON.parse(JSON.stringify(big));slim({type:'node',node:big});big.events[0].sub.push({t:'text',text:'next'});
const m=JSON.parse(JSON.stringify(slim({type:'node',node:big})));assert.ok(JSON.stringify(m).length<1000,'only the new action goes');win=applyPatch(win,m);assert.deepEqual(win,JSON.parse(JSON.stringify(big)));
console.log('PASS',patches,'patches',full,'whole; a sub-agent action alone is',JSON.stringify(m).length,'bytes');
