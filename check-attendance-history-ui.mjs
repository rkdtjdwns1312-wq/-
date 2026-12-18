import assert from 'node:assert/strict';
import { pathToFileURL } from 'node:url';
import { client } from './dist/server/boards-client.js';

function attendanceFixture(source,ranking){
  const nodes=new Map();
  const node=id=>{
    if(!nodes.has(id))nodes.set(id,{dataset:{},setAttribute(name,value){this[name]=value;}});
    return nodes.get(id);
  };
  const buttons=ranking.map(row=>{
    const button=node(row.member_id);
    button.dataset.memberId=row.member_id;
    return button;
  });
  const tabs=['regular','flash'].map(kind=>{
    const button=node(kind);
    button.dataset.attendanceKind=kind;
    return button;
  });
  node('seedList').querySelectorAll=()=>buttons;
  const dialog={querySelectorAll:()=>tabs,showModal(){this.open=true;},close(){this.open=false;}};
  const start=source.indexOf('const attendanceDates='),end=source.indexOf('function manageButtons',start);
  assert.ok(start>=0&&end>start,'attendance helpers are included in the browser script');
  const makeAttendance=new Function('ranking','rankingData','$','dialog','esc',
    "let attendanceYear='';\n"+source.slice(start,end)+'return {attendanceButton,attendanceYearPicker,setAttendanceYear,showAttendanceHistory};'
  );
  const controls=makeAttendance(ranking,{today:'2029-01-01'},node,dialog,String);
  return {node,buttons,tabs,dialog,...controls};
}

export async function runAttendanceHistoryUIChecks(){
  const source=client.toString();
  assert.match(source,/<th>승<\/th><th>패<\/th><th scope="col"><span class="attendance-column-heading">누적출석 '\+attendanceYearPicker\('seedAttendanceYear'\)/,'year control sits next to the attendance heading');
  assert.ok(source.includes('picker.onchange=()=>setAttendanceYear(picker.value)'),'the ranking control updates the attendance year');
  assert.ok(source.includes('regular_attendance_3m')&&source.includes('ghost-member-badge'),'members with zero regular attendance in the recent window receive the ghost badge');
  assert.ok(source.includes('||isExcellent(row.name))return'),'excellent members are excluded from ghost-member labeling');
  assert.ok(source.includes('Number.isSafeInteger(days)&&days>=0')&&source.includes("' D+'+days"),'ghost badges render validated elapsed days, including D+0');

  const first={
    member_id:'member-1',name:'콕끼리',cumulative_attendance:5,
    attendance_dates:['2026-12-30','2027-01-02','2026-12-23','2027-01-03','2026-12-31'],
    attendance_entries:[{date:'2026-12-30',kind:'flash'},{date:'2027-01-03',kind:'regular'}]
  };
  const second={member_id:'member-2',name:'테스터',cumulative_attendance:9,attendance_dates:['2025-06-04','2027-02-01']};
  const ui=attendanceFixture(source,[first,second]);
  const header=()=>ui.attendanceYearPicker('seedAttendanceYear');
  const list=()=>ui.node('attendanceDateList').innerHTML;
  const dates=()=>[...list().matchAll(/datetime="([^"]+)"/g)].map(match=>match[1]);
  const counts=()=>ui.buttons.map(button=>button.textContent);
  const kindCounts=()=>ui.tabs.map(button=>button.textContent);
  assert.match(header(),/<select id="seedAttendanceYear" aria-label="누적출석 연도">/);
  assert.match(header(),/<option value="" selected>전체<\/option>/);
  assert.deepEqual([...header().matchAll(/<option value="([^"]+)"/g)].map(match=>match[1]),['2025','2026','2027','2028','2029']);
  assert.match(ui.attendanceButton(second),/class="attendance-history-open" data-member-id="member-2" aria-label="테스터 누적출석 9회 날짜 보기">9회/);

  ui.setAttendanceYear('2026');
  assert.deepEqual(counts(),['3회','0회']);
  assert.match(header(),/<option value="2026" selected>/,'rerendered headers retain the year');
  ui.showAttendanceHistory(first);
  assert.equal(ui.dialog.open,true);
  assert.match(ui.dialog.innerHTML,/대진 편성 또는 운영진 확인 날짜 기준/);
  assert.match(ui.dialog.innerHTML,/<select id="historyAttendanceYear" aria-label="누적출석 연도">.*<option value="2026" selected>/);
  assert.equal(ui.node('attendanceHistoryTotal').textContent,'3회');
  assert.deepEqual(kindCounts(),['정모 1회','벙개 2회']);
  assert.deepEqual(dates(),['2026-12-23'],'Wednesday defaults to a regular meeting');
  ui.tabs[1].onclick();
  assert.deepEqual(dates(),['2026-12-31','2026-12-30'],'explicit flash overrides Wednesday, with newest date first');

  const modalPicker=ui.node('historyAttendanceYear');
  modalPicker.value='2027';
  modalPicker.onchange();
  assert.equal(ui.node('seedAttendanceYear').value,'2027','the modal changes the header selection too');
  assert.deepEqual(counts(),['2회','1회'],'year selection updates every visible member');
  assert.match(ui.buttons[0]['aria-label'],/2027년 누적출석 2회/);
  assert.equal(ui.node('attendanceHistoryTotal').textContent,'2회');
  assert.deepEqual(kindCounts(),['정모 2회','벙개 0회']);
  assert.equal(ui.tabs[1]['aria-pressed'],'true','switching year preserves the selected meeting kind');
  assert.match(list(),/확인된 벙개 참석 날짜가 없습니다/);
  ui.tabs[0].onclick();
  assert.deepEqual(dates(),['2027-01-03','2027-01-02'],'saved regular overrides Sunday and Saturday defaults to regular');

  modalPicker.value='2028';
  modalPicker.onchange();
  assert.deepEqual(counts(),['0회','0회']);
  assert.equal(ui.node('attendanceHistoryTotal').textContent,'0회');
  assert.deepEqual(kindCounts(),['정모 0회','벙개 0회']);
  assert.match(list(),/확인된 정모 참석 날짜가 없습니다/);
  assert.deepEqual(dates(),[]);

  modalPicker.value='';
  modalPicker.onchange();
  assert.equal(ui.node('seedAttendanceYear').value,'');
  assert.deepEqual(counts(),['5회','9회']);
  assert.equal(ui.node('attendanceHistoryTotal').textContent,'5회');
  assert.deepEqual(kindCounts(),['정모 3회','벙개 2회']);
  assert.deepEqual(dates(),['2027-01-03','2027-01-02','2026-12-23']);
  ui.node('closeAttendanceHistory').onclick();
  assert.equal(ui.dialog.open,false);
  console.log('PASS: seed ranking and attendance history share the year filter, totals, meeting kinds, and dates.');
}

if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href)await runAttendanceHistoryUIChecks();
