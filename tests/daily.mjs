// Run with Node and Playwright's Chromium installed. All requests are intercepted.
import {createRequire} from 'node:module';
const {chromium}=createRequire(import.meta.url)('playwright');
const html=new URL('../index.html',import.meta.url);
import fs from 'node:fs';
import {fileURLToPath} from 'node:url';
import {createServer} from 'node:http';

const BASE='https://daily.test/';
const pad=n=>String(n).padStart(2,'0');
const dk=d=>d.getFullYear()+'-'+pad(d.getMonth()+1)+'-'+pad(d.getDate());
const parseD=k=>{const[a,b,c]=k.split('-').map(Number);return new Date(a,b-1,c)};
const addD=(k,n)=>{const d=parseD(k);d.setDate(d.getDate()+n);return dk(d)};
const monday=k=>{const d=parseD(k);const w=(d.getDay()+6)%7;return addD(k,-w)};
const today=dk(new Date());
const mon=monday(today);
const at=(k,t)=>{const[h,m]=t.split(':').map(Number);return parseD(k).setHours(h,m,0,0)};

const STUB=`(function(){
const KEY='server';
const cache=()=>JSON.parse(localStorage.getItem(KEY)||'{}');
const write=c=>localStorage.setItem(KEY,JSON.stringify(c));
window.supabase={createClient:()=>({
  rpc:(...args)=>window.plannerRpc(...args),
  auth:{
    getSession:async()=>({data:{session:{user:{id:'test'}}},error:null}),
    signInWithPassword:async()=>({data:{user:{id:'test'}},error:null}),
    signUp:async()=>({data:{session:null},error:null}),
    signOut:async()=>({error:null})
  },
  from:()=>({
    select:()=>({
      single(){return Promise.resolve({data:{id:'timer',data:cache().timer}})},
      eq(column,value){if(column==='id'&&value==='timer')return this;if(column!=='user_id'||value!=='test')throw Error('account');return this},
      in(k,keys){this.keys=keys;return this},order(){return this},limit(){return this},gt(k,v){this.after=v;return this},
      then(resolve){
        const ids=Object.keys(cache()).sort().filter(id=>(!this.after||id>this.after)&&(!this.keys||this.keys.includes(id))).slice(0,this.keys?50:3);
        resolve(window.offline?{error:'offline'}:{data:ids.map(id=>({id,data:cache()[id]}))});
      }
    }),
    insert:async row=>{
      if(window.offline)return {error:'offline'};
      const c=cache();
      if(c[row.id])return {error:{code:'23505'}};
      c[row.id]=row.data;write(c);return{error:null};
    },
    upsert:async row=>{if(window.offline)return {error:'offline'};window.writes=(window.writes||0)+1;const c=cache();for(const r of [].concat(row))c[r.id]=r.data;if(Array.isArray(row))window.batch=row.map(r=>r.id);write(c);return{error:null}},
    delete:()=>({eq(col,val){if(col==='user_id'&&val==='test')return this;const c=cache();delete c[val];write(c);return{error:null}}})
  }),
  channel:()=>({on(){return this},subscribe(){return this}}),
  storage:{from:()=>({createSignedUrls:async paths=>({data:paths.map(path=>({path,signedUrl:'https://daily.test/preview.jpg?'+path})),error:null}),upload:async(path,blob)=>{
    window.lastUpload={path,type:blob.type};
    return {error:window.failPreview?{message:'preview unavailable'}:null};
  },remove:async()=>({error:null})})}
})};
})();`;

let pass=0,fail=0;
const ok=(name,cond,extra)=>{if(cond){pass++;console.log('PASS',name)}else{fail++;console.log('FAIL',name,extra==null?'':extra)}};

