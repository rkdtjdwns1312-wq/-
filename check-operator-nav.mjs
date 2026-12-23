import assert from 'node:assert/strict';
import { pathToFileURL } from 'node:url';
import { operatorNavCss,operatorNavHtml } from './dist/server/operator-nav.js';
import {operatorTabTransition} from './dist/server/boards-client.js';

const expected=[['#home','홈'],['#notice','공지사항'],['#schedule','대진표'],['#live','실시간대진'],['#seed','시드현황']];

function staticAnchors(html){
  return [...html.matchAll(/<a\s+([^>]+)>([^<]*)<\/a>/g)].map(match=>{
    const attrs=Object.fromEntries([...match[1].matchAll(/([\w-]+)="([^"]*)"/g)].map(([,name,value])=>[name,value]));
    return [attrs.href,match[2],attrs.class];
  });
}

export function runOperatorNavChecks(){
  assert.equal(operatorTabTransition('entry','navigate'),'active','successful login may enter this tab once');
  assert.equal(operatorTabTransition('active','reload'),'active','same-tab refresh retains operator state');
  for(const grant of [null,'','active','entry'])for(const navType of ['navigate','back_forward'])if(!(grant==='entry'&&navType==='navigate'))assert.equal(operatorTabTransition(grant,navType),null,'new tab and copied grants open without operator access');
  for(const publicValue of [undefined,null,false,0,''])assert.equal(operatorNavHtml(publicValue),'','public pages have no operator navigation');

  const editor='operator-session-value-that-must-not-render';
  const html=operatorNavHtml(editor);
  assert.match(html,/^<nav class="operator-nav" aria-label="운영진 메뉴">/,'editor output is a labelled navigation landmark');
  assert.deepEqual(staticAnchors(html).map(([href,label])=>[href,label]),expected,'editor output has the five routes in the requested order');
  assert.ok(staticAnchors(html).every(([, ,className])=>className==='operator-nav-link'),'every static link has the navigation target class');
  assert.equal((html.match(/<a\b/g)||[]).length,5,'static HTML has exactly five anchors');
  assert.ok(!html.includes(editor),'editor value only gates rendering and is never interpolated');
  assert.ok(!/[<](?:script|style|form|input)\b/i.test(html),'static navigation adds no executable or stateful markup');

  assert.match(operatorNavCss,/\.operator-nav\{position:fixed;left:12px;top:50%;/,'desktop menu is fixed on the left rail');
  assert.match(operatorNavCss,/transform:translateY\(-50%\)/,'desktop menu is vertically centered');
  assert.match(operatorNavCss,/max-height:calc\(100dvh - 24px\);[\s\S]*overflow:auto/,'short viewports scroll the rail itself');
  assert.match(operatorNavCss,/body\.operator-layout\{padding-left:140px\}/,'desktop operator pages reserve rail space');
  assert.match(operatorNavCss,/body\.operator-layout>header\{position:relative;isolation:isolate;box-shadow:none\}/,'operator header keeps its layout and isolates the full-bleed decoration');
  assert.match(operatorNavCss,/header::before\{[^}]*bottom:-1px;/,'decoration bottom aligns with the existing one-pixel header border');
  assert.match(operatorNavCss,/header::before\{[^}]*left:-140px;[^}]*pointer-events:none;[^}]*box-shadow:0 4px 12px rgba\(36,57,46,\.08\)/,'full-bleed header explicitly retains its shadow rather than inheriting none');
  assert.match(operatorNavCss,/@media\(max-width:650px\)[\s\S]*header::before\{left:0\}/,'mobile header uses the full viewport width');
  assert.match(operatorNavCss,/min-width:44px;min-height:44px/,'links meet the 44px focus target size');
  assert.match(operatorNavCss,/@media\(max-width:650px\)[\s\S]*body\.operator-layout\{padding-left:0\}[\s\S]*\.operator-nav\{position:sticky;top:0;left:auto;display:grid;grid-template-columns:repeat\(5,minmax\(0,1fr\)\)/,'mobile navigation sits below the header in one row and frees the left rail');
  assert.match(operatorNavCss,/\.operator-nav-link\{[^}]*min-height:44px;[^}]*font-size:clamp\(\.64rem,3vw,\.78rem\);[^}]*white-space:nowrap/,'mobile links remain touchable and stay on one line');
  assert.match(operatorNavCss,/@media\(max-width:650px\)[\s\S]*\.operator-layout main \.matches\{grid-template-columns:minmax\(0,1fr\)\}/,'narrow operator content cannot retain a wide match grid');
  assert.match(operatorNavCss,/@media\(max-width:650px\)[\s\S]*\.operator-layout main\{padding:16px 10px\}[\s\S]*\.operator-layout main \.detail\{padding:12px 10px\}/,'mobile operator content fills the screen width');
  assert.match(operatorNavCss,/\.operator-layout main \.round-head\{flex-wrap:wrap;gap:6px;padding:8px 10px\}[\s\S]*\.round-head h3\{white-space:nowrap;font-size:1rem\}/,'round titles wrap as a unit instead of character by character');
  assert.match(operatorNavCss,/\.operator-layout main \.match \.teams\{display:grid;grid-template-columns:minmax\(0,1fr\);gap:7px;justify-content:stretch\}/,'all mobile match teams, including editing cards, stack vertically');
  assert.match(operatorNavCss,/\.operator-layout main \.match \.team-wrap\{width:100%\}/,'editing and read-only team cards use the full narrow content width');
  assert.match(operatorNavCss,/\.operator-layout main \.match:not\(\.edit-match\) \.team\{flex-direction:row;flex-wrap:wrap;justify-content:center/,'team names can wrap in readable rows');
  assert.ok(!operatorNavCss.includes('dialog'),'fixed-layer dialogs keep their viewport-based sizing');
  assert.match(operatorNavCss,/\.operator-layout main \.edit-match \.team-wrap,[^\n]+\{grid-area:auto\}/,'mobile edit cards reset explicit three-column placement');
  assert.match(operatorNavCss,/\.operator-layout main \.edit-match \.vs-cluster\{display:flex\}/,'mobile edit winner controls form one centered row');
  console.log('PASS: operator navigation keeps the desktop rail and places a single accessible row under the mobile header.');
}

if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href)runOperatorNavChecks();
