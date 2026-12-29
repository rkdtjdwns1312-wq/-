const json=(data,status=200)=>new Response(JSON.stringify(data),{status,headers:{'content-type':'application/json; charset=utf-8','cache-control':'no-store'}});
const blank=()=>({names:['','','',''],state:'waiting'});
const unpack=row=>{
  const data=row?JSON.parse(row.payload):{courts:[],queue:[]};
  // Backward-compatible reads preserve active games; registration is persisted on the next CAS write.
  const fallback=row?.updated_at||new Date().toISOString(),participants=[],seen=new Set();
  for(const person of Array.isArray(data.participants)?data.participants:[]){
    if(typeof person?.name!=='string'||!person.name||seen.has(person.name))continue;
    seen.add(person.name);participants.push({name:person.name,waitingSince:Number.isFinite(Date.parse(person.waitingSince))?person.waitingSince:fallback,...(person.resting===true?{resting:true}:{})});
  }
  for(const name of [...data.courts,...data.queue].flatMap(group=>group.names).filter(Boolean)){
    if(!seen.has(name)){seen.add(name);participants.push({name,waitingSince:fallback});}
  }
  return {...data,participants,isOpen:data.isOpen===true,version:row?.version||0,updatedAt:row?.updated_at||null};
};
const visible=(data,editor)=>({...((data.isOpen||editor)?data:{...data,courts:[],queue:[],participants:[]}),serverNow:new Date().toISOString()});
const inputNames=input=>Array.isArray(input.names)?input.names:typeof input.name==='string'?[input.name]:[];
const invalidNames=names=>!names.length||names.length>4||names.some(name=>typeof name!=='string'||!name.trim()||name.trim().length>40||/[\u0000-\u001f\u007f]/.test(name));
const nameError='이름은 줄바꿈 없이 1~40자로, 한 번에 4명까지 입력해주세요.';
const conflict=()=>json({error:'다른 사람이 먼저 변경했어요. 최신 코트를 확인한 뒤 다시 입력해주세요.',conflict:true},409);