async function newPage(browser,{cache={},viewport,userAgent,local,queue,offline=false,touch=false,widgets=false,reader=false,actions=[]}={}){
  const ctx=await browser.newContext({serviceWorkers:'block',viewport,userAgent,acceptDownloads:true,hasTouch:touch,isMobile:touch});
  const page=await ctx.newPage();
  page.setDefaultTimeout(4000);
  page.on('pageerror',e=>{fail++;console.log('PAGEERROR',e.message)});
  await page.route('**/*',r=>{
    if(r.request().url()===BASE)return r.fulfill({contentType:'text/html',body:fs.readFileSync(html)});
    if(r.request().url()===BASE+'planning.js')return r.fulfill({contentType:'application/javascript',body:fs.readFileSync(new URL('planning.js',html))});
    if(r.request().url()===BASE+'recovery.js')return r.fulfill({contentType:'application/javascript',body:fs.readFileSync(new URL('recovery.js',html))});
    if(r.request().url()===BASE+'calendar.html')return r.fulfill({contentType:'text/html',body:fs.readFileSync(new URL('calendar.html',html))});
    if(r.request().url()===BASE+'supabase.js')return r.fulfill({contentType:'application/javascript',body:STUB});
    return r.abort();
  });
  await page.addInitScript(({cache,local,queue,offline,actions,widgets,reader})=>{
    if(!localStorage.server){
      localStorage.server=JSON.stringify(cache);
      if(local)localStorage['daily-cache-test']=JSON.stringify(local);
      if(queue)localStorage['daily-q-test']=JSON.stringify(queue);
    }
    window.offline=offline;
    if(actions.length||widgets)window.DailyNative={onTimer(){},drainActions:()=>JSON.stringify(actions),
      setWidgetAccount:id=>window.owner=id,leaveWidget:()=>window.left=(window.left||0)+1,
      showNoteKeyboard:()=>window.keyboard=true,hasPendingWidgets:()=>widgets&&actions.length>0,
      pushWidgetData:s=>window.payload=JSON.parse(s),pageReady:()=>window.readyForWidget=true};
    if(reader)window.DailyWidgetReader={account:()=>reader,publish:s=>window.payload=JSON.parse(s),finish:()=>window.finished=true};
  },{cache,local,queue,offline,actions,widgets,reader});
  await page.goto(BASE);
  if(reader)await page.waitForFunction(()=>window.finished);else await page.waitForSelector(offline&&!local?'#retry':'.top');
  return {ctx,page};
}
const readCache=page=>page.evaluate(()=>JSON.parse(localStorage.server));
const goTab=async(page,tab)=>{
  const button=page.locator('nav [data-tab="'+tab+'"]');
  if(['settings','focus','later','insights'].includes(tab)&&!await button.isVisible()){
    await page.click('nav [data-tab="more"]');
    await page.click('.optionRow[data-do="'+tab+'"]');
  }else await button.click();
};
const expandDay=async page=>{if(!await page.locator('#fullPlan').evaluate(d=>d.open))await page.click('#fullPlan summary')};
async function ipadWebChecks(browser){
 const id='d-'+today,cache={[id]:{journal:'keep me',w:78,plan:[{id:'pad',title:'Review notes',cat:'Study',date:today,at:600,len:60,history:[]}]}};
 const agent='Mozilla/5.0 (iPad; CPU OS 18_5 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148 Safari/604.1';
 const {ctx,page}=await newPage(browser,{cache,userAgent:agent,touch:true,viewport:{width:820,height:1180}});
 const frame=page.frameLocator('#calendarFrame');
 const nav=page.locator('#nav'),visible=s=>page.locator(s).isVisible();
 const size=async(width,height)=>{await page.setViewportSize({width,height});await page.waitForTimeout(140)};
 const quick=async key=>{await page.click('#padAdd');await page.click('#padMenu [data-pad='+key+']')};
 const before=await readCache(page);
 ok('iPad portrait exposes all eight tabs',await nav.locator('[data-tab]:visible').count()===8&&await visible('#padAdd'));
 await quick('capture');await page.fill('#lt','Unsent idea');
 await size(1194,834);
 ok('iPad rotation keeps the Later draft and opens the rail',await page.inputValue('#lt')==='Unsent idea'&&await visible('#nav [data-pad=food]')&&!await visible('#padAdd'));
 await page.click('#nav [data-pad=food]');
 ok('iPad rail goes straight to Food',await page.locator('#foodcard').evaluate(e=>e.getBoundingClientRect().top<innerHeight-60));
 await goTab(page,'body');
 const stacked=()=>page.locator('#calcard').evaluate(e=>e.offsetTop>e.previousElementSibling.offsetTop+50);
 ok('iPad landscape puts charts together',!await stacked());
 await size(1024,1366);
 ok('iPad Pro portrait stacks charts and uses the dock',await stacked()&&await visible('#padAdd'));
 await goTab(page,'calendar');
 await frame.locator('.calendarTop').waitFor();
 const fits=()=>page.evaluate(()=>{
   const c=document.querySelector('#calendarFrame').getBoundingClientRect(),n=document.querySelector('#nav').getBoundingClientRect();
   return Math.abs(c.right-innerWidth)<1&&c.bottom<=innerHeight+1&&(n.right<=c.left+1||n.top>=c.bottom-1)
 });
 for(const [w,h] of [[1024,1366],[1194,834],[1024,768],[768,1024],[700,900],[565,800],[390,750],[820,1180]]){
   await size(w,h);
   ok('iPad Calendar clears navigation at '+w+'x'+h,await fits());
 }
 await frame.locator('.bar .opener').click();
 ok('iPad Calendar filters overlay the week',await frame.locator('.drawer aside').isVisible()&&await frame.locator('.shade').isVisible());
 await frame.locator('aside [data-cmd=panel]').click();
 await quick('add');
 ok('iPad quick add opens the task editor',await frame.locator('#modal').isVisible());
 await frame.locator('#modal [data-cmd=close]').first().click({timeout:2000}).catch(()=>frame.locator('#modal').press('Escape'));
 await quick('look');
 ok('iPad appearance switches with Calendar open',await page.locator('html.dark').count()===1&&await frame.locator('html.dark').count()===1);
 await goTab(page,'later');
 ok('iPad retains unsaved note across tabs',await page.inputValue('#lt')==='Unsent idea');
 ok('iPad navigation keeps saved data intact',JSON.stringify(await readCache(page))===JSON.stringify(before));
 await ctx.close();
 for(const [platform,touch,pad] of [['MacIntel',5,true],['MacIntel',0,false],['Win32',5,false],['iPhone',5,false]]){
   const {ctx,page}=await newPage(browser,{cache,viewport:{width:1024,height:768}});
   await page.addInitScript(({platform,touch})=>{
     Object.defineProperty(navigator,'platform',{value:platform});
     Object.defineProperty(navigator,'maxTouchPoints',{value:touch});
   },{platform,touch});
   await page.reload();await page.waitForSelector('.top');
   ok('iPad desktop-site detection '+platform+' touch '+touch,(await page.locator('html.padWeb').count()>0)===pad);
   await ctx.close()
 }
}
// Load the iPad-only WebKit adapter with stubbed auth, never real account data.
async function tabletChecks(browser){
 const id='d-'+today,plan=[{id:'ipad-focus',date:today,title:'Test session',cat:'Study',at:600,len:45,history:[]}];
 const cache={[id]:{plan,w:80,journal:'do not export'}};
 const {ctx,page}=await newPage(browser,{cache,touch:true,viewport:{width:820,height:1100}});
 const source=fs.readFileSync(new URL('ipad/Daily/Tablet.js',html),'utf8').replace('https://ashrafrahyan2003-cpu.github.io','https://daily.test').replaceAll("'/daily/","'/");
 await page.addInitScript(()=>{
   if(window.top!==window)return;
   Object.defineProperty(navigator,'platform',{value:'MacIntel'});
   Object.defineProperty(navigator,'maxTouchPoints',{value:5});
   window.notices=[];
   window.webkit={messageHandlers:{dailyPad:{postMessage:v=>window.notices.push(v)}}};
 });
 await page.clock.setFixedTime(new Date(at(today,'10:00')));
 await page.reload();
 await page.waitForFunction(()=>window.frames[0]?.calendarAPI);
 await page.addScriptTag({content:source});
 const go=tab=>page.evaluate(tab=>window.dailyPadOpen(tab),tab);
 const state=()=>page.evaluate(()=>window.notices.filter(m=>m.type==='state').at(-1));
 const timer=()=>page.evaluate(()=>window.notices.filter(m=>m.type==='timer').at(-1));
 ok('Native iPad keeps its own controls',await page.locator('#padAdd').count()===0);
 ok('iPad hands off navigation after authentication',(await state()).ready&&!await page.locator('#nav').isVisible());
 await page.click('.nextTask [data-start]');
 ok('iPad gets only the Focus deadline',(await timer()).deadline===at(today,'10:45')&&Object.keys(await timer()).length===2,await timer());
 await page.click('.nextTask [data-do=pause]');
 ok('iPad pause clears local notification',(await timer()).deadline===null);
 await go('food');
 ok('iPad quick food opens the log',await page.locator('#foodcard').evaluate(e=>e.getBoundingClientRect().top<innerHeight));
 await go('capture');
 ok('iPad quick note opens Later',(await state()).tab==='later'&&await page.locator('#lt').isVisible());
 await go('calendar');
 for(const width of [820,966,390]){
   await page.setViewportSize({width,height:800});
   const box=await page.locator('#calendarFrame').boundingBox();
   ok('Calendar fills iPad content at '+width,box?.x===0&&box?.width===width&&box?.height===800,box)
 }
 await go('mem');await page.click('#addm');
 ok('iPad passes Drive uploads to the browser',await page.evaluate(()=>window.notices.at(-1).type==='drive'&&!document.querySelector('#mf')));
 await go('appearance');
 ok('iPad tracks appearance',(await state()).dark);
 ok('iPad navigation preserves account data',(await readCache(page))[id].journal==='do not export'&&!(await page.evaluate(()=>JSON.stringify(window.notices))).includes('Test session'));
 await ctx.close()
}
async function patchChecks(browser){
 const id='d-'+today,tomorrow=addD(today,1),dest='d-'+tomorrow;
 const entry=(id,title,at,more={})=>{
   const base={date:today,title,cat:'Study',at,len:45,step:'Read',fixed:false,flag:false,...more};
   return {...base,id,history:[{...base,type:'created',when:Date.now()}]}
 };
 const cache={
   [id]:{plan:[entry('a','Search',615,{series:'cs50'}),entry('b','Python',700),entry('c','Lunch',780,{fixed:true})],
     food:[{f:'secret meal',g:100,k:50,p:3}],journal:'secret journal',w:80},
   [dest]:{plan:[entry('d','Search',615,{series:'cs50',date:tomorrow})],journal:'keep me'},
   's-1':{date:today,start:at(today,'08:00'),end:at(today,'08:10'),activeMs:600000,mins:10,task:'a',cat:'study',title:'Search'}
 };
 const {ctx,page}=await newPage(browser,{cache,touch:true,viewport:{width:375,height:790}});
 await page.addInitScript(()=>Object.defineProperty(navigator,'clipboard',{value:{writeText:async t=>window.copied=t,readText:async()=>''}}));
 await page.clock.setFixedTime(new Date(at(today,'09:00')));await page.reload();
 await page.waitForFunction(()=>window.frames[0]?.calendarAPI);
 const f=page.frameLocator('#calendarFrame');
 await expandDay(page);await page.click('#aiout');
 const copied=await page.evaluate(()=>window.copied);
 ok('Plan export omits private fields and tracks remaining minutes',copied?.startsWith('DAILY-CONTEXT')&&!copied.includes('secret')&&copied.includes('"remaining":35')&&copied.includes(tomorrow),copied?.slice(0,320));
 const token=copied.match(/revision: (\w+)/)[1];
 const text=['DAILY-PATCH','revision: '+token,'MOVE | T01 | '+today+' | 23:30-00:15','MOVE | T02 | '+tomorrow+' | 01:15-02:45','UPDATE | T02 | step=Work through examples | remaining=90','CREATE | '+today+' | 13:15-13:45 | TASK | Review notes | @study','END-PATCH'].join('\n');
 await page.click('#aiin');await page.fill('#ait',text);await page.click('#aiapply');
 await f.locator('#modal').waitFor();
 if(!await f.locator('#patchApply').count())console.log('Review error',await f.locator('#modal').innerText());
 ok('Conflicting change blocks the batch',await f.locator('#patchApply').isDisabled()&&/Lunch/.test(await f.locator('#aiRows').innerText()));
 await f.locator('#aiRows input').last().click();
 ok('Excluding one change recalculates safely',await f.locator('#patchApply').isEnabled()&&JSON.stringify(await readCache(page))===JSON.stringify(cache));
 if(process.env.PATCH_SHOT)await page.screenshot({path:process.env.PATCH_SHOT});
 await f.locator('#patchApply').click();
 await page.waitForFunction(()=>window.batch?.length===2);
 const saved=await readCache(page),moved=saved[dest].plan.find(x=>x.id==='b');
 ok('Two days sync in one request and keep identity and series',saved[id].plan.length===2&&saved[id].plan[0].len===45&&saved[id].plan[0].at===1410&&saved[dest].plan.length===2&&moved.at===75&&moved.len===90&&moved.history.at(-1).aiRevision===token&&saved[dest].plan.find(x=>x.id==='d').series==='cs50',saved[dest]);
 ok('Meals, journals, weight and completed focus logs preserved',saved[id].food[0].f==='secret meal'&&saved[id].journal==='secret journal'&&saved[dest].journal==='keep me'&&saved[id].w===80&&JSON.stringify(saved['s-1'])===JSON.stringify(cache['s-1']));
 await f.locator('#toast [data-cmd=undo]').click();
 await page.waitForFunction(d=>JSON.parse(localStorage.server)[d].plan.length===3,id);
 const undone=await readCache(page);
 ok('One Undo restores both dates',undone[id].plan.find(x=>x.id==='b').at===700&&undone[dest].plan.length===1&&undone[id].plan[0].at===615);
 await page.evaluate(paste=>window.frames[0].calendarAPI.refresh({paste}),text);
 ok('Replaying even an undone revision fails',await f.locator('.aiWarning').count()===1&&!await f.locator('#patchApply').count());
 await page.evaluate(()=>window.frames[0].calendarAPI.refresh({action:'aiOptions'}));
 await f.locator('.aiMode[data-mode=food]').click();
 const food=await page.evaluate(()=>window.copied);
 ok('Nutrition omits schedules and journal',food.includes('secret meal')&&!food.includes('secret journal')&&!food.includes('Python'));
 await page.evaluate(()=>window.frames[0].calendarAPI.refresh({action:'aiOptions'}));
 await f.locator('.aiMode[data-mode=week]').click();
 const week=await page.evaluate(()=>window.copied);
 ok('Weekly copy includes next seven days',week.includes('through: '+addD(today,6)));
 await page.evaluate(paste=>window.frames[0].calendarAPI.refresh({paste}),['DAILY-PATCH',week.split('\n')[1],'CAPACITY | 40','REPLAN | today','END-PATCH'].join('\n'));
 ok('Adaptive review uses linked minutes',/35 min scheduled/.test(await f.locator('#aiRows').innerText()));
 await page.evaluate(()=>window.offline=true);
 await f.locator('#patchApply').click();
 await f.locator('#patchApply').waitFor({state:'hidden'});
 const pending=await page.evaluate(d=>JSON.parse(localStorage['daily-q-test'])[d],id);
 ok('Offline adaptive revision stages the whole day and retains food',pending.plan.find(x=>x.id==='a').len===35&&pending.food[0].f==='secret meal');
 await page.reload();await page.waitForFunction(()=>window.frames[0]?.calendarAPI);
 await page.waitForFunction(d=>JSON.parse(localStorage.server)[d].plan.find(x=>x.id==='a').len===35,id);
 ok('Queued plan survives offline reload and syncs once', (await readCache(page))[id].plan.filter(x=>x.id==='a').length===1);
 await page.evaluate(()=>window.frames[0].calendarAPI.refresh({action:'planExport',mode:'analysis'}));
 const report=await f.locator('#output').inputValue();
 ok('Analysis distinguishes AI and adaptive edits without journals',report.includes('AI + adaptive')&&report.includes('"source":"AI"')&&!report.includes('secret journal'));
 await ctx.close()
}
async function recoveryChecks(browser){
 const id='d-'+today,tomorrow=addD(today,1);
 const task=(id,title,at,len,extra={})=>{
   const base={date:today,title,cat:'Study',at,len,step:'Open the lecture',fixed:false,flag:false,...extra};
   return {...base,id,history:[{...base,type:'created',when:atTime}]}
 };
 const atTime=at(today,'00:00');
 const plan=[
   ...Array.from({length:4},(_,i)=>task('h'+i,'Harvard CS50 AI · '+i,15+i*90,45,{series:'cs50',flag:true})),
   task('py','Python',420,30,{rules:{mode:'optional'}}),
   task('break','Lunch',650,40,{fixed:true,cat:'Personal'}),
   task('am','Breakfast',0,10,{done:atTime+60000})
 ];
 const cache={
   [id]:{plan,journal:'Notes',weight:80,food:[{name:'Rice'}],ticks:['am']},
   ['d-'+tomorrow]:{plan:[task('h5','Harvard tomorrow',630,45,{date:tomorrow,series:'cs50'})]},
   's-1':{date:today,start:atTime,end:atTime+600000,activeMs:600000,mins:10,task:'h0',cat:'study',title:plan[0].title}
 };
 const {ctx,page}=await newPage(browser,{cache,widgets:true,touch:true,viewport:{width:375,height:790}});
 await page.clock.setFixedTime(new Date(at(today,'10:00')));
 await page.reload();
 const open=()=>page.click('[data-do="recover"]'),f=page.frameLocator('#calendarFrame');
 await open();
 await f.locator('#rcApply').waitFor();
 if(process.env.RECOVERY_SHOT){await f.locator('#modal').evaluate(m=>Promise.all(m.getAnimations().map(a=>a.finished)));await page.screenshot({path:process.env.RECOVERY_SHOT})}
 ok('Phone preview shows the next step, 35 remaining and lunch',/Resume Harvard/.test(await f.locator('.rcNext').innerText())&&/35m/.test(await f.locator('.rcNext').innerText())&&await f.locator('.rcFixed').count()===1);
 await f.locator('[data-limit="10"]').click();
 ok('Ten minute option offers one small step',await f.locator('.rcLine:not(.rcFixed):visible').count()===1&&/10m/.test(await f.locator('.rcNext').innerText()));
 await f.locator('.rcActions [data-cmd=close]').click();
 ok('Cancel is read-only',JSON.stringify((await readCache(page))[id])===JSON.stringify(cache[id]));
 await open();
 await f.locator('#rcApply').click();
 await page.locator('.nextTask').waitFor();
 const saved=await readCache(page),rows=saved[id].plan;
 ok('Single replan resumes, protects meal and sets extras aside',rows[0].at===600&&rows[0].len===35&&rows[1].at===690&&rows[4].at===null&&rows.length===plan.length,rows[0]);
 ok('Today clearly shows the resumed task',/Resume after 10m/.test(await page.locator('.nextTask').innerText()));
 ok('Set aside work omitted from widget feed',await page.evaluate(d=>!window.payload.days[d].some(x=>x.id==='py'),today));
 ok('Saved work, completion, meal, journal, food and next occurrence untouched',
   JSON.stringify({...saved[id],plan:rows.slice(5)})===JSON.stringify({...cache[id],plan:plan.slice(5)})&&
   ['s-1','d-'+tomorrow].every(k=>JSON.stringify(saved[k])===JSON.stringify(cache[k])));
 await page.reload();await open();
 ok('Repeat after reload is a no-op',await f.locator('#rcApply').isDisabled());
 await f.locator('#rcUndo').click();
 await page.waitForFunction(k=>JSON.parse(localStorage.server)[k].plan[0].at===15,id);
 const undone=(await readCache(page))[id].plan;
 ok('One undo restores all five tasks with history',undone.every((x,i)=>x.id===plan[i].id&&x.at===plan[i].at&&x.len===plan[i].len&&!x.recovery)&&undone[0].history.at(-1).type==='undo');
 await goTab(page,'today');await open();
 await f.locator('.rcHours summary').click();await f.locator('#rcCause').selectOption('energy');
 await f.locator('#rcApply').click();
 await page.click('.nextTask [data-start]');
 await page.waitForSelector('.nextTask .liveClock');
 const focus=(await readCache(page));
 ok('Start focus uses the resumed target and keeps its reason',focus.timer.task==='h0'&&focus.timer.tgt===35&&focus[id].plan[0].recovery.cause==='energy');
 await open();
 ok('Running timer blocks replan',await f.locator('#rcApply').isHidden()&&/still open/.test(await f.locator('.rcNext').textContent()));
 await f.locator('.rcActions [data-cmd=close]').click();
 await page.click('.nextTask [data-do=pause]');await open();
 ok('Paused session remains intact',await f.locator('#rcApply').isHidden()&&(await readCache(page)).timer.paused);
 await ctx.close();
}
async function recoverySafety(browser){
 const id='d-'+today,doc={plan:[],journal:'Important'},cache={[id]:doc};
 const {page,ctx}=await newPage(browser,{cache,viewport:{width:1250,height:840}});
 const f=page.frameLocator('#calendarFrame'),loc=s=>f.locator(s),click=s=>loc(s).first().click();
 await page.clock.setFixedTime(new Date(at(today,'09:00')));await page.reload();
 const paste=async()=>{
   await expandDay(page);await page.click('#aiin');
   await page.fill('#ait','DAILY-CALENDAR\nmode: merge\ndate: '+today+'\n07:00-07:30 | TASK | Project | @work !important\n11:00-11:30 | TASK | Walk | @personal !keep\nANYTIME | TASK | Reading | @study !optional !20m\nANYTIME | TASK | Reply | @work\nEND-CALENDAR');
   await page.click('#aiapply');await click('[data-cmd=preview]');
 };
 await paste();await click('[data-cmd=apply]');
 const rows=async()=>(await readCache(page))[id].plan;
 await page.waitForFunction(k=>JSON.parse(localStorage.server)[k].plan.length===4,id);
 const initial=await rows();
 ok('Import preserves optional, protected, and explicit Anytime duration',initial[1].rules.mode==='keep'&&initial[2].rules.mode==='optional'&&initial[2].estimate&&initial[2].len===20);
 await goTab(page,'today');await page.click('.nextTask [data-do=edit]');
 await click('#editor details.fullEdit>summary');await click('#replanRules summary');
 await loc('[name=notBefore]').fill('10:05');await loc('[name=finishBy]').fill('10:55');
 await loc('[name=predecessor]').selectOption(initial[0].id);
 await click('#editor .primary');
 await loc('#editor').waitFor({state:'hidden'});
 const dep=(await rows()).find(x=>x.rules?.after);
 ok('Task editor persists local windows and a prerequisite',dep?.rules.from===605&&dep?.rules.by===655&&dep?.rules.after===initial[0].id);
 await goTab(page,'today');
 const open=async()=>{await page.click('[data-do=recover]');await loc('#rcApply').waitFor()};
 await open();
 ok('Replan explains dependency and missing estimate',/Waiting for a prerequisite/.test(await loc('#rcAside').textContent())&&/Add minutes/.test(await loc('#rcAside').textContent()));
 await click('#rcAside summary');
 const minutes=loc('[aria-label="Minutes left for Reply"]');
 await minutes.fill('18');await minutes.press('Tab');
 ok('Adding missing minutes updates preview',/Reply/.test(await loc('#rcResult .rcLine:visible').allTextContents().then(t=>t.join('')))&&await loc('#rcAside .rcLine').count()===1);
 await click('#rcApply');await page.locator('.nextTask').waitFor();
 const saved=await rows();
 ok('Manual estimate and dependency applied without moving protected task',saved[3].len===18&&saved[3].at===580&&saved[2].recovery.reason==='blocked'&&saved[1].at===660);
 await paste();
 ok('Reimport original after a replan skips all duplicates',await loc('[data-cmd=apply]').isDisabled()&&/4 duplicates/.test(await loc('dialog').innerText()));
 await goTab(page,'today');
 await open();await click('[data-limit="10"]');
 await page.clock.setFixedTime(new Date(at(today,'09:15')));
 await click('#rcApply');await loc('#rcApply').waitFor({state:'hidden'});
 ok('Stale preview expires without writing',JSON.stringify(await rows())===JSON.stringify(saved));
 await goTab(page,'today');await open();
 await page.evaluate(k=>{const cache=JSON.parse(localStorage['daily-cache-test']);cache[k].journal='Other tab';localStorage['daily-cache-test']=JSON.stringify(cache)},id);
 await click('#rcApply');await loc('#rcApply').waitFor({state:'hidden'});
 ok('A concurrent tab edit blocks the entire replan',JSON.stringify(await rows())===JSON.stringify(saved)&&await page.evaluate(k=>JSON.parse(localStorage['daily-cache-test'])[k].journal==='Other tab',id));
 await page.reload();await open();
 await page.evaluate(()=>{const set=Storage.prototype.setItem;Storage.prototype.setItem=function(k,v){if(k==='daily-q-test')throw new Error('full');return set.call(this,k,v)}});
 await click('#rcApply');await loc('#rcApply').waitFor({state:'hidden'});
 ok('Unavailable local storage leaves both copies intact',JSON.stringify(await rows())===JSON.stringify(saved)&&await page.evaluate(()=>window.DailyCalendar.read().items[0].at)===540);
 await ctx.close();
 const local={[id]:{plan:initial,journal:doc.journal}};
 const off=await newPage(browser,{local,offline:true,cache:local});
 await off.page.clock.setFixedTime(new Date(at(today,'09:00')));await off.page.reload();
 await off.page.click('[data-do=recover]');await off.page.frameLocator('#calendarFrame').locator('#rcApply').click();
 await off.page.waitForFunction(k=>JSON.parse(localStorage['daily-q-test']||'{}')[k]?.plan[0].at===540,id);
 await off.page.reload();await off.page.waitForSelector('.nextTask');
 ok('Offline replan survives restart and queues only today',await off.page.evaluate(k=>Object.keys(JSON.parse(localStorage['daily-q-test'])).join()===k&&window.DailyCalendar.read().items[0].at===540,id));
 await off.ctx.close();
}
const browser=await chromium.launch({executablePath:process.env.DAILY_CHROME});
async function plannerChecks(browser){
 const id='d-'+today,cache={[id]:{journal:'private',w:78,food:[],plan:[{id:'one',title:'Original',cat:'Study',date:today,at:600,len:60,history:[]}]}};
 for(const touch of [false,true]){
   const {ctx,page}=await newPage(browser,{cache,touch,viewport:touch?{width:360,height:780}:{width:1280,height:840}});
   await page.waitForFunction(()=>window.frames[0]?.calendarAPI);
   const code='12345678-1234-4321-8123-123456789012',batch='R'+code.replaceAll('-','');
   await page.evaluate(({batch,today})=>{
     window.plannerRpc=async(name,{op,code,tz})=>{
       if(name!=='daily_planner_client'||!code||!tz)throw Error('Missing request');
       if(op==='review')return {data:{batch,date:today,refs:{T08:'one'},commands:'UPDATE | T08 | title=New name'}};
       if(op==='undo')return {data:{batch}};
       if(op==='validate')return {data:{valid:!!window.validProposal}};
       throw Error(op);
     }
   },{batch,today});
   const open=op=>page.evaluate(hash=>location.hash=hash,'planner-'+op+'='+code);
   const f=page.frameLocator('#calendarFrame'),apply=f.locator('#patchApply');
   await open('review');await apply.waitFor();
   ok('Remote preview maps stable IDs and never writes before approval',await f.locator('#aiRows').innerText().then(s=>s.includes('New name'))&&JSON.stringify(await readCache(page))===JSON.stringify(cache));
   await apply.click();await apply.waitFor({state:'hidden'});
   ok('Stale remote proposal cannot apply',JSON.stringify(await readCache(page))===JSON.stringify(cache));
   await page.evaluate(()=>window.validProposal=true);await open('review');await apply.click();
   await page.waitForFunction(id=>JSON.parse(localStorage.server)[id].plan[0].title==='New name',id);
   const updated=(await readCache(page))[id];
   ok('Approval records the batch and preserves personal logs',updated.plan[0].history.at(-1).aiRevision===batch&&updated.w===78&&updated.journal==='private');
   page.once('dialog',d=>d.accept());await open('undo');
   await page.waitForFunction(id=>JSON.parse(localStorage.server)[id].plan[0].title==='Original',id);
   ok('Confirmed undo restores original task',true);
   await ctx.close()
 }
}
await plannerChecks(browser);
if(process.env.PLANNER_ONLY){await browser.close();process.exit(fail?1:0)}
await ipadWebChecks(browser);
await tabletChecks(browser);
if(process.env.TABLET_ONLY){await browser.close();process.exit(fail?1:0)}
await patchChecks(browser);
if(process.env.PATCH_ONLY){await browser.close();process.exit(fail?1:0)}
await recoveryChecks(browser);
await recoverySafety(browser);
if(process.env.RECOVERY_ONLY){await browser.close();process.exit(fail?1:0)}
// Short Week blocks show complete lines at every zoom, including metadata and flags.
for(const width of [390,1280,1646]){
 const entry=(id,at,len,title,extra={})=>({id,date:today,at,len,cat:'Study',history:[],title,...extra});
 const longTitle='Mathematics — Solve five calculus problems and correct mistakes';
 const plan=[entry('short',0,15,longTitle),entry('flag',30,60,'Read the new chapter and complete the practice questions',{flag:true}),
   entry('review',90,45,longTitle),entry('event',160,60,'Review meeting',{fixed:true,location:'First floor, west wing',attendance:{status:'attended',start:at(today,'02:40'),end:at(today,'03:40')}}),
   entry('left',240,60,longTitle,{flag:true}),entry('right',255,45,longTitle)];
 const {page,ctx}=await newPage(browser,{viewport:{width,height:960},cache:{['d-'+today]:{date:today,plan}},touch:width===390});
 await page.waitForFunction(()=>window.frames[0]?.calendarAPI);
 await goTab(page,'calendar');
 const cal=page.frameLocator('#calendarFrame');
 await cal.locator('.view [data-id=Week]').first().click();
 await cal.locator('#hours').evaluate(h=>h.scrollTop=0);
 const frame=page.frames().find(f=>f.url().endsWith('calendar.html'));
 const errors=await frame.evaluate(()=>{
   const errors=[],hours=document.getElementById('hours');
   const setZoom=z=>{
     const prior=document.querySelector('#hours .grid').offsetHeight/24;
     hours.dispatchEvent(new WheelEvent('wheel',{ctrlKey:true,bubbles:true,cancelable:true,deltaY:(prior-z)/.28}))
   };
   for(const z of [38,48,55,64,68,70,72,80,95,112,154]){
     setZoom(z);
     const cards=document.querySelectorAll('.column.current .blockBody');
     for(const card of cards){
       const box=card.getBoundingClientRect();
       for(const child of card.children){
         const rect=child.getBoundingClientRect();
         if(!rect.width||rect.left>=box.right)continue;
         if(rect.top<box.top-.1||rect.bottom>box.bottom+.1)errors.push([z,card.dataset.id,child.tagName,rect.height,box.height]);
       }
     }
   }
   setZoom(70);hours.scrollTop=0;
   return errors;
 });
 ok('Week labels fit whole lines at '+width+'px',errors.length===0,errors.slice(0,8));
 const title=cal.locator('.column.current [data-drag="review"] .blockBody b');
 if(width===1646)ok('Week fits full 45 minute example',await title.evaluate(t=>t.scrollHeight<=t.clientHeight+1));
 ok('Time marker stays behind Week labels',await cal.locator('#needle').evaluate(n=>getComputedStyle(n,'::after').display==='none'&&Number(getComputedStyle(n).zIndex)<Number(getComputedStyle(n.parentNode.querySelector('.block')).zIndex)));
 await cal.locator('.column.current [data-drag="short"] .blockBody').click({position:{x:7,y:8}});
 ok('Short Week block retains full text in details', (await cal.locator('.itemSheet .identity').textContent()).includes(longTitle));
 await ctx.close()
}
// Schedule and History run against a fake account with all requests intercepted.
for(const width of [390,1280]){
 const d=addD(today,-1),doc='d-'+d;
 const entry=(id,at,fixed=false,cat='Study')=>{
   const base={date:d,title:id,at,len:60,fixed,cat,step:'',flag:false};
   return {...base,id,history:[{...base,type:'created'}],done:null,removed:false}
 };
 const cache={[doc]:{date:d,w:75,food:[{f:'Bread',k:99}],journal:'Preserve',plan:[
   entry('Study',600),entry('Seminar',760,true),entry('Lunch',900,true,'Personal'),entry('Other',1060),entry('Dinner',1160,true,'Personal')
 ]},['d-'+today]:{date:today,plan:[]}};
 const {page,ctx}=await newPage(browser,{viewport:{width,height:840},touch:width<500,cache});
 const cal=page.frameLocator('#calendarFrame'),loc=s=>cal.locator(s),click=s=>loc(s).first().click();
 const saved=async id=>(await readCache(page))[doc].plan.find(x=>x.id===id);
 const frame=()=>page.frames().find(f=>f.url().endsWith('calendar.html'));
 await page.waitForFunction(()=>window.frames[0]?.calendarAPI);
 await goTab(page,'calendar');
 const openDate=async()=>frame().evaluate(d=>window.calendarAPI.refresh({date:d}),d);
 await openDate();
 const editor=loc('#editor'),save=async()=>{await click('#editor .primary');await editor.waitFor({state:'hidden'})};
 const block=id=>'.column [data-drag="'+id+'"] ';
 ok('Attendance defaults by category',await loc(block('Seminar')+'.attendance').count()===1&&!await loc(block('Lunch')+'.attendance').count());
 await click(block('Study')+'.blockBody');
 await click('[data-part=when]');
 await loc('[name=to]').fill('10:30');await loc('[name=at]').fill('11:00');
 ok('Move keeps the adjusted duration',await loc('[name=to]').inputValue()==='11:30');
 await save();
 ok('Changed time preserves original',(await saved('Study')).at===660&&(await saved('Study')).history[0].at===600);
 await click(block('Study')+'.blockBody');
 await click('[data-part=title]');
 await loc('#editor [name=title]').fill('Study maths');
 await page.evaluate(doc=>{
   const host=window.DailyCalendar,read=host.read,remote=read();
   remote.items.find(x=>x.id==='Study').step='From tablet';
   host.read=()=>structuredClone(remote);window.frames[0].calendarAPI.refresh();
   host.read=read;
 },doc);
 ok('Background updates keep the draft open',await editor.isVisible()&&await loc('#editor [name=title]').inputValue()==='Study maths');
 await save();
 ok('Save merges only changed fields',(await saved('Study')).step==='From tablet'&&(await saved('Study')).title==='Study maths');
 await click(block('Study')+'.blockBody');
 await click('.itemBar [data-cmd=logTask]');await click('[data-cmd=usePlan]');
 await loc('#logForm').waitFor({state:'hidden'});
 const read=()=>page.evaluate(()=>window.DailyCalendar.read());
 ok('Scheduled time logs once and leaves task status alone',(await read()).sessions.some(s=>s.task==='Study'&&s.ms===1800000)&&!(await saved('Study')).done);
 await click('#toast [data-cmd=undo]');
 await page.waitForFunction(()=>!window.DailyCalendar.read().sessions.length);
 await click(block('Study')+'.blockBody');await click('.itemBar [data-cmd=logTask]');await click('[data-cmd=minutes][data-id="15"]');
 await loc('#logForm').waitFor({state:'hidden'});
 ok('Preset logs only chosen minutes',(await read()).sessions[0].ms===900000);
 await click(block('Lunch')+'.blockBody');await click('[data-cmd=detailEdit]');
 await click('#editor details summary');await loc('[name=tracking]').selectOption('yes');await save();
 await click(block('Lunch')+'.attendance');
 await page.waitForFunction(doc=>JSON.parse(localStorage.server)[doc].plan.find(x=>x.id==='Lunch').attendance,doc);
 await click('[data-cmd=toggleActual]');
 ok('History shows only known time',await loc('.column .block').count()===2&&!(await loc('#hours').innerText()).includes('Seminar'));
 await click('[data-cmd=toggleActual]');
 await click('[data-cmd=add]:visible');
 ok('Plus creates an anytime task by default',await loc('[name=loose]').isChecked());
 await loc('#editor [name=title]').fill('Read tomorrow 3pm for 45 minutes');
 await click('#whenChip');await loc('[name=at]').fill('16:00');await loc('#editor [name=title]').fill('Read chapter 4');
 ok('Explicit time beats text parsing',await loc('[name=at]').inputValue()==='16:00'&&await loc('[name=to]').inputValue()==='16:45');
 await save();
  const future=addD(today,1);
 await frame().evaluate(d=>window.calendarAPI.refresh({date:d}),future);
 const grid=loc('#hours .column').first();
 await loc('#hours').evaluate(h=>h.scrollTop=h.querySelector('.grid').offsetHeight*8/24);
 const bounds=await grid.boundingBox();
 await page.mouse.click(bounds.x+25,bounds.y+bounds.height*10/24);
 await loc('#editor [name=title]').fill('Time block');
 ok('Grid has a compact composer and live preview',await loc('.inlineComposer .inlineRow').isVisible()&&(await loc('.draftPreview').innerText()).includes('Time block'));
 await click('[data-cmd=expandDraft]');
 ok('More options keeps the same draft',await loc('#editor [name=title]').inputValue()==='Time block');
 await save();
 ok('Timeline uses the tapped hour',(await read()).items.find(x=>x.title==='Time block').at===600);
 await openDate();
 await loc('#hours').evaluate(h=>h.scrollTop=h.querySelector('.grid').offsetHeight*7/24);
 const prevBox=await grid.boundingBox();
 await page.mouse.move(prevBox.x+25,prevBox.y+prevBox.height*8/24);await page.mouse.down();
 await page.mouse.move(prevBox.x+25,prevBox.y+prevBox.height*9/24,{steps:5});await page.mouse.up();
 await loc('#logForm [name=title]').fill('Walk');
 await click('[data-cmd=planInstead]');
 ok('Past selection can switch to Schedule',await loc('#editor [name=title]').inputValue()==='Walk'&&await loc('[name=at]').inputValue()==='08:00');
 page.once('dialog',d=>d.accept());await click('.inlineRow [data-cmd=close]');await editor.waitFor({state:'hidden'});
 await page.waitForTimeout(300);
await openDate();await click(block('Other')+'.tick');await page.waitForFunction(d=>JSON.parse(localStorage.server)[d].plan.find(x=>x.id==='Other').done,doc);
 await loc('dialog[open]').waitFor({state:'hidden'});
 await goTab(page,'insights');await loc('#comparison').waitFor();
 await click('#comparison [data-id="-1"]');
 ok('Schedule and History show both time ranges',await loc('#comparison .outline').count()>=3&&await loc('#comparison .solid').count()===2);
 await click('.stats [data-cmd=export]');await loc('#exportForm [name=from]').fill(d);await click('#exportForm .primary');
 const report=JSON.parse((await loc('#output').inputValue()).split('\n')[1]);
 const record=report.execution.find(r=>r.id==='Study');
 ok('Export separates original and final delays',record.timing.reschedules===1&&record.timing.delayFromOriginalMinutes===75&&record.timing.delayFromFinalMinutes===15,record);
 ok('Untracked event excluded and completion alone adds no time',report.stats.eventAttendance.unconfirmed===1&&report.stats.total.begun===1&&(await read()).sessions.length===1);
 const result=(await readCache(page))[doc];
 ok('Unrelated fields survive',result.journal==='Preserve'&&result.w===75&&result.food[0].k===99);
 await ctx.close();
}
// Calendar moves use the real pointer handlers and a local, isolated account.
{
 const id='d-'+today;
 const entry=(id,at,len)=>({id,date:today,title:'Test '+id,cat:'Study',at,len,history:[],fixed:true,removed:false});
 const a=entry('a',600,30),b=entry('b',660,60),c=entry('c',770,25);
 const cache={[id]:{date:today,plan:[a,b,c],w:71,journal:'unchanged',food:[{f:'Bread',k:99}]}};
 const {ctx,page}=await newPage(browser,{cache,viewport:{width:390,height:844},touch:true});
 const cal=page.frameLocator('#calendarFrame'),hours=cal.locator('#hours');
 const start=async()=>{
   await page.waitForFunction(()=>window.frames[0]?.calendarAPI);
   await page.evaluate(()=>window.dailyWidgetOpen('calendar'));
   await hours.evaluate(el=>el.scrollTop=el.querySelector('.grid').offsetHeight*9/24);
 };
 const data=async()=> (await readCache(page))[id],record=async()=> (await data()).plan.find(x=>x.id==='a');
 const waitAt=async at=>page.waitForFunction(([id,at])=>JSON.parse(localStorage.server)[id].plan.find(x=>x.id==='a')?.at===at,[id,at]);
 const node=cal.locator('.block[data-drag="a"]');
 const point=async time=>{
   const rect=await node.boundingBox(),grid=await cal.locator('.grid').boundingBox();
   return {x:rect.x+20,y:rect.y+10,dest:grid.y+grid.height*time/1440+11}
 };
 const dragTo=async(time,hold=65)=>{
   const {x,y,dest}=await point(time);
   await page.mouse.move(x,y);await page.mouse.down();await page.mouse.move(x,dest,{steps:5});
   await page.waitForTimeout(hold);
   const preview=await cal.locator('.ghost').textContent();
   await page.mouse.up();return preview
 };
 await start();
 let label=await dragTo(625);
 await cal.locator('#toast [data-cmd=undo]').click();
 await waitAt(600);
 ok('Immediately undo a five-minute move',label.includes('10:25')&&(await record()).history.at(-1).type==='undo',label);
 const options=async cmd=>{
   await cal.locator('.phoneTools [data-cmd=display]').click();
   await cal.locator('[data-cmd="'+cmd+'"]').click()
 };
 await page.waitForTimeout(275);
 await options('redo');await waitAt(625);
 ok('Redo changes the same event', (await record()).at===625);
 label=await dragTo(671);await waitAt(630);
 ok('Quick drop uses the nearest available gap',label.includes('Hold to overlap')&&(await data()).plan[1].at===660,label);
 await page.waitForTimeout(300);label=await dragTo(675,820);await cal.locator('[data-cmd=keepOverlap]').click();await waitAt(675);
 ok('A deliberate hold allows overlap without merging',label.includes('Overlap')&&(await data()).plan.length===3&&await cal.locator('.block.narrow').count()===2,label);
 await page.reload();await start();await options('rewind');await waitAt(630);
 ok('Undo survives reload and keeps both records',(await data()).plan.length===3);
 await node.locator('.blockBody').click();
 await cal.locator('.pastTimes summary').click();
 await cal.locator('.pastTimes [data-cmd=restoreTime]').last().click();await waitAt(600);
 const dayData=await data();
 ok('Original timing restore preserves other day data',dayData.w===71&&dayData.journal==='unchanged'&&dayData.food[0].k===99&&dayData.plan[0].history.at(-1).type==='restored');
 await page.evaluate(id=>{const s=JSON.parse(localStorage.server);s[id].plan[1].title='Synced title';s[id].plan[0].step='Synced note';localStorage.server=JSON.stringify(s)},id);
 await page.reload();await start();await options('rewind');await waitAt(630);
 ok('Undo leaves newer unrelated edits alone',(await data()).plan[1].title==='Synced title'&&(await record()).step==='Synced note');
 await page.evaluate(id=>{const s=JSON.parse(localStorage.server);s[id].plan[0].at=590;localStorage.server=JSON.stringify(s)},id);
 await page.reload();await start();await options('rewind');
 await cal.locator('#toast').filter({hasText:'changed since'}).waitFor();
 ok('Stale undo cannot overwrite a newer time',(await record()).at===590);
 const touch=await ctx.newCDPSession(page);
 const send=(type,x,y)=>touch.send('Input.dispatchTouchEvent',{type,touchPoints:type==='touchEnd'||type==='touchCancel'?[]:[{x,y}]});
 let pt=await point(625);
 await send('touchStart',pt.x,pt.y);
 await send('touchMove',pt.x,pt.y-55);await send('touchEnd');await page.waitForTimeout(320);
 ok('A quick swipe scrolls without moving a card',(await record()).at===590&&!await cal.locator('.ghost').count());
 await start();pt=await point(625);
 await send('touchStart',pt.x,pt.y);await page.waitForTimeout(410);
 await send('touchMove',pt.x,pt.dest);await page.waitForTimeout(90);
 ok('Held touch shows a lifted card and drop guide',await cal.locator('.liftedBlock').count()===1&&await cal.locator('.dropSlot').count()===1);
 await send('touchEnd');await waitAt(625);
 ok('Touch release commits the preview once',(await record()).at===625);
 await page.waitForTimeout(300);
 const tip=await node.locator('.resize').boundingBox();
 await page.mouse.move(tip.x+12,tip.y+tip.height/2);await page.mouse.down();await page.mouse.move(tip.x+12,tip.y+tip.height/2+13);
 await page.mouse.up();await page.waitForFunction(id=>JSON.parse(localStorage.server)[id].plan[0].len===35,id);
 ok('A resize stops at the following event boundary',(await record()).at===625&&(await record()).len===35);
 await cal.locator('#toast [data-cmd=undo]').click();await page.waitForFunction(id=>JSON.parse(localStorage.server)[id].plan[0].len===30,id);
 ok('Undo reverses only the resize',(await record()).at===625);
 await page.waitForTimeout(300);
 const hbox=await hours.boundingBox(),beforeScroll=await hours.evaluate(el=>el.scrollTop);
 pt=await point(625);await page.mouse.move(pt.x,pt.y);await page.mouse.down();await page.mouse.move(pt.x,hbox.y+hbox.height-6);
 await page.waitForTimeout(350);
 ok('Holding near the bottom scrolls without further pointer movement',await hours.evaluate(el=>el.scrollTop)>beforeScroll+10);
 await page.keyboard.press('Escape');await page.mouse.up();
 ok('Cancelled drag leaves the original position intact',(await record()).at===625&&await cal.locator('.liftedBlock').count()===0);
 await ctx.close()
}
{
 const task={id:'limit',date:today,title:'Test calendar history',cat:'Study',at:845,len:30,history:[]};
 const {page,ctx}=await newPage(browser,{cache:{['d-'+today]:{date:today,plan:[task]}},widgets:true,touch:true,viewport:{width:390,height:844}});
 await page.waitForFunction(()=>window.frames[0]?.calendarAPI);
 await page.evaluate(async()=>{
   for(let i=0;i<52;i++){
     window.dailyWidgetOpen('item','limit');
     const frame=window.frames[0],change=new Promise(resolve=>frame.document.addEventListener('daily-change',()=>resolve(),{once:true}));
     frame.document.querySelector('.itemSheet [data-cmd=done]').click();
     await change
   }
   await navigator.locks.request('daily.calendar.account.1',()=>{})
 });
 const length=await page.evaluate(()=>new Promise((resolve,reject)=>{
   const open=indexedDB.open('daily-calendar-changes');
   open.onsuccess=()=>{const db=open.result,r=db.transaction('changes').objectStore('changes').get('test');r.onsuccess=()=>{resolve(r.result?.undoStack.length);db.close()};r.onerror=reject};
   open.onerror=reject
 }));
 ok('Device history stops at 50 while item history continues growing',length===50&&(await readCache(page))['d-'+today].plan[0].history.length>50,length);
 const cal=page.frameLocator('#calendarFrame');
 await page.evaluate(()=>window.dailyWidgetOpen('item','limit'));
 await cal.locator('.itemSheet [data-cmd=start]').click();
 await cal.locator('.timer [data-cmd=finishMenu]').click();
 await cal.locator('#modal [data-cmd=finish]').click();
 await cal.locator('.phoneTools [data-cmd=display]').click();
 await cal.locator('[data-cmd=rewind]').click();
 await page.waitForFunction(id=>JSON.parse(localStorage.server)[id].plan[0].done,'d-'+today);
 const state=await readCache(page);
 ok('Finishing focus keeps Undo available and preserves the session',!state.timer&&Object.keys(state).filter(k=>k.startsWith('s-')).length===1);
 await ctx.close()
}

