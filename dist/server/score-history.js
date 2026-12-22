import { seedForRank } from './rankings.js';

export const SCORE_WINDOW_MS=20*7*86400000;
const json=(data,status=200)=>new Response(JSON.stringify(data),{status,headers:{'content-type':'application/json; charset=utf-8','cache-control':'no-store'}});
const iso=value=>new Date(value).toISOString();
const point=row=>({id:String(row.id),at:row.recorded_at,before:row.points_before,points:row.points_after,kind:'settlement',scheduleId:row.schedule_id,seed:row.seed??null});

export async function scoreHistory(request,env){
  if(request.method!=='GET')return json({error:'허용되지 않은 요청입니다.'},405);
  const url=new URL(request.url),type=url.searchParams.get('type'),id=url.searchParams.get('id')||'',before=url.searchParams.get('before');
  if(!['member','guest'].includes(type)||!/^[A-Za-z0-9-]{1,120}$/.test(id))return json({error:'조회할 회원을 확인해주세요.'},400);
  const now=Date.now();
  if(before!==null){
    const parsed=Date.parse(before);
    if(!/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(before)||!Number.isFinite(parsed)||iso(parsed)!==before||parsed>now+1000||parsed<Date.UTC(1900,0,1))return json({error:'조회 기간을 확인해주세요.'},400);
  }
  // One read snapshot: only currently valid settlements are graph points. Audit
  // history (manual edits, snapshots, cancellation) remains untouched in its ledger.
  // Join by stable IDs, including a promoted member's former guest ID, never name.
  const target=type==='member'
    ?'SELECT member_id AS id,name,points,rank FROM ranking_members WHERE hidden=0 AND member_id=?'
    :'SELECT guest_id AS id,name,points,(SELECT 1+COUNT(*) FROM ranking_members m WHERE m.hidden=0 AND m.points>=guests.points) AS rank FROM guests WHERE hidden=0 AND guest_id=?';
  const cte=`WITH RECURSIVE person AS (${target}), edges(from_type,from_id,to_type,to_id) AS (
    SELECT 'member',member_id,'guest',promoted_guest_id FROM ranking_members WHERE promoted_guest_id IS NOT NULL
    UNION ALL SELECT 'guest',promoted_guest_id,'member',member_id FROM ranking_members WHERE promoted_guest_id IS NOT NULL
    UNION ALL SELECT 'guest',guest_id,'member',demoted_member_id FROM guests WHERE demoted_member_id IS NOT NULL
    UNION ALL SELECT 'member',demoted_member_id,'guest',guest_id FROM guests WHERE demoted_member_id IS NOT NULL
  ), identity(type,id) AS (
    SELECT '${type}',id FROM person
    UNION SELECT edges.to_type,edges.to_id FROM identity JOIN edges ON edges.from_type=identity.type AND edges.from_id=identity.id
  ), bounds AS (
    SELECT strftime('%Y-%m-%dT%H:%M:%fZ',to_at,'-140 days') AS from_at,to_at
    FROM (SELECT coalesce(?,strftime('%Y-%m-%dT%H:%M:%fZ','now','+0.001 seconds')) AS to_at)
  ), history AS (
    SELECT 'member:'||e.schedule_id||':'||e.member_id AS id,e.schedule_id,
      strftime('%Y-%m-%dT%H:%M:%fZ',s.settled_at) AS recorded_at,e.points_before,e.points_after,e.seed_after AS seed
    FROM ranking_events e JOIN ranking_settlements s ON s.schedule_id=e.schedule_id
      JOIN identity i ON i.type='member' AND e.member_id=i.id
    WHERE strftime('%Y-%m-%dT%H:%M:%fZ',s.settled_at) IS NOT NULL
    UNION ALL
    SELECT 'guest:'||e.schedule_id||':'||e.guest_id AS id,e.schedule_id,
      strftime('%Y-%m-%dT%H:%M:%fZ',s.settled_at) AS recorded_at,e.points_before,e.points_after,NULL AS seed
    FROM guest_events e JOIN ranking_settlements s ON s.schedule_id=e.schedule_id
      JOIN identity i ON i.type='guest' AND e.guest_id=i.id
    WHERE strftime('%Y-%m-%dT%H:%M:%fZ',s.settled_at) IS NOT NULL
  ) `;
  const eventJson="json_object('id',id,'recorded_at',recorded_at,'points_before',points_before,'points_after',points_after,'schedule_id',schedule_id,'seed',seed)";
  const person=await env.DB.prepare(cte+`SELECT person.*,bounds.*,
    (SELECT json_group_array(${eventJson}) FROM
      (SELECT * FROM history WHERE recorded_at>=bounds.from_at AND recorded_at<bounds.to_at ORDER BY recorded_at,id)) AS window_rows,
    (SELECT ${eventJson} FROM history WHERE recorded_at<bounds.from_at ORDER BY recorded_at DESC,id DESC LIMIT 1) AS carry_row,
    (SELECT MIN(recorded_at) FROM history) AS first_at
    FROM person CROSS JOIN bounds`).bind(id,before).first();
  if(!person)return json({error:'현재 명단에 없는 회원입니다.'},404);
  const from=person.from_at,to=person.to_at;
  const rows=JSON.parse(person.window_rows||'[]'),carry=person.carry_row?point(JSON.parse(person.carry_row)):null;
  const points=rows.map(point);
  return json({person:{id,type,name:person.name,points:person.points,seed:seedForRank(person.rank),...(type==='member'?{rank:person.rank}:{projected_rank:person.rank})},range:{from,to},points,carry,hasOlder:Boolean(carry),nextBefore:from,recordedFrom:person.first_at||null});
}
