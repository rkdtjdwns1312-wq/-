import assert from 'node:assert/strict';
import { pathToFileURL } from 'node:url';
import { runInNewContext } from 'node:vm';
import { client } from './dist/server/boards-client.js';
import { css } from './dist/server/boards-style.js';

const key='kokkiri:event-draw';

function browser({EDITOR='',storage={value:null},reduceMotion=false,samples=[],confirmations=[],locks}={}){
  const timers=new Map(),windowEvents=new Map(),writes=[],requests=[];
  let time=0,nextTimer=0,reads=0,randomCalls=0,activeElement=null;
  let denyRead=false,denyWrite=false,denyRandom=false;
  const queue=(callback,delay=0)=>{
    const id=++nextTimer;
    timers.set(id,{callback,due:time+delay});
    return id;
  };
  function advance(delay){
    const end=time+delay;
    while(timers.size){
      const [id,timer]=[...timers].sort((a,b)=>a[1].due-b[1].due)[0];
      if(timer.due>end)break;
      time=timer.due;timers.delete(id);timer.callback();
    }
    time=end;
  }
  class Element{
    constructor(tagName){
      this.tagName=tagName;this.children=[];this.attributes=new Map();this.parent=null;
      this.disabled=false;this.open=false;this.hidden=false;this.value='';this.text='';
      const classes=new Set();
      this.classList={add:name=>classes.add(name),remove:name=>classes.delete(name),contains:name=>classes.has(name)};
    }
    get isConnected(){return this===root||this.parent?.isConnected===true;}
    setAttribute(name,value){this.attributes.set(name,String(value));}
    getAttribute(name){return this.attributes.get(name)??null;}
    append(...children){for(const child of children){child.parent=this;this.children.push(child);}}
    replaceChildren(...children){for(const child of this.children)child.parent=null;this.children=[];this.text='';this.append(...children);}
    get textContent(){return this.text+this.children.map(child=>child.textContent).join('');}
    set textContent(value){this.replaceChildren();this.text=String(value);}
    focus(){activeElement=this;}
    showModal(){assert.equal(this.tagName,'dialog');assert.ok(this.isConnected);assert.equal(this.open,false);this.open=true;}
    close(){if(this.open){this.open=false;queue(()=>this.onclose?.());}}
    querySelector(selector){
      assert.ok(selector.startsWith('#'),'only ID selectors are needed in the draw workflow');
      return this.find(selector.slice(1));
    }
    find(id){
      if(this.getAttribute('id')===id)return this;
      for(const child of this.children){
        const found=child.find(id);
        if(found)return found;
      }
      return null;
    }
    set innerHTML(html){
      this.replaceChildren();
      this.html=html;
      const parent=[this],voidTags=new Set(['img','input','br']);
      for(const match of html.matchAll(/<(\/?)([a-z][\w-]*)([^>]*)>|([^<]+)/gi)){
        const [,close,tag,attrs,text]=match;
        if(text!==undefined){parent.at(-1).text+=text;continue;}
        if(close){parent.pop();continue;}
        const node=new Element(tag);
        for(const [,name,value] of attrs.matchAll(/([\w-]+)(?:="([^"]*)")?/g))node.setAttribute(name,value??'');
        node.hidden=node.attributes.has('hidden');
        node.disabled=node.attributes.has('disabled');
        parent.at(-1).append(node);
        if(!voidTags.has(tag))parent.push(node);
      }
    }
  }
  const root=new Element('html'),head=new Element('head'),body=new Element('body');
  root.append(head,body);
  for(const [tag,id] of [['div','app'],['div','message'],['dialog','picker']]){
    const node=new Element(tag);
    node.setAttribute('id',id);body.append(node);
  }
  const $=id=>root.find(id);
  const location={hash:'#home',href:'https://example.test/#home',origin:'https://example.test'};
  const window={
    navigator:{locks},
    get localStorage(){
      if(denyRead)throw Error('Storage denied');
      return {
        getItem(name){assert.equal(name,key);reads++;return storage.value;},
        setItem(name,value){assert.equal(name,key);if(denyWrite)throw Error('Quota exceeded');storage.value=value;writes.push(JSON.parse(value));}
      };
    },
    crypto:{getRandomValues(target){
      randomCalls++;
      if(denyRandom)throw Error('Crypto unavailable');
      assert.ok(samples.length,'deterministic random sequence exhausted');
      target[0]=samples.shift();
      return target;
    }},
    matchMedia(query){assert.equal(query,'(prefers-reduced-motion: reduce)');return {matches:reduceMotion};},
    addEventListener(type,listener){if(!windowEvents.has(type))windowEvents.set(type,new Set());windowEvents.get(type).add(listener);},
    removeEventListener(type,listener){windowEvents.get(type)?.delete(listener);},
    scrollTo(){}
  };
  const dispatch=type=>{for(const listener of windowEvents.get(type)??[])listener();};
  runInNewContext('('+client.toString()+')(EDITOR,"",()=>({}));',{
    EDITOR,document:{getElementById:$,createElement:tag=>new Element(tag),head,body,addEventListener(){}},
    location,window,URL,Headers,setTimeout:queue,clearTimeout:id=>timers.delete(id),setInterval(){},
    confirm:message=>{assert.ok(confirmations.length,message);return confirmations.shift();},
    fetch:async path=>{requests.push(path);return {ok:true,json:async()=>({})};}
  });
  function click(id,detail=1){const button=$(id);if(!button.disabled)button.onclick({detail});}
  function enterDraw(repeat){
    let prevented=false;
    $('eventDrawStart').onkeydown({key:'Enter',repeat,preventDefault:()=>{prevented=true;}});
    if(!prevented)click('eventDrawStart',0);
    return prevented;
  }
  function add(value){
    $('eventDrawInput').value=value;
    let prevented=false;
    $('eventDrawForm').onsubmit({preventDefault:()=>{prevented=true;}});
    assert.ok(prevented);
  }
  function escape(){
    let prevented=false;
    $('eventDrawDialog').oncancel({preventDefault:()=>{prevented=true;}});
    assert.ok(prevented);
  }
  return {
    $,click,enterDraw,add,escape,advance,dispatch,writes,requests,location,storage,
    snapshot:()=>JSON.parse(storage.value),focus:()=>activeElement,feedback:()=>$('eventDrawFeedback').textContent,
    timer:()=>[...timers.values()].at(-1)?.callback,reads:()=>reads,randomCalls:()=>randomCalls,
    denyRead:()=>{denyRead=true;},denyWrite:()=>{denyWrite=true;},denyRandom:()=>{denyRandom=true;}
  };
}

function lockScheduler(){
  const pending=[];
  return {
    locks:{
      request(name,callback){
        assert.equal(name,key,'all draw mutations use the same origin-scoped lock');
        return new Promise((resolve,reject)=>{pending.push({callback,resolve,reject});});
      }
    },
    pending:()=>pending.length,
    grant(){
      assert.ok(pending.length,'expected a queued mutation');
      const {callback,resolve,reject}=pending.shift();
      try{resolve(callback());}
      catch(error){reject(error);}
    }
  };
}

function checkDraw(){
  const h=browser({samples:[0xffffffff,1,1,0,0],confirmations:[false,true,false,true]});
  const payload='<img src=x onerror=alert(1)>';
  assert.match(h.$('app').html,/<div class="home-banner-wrap"><img[^>]+><button[^>]+>이벤트<\/button><\/div>/);
  assert.equal(h.$('homeEventDraw').getAttribute('aria-haspopup'),'dialog');
  assert.equal(h.reads(),0);
  h.click('homeEventDraw');
  assert.ok(h.$('eventDrawDialog').open);
  assert.equal(h.focus(),h.$('eventDrawClose'));
  assert.equal(h.$('eventDrawFeedback').getAttribute('aria-live'),'polite');
  assert.equal(h.$('eventDrawScene').children[0].getAttribute('src'),'/event-lottery-red-white.png');
  assert.equal(h.$('eventDrawScene').getAttribute('aria-hidden'),'true');
  assert.ok(h.$('eventDrawBall').hidden);
  h.click('eventDrawStart');
  assert.match(h.feedback(),/이름을 추가/);
  h.add(' , \n ');
  assert.match(h.feedback(),/이름을 입력/);
  h.add('  '+ '가'.normalize('NFD')+'  , 나\r\n 가\n'+payload);
  assert.deepEqual(h.snapshot(),{version:1,names:['가','나',payload],winners:[]});
  assert.match(h.feedback(),/중복 1명/);
  assert.equal(h.$('eventDrawNames').children[2].children[0].textContent,payload);
  assert.equal(h.$('eventDrawNames').children[2].children[0].children.length,0,'a name is never parsed as markup');
  h.add('가');
  assert.equal(h.writes.length,1);
  assert.match(h.feedback(),/이미 명단/);

  h.click('eventDrawStart');h.click('eventDrawStart');
  assert.ok(h.$('eventDrawControls').disabled);
  h.advance(100);
  assert.ok(h.$('eventDrawScene').classList.contains('event-draw-running'));
  assert.match(css,/@media\s*\(prefers-reduced-motion\s*:\s*no-preference\)\s*\{\s*\.event-draw-scene\.event-draw-running\s*\{[^}]*animation\s*:\s*event-draw-wobble\b/);
  assert.ok(h.$('eventDrawBall').hidden,'the winner ball only appears after a successful draw');
  assert.deepEqual(h.snapshot().winners,[]);
  assert.equal(h.randomCalls(),0,'the winner is chosen when animation completes');
  h.add('늦은 입력');
  assert.equal(h.writes.length,1,'button and form actions are locked while drawing');
  h.advance(700);
  assert.deepEqual(h.snapshot().winners,['나']);
  assert.equal(h.randomCalls(),2,'an out-of-range uint32 sample is rejected');
  assert.ok(!h.$('eventDrawScene').classList.contains('event-draw-running'));
  assert.ok(!h.$('eventDrawBall').hidden);
  assert.ok(h.$('eventDrawBall').classList.contains('event-draw-ball-revealed'));
  assert.equal(h.$('eventDrawResult').textContent,'나');
  assert.equal(h.feedback(),'당첨 · 나');
  assert.equal(h.$('eventDrawNames').children[1].children[1].textContent,'당첨');

  h.click('eventDrawClose');h.advance(0);
  assert.equal(h.focus(),h.$('homeEventDraw'));
  h.click('homeEventDraw');
  assert.equal(h.$('eventDrawWinners').textContent,'나');
  assert.ok(!h.$('eventDrawBall').hidden);
  assert.equal(h.$('eventDrawResult').textContent,'나');
  assert.ok(!h.$('eventDrawBall').classList.contains('event-draw-ball-revealed'),'reopening restores the ball without replaying its animation');
  assert.equal(h.$('eventDrawNames').children.length,3);
  const removedWinner=h.$('eventDrawNames').children[1].children[2];
  removedWinner.onclick();h.add('나');
  assert.equal(h.$('eventDrawNames').children[2].children[1].textContent,'당첨','re-adding a deleted name does not clear a win');
  h.click('eventDrawStart');h.advance(799);
  assert.equal(h.$('eventDrawResult').textContent,'나','the previous winner stays visible while the new draw runs');
  h.advance(1);
  assert.deepEqual(h.snapshot().winners,['나',payload]);
  assert.equal(h.$('eventDrawWinners').children[1].textContent,payload);
  assert.equal(h.$('eventDrawResult').textContent,payload);
  assert.equal(h.$('eventDrawResult').children.length,0);
  h.click('eventDrawStart');h.advance(800);
  assert.deepEqual(h.snapshot().winners,['나',payload,'가']);
  h.click('eventDrawStart');h.advance(800);
  assert.equal(h.randomCalls(),4);
  assert.match(h.feedback(),/남은 후보가 없습니다/);
  assert.equal(h.$('eventDrawStart').getAttribute('aria-disabled'),'true');

  h.click('eventDrawReset');
  assert.equal(h.snapshot().winners.length,3);
  h.click('eventDrawReset');
  assert.deepEqual(h.snapshot(),{version:1,names:['가',payload,'나'],winners:[]});
  assert.ok(h.$('eventDrawBall').hidden);
  h.click('eventDrawStart');h.advance(800);
  h.click('eventDrawClear');
  assert.equal(h.snapshot().names.length,3);
  assert.deepEqual(h.snapshot().winners,['가']);
  h.click('eventDrawClear');
  assert.deepEqual(h.snapshot(),{version:1,names:[],winners:[]});
  assert.ok(h.$('eventDrawBall').hidden);
  assert.deepEqual(h.requests,[],'the public draw has no network calls');
}

function checkDrawLifecycle(){
  const h=browser({EDITOR:'operator',samples:[1,0]});
  h.click('homeEventDraw');h.add('A,B');
  h.click('eventDrawStart');h.advance(0);
  const beforeEscape=h.timer();
  h.escape();h.click('homeEventDraw');
  h.click('eventDrawStart');
  beforeEscape();h.advance(800);
  assert.deepEqual(h.snapshot().winners,['B'],'an Esc-canceled callback cannot finish a reopened draw');
  h.click('eventDrawStart');
  const beforeNavigation=h.timer();
  h.location.hash='#a-different-hash';
  beforeNavigation();
  assert.deepEqual(h.snapshot().winners,['B'],'hash change invalidates the draw even before route rendering');
  h.dispatch('hashchange');
  h.click('homeEventDraw');
  h.click('eventDrawStart');h.dispatch('pagehide');h.advance(1000);
  assert.equal(h.$('eventDrawDialog').open,false,'leaving the page cancels the draw');
  assert.deepEqual(h.snapshot().winners,['B']);
  h.click('homeEventDraw');h.click('eventDrawStart');h.advance(800);
  assert.deepEqual(h.snapshot().winners,['B','A']);
  assert.ok(h.requests.every(path=>path==='/api/mvp'),'operator draws use only the existing home request');
}

function checkStorageAndRandomFailures(){
  for(const corrupt of ['{"invalid"',JSON.stringify({version:0,names:['A'],winners:[]}),JSON.stringify({version:1,names:['A','A'],winners:[]}),JSON.stringify({version:1,names:Array(301).fill('A'),winners:[]}),'"'+'x'.repeat(400001)+'"']){
    const h=browser({storage:{value:corrupt},confirmations:[true]});
    h.click('homeEventDraw');
    assert.match(h.feedback(),/읽을 수 없습니다/);
    h.add('재시도');h.click('eventDrawStart');h.advance(800);
    assert.equal(h.storage.value,corrupt,'invalid data is only replaced after confirmed clearing');
    h.click('eventDrawClear');h.add('재시도');
    assert.deepEqual(h.snapshot().names,['재시도']);
  }
  {
    const h=browser();
    h.denyRead();h.click('homeEventDraw');
    assert.match(h.feedback(),/저장소를 사용할 수 없습니다/);
    h.add('A');h.click('eventDrawStart');h.advance(800);
    assert.equal(h.writes.length,0);
  }
  {
    const h=browser({reduceMotion:true,samples:[0]});
    h.click('homeEventDraw');h.add('A');h.denyWrite();h.click('eventDrawStart');h.advance(149);
    assert.equal(h.randomCalls(),0);
    assert.ok(!h.$('eventDrawScene').classList.contains('event-draw-running'));
    h.advance(1);
    assert.match(h.feedback(),/저장하지 못했습니다/);
    assert.deepEqual(h.snapshot().winners,[]);
    assert.ok(h.$('eventDrawBall').hidden);
    assert.equal(h.$('eventDrawResult').textContent,'');
  }
  {
    const h=browser({samples:Array(16).fill(0xffffffff)});
    h.click('homeEventDraw');h.add('A,B,C');h.click('eventDrawStart');h.advance(800);
    assert.equal(h.randomCalls(),16);
    assert.match(h.feedback(),/안전한 난수를 생성하지 못해/);
    assert.deepEqual(h.snapshot().winners,[]);
    h.denyRandom();h.click('eventDrawStart');h.advance(800);
    assert.equal(h.randomCalls(),17);
    assert.deepEqual(h.snapshot().winners,[]);
  }
  {
    const storage={value:null},first=browser({storage,samples:[0]}),second=browser({storage,reduceMotion:true,samples:[1]});
    first.click('homeEventDraw');first.add('A,B');
    second.click('homeEventDraw');first.click('eventDrawStart');second.click('eventDrawStart');
    second.advance(150);first.advance(800);
    assert.deepEqual(first.snapshot().winners,['B']);
    assert.match(first.feedback(),/다른 탭에서/);
    assert.equal(first.$('eventDrawResult').textContent,'B');
    assert.ok(!first.$('eventDrawBall').classList.contains('event-draw-ball-revealed'),'a concurrent tab update does not replay the reveal');
    assert.ok(!second.$('eventDrawBall').hidden);
    assert.ok(!second.$('eventDrawBall').classList.contains('event-draw-ball-revealed'),'reduced motion shows the final state directly');
    assert.equal(second.feedback(),'당첨 · B');
  }
}

function checkLockedMutationsAndKeyboard(){
  const storage={value:null},scheduler=lockScheduler();
  const first=browser({storage,locks:scheduler.locks,reduceMotion:true,samples:[0,0,0],confirmations:[true,true]});
  const second=browser({storage,locks:scheduler.locks,reduceMotion:true,samples:[0,0]});
  first.click('homeEventDraw');first.add('A,B');first.add('ignored while waiting');
  assert.equal(scheduler.pending(),1);
  assert.equal(storage.value,null);
  scheduler.grant();
  assert.deepEqual(first.snapshot().names,['A','B']);
  second.click('homeEventDraw');
  assert.equal(first.enterDraw(false),false);
  second.click('eventDrawStart');
  first.advance(150);second.advance(150);
  assert.equal(first.enterDraw(true),true,'holding Enter does not enqueue a second draw');
  assert.equal(scheduler.pending(),2);
  assert.equal(first.randomCalls(),0,'the winner is sampled only inside the lock');
  assert.deepEqual(first.snapshot().winners,[]);
  scheduler.grant();scheduler.grant();
  assert.deepEqual(first.snapshot().winners,['A','B'],'two tabs starting with the same candidates preserve both distinct winners');
  assert.equal(first.enterDraw(true),true,'held Enter stays blocked after the draw finishes');
  first.advance(150);
  assert.equal(scheduler.pending(),0);

  first.click('eventDrawClose');first.click('homeEventDraw');
  first.click('eventDrawReset');
  assert.deepEqual(first.snapshot().winners,['A','B']);
  scheduler.grant();
  assert.deepEqual(first.snapshot(),{version:1,names:['A','B'],winners:[]});
  first.$('eventDrawNames').children[0].children[2].onclick();
  assert.equal(first.snapshot().names.length,2);
  scheduler.grant();
  assert.deepEqual(first.snapshot().names,['B']);
  second.click('eventDrawClose');second.click('homeEventDraw');
  first.click('eventDrawStart');second.click('eventDrawStart');
  first.advance(150);second.advance(150);
  scheduler.grant();scheduler.grant();
  assert.deepEqual(first.snapshot().winners,['B'],'the second tab cannot award the last candidate twice');
  assert.match(second.feedback(),/남은 후보가 없습니다/);
  assert.equal(second.randomCalls(),1);

  first.click('eventDrawClear');
  assert.deepEqual(first.snapshot().names,['B']);
  scheduler.grant();
  assert.deepEqual(first.snapshot(),{version:1,names:[],winners:[]});
  first.add('C');scheduler.grant();
  first.click('eventDrawStart');first.advance(150);
  assert.equal(scheduler.pending(),1);
  first.escape();first.click('homeEventDraw');first.click('eventDrawStart');first.advance(150);
  scheduler.grant();
  assert.deepEqual(first.snapshot().winners,[],'closing the dialog cancels its queued write');
  scheduler.grant();
  assert.deepEqual(first.snapshot().winners,['C']);
}

export function runEventDrawChecks(){
  checkDraw();
  checkDrawLifecycle();
  checkStorageAndRandomFailures();
  checkLockedMutationsAndKeyboard();
  console.log('PASS: home event draw persists the revealed ball, respects reduced motion, rejects stale timers and biased samples, and avoids repeat winners.');
}

if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href)runEventDrawChecks();