// Widgets use the authenticated plan, including offline actions, without replacing day data.
{
  const id='d-'+today,task={id:'w1',date:today,title:'Linear Algebra',cat:'Study',at:60,len:90,estimate:false,history:[]};
  const cache={cfg:{time:'12',lastTgt:35},[id]:{date:today,w:80,journal:'keep',plan:[
    task,{...task,id:'event',title:'Seminar',fixed:true,allDay:true,at:null},
    {...task,id:'miss',fixed:true,attendance:{status:'missed'}}]}};
  const {ctx,page}=await newPage(browser,{cache,widgets:true});
  await page.waitForFunction(()=>window.readyForWidget&&window.frames[0]?.calendarAPI);
  const p=await page.evaluate(()=>window.payload);
  ok('Widget snapshot belongs to signed-in account',p.owner==='test'&&p.time12);
  ok('Widget target uses last duration for unestimated blocks',p.days[today][0].target===35);
  ok('Missed events excluded and all-day preserved',p.days[today].length===2&&p.days[today][1].allDay);
  await page.evaluate(()=>window.dailyWidgetOpen('item','w1'));
  const editor=page.frameLocator('#calendarFrame').locator('#editor');
  const cal=page.frameLocator('#calendarFrame'),sheet=cal.locator('dialog.itemSheet[open]');
  ok('Agenda opens read-only task details',await sheet.isVisible()&&!await editor.isVisible()&&(await sheet.textContent()).includes('Linear Algebra'));
  await sheet.locator('[data-cmd=detailEdit]').click();
  ok('Editing requires an explicit tap',await editor.isVisible()&&await editor.locator('input').evaluateAll(nodes=>nodes.some(x=>x.value==='Linear Algebra')));
  await page.evaluate(()=>window.dailyBack());
  ok('Back from editing restores details',await sheet.isVisible());
  await page.evaluate(()=>window.dailyBack());
  ok('Back from widget returns without modifying records',await page.evaluate(()=>window.left===1&&!window.writes));
  await page.evaluate(()=>window.dailyWidgetOpen('item','event'));
  ok('Event opens in view mode',await sheet.isVisible()&&(await sheet.textContent()).includes('Seminar')&&!await editor.isVisible());
  await page.keyboard.press('Escape');
  await page.evaluate(()=>window.dailyWidgetOpen('add'));
  ok('Add task opens a blank editor',await editor.isVisible()&&!await editor.locator('input').evaluateAll(nodes=>nodes.some(x=>x.value==='Linear Algebra')));
  await page.evaluate(()=>window.dailyBack());
  await page.evaluate(()=>window.dailyWidgetOpen('capture'));
  ok('Later shortcut opens focused input',await page.evaluate(()=>window.keyboard&&document.activeElement.id==='lt'));
  const returns=await page.evaluate(()=>window.left);
  await page.fill('#lt','Send the seminar notes');await page.press('#lt','Enter');
  ok('Widget capture returns after a durable save',await page.evaluate(n=>window.left===n+1,returns));
  await page.waitForFunction(()=>Object.values(JSON.parse(localStorage.server)).some(x=>x.t==='Send the seminar notes'));
  await page.fill('#lt','Another thought');await page.press('#lt','Enter');
  ok('Later stays open for ordinary saves',await page.evaluate(n=>window.left===n+1,returns));
  await ctx.close();
  const first=Date.now()-40000;
  const timer={cat:'study',at:first,first,acc:0,paused:false,tgt:35};
  const stale=await newPage(browser,{cache:{...cache,timer},widgets:true,actions:[['finish',Date.now(),first-5000]]});
  ok('Stale widget finish leaves a newer timer running',(await readCache(stale.page)).timer?.first===first);
  await stale.ctx.close();
  const newer={...cache,[id]:{...cache[id],journal:'Laptop edit'}};
  const replay=await newPage(browser,{cache:newer,local:cache,widgets:true,actions:[['done:w1',Date.now()]]});
  await replay.page.waitForFunction(()=>JSON.parse(localStorage.server)['d-'+window.payload.date].plan[0].done);
  const day=(await readCache(replay.page))[id];
  ok('Queued Done preserves newer laptop changes and weight',day.journal==='Laptop edit'&&day.w===80);
  await replay.ctx.close();
  for(const [reader,queue,expected] of [['test',null,true],['other',null,false],['test',{[id]:cache[id]},false]]){
    const readerPage=await newPage(browser,{cache,reader,queue});
    const result=await readerPage.page.evaluate(()=>[!!window.payload,window.writes]);
    ok('Read-only refresh checks account and offline edits '+reader+' '+!!queue,result[0]===expected&&!result[1]);
    await readerPage.ctx.close();
  }
}
// Details, timeline positioning, return routes and capture are read-only until explicit Save.
{
 const item={date:today,id:'now17',title:'Review linear algebra and practice the first set of questions',step:'Open lecture 7',at:1155,len:45,cat:'Study',history:[]};
 const any={...item,id:'any17',at:null,title:'Read the chapter'};
 const cache={['d-'+today]:{date:today,plan:[item,any]}};
 const {page,ctx}=await newPage(browser,{cache,viewport:{width:390,height:844},touch:true});
 await page.waitForFunction(()=>window.frames[0]?.calendarAPI);
 const cal=page.frameLocator('#calendarFrame'),details=cal.locator('dialog.itemSheet[open]');
 await page.locator('.nextTask .readTitle').click();
 ok('Today opens details without an editor',await details.isVisible()&&!await cal.locator('#editor').isVisible());
 await details.locator('[data-cmd=close]').click();
 ok('Closing details returns to Today',await page.isVisible('.nextTask'));
 await page.evaluate(()=>window.dailyWidgetOpen('item','now17'));
 const hours=cal.locator('#hours');
 ok('Widget reveals selected time',await hours.evaluate(el=>{
   const y=el.querySelector('.grid').offsetHeight*1155/1440-el.scrollTop;
   return y>=0&&y+el.getBoundingClientRect().top<el.ownerDocument.querySelector('#modal').getBoundingClientRect().top;
 }));
 await page.evaluate(()=>window.dailyBack());
 await goTab(page,'calendar');
 const view=async name=>cal.locator('[data-cmd=view][data-id="'+name+'"]:visible').first().click();
 await view('Week');await view('Day');
 ok('Day view shows current time',await hours.evaluate(el=>{
   const now=new Date(),y=el.scrollHeight*(now.getHours()*60+now.getMinutes())/1440-el.scrollTop;
   return y>=-3&&y<=el.clientHeight+3
 }));
 await hours.evaluate(el=>el.scrollTop=70);
 await page.evaluate(()=>window.frames[0].calendarAPI.refresh());
 ok('Passive refresh does not steal scroll',await hours.evaluate(el=>Math.abs(el.scrollTop-70)<2));
 ok('Reading details never writes records',!await page.evaluate(()=>window.writes));
 await ctx.close()
}

