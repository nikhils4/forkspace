// What a window builds from patches must equal the step on the server, whatever changed: npm run check:patch
import assert from 'node:assert/strict';const{slim,applyPatch,forgetSent}=await import('../shared/nodepatch.ts');
let patches=0,full=0;for(let seed=1;seed<=300;seed++){let x=seed*7919;const r=n=>(x=(x*1103515245+12345)%2147483648)%n;forgetSent();
 const n={id:'a',kind:'turn',status:'running',events:[],prompt:'p'};const wins=[];const join=()=>wins.push(JSON.parse(JSON.stringify(n)));join();
 for(let i=0;i<120;i++){for(let k=r(4);k>=0;k--){const c=r(9),e=n.events;if(c<3)e.push({t:'text',text:'w'+i});else if(c===3)e.push({t:'tool',id:'t'+i,name:'Bash',input:{}});else if(c===4&&e.length)e[r(e.length)].result='out'+i;else if(c===5&&e.length)e.at(-1).text='é🧪'+i;else if(c===6&&e.length)e.splice(r(e.length),1);else if(c===7)n.title='t'+i;else if(c===8)delete n.title}
  if(r(25)===0)n.status=['running','waiting','done'][r(3)];if(r(20)===0)join();
  const m=JSON.parse(JSON.stringify(slim({type:'node',node:n})));m.type==='node'?full++:patches++;
  for(let w=0;w<wins.length;w++){const was=wins[w];wins[w]=m.type==='node'?m.node:applyPatch(was,m);assert.ok(wins[w]);assert.deepEqual(wins[w],JSON.parse(JSON.stringify(n)))}}}
console.log('PASS',patches,'patches',full,'whole');