// This endpoint never reads or writes scoring, attendance or settlement tables.
export async function liveCourts(request,env){
  if(!['GET','POST'].includes(request.method))return json({error:'허용되지 않은 요청입니다.'},405);
  if(!env.DB)return json({error:'현재 코트를 불러오지 못했습니다. 잠시 후 다시 시도해주세요.'},503);
  const editor=Boolean(env.EDITOR_KEY&&request.headers.get('x-kokkiri-editor')===env.EDITOR_KEY);
  try{
    if(request.method==='GET')return json({data:visible(unpack(await env.DB.prepare('SELECT * FROM live_courts WHERE id=1').first()),editor)});
    const raw=await request.text();if(raw.length>2000)return json({error:'입력 내용이 너무 큽니다.'},413);
    let input;try{input=JSON.parse(raw);}catch{return json({error:'입력 내용을 확인해주세요.'},400);}
    if(!input||!Number.isInteger(input.version)||input.version<0||!['create','open','close','register','join','leave','cancel','end','rest','resume','depart'].includes(input.action))return json({error:'입력 내용을 확인해주세요.'},400);
    if(['create','open','close'].includes(input.action)&&!editor)return json({error:'코트 생성과 실시간대진 열기·종료는 운영진만 할 수 있습니다.'},403);
    const row=await env.DB.prepare('SELECT * FROM live_courts WHERE id=1').first(),current=unpack(row);
    if(input.version!==current.version)return conflict();
    let courts=current.courts,queue=current.queue,isOpen=current.isOpen,participants=current.participants;
    const at=new Date().toISOString();
    const resetWaiting=names=>{for(const person of participants)if(names.includes(person.name))person.waitingSince=at;};
    if(input.action==='open'||input.action==='close'){
      isOpen=input.action==='open';
      if(isOpen&&input.count!==undefined&&(!Number.isInteger(input.count)||input.count<1||input.count>9))return json({error:'코트 수는 1~9개로 선택해주세요.'},400);
      // Closing ends this disposable session, including old closed sessions
      // that retained data. Keep version CAS below so stale clients cannot undo it.
      if(current.isOpen===isOpen&&(isOpen||!courts.length&&!queue.length&&!participants.length))return json({data:visible(current,editor)});
      if(!isOpen){courts=[];queue=[];participants=[];}
      else if(input.count!==undefined){
        // New UI creates and opens a fresh session with one CAS write.
        // An already-open session returns above, never replacing active games.
        courts=Array.from({length:input.count},blank);queue=[];participants=[];
      }
    }else if(input.action==='create'){
      // Retain legacy API behavior for pages opened before the unified open dialog.
      if(!Number.isInteger(input.count)||input.count<1||input.count>20)return json({error:'코트 수는 1~20개로 입력해주세요.'},400);
      resetWaiting(courts.filter(c=>c.state==='playing').flatMap(c=>c.names));
      courts=Array.from({length:input.count},blank);
      queue=[];
    }else{
      if(!isOpen)return json({error:'실시간대진이 종료되어 입장하거나 변경할 수 없습니다. 운영진이 다시 열면 이용해주세요.',closed:true},409);
      if(input.action==='register'){
        const names=inputNames(input);
        if(invalidNames(names))return json({error:nameError},400);
        const clean=names.map(name=>name.trim());
        if(new Set(clean).size!==clean.length)return json({error:'같은 이름을 한 번에 두 번 등록할 수 없습니다.'},409);
        if(clean.some(name=>participants.some(p=>p.name===name)))return json({error:'이미 참가 명단에 등록된 이름입니다.'},409);
        if(participants.length+clean.length>500)return json({error:'참가 명단은 최대 500명까지 등록할 수 있습니다.'},409);
        participants.push(...clean.map(name=>({name,waitingSince:at})));
      }else if(['rest','resume','depart'].includes(input.action)){
        const name=typeof input.name==='string'?input.name.trim():'';
        if(!name||name.length>40||/[\u0000-\u001f\u007f]/.test(name))return json({error:'대기 회원 이름을 확인해주세요.'},400);
        const person=participants.find(item=>item.name===name);
        if(!person)return json({error:'대기 명단에서 회원을 찾지 못했습니다. 최신 화면을 확인해주세요.'},409);
        if(courts.some(court=>court.names.includes(name)&&(court.state==='playing'||court.names.every(Boolean))))return json({error:'진행 중인 경기는 종료 후 변경할 수 있습니다.'},409);
        if(input.action==='rest'&&person.resting||input.action==='resume'&&!person.resting)return json({error:'회원의 휴식 상태가 변경되었습니다. 최신 화면을 확인해주세요.'},409);
        if(input.action!=='resume'){
          for(const court of courts)if(court.state==='waiting')court.names=court.names.map(value=>value===name?'':value);
          queue=queue.map(group=>({...group,names:group.names.map(value=>value===name?'':value)})).filter(group=>group.names.some(Boolean));
        }
        if(input.action==='rest')person.resting=true;
        else if(input.action==='resume'){delete person.resting;person.waitingSince=at;}
        else participants=participants.filter(item=>item.name!==name);
      }else if(input.court==='queue'){
        if(!courts.length)return json({error:'운영진이 코트를 연 뒤 참가해주세요.'},400);
        if(input.action==='join'){
          const names=inputNames(input);
          if(invalidNames(names))return json({error:nameError},400);
          const clean=names.map(name=>name.trim());
          if(new Set(clean).size!==clean.length)return json({error:'같은 이름을 한 번에 두 번 등록할 수 없습니다.'},409);
          if(clean.some(name=>courts.some(c=>c.names.includes(name))))return json({error:'현재 게임중인 회원입니다. 등록할 수 없습니다.'},409);
          if(clean.some(name=>queue.some(g=>g.names.includes(name))))return json({error:'이미 다음 대진에 등록된 이름입니다.'},409);
          if(clean.some(name=>!participants.some(p=>p.name===name)))return json({error:'참가 명단에 먼저 등록한 회원만 선택할 수 있습니다.'},409);
          if(clean.some(name=>participants.some(p=>p.name===name&&p.resting)))return json({error:'휴식 중인 회원은 재개 후 대진에 등록해주세요.'},409);
          if(!queue.length&&courts.some(c=>c.state==='waiting'&&c.names.filter(name=>!name).length>=clean.length))return json({error:'빈자리가 있는 코트에 먼저 들어가주세요.'},409);
          let group;
          if(input.group!==undefined){if(!Number.isInteger(input.group)||!queue[input.group])return json({error:'대기중인 대진을 확인해주세요.'},400);group=queue[input.group];}
          else group=queue.find(g=>g.names.filter(name=>!name).length>=clean.length);
          if(!group){if(queue.length>=100)return json({error:'대기 인원이 많습니다. 잠시 후 다시 참가해주세요.'},409);group={names:['','','','']};queue.push(group);}
          if(input.slot!==undefined){
            if(clean.length!==1||!Number.isInteger(input.slot)||input.slot<0||input.slot>3||group.names[input.slot])return json({error:'선택한 빈자리를 확인해주세요.'},409);
            group.names[input.slot]=clean[0];
          }else{
            const slots=group.names.map((name,index)=>name?'':index).filter(index=>index!=='');
            if(slots.length<clean.length)return json({error:'선택한 대진에는 빈자리가 '+slots.length+'개 있습니다.'},409);
            clean.forEach((name,index)=>{group.names[slots[index]]=name;});
          }
        }else if(input.action==='leave'){
          if(!Number.isInteger(input.group)||!queue[input.group]||!Number.isInteger(input.slot)||input.slot<0||input.slot>3||!queue[input.group].names[input.slot])return json({error:'대기중인 이름을 확인해주세요.'},400);
          queue[input.group].names[input.slot]='';
          queue=queue.filter(g=>g.names.some(Boolean));
        }else if(input.action==='cancel'){
          if(!Number.isInteger(input.group)||!queue[input.group])return json({error:'대기중인 대진을 확인해주세요.'},400);
          queue.splice(input.group,1);
        }else return json({error:'대기 명단에서 사용할 수 없는 기능입니다.'},400);
      }else{
      if(!Number.isInteger(input.court)||!courts[input.court])return json({error:'코트를 먼저 생성하거나 최신 화면을 확인해주세요.'},400);
      const court=courts[input.court],full=()=>court.names.every(Boolean)&&new Set(court.names).size===4;
      if(input.action==='join'){
        const names=inputNames(input);
        if(invalidNames(names))return json({error:nameError},400);
        const clean=names.map(name=>name.trim());
        if(new Set(clean).size!==clean.length)return json({error:'같은 이름을 한 번에 두 번 등록할 수 없습니다.'},409);
        if(clean.some(name=>courts.some(c=>c.names.includes(name))))return json({error:'현재 게임중인 회원입니다. 등록할 수 없습니다.'},409);
        if(clean.some(name=>queue.some(g=>g.names.includes(name))))return json({error:'이미 다음 대진에 등록된 이름입니다.'},409);
        if(clean.some(name=>!participants.some(p=>p.name===name)))return json({error:'참가 명단에 먼저 등록한 회원만 선택할 수 있습니다.'},409);
        if(clean.some(name=>participants.some(p=>p.name===name&&p.resting)))return json({error:'휴식 중인 회원은 재개 후 대진에 등록해주세요.'},409);
        if(court.state!=='waiting')return json({error:'대기중인 코트에만 들어갈 수 있습니다.'},409);
        if(input.slot!==undefined){
          if(clean.length!==1||!Number.isInteger(input.slot)||input.slot<0||input.slot>3||court.names[input.slot])return json({error:'선택한 빈자리를 확인해주세요.'},409);
          court.names[input.slot]=clean[0];
        }else{
          const slots=court.names.map((name,index)=>name?'':index).filter(index=>index!=='');
          if(slots.length<clean.length)return json({error:'선택한 대진에는 빈자리가 '+slots.length+'개 있습니다.'},409);
          clean.forEach((name,index)=>{court.names[slots[index]]=name;});
        }
      }else if(input.action==='leave'){
        if(court.state!=='waiting')return json({error:'대기중일 때만 참가를 취소할 수 있습니다.'},409);
        if(!Number.isInteger(input.slot)||input.slot<0||input.slot>3||!court.names[input.slot])return json({error:'등록된 이름칸을 확인해주세요.'},400);
        court.names[input.slot]='';
      }else if(input.action==='cancel'){
        if(court.state!=='waiting')return json({error:'대기중인 대진만 취소할 수 있습니다.'},409);
        courts[input.court]=blank();
      }else if(input.action==='end'){
        if(!full())return json({error:'네 명이 들어간 코트에서 대진을 종료해주세요.'},409);
        resetWaiting(court.names);
        courts[input.court]=queue.length?{names:queue.shift().names,state:'waiting'}:blank();
      }
      }
    }
    for(const court of courts)court.state=court.names.every(Boolean)?'playing':'waiting';
    const payload=JSON.stringify({courts,queue,isOpen,participants});
    const result=row
      ?await env.DB.prepare('UPDATE live_courts SET payload=?,version=version+1,updated_at=? WHERE id=1 AND version=?').bind(payload,at,input.version).run()
      :await env.DB.prepare('INSERT OR IGNORE INTO live_courts (id,payload,version,updated_at) VALUES (1,?,1,?)').bind(payload,at).run();
    if(!result.meta.changes)return conflict();
    return json({data:visible({courts,queue,isOpen,participants,version:current.version+1,updatedAt:at},editor)});
  }catch(error){console.error('Live courts request failed',error);return json({error:'현재 코트를 저장하지 못했습니다. 잠시 후 다시 시도해주세요.'},503);}
}
