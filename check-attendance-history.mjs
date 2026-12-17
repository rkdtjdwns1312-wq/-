import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { pathToFileURL } from 'node:url';
import { attendanceKind,ghostMemberTiming,monthsBefore,readAttendanceHistories,recentRegularAttendance } from './dist/server/attendance-history.js';

function database(){
  const sqlite=new DatabaseSync(':memory:');
  sqlite.exec("CREATE TABLE people_changes(person_type TEXT,person_id TEXT,before_name TEXT,after_name TEXT); CREATE TABLE board_posts(id TEXT PRIMARY KEY,kind TEXT,payload TEXT,created_at TEXT); CREATE TABLE manual_attendance(attendance_date TEXT,person_name TEXT); CREATE TABLE ranking_members(member_id TEXT,promoted_guest_id TEXT); CREATE TABLE guests(guest_id TEXT,demoted_member_id TEXT);");
  const DB={prepare(sql){let params=[];const statement=sqlite.prepare(sql);return {bind(...values){params=values;return this;},async all(){return {results:statement.all(...params)};}};}};
  return {sqlite,DB};
}
const game=(names,ids,date,played=names,absent=[])=>({title:'테스트 대진',scheduleDate:date,names,participantIds:ids,schedule:[{g:[played]}],absent});

export async function runAttendanceHistoryChecks(){
  assert.equal(monthsBefore('2026-11-16',3),'2026-08-16');assert.equal(monthsBefore('2026-05-31',3),'2026-02-28','month-end cutoff clamps to the target month');
  assert.equal(recentRegularAttendance([{date:'2026-08-15',kind:'regular'},{date:'2026-08-16',kind:'regular'},{date:'2026-11-16',kind:'regular'},{date:'2026-11-17',kind:'regular'},{date:'2026-10-01',kind:'flash'}],'2026-11-16'),2,'three-month window includes both boundaries and excludes prior, future, and flash dates');
  const sourceDate='2026-09-10',regular=date=>({date,kind:'regular'});
  const entries=[regular('2026-08-31'),regular('2026-12-12'),regular('2026-08-30'),{date:'2026-11-30',kind:'flash'}];
  assert.deepEqual(ghostMemberTiming(entries,'2026-11-30',sourceDate),{ghost_since:'2026-12-01',ghost_days:null},'month end clamps and attendance counts through the final day');
  assert.deepEqual(ghostMemberTiming(entries,'2026-12-01',sourceDate),{ghost_since:'2026-12-01',ghost_days:0});
  assert.deepEqual(ghostMemberTiming(entries,'2026-12-11',sourceDate),{ghost_since:'2026-12-01',ghost_days:10},'days start from the latest past regular meeting, excluding flash and future dates');
  assert.deepEqual(ghostMemberTiming([regular('2023-11-30')],'2024-03-01',sourceDate),{ghost_since:'2024-03-01',ghost_days:0},'three months after November 30 clamps to leap day');
  assert.deepEqual(ghostMemberTiming([regular('2024-02-29')],'2024-05-31',sourceDate),{ghost_since:'2024-06-01',ghost_days:null},'the existing window still includes leap-day attendance at the end of May');
  assert.deepEqual(ghostMemberTiming([regular('2026-02-28')],'2026-06-01',sourceDate),{ghost_since:'2026-06-01',ghost_days:0},'the first day after the existing window excludes a February month-end is D+0');
  assert.deepEqual(ghostMemberTiming([regular('0099-11-30')],'0100-03-01',sourceDate),{ghost_since:'0100-03-01',ghost_days:0},'ISO calendar math preserves zero-padded years');
  assert.deepEqual(ghostMemberTiming([regular('2026-10-15')],'2027-01-17',sourceDate),{ghost_since:'2027-01-16',ghost_days:1},'month shifting crosses the year boundary');
  assert.deepEqual(ghostMemberTiming([],'2026-12-10',sourceDate),{ghost_since:'2026-12-11',ghost_days:null},'fallback is still in the window on December 10');
  assert.deepEqual(ghostMemberTiming([regular('2026-12-22'),{date:'2026-12-09',kind:'flash'}],'2026-12-11',sourceDate),{ghost_since:'2026-12-11',ghost_days:0},'no past regular attendance falls back to the ranking source date');
  const {sqlite,DB}=database(),members=[
    {member_id:'member-a',name:'하나',promoted_guest_id:null},
    {member_id:'member-b',name:'둘',promoted_guest_id:null},
    {member_id:'member-c',name:'새이름',promoted_guest_id:null},
    {member_id:'member-d',name:'승격회원',promoted_guest_id:'guest-promoted'},
    {member_id:'member-e',name:'재승격회원',promoted_guest_id:'guest-roundtrip'}
  ];
  const insertMember=sqlite.prepare('INSERT INTO ranking_members VALUES(?,?)');for(const member of members)insertMember.run(member.member_id,member.promoted_guest_id);
  insertMember.run('member-former',null);sqlite.prepare('INSERT INTO guests VALUES(?,?)').run('guest-former','member-former');
  sqlite.prepare('INSERT INTO guests VALUES(?,?)').run('guest-roundtrip','member-before-demotion');
  const change=sqlite.prepare('INSERT INTO people_changes VALUES(?,?,?,?)');
  change.run('member','member-c','옛이름','새이름');change.run('guest','guest-promoted','승격전','승격회원');
  change.run('member','member-a','겹친이름','하나');change.run('member','member-b','겹친이름','둘');
  change.run('member','member-former','둘','이전둘');
  const insert=sqlite.prepare("INSERT INTO board_posts VALUES(?, 'schedule', ?, ?)");
  const add=(id,payload,created='2026-10-01T04:00:00.000Z')=>insert.run(id,JSON.stringify(payload),created);
  add('direct',game(['하나','둘','게스트','대기만'],['member-a','member-b','guest-x','member-c'],'2026-10-01',['하나','둘','게스트'],['둘']));
  add('same-day',game(['하나'],['member-a'],'2026-10-01'));
  add('aliases',game(['옛이름','승격전','겹친이름','대기만'],[], '2026-10-02',['옛이름','승격전','겹친이름']));
  add('promoted-id',game(['승격회원'],['guest-promoted'],'2026-10-03'));
  add('roundtrip-id',game(['재승격회원'],['member-before-demotion'],'2026-10-08'));
  add('another-day',game(['하나'],['member-a'],'2026-10-04'));
  add('unknown-day',{title:'날짜 없는 대진',names:['하나'],participantIds:['member-a'],schedule:[{g:[['하나']]}]},'2026-10-05T04:00:00.000Z');
  add('legacy-day',{title:'10월 6일 화요일 정모',names:['둘'],participantIds:['member-b'],schedule:[{g:[['둘']]}]},'2026-10-06T04:00:00.000Z');
  add('legacy-name-collision',game(['둘'],[],'2026-10-09'));
  add('saturday-flash',{...game(['하나'],['member-a'],'2026-11-14'),meetingType:'벙개'});
  add('sunday-regular',{...game(['둘'],['member-b'],'2026-11-15'),meetingType:'정모'});
  const manual=sqlite.prepare('INSERT INTO manual_attendance VALUES(?,?)');manual.run('2026-10-01','하나');manual.run('2026-10-07','하나');manual.run('2026-10-07','옛이름');manual.run('2026-10-07','승격전');manual.run('2026-10-07','게스트');manual.run('2026-10-07','겹친이름');manual.run('2026-11-14','옛이름');
  try{
    const result=await readAttendanceHistories(DB,members);
    assert.deepEqual(result.get('member-a'),['2026-10-01','2026-10-04','2026-10-07','2026-11-14'],'manual and schedule attendance are unioned once per day');
    assert.deepEqual(result.get('member-b'),['2026-10-06','2026-11-15'],'absent member is excluded and legacy title date is resolved');
    assert.deepEqual(result.get('member-c'),['2026-10-02','2026-10-07','2026-11-14'],'unique historical member name links manual attendance too');
    assert.deepEqual(result.get('member-d'),['2026-10-02','2026-10-03','2026-10-07'],'promoted guest history links schedules and manual attendance');
    assert.deepEqual(result.get('member-e'),['2026-10-08'],'member to guest to member history keeps the original member attendance ID');
    assert.equal(result.kinds.get('member-a').get('2026-11-14'),'flash','a Saturday draw explicitly marked flash remains flash attendance');
    assert.equal(result.kinds.get('member-c').get('2026-11-14'),'flash','manual attendance on that day inherits the saved flash meeting type');
    assert.equal(result.kinds.get('member-b').get('2026-11-15'),'regular','an explicitly regular meeting remains regular even on Sunday');
    assert.equal(attendanceKind('2026-11-14','벙개'),'flash');assert.equal(attendanceKind('2026-11-14'),'regular','legacy dates still use the weekday fallback');
  }finally{sqlite.close();}
  console.log('PASS: cumulative attendance and ghost-member elapsed days follow the attendance history and calendar boundaries.');
}

if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href)await runAttendanceHistoryChecks();