/* ---- T1: neutral defaults for a genuinely new user ---- */
{
  const {ctx,page}=await newPage(browser);
  const body=await page.textContent('main');
  ok('T1 heading is Today',/\bToday\b/.test(await page.textContent('.top h1')));
  ok('T1 no Day N',!/Day \d|Day 1/.test(body));
  ok('T1 no personal content',!/DPP|Networks|Security|Flight to HK|Kwark|HiPRO/.test(body));
  ok('T1 empty timetable action',await page.isVisible('text=Plan something'));
  ok('T1 empty food library action',await page.isVisible('text=Add food'));
  ok('T1 no goal prompt',!await page.isVisible('#goaladd')&&!await page.isVisible('#goalchip'));
  await goTab(page,'focus');
  const cats=await page.$$eval('[data-cat]',bs=>bs.map(b=>b.textContent.trim()));
  ok('T1 generic categories',JSON.stringify(cats)===JSON.stringify(['Study','Work','Personal']),cats.join(','));
  await goTab(page,'body');
  await goTab(page,'settings');await page.click('#bset summary');
  ok('T1 targets unset',(await page.inputValue('#ck'))===''&&(await page.inputValue('#cp'))===''&&(await page.inputValue('#cg'))==='');
  await ctx.close();
}

{
  const {ctx,page}=await newPage(browser);
  await expandDay(page);await page.click('#ttgo');
  await page.fill('#blockname','Review');
  await page.selectOption('#blockcat','work');
  await page.click('#blockform .pri');
  ok('First timetable block can start Focus',await page.isVisible('.tt [data-start="work"]'));
  await page.click('#flgo');
  await page.fill('#fln','Pear');await page.fill('#flk','50');await page.fill('#flp','1.2');
  await page.click('#flf .pri');
  await page.fill('#fg','150');await page.click('#ff .pri');
  await page.click('[data-fed]');
  await page.fill('#feg','200');await page.click('#fef .pri');
  const records=await readCache(page),item=records['d-'+today].food[0];
  ok('First food log and portion adjustment',item.k===100&&item.p===2.4);
  ok('New library preserves timetable',records.cfg.tt==='09:00 Review @work');
  await page.click('[data-day="1"]');ok('Tomorrow heading',(await page.textContent('h1')).includes('Tomorrow'));
  await page.click('[data-day="1"]');ok('Full date heading',/^\w+,? \d+ \w+ \d{4}$/.test(await page.textContent('h1')));
  await ctx.close();
}

