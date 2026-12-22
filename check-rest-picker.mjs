import assert from 'node:assert/strict';
import {readFileSync, readdirSync} from 'node:fs';
import {DatabaseSync} from 'node:sqlite';
import worker from './test-member-worker.mjs';
import {client} from './dist/server/boards-client.js';
import {createScheduleTools} from './dist/server/schedule-tools.js';

const tools=createScheduleTools();
const people=['가','나','다','라','마','바','사','쉬는 하나','쉬는 둘','늦참','조퇴','불참'];
const draft={
  title:'휴식자 검사', names:people, courts:3, rounds:2,
  lateRounds:{늦참:1}, earlyFromRounds:{조퇴:1}, absent:['불참'],
  schedule:[
    {round:1,method:'same',g:[people.slice(0,4),['가','마','바','사'],['나','다','라','마']]},
    {round:2,method:'same',g:[people.slice(0,4)]}
  ],
  results:{'0-0':'a','0-2':'b'}
};

// Validate the browser-serialized helper without letting bad choices change any game.
const browserTools=Function('return ('+createScheduleTools.toString()+')()')();
const source=structuredClone(draft);
assert.deepEqual(browserTools.roundRestOptions(source,0).eligible,people.slice(0,9));
assert.equal(browserTools.setRoundRest(source,0,['쉬는 둘','쉬는 하나']),false);
for(const invalid of [['가'],['가','가'],['가','불참'],['가','늦참'],['가','조퇴'],['가','모르는 사람']]){
  assert.throws(()=>browserTools.setRoundRest(source,0,invalid));
  assert.deepEqual(source,draft);
}
const broken=structuredClone(draft);
broken.schedule[0].g[2][0]='늦참';
const beforeBroken=structuredClone(broken);
assert.throws(()=>browserTools.setRoundRest(broken,0,['가','쉬는 둘']));
assert.deepEqual(broken,beforeBroken);
const twoChanges=structuredClone(draft);
assert.equal(browserTools.setRoundRest(twoChanges,0,['나','가']),true);
assert.deepEqual(twoChanges.schedule[0].g,[['쉬는 하나','쉬는 둘','다','라'],['쉬는 하나','마','바','사'],['쉬는 둘','다','라','마']]);

