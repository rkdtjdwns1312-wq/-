const encoder=new TextEncoder();
const lifetime=24*60*60*1000;
const encode=bytes=>btoa(String.fromCharCode(...bytes)).replaceAll('+','-').replaceAll('/','_').replace(/=+$/,'');
const decode=value=>Uint8Array.from(atob(value.replaceAll('-','+').replaceAll('_','/')+'='.repeat((4-value.length%4)%4)),c=>c.charCodeAt(0));
const keyFor=secret=>crypto.subtle.importKey('raw',encoder.encode(secret),{name:'HMAC',hash:'SHA-256'},false,['sign','verify']);

export async function issueOperatorSession(secret){
  if(!secret)return '';
  const body=encode(encoder.encode(JSON.stringify({expires:Date.now()+lifetime,nonce:crypto.randomUUID()})));
  const signature=encode(new Uint8Array(await crypto.subtle.sign('HMAC',await keyFor(secret),encoder.encode(body))));
  return body+'.'+signature;
}

export async function verifyOperatorSession(value,secret){
  if(!secret||typeof value!=='string'||value.length>512||!/^[-_A-Za-z0-9]+\.[-_A-Za-z0-9]+$/.test(value))return false;
  try{
    const [body,signature]=value.split('.');
    const payload=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(decode(body)));
    const now=Date.now();
    if(!payload||!Number.isSafeInteger(payload.expires)||payload.expires<=now||payload.expires>now+lifetime||typeof payload.nonce!=='string'||!/^[-0-9a-f]{36}$/i.test(payload.nonce))return false;
    return crypto.subtle.verify('HMAC',await keyFor(secret),decode(signature),encoder.encode(body));
  }catch{return false;}
}
