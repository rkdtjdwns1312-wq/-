// Serialized into the page: keep this factory self-contained.
export function createLedgerView({app,api,esc,EDITOR,isCurrent,setDirty,setSaving,message,createLedgerLists,createShuttleInventory}){
  let data=null,draft=null,busy=false,pending=null,token=0,readId=0,mode='ledger',selectedMonth='',blurToAction=false;
  const $=id=>app.querySelector('#'+id);
  const money=value=>Number(value).toLocaleString('ko-KR')+'원';
  const allEntries=value=>[...value.entries,...(value.linkedEntries||[])];
  const ordered=entries=>entries.map((e,i)=>({...e,index:i})).sort((a,b)=>a.date.localeCompare(b.date)||a.index-b.index);
  const todayInKorea=()=>new Date(Date.now()+9*3600000).toISOString().slice(0,10);
  const calendarDate=value=>{
    if(typeof value!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(value)||value.startsWith('0000'))return false;
    const time=Date.parse(value+'T00:00:00.000Z');
    return Number.isFinite(time)&&new Date(time).toISOString().slice(0,10)===value;
  };
  const monthOf=date=>calendarDate(date)?date.slice(0,7):'';
  const months=Array.from({length:12},(_,i)=>String(i+1).padStart(2,'0'));
  const current=()=>mode==='ledger'&&isCurrent(token);
  const returnToLedger=async()=>{const mine=token,request=open(mine),read=readId;try{await request;}catch(e){if(current()&&token===mine&&read===readId&&!e.memberOnly){app.innerHTML='<p class="login-error">'+esc(e.message||'장부를 불러오지 못했습니다.')+'</p><button id="ledgerRetry">다시 시도</button>';$('ledgerRetry').onclick=returnToLedger;}}};
  const lists=typeof createLedgerLists==='function'?createLedgerLists({app,api,esc,EDITOR,isCurrent:key=>mode==='list'&&isCurrent(key),setDirty,setSaving,message,onBack:returnToLedger}):null;
  const inventory=typeof createShuttleInventory==='function'?createShuttleInventory({app,api,esc,EDITOR,isCurrent:key=>mode==='inventory'&&isCurrent(key),setDirty,setSaving,message,onBack:returnToLedger}):null;
  async function openList(kind){
    if(!lists||busy||!current()||draft&&!confirm('장부의 저장하지 않은 편집 내용을 취소하고 명단을 열까요?'))return;
    readId++;mode='list';draft=null;pending=null;setDirty(false);await lists.open(kind,token);
  }
  async function openInventory(){
    if(!inventory||busy||!current()||draft&&!confirm('장부의 저장하지 않은 편집 내용을 취소하고 콕 재고 관리를 열까요?'))return;
    readId++;mode='inventory';draft=null;pending=null;setDirty(false);await inventory.open(token);
  }
  const changed=()=>{pending=null;setDirty(true);};
  function memoButton(e,editing){return e.note||editing?'<button type="button" data-memo="'+esc(e.id)+'" aria-label="'+esc(e.description||'거래')+' '+(e.note?'메모보기':'메모 작성')+'">'+(e.note?'메모보기':'메모 작성')+'</button>':'—';}
  function openMemo(id){
    if(busy||!current())return;
    const entry=(draft||data).entries.find(e=>e.id===id);if(!entry)return;
    const editing=Boolean(EDITOR&&draft),box=$('ledgerMemo');
    box.innerHTML='<div class="ledger-heading"><h2 id="ledgerMemoTitle">'+(editing?'메모 작성':'메모보기')+'</h2><button type="button" id="ledgerMemoClose" aria-label="메모 닫기">닫기</button></div><p class="muted">'+esc(entry.date)+' · '+esc(entry.description||'거래')+'</p>'+(editing?'<label for="ledgerMemoText">메모 내용 (최대 5,000자)</label><textarea id="ledgerMemoText" maxlength="5000" rows="12">'+esc(entry.note)+'</textarea><p class="muted">적용한 뒤 장부의 저장 버튼을 눌러야 다른 회원에게 반영됩니다.</p><button type="button" class="primary" id="ledgerMemoApply">적용</button>':'<div class="ledger-note-paper">'+esc(entry.note)+'</div>');
    const canClose=()=>!editing||box.querySelector('#ledgerMemoText').value===entry.note||confirm('적용하지 않은 메모를 닫을까요?');
    box.querySelector('#ledgerMemoClose').onclick=()=>{if(canClose())box.close();};
    box.oncancel=e=>{if(!canClose())e.preventDefault();};
    if(editing)box.querySelector('#ledgerMemoText').oninput=()=>setDirty(true);
    if(editing)box.querySelector('#ledgerMemoApply').onclick=()=>{entry.note=box.querySelector('#ledgerMemoText').value;changed();box.close();render();};
    box.showModal();box.querySelector(editing?'#ledgerMemoText':'#ledgerMemoClose').focus();
  }
  function monthSnapshot(value){
    let opening=Number(value.openingBalance||0),income=0,expense=0;
    const rows=[];
    for(const entry of ordered(allEntries(value))){
      const month=monthOf(entry.date);
      if(!month){
        if(entry.editMonth===selectedMonth)rows.push({...entry,balance:null});
        continue;
      }
      const received=Number(entry.income||0),spent=Number(entry.expense||0);
      if(month<selectedMonth)opening+=received-spent;
      if(month===selectedMonth){
        income+=received;expense+=spent;
        rows.push({...entry,balance:opening+income-expense});
      }
    }
    return {opening,income,expense,balance:opening+income-expense,rows};
  }
  function periodPicker(value){
    const year=selectedMonth.slice(0,4),month=selectedMonth.slice(5);
    const years=new Set([year,todayInKorea().slice(0,4)]);
    for(const entry of allEntries(value)){
      const period=monthOf(entry.date)||entry.editMonth;
      if(period)years.add(period.slice(0,4));
    }
    const group=(label,field,options,active,suffix)=>'<div class="ledger-period-group" role="group" aria-label="'+label+' 선택">'+options.map(option=>'<button type="button" data-ledger-'+field+'="'+option+'" aria-pressed="'+(option===active)+'">'+Number(option)+suffix+'</button>').join('')+'</div>';
    return '<div class="ledger-period">'+group('연도','year',[...years].sort().reverse(),year,'년')+group('월','month',months,month,'월')+'</div>';
  }
  function summary(s){return '<div class="ledger-summary"><div>월 시작 잔액<strong>'+money(s.opening)+'</strong></div><div>월 수입<strong class="ledger-income">'+money(s.income)+'</strong></div><div>월 지출<strong class="ledger-expense">'+money(s.expense)+'</strong></div><div>월말 누계<strong>'+money(s.balance)+'</strong></div></div>';}
  function error(text){const el=$('ledgerError');if(el){el.textContent=text;el.focus();}}
  function render(){
    if(!current()||!data)return;
    const editing=Boolean(draft),value=draft||data;
    const snapshot=monthSnapshot(value);
    const rows=snapshot.rows.map((e,visibleIndex)=>{
      const balance=e.balance===null?'—':money(e.balance);
      const linked=e.sourceKind==='dues'||e.sourceKind==='prepaid'||e.sourceKind==='sponsors';
      if(!editing||linked)return '<tr><td>'+esc(e.date)+'</td><td>'+esc(e.description)+(linked?' <small class="ledger-linked">자동연동</small>':'')+'</td><td class="ledger-income">'+(e.income?money(e.income):'—')+'</td><td class="ledger-expense">'+(e.expense?money(e.expense):'—')+'</td><td data-balance-id="'+esc(e.id)+'">'+balance+'</td><td>'+memoButton(e,false)+'</td>'+(editing?'<td><button type="button" data-linked-list="'+esc(e.sourceKind)+'">명단에서 수정</button></td>':'')+'</tr>';
      const input=(field,type,label,max='')=>'<input aria-label="'+(visibleIndex+1)+'행 '+label+'" data-id="'+esc(e.id)+'" data-field="'+field+'" type="'+type+'" '+max+' value="'+esc(e[field])+'">';
      return '<tr>'+['date','description','income','expense'].map((field,i)=>'<td>'+input(field,i===0?'date':i>1?'number':'text',['날짜','항목','수입','지출'][i],i===1?'maxlength="120"':i>1?'min="0" max="1000000000000" step="1" inputmode="numeric"':'required')+'</td>').join('')+'<td data-balance-id="'+esc(e.id)+'">'+balance+'</td><td>'+memoButton(e,true)+'</td><td><button type="button" data-delete="'+esc(e.id)+'" aria-label="'+(visibleIndex+1)+'행 삭제">삭제</button></td></tr>';
    }).join('');
    const actions='<button type="button" id="ledgerDues">회비납부자 명단</button><button type="button" id="ledgerPrepaid">선납자명단</button><button type="button" id="ledgerSponsors">찬조명단</button><button type="button" id="ledgerInventory">콕 재고 관리</button>'+(editing?'<button type="button" id="ledgerCancel">취소</button><button type="button" id="ledgerSave" class="primary">저장</button>':(EDITOR?'<button type="button" id="ledgerEdit">편집</button>':'')+'<button type="button" id="ledgerRefresh">새로고침</button>');
    const editHint=editing?'<label class="ledger-opening">장부 시작 잔액<input id="ledgerOpening" type="number" step="1" min="-1000000000000" max="1000000000000" value="'+esc(value.openingBalance)+'"></label><p class="muted">한 행에 수입 또는 지출 중 하나만 입력하세요. 날짜순으로 누계가 자동 계산되며, 같은 날짜는 입력 순서를 따릅니다. 삭제도 저장을 눌러야 반영됩니다.</p>':'';
    app.innerHTML='<a class="crumb home-return" href="#home">홈으로 가기</a><section class="panel ledger"><div class="ledger-heading"><h1>회계장부</h1><div class="ledger-actions">'+actions+'</div></div>'
      +'<p class="muted">회비납부·선납·찬조 명단의 금액은 수입과 누계에 자동 반영됩니다. 자동연동 항목은 각 명단에서 수정·삭제하며 장부에 다시 입력하지 마세요. 금액 단위: 원</p>'
      +(EDITOR?'':'<p class="muted">회원은 조회만 가능합니다.</p>')+periodPicker(value)+'<div id="ledgerSummary">'+summary(snapshot)+'</div>'+editHint
      +'<p id="ledgerError" class="login-error" role="alert" tabindex="-1"></p><div class="ledger-scroll" tabindex="0" role="region" aria-label="회계장부 표 — 작은 화면에서는 좌우로 이동"><table class="ledger-table"><thead><tr>'+['날짜','항목','수입','지출','누계','메모',...(editing?['관리']:[])].map(h=>'<th scope="col">'+h+'</th>').join('')+'</tr></thead><tbody>'+rows+'</tbody></table></div>'
      +(!snapshot.rows.length?'<p class="empty">선택한 월에 등록된 거래가 없습니다.</p>':'')+(editing?'<button type="button" id="ledgerAdd">+ 거래 추가</button>':'')
      +'<p class="muted">'+(data.updatedAt?'마지막 저장: '+esc(new Date(data.updatedAt).toLocaleString('ko-KR',{timeZone:'Asia/Seoul'})):'수입에는 저장된 회비납부·선납·찬조 명단이 포함됩니다. 운영진은 필요 시 시작 잔액과 별도 거래를 입력해주세요.')+'</p><dialog id="ledgerMemo" class="ledger-memo" aria-labelledby="ledgerMemoTitle"></dialog></section>';
    app.onpointerdown=event=>{blurToAction=Boolean(event.target.closest?.('button,a,[role="button"]'));};
    for(const part of ['year','month']){
      const attribute='data-ledger-'+part;
      app.querySelectorAll('['+attribute+']').forEach(el=>el.onclick=()=>{
        if(busy)return;
        const option=el.dataset[part==='year'?'ledgerYear':'ledgerMonth'];
        selectedMonth=part==='year'?option+selectedMonth.slice(4):selectedMonth.slice(0,5)+option;
        render();app.querySelector('['+attribute+'="'+option+'"]').focus();
      });
    }
    app.querySelectorAll('[data-memo]').forEach(el=>el.onclick=()=>openMemo(el.dataset.memo));
    app.querySelectorAll('[data-linked-list]').forEach(el=>el.onclick=()=>openList(el.dataset.linkedList));
    $('ledgerDues').onclick=()=>openList('dues');$('ledgerPrepaid').onclick=()=>openList('prepaid');$('ledgerSponsors').onclick=()=>openList('sponsors');$('ledgerInventory').onclick=openInventory;
    if(editing){
      $('ledgerCancel').onclick=()=>{if(busy)return;if(!confirm('편집 내용을 취소할까요?'))return;draft=null;pending=null;setDirty(false);render();};
      $('ledgerSave').onclick=save;
      $('ledgerAdd').onclick=()=>{
        if(busy)return;
        if(draft.entries.length>=500){error('장부는 최대 500행까지 입력할 수 있습니다.');return;}
        const today=todayInKorea(),id=crypto.randomUUID();
        const date=monthOf(today)===selectedMonth?today:selectedMonth+'-01';
        draft.entries.push({id,date,description:'',income:0,expense:0,note:'',editMonth:selectedMonth});
        changed();render();
        Array.from(app.querySelectorAll('[data-field="description"]')).find(el=>el.dataset.id===id)?.focus();
      };
      $('ledgerOpening').oninput=e=>{draft.openingBalance=e.target.value;changed();updateTotals();};
      app.querySelectorAll('[data-field]').forEach(el=>el.oninput=()=>{
        const entry=draft.entries.find(e=>e.id===el.dataset.id);if(!entry)return;
        entry[el.dataset.field]=el.value;
        // Retain an editable row in its last valid month while its date is cleared.
        if(el.dataset.field==='date')entry.editMonth=monthOf(el.value)||entry.editMonth;
        changed();updateTotals();
      });
      app.querySelectorAll('[data-field="date"]').forEach(el=>{
        el.onfocus=()=>{blurToAction=false;};
        el.onblur=event=>{
        // Do not replace a button between mousedown and click. Some touch
        // browsers provide no relatedTarget, so remember the pointer target.
        const action=Boolean(event.relatedTarget?.closest?.('button,a,[role="button"]'))||(!event.relatedTarget&&blurToAction);
        blurToAction=false;
        if(action)return;
        const previousMonth=selectedMonth,id=el.dataset.id;
        const nextFocus=event.relatedTarget?.dataset?{id:event.relatedTarget.dataset.id,field:event.relatedTarget.dataset.field}:null;
        // Date inputs can emit intermediate values while their year/month/day
        // segments are still being typed. Wait until the blur/click sequence is
        // complete so a partial year never replaces the input or its value.
        setTimeout(()=>{
          if(busy||!current()||!draft||selectedMonth!==previousMonth)return;
          const entry=draft.entries.find(row=>row.id===id),next=monthOf(entry?.date);
          if(!next||next===selectedMonth)return;
          selectedMonth=next;render();
          if(nextFocus?.id&&nextFocus.field)Array.from(app.querySelectorAll('[data-field="'+nextFocus.field+'"]')).find(input=>input.dataset.id===nextFocus.id)?.focus();
        },0);
        };
      });
      app.querySelectorAll('[data-delete]').forEach(el=>el.onclick=()=>{if(busy||!confirm('이 행을 삭제할까요? 저장 전에는 취소할 수 있습니다.'))return;draft.entries=draft.entries.filter(e=>e.id!==el.dataset.delete);changed();render();});
    }else{
      if(EDITOR)$('ledgerEdit').onclick=()=>{
        draft=structuredClone(data);
        for(const entry of draft.entries)entry.editMonth=monthOf(entry.date);
        pending=null;render();
      };
      $('ledgerRefresh').onclick=async()=>{const previous=data,mine=token;try{await open(mine);}catch(e){if(current()&&token===mine&&!e.memberOnly){data=previous;render();error(e.message||'장부를 불러오지 못했습니다. 다시 시도해주세요.');}}};
    }
  }
  function updateTotals(){
    if(!current()||!draft)return;
    const snapshot=monthSnapshot(draft);
    $('ledgerSummary').innerHTML=summary(snapshot);
    // Keep focused inputs stable while dates and amounts change.
    const balances=new Map(snapshot.rows.map(entry=>[entry.id,entry.balance]));
    for(const cell of app.querySelectorAll('[data-balance-id]')){
      const balance=balances.get(cell.dataset.balanceId);
      cell.textContent=balance==null?'—':money(balance);
    }
  }
  async function open(nextToken){
    if(!selectedMonth||nextToken!==token)selectedMonth=monthOf(todayInKorea());
    mode='ledger';token=nextToken;draft=null;pending=null;data=null;setDirty(false);
    const mine=nextToken,read=++readId;app.innerHTML='<p class="empty">회계장부를 불러오는 중…</p>';
    const response=await api('/api/ledger');if(!current()||token!==mine||read!==readId)return;data=response.data;render();
  }
  async function save(){
    if(busy||!EDITOR||!draft||!current())return;
    const payload={openingBalance:Number(draft.openingBalance),entries:draft.entries.map(e=>({id:e.id,date:e.date,description:e.description.trim(),income:Number(e.income),expense:Number(e.expense),note:e.note.trim()}))};
    const invalidIndex=payload.entries.findIndex(e=>!monthOf(e.date)||!e.description||e.description.length>120||/[\u0000-\u001f\u007f-\u009f]/.test(e.description)||e.note.length>5000||/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f]/.test(e.note)||![e.income,e.expense].every(n=>Number.isSafeInteger(n)&&n>=0&&n<=1e12)||(e.income>0)===(e.expense>0));
    if(!Number.isSafeInteger(payload.openingBalance)||Math.abs(payload.openingBalance)>1e12||invalidIndex!==-1){
      if(invalidIndex!==-1&&draft.entries[invalidIndex].editMonth!==selectedMonth){
        selectedMonth=draft.entries[invalidIndex].editMonth;render();
      }
      error('시작 잔액·날짜·항목을 확인하고, 각 행의 수입 또는 지출 중 한 곳에만 1원 이상의 정수를 입력해주세요.');return;
    }
    if(!pending)pending={...payload,version:data.version,operation:crypto.randomUUID()};
    const mine=token;busy=true;setSaving(true);app.querySelectorAll('button,input').forEach(el=>el.disabled=true);
    try{const response=await api('/api/ledger',{method:'PUT',headers:{'content-type':'application/json'},body:JSON.stringify(pending)});if(!isCurrent(mine))return;data=response.data;draft=null;pending=null;setDirty(false);render();message('회계장부를 저장했습니다.');}
    catch(e){if(!isCurrent(mine)||e.memberOnly)return;error(e.status===409?'다른 운영진이 먼저 수정했거나 이미 저장되었습니다. 입력 내용을 별도로 보관한 뒤 취소하고 새로고침해주세요.':(e.message||'저장하지 못했습니다. 입력은 유지됩니다. 저장을 다시 눌러주세요.'));}
    finally{busy=false;setSaving(false);if(isCurrent(mine))app.querySelectorAll('button,input').forEach(el=>el.disabled=false);}
  }
  return {open};
}
