import assert from 'node:assert/strict';
import { client } from './dist/server/boards-client.js';
import { createScheduleTools } from './dist/server/schedule-tools.js';

const source=client.toString();
const declarations=[...source.matchAll(/^  (?:async )?function (\w+)\(/gm)];
const index=declarations.findIndex(m=>m[1]==='scheduleHTML');
const renderSource=source.slice(declarations[index].index,declarations[index+1].index);
const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
export const renderSeedFixture=new Function('scheduleTools','esc',`
  const people=[],viewRound=1,nameHTML=esc,winBtn=()=>'',matchStateControl=()=>'';
  ${renderSource}
  return scheduleHTML;
`)(createScheduleTools(),esc);
export const seedFixture={names:['가나다','라마바','사아자','차카타'],participantIds:['a','b','c','d'],rounds:1,schedule:[{round:1,method:'same',g:[['가나다','라마바','사아자','차카타']],rest:[]}],results:{}};
export const seedRoster=seedFixture.names.map((name,i)=>({id:'abcd'[i],name,points:[120,0,-3,85.5][i]}));

export function runSeedScoreUIChecks(){
  const original=JSON.stringify([seedFixture,seedRoster]);
  for(const editing of [false,true]){
    const html=renderSeedFixture(seedFixture,editing,false,seedRoster);
    for(const score of [120,0,-3,85.5])assert.ok(html.includes(score+'점'),'score displayed '+score);
    assert.equal((html.match(/시드점수|시드 점수/g)||[]).length>=4,true,'accessible score labels');
  }
  assert.equal(JSON.stringify([seedFixture,seedRoster]),original,'rendering never writes scores or schedule');
  const roster=structuredClone(seedRoster);roster[0].name='이름변경';
  assert.ok(renderSeedFixture(seedFixture,false,false,roster).includes('120점'),'saved ID survives rename');
  roster[0].id='different';roster[0].name=seedFixture.names[0];
  assert.ok(!renderSeedFixture(seedFixture,false,false,roster).includes('120점'),'missing saved ID cannot resolve to namesake');
  const legacy=structuredClone(seedFixture);delete legacy.participantIds;
  assert.ok(renderSeedFixture(legacy,false,false,seedRoster).includes('120점'),'legacy unique-name lookup');
  assert.ok(!renderSeedFixture(legacy,false,false,[...seedRoster,{...seedRoster[0],id:'other'}]).includes('120점'),'ambiguous name has no guessed score');
  for(const points of [null,undefined,'', ' ',false,NaN,Infinity,'<script>']){
    const invalid=structuredClone(seedRoster);invalid[0].points=points;
    const html=renderSeedFixture(seedFixture,false,false,invalid);
    assert.ok(!html.includes('120점'));assert.ok(!html.includes('<script>'));
  }
  const tools=createScheduleTools(),swapped=structuredClone(seedFixture);
  tools.replacePlayer(swapped,0,0,0,seedFixture.names[1]);
  const edited=renderSeedFixture(swapped,true,false,seedRoster);
  assert.ok(edited.indexOf('0점')<edited.indexOf('120점'),'score follows swapped participant');
  console.log('PASS: schedule seed display, zero/negative/decimal, stable identity, missing/ambiguous roster, edit swap and no data mutation.');
}

runSeedScoreUIChecks();