// Exercise the shipped edit screen and modal with a small DOM boundary.
const script=client.toString();
const declarations=[...script.matchAll(/^  (?:async )?function (\w+)\(/gm)];
function actual(name){
  const index=declarations.findIndex(entry=>entry[1]===name);
  assert.ok(index>=0,name);
  return script.slice(declarations[index].index,declarations[index+1].index);
}
const editorFunctions=['seedBadgeHTML','scheduleHTML','startDraft','changed','editSchedule','addCourt','openRestPicker','persistDraft','save','openPicker'].map(actual).join('\n');
const esc=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
function editorHarness(EDITOR,api,getPeople=async()=>[]){
  const screen=new Map(),modal=new Map(),state={checked:[],focused:null},messages=[];
  const element=()=>({textContent:'',value:'',focus(){},setAttribute(){},addEventListener(){},querySelector:selector=>({focus(){state.focused=selector;}})});
  function host(nodes,afterRender=()=>{}){
    return {
      get innerHTML(){return this.html;},
      set innerHTML(html){
        this.html=html;
        nodes.clear();
        for(const [,id] of html.matchAll(/\bid="([^"]+)"/g))nodes.set(id,element());
        afterRender(html);
      },
      querySelector:()=>element(),querySelectorAll:()=>[]
    };
  }
  const app=host(screen),dialog=host(modal,html=>{
    state.checked=[...html.matchAll(/name="resting" value="([^"]+)" checked/g)].map(m=>m[1]);
    const form=modal.get('restPickerForm');
    if(form)form.querySelectorAll=()=>state.checked.map(value=>({value}));
  });
  const $=id=>modal.get(id)||screen.get(id);
  dialog.showModal=()=>{dialog.open=true;};
  dialog.close=()=>{dialog.open=false;dialog.onclose?.();};
  const compile=Function('EDITOR','api','app','dialog','$','scheduleTools','esc','getPeople','messages',`
    let draft,editRoster,routeToken=1,dirty=false,saving=false,viewRound=1,rosterPickerOwner=0;
    const people=[],location={hash:'#post/rest-picker'};
    const stopPoll=()=>{},crumb=()=>'',nameHTML=esc,winBtn=()=>'<button data-win>승</button>',matchStateControl=()=>'',message=(text,error)=>messages.push({text,error});
    const cancelEdit=()=>{};
    ${editorFunctions}
    return {editSchedule,scheduleHTML,current:()=>draft};
  `);
  const editor=compile(EDITOR,api,app,dialog,$,tools,esc,getPeople,messages);
  return {
    ...editor,dialog,$,messages,focused:()=>state.focused,
    addCourt(ri){
      $('editMatches').onclick({target:{closest:selector=>selector==='[data-add-court]'?{dataset:{addCourt:String(ri)}}:null}});
    },
    choosePlayer(ri,mi,si,value){
      $('editMatches').onchange({target:{matches:selector=>selector==='select',dataset:{r:String(ri),m:String(mi),s:String(si)},value}});
    },
    open(ri){
      $('editMatches').onclick({target:{closest:selector=>selector==='[data-pick-rest]'?{dataset:{pickRest:String(ri)}}:null}});
    },
    select(names){state.checked=names;$('restPickerForm').onchange();},
    apply(){$('restPickerForm').onsubmit({preventDefault(){}});}
  };
}

const sqlite=new DatabaseSync(':memory:'),migrations=new URL('./drizzle/',import.meta.url);
for(const file of readdirSync(migrations).filter(name=>name.endsWith('.sql')).sort())sqlite.exec(readFileSync(new URL(file,migrations),'utf8'));
const DB={prepare(sql){
  const stmt=sqlite.prepare(sql);
  let args=[];
  return {
    bind(...values){args=values;return this;},
    async first(){return stmt.get(...args)||null;},
    async all(){return {results:stmt.all(...args)};},
    async run(){return {meta:stmt.run(...args)};}
  };
}};
const env={DB,EDITOR_KEY:crypto.randomUUID()},url='https://rest-picker.test',path='/api/posts/rest-picker';
let writes=0;
async function api(path,options={},expectedStatus=200){
  if(options.method==='PUT')writes++;
  const response=await worker.fetch(new Request(url+path,{
    ...options,headers:{'content-type':'application/json',...options.headers,origin:url,'x-kokkiri-editor':env.EDITOR_KEY}
  }),env);
  const result=await response.json();
  assert.equal(response.status,expectedStatus,JSON.stringify(result));
  return result;
}
const rankings=()=>JSON.stringify(sqlite.prepare('SELECT * FROM ranking_members ORDER BY member_id').all());
try{
  const baseline=rankings();
  let {data:saved}=await api(path,{method:'PUT',body:JSON.stringify({kind:'schedule',version:0,operation:crypto.randomUUID(),data:draft})});
  for(const key of ['0-1','1-0']){
    await api(path+'/progress',{method:'POST',body:JSON.stringify({key,state:'playing',version:saved.version})});
    ({data:saved}=await api(path));
  }
  let resolvePeople;
  const peoplePending=new Promise(resolve=>{resolvePeople=resolve;});
  const race=editorHarness(env.EDITOR_KEY,api,()=>peoplePending);
  race.editSchedule(saved);
  const pickerPending=race.$('changeParticipants').onclick();
  race.open(0);race.select(['가','쉬는 둘']);race.apply();
  assert.equal(race.dialog.open,false);
  resolvePeople([]);
  await pickerPending;
  assert.equal(race.dialog.open,false,'a completed rest choice invalidates an older participant-picker request');
  assert.equal(race.$('closePicker'),undefined,'the older participant picker never replaces the completed rest choice');
  assert.match(race.scheduleHTML(race.current(),true),/휴식: 가, 쉬는 둘/);

  const h=editorHarness(env.EDITOR_KEY,api);
  h.editSchedule(saved);
  const originalOperation=h.current().operation;
  assert.match(h.scheduleHTML(h.current(),true),/data-add-court="0"[^>]*>[^<]+<\/button><button[^>]*data-pick-rest="0">휴식자 지정<\/button>/);
  assert.doesNotMatch(h.scheduleHTML(saved,false),/data-pick-rest/);
  h.open(0);
  assert.match(h.dialog.innerHTML,/1라운드 휴식자 지정/);
  assert.match(h.$('restPickerCount').textContent,/2명 \/ 2명/);
  assert.doesNotMatch(h.dialog.innerHTML,/value="(?:늦참|조퇴|불참)"/);
  h.select(['가']);h.apply();
  assert.match(h.$('restPickerError').textContent,/2명을 선택/);
  assert.deepEqual(h.current().schedule,saved.schedule);
  h.$('cancelRestPicker').onclick();
  assert.equal(h.dialog.open,false);
  h.open(0);h.select(['가','쉬는 둘']);h.apply();
  assert.equal(h.dialog.open,false);
  assert.equal(writes,1,'applying a selection changes the draft only');
  assert.notEqual(h.current().operation,originalOperation);
  assert.match(h.scheduleHTML(h.current(),true),/휴식: 가, 쉬는 둘/);
  assert.doesNotMatch(h.scheduleHTML(h.current(),true),/휴식:[^<]*불참/);
  await h.$('savePost').onclick();
  assert.equal(writes,2);
  const {data:reloaded}=await api(path);
  assert.deepEqual(reloaded.schedule[0].rest,['가','쉬는 둘','불참']);
  assert.deepEqual(reloaded.schedule[0].g,[['쉬는 하나','나','다','라'],['쉬는 하나','마','바','사'],saved.schedule[0].g[2]]);
  assert.deepEqual(reloaded.schedule[1],saved.schedule[1]);
  assert.deepEqual(reloaded.absent,saved.absent);
  assert.deepEqual(reloaded.results,{'0-2':'b'});
  assert.deepEqual(reloaded.matchProgress,{'1-0':'playing'});
  assert.equal(rankings(),baseline);
  assert.equal(sqlite.prepare('SELECT count(*) AS count FROM ranking_settlements').get().count,0);

  const record=(version,status)=>api(path+'/result',{
    method:'POST',body:JSON.stringify({key:'0-0',winner:'a',version})
  },status);
  const oldClient=await record(undefined,409);
  assert.match(oldClient.error,/새로고침/);
  const stale=await record(saved.version,409);
  assert.equal(stale.conflict,true);
  assert.match(stale.error,/다른 기기/);
  assert.deepEqual((await api(path)).data,reloaded);
  const accepted=await record(reloaded.version,200);
  assert.equal(accepted.data.version,reloaded.version+1);
  assert.deepEqual((await api(path)).data.results,{'0-0':'a','0-2':'b'});

  const member=editorHarness('',api);
  member.editSchedule(reloaded);member.open(0);
  assert.match(member.dialog.innerHTML,/value="가" checked/);
  member.select(['쉬는 둘','쉬는 하나']);member.apply();
  assert.deepEqual(member.current().schedule[0].g,saved.schedule[0].g);
  const full={...saved,names:people.slice(0,4),courts:1,rounds:1,schedule:[
    {round:1,method:'same',g:[people.slice(0,4)],rest:[]}
  ]};
  member.editSchedule(full);member.open(0);
  assert.match(member.dialog.innerHTML,/코트를 삭제하거나 참가자·코트 구성을 변경/);
  assert.doesNotMatch(member.dialog.innerHTML,/type="checkbox"/);
  console.log('PASS: round rest picker order, dialog race, pending selection and cancel, editor and member UI, duplicate appearances, reload, stale result rejection and score isolation.');

  const addedPath='/api/posts/blank-added-court',names=[...'ABCDEFGHIJ'];
  const originalGames=[[...'ABCD'],[...'EFGH']];
  const data={title:'코트 추가 검사',names,courts:2,rounds:1,schedule:[{method:'balanced',g:originalGames}],results:{'0-0':'a'}};
  const {data:initial}=await api(addedPath,{method:'PUT',body:JSON.stringify({kind:'schedule',version:0,operation:crypto.randomUUID(),data})});
  await api(addedPath+'/progress',{method:'POST',body:JSON.stringify({key:'0-1',state:'playing',version:initial.version})});
  const {data:original}=await api(addedPath);
  const add=editorHarness(env.EDITOR_KEY,api,()=>assert.fail('manual court entry does not need a refreshed roster'));
  const roster=names.map(name=>({name,points:100}));
  add.editSchedule(original,roster);
  add.addCourt(0);
  const added=()=>add.current().schedule[0].g[2];
  const thirdCard=()=>add.$('editMatches').innerHTML.split('<div class="match ').at(-1).split('</section>')[0];
  assert.deepEqual([...added()],['','','','']);
  assert.equal(add.focused(),'select[data-r="0"][data-m="2"][data-s="0"]');
  assert.equal((thirdCard().match(/<option value="" selected>참가자 선택/g)||[]).length,4);
  assert.doesNotMatch(thirdCard(),/seed-gap-|partner-duplicate-warning|data-win/);
  const beforeAddingWrite=writes;
  await add.$('savePost').onclick();
  assert.equal(writes,beforeAddingWrite,'empty added court cannot save');
  assert.match(add.messages.at(-1).text,/1라운드 3번 대진의 참가자 4명을 모두 선택/);
  add.choosePlayer(0,2,0,'I');
  add.choosePlayer(0,2,1,'J');
  add.choosePlayer(0,2,2,'A');
  const fourthSlot=thirdCard().match(/data-s="3">(.*?)<\/select>/)[1];
  assert.doesNotMatch(fourthSlot,/value="(?:I|J|A)"/,'players already assigned to this court are omitted');
  assert.match(fourthSlot,/value="E"/,'a player assigned to an existing court is still selectable');
  await add.$('savePost').onclick();
  assert.equal(writes,beforeAddingWrite,'partially filled added court cannot save');
  assert.equal(add.focused(),'select[data-r="0"][data-m="2"][data-s="3"]');
  add.choosePlayer(0,2,3,'E');
  add.choosePlayer(0,2,0,'B');
  assert.deepEqual(add.current().schedule[0].rest,['I'],'replacing an added court slot refreshes the round rest list');
  add.choosePlayer(0,2,0,'');
  assert.equal(added()[0],'','the placeholder can clear a selected slot');
  add.choosePlayer(0,2,0,'I');
  assert.throws(()=>tools.replacePlayer(add.current(),0,2,3,'I'),/같은 코트/);
  assert.deepEqual([...added()],[...'IJAE']);
  assert.deepEqual(add.current().schedule[0].g.slice(0,2),originalGames);
  assert.deepEqual(add.current().results,original.results);
  assert.deepEqual(add.current().matchProgress,original.matchProgress);
  assert.match(thirdCard(),/data-win/,'the fully filled court can record a result');
  await add.$('savePost').onclick();
  assert.equal(writes,beforeAddingWrite+1);
  const {data:stored}=await api(addedPath);
  assert.deepEqual(stored.schedule[0].g,[...originalGames,[...'IJAE']]);
  assert.deepEqual(stored.results,original.results);
  assert.deepEqual(stored.matchProgress,original.matchProgress);
  assert.equal(rankings(),baseline);
  console.log('PASS: blank additional court editing, local-only assignments, same-court duplicate prevention, incomplete-save guard and existing game preservation after reload.');
}finally{sqlite.close();}
