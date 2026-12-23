import assert from 'node:assert/strict';
import {mock} from 'node:test';
import {pathToFileURL} from 'node:url';
import {createLedgerView} from './dist/server/ledger-client.js';
import {ledgerCss} from './dist/server/ledger-style.js';

const clone=value=>structuredClone(value);
const esc=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const deferred=()=>{let resolve,reject;const promise=new Promise((yes,no)=>{resolve=yes;reject=no;});return {promise,resolve,reject};};
const descendants=items=>items.flatMap(item=>[item,...descendants(item._children||[])]);

// The factory renders through innerHTML, so this small parser exposes the real
// rendered controls and event handlers without requiring a browser or DOM package.
function node(tag='div',attrs={},html=''){
  const listeners={};let markup='',children=[];const n={tag,attrs,dataset:{},value:attrs.value||'',textContent:'',disabled:Object.hasOwn(attrs,'disabled'),open:false,focused:false,
    focus(){this.focused=true;},showModal(){this.open=true;},close(){this.open=false;},remove(){this.removed=true;},
    closest(selector){return selector.split(',').some(part=>matches(this,part.trim()))?this:null;},
    addEventListener(type,fn){listeners[type]=fn;},dispatch(type,details={}){const event={target:this,preventDefault(){},...details};return (this['on'+type]||listeners[type])?.(event);},
    querySelector(selector){return this.querySelectorAll(selector)[0]||null;},querySelectorAll(selector){return descendants(children).filter(child=>matches(child,selector));}};
  Object.defineProperty(n,'_children',{get:()=>children});
  for(const [key,value] of Object.entries(attrs))if(key.startsWith('data-'))n.dataset[key.slice(5).replace(/-([a-z])/g,(_,c)=>c.toUpperCase())]=value;
  Object.defineProperty(n,'innerHTML',{get:()=>markup,set:value=>{markup=String(value);children=parse(markup);}});n.innerHTML=html;
  return n;
}
function matches(n,selector){
  if(selector.startsWith('#'))return n.attrs.id===selector.slice(1);
  if(selector.startsWith('.'))return String(n.attrs.class||'').split(/\s+/).includes(selector.slice(1));
  if(selector.startsWith('[')){const [key,value]=selector.slice(1,-1).split('=');return Object.hasOwn(n.attrs,key)&&(value===undefined||n.attrs[key]===value.replace(/^['"]|['"]$/g,''));}
  return n.tag===selector;
}
function parse(html){
  const out=[];for(const m of html.matchAll(/<(button|input|select|form|p|time|textarea|label|div|a|h1|h2|section|table|tr|td|th|dialog|small)\b([^>]*)>/g)){
    const attrs={};for(const a of m[2].matchAll(/([\w-]+)(?:="([^"]*)")?/g))attrs[a[1]]=a[2]??'';
    const child=node(m[1],attrs);let content='';
    if(child.tag==='textarea')content=html.slice(m.index+m[0].length).split('</textarea>')[0];
    child.textContent=content.replace(/<[^>]*>/g,'');
    if(child.tag==='textarea')child.value=content.replace(/&lt;/g,'<').replace(/&gt;/g,'>').replace(/&amp;/g,'&').replace(/&quot;/g,'"').replace(/&#39;/g,"'");
    if(child.tag==='input'&&attrs.type==='number')child.value=attrs.value||'';
    out.push(child);
  }return out;
}
function root(){let html='',children=[];const n={querySelector(selector){return n.querySelectorAll(selector)[0]||null;},querySelectorAll(selector){return descendants(children).filter(child=>matches(child,selector));}};Object.defineProperty(n,'innerHTML',{get:()=>html,set:value=>{html=String(value);children=parse(html);}});return n;}
const entry=(id,date,description,income=0,expense=0,note='')=>({id,date,description,income,expense,note});
const ledger=(entries=[entry('e1','2026-10-01','회비',1000)],openingBalance=100,version=4)=>({openingBalance,entries,version,updatedAt:null});
function harness({initial=ledger(),editor='operator-key',token=1}={}){
  let server=clone(initial),isCurrent=key=>key===token;const app=root(),calls=[],messages=[],dirty=[],saving=[];
  let apiImpl=async(path,options)=>{
    if(options?.method==='PUT'){
      const {openingBalance,entries}=JSON.parse(options.body);
      server={...server,openingBalance,entries,version:server.version+1};
    }
    return {data:clone(server)};
  };
  const api=(path,options)=>{calls.push({path,method:options?.method||'GET',headers:options?.headers||{},rawBody:options?.body??null,body:options?.body?JSON.parse(options.body):null});return apiImpl(path,options);};
  const view=createLedgerView({app,api,esc,EDITOR:editor,isCurrent,setDirty:value=>dirty.push(value),setSaving:value=>saving.push(value),message:(...args)=>messages.push(args)});
  return {app,calls,messages,dirty,saving,view,setAPI:fn=>apiImpl=fn,setServer:value=>server=clone(value),navigate(){token++;},async open(){await view.open(token);},getServer:()=>clone(server)};
}

async function ledgerListNavigationChecks(){
  let activeToken=1,listOptions;const app=root(),messages=[],saving=[],dirty=[];let ledgerReads=0;const oldRead=deferred();
  const api=async(path)=>{
    if(path!=='/api/ledger')throw Error('unexpected API request '+path);
    ledgerReads++;if(ledgerReads===2)return oldRead.promise;
    return {data:ledger([entry('e1','2026-10-01','회비',1000)],100,ledgerReads)};
  };
  const view=createLedgerView({app,api,esc,EDITOR:'operator-key',isCurrent:key=>key===activeToken,setDirty:value=>dirty.push(value),setSaving:value=>saving.push(value),message:(...args)=>messages.push(args),createLedgerLists:options=>{listOptions=options;return {open:async()=>{}};}});
  await view.open(1);
  const html=app.innerHTML;assert.ok(html.indexOf('id="ledgerDues"')<html.indexOf('id="ledgerPrepaid"')&&html.indexOf('id="ledgerPrepaid"')<html.indexOf('id="ledgerSponsors"'),'ledger header places dues left of prepaid and sponsor');
  await app.querySelector('#ledgerDues').dispatch('click');assert.ok(listOptions,'ledger view creates the list factory');
  const pendingBack=listOptions.onBack();
  activeToken=2;await view.open(2);await app.querySelector('#ledgerEdit').dispatch('click');
  const description=app.querySelector('[data-field="description"]');assert.ok(description,'new ledger view entered edit mode');
  description.value='새 화면의 편집 초안';await description.dispatch('input');
  oldRead.reject(Error('old ledger read failed'));await pendingBack;
  const stillEditing=app.querySelector('[data-field="description"]');
  assert.ok(stillEditing,'late back-read failure does not replace the current editor');
  assert.equal(stillEditing.value,'새 화면의 편집 초안','late failure preserves the new token draft');
  assert.ok(!app.innerHTML.includes('ledgerRetry'),'late failure does not show an old retry screen');
}

async function ledgerMonthChecks(){
  const manual=[entry('last-year','2025-12-31','전년도 수입',500),entry('september','2026-09-30','지난달 지출',0,20),entry('october','2026-10-28','이번 달 수입',50),entry('october-expense','2026-10-30','이번 달 지출',0,75),entry('november','2026-11-01','다음 달 수입',10000)];
  const linkedEntries=[
    {...entry('linked:sponsors:old','2024-04-01','이전 찬조',80),sourceKind:'sponsors'},
    {...entry('linked:prepaid:previous','2026-08-02','지난 회비',2000),sourceKind:'prepaid'},
    {...entry('linked:prepaid:current','2026-10-29','이번 회비',300),sourceKind:'prepaid'},
  ];
  const h=harness({initial:{...ledger(manual),linkedEntries}});
  const selected=(part,option)=>h.app.querySelector('[data-ledger-'+part+'="'+option+'"]').attrs['aria-pressed'];
  const choose=(part,option)=>h.app.querySelector('[data-ledger-'+part+'="'+option+'"]').dispatch('click');
  const setInput=async(input,value)=>{input.value=value;await input.dispatch('input');};
  const field=(id,name)=>h.app.querySelectorAll('[data-field="'+name+'"]').find(input=>input.dataset.id===id);

  await h.open();
  const html=h.app.innerHTML;
  assert.ok(!html.includes('편집 버튼으로 장부를 수정할 수 있습니다.'));
  assert.deepEqual(h.app.querySelectorAll('[data-ledger-year]').map(el=>el.dataset.ledgerYear),['2026','2025','2024'],'available years include automatic entries');
  assert.deepEqual(h.app.querySelectorAll('[data-ledger-month]').map(el=>el.dataset.ledgerMonth),['01','02','03','04','05','06','07','08','09','10','11','12']);
  assert.equal(selected('year','2026'),'true');assert.equal(selected('month','10'),'true');
  assert.ok(html.indexOf('class="ledger-period"')<html.indexOf('id="ledgerSummary"'));
  assert.deepEqual(h.app.querySelectorAll('[data-balance-id]').map(el=>el.dataset.balanceId),['october','linked:prepaid:current','october-expense']);
  assert.match(html,/월 시작 잔액<strong>2,660원/);
  assert.match(html,/월 수입<strong class="ledger-income">350원/);
  assert.match(html,/월 지출<strong class="ledger-expense">75원/);
  assert.match(html,/월말 누계<strong>2,935원/);
  assert.match(html,/data-balance-id="october">2,710원/,'row balance carries earlier manual and linked transactions');

  await h.app.querySelector('#ledgerEdit').dispatch('click');
  assert.equal(field('october','date').attrs['aria-label'],'1행 날짜','visible monthly rows use monthly row numbers for screen readers');
  assert.equal(h.app.querySelector('[data-delete="october"]').attrs['aria-label'],'1행 삭제');
  await h.app.querySelector('#ledgerAdd').dispatch('click');
  const currentInput=h.app.querySelectorAll('[data-field="description"]').find(el=>el.focused);
  assert.ok(currentInput,'the added row receives focus even when later dates already exist');
  assert.equal(field(currentInput.dataset.id,'date').value,'2026-10-16');
  await setInput(currentInput,'이번 달 추가');
  await setInput(field(currentInput.dataset.id,'income'),'20');

  await choose('year','2025');
  assert.equal(selected('month','10'),'true','changing year preserves the chosen month');
  assert.equal(h.app.querySelector('[data-ledger-year="2025"]').focused,true);
  assert.match(h.app.innerHTML,/선택한 월에 등록된 거래가 없습니다/);
  assert.match(h.app.innerHTML,/월 시작 잔액<strong>180원/);
  assert.match(h.app.innerHTML,/월말 누계<strong>180원/);
  await choose('month','12');
  await h.app.querySelector('#ledgerAdd').dispatch('click');
  const pastInput=h.app.querySelectorAll('[data-field="description"]').find(el=>el.focused);
  const pastId=pastInput.dataset.id;
  assert.equal(field(pastId,'date').value,'2025-12-01');
  await setInput(pastInput,'지난달 추가');
  await setInput(field(pastId,'income'),'80');
  await setInput(field(pastId,'date'),'');

  await choose('month','11');
  await h.app.querySelector('#ledgerSave').dispatch('click');
  assert.equal(h.calls.filter(call=>call.method==='PUT').length,0,'an invalid offscreen draft is not saved');
  assert.equal(selected('month','12'),'true','validation returns to the month containing the invalid row');
  assert.equal(field(pastId,'date').value,'');
  await setInput(field(pastId,'date'),'2026-11-01');
  assert.match(h.app.querySelector('#ledgerSummary').innerHTML,/월말 누계<strong>680원/,'a moved draft leaves the previous month total');
  await choose('year','2026');
  await choose('month','11');
  assert.equal(field(pastId,'description').value,'지난달 추가','the moved draft appears in the updated month');
  await h.app.querySelector('#ledgerSave').dispatch('click');
  const write=h.calls.find(call=>call.method==='PUT');
  assert.deepEqual(write.body.entries.slice(0,manual.length),manual,'filtering preserves all preexisting manual entries');
  assert.equal(write.body.entries.length,manual.length+2);
  assert.ok(write.body.entries.every(row=>!('editMonth' in row)));
  assert.ok(!('linkedEntries' in write.body));
  assert.equal(selected('month','11'),'true','save preserves the selected month');
  assert.match(h.app.innerHTML,/월 시작 잔액<strong>2,955원/,'earlier draft changes carry forward after saving');
  assert.match(h.app.innerHTML,/월말 누계<strong>13,035원/);
  await h.app.querySelector('#ledgerRefresh').dispatch('click');
  assert.equal(selected('month','11'),'true','refresh preserves the selected month');
  h.navigate();await h.open();
  assert.equal(selected('month','10'),'true','entering the ledger again defaults to the current month');

  const moved=harness({initial:ledger([entry('move','2026-10-04','연도 이동',40)])});await moved.open();
  await moved.app.querySelector('#ledgerEdit').dispatch('click');
  const movedDate=moved.app.querySelector('[data-field="date"]');movedDate.value='2027-01-10';
  await movedDate.dispatch('input');await movedDate.dispatch('change');
  assert.equal(moved.app.querySelector('[data-field="date"]'),movedDate,'typing and change events do not replace an active date input');
  assert.equal(moved.app.querySelector('[data-ledger-year="2026"]').attrs['aria-pressed'],'true','the period does not move during segmented date typing');
  await movedDate.dispatch('blur',{relatedTarget:moved.app.querySelector('[data-field="description"]')});await new Promise(resolve=>setTimeout(resolve,0));
  assert.equal(moved.app.querySelector('[data-ledger-year="2027"]').attrs['aria-pressed'],'true','finishing a date edit creates and selects its new year');
  assert.equal(moved.app.querySelector('[data-ledger-month="01"]').attrs['aria-pressed'],'true','finishing a date edit moves to its new month');
  assert.ok(moved.app.innerHTML.includes('연도 이동'),'the moved transaction remains visible in its new month');

  const buttonSafe=harness({initial:ledger([entry('button-safe','2026-10-04','버튼 보존',40)])});await buttonSafe.open();
  await buttonSafe.app.querySelector('#ledgerEdit').dispatch('click');
  const safeDate=buttonSafe.app.querySelector('[data-field="date"]'),saveButton=buttonSafe.app.querySelector('#ledgerSave');
  safeDate.value='2027-01-10';await safeDate.dispatch('input');
  buttonSafe.app.onpointerdown({target:saveButton});
  await safeDate.dispatch('blur',{relatedTarget:null});await new Promise(resolve=>setTimeout(resolve,0));
  assert.equal(buttonSafe.app.querySelector('#ledgerSave'),saveButton,'date blur toward a button never replaces the pending click target');
  await saveButton.dispatch('click');
  assert.equal(buttonSafe.calls.filter(call=>call.method==='PUT').length,1,'the save click after a date blur is delivered');

  const blankSafe=harness({initial:ledger([entry('blank-safe','2026-10-04','여백 이동',40)])});await blankSafe.open();
  await blankSafe.app.querySelector('#ledgerEdit').dispatch('click');
  const blankDate=blankSafe.app.querySelector('[data-field="date"]');blankDate.value='2027-02-10';await blankDate.dispatch('input');
  blankSafe.app.onpointerdown({target:{closest:()=>null}});
  await blankDate.dispatch('blur',{relatedTarget:null});await new Promise(resolve=>setTimeout(resolve,0));
  assert.equal(blankSafe.app.querySelector('[data-ledger-month="02"]').attrs['aria-pressed'],'true','clicking non-action space commits the edited date month');

  const invalid=harness({initial:ledger([entry('oct','2026-10-04','정상 거래',40),entry('nov','2026-11-04','다음 달 거래',50)])});await invalid.open();
  await invalid.app.querySelector('#ledgerEdit').dispatch('click');
  await invalid.app.querySelector('[data-ledger-month="11"]').dispatch('click');
  const invalidDescription=invalid.app.querySelector('[data-field="description"]');invalidDescription.value='허용되지\t않는 항목';
  await invalidDescription.dispatch('input');
  await invalid.app.querySelector('[data-ledger-month="10"]').dispatch('click');
  await invalid.app.querySelector('#ledgerSave').dispatch('click');
  assert.equal(invalid.calls.filter(call=>call.method==='PUT').length,0,'server-invalid control characters are stopped before saving');
  assert.equal(invalid.app.querySelector('[data-ledger-month="11"]').attrs['aria-pressed'],'true','validation returns to the hidden month containing the invalid entry');
  assert.equal(invalid.app.querySelector('[data-field="description"]').value,'허용되지\t않는 항목');
}

async function ledgerSeoulDefaultCheck(){
  const clock=mock.method(Date,'now',()=>Date.parse('2026-12-31T15:00:00Z'));
  try{
    const h=harness({initial:ledger()});await h.open();
    assert.equal(h.app.querySelector('[data-ledger-year="2027"]').attrs['aria-pressed'],'true','Korea has already entered the new year');
    assert.equal(h.app.querySelector('[data-ledger-month="01"]').attrs['aria-pressed'],'true','Korea has already entered January');
    assert.match(h.app.innerHTML,/선택한 월에 등록된 거래가 없습니다/);
    assert.match(h.app.innerHTML,/월 시작 잔액<strong>1,100원/);
  }finally{clock.mock.restore();}
}

async function ledgerEditAndReadChecks(){
  const memoStyle=ledgerCss.match(/\.ledger-memo\{([^}]+)\}/)?.[1]||'';
  assert.match(memoStyle,/border:1px solid/,'memo retains a subtle outline');
  assert.doesNotMatch(memoStyle,/border-top:/,'memo has no thick green top border');
  await ledgerListNavigationChecks();
  {
    const linkedEntries=[{...entry('linked:prepaid:p1','2026-10-02','선납 회비 · 회원',3000),sourceKind:'prepaid',sourceId:'p1'},{...entry('linked:sponsors:s1','2026-10-03','찬조 · 후원',2000),sourceKind:'sponsors',sourceId:'s1'}];
    const h=harness({initial:{...ledger([entry('manual','2026-10-01','별도 수입',1000)],100),linkedEntries}});await h.open();
    assert.ok(h.app.innerHTML.includes('월 수입<strong class="ledger-income">6,000원</strong>'));
    assert.ok(h.app.innerHTML.includes('월말 누계<strong>6,100원</strong>'));
    assert.equal(h.app.querySelectorAll('.ledger-linked').length,2);
    await h.app.querySelector('#ledgerEdit').dispatch('click');
    assert.equal(h.app.querySelectorAll('[data-field="income"]').length,1,'only manual income is editable');
    assert.equal(h.app.querySelectorAll('[data-delete]').length,1,'linked income cannot be deleted in ledger');
    assert.equal(h.app.querySelectorAll('[data-linked-list]').length,2);
    const amount=h.app.querySelector('[data-field="income"]');amount.value='1500';await amount.oninput();
    assert.equal(h.app.querySelector('[data-balance-id="linked:sponsors:s1"]').textContent,'6,600원','manual changes recalculate linked running balances');
    await h.app.querySelector('#ledgerSave').dispatch('click');
    const write=h.calls.find(c=>c.method==='PUT');assert.equal(write.body.entries.length,1);assert.equal(write.body.entries[0].id,'manual');assert.ok(!('linkedEntries' in write.body),'derived entries are never copied into manual storage');
    assert.equal(h.app.querySelectorAll('.ledger-linked').length,2,'save response preserves linked display');
    h.setServer({...ledger([],100),linkedEntries:[{...linkedEntries[0],income:4000}]});await h.app.querySelector('#ledgerRefresh').dispatch('click');
    assert.ok(h.app.innerHTML.includes('월말 누계<strong>4,100원</strong>'),'refresh reflects linked edits and deletions');
    assert.ok(!h.app.innerHTML.includes('선택한 월에 등록된 거래가 없습니다.'),'linked-only month is not empty');
  }
  {
    const secret='<script>alert("x")</script>',description='<img src=x onerror=alert(1)>',h=harness({editor:'',initial:ledger([entry('unsafe','2026-10-01',description,0,25,secret)])});await h.open();
    assert.equal(h.app.querySelector('#ledgerEdit'),null,'members cannot enter edit mode');
    assert.ok(h.app.innerHTML.includes(esc(description)),'description is HTML escaped');assert.ok(!h.app.innerHTML.includes(description),'raw description never enters HTML');
    assert.ok(!h.app.innerHTML.includes(esc(secret)),'memo contents are absent from the table markup');assert.ok(!h.app.innerHTML.includes('<script>'),'no script element is rendered');
    const memo=h.app.querySelector('[data-memo]');assert.ok(memo,'memo is represented by a button');await memo.dispatch('click');
    const dialog=h.app.querySelector('#ledgerMemo');assert.ok(dialog?.open,'memo button opens a dialog');assert.ok(dialog.innerHTML.includes(esc(secret)),'dialog renders memo as escaped text');assert.ok(!dialog.innerHTML.includes(secret));
  }
  {
    const rows=[entry('late','2026-10-03','뒤 날짜',0,40),entry('first','2026-10-01','같은 날 첫 수입',80),entry('middle','2026-10-02','중간 지출',0,15),entry('second','2026-10-01','같은 날 다음 지출',0,5)];
    const h=harness({editor:'',initial:ledger(rows,100)});await h.open();const html=h.app.innerHTML;
    assert.ok(html.indexOf('같은 날 첫 수입')<html.indexOf('같은 날 다음 지출')&&html.indexOf('같은 날 다음 지출')<html.indexOf('중간 지출')&&html.indexOf('중간 지출')<html.indexOf('뒤 날짜'),'chronological rows retain original order on equal dates');
    assert.ok(html.includes('월 수입<strong class="ledger-income">80원</strong>'));assert.ok(html.includes('월 지출<strong class="ledger-expense">60원</strong>'));assert.ok(html.includes('월말 누계<strong>120원</strong>'),'opening balance and income minus expense determine month-end balance');
  }
  {
    const h=harness();await h.open();await h.app.querySelector('#ledgerEdit').dispatch('click');
    assert.ok(h.app.querySelector('[data-field="description"]'),'edit mode renders editable transaction fields');
    const amount=h.app.querySelector('[data-field="income"]');amount.value='2.5';await amount.oninput();await h.app.querySelector('#ledgerSave').dispatch('click');
    assert.equal(h.calls.filter(call=>call.method==='PUT').length,0,'fractional amount is rejected before network write');assert.ok(h.app.querySelector('#ledgerError').textContent.includes('정수'));
    amount.value='2000';await amount.oninput();await h.app.querySelector('#ledgerSave').dispatch('click');
    assert.equal(h.calls.filter(call=>call.method==='PUT').length,1);const write=h.calls.find(call=>call.method==='PUT');assert.equal(write.headers['content-type'],'application/json','ledger save declares JSON so the API does not reject it with 415');assert.equal(typeof write.rawBody,'string','ledger save sends a serialized request body');assert.deepEqual(JSON.parse(write.rawBody),write.body,'serialized JSON body matches the parsed contract');assert.equal(write.body.entries[0].income,2000,'valid integer amount is saved');
  }
  {
    const h=harness();await h.open();await h.app.querySelector('#ledgerEdit').dispatch('click');const dateInput=h.app.querySelector('[data-field="date"]');
    // The fake parser models input constraints; factory validation checks presence and amounts.
    dateInput.value='';await dateInput.oninput();await h.app.querySelector('#ledgerSave').dispatch('click');assert.equal(h.calls.filter(call=>call.method==='PUT').length,0,'missing required date is rejected');
  }
  {
    const h=harness();await h.open();await h.app.querySelector('#ledgerEdit').dispatch('click');const input=h.app.querySelector('[data-field="description"]');input.value='수정';await input.oninput();
    let fail=true;h.setAPI(async(path,options)=>{if(options?.method==='PUT'&&fail){fail=false;throw Error('network down');}return {data:{...h.getServer(),version:5,entries:[entry('e1','2026-10-01','수정',1000)]}};});
    await h.app.querySelector('#ledgerSave').dispatch('click');const first=h.calls.find(call=>call.method==='PUT').body;assert.equal(h.app.querySelector('[data-field="description"]').value,'수정','network failure retains draft');
    await h.app.querySelector('#ledgerSave').dispatch('click');const writes=h.calls.filter(call=>call.method==='PUT');assert.equal(writes.length,2);assert.equal(writes[1].body.operation,first.operation,'retry reuses the same operation id');assert.deepEqual(writes[1].body,writes[0].body,'retry sends the identical payload');
  }
  {
    const h=harness();await h.open();await h.app.querySelector('#ledgerEdit').dispatch('click');const input=h.app.querySelector('[data-field="description"]');input.value='local draft';await input.oninput();
    h.setAPI(async(path,options)=>{if(options?.method==='PUT'){const error=Error('conflict');error.status=409;throw error;}return {data:h.getServer()};});await h.app.querySelector('#ledgerSave').dispatch('click');
    assert.equal(h.calls.filter(call=>call.method==='PUT').length,1,'conflict does not trigger automatic overwrite or retry');assert.equal(h.app.querySelector('[data-field="description"]').value,'local draft','conflict keeps the local draft visible');assert.equal(h.app.querySelector('#ledgerSave').disabled,false,'conflict re-enables explicit user controls');
  }
  {
    const h=harness(),read=deferred();h.setAPI(()=>read.promise);const opening=h.open();h.navigate();read.resolve({data:ledger([entry('stale','2026-01-01','stale')])});await opening;
    assert.ok(!h.app.innerHTML.includes('stale'),'navigation token ignores a stale ledger response');
  }
  {
    const note='메모'.repeat(2500),h=harness({initial:ledger([entry('long','2026-10-01','장부 메모',100,0,note)])});await h.open();await h.app.querySelector('#ledgerEdit').dispatch('click');await h.app.querySelector('[data-memo]').dispatch('click');
    const textarea=h.app.querySelector('#ledgerMemoText');assert.ok(textarea,'memo editor opens for the transaction');assert.equal(textarea.attrs.maxlength,'5000','memo editor permits up to 5,000 characters');assert.equal(textarea.value.length,5000,'existing 5,000-character memo is preserved');
    textarea.value=note+'x';assert.ok(textarea.value.length>5000,'the DOM maxLength constraint is declared at 5,000 characters');
  }
}

export async function runLedgerUIChecks(){
  await ledgerSeoulDefaultCheck();
  const clock=mock.method(Date,'now',()=>Date.parse('2026-10-15T15:00:00Z'));
  try{
    await ledgerMonthChecks();
    await ledgerEditAndReadChecks();
    return true;
  }finally{clock.mock.restore();}
}

if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
  runLedgerUIChecks().then(()=>console.log('check-ledger-ui PASS')).catch(error=>{console.error(error);process.exitCode=1;});
}
