import test from 'node:test';
import assert from 'node:assert/strict';
import plans from '../planning.js';

const date='2027-01-06',tomorrow='2027-01-07',now=+new Date(date+'T09:00');
const task=(id,at,extra={})=>({id,date,at,title:'Study',step:'Read',len:45,cat:'Study',history:[],...extra});
const initial=[task('a',600,{series:'s'}),task('b',690),task('c',780,{fixed:true,travel:10}),task('d',10,{date:tomorrow})];
const input={date,now,items:initial,groups:['Study','Work'],revision:'Rtest'};
const {snapshot}=plans.context(input);
const parse=s=>plans.parse('DAILY-PATCH\nrevision: Rtest\n'+s+'\nEND-PATCH');
const review=(s,opt={})=>plans.preview({...input,snapshot,parsed:parse(s),...opt});
const move='MOVE | T01 | '+date+' | ';
test('Same title tasks use separate ids and do not mutate source',()=>{
 const copy=structuredClone(initial),p=review('UPDATE | T02 | title=Book | category=@work | priority=important | step=Go | duration=50');
 assert.deepEqual(initial,copy);assert.equal(p.changes.length,1);assert.equal(p.changes[0].after.id,'b');
 assert.equal(p.changes[0].after.cat,'Work');assert.equal(p.changes[0].after.flag,true)
});
test('Reject mixed formats, malformed dates, bad commands and guessed references',()=>{
 for(const bad of ['DELETE | T01','COMPLETE | T01','UPDATE | T01 | notes=hello','SKIP | T99','DAILY-CALENDAR\nSKIP | T01','MOVE | T01 | 2027-02-31 | 10:00-11:00',move+'55:00-56:00','SKIP | T02\nDEFER | T02','CAPACITY | 80','KEEP | T01\nSKIP | T01','UPDATE | T01 | __proto__=x','CREATE | '+date+' | ANYTIME | EVENT | X | @work'])assert.throws(()=>review(bad),bad)
});
test('Unknown, stale and replayed copies fail closed',()=>{
 for(const opt of [{snapshot:null},{snapshot:{...snapshot,zone:'unknown'}},{now:now+86400000},{items:[task('a',600,{history:[{aiRevision:'Rtest'}]})]}])assert.throws(()=>review('SKIP | T01',opt))
});
test('Changed and completed rows stay put, unrelated work can still change',()=>{
 const p=review('DEFER | T01\nSKIP | T02\nSKIP | E01\nPRIORITY | T03 | important',{items:initial.map((x,i)=>i===0?{...x,title:'edited'}:i===1?{...x,done:now}:x)});
 assert.equal(p.rows.filter(r=>r.locked).length,3);assert.equal(p.changes[0].after.id,'d')
});
test('Timer and fixed anchors are protected',()=>{
 const run={task:'a',paused:true};
 assert.equal(review('DEFER | T01',{run}).changes.length,0);
 assert.match(review('REPLAN | today',{run}).blocked,/focus/);
 assert.match(review(move+'12:10-12:55').blocked,/travel/);
 assert.match(review(move+'08:00-08:45').blocked,/passed/)
});
test('Both overnight formats use one id and check tomorrow',()=>{
 for(const s of [move+'23:30-00:10','MOVE | T01 | '+date+' 23:30 | '+tomorrow+' 00:10']){
   const p=review(s);assert.ok(!p.blocked);assert.equal(p.changes[0].after.len,40);assert.equal(p.changes[0].after.series,'s')
 }
 assert.match(review(move+'23:30-00:15').blocked,/Overlaps/)
});
test('Concurrent new bookings and all-day commitments are considered',()=>{
 for(const x of [task('other',910),task('other',null,{allDay:true})])assert.ok(review(move+'15:00-15:45',{items:[...initial,x]}).blocked)
});
test('Swaps validate the final schedule, deselection reserves the original time',()=>{
 const block=move+'11:30-12:15\nMOVE | T02 | '+date+' | 10:00-10:45';
 assert.ok(!review(block).blocked);assert.ok(review(block,{omit:new Set(['T02'])}).blocked)
});
test('Adaptive requests respect breaks, capacity, priority and the earliest start',()=>{
 const p=review('CAPACITY | 90\nBREAK | 15\nSTART_AFTER | 14:00\nPRIORITY | T02 | important\nREPLAN | today');
 assert.equal(p.used,90);assert.equal(p.changes.find(r=>r.ref==='T02').after.at,840);assert.equal(p.changes.find(r=>r.ref==='T01').after.at,900)
});
test('Recompute after new logs, no double deduction',()=>{
 const logged=n=>[{task:'a',ms:n*60000}];
 const snapshot=plans.context({...input,sessions:logged(10)}).snapshot;
 const p=review('REMAINING | T01 | 35\nREPLAN | today',{snapshot,sessions:logged(20)});
 const a=p.changes.find(r=>r.ref==='T01');assert.equal(a.after.len,25);assert.equal(a.after.recovery.total,45);
 assert.match(review('REMAINING | T01 | 5',{snapshot,sessions:logged(20)}).blocked,/estimate/)
});
test('Protected and skipped items require explicit release',()=>{
 const items=[task('a',600,{rules:{mode:'keep'}}),task('b',null,{recovery:{state:'skipped',reason:'skip',total:30}})];
 const opt={items,snapshot:plans.context({...input,items}).snapshot};
 assert.equal(review('SKIP | T01',opt).changes.length,0);
 assert.equal(review('UNPROTECT | T01\nDEFER | T01',opt).changes[0].after.recovery.state,'later');
 assert.equal(review('RESTORE | T02',opt).changes[0].after.recovery.state,'planned');
 assert.equal(review('PROTECT | T01').changes[0].after.rules.mode,'keep')
});
test('Deadlines, windows and dependencies are validated',()=>{
 assert.ok(review('WINDOW | T01 | 10:00-12:00\nDEADLINE | T01 | 10:30').blocked);
 assert.ok(review('DEPENDS | T01 | T02\nDEPENDS | T02 | T01').blocked);
 const p=review('DEPENDS | T02 | T01\nREPLAN | today');assert.equal(p.changes.find(r=>r.ref==='T02').after.recovery.reason,'blocked')
});
test('Only explicit creations, including events, create new records',()=>{
 const p=review('CREATE | '+date+' | ANYTIME | TASK | Review | @study !20m\nstep: Open book\nCREATE | '+date+' | 15:00-16:00 | EVENT | Meeting | @work');
 assert.equal(p.changes.length,2);assert.equal(p.changes[0].after.len,20);assert.equal(p.changes[0].after.step,'Open book');assert.equal(p.changes[1].after.fixed,true)
});
test('A protected new appointment and omitted tasks stay fixed during recovery',()=>{
 const p=review('CREATE | '+date+' | 09:00-10:00 | EVENT | Meeting | @work\nREPLAN | today',{omit:new Set(['T01'])});
 assert.ok(!p.blocked);assert.equal(p.changes.find(r=>r.ref==='T02').after.at,645)
});