/* ---- T2: seeded personal config survives ---- */
{
  const cache={cfg:{kcal:1950,prot:140,goal:75,tt:'09:00 Study block @dpp\n10:00 Break ~',foods:'Rice | 350 | 7',cats:'DPP, Networks'},['d-'+today]:{date:today,w:80,ticks:[],food:[]}};
  const {ctx,page}=await newPage(browser,{cache});
  const body=await page.textContent('main');
  ok('T2 timetable rendered',body.includes('Study block'));
  ok('T2 category label',body.includes('DPP focus'));
  ok('T2 food chip',body.includes('Rice'));
  ok('T2 kcal target shown',body.includes('1950'));
  ok('T2 weight shown in kg',(await page.textContent('#weight-value'))==='80.00 kg');
  await goTab(page,'focus');
  const cats=await page.$$eval('[data-cat]',bs=>bs.map(b=>b.textContent.trim()));
  ok('T2 categories kept',cats.includes('DPP')&&cats.includes('Networks'),cats.join(','));
  await ctx.close();
}

/* ---- T3: old 4-field sessions readable + grouped history ---- */
{
  const old1={cat:'dpp',date:mon,start:at(mon,'09:00'),mins:50};           // this week, no end
  const old2={cat:'networks',date:addD(mon,-10),start:at(addD(mon,-10),'14:00'),mins:30}; // older
  const cache={cfg:{cats:'DPP, Networks'},'s-1':old1,'s-2':old2};
  const {ctx,page}=await newPage(browser,{cache});
  await goTab(page,'focus');
  const html=await page.content();
  ok('T3 old session shown',html.includes('50 min'));
  ok('T3 derived end time',html.includes('09:00–09:50'),(html.match(/\d\d:\d\d–\d\d:\d\d/g)||[]).join(' '));
  ok('T3 earlier group exists',await page.isVisible('.hist > summary'));
  await page.click('.hist > summary');
  const hist=await page.textContent('.hist');
  ok('T3 month group totals',/0h 30m/.test(hist));
  ok('T3 older session listed',hist.includes('14:00–14:30'));
  await page.click('.hist > details > summary');
  await page.click('.hist .week summary');
  ok('Month and week expand to a session',await page.isVisible('[data-ssid="s-2"]'));
  await ctx.close();
}

/* ---- T4: finishing a timer stores end + active mins ---- */
{
  const now=Date.now(),start=now-90*60000;
  const cache={timer:{cat:'study',at:start,first:start,acc:0,paused:false,tgt:60}};
  const {ctx,page}=await newPage(browser,{cache});
  await goTab(page,'focus');
  await page.click('#tfin');
  const c=await readCache(page);
  const sid=Object.keys(c).find(k=>k.startsWith('s-'));
  ok('T4 session saved',!!sid);
  ok('T4 end recorded',sid&&typeof c[sid].end==='number'&&c[sid].end>c[sid].start);
  ok('T4 active mins',sid&&c[sid].mins===90,JSON.stringify(c[sid]));
  ok('T4 timer cleared',!c.timer);
  await ctx.close();
}

/* ---- T4b: pause/resume/discards excluded from duration ---- */
{
  const now=Date.now(),start=now-60*60000;
  const cache={timer:{cat:'study',at:now-20*60000,first:start,acc:30*60000,paused:false,tgt:60}};
  const {ctx,page}=await newPage(browser,{cache});
  await goTab(page,'focus');
  await page.click('#tfin');
  const c=await readCache(page);
  const sid=Object.keys(c).find(k=>k.startsWith('s-'));
  ok('T4b paused time excluded',sid&&c[sid].mins===50,JSON.stringify(sid&&c[sid].mins));
  await ctx.close();
}

/* ---- T5: featured goal countdown ---- */
{
  const mk=async goal=>{const {ctx,page}=await newPage(browser,{cache:goal?{goal}:{}});
    const chip=await page.$('#goalchip');
    const txt=chip?await chip.textContent():null;
    await ctx.close();return txt};
  ok('T5 future countdown',(await mk({name:'Trip',date:addD(today,18)})).includes('18 days to go'));
  ok('T5 today',(await mk({name:'Trip',date:today})).includes('today'));
  ok('T5 past = reached',(await mk({name:'Trip',date:addD(today,-1)})).includes('reached'));
  ok('T5 done state',(await mk({name:'Trip',date:addD(today,-1),done:true})).includes('done'));
  ok('T5 no goal = no chip',(await mk(null))===null);
  // create via UI
  const {ctx,page}=await newPage(browser);
  await goTab(page,'body');await goTab(page,'settings');await page.click('#bset summary');await page.click('#goaladd');
  await page.fill('#gn','Marathon');
  await page.fill('#gd',addD(today,30));
  await page.click('#gf .btn.pri');
  const c=await readCache(page);
  ok('T5 goal saved via UI',c.goal&&c.goal.name==='Marathon'&&c.goal.date===addD(today,30),JSON.stringify(c.goal));
  await ctx.close();
}

/* ---- T6: lb + 12h display, kg storage ---- */
{
  const cache={cfg:{unit:'lb',time:'12',cats:'Study'},['d-'+today]:{date:today,w:80,ticks:[],food:[]},
    's-9':{cat:'study',date:mon,start:at(mon,'13:05'),end:at(mon,'13:35'),mins:30}};
  const {ctx,page}=await newPage(browser,{cache});
  ok('T6 weight shown in lb',(await page.textContent('#weight-value'))==='176.4 lb',await page.textContent('#weight-value'));
  await goTab(page,'focus');
  ok('T6 12h session times',(await page.content()).includes('1:05 PM'));
  await goTab(page,'today');
  await page.click('#weight-value');await page.fill('#wev','180');await page.click('#wef .pri');
  const c=await readCache(page);
  ok('T6 stored back as kg',Math.abs(c['d-'+today].w-81.65)<0.01,JSON.stringify(c['d-'+today].w));
  await ctx.close();
}

/* ---- T7: weight chart tooltip + single reading ---- */
{
  const cache={cfg:{cats:'Study'},['d-'+today]:{date:today,w:80,ticks:[],food:[]}};
  const {ctx,page}=await newPage(browser,{cache});
  await goTab(page,'body');
  ok('T7 chart renders with 1 reading',await page.$('#wfig svg')!==null);
  await page.hover('[data-wpt]');
  ok('Desktop hover shows tooltip',await page.isVisible('.wtip'));
  await page.click('[data-wpt]');
  ok('T7 tooltip on tap',await page.isVisible('.wtip'));
  ok('T7 tooltip values',(await page.textContent('.wtip')).includes('80.00 kg')&&(await page.textContent('.wtip')).includes('7-day avg'));
  await page.click('.wtip [data-wedit]');
  ok('T7 edit sheet opens',await page.isVisible('#wef'));
  await page.fill('#wev','79.5');
  await page.click('#wef .btn.pri');
  const c=await readCache(page);
  ok('T7 weight edited',c['d-'+today].w===79.5,JSON.stringify(c['d-'+today].w));
  await ctx.close();
}

/* ---- T8: food export totals + backup export via download ---- */
{
  const cache={cfg:{cats:'Study'},['d-'+today]:{date:today,w:null,ticks:[],food:[{f:'Rice',g:500,k:1750,p:35},{f:'Chicken',g:150,k:201,p:34.5}]},goal:{name:'Trip',date:addD(today,18)}};
  const {ctx,page}=await newPage(browser,{cache});
  await goTab(page,'body');
  await goTab(page,'settings');await page.click('#bdata summary');
  const dl=await Promise.all([page.waitForEvent('download'),page.click('#expfood')]).then(([d])=>d);
  const txt=fs.readFileSync(await dl.path(),'utf8');
  ok('T8 daily total line',txt.includes('Daily total: 1,951 kcal · 70 g protein'),txt.split('\n').find(l=>l.includes('Daily total')));
  const dl2=await Promise.all([page.waitForEvent('download'),page.click('#exp')]).then(([d])=>d);
  const j=JSON.parse(fs.readFileSync(await dl2.path(),'utf8'));
  ok('T8 backup keeps docs incl goal',!!j.docs['d-'+today]&&j.docs.goal&&j.docs.goal.name==='Trip'&&!j.docs.timer);
  await ctx.close();
}

/* ---- T9: settings save merges, never wipes other keys ---- */
{
  const cache={cfg:{kcal:1950,cats:'DPP',foods:'Rice | 350 | 7',lastCat:'dpp',lastTgt:50}};
  const {ctx,page}=await newPage(browser,{cache});
  await goTab(page,'body');
  await goTab(page,'settings');await page.click('#bset summary');
  await page.fill('#ck','2000');
  await page.click('#cfgf .btn.pri');
  const c=await readCache(page);
  ok('T9 merge keeps keys',c.cfg.kcal===2000&&c.cfg.cats==='DPP'&&c.cfg.foods==='Rice | 350 | 7'&&c.cfg.lastCat==='dpp'&&c.cfg.lastTgt===50,JSON.stringify(c.cfg));
  await ctx.close();
}

/* ---- T10: food library + entry editing, category forms ---- */
{
  const cache={cfg:{cats:'Study',foods:'Rice | 350 | 7'},['d-'+today]:{date:today,w:null,ticks:[],food:[{f:'Rice',g:200,k:700,p:14}]}};
  const {ctx,page}=await newPage(browser,{cache});
  // library edit
  await goTab(page,'body');
  await page.click('#blib summary');
  await page.click('[data-flib="0"]');
  await page.fill('#flk','360');
  await page.click('#flf .btn.pri');
  let c=await readCache(page);
  ok('T10 library item edited',c.cfg.foods.includes('Rice | 360 | 7'),c.cfg.foods);
  // library add
  await page.fill('#fan','Eggs');await page.fill('#fak','155');await page.fill('#fap','13');
  await page.click('#fadd .btn');
  c=await readCache(page);
  ok('T10 library add',c.cfg.foods.includes('Eggs | 155 | 13'),c.cfg.foods);
  // entry edit on Today
  await goTab(page,'today');
  await page.click('[data-fed="0"]');
  await page.fill('#feg','250');
  await page.click('#fef .btn.pri');
  c=await readCache(page);
  ok('T10 food entry edited',c['d-'+today].food[0].g===250,JSON.stringify(c['d-'+today].food));
  // category add via form
  await goTab(page,'focus');
  await goTab(page,'settings');await page.click('#fset summary');
  await page.fill('#cnew','Reading');
  await page.click('#catform .btn');
  c=await readCache(page);
  ok('T10 category added',c.cfg.cats.includes('Reading'),c.cfg.cats);
  await ctx.close();
}

/* ---- T11: session edit sheet + mid-session category change + last-used ---- */
{
  const cache={cfg:{cats:'Study, Work',lastCat:'work',lastTgt:90},'s-1':{cat:'study',date:mon,start:at(mon,'09:00'),mins:45}};
  const {ctx,page}=await newPage(browser,{cache});
  await goTab(page,'focus');
  ok('T11 last-used preselected',await page.$eval('.cats button[aria-pressed="true"]',b=>b.textContent.trim())==='Work');
  ok('T11 last-used target',await page.$eval('.seg button[aria-pressed="true"]',b=>b.textContent.trim())==='90');
  // edit session
  await page.click('[data-ssid="s-1"]');
  await page.selectOption('#sec','work');
  await page.fill('#see','10:15');
  await page.click('#sesf .btn.pri');
  let c=await readCache(page);
  ok('T11 session edited',c['s-1'].cat==='work'&&c['s-1'].mins===75&&c['s-1'].end===at(mon,'10:15'),JSON.stringify(c['s-1']));
  // start + change category mid-session
  await page.click('[data-start="work"]');
  await page.click('[data-tcat="study"]');
  c=await readCache(page);
  ok('T11 mid-session cat change',c.timer&&c.timer.cat==='study',JSON.stringify(c.timer&&c.timer.cat));
  ok('T11 last-used persisted',c.cfg.lastCat==='study'&&c.cfg.lastTgt===90,JSON.stringify({lastCat:c.cfg.lastCat,lastTgt:c.cfg.lastTgt}));
  await ctx.close();
}

/* ---- T12: custom duration ---- */
{
  const {ctx,page}=await newPage(browser);
  await goTab(page,'focus');
  await page.fill('#tcust','35');

  await page.click('[data-start="study"]');
  const c=await readCache(page);
  ok('T12 custom duration used',c.timer&&c.timer.tgt===35&&c.cfg.lastTgt===35,JSON.stringify(c.timer&&c.timer.tgt));
  await ctx.close();
}

/* ---- T13: no horizontal overflow on a phone viewport ---- */
{
  const {ctx,page}=await newPage(browser,{viewport:{width:390,height:844},cache:{cfg:{cats:'Study, Work',tt:'09:00 Block @study',foods:'Rice | 350 | 7'},['d-'+today]:{date:today,w:80,ticks:[],food:[{f:'Rice',g:200,k:700,p:14}]},'s-1':{cat:'study',date:mon,start:at(mon,'09:00'),mins:45},goal:{name:'Trip',date:addD(today,18)}}});
  for(const tab of ['today','focus','body','later','mem']){
    await goTab(page,tab);
    await page.waitForTimeout(250);
    const w=await page.evaluate(()=>document.documentElement.scrollWidth);
    ok('T13 no overflow on '+tab,w<=390,'scrollWidth='+w);
  }
  await ctx.close();
}


