import assert from 'node:assert/strict';
import { client } from './dist/server/boards-client.js';
import { createScheduleTools } from './dist/server/schedule-tools.js';

const source=client.toString();
const declarations=[...source.matchAll(/^  (?:async )?function (\w+)\(/gm)];
function actual(name){
  const index=declarations.findIndex(m=>m[1]===name);
  assert.ok(index>=0,name);
  return source.slice(declarations[index].index,declarations[index+1].index);
}
const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
export const renderSeedFixture=new Function('scheduleTools','esc',`
  const people=[],viewRound=1,nameHTML=esc,winBtn=()=>'',matchStateControl=()=>'';
  ${actual('seedBadgeHTML')}
  ${actual('scheduleHTML')}
  return scheduleHTML;
`)(createScheduleTools(),esc);
export const seedFixture={names:['가나다','라마바','사아자','차카타'],participantIds:['a','b','c','d'],rounds:1,schedule:[{round:1,method:'same',g:[['가나다','라마바','사아자','차카타']],rest:[]}],results:{}};
export const seedRoster=seedFixture.names.map((name,i)=>({id:'abcd'[i],name,points:[120,0,-3,85.5][i],seed:['S','A+','D','E'][i]}));

const badgeHTML=new Function('esc',actual('seedBadgeHTML')+';return seedBadgeHTML;')(esc);
const gradeLabels=html=>[...html.matchAll(/aria-label="시드 등급 ([^"]+)"/g)].map(m=>m[1]);
const scoreLabels=html=>[...html.matchAll(/aria-label="시드 점수 ([^"]+)"/g)].map(m=>m[1]);

export function runSeedScoreUIChecks(){
  const original=JSON.stringify([seedFixture,seedRoster]);
  for(const editing of [false,true]){
    const html=renderSeedFixture(seedFixture,editing,false,seedRoster);
    assert.deepEqual(gradeLabels(html),editing?[]:seedRoster.map(p=>p.seed));
    assert.equal((html.match(/seed-badge-art/g)||[]).length,editing?0:4);
    assert.deepEqual(scoreLabels(html),['120점','0점','-3점','85.5점']);
  }
  assert.equal(JSON.stringify([seedFixture,seedRoster]),original,'rendering never writes scores or schedule');
  const roster=structuredClone(seedRoster);roster[0].name='이름변경';
  assert.equal(gradeLabels(renderSeedFixture(seedFixture,false,false,roster))[0],'S','saved ID survives rename');
  roster[0].id='different';roster[0].name=seedFixture.names[0];
  assert.equal(gradeLabels(renderSeedFixture(seedFixture,false,false,roster))[0],'미정','missing saved ID cannot resolve to namesake');
  assert.equal(gradeLabels(renderSeedFixture(seedFixture,false,false,[...seedRoster,seedRoster[0]]))[0],'미정','duplicate IDs cannot resolve a grade');
  const legacy=structuredClone(seedFixture);delete legacy.participantIds;
  assert.equal(gradeLabels(renderSeedFixture(legacy,false,false,seedRoster))[0],'S','legacy unique-name lookup');
  assert.equal(gradeLabels(renderSeedFixture(legacy,false,false,[...seedRoster,{...seedRoster[0],id:'other'}]))[0],'미정','ambiguous name has no guessed grade');
  assert.equal(gradeLabels(renderSeedFixture(seedFixture,false,false,[{...seedRoster[0],adhoc:true},...seedRoster.slice(1)]))[0],'미정','adhoc names have no current grade');
  for(const seed of [null,undefined,'',' ',false,NaN,Infinity,'<script>','Z','constructor']){
    const invalid=structuredClone(seedRoster);invalid[0].seed=seed;
    const html=renderSeedFixture(seedFixture,false,false,invalid);
    assert.equal(gradeLabels(html)[0],typeof seed==='string'&&seed.trim()?esc(seed):'미정');
    assert.doesNotMatch(html,/<script>/);
    assert.equal((html.match(/seed-badge-art/g)||[]).length,3);
  }
  const crops=new Set();
  for(const [grade,material] of [['S','무지개 보석'],['A+','다이아몬드'],['A','루비'],['B+','에메랄드'],['B','사파이어'],['C+','토파즈'],['C','금'],['D+','은'],['D','동'],['E+','동'],['E','돌']]){
    const html=badgeHTML(grade);
    assert.ok(html.includes('title="'+grade+' · '+material+'"'));
    const crop=html.match(/--seed-x:([\d.]+)%;--seed-y:([\d.]+)%/);
    assert.ok(crop&&[crop[1],crop[2]].every(value=>Number(value)>=0&&Number(value)<=100));
    crops.add(crop[0]);
  }
  assert.equal(crops.size,11);
  assert.equal(badgeHTML('E-'),badgeHTML('E'),'older E- values display as E');
  const tools=createScheduleTools(),swapped=structuredClone(seedFixture);
  tools.replacePlayer(swapped,0,0,0,seedFixture.names[1]);
  const edited=renderSeedFixture(swapped,true,false,seedRoster);
  assert.deepEqual(scoreLabels(edited),['0점','120점','-3점','85.5점'],'edit scores follow swapped participants');
  console.log('PASS: saved schedule grades, editing scores, stable identity, safe text fallbacks, sprite crops, edit swap and no data mutation.');
}

runSeedScoreUIChecks();
