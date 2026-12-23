import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';

export function runDuesMigrationChecks(){
  const db=new DatabaseSync(':memory:');
  try{
    db.exec(readFileSync(new URL('./drizzle/0019_ledger_lists.sql',import.meta.url),'utf8'));
    const prepaid={entries:[{id:'11111111-1111-4111-8111-111111111111',name:'기존 선납자',amount:30000,date:'2026-10-01',expiresAt:'2027-05-01'}]};
    const sponsors={entries:[{id:'22222222-2222-4222-8222-222222222222',name:'기존 찬조자',amount:50000,date:'2026-10-02'}]};
    db.prepare('UPDATE ledger_list_state SET payload=?,version=3,updated_at=? WHERE kind=?').run(JSON.stringify(prepaid),'2026-10-03T00:00:00.000Z','prepaid');
    db.prepare('UPDATE ledger_list_state SET payload=?,version=2,updated_at=? WHERE kind=?').run(JSON.stringify(sponsors),'2026-10-04T00:00:00.000Z','sponsors');
    db.prepare('INSERT INTO ledger_list_revisions(kind,operation,version,request_payload,previous_snapshot,new_snapshot,created_at) VALUES(?,?,?,?,?,?,?)').run('prepaid','33333333-3333-4333-8333-333333333333',3,'{}','{}',JSON.stringify(prepaid),'2026-10-03T00:00:00.000Z');
    const oldState=db.prepare('SELECT * FROM ledger_list_state ORDER BY kind').all(),oldRevisions=db.prepare('SELECT * FROM ledger_list_revisions ORDER BY kind,version').all();
    db.exec(readFileSync(new URL('./drizzle/0027_dues_list.sql',import.meta.url),'utf8'));
    assert.deepEqual(db.prepare("SELECT * FROM ledger_list_state WHERE kind<>'dues' ORDER BY kind").all(),oldState);
    assert.deepEqual(db.prepare('SELECT * FROM ledger_list_revisions ORDER BY kind,version').all(),oldRevisions);
    assert.deepEqual({...db.prepare("SELECT payload,version,updated_at FROM ledger_list_state WHERE kind='dues'").get()},{payload:'{"entries":[]}',version:0,updated_at:null});
    db.prepare('INSERT INTO ledger_list_revisions(kind,operation,version,request_payload,previous_snapshot,new_snapshot,created_at) VALUES(?,?,?,?,?,?,?)').run('dues','44444444-4444-4444-8444-444444444444',1,'{}','{}','{}','2026-10-05T00:00:00.000Z');
  }finally{db.close();}
  console.log('PASS: dues migration preserves prepaid/sponsor records and audit, initializes only the dues list.');
}