// A fresh installation must not initialize a blank config on a failed read.
{
  const cache={cfg:{cats:'Reading',lastTgt:37,unit:'lb',time:'12',tt:'13:10 Read @reading',extra:true}};
  const {ctx,page}=await newPage(browser,{cache,offline:true});
  ok('Offline initial read cannot write defaults',!await page.isVisible('#ttgo')&&!await page.evaluate(()=>window.writes));
  await page.evaluate(()=>{window.offline=false});
  await page.click('#retry');
  await page.waitForSelector('#fullPlan');
  await expandDay(page);
  ok('Restored timetable uses saved clock format',(await page.textContent('.tt .t'))==='1:10 PM');
  await page.click('.tt [data-start="reading"]');
  const data=await readCache(page);
  ok('One tap starts with synced target and preserves settings',data.timer.tgt===37&&data.cfg.extra&&data.cfg.unit==='lb');
  await ctx.close();
}
{
  const id='d-'+today,previous=addD(today,-1),pending={date:today,journal:'Offline text',food:[],w:69};
  const local={[id]:pending,cfg:{cats:'Reading',foods:'Apple | 54 | 0.3'},['d-'+previous]:{date:previous,log:'local only'}};
  const {ctx,page}=await newPage(browser,{cache:{[id]:{date:today,journal:'older'}},local,queue:{[id]:pending},offline:true});
  ok('Offline cached journal restored',await page.inputValue('#journal')===pending.journal);
  await page.evaluate(()=>{window.offline=false;dispatchEvent(new Event('online'))});
  await page.waitForFunction(()=>localStorage['daily-q-test']==='{}');
  ok('Queue wins over remote stale day',(await readCache(page))[id].journal===pending.journal);
  await page.reload();await page.click('#all-food');await page.waitForSelector('[data-food]');
  const restored=await page.evaluate(()=>JSON.parse(localStorage['daily-cache-test']));
  ok('Unqueued local records and settings still available',restored['d-'+previous].log==='local only'&&restored.cfg.cats==='Reading');
  await ctx.close();
}
{
  const start=Date.now()-100*60000,stop=start+50*60000;
  const timer={cat:'study',first:start,at:start,acc:0,tgt:75,paused:false};
  const {ctx,page}=await newPage(browser,{cache:{timer},local:{timer},actions:[['pause',start+600000],['resume',start+1800000],['finish',stop]]});
  const id='s-'+stop;
  const rec=(await readCache(page))[id];
  ok('Queued native finish uses button time and excludes pauses',rec.end===stop&&rec.mins===30&&rec.activeMs===1800000);
  await goTab(page,'focus');
  await page.click('[data-ssid]');
  await page.selectOption('#sec','personal');
  await page.click('#sesf .pri');
  const after=(await readCache(page))[id];
  ok('Category-only edit preserves exact time and pauses',after.cat==='personal'&&after.start===start&&after.end===stop&&after.activeMs===rec.activeMs);
  await ctx.close();
}
{
  const cache={'s-old':{date:today,category:'reading',start:at(today,'09:00'),minutes:17},cfg:{cats:'Reading'}};
  const {ctx,page}=await newPage(browser,{cache});
  await goTab(page,'focus');
  ok('Long field names and derived end',(await page.textContent('.sl')).includes('09:00–09:17'));
  ok('No migration writes on read',!(await page.evaluate(()=>window.writes)));
  await page.locator('summary',{hasText:'Add a session'}).click();
  await page.fill('#mst','23:40');await page.fill('#men','00:25');await page.click('#madd button');
  const data=await readCache(page),entry=Object.values(data).find(x=>x.end);
  ok('Overnight manual session',entry.mins===45&&entry.end===at(addD(today,1),'00:25'));
  await ctx.close();
}
{
  const yesterday=addD(today,-1);
  const cache={cfg:{goal:77.123,unit:'kg',time:'24'},['d-'+today]:{date:today,w:72.4},['d-'+yesterday]:{date:yesterday,w:70.2}};
  const {ctx,page}=await newPage(browser,{cache,touch:true,viewport:{width:375,height:820}});
  await goTab(page,'body');
  await page.tap(`[data-wpt="${today}"]`);
  ok('Touch highlights point with measurement and mean',(await page.textContent('.wtip')).includes('71.30 kg')&&await page.getAttribute('.selected','data-point')===today);
  await page.tap(`[data-wpt="${yesterday}"]`);
  ok('Second tap selects another point',await page.getAttribute('.selected','data-point')===yesterday);
  await page.tap('#wfig',{position:{x:10,y:15}});
  ok('Tap blank chart to dismiss',!await page.isVisible('.wtip'));
  await goTab(page,'settings');await page.click('#bset summary');
  for(const unit of ['lb','kg','lb']){
    await page.selectOption('#cunit',unit);await page.click('#cfgf .pri');
  }
  const after=await readCache(page);
  ok('Unit round trip never rewrites measurements',after.cfg.goal===77.123&&after['d-'+today].w===72.4);
  await page.fill('#cg','180');await page.click('#cfgf .pri');
  ok('Edited lb goal converted once',Math.abs((await readCache(page)).cfg.goal-180*.45359237)<1e-8);
  await ctx.close();
}
{
  const cache={cfg:{cats:'Work',unit:'kg',foods:'Pear | 53 | 0.4',lastTgt:40},goal:{name:'Trip',date:addD(today,1)},
    ['d-'+today]:{date:today,journal:'Café 🍐',food:[{f:'Pear',k:53,p:.4,g:100}]},
    's-1':{cat:'work',date:today,start:at(today,'11:00'),end:at(today,'11:45'),mins:40,activeMs:2400000},
    'l-1':{t:'Book',at:new Date().toISOString()},'m-1':{date:today,at:'12',drive:'file',path:'test/1.jpg',cap:'Pear'}};
  const {ctx,page}=await newPage(browser,{cache,touch:true,viewport:{width:390,height:844}});
  ok('Tomorrow goal reads naturally',(await page.textContent('#goalchip')).includes('tomorrow'));
  await goTab(page,'body');await goTab(page,'settings');await page.click('#bdata summary');
  await page.evaluate(()=>{
    navigator.canShare=()=>true;
    navigator.share=async({files})=>{window.shared=await files[0].text()};
  });
  await page.click('#exp');
  await page.waitForFunction(()=>window.shared);
  const backup=await page.evaluate(()=>window.shared);
  const saved=JSON.parse(backup).docs;
  ok('Mobile Web Share includes all paged records and photo references',Object.keys(saved).length===6&&saved['m-1'].drive==='file'&&saved['s-1'].activeMs===2400000);
  await page.evaluate(()=>{window.DailyNative={saveFile:(...args)=>window.file=args}});
  await page.click('#expfood');
  const file=await page.evaluate(()=>window.file);
  ok('Android food picker gets UTF-8 totals',file[0].endsWith('.txt')&&file[1].includes('Daily total: 53 kcal · 0 g protein'));
  await page.click('#exp');
  ok('Android JSON can be parsed',await page.evaluate(()=>JSON.parse(window.file[1]).docs['l-1'].t==='Book'));
  await page.evaluate(()=>{delete window.DailyNative;navigator.share=async()=>{throw Error('failure')}});
  await page.click('#expfood');
  ok('Failed mobile share offers readable fallback',await page.isVisible('#exporttext'));
  await ctx.close();
  const next=await newPage(browser);
  await goTab(next.page,'body');await goTab(next.page,'settings');await next.page.click('#bdata summary');
  await next.page.fill('#impt',backup);await next.page.click('#imp');
  const restored=await readCache(next.page);
  ok('JSON round trip preserves complete record set',JSON.stringify(restored)===JSON.stringify(saved));
  await next.page.fill('#impt',JSON.stringify({docs:{cfg:{cats:'Stale'},['d-'+today]:{journal:'Stale'}}}));
  await next.page.click('#imp');
  const merged=await readCache(next.page);
  ok('Backup conflicts keep current settings and journal',merged.cfg.cats==='Work'&&merged['d-'+today].journal==='Café 🍐');
  await next.ctx.close();
}

{
  const cache={'s-legacy':{cat:'research',date:today,mins:25,start:at(today,'09:00')}};
  const {ctx,page}=await newPage(browser,{cache});
  await goTab(page,'focus');
  ok('Previously used categories survive a missing legacy config',await page.isVisible('[data-cat="research"]')&&!await page.isVisible('[data-cat="personal"]'));
  ok('Legacy categories recovered without writes',!await page.evaluate(()=>window.writes));
  await ctx.close();
}

// No personal photos or live Google credentials are used.
for(const native of [true,false]){
  const {ctx,page}=await newPage(browser);
  let originals=0;
  await page.evaluate(native=>{
    if(native){
      window.DailyNative={};
      window.DailyDrive={postMessage(){this.onmessage({data:JSON.stringify({token:'test'})})}};
    }else{
      window.google={accounts:{oauth2:{initTokenClient:({callback,scope})=>({
        requestAccessToken(){callback({access_token:'test',expires_in:3600,scope})}
      })}}};
    }
    window.failPreview=true;
  },native);
  await page.route('https://www.googleapis.com/**',r=>{
    const req=r.request();
    const headers={'access-control-allow-origin':'*','access-control-expose-headers':'Location'};
    if(req.url().includes('uploadType=resumable')){
      if(req.postData().includes('.png'))originals++;
      return r.fulfill({headers:{...headers,Location:'https://www.googleapis.com/fixture'},body:''});
    }
    return r.fulfill({headers,json:req.url().includes('?q=')?{files:[]}:{id:'fixture'}});
  });
  await goTab(page,'mem');await page.click('#drive-connect');
  await page.waitForSelector('a[href*="drive.google.com/drive/folders/fixture"]');
  ok('Drive folder verified via '+(native?'native bridge':'web consent'),(await page.textContent('#drive-status')).includes('Drive connected'));
  await page.click('#addm');
  await page.setInputFiles('#mfile',fileURLToPath(new URL('../icon-192.png',import.meta.url)));
  await page.fill('#mcap','A memory');
  await page.click('#msave');
  await page.waitForFunction(()=>document.querySelector('#mstat')?.textContent.includes('Original saved'));
  ok('Partial upload preserves draft and does not publish an incomplete memory',!(Object.keys(await readCache(page)).some(k=>k.startsWith('m-')))&&await page.inputValue('#mcap')==='A memory');
  await page.evaluate(()=>window.failPreview=false);await page.click('#msave');
  await page.waitForSelector('figcaption');
  const rec=Object.values(await readCache(page)).find(r=>r.drive);
  ok('Retry reuses original and saves JPEG preview',originals===1&&rec.cap==='A memory'&&rec.path.startsWith('test/m-')&&await page.evaluate(()=>window.lastUpload.type==='image/jpeg'));
  await ctx.close();
}

// Desktop columns, breakpoint changes, and full-height mouse hit areas.
{
  const prev=addD(today,-4),mid=addD(today,-1);
  const cache={cfg:{kcal:2000,tt:'09:00 Start',foods:'Apple | 50 | 0.3'},
    ['d-'+prev]:{date:prev,w:76},['d-'+mid]:{date:mid,w:74},
    ['d-'+today]:{date:today,w:75,food:[{f:'Apple',g:100,k:50,p:.3}]}};
  const {ctx,page}=await newPage(browser,{cache,viewport:{width:1440,height:940}});
  const bounds=s=>page.locator(s).first().boundingBox();
  const journal=await bounds('.endday'),plan=await bounds('.today-plan'),food=await bounds('#foodcard');
  ok('Wide Today pairs the journal and weight with food below Now',journal.x>food.x&&food.y>=plan.y+plan.height-1);
  const copy=await bounds('#copyy'),all=await bounds('#all-food');
  ok('Desktop food actions share a row',Math.abs(copy.y-all.y)<5);
  await page.fill('#journal','Draft across sizes');
  await page.setViewportSize({width:800,height:940});
  await page.waitForSelector('.today-review .endday');
  ok('Narrow Today restores the original order',(await bounds('.endday')).y>(await bounds('#foodcard')).y);
  await page.setViewportSize({width:1440,height:940});
  await page.waitForSelector('.today-review .endday');
  ok('Resizing preserves a single journal and its draft',await page.locator('#journal').count()===1&&await page.inputValue('#journal')==='Draft across sizes');
  await goTab(page,'body');
  const w=await bounds('#wfig'),c=await bounds('#calplot');
  const x=w.x+Number(await page.getAttribute('[data-point="'+mid+'"]','cx'));
  await page.mouse.move(x-15,w.y+4);
  ok('Weight hover uses nearest horizontal position above a dot',await page.getAttribute('.selected','data-point')===mid&&await page.locator('.wguide').count()===1);
  await page.mouse.move(w.x+2,w.y+w.height-4);
  ok('Weight hover reaches the earliest reading',await page.getAttribute('.selected','data-point')===prev);
  await page.mouse.move(1,1);
  ok('Weight preview clears on exit',!await page.isVisible('.wtip'));
  await page.mouse.click(x,w.y+8);await page.mouse.move(w.x+2,w.y+9);
  ok('Weight click locks the reading for editing',await page.getAttribute('.wtip button','data-wedit')===mid);
  await page.mouse.move(c.x+c.width-3,c.y+3);
  ok('Hover in empty space above short bar',await page.getAttribute('.cal .active','data-date')===today&&(await page.innerText('#calinfo')).includes('50 kcal'));
  await page.mouse.move(c.x+1,c.y+c.height-4);
  ok('Unlogged column shows no log',await page.getAttribute('.cal .active','data-date')===addD(today,-13)&&(await page.innerText('#calinfo')).includes('Not logged'));
  await page.mouse.move(1,1);
  ok('Calorie preview clears on exit',await page.locator('.cal .active').count()===0);
  await page.mouse.click(c.x+c.width-4,c.y+5);await page.mouse.move(c.x+2,c.y+7);
  ok('Click locks calories and clears weight',await page.getAttribute('.cal .active','data-date')===today&&!await page.isVisible('.wtip'));
  await page.click('h1');
  ok('Outside click clears the selection',await page.locator('.cal .active').count()===0);
  await ctx.close();
}

