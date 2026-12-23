import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync,readdirSync} from 'node:fs';
import {pathToFileURL} from 'node:url';
import worker from './test-member-worker.mjs';
import {seedForRank,guestGrade} from './dist/server/rankings.js';

const bands=[[1,1,'S'],[2,5,'A+'],[6,10,'A'],[11,15,'B+'],[16,20,'B'],[21,25,'C+'],[26,30,'C'],[31,35,'D+'],[36,40,'D'],[41,45,'E+'],[46,50,'E'],[51,100,'E']];
const expected=rank=>bands.find(([lo,hi])=>rank>=lo&&rank<=hi)?.[2]||'E';
export async function runRankSeedChecks(){
  for(const [lo,hi,grade] of bands)for(let rank=lo;rank<=hi;rank++)assert.equal(seedForRank(rank),grade);
  for(const rank of [0,-1,1.5,NaN,undefined])assert.equal(seedForRank(rank),'E');
  assert.deepEqual(guestGrade(100,[{points:100},{points:100},{points:90}]),{projected_rank:3,seed:'A+'});
  const db=new DatabaseSync(':memory:');
  const files=readdirSync(new URL('./drizzle/',import.meta.url)).filter(n=>n.endsWith('.sql')).sort();
  for(const file of files.filter(n=>!['0026_rank_seed_grades.sql','0028_unify_e_seed.sql'].includes(n)))db.exec(readFileSync(new URL('./drizzle/'+file,import.meta.url),'utf8'));
  const original=db.prepare('SELECT * FROM ranking_members ORDER BY member_id').all();
  const history=JSON.stringify(db.prepare('SELECT * FROM ranking_events').all());
  db.exec(readFileSync(new URL('./drizzle/0026_rank_seed_grades.sql',import.meta.url),'utf8'));
  db.exec(readFileSync(new URL('./drizzle/0028_unify_e_seed.sql',import.meta.url),'utf8'));
  const upgraded=db.prepare('SELECT * FROM ranking_members ORDER BY member_id').all();
  for(let i=0;i<original.length;i++){
    const {seed:oldSeed,...old}=original[i],{seed,...now}=upgraded[i];assert.deepEqual(now,old,'migration only changes current seed');
    assert.equal(seed,now.hidden?(oldSeed==='E-'?'E':oldSeed):expected(now.rank));
  }
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM ranking_members WHERE seed='E-'").get().n,0);
  assert.equal(JSON.stringify(db.prepare('SELECT * FROM ranking_events').all()),history,'historical events unchanged');
  assert.ok(db.prepare('SELECT seed_policy FROM ranking_settlements').all().every(r=>r.seed_policy==='points-v1'));
  const DB={prepare(sql){const s=db.prepare(sql);let p=[];return {bind(...v){p=v;return this;},async first(){return s.get(...p)||null;},async all(){return {results:s.all(...p)};},async run(){return {meta:s.run(...p)};},execute(){return /^\s*(SELECT|WITH)/i.test(sql)?{results:s.all(...p)}:{meta:s.run(...p)};}};},async batch(ss){db.exec('BEGIN');try{const out=ss.map(s=>s.execute());db.exec('COMMIT');return out;}catch(e){db.exec('ROLLBACK');throw e;}}};
  const env={DB,EDITOR_KEY:'rank-test'},origin='https://rank.test';
  const call=async(path,body)=>{const r=await worker.fetch(new Request(origin+path,{method:body?'POST':'GET',headers:{origin,'content-type':'application/json','x-kokkiri-editor':env.EDITOR_KEY},...(body?{body:JSON.stringify(body)}:{})}),env);const j=await r.json();assert.equal(r.status,200,JSON.stringify(j));return j.data||j;};
  const check=async()=>{
    const stored=db.prepare('SELECT * FROM ranking_members WHERE hidden=0 ORDER BY rank').all();
    const {items}=await call('/api/rankings'),{people}=await call('/api/people');
    for(let i=0;i<stored.length;i++){
      const r=stored[i];assert.equal(r.rank,i+1);assert.equal(r.seed,expected(i+1));
      assert.equal(items.find(p=>p.member_id===r.member_id).seed,r.seed);
      assert.equal(people.find(p=>p.type==='member'&&p.id===r.member_id).seed,r.seed);
    }
    for(const g of people.filter(p=>p.type==='guest')){const rank=1+stored.filter(m=>m.points>=g.points).length;assert.equal(g.projected_rank,rank);assert.equal(g.seed,expected(rank));}
    return stored;
  };
  try{
    await check();
    const added=await call('/api/people',{name:'순위검사회원',type:'member',points:999});assert.equal(added.seed,'S');
    await check();
    const tied=await call('/api/people',{name:'동점예상게스트',type:'guest',points:999});assert.equal(tied.seed,'A+');assert.equal(tied.projected_rank,2);
    const above=await call('/api/people',{name:'최상위예상게스트',type:'guest',points:1000});assert.equal(above.seed,'S');assert.equal(above.projected_rank,1);
    await check();
    const member=db.prepare('SELECT * FROM ranking_members WHERE member_id=?').get(added.id);
    const edited=await call('/api/people/update',{id:added.id,type:'member',name:member.name,points:20,reason:'rank test',expectedVersion:member.edit_version});assert.equal(edited.seed,expected(edited.rank));await check();
    await call('/api/people/hide',{ids:[added.id]});await check();
    await call('/api/people/promote',{ids:[above.id]});const promoted=await check();
    assert.equal(promoted[0].name,'최상위예상게스트');assert.equal(promoted[0].seed,'S');
    await call('/api/people/demote',{ids:[promoted[0].member_id]});await check();
  }finally{db.close();}
  console.log('PASS: all rank boundaries, projected guest ties, migration history preservation, roster add/update/hide/promote/demote and API grade consistency.');
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href)await runRankSeedChecks();
