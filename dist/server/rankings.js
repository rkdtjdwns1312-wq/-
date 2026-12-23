// Retain the original point policy for historical settlement repair only.
const seedBands=[['S',150],['A+',120],['A',100],['B+',90],['B',80],['C+',70],['C',60],['D+',50],['D',40],['E+',30],['E',20],['E-',0]];
const rankGrades=['S','A+','A','B+','B','C+','C','D+','D','E+','E'];
export function seedForPoints(points){return seedBands.find(([,minimum])=>points>=minimum)?.[0]||'E-';}
export function seedForRank(rank){
  if(!Number.isInteger(rank)||rank<1)return 'E';
  return rank===1?'S':rank<=50?rankGrades[Math.ceil(rank/5)]:'E';
}
export function guestRank(points,members){return 1+members.filter(row=>row.points>=points).length;}
export function guestGrade(points,members){const projected_rank=guestRank(points,members);return {projected_rank,seed:seedForRank(projected_rank)};}
export async function currentGrade(db,type,id,points){
  if(type==='member'){const row=await db.prepare('SELECT rank FROM ranking_members WHERE member_id=? AND hidden=0').bind(id).first();return {rank:row?.rank,seed:seedForRank(row?.rank)};}
  return guestGrade(points,(await db.prepare('SELECT points FROM ranking_members WHERE hidden=0').all()).results);
}
export function orderRankingRows(rows){
  return [...rows].sort((a,b)=>b.points-a.points||(a.points===20&&b.points===20?(Number(Boolean(a.floor_protected_at))-Number(Boolean(b.floor_protected_at))||String(a.floor_protected_at||'').localeCompare(String(b.floor_protected_at||''))):0)||a.rank-b.rank||a.name.localeCompare(b.name,'ko')).map((row,index)=>({...row,rank:index+1,seed:seedForRank(index+1)}));
}