// Real touch sequences in a disposable browser with the Supabase fixture.
const phone={width:390,height:844};
async function swipe(page,locator,start,end,hold=0){
  const el=page.locator(locator).first();
  await el.evaluate(x=>x.scrollIntoView({block:'center'}));
  const box=await el.boundingBox(),cdp=await page.context().newCDPSession(page);
  const send=(type,f)=>cdp.send('Input.dispatchTouchEvent',{type,touchPoints:type==='touchEnd'?[]:[{x:box.x+box.width*f,y:box.y+box.height*.47}]});
  await send('touchStart',start);
  if(hold)await page.waitForTimeout(hold);
  for(let i=1;i<=8;i++)await send('touchMove',start+(end-start)*i/8);
  await send('touchEnd',end);
  await cdp.detach();
}
const oldFood={f:'Rice',g:100,k:204,p:3};
const names=['Rice','Bread','Milk','Chicken','Beans','Oats','Butter','Cheese'];
const library=names.map(n=>n+' | 212 | 9').join('\n');
// The 1x1 Food shortcut uses the same Today log even when launched from another day.
{
  const id='d-'+today,previous='d-'+addD(today,-1);
  const cache={cfg:{foods:library,foodPins:['Milk','Bread']},[id]:{date:today,food:[oldFood],journal:'keep'},[previous]:{date:addD(today,-1),food:[oldFood]}};
  const {ctx,page}=await newPage(browser,{cache,widgets:true,touch:true,viewport:phone});
  await page.click('[data-day="-1"]');
  await page.evaluate(()=>window.dailyWidgetOpen('food'));
  const box=await page.locator('#foodcard').boundingBox();
  ok('Food widget jumps to Today with pins in view and no writes',box.y>=0&&box.y<150&&await page.locator('#favorites button').first().innerText()==='Milk'&&!await page.evaluate(()=>window.writes),box);
  await page.tap('[data-food="2"]');await page.fill('#fg','150');
  await page.evaluate(()=>window.dailyWidgetOpen('food'));
  ok('Repeated Food tap preserves an unsubmitted portion',await page.inputValue('#fg')==='150'&&!await page.evaluate(()=>window.writes));
  await page.tap('#ff .pri');
  await page.tap('[data-food="1"]');await page.fill('#fg','30');await page.tap('#ff .pri');
  await page.waitForFunction(id=>JSON.parse(localStorage.server)[id].food.length===3,id);
  const saved=await readCache(page),rows=saved[id].food;
  ok('Food stays open for ingredients and uses normal nutrition values',!await page.evaluate(()=>window.left)&&rows[1].f==='Milk'&&rows[1].k===318&&rows[2].g===30);
  ok('Food widget preserves journal, old entries and other dates',saved[id].journal==='keep'&&rows[0].k===204&&JSON.stringify(saved[previous])===JSON.stringify(cache[previous]));
  await ctx.close();
}
{
  const {ctx,page}=await newPage(browser,{cache:{cfg:{foods:library}},widgets:true,touch:true,viewport:phone});
  await page.evaluate(()=>{window.dailyWidgetOpen('capture');window.dailyWidgetOpen('food')});
  ok('Food opens unpinned library from Later',await page.isVisible('#more-food button')&&!await page.evaluate(()=>window.writes));
  await ctx.close();
}
{
  const {ctx,page}=await newPage(browser,{cache:{cfg:{}},widgets:true,touch:true,viewport:phone});
  await page.evaluate(()=>window.dailyWidgetOpen('food'));
  ok('Empty Food shortcut offers Add food',await page.isVisible('#flgo')&&!await page.evaluate(()=>window.writes));
  await ctx.close();
}
{
  const cache={cfg:{kcal:2000,foods:library},['d-'+today]:{date:today,food:[oldFood],journal:'keep me'}};
  const {ctx,page}=await newPage(browser,{cache,touch:true,viewport:phone});
  ok('No automatic pins or data migration',!await page.isVisible('[data-food]')&&!await page.evaluate(()=>window.writes));
  await page.tap('#all-food');await goTab(page,'body');await goTab(page,'today');
  ok('Expanded food selection survives tab changes',await page.isVisible('[data-food]'));
  const entry=async mins=>{
    await page.evaluate(m=>{window.realNow??=Date.now;Date.now=()=>window.realNow()+m*60000},mins);
    await page.tap('[data-food="2"]');await page.fill('#fg','100');await page.tap('#ff .pri');
  };
  await entry(0);await entry(25);await entry(65);
  const getDay=async()=> (await readCache(page))['d-'+today];
  const d=await getDay(),id=d.food[1].meal;
  ok('Rolling window, 65 minutes cooking with no gap over 45',id&&d.food.slice(1).every(f=>f.meal===id));
  ok('Legacy nutrition and journal untouched',JSON.stringify(d.food[0])===JSON.stringify(oldFood)&&d.journal==='keep me');
  await page.tap('[data-time="'+id+'"]');
  await page.locator('.timefield').evaluate(el=>{el.value='13:55';el.dispatchEvent(new Event('change'))});
  await entry(70);
  ok('Manual meal time survives new entries',(await getDay()).meals[id].manual==='13:55'&&(await getDay()).food[4].meal===id);
  await entry(116);
  const after=await getDay(),other=after.food[5].meal;
  ok('46-minute gap starts a different group',other!==id);
  await page.evaluate(()=>document.querySelector('.meals').scrollIntoView({block:'center'}));
  const src=await page.locator('[data-fed="5"]').boundingBox(),dest=await page.locator('[data-time="'+id+'"]').boundingBox();
  const cdp=await ctx.newCDPSession(page);
  const touch=(type,x,y)=>cdp.send('Input.dispatchTouchEvent',{type,touchPoints:type==='touchEnd'?[]:[{x,y}]});
  await touch('touchStart',src.x+12,src.y+15);await page.waitForTimeout(430);
  await touch('touchMove',dest.x+12,dest.y+10);await page.waitForTimeout(550);await touch('touchEnd');
  const moved=await getDay();
  ok('Long-press drag reassigns without changing timestamps',moved.food[5].meal===id&&moved.food[5].loggedAt===after.food[5].loggedAt);
  if(await page.isVisible('#undo-food'))await page.tap('#undo-food');
  ok('Undo restores groups and time',JSON.stringify((await getDay()).food)===JSON.stringify(after.food));
  await page.tap('[data-togglemeal="'+id+'"] >> nth=0');
  await page.locator('.meals').evaluate(el=>el.scrollIntoView({block:'center'}));
  const ingredient=await page.locator('[data-fed="1"]').boundingBox();
  await touch('touchStart',ingredient.x+12,ingredient.y+15);
  await page.locator('.newmeal').waitFor({state:'visible'});
  const split=await page.locator('.newmeal').boundingBox();
  await touch('touchMove',split.x+40,split.y+20);await page.waitForTimeout(100);await touch('touchEnd');
  const grouped=await getDay();
  ok('Manual split creates a separate group without touching nutrition',grouped.food[1].meal!==id&&grouped.food[1].k===after.food[1].k&&grouped.foodSession.at===after.foodSession.at);
  await page.evaluate(()=>{Date.now=()=>window.realNow()+170*60000});
  await goTab(page,'body');await goTab(page,'today');
  ok('Collapse only on returning after inactivity',!await page.isVisible('[data-food]'));
  await goTab(page,'body');await page.click('#blib summary');
  await page.click('[data-flib="0"]');await page.check('#flpin');await page.fill('#flk','222');await page.click('#flf .pri');
  await page.click('#bulk');const text=await page.inputValue('#foodtext');
  ok('Bulk editor sees individual changes',text.startsWith('Rice | 222 | 9'));
  await page.fill('#foodtext',text+'\nBroken');await page.click('#reviewfoods');
  ok('Bad paste rejected',(await page.textContent('#bulkstatus')).includes('Invalid line')&&(await readCache(page)).cfg.foods===text);
  const updated=text.replace('222','290').replace('Beans | 212 | 9','Egg | 120 | 10');
  await page.fill('#foodtext',updated);await page.click('#reviewfoods');
  ok('Review counts before saving',(await page.textContent('#bulkstatus')).includes('1 added · 1 updated · 1 removed')&&(await readCache(page)).cfg.foods===text);
  await page.click('#reviewfoods');
  ok('Bulk save updates library while preserving past meals and pin',(await readCache(page)).cfg.foods===updated&&(await readCache(page)).cfg.foodPins[0]==='Rice'&&(await getDay()).food[0].k===204);
  await ctx.close();
}
{
  const cache={cfg:{kcal:2000,foods:library,foodPins:names.slice(0,7)}};
  for(let i=0;i<42;i++){
    const date=addD(today,-i);
    cache['d-'+date]={date,w:75+i*.06,food:i===3?[]:[{...oldFood,k:1600+i*21}]};
  }
  const {ctx,page}=await newPage(browser,{cache,touch:true,viewport:phone});
  ok('Seven pinned, no hard limit',await page.locator('#favorites button').count()===7);
  await swipe(page,'#favorites button',.5,1.55,420);
  ok('Reordering pins leaves the library intact',(await readCache(page)).cfg.foodPins[0]==='Bread'&&(await readCache(page)).cfg.foods===library);
  await goTab(page,'body');
  await swipe(page,'#wfig',.14,.8);
  ok('Weight scrub follows touch',await page.locator('.wguide').count()===1&&await page.getAttribute('.selected','data-point')>=addD(today,-7));
  await swipe(page,'#calplot',.15,.75,260);
  ok('Hold and glide selects day without scrolling',await page.getAttribute('#calplot .active','data-date')===addD(today,-3)&&await page.innerText('#calinfo').then(t=>t.includes('Not logged')));
  await swipe(page,'#calplot',.18,.75);await page.waitForTimeout(550);
  ok('Free swipe snaps to older 14 whole days',await page.locator('.cal .b').count()===14&&await page.getAttribute('.cal .b:last-of-type','data-date')<today);
  await page.reload();await goTab(page,'body');
  ok('Reopen returns to latest 14',await page.getAttribute('.cal .b:last-of-type','data-date')===today);
  await page.click('#targets summary');await page.selectOption('#scope','since');
  await page.fill('#goald',addD(today,-6));await page.fill('#goalv','1950');await page.click('#daygoal .pri');
  await page.click('#targets summary');await page.fill('#goald',addD(today,-2));await page.fill('#goalv','1750');await page.click('#daygoal .pri');
  const state=await readCache(page);
  ok('Stepped goals and single-day exception',state.cfg.kcal===1950&&state['d-'+addD(today,-2)].kcalGoal===1750&&state['d-'+addD(today,-2)].w===75.12&&(await page.getAttribute('.steps path','d')).includes('V'));
  await page.tap('#calplot',{position:{x:260,y:80}});
  ok('Fixed calorie readout reports daily goal',(await page.innerText('#calinfo')).includes('1750'));
  await page.tap('#calplot',{position:{x:14,y:80}});
  ok('Old days identify the original target as a reference',(await page.innerText('#calinfo')).includes('Reference 2000'));
  await ctx.close();
}
{
  const photos=Array.from({length:8},(_,i)=>({date:addD(today,-i),cap:'A memory '+i,path:'test/p'+i+'.jpg',at:String(i)}));
  const cache=Object.fromEntries(photos.map((p,i)=>['m-'+i,p]));
  const {ctx,page}=await newPage(browser,{cache,touch:true,viewport:phone});
  await page.route(/preview\.jpg/,r=>{
    const height=r.request().url().includes('p1.jpg')?150:420;
    return r.fulfill({contentType:'image/svg+xml',body:'<svg xmlns="http://www.w3.org/2000/svg" width="300" height="'+height+'"><rect width="300" height="420" fill="teal"/></svg>'});
  });
  await goTab(page,'mem');
  await page.waitForFunction(()=>{
    const els=[...document.querySelectorAll('.post')];
    return els.length===8&&els.every(e=>e.querySelector('img')?.naturalWidth)&&els[2].getBoundingClientRect().left===els[1].getBoundingClientRect().left;
  });
  const positions=()=>page.locator('.post').evaluateAll(posts=>posts.map(el=>{const b=el.getBoundingClientRect();return [Math.round(b.left),b.top,b.bottom]}));
  // Natural sizes arrive before the ResizeObserver callback for the frame.
  await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve()))));
  const p=await positions();
  ok('Two columns on phone, no overlap',new Set(p.map(x=>x[0])).size===2&&p.every(([x,t],i)=>p.slice(0,i).every(([left,,bottom])=>left!==x||bottom<=t)));
  await page.tap('[data-open="0"]');ok('Gallery opens fullscreen viewer',await page.isVisible('.viewer'));await page.tap('#vclose');
  await page.setViewportSize({width:1500,height:950});await page.waitForFunction(()=>new Set([...document.querySelectorAll('.post')].map(e=>e.getBoundingClientRect().left)).size===5);
  ok('Five columns on desktop, no migration writes',!await page.evaluate(()=>window.writes));
  await ctx.close();
}

// Exercise the real service worker over loopback with only fixture data.
{
  const server=createServer((req,res)=>{
    const file=req.url==='/'?'index.html':req.url.slice(1);
    if(!['index.html','calendar.html','recovery.js','planning.js','sw.js','supabase.js','manifest.webmanifest','icon-192.png','icon-512.png'].includes(file)){
      res.writeHead(404);res.end();return;
    }
    res.setHeader('content-type',file.endsWith('.js')?'application/javascript':file.endsWith('.png')?'image/png':file.endsWith('.html')?'text/html':'application/json');
    res.end(file==='supabase.js'?STUB:fs.readFileSync(new URL(file,html)));
  });
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  const ctx=await browser.newContext();
  try{
    const page=await ctx.newPage();
    page.setDefaultTimeout(6000);
    await page.route('https://**/*',r=>r.abort());
    await page.addInitScript(()=>{window.offline=!navigator.onLine});
    await page.goto('http://127.0.0.1:'+server.address().port+'/');
    await page.waitForFunction(()=>navigator.serviceWorker.controller);
    await page.fill('#journal','A cached note');
    await page.locator('#journal').blur();
    await page.waitForFunction(()=>localStorage['daily-cache-test'].includes('A cached note'));
    await ctx.setOffline(true);
    await page.reload({waitUntil:'domcontentloaded'});
    ok('Service worker reloads cached app and journal offline',await page.inputValue('#journal')==='A cached note');
  }finally{await ctx.close();server.close()}
}
/* A historical colour change must never mutate the original source records. */
{
  const priorDay=addD(today,-1),names=['Security','DPP','Networks'];
  const cache={cfg:{cats:'Study, Work, Security, DPP, Networks',foods:'Rice | 350 | 7',organizer:{security:{label:'Security',parent:'study'},dpp:{label:'DPP',parent:'study'},networks:{label:'Networks',parent:'study',archived:true}}},
   'calendar-colors':{Security:'#008fa8',DPP:'#008fa8',Networks:'#008fa8',Custom:'#3095b1'},
   ['d-'+today]:{date:today,tt:'09:10 Security prep @security',journal:'Test notes',w:81,food:[{f:'Rice',g:100,k:350,p:7}]},
   's-first':{date:today,cat:'security',start:at(today,'08:00'),mins:120},
   's-second':{date:today,cat:'dpp',start:at(today,'10:00'),mins:65},
   's-third':{date:today,category:'networks',start:at(today,'11:10'),minutes:10},
   's-fourth':{date:priorDay,cat:'dpp',start:at(priorDay,'09:00'),mins:140},
   's-fifth':{date:priorDay,cat:'security',start:at(priorDay,'12:00'),mins:412}
  };
  const {ctx,page}=await newPage(browser,{cache,viewport:{width:360,height:800},touch:true});
  const f=page.frameLocator('#calendarFrame'),sheet=page.locator('#colourSheet');
  const hold=async target=>{
    await target.evaluate(x=>x.scrollIntoView({block:'center'}));
    const b=await target.boundingBox(),cdp=await ctx.newCDPSession(page);
    await cdp.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[{x:b.x+b.width/2,y:b.y+b.height/2}]});
    await page.waitForTimeout(620);
    await cdp.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});await cdp.detach()
  };
  const pick=async hex=>{await sheet.locator('summary').click();await page.fill('#hexHue',hex)};
  const apply=()=>sheet.locator('[data-apply]').click();
  await goTab(page,'insights');
  await f.locator('.periodRange [data-id=Custom]').click();
  await f.locator('#choosePeriod [name=from]').fill(priorDay);
  await f.locator('#choosePeriod [name=through]').fill(today);await f.locator('#choosePeriod button').click();
  const dots=f.locator('.sliceRow>.colourDot i'),bars=f.locator('#chart button'),mix=f.locator('.mix .ring');
  const colours=()=>dots.evaluateAll(els=>els.map(e=>e.style.backgroundColor));
  const hueList=await colours();
  ok('Historical fallback subjects get distinct colours without writes',new Set(hueList).size===3&&!await page.evaluate(()=>window.writes));
  ok('Subject slices exactly match the stacked segments',JSON.stringify(hueList)===JSON.stringify(await bars.last().locator('i span').evaluateAll(els=>els.map(e=>e.style.backgroundColor)))&&(await mix.textContent())==='12h 27m');
  await bars.first().hover();
  ok('Hover updates the per-subject readout',(await f.locator('#summary').textContent()).includes('6h 52m'));
  const box=await f.locator('#chart').boundingBox(),cdp=await ctx.newCDPSession(page);
  const slide=(type,fraction)=>cdp.send('Input.dispatchTouchEvent',{type,touchPoints:type==='touchEnd'?[]:[{x:box.x+box.width*fraction,y:box.y+box.height*.52}]});
  await slide('touchStart',.18);await page.waitForTimeout(350);await slide('touchMove',.82);await slide('touchEnd');await cdp.detach();
  ok('Touch scrubs across the stack and lists every subject',await f.locator('#summary .barDetail span').count()===3&&(await f.locator('#summary').textContent()).includes('Networks 10m'));
  await f.locator('.focusMode [data-id=Categories]').click();
  ok('Categories group subjects in both charts without losing time',await dots.count()===1&&await bars.last().locator('i span').count()===1&&(await mix.textContent())==='12h 27m');
  await f.locator('.sliceRow summary').click();
  ok('Parent breakdown includes archived subjects',await f.locator('.sliceChild').count()===3);
  await f.locator('.focusMode [data-id=Subjects]').click();
  await f.locator('[data-cmd=editColour][data-id=Networks]').click();
  ok('Twelve presets, six hidden slots',await sheet.locator('[data-swatch]').count()===12&&await sheet.locator('[data-slot]').count()===6&&!await page.isVisible('#hexHue'));
  await pick('abcd');ok('Bad HEX is rejected',await sheet.locator('[data-apply]').isDisabled());
  await page.fill('#hexHue','6B46D1');await sheet.locator('[data-slot="0"]').click();await apply();
  let stored=await readCache(page);
  ok('Recolouring an archived subject changes only palette metadata',stored['focus-colours']?.['hue-networks']==='#6b46d1'&&stored['focus-colours']['slot-0']==='#6b46d1'&&Object.keys(cache).every(k=>JSON.stringify(stored[k])===JSON.stringify(cache[k])));
  ok('Recolouring updates the ring and keeps other colours stable',(await mix.getAttribute('style')).includes('#6b46d1')&&(await colours()).slice(0,2).join()===hueList.slice(0,2).join());
  await goTab(page,'focus');
  ok('Archived subject remains hidden in Focus',await page.locator('[data-cat=networks]').count()===0);
  await hold(page.locator('[data-cat=security]'));await sheet.waitFor();
  await pick('#a441bc');await hold(sheet.locator('[data-slot="0"]'));await sheet.locator('[data-replace]').click();
  await apply();
  stored=await readCache(page);
  ok('Holding a Focus chip edits its colour without selecting it',stored['focus-colours']['slot-0']==='#a441bc'&&await page.getAttribute('[data-cat=study]','aria-pressed')==='true');
  await page.click('[data-cat=security]');
  ok('Focus ring uses the chosen colour',await page.getAttribute('#arc','stroke')==='#a441bc');
  await goTab(page,'settings');await page.click('#org summary');await page.click('[data-colour=study]');
  await sheet.locator('summary').click();await hold(sheet.locator('[data-slot="0"]'));await sheet.locator('[data-remove]').click();
  await sheet.locator('[data-swatch="#42bfe5"]').click();await apply();
  stored=await readCache(page);
  ok('Deleting a slot leaves its assigned colour intact',stored['focus-colours']['slot-0']===null&&stored['focus-colours']['hue-security']==='#a441bc'&&stored['focus-colours']['hue-study']==='#42bfe5');
  await goTab(page,'calendar');await f.locator('.phoneTools [data-cmd=panel]').click();
  ok('Calendar receives the shared subject colour',(await f.locator('aside [data-id=Security] .box').getAttribute('style')).includes('#a441bc'));
  await ctx.close();
  const other=await newPage(browser,{cache:stored});
  await goTab(other.page,'focus');
  const res=await other.page.evaluate(()=>window.DailyCalendar.read());
  ok('A fresh device sees colours, preserved custom choices and archived state',res.calendars.Security==='#a441bc'&&res.calendars.Custom==='#3095b1'&&res.groups.find(x=>x.key==='networks').archived);
  await other.page.click('[data-start="study"]');
  const beforeTimer=await readCache(other.page);
  await holdActiveChip();
  async function holdActiveChip(){
    const chip=other.page.locator('[data-tcat=security]');
    await chip.click({delay:620});
    await other.page.locator('#colourSheet [data-swatch="#ff9031"]').click();
    await other.page.click('#colourSheet [data-apply]')
  }
  const afterTimer=await readCache(other.page);
  ok('Editing a different chip during focus keeps the running session intact',!!beforeTimer.timer&&JSON.stringify(beforeTimer.timer)===JSON.stringify(afterTimer.timer)&&afterTimer['focus-colours']['hue-security']==='#ff9031');
  await goTab(other.page,'today');
  ok('Today shares the active session colour',await other.page.locator('.nextTask').evaluate(e=>e.style.getPropertyValue('--category')==='#42bfe5'));
  await goTab(other.page,'settings');await other.page.click('#org summary');
  await other.page.fill('#addSubject [name=name]','Calculus');
  await other.page.selectOption('#addSubject [name=parent]','study');await other.page.click('#addSubject button');
  const subjects=await other.page.evaluate(()=>window.DailyCalendar.read().groups);
  const added=subjects.find(o=>o.name==='Calculus');
  ok('New subjects have an independent unused colour',added?.parent==='study'&&!subjects.some(o=>o.key!==added.key&&o.color===added.color));
  await other.ctx.close()
}

