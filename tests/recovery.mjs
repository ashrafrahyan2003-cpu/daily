import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {execFileSync} from 'node:child_process';
const {plan}=createRequire(import.meta.url)('../recovery.js');
const date='2026-12-30', yesterday='2026-12-29',tomorrow='2026-12-31';
const at=t=>+new Date(date+'T'+t+':00');
const task=(id,start,len=45,more={})=>({id,date,at:start,len,title:id,history:[{date,at:start,len}],...more});
const run=(items,config={})=>plan({date,now:at('10:00'),items,...config});
const apply=(items,result)=>items.map(x=>({...x,...result.changes.find(c=>c.id===x.id)?.next}));
const order=result=>result.scheduled.map(a=>[a.x.id,a.at,a.len]);
const choice=(id,action,remaining)=>new Map([[id,{action,remaining}]]);
const progress=(task,min)=>({task,ms:min*60000});

test('After sleep: 10 logged, 35 to resume, a meal, a second block and no catch-up',()=>{
 const rows=[task('routine',0,30,{legacy:'routine'}),task('lunch',645,40,{fixed:true}),task('python',30,30,{rules:{mode:'optional'}}),
   ...[1,2,3,4].map(n=>task('CS'+n,n*90,45,{series:'cs',step:'Take notes',cat:'Study'}))];
 const config={sessions:[progress('CS1',10),progress(null,30)]},before=structuredClone(rows);
 const p=run(rows,config);
 assert.deepEqual(order(p),[['CS1',600,35],['CS2',685,45]]);
 assert.equal(p.used,80);assert.equal(p.aside.length,3);
 assert.deepEqual(rows,before);
 const updated=apply(rows,p);
 assert.deepEqual(run(updated,config).changes,[]);
 config.sessions.push(progress('CS1',15));
 const again=run(updated,{...config,now:at('11:05')});
 assert.equal(again.scheduled[0].len,20);
 assert.equal(again.scheduled[0].at,685);
 assert.equal(updated[3].series,'cs');
});
test('Ten minute step changes only next block, override adjusts full estimate',()=>{
 const rows=[task('a',100)],sessions=[progress('a',10)];
 const p=run(rows,{short:true,budget:10,sessions});
 assert.deepEqual(order(p),[['a',600,10]]);
 const later=apply(rows,p);
 assert.deepEqual(order(run(later,{sessions:[...sessions,progress('a',10)]})),[['a',600,25]]);
 const extended=run(later,{sessions,choices:choice('a','auto',60)});
 assert.equal(extended.changes[0].next.recovery.total,70);
 assert.deepEqual(run(apply(later,extended),{sessions}).changes,[]);
});
test('Never assume an estimate, or that logged time means complete',()=>{
 const rows=[task('a',null),task('b',540,30,{estimate:false}),task('c',570,20)];
 const p=run(rows,{sessions:[progress('c',40)]});
 assert.ok(p.blocked);assert.deepEqual(p.changes,[]);
 assert.deepEqual(p.aside.map(x=>x.reason).sort(),['estimate','estimate','review']);
 assert.deepEqual(order(run(rows,{choices:choice('a','auto',17)})),[['c',600,20],['a',630,17]]);
});
test('Appointments, travel, prior work and legacy routines remain untouched',()=>{
 const rows=[task('old',600,10,{done:at('09:30')}),task('routine',610,10,{legacy:'tt'}),task('call',620,20,{rules:{mode:'keep'}}),
 task('meeting',680,40,{travel:25,fixed:true}),task('a',200,40,{travel:10}),task('b',210,15),task('c',300,20)];
 const p=run(rows);
 assert.deepEqual(order(p),[['b',640,15],['a',730,40],['c',780,20]]);
 assert.deepEqual(p.changes.map(c=>c.id),['a','b','c']);
});
test('Active or paused timer, invalid capacity, exhausted day or overlapping all-day event block changes',()=>{
 const rows=[task('a',20)];
 for(const conf of [{run:{task:'a'}},{run:{paused:true}},{budget:0},{until:600},{now:at('23:59')},{from:1200,until:1190}])
   assert.deepEqual(run(rows,conf).changes,[]);
 for(const more of [task('all',null,1440,{date:yesterday,allDay:true,untilDay:date,fixed:true}),task('a',90),task('full',500,940,{fixed:true})])
   assert.ok(run([...rows,more]).blocked)
});
test('Respect hard windows and prerequisites before optional work',()=>{
 const rows=[task('low',100,15),task('urgent',200,20,{flag:true,rules:{from:630,by:660}}),
   task('early',100,30,{rules:{by:620}}),task('waiting',50,10,{rules:{after:'low'}}),
   task('extra',10,10,{rules:{mode:'optional'}})];
 const p=run(rows);
 assert.deepEqual(order(p),[['low',600,15],['urgent',630,20],['extra',660,10]]);
 assert.deepEqual(p.aside.map(r=>r.reason),['deadline','blocked']);
 rows[0].done=at('09:00');assert.equal(run(rows).scheduled[0].x.id,'waiting');
});
test('Manual skip and deferral stick until released, Keep time protects one pass',()=>{
 const rows=[task('a',605),task('b',200),task('c',100),task('d',10,15)];
 const choices=new Map([['a',{action:'keep'}],['b',{action:'skip'}],['c',{action:'later'}]]);
 const p=run(rows,{choices});
 assert.deepEqual(order(p),[['d',650,15]]);
 const next=apply(rows,p);
 assert.deepEqual(run(next).aside.map(t=>t.reason),['choice','skip']);
 assert.ok(run(next,{choices:choice('b','auto')}).scheduled.some(r=>r.x.id==='b'));
});
test('No write to a different day. Carry-in and next day travel both block gaps',()=>{
 const old=task('night',1410,60,{date:yesterday}),work=task('work',0),late={now:at('23:35'),until:1560};
 assert.deepEqual(order(run([old,work],{now:at('00:01')})),[['work',30,45]]);
 assert.deepEqual(run([work],{now:late.now}).changes,[]);
 assert.deepEqual(order(run([work],late)),[['work',1415,45]]);
 const early=task('tomorrow',25,30,{date:tomorrow,travel:10});
 assert.ok(run([work,early],late).blocked);
 assert.ok(run([work,task('night',1400,120)],late).blocked);
});
test('No pointless history for an unchanged plan, or mass removals for one skip',()=>{
 assert.deepEqual(run([task('ready',600)]).changes,[]);
 const rows=[task('a',100),task('b',200),task('c',300)];
 const p=run(rows,{budget:15,choices:choice('b','skip')});
 assert.deepEqual(p.changes.map(c=>c.id),['b']);
 assert.equal(p.changes[0].next.recovery.state,'skipped');
 assert.equal(p.aside.filter(x=>x.unchanged).length,2);
});
test('An optional filler cannot displace work that needs a shorter step',()=>{
 const rows=[task('later',670,25,{rules:{mode:'optional'}}),task('main',640,45,{flag:true})];
 assert.deepEqual(run(rows,{budget:30}).changes,[]);
 assert.deepEqual(order(run(rows,{budget:30,choices:choice('main','step')})),[['main',600,10]]);
});
test('DST gaps and repeated hours are never crossed',()=>{
 const file=new URL('../recovery.js',import.meta.url);
 const code=`const {localWindow}=require(require('url').fileURLToPath('${file.href}'));
 console.log(JSON.stringify(['2026-03-08T01:30:00-05:00','2026-11-01T01:30:00-05:00'].map(t=>localWindow(Date.parse(t),1440))))`;
 const [spring,fall]=JSON.parse(execFileSync(process.execPath,['-e',code],{env:{...process.env,TZ:'America/New_York'}}));
 assert.equal(spring.clockChange,true);assert.ok(spring.end<120);assert.equal(fall.start,120)
});
test('Stable ties and no collision or over-budget blocks across 100 dense plans',()=>{
 for(let seed=1;seed<=100;seed++){
   const rows=Array.from({length:24},(_,i)=>task(String(i),500+(seed*i*29)%720,5+(i*seed)%51,{fixed:i%5===0,travel:i%8}));
   const p=run(rows,{budget:270});
   assert.deepEqual(order(p),order(run([...rows].reverse(),{budget:270})));
   assert.ok(p.used<=270);
   for(const a of p.scheduled){
     for(const b of p.anchors)assert.ok(a.at-a.x.travel>=b.end||a.at+a.len<=b.at-b.travel);
     for(const b of p.scheduled)if(b!==a)assert.ok(a.at+a.len+10<=b.at-b.x.travel||b.at+b.len+10<=a.at-a.x.travel);
   }
 }
});
