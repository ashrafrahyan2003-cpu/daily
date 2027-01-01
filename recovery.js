// A read-only planner. All dates in Daily's grid are local, with minute offsets
// from the selected midnight. Only today's occurrences may be changed.
(function(root){
'use strict';
const DAY=1440;
const dayIndex=date=>Date.parse(date+'T00:00:00Z')/86400000;
const positive=n=>Number.isInteger(n)&&n>0&&n<=DAY;
const byTime=(a,b)=>a.at-b.at;

// The calendar cannot represent the two occurrences of a repeated local time.
// Never offer a block across a clock change, or in the second copy of an hour.
function localWindow(now,end){
  const t=new Date(now),minute=t.getHours()*60+t.getMinutes();
  const day=new Date(t.getFullYear(),t.getMonth(),t.getDate());
  const offset=t.getTimezoneOffset();
  let start=minute;
  while(start<DAY&&new Date(day.getFullYear(),day.getMonth(),day.getDate(),0,start).getTimezoneOffset()!==offset)start++;
  let limit=end;
  for(let m=minute;m<=end;m++){
    const wall=new Date(+t+(m-minute)*60000);
    if(wall.getTimezoneOffset()!==offset){limit=m-1;break}
  }
  return {start:Math.ceil(start/5)*5,end:limit,clockChange:limit<end||start!==minute};
}
function linkedMinutes(sessions){
  const totals=new Map();
  for(const s of sessions){
    if(!s.task||!Number.isFinite(s.ms)||s.ms<=0)continue;
    totals.set(s.task,(totals.get(s.task)||0)+s.ms)
  }
  return new Map([...totals].map(([id,ms])=>[id,Math.floor(ms/60000)]))
}
function plan({date,now,items,sessions=[],run,from=0,until=DAY,budget=90,rest=10,short=false,choices=new Map()}){
  const win=localWindow(now,until),start=Math.max(from,win.start),end=win.end;
  const result={start,end,budget,used:0,clockChange:win.clockChange,anchors:[],scheduled:[],aside:[],changes:[]};
  const stop=message=>({...result,changes:[],blocked:message});
  if(run)return stop('Your focus session is still open. Stop it when you’re ready, then replan with the time you actually spent.');
  if(!Number.isInteger(start)||!Number.isInteger(end)||start>=DAY||start>=end||end>DAY+360)
    return stop('No time left in this window. Adjust the hours or leave today as it is.');
  if(!positive(budget)||!Number.isInteger(rest)||rest<0||rest>60)return stop('Check your available minutes and break length.');
  const busy=[],queue=[],done=new Set(),ids=new Set(),logged=linkedMinutes(sessions);
  const base=dayIndex(date);
  for(const x of items){
    if(x.removed)continue;
    if(ids.has(x.id))return stop('Duplicate task IDs found. Refresh Daily before replanning.');
    ids.add(x.id);
    if(x.done)done.add(x.id);
    const here=x.date===date,choice=choices.get(x.id)||{},rules=x.rules||{};
    const pinned=rules.mode==='keep'||choice.action==='keep';
    const overnight=x.at!=null&&x.at+x.len>DAY;
    if(!here||x.fixed||x.done||pinned||x.legacy||overnight||x.allDay){
      if(x.fixed&&x.attendance?.status==='missed')continue;
      if(x.legacy&&x.fixed&&/^free$/i.test(x.title.trim()))continue;
      if(x.at==null&&!x.allDay)continue;
      const at=(dayIndex(x.date)-base)*DAY+(x.at??0);
      const finish=x.allDay?(dayIndex(x.untilDay||x.date)-base+1)*DAY:at+x.len;
      const travel=Math.max(0,Number(x.travel)||0);
      if(finish>start&&at-travel<end||choice.action==='keep'){
        busy.push([at-travel,finish]);
        result.anchors.push({x,at,end:finish,travel,kept:here&&choice.action==='keep'&&!x.fixed&&!x.done&&!overnight&&!x.legacy})
      }
      continue
    }
    const worked=logged.get(x.id)||0;
    // The full estimate and the proposed next block are different quantities.
    // Replanning a 45m task twice after a 10m session still leaves 35m.
    const total=positive(choice.remaining)?worked+choice.remaining:x.recovery?.total??
      (x.estimate===false||x.at==null&&x.estimate!==true||!positive(x.len)?null:x.len);
    const left=total==null?null:Math.max(0,total-worked);
    const len=left&&(short||choice.action==='step'?Math.min(10,left):left);
    const optional=rules.mode==='optional'&&!x.flag;
    const original=x.history?.[0];
    const action=choice.action||(x.recovery?.reason==='choice'?'later':x.recovery?.state==='skipped'?'skip':'auto');
    queue.push({x,worked,total,left,len,optional,action,rules,order:original?original.at??DAY:x.at??DAY})
  }
  result.anchors.sort(byTime);
  // First reserve the most important, constrained work. Later candidates can
  // fill earlier gaps. Stable order uses the original schedule, never a new ID.
  queue.sort((a,b)=>Number(a.optional)-Number(b.optional)||Number(!!b.x.flag)-Number(!!a.x.flag)||
    (a.rules.by??Infinity)-(b.rules.by??Infinity)||Number(!!b.worked)-Number(!!a.worked)||
    a.order-b.order||a.x.id.localeCompare(b.x.id));
  const place=(row,reason,at=null)=>{
    const {x,total,len}=row;
    const state=at!=null?'planned':reason==='skip'?'skipped':'later';
    const recovery={state,total,reason,worked:row.worked};
    const next={at,len:at!=null?len:x.len,recovery};
    if(at!=null&&x.estimate===false)next.estimate=true;
    const unchangedSlot=x.at===at&&x.len===next.len;
    const unchangedPlan=x.recovery?.state===state&&x.recovery.total===total&&x.recovery.reason===reason&&x.recovery.worked===row.worked;
    const alreadyFits=!x.recovery&&at!=null&&reason==='fit'&&!row.worked&&x.estimate!==false;
    if(!unchangedSlot||!unchangedPlan&&!alreadyFits)
      result.changes.push({id:x.id,next});
    (at==null?result.aside:result.scheduled).push({...row,at,reason})
  };
  for(const row of queue){
    const {x,len,action,rules}=row;
    if(action==='skip'||action==='later'){place(row,action==='skip'?'skip':'choice');continue}
    if(rules.after&&!done.has(rules.after)){place(row,'blocked');continue}
    if(!len){place(row,len===0?'review':'estimate');continue}
    const limit=Math.min(end,rules.by??end);
    const travel=Math.max(0,Number(x.travel)||0);
    let at=Math.max(start+travel,rules.from??0);
    if(rules.by!=null&&at+len>rules.by){place(row,'deadline');continue}
    if(result.used+len>budget){place(row,'capacity');continue}
    if(row.optional&&result.aside.some(o=>!o.optional&&['capacity','gap'].includes(o.reason))){
      place(row,'optional');continue
    }
    busy.sort((a,b)=>a[0]-b[0]);
    for(const [a,b] of busy){
      if(at+len<=a)break;
      if(at-travel<b)at=b+travel
    }
    if(at>=DAY||at+len>limit){
      place(row,rules.by!=null&&at+len>rules.by?'deadline':'gap');continue
    }
    place(row,len<row.left?'step':'fit',at);
    result.used+=len;
    busy.push([at-travel-rest,at+len+rest])
  }
  result.scheduled.sort(byTime);
  if(!queue.length)return stop('Nothing to move. Your fixed times and completed work stay in place.');
  if(!result.scheduled.length){
    // If there's no workable alternative, only honour explicit removals.
    result.changes=result.changes.filter(c=>['later','skip'].includes(choices.get(c.id)?.action));
    if(!result.changes.length)return stop('No task fits yet. Try a 10-minute step, change the window, or leave today as it is.');
    for(const row of result.aside)row.unchanged=!result.changes.some(c=>c.id===row.x.id)
  }
  return result
}
const api={plan,localWindow};
if(typeof module!=='undefined'&&module.exports)module.exports=api;
else root.DailyRecovery=api;
})(globalThis);