/* The combined Today and Calendar use a single day document. */
{
  const id='d-'+today,previous=addD(today,-1),task=(k,title,at,date=today,cat='Study')=>{
    const v={date,title,at,cat,len:35,fixed:false,flag:false,step:'Read the question'};
    return {...v,id:k,history:[{...v,type:'created',when:null}]};
  };
  const old=task('old','Notes',540,previous,'Algebra');
  old.done=at(previous,'10:10');
  const cache={cfg:{cats:'Study, Work, Personal',organizer:{algebra:{label:'Algebra',parent:'study',archived:true}},foods:'Rice | 350 | 7'},
    [id]:{date:today,plan:[task('any','Start here',null)],food:[{f:'Rice',g:100,k:350,p:7}],journal:'Keep',w:81,unknown:true},
    ['d-'+previous]:{date:previous,plan:[old],ticks:['old']},
    's-past':{cat:'algebra',date:previous,start:at(previous,'09:20'),mins:30,task:'old'},
    's-other':{cat:'networks',date:previous,start:at(previous,'15:00'),mins:10},
    'l-test':{t:'Buy milk',at:new Date().toISOString(),desc:'After work'}};
  const {ctx,page}=await newPage(browser,{viewport:{width:360,height:800},touch:true,cache,actions:[{action:'ignored'}]});
  await page.waitForFunction(()=>window.frames[0]?.calendarAPI);
  const cal=page.frameLocator('#calendarFrame'),navs=await page.locator('#nav [data-tab]:visible').allTextContents();
  ok('Single mobile dock with the five destinations',navs.join(',')==='Today,Calendar,Body,Memories,More');
  const top=await page.locator('.homeTop').boundingBox(),food=await page.locator('#foodcard').boundingBox();
  ok('Old Android wrapper gets safe padding, immediate task and inline food',top.y>=36&&food.y>500&&food.y<800&&await page.isVisible('.nextTask [data-start]'));
  await goTab(page,'calendar');await cal.locator('.phoneTools [data-cmd=panel]').click();
  const sheet=await cal.locator('aside').boundingBox();
  ok('Filter sheet overlays without squeezing the calendar',sheet.width>=355&&(await cal.locator('main').boundingBox()).width>=355);
  ok('No permanent counter or historical categories in filters',await cal.locator('aside .count,aside [data-id=Algebra],aside [data-id=networks]').count()===0);
  await goTab(page,'insights');await cal.locator('[data-id=Month]').filter({visible:true}).first().click();
  await cal.locator('.periodRange [data-id=Year]').click();
  ok('Year rolls days up to twelve bars',await cal.locator('#chart button').count()===12);
  await cal.locator('.periodRange [data-id=Custom]').click();
  await cal.locator('#choosePeriod [name=from]').fill(previous);await cal.locator('#choosePeriod [name=through]').fill(today);
  await cal.locator('#choosePeriod .primary').click();
  await cal.locator('#chart button').first().click();
  ok('Custom range scrubs to the correct focus value',await cal.locator('#chart button').count()===2&&(await cal.locator('#summary').textContent()).includes('40m'));
  await cal.locator('.mapMode [data-id=Done]').click();
  ok('Twelve week consistency view',await cal.locator('.weeks .heatCell').count()===84);
  await cal.locator('.stats [data-cmd=export]').click();await cal.locator('#exportForm .primary').click();
  const result=JSON.parse((await cal.locator('#output').inputValue()).split('\n')[1]),p=result.stats.behavior;
  ok('Export separates estimates, unknown starts and recoveries',p.estimates.length===1&&p.estimates[0].focused===30&&p.starts.medianDelayMinutes===20&&p.recovery.recovered===1&&result.stats.total.plan===35);
  ok('Archived subjects roll up under Study',p.focusBySubject.some(x=>x.archived&&x.parent==='Study'&&x.ms===1800000));
  await cal.locator('#modal [data-cmd=close]').first().click();
  ok('Reading multiple views never modifies records',JSON.stringify(await readCache(page))===JSON.stringify(cache));
  await goTab(page,'settings');await page.click('#org summary');await page.click('#archived summary');await page.click('[data-archive=algebra]');
  await goTab(page,'calendar');await cal.locator('.phoneTools [data-cmd=panel]').click();
  ok('Restored subject is immediately available',await cal.locator('aside [data-id=Algebra]').isVisible());
  await goTab(page,'today');await page.click('.nextTask [data-start]');
  ok('One tap starts a linked timer without leaving Today',await page.isVisible('.liveClock')&&(await readCache(page)).timer?.task==='any');
  await page.click('#finishDone');await page.waitForSelector('.openHour');
  await goTab(page,'later');await page.click('[data-schedule]');await page.click('#scheduleIdea .pri');
  ok('Scheduling removes the unscheduled row',!await page.isVisible('[data-schedule]'));
  await goTab(page,'today');await expandDay(page);await page.click('[data-do=templates]');
  await page.fill('#templateForm textarea','14:15 Study group @study');await page.click('#applyTemplate');
  await page.click('[data-do=templates]');await page.fill('#templateForm textarea','14:15 Study group @study');await page.click('#applyTemplate');
  const current=await readCache(page),doc=current[id];
  ok('Scheduling and repeated templates preserve completion and avoid duplicates',doc.plan.length===3&&doc.ticks.includes('any')&&doc.plan.some(x=>x.id===current['l-test'].scheduled&&x.title==='Buy milk'));
  ok('Existing data and unknown fields survive all new actions',doc.w===81&&doc.journal==='Keep'&&doc.unknown&&JSON.stringify(doc.food)===JSON.stringify(cache[id].food)&&JSON.stringify(current['s-past'])===JSON.stringify(cache['s-past']));
  await ctx.close();
}
/* Calendar V4 uses the same Daily account, schedule, focus and journal. */
for(const width of [390,1440]){
  const mobile=width<500,id='d-'+today,cache={cfg:{organizer:{personal:{tracking:true}},cats:'Study, Work, Personal',tt:'08:15 Read @study\n09:30 Gym ~'},[id]:{date:today,w:81,food:[{f:'Rice',g:50,k:170,p:3}],journal:'First',extra:42,ticks:['read']}};
  const {ctx,page}=await newPage(browser,{viewport:{width,height:880},touch:mobile,cache});
  const cal=page.frameLocator('#calendarFrame'),cmd=k=>'[data-cmd="'+k+'"]',click=sel=>cal.locator(sel).first().click();
  const back=()=>goTab(page,'today');
  const section=name=>goTab(page,name.toLowerCase());
  const get=()=>page.evaluate(()=>window.DailyCalendar.read());
  await page.waitForFunction(()=>window.frames[0]?.calendarAPI);
  ok('V4 starts without writing sample data or migrating records',!await page.evaluate(()=>window.writes)&&JSON.stringify(await readCache(page))===JSON.stringify(cache));
  ok('V4 reads old completed tasks and categories',(await get()).items.some(x=>x.title==='Read'&&x.done&&x.cat==='Study'));
  await expandDay(page);await page.click('#aiin');
  await page.fill('#ait','DAILY-CALENDAR\nmode: merge\ndate: '+today+'\n10:00-10:45 | TASK | Review notes | @study !important\nstep: Open slides\nANYTIME | TASK | Call Sam | @social\ndate: '+addD(today,-1)+'\n12:00-13:00 | EVENT | Lunch | @personal\nEND-CALENDAR');
  await page.click('#aiapply');await click(cmd('preview'));await click(cmd('apply'));
  await back();await page.click('#openSchedule');await click(mobile?'.phoneTools [data-cmd=panel]':'.opener');
  await click(cmd('note'));ok('End of day is visible in Calendar',await cal.locator('#reflection').inputValue()==='First');
  await cal.locator('#reflection').fill('Together');await click(cmd('saveNote'));
  const task=(await get()).items.find(x=>x.title==='Review notes');
  if(!mobile)await click('aside [data-cmd=panel]');
  await click(cmd('start')+'[data-id="'+task.id+'"]');
  await cal.locator('.timer').waitFor();
  await back();
  ok('Calendar plan, step, anytime and journal reach Today',await page.isVisible('.nextTask .liveClock')&&(await page.textContent('.tt')).includes('Open slides')&&(await page.textContent('.tt')).includes('Anytime')&&await page.inputValue('#journal')==='Together');
  await goTab(page,'focus');await page.click('#tpause');
  let state=await readCache(page);
  ok('One active target paused by Focus',state.timer?.paused&&state.timer.tgt===45&&state.timer.task===task.id);
  await goTab(page,'calendar');await click('.timer '+cmd('pause'));await back();await page.click('#finishDone');
  state=await readCache(page);
  const logs=Object.keys(state).filter(k=>k.startsWith('s-'));
  ok('One finished session with pauses excluded',!state.timer&&logs.length===1&&state[logs[0]].segments.length===2&&state[id].ticks.includes(task.id));
  await goTab(page,'today');await expandDay(page);await page.click('.tt [data-tick="'+task.id+'"]');
  await page.click('.tt [data-start][data-task="'+task.id+'"]');
  await goTab(page,'calendar');await click('.timer '+cmd('finishMenu'));await click(cmd('finishDone'));
  await back();await goTab(page,'today');
  ok('Today starts and Calendar closes the same focus session',!(await readCache(page)).timer&&await page.getAttribute('[data-tick="'+task.id+'"]','aria-pressed')==='true');
  await page.reload();await page.waitForSelector('#journal');await page.click('#openSchedule');
  await cal.locator('.pageDay').waitFor();
  const updated=await get();
  ok('Shared plan and sessions survive reload',updated.sessions.length===2&&updated.items.find(x=>x.id===task.id)?.done);
  state=await readCache(page);
  ok('Full day retained after calendar edits',state[id].extra===42&&state[id].w===81&&state[id].journal==='Together'&&JSON.stringify(state[id].food)===JSON.stringify(cache[id].food));
  await click(cmd('toggleActual'));await click(cmd('log'));
  const d=addD(today,-1),form=cal.locator('#logForm');
  await form.locator('[name=title]').fill('Walk');
  await form.locator('[name=from]').fill(d);await form.locator('[name=until]').fill(d);
  await form.locator('[name=fromTime]').fill('08:00');await form.locator('[name=untilTime]').fill('08:30');
  await form.locator('[name=focus]').uncheck();await form.locator('.primary').click();
  await form.waitFor({state:'hidden'});
  state=await readCache(page);
  ok('Manual non-focus activities stay out of Focus',Object.keys(state).filter(i=>i.startsWith('s-')).length===2&&Object.keys(state).some(i=>i.startsWith('activity-')));
  await section('Insights');await click('.stats '+cmd('export'));await cal.locator('#exportForm .primary').click();
  const report=JSON.parse((await cal.locator('#output').inputValue()).split('\n')[1]);
  ok('Insights exports focus and task completion',report.stats.total.done>=2&&report.sessions.length===2);
  await click(cmd('close'));await back();
  await page.click('[data-day="-1"]');
  await page.click('[data-attend]');
  await click('#modal '+cmd('attend'));await back();
  ok('Attendance can be confirmed directly from Today',(await get()).items.find(x=>x.title==='Lunch').attendance?.status==='attended');
  if(!mobile){
    await page.click('#appearance');await goTab(page,'calendar');
    ok('Appearance is shared with the calendar',await cal.locator('html').getAttribute('class')==='dark');
    await back();await goTab(page,'focus');
    await page.evaluate(()=>{const t=Date.now()-40000;localStorage.server=JSON.stringify({...JSON.parse(localStorage.server),timer:{first:t,at:t,cat:'study',paused:false,acc:0,tgt:75}})});
    await page.click('[data-start]');
    await page.waitForFunction(()=>window.DailyCalendar.read().run?.target===75);
    ok('A concurrent start resumes the existing account timer',(await readCache(page)).timer.tgt===75);
  }
  await ctx.close();
}

console.log(`\n${pass} passed, ${fail} failed`);
await browser.close();
process.exit(fail?1:0);
