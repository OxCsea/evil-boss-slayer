import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {runInNewContext} from 'node:vm';

const readDist=(path)=>readFile(new URL('dist/'+path,import.meta.url),'utf8');
const [html,script,styles]=await Promise.all([
  readDist('index.html'), readDist('script.js'), readDist('style.css'),
]);
function loadGame(script) {
  const match=script.match(/^([\s\S]*?)^\(\(\) => \{\s+const ui =/m);
  assert.ok(match,'expected the browser interface after the game engine');
  const [,code]=match;
  return runInNewContext(`${code}\n({db:OfficeCards,engine:OfficeGame})`);
}
const {db,engine}=loadGame(script);
const t=engine.test;
const {B,P,C}=t;
const ids=[B,P,C];
const directAttacks=new Set(['S22','S23','S24','S26','S27']);

assert.equal(Object.keys(db).length,56);
for (const [prefix,expected] of Object.entries({B:{压:[6,13],反:[4,9],摸:[6,10],机:[4,10]},S:{压:[10,20],反:[10,26],摸:[8,22],机:[8,17]}})) {
  for (const [category,counts] of Object.entries(expected)) {
    const cards=Object.values(db).filter((card)=>card.id[0]===prefix&&card.category===category);
    assert.deepEqual([cards.length,cards.reduce((sum,card)=>sum+card.copies,0)],counts);
  }
}
assert.doesNotMatch(html,/<(?:script|link|img)\b[^>]*(?:src|href)=["']https?:/i);
assert.doesNotMatch([html,script,styles].join('\n'),/\bSAN\b|权威|委派好项目|明升暗降/);

function zones(s) {
  const cards=[];
  for (const pile of Object.values(s.decks)) cards.push(...pile.draw,...pile.discard);
  for (const role of Object.values(s.roles)) cards.push(...role.hand,...role.gear,...role.flags.map((flag)=>flag.card).filter(Boolean));
  cards.push(...s.inFlight.values());
  assert.equal(cards.length,127,`card count, seed ${s.seed}, round ${s.round}`);
  assert.equal(new Set(cards.map((entry)=>entry.uid)).size,127,'each card is in one zone');
  for (const id of ids) assert.ok(s.roles[id].hp>=0 && s.roles[id].hp<=s.roles[id].max);
}

function run(iter,s,policy=(request)=>t.chooseAI(s,P,request),observe=()=>{}) {
  let answer;
  let cue;
  for (let step=0;step<4000;step++) {
    const event=iter.next(answer);
    zones(s);
    if (event.done) return event.value;
    observe(event.value);
    answer=undefined;
    if (event.value.type==='cue') cue=event.value.cue;
    if (event.value.reason==='card') {
      assert.ok(db[s.last.code]);
      assert.equal(s.last,s.log.find((entry)=>entry.serial===s.last.serial));
    }
    if (event.value.type!=='choice') continue;
    const request=event.value;
    assert.equal(request.actor,P);
    if (request.cue) assert.equal(cue,request.cue);
    answer=policy(request);
    if (request.count) {
      assert.ok(Array.isArray(answer));
      assert.ok(answer.length===request.count || request.optional&&answer.length===0);
      assert.ok(answer.every((uid)=>request.options.some((option)=>option.value===uid)));
    } else assert.ok(request.options.some((option)=>option.value===answer&&!option.disabled),request.title);
    cue=undefined;
  }
  assert.fail(`seed ${s.seed} failed to finish`);
}

function fixture(seed=1) {
  const s=engine.game(seed,'good');
  for (const id of ids) {
    for (const card of s.roles[id].hand.splice(0)) s.decks[card.code[0]].draw.unshift(card);
  }
  s.rng=()=>0;
  return s;
}

function give(s,id,code) {
  const cards=s.decks[code[0]].draw;
  const index=cards.findIndex((entry)=>entry.code===code);
  assert.ok(index>=0,code);
  const [card]=cards.splice(index,1);
  s.roles[id].hand.push(card);
  return card.uid;
}

const exec=(s,id,code,target=id,policy)=>run(t.execute(s,id,give(s,id,code),target),s,policy);
const first=(request)=>request.count ? request.options.slice(0,request.count).map((option)=>option.value) : request.options.find((option)=>!option.disabled).value;

{
  const s=engine.tutorialGame();
  const [attack,response]=s.roles[P].hand;
  const prompts=[];
  const results=[];
  let retried=false;
  run(engine.practice(s),s,(request)=>{
    prompts.push(s.lesson);
    if (request.target) {
      assert.equal(request.options.length,2);
      assert.equal(request.options[0].target,B);
      if (!retried) {
        retried=true;
        return 'pass';
      }
    } else if (request.count) {
      assert.equal(s.lesson,'discard');
      assert.equal(request.count,1);
      assert.equal(s.roles[P].hand.length,t.handLimit(s,P)+1);
    } else {
      assert.equal(request.options.length,1);
      const [choice]=request.options;
      if (request.instruction) assert.equal(choice.value,'next');
      if (s.lesson==='clock-in') assert.ok(s.roles[P].flags.some((flag)=>flag.card?.code==='S29'));
      if (s.lesson==='clock-result') {
        assert.equal(s.roles[P].hp,4);
        assert.equal(s.roles[B].hp,4);
      }
      if (s.lesson==='draw') assert.equal(s.roles[P].hand.length,5);
      if (s.lesson==='attack') assert.equal(choice.value,attack.uid);
      if (s.lesson==='response') {
        assert.equal(request.cue.code,'B01');
        assert.equal(choice.value,response.uid);
      }
    }
    return first(request);
  },(event)=>{
    if (event.reason==='result') results.push(s.lesson);
  });
  assert.deepEqual(prompts,['goal','cards','library','clock-in','clock-result','draw','attack','attack','attack','attack','response','end','discard']);
  assert.deepEqual(results,['clock-result','attack','response']);
  assert.equal(s.roles[P].hp,4);
  assert.equal(s.roles[B].hp,1);
  assert.equal(s.roles[P].hand.length,t.handLimit(s,P));
  assert.equal(s.lesson,'done');
  assert.equal(s.phase,'下班');
}

function queueShared(s,code) {
  const {hand}=s.roles[P];
  give(s,P,code);
  s.decks.S.draw.push(hand.pop());
}

{
  const s=fixture();
  s.rng=()=>.999;
  t.relation(s,P,B,3);
  const evidence=give(s,P,'S30');
  const performance=give(s,P,'S19');
  const game=engine.drive(s);
  let next=game.next();
  while (!next.done && next.value.type!=='choice') next=game.next();
  assert.ok(next.value?.board,'player can choose a card');
  assert.ok(next.value.options.some(({value})=>value===evidence));

  assert.equal(game.next(evidence).value.reason,'card','搜资举证 still gets a card reveal');
  next=game.next();
  assert.ok(next.value?.board,'placing 搜资举证 returns directly to the next choice');
  assert.ok(t.gear(s,P,'S30'));

  assert.equal(game.next(performance).value.reason,'card');
  assert.equal(game.next().value.reason,'result','a distance change still gets a result step');
  assert.equal(t.distance(s,P,B),2);
}

{
  const s=fixture();
  t.relation(s,P,B,1);
  const overtime=give(s,P,'S02');
  exec(s,B,'B04',P,(request)=>{
    const choice=request.options.find((entry)=>entry.workUids?.includes(overtime));
    assert.ok(choice);
    assert.match(choice.label,/抵 2 份 · 心气 −1/);
    return choice.value;
  });
  assert.equal(s.roles[P].hp,3);
  assert.equal(s.roles[P].hand.length,0,'payment does not grant the active draw');
  assert.ok(s.log.some((entry)=>entry.mode==='交活'&&entry.code==='S02'));
}
{
  const s=fixture();
  const regular=give(s,P,'S01');
  give(s,P,'S04');
  assert.equal(run(t.payment(s,P,2,'B07'),s,()=>assert.fail('no valid work payment')),false);
  const filler=give(s,P,'S03');
  assert.equal(run(t.payment(s,P,2,'B07'),s,(request)=>{
    const available=request.options.filter((entry)=>entry.workUids);
    assert.equal(available.length,1);
    assert.deepEqual(Array.from(available[0].workUids),[regular,filler]);
    assert.doesNotMatch(available[0].label,/紧急加班|心气/);
    return available[0].value;
  }),true);
  assert.equal(s.roles[P].hp,4);
}
{
  const s=fixture();
  give(s,P,'S02');
  exec(s,B,'B02',P,first);
  assert.equal(s.roles[P].hp,3,'using overtime for a one-unit payment still costs one heart');
}
{
  const s=fixture();
  t.relation(s,P,B,1);
  give(s,P,'S01');
  give(s,P,'S11');
  exec(s,B,'B04',P,first);
  assert.equal(s.roles[P].hp,4);
  assert.equal(t.distance(s,P,B),1);
  assert.equal(s.log.filter((entry)=>entry.mode==='交活').length,2);
}
{
  const s=fixture();
  t.relation(s,P,B,2);
  give(s,P,'S01');
  give(s,C,'S19');
  exec(s,B,'B03',P,first);
  assert.equal(s.roles[P].hand.length,2);
  assert.equal(s.roles[C].hand.length,0);
  assert.equal(t.distance(s,P,B),1);
  assert.equal(t.distance(s,C,B),3);
}
{
  const s=fixture();
  give(s,P,'S15');
  exec(s,B,'B08',P,first);
  assert.ok(!s.roles[P].flags.some((flag)=>flag.key==='hypocrite'));
}
{
  const s=fixture();
  exec(s,P,'S06');
  exec(s,B,'B12');
  s.roles[P].hp=2;
  exec(s,P,'S04');
  assert.equal(s.roles[P].hp,3);
  exec(s,P,'S05',B);
  assert.equal(s.roles[P].hand.length,1);
  assert.equal(s.roles[B].hand.length,1);
  assert.equal(t.distance(s,B,P),1);
}
{
  const s=fixture();
  exec(s,P,'S30');
  give(s,P,'S15');
  exec(s,B,'B08',P,first);
  assert.equal(s.roles[P].gear[0].charge,1);
  give(s,B,'B17');
  s.rng=()=>.5;
  exec(s,P,'S24',B);
  assert.equal(s.roles[B].hp,4);
  assert.equal(s.roles[B].hand[0].code,'B17');
}
{
  const s=fixture();
  exec(s,P,'S33',[B,C]);
  assert.equal(t.distance(s,B,C),3);
  run(t.grant(s,C,{draw:2,heal:1},'S05'),s);
  assert.equal(s.roles[C].hand.length,2);
  s.roles[C].turns++;
  s.roles[C].hp=2;
  run(t.grant(s,C,{draw:2,heal:1},'S05'),s);
  assert.equal(s.roles[C].hand.length,2);
  assert.equal(s.roles[C].hp,2);
}
{
  const s=fixture();
  exec(s,P,'S29');
  assert.equal(s.roles[B].hp,6);
  s.roles[P].turns++;
  run(t.clockIn(s,P),s);
  assert.equal(s.roles[B].hp,4);
}
{
  const s=fixture();
  exec(s,P,'S34',C);
  exec(s,C,'S01');
  assert.equal(s.roles[C].hp,2);
  assert.equal(t.distance(s,B,C),2);
}
{
  const s=fixture();
  assert.deepEqual(Array.from(t.targets(s,P,'S34')),[B,C]);
  exec(s,P,'S34',B);
  exec(s,B,'B13');
  assert.ok(s.roles[B].flags.some((flag)=>flag.key==='attachment'));
  exec(s,B,'B02',C,first);
  assert.equal(s.roles[B].hp,6,'boss backing blocks the delayed attack once');
  assert.ok(!s.roles[B].flags.some((flag)=>flag.key==='attachment'));
  exec(s,P,'S34',B);
  exec(s,B,'B02',C,first);
  assert.equal(s.roles[B].hp,4);
  assert.equal(t.distance(s,B,P),3);
  assert.equal(s.roles[C].hp,1,'a surviving boss continues dispatching after the trap');
}
{
  const s=fixture();
  s.roles[B].hp=2;
  exec(s,P,'S34',B);
  exec(s,B,'B04',C);
  assert.equal(s.roles[B].hp,0);
  assert.equal(s.roles[C].hp,4,'a fatal trap stops the pending dispatch');
}
{
  const s=fixture();
  give(s,C,'S24');
  s.rng=()=>.5;
  exec(s,P,'S35',C);
  assert.ok(s.log.some((entry)=>entry.actor===C&&entry.mode==='代打'&&entry.code==='S24'));
  assert.equal(s.roles[B].hp,5);
  assert.equal(s.actions,1,'the proxy card alone consumes one active play');
}
{
  const s=fixture();
  for (const response of ['B17','B18','B19','B20']) {
    const duel=fixture();
    give(duel,B,response);
    exec(duel,P,'S23',B,first);
    assert.ok(duel.log.some((entry)=>entry.mode==='响应'&&entry.code===response));
    assert.equal(duel.roles[B].hp,response==='B20'?5:6);
  }
  give(s,B,'B16');
  s.roles[P].hp=2;
  exec(s,P,'S04');
  assert.equal(s.roles[P].hp,2);
  assert.equal(s.roles[B].hand.length,1);
}
{
  const s=fixture();
  exec(s,P,'S37');
  run(t.damage(s,P,3,B),s);
  assert.equal(s.roles[P].hp,3);
  assert.equal(s.roles[P].hand.length,2);
}
{
  const s=fixture();
  give(s,B,'B16');
  exec(s,P,'S37');
  run(t.damage(s,P,4,B),s,first);
  assert.equal(s.roles[P].hp,2);
  assert.equal(s.roles[P].hand.length,0,'谢主隆恩 can still steal the extra draw');
  assert.equal(s.roles[B].hand.length,1);
}
for (const [rescuer,code,health] of [[P,'S04',1],[P,'S20',4],[C,'S04',1]]) {
  const s=fixture();
  give(s,B,'B16');
  give(s,rescuer,code);
  run(t.damage(s,P,4,B),s,first);
  assert.equal(s.roles[P].hp,health);
  assert.equal(s.roles[B].hand[0].code,'B16','谢主隆恩 does not respond to emergency healing');
}
{
  const s=fixture();
  const card=give(s,C,'S19');
  assert.ok(!t.moves(s,C).some((move)=>move.uid===card));
  t.relation(s,C,B,1);
  assert.ok(t.moves(s,C).some((move)=>move.uid===card));
  t.relation(s,C,B,2);
  exec(s,B,'B06',B,first);
  assert.equal(s.roles[C].hp,4,'the distance filter does not suppress responses');
}
{
  const s=fixture();
  give(s,P,'S06');
  s.actions=2;
  assert.equal(t.moves(s,P).length,1);
  s.actions=3;
  assert.equal(t.moves(s,P).length,0);
  s.actions=1;
  t.add(s,P,'hypocrite',1);
  assert.equal(t.moves(s,P).length,1);
}

{
  const s=fixture();
  assert.equal(t.handLimit(s,B),6);
  for (const id of ids) {
    s.roles[id].hp=4;
    assert.equal(t.handLimit(s,id),4);
    s.roles[id].hp=1;
    assert.equal(engine.publicView(s).roles[id].limit,3);
    s.roles[id].hp=0;
    assert.equal(t.handLimit(s,id),0);
  }
}
{
  const s=fixture();
  t.relation(s,P,B,3);
  give(s,B,'B04');
  t.add(s,P,'grudge',Infinity);
  exec(s,B,'B01',P,first);
  assert.equal(s.roles[P].hp,1,'公开处刑 cannot deal more than 3 damage even with stacked modifiers');
}

for (const roll of [.49,.5]) {
  const s=fixture();
  s.rng=()=>roll;
  exec(s,P,'S24',B);
  assert.equal(s.roles[B].hp,5);
}
{
  const s=fixture();
  s.rng=()=>{ throw Error('A card preview must not roll random effects'); };
  assert.equal(engine.projectCard(s,P,'S24',{target:B})[0].text,'心气 6 → 5');
  assert.equal(engine.projectCard(s,P,'S05',{target:B})[0].text,'距离 2 → 1');
  assert.equal(engine.projectCard(s,P,'S33',{edge:[B,C]})[0].text,'距离 2 → 3');
  assert.equal(s.roles[B].hp,6);
  assert.equal(t.distance(s,B,P),2);
}
{
  const s=fixture();
  exec(s,P,'S30');
  s.roles[P].gear[0].charge=2;
  exec(s,P,'S24',B);
  assert.equal(s.roles[B].hp,3,'证据确凿 adds damage per evidence');
}
{
  const s=fixture();
  s.roles[B].hp=4;
  exec(s,B,'B13');
  assert.equal(s.roles[B].hp,5);
  exec(s,P,'S26',B);
  assert.equal(s.roles[B].hp,5);
  assert.ok(!s.roles[B].flags.some((flag)=>flag.key==='backing'));
  exec(s,C,'S27',B);
  assert.equal(s.roles[B].hp,4);
}
{
  const s=fixture();
  s.roles[B].hp=3;
  exec(s,B,'B06');
  assert.deepEqual(ids.map((id)=>s.roles[id].hp),[4,3,3]);
  give(s,P,'S04');
  give(s,C,'S04');
  exec(s,B,'B14',B,first);
  assert.equal(s.roles[B].hp,6);
}
{
  const s=fixture();
  s.roles[B].hp=3;
  give(s,P,'S04');
  give(s,C,'S04');
  exec(s,B,'B14',B,()=> 'pass');
  assert.equal(s.roles[B].hp,4,'only the colleague contributes');
  exec(s,B,'B14',B,()=> 'pass');
  assert.equal(s.roles[P].hp,4);
  assert.equal(s.roles[C].hp,4);
  assert.equal(engine.publicView(s).roles[P].flags.find((flag)=>flag.code==='B14').name,'摸牌 −1');
  run(t.drawPhase(s,P),s,first);
  assert.equal(s.roles[P].hand.length,2,'two refusals reduce the stage draw by only one');
  assert.equal(engine.publicView(s).roles[P].flags.some((flag)=>flag.code==='B14'),false);
  assert.equal(s.roles[C].hand.length,0);
  run(t.drawPhase(s,C),s,first);
  assert.equal(s.roles[C].hand.length,1,'the empty-handed colleague also draws one fewer');
  run(t.drawPhase(s,P),s,first);
  assert.equal(s.roles[P].hand.length,4,'the penalty is consumed at draw');
}
{
  const s=fixture();
  s.roles[B].hp=3;
  give(s,B,'B17');
  exec(s,P,'S26',B);
  assert.equal(s.roles[B].hp,3);
  assert.equal(s.roles[B].hand.length,1,'successful 画饼充饥 still draws');
  assert.equal(s.roles[B].flags.find((flag)=>flag.key==='debt').layers,1);
  s.roles[B].turns++;
  run(t.settleDebts(s),s,first);
  assert.equal(s.roles[B].hp,2);
}
{
  const s=fixture();
  give(s,B,'B19');
  exec(s,P,'S24',B);
  assert.equal(s.roles[P].hp,3);
  assert.equal(s.roles[B].hp,6);
  give(s,B,'B19');
  exec(s,P,'S33',[B,C]);
  assert.equal(t.distance(s,B,C),3);
  assert.ok(s.roles[C].flags.some((flag)=>flag.key==='rumor'));
}
{
  const s=fixture();
  s.who=P;
  s.phase='搬砖';
  give(s,B,'B20');
  exec(s,P,'S24',B);
  assert.equal(s.roles[P].hp,3);
  assert.equal(s.roles[B].hp,5);
  assert.ok(!s.halt);
  const card=give(s,P,'S06');
  assert.ok(!t.moves(s,P).some((move)=>move.uid===card));
  give(s,P,'S20');
  run(t.execute(s,P,card,P),s,first);
  assert.ok(t.gear(s,P,'S06'));
  assert.equal(s.roles[P].hand.length,0);
}

{
  const s=fixture();
  exec(s,B,'B11');
  exec(s,B,'B08',P,first);
  assert.equal(engine.publicView(s).roles.boss.gear[0].remaining,3);
  assert.equal(engine.publicView(s).roles.boss.gear[0].unit,'轮');
  assert.equal(engine.publicView(s).roles.you.flags[0].remaining,2);
  assert.equal(engine.publicView(s).roles.you.flags[0].unit,'回合');
  s.roles[P].turns=1;
  assert.equal(engine.publicView(s).roles.you.flags[0].remaining,2);
  s.roles[P].turnsDone=1;
  assert.equal(engine.publicView(s).roles.you.flags[0].remaining,1);
  for (const [round,remaining] of [[2,2],[3,1],[4,undefined]]) {
    s.round=round;
    run(t.beginRound(s),s,first);
    assert.equal(engine.publicView(s).roles.boss.gear[0]?.remaining,remaining);
  }
  assert.ok(!t.gear(s,B,'B11'));
}

{
  const s=fixture();
  t.relation(s,B,C,3);
  assert.deepEqual(Array.from(t.targets(s,B,'B04')),[P]);
  t.relation(s,B,P,1);
  assert.deepEqual(Array.from(t.targets(s,B,'B04')),[C]);
  t.relation(s,B,P,3);
  exec(s,B,'B11');
  give(s,P,'S01');
  give(s,P,'S03');
  run(t.payment(s,P,2,'B04'),s,(request)=>{
    const choices=request.options.filter((option)=>option.value!=='pass');
    assert.equal(choices.length,1);
    assert.ok(choices[0].disabled);
    assert.match(choices[0].label,/共用 3 张/);
    return 'pass';
  });
  give(s,P,'S06');
  assert.equal(run(t.payment(s,P,2,'B04'),s,first),true);
  assert.equal(s.roles[P].hand.length,0);
}

{
  const s=fixture();
  exec(s,B,'B12');
  s.roles[P].hp=1;
  exec(s,P,'S04');
  exec(s,P,'S04');
  assert.equal(s.roles[P].hp,2);
  s.turn++;
  exec(s,P,'S04');
  assert.equal(s.roles[P].hp,3);
}

{
  const s=fixture();
  give(s,P,'S12');
  give(s,P,'S06');
  exec(s,B,'B01',P,first);
  assert.equal(s.roles[P].hp,4);
  assert.equal(s.roles[P].hand.length,0);
  assert.equal(t.distance(s,P,B),3);
}
{
  for (const startingDistance of [1,2]) {
    const s=fixture();
    t.relation(s,P,B,startingDistance);
    give(s,P,'S12');
    give(s,P,'S06');
    exec(s,B,'B05',P,first);
    assert.equal(s.roles[P].hp,4);
    assert.equal(t.distance(s,P,B),startingDistance);
    assert.equal(s.roles[P].flags.some((flag)=>flag.key==='pua'),false);
  }
}
{
  const s=fixture();
  give(s,P,'S12');
  give(s,P,'S06');
  give(s,B,'B18');
  exec(s,P,'S24',B,(request)=>{
    assert.equal(request.cue.code,'B18');
    return first(request);
  });
  assert.equal(s.roles[B].hp,6);
  assert.equal(s.roles[P].hp,4);
  assert.equal(t.distance(s,P,B),2);
  assert.equal(s.roles[P].hand.length,0);
  assert.equal(s.log.find((entry)=>entry.code==='B18'&&entry.mode==='响应').target,P);
}
{
  const s=fixture();
  give(s,B,'B16');
  queueShared(s,'S18');
  let prompts=0;
  const respond=(request)=>{
    if (request.options.some(({value})=>value==='emergencyDraw')) prompts++;
    return first(request);
  };
  exec(s,B,'B04',P,respond);
  assert.ok(s.log.some((entry)=>entry.code==='S18'&&entry.mode==='响应'));
  assert.equal(s.roles[P].hp,4);
  assert.ok(s.log.some((entry)=>entry.kind==='draw'&&entry.text.startsWith('空手应急')));
  assert.ok(s.log.some((entry)=>entry.code==='B16'&&entry.mode==='响应'),'only the response reward is intercepted');
  assert.equal(s.roles[P].hand.length,0);
  exec(s,B,'B06',B,respond);
  assert.equal(prompts,1,'emergency draw is only available once per round');
  s.round++;
  queueShared(s,'S12');
  exec(s,B,'B05',P,respond);
  assert.equal(prompts,2);
  assert.ok(s.log.some((entry)=>entry.text.includes('当前费用不足')));
}

{
  const s=fixture();
  exec(s,P,'S08');
  const equipment=s.roles[P].gear.find(({code})=>code==='S08');
  assert.ok(equipment);
  let schedulePrompts=0;
  const respond=use=>(request)=>{
    if (!request.options.some(({value})=>value==='delay')) return 'pass';
    schedulePrompts++;
    return use;
  };
  run(t.bossEffect(s,P,'B01',{amount:1}),s,respond('delay'));
  assert.equal(s.roles[P].hp,3,'equipment does not block direct damage');
  assert.equal(schedulePrompts,0);
  const assign=use=>run(t.bossEffect(s,P,'B04',{amount:1,units:2}),s,respond(use));
  assign('pass');
  assert.equal(s.roles[P].hp,2);
  assert.ok(t.gear(s,P,'S08'),'handling the job normally preserves the equipment');
  assign('delay');
  assert.equal(s.roles[P].hp,2);
  assert.equal(t.distance(s,B,P),3);
  assert.ok(s.decks.S.discard.includes(equipment),'delaying uses up the equipment');
  s.turn++;
  assign('delay');
  assert.equal(s.roles[P].hp,1,'changing turns does not restore the used equipment');
  assert.equal(schedulePrompts,2);
}

{
  const s=fixture();
  exec(s,P,'S08');
  run(t.bossEffect(s,P,'B04',{amount:1,units:2}),s,(request)=>
    request.options.some(({value})=>value==='transfer')?'transfer':'pass');
  assert.equal(s.roles[P].hp,4);
  assert.equal(s.roles[C].hp,3);
  assert.equal(t.distance(s,P,C),3);
  assert.ok(!t.gear(s,P,'S08'),'transferring uses up the equipment as well');
}

{
  const s=fixture();
  give(s,C,'S07');
  give(s,C,'S04');
  exec(s,P,'S23',C,first);
  assert.equal(s.roles[C].hp,3);
  assert.equal(s.roles[C].hand.length,1);
  assert.equal(t.distance(s,B,C),2);
  exec(s,B,'B12');
  exec(s,P,'S23',B,(request)=>request.options.some(({value})=>value==='strip')?'strip':first(request));
  assert.equal(s.roles[B].hp,6);
  assert.ok(!t.gear(s,B,'B12'));
}

{
  const s=fixture();
  exec(s,B,'B11');
  exec(s,B,'B13');
  exec(s,P,'S24',B,first);
  assert.equal(s.roles[B].hp,6);
  assert.ok(t.gear(s,B,'B11'));
  exec(s,P,'S06');
  give(s,B,'B19');
  exec(s,P,'S24',B,first);
  assert.equal(s.roles[P].hp,3);
  assert.ok(!t.gear(s,P,'S06'));
  assert.ok(t.gear(s,B,'B11'));
}

{
  const s=fixture();
  give(s,B,'B19');
  give(s,P,'S14');
  exec(s,B,'B01',P,first);
  assert.equal(s.roles[B].hp,4);
  assert.ok(s.roles[B].hand.some((card)=>card.code==='B19'));
}

{
  const s=fixture();
  s.roles[P].hp=1;
  give(s,P,'S19');
  give(s,P,'S04');
  give(s,B,'B18');
  exec(s,P,'S24',B,first);
  assert.equal(s.roles[P].hp,1);
  assert.ok(s.roles[P].hand.some((card)=>card.code==='S19'));
  assert.ok(!s.roles[P].hand.some((card)=>card.code==='S04'));
}

function simulate(build,checkOpening,startSeed) {
  const games=[];
  const played=new Set();
  for (let seed=startSeed;seed<startSeed+500;seed++) {
    const s=build.game(seed);
    const player=s.roles[P];
    if (checkOpening) {
      assert.equal(player.hand.length,4);
      assert.ok(player.hand.some((card)=>directAttacks.has(card.code)&&build.test.targets(s,P,card.code).includes(B)));
    }
    let logIndex=0;
    let health=player.hp;
    let ownTurn=0;
    let firstLow;
    let turnsAfterLow=0;
    let knockedOutFromFull=false;
    const attackTurns=new Set();
    run(build.drive(s),s,(request)=>build.autoChoice ? build.autoChoice(s,request) : build.test.chooseAI(s,P,request),(event)=>{
      if (build.RULES.activeCards) assert.ok(s.actions<=build.RULES.activeCards);
      for (const entry of s.log.slice(logIndex)) {
        if (entry.text===`第 ${entry.round} 轮 · 你的回合。`) ownTurn++;
        if (entry.change?.target!==P || entry.change.unit!=='心气') continue;
        const previous=health;
        health+=entry.change.value;
        if (health===1 && entry.change.value<0) firstLow??=ownTurn;
        if (previous===player.max && health===0) knockedOutFromFull=true;
      }
      logIndex=s.log.length;
      if (event.reason==='end' && s.who===P && firstLow!==undefined && ownTurn>firstLow) turnsAfterLow++;
      if (event.type==='choice' && event.board && !s.roles[B].flags.some((flag)=>flag.key==='backing')
        && event.options.some((option)=>directAttacks.has(option.card)&&option.targets.some((target)=>target.target===B))) {
        attackTurns.add(ownTurn);
      }
    });
    assert.equal(health,player.hp,'the observed heart changes match the final health');
    assert.ok(s.outcome);
    assert.equal(s.phase,'对局结束');
    assert.equal(s.inFlight.size,0);
    for (const play of s.log.filter((entry)=>entry.kind==='play'&&!['翻开','亮出','弃置'].includes(entry.mode))) played.add(play.code);
    games.push({outcome:s.outcome,firstLow:firstLow!==undefined,turnsAfterLow,attackTurns:attackTurns.size,knockedOutFromFull});
  }
  assert.deepEqual(Object.keys(db).filter((id)=>!played.has(id)),[],'all card types are actually used in games');
  return games;
}

function distribution(values) {
  const sorted=[...values].sort((a,b)=>a-b);
  const count=sorted.length;
  const median=count?(sorted[Math.floor((count-1)/2)]+sorted[Math.floor(count/2)])/2:null;
  return {
    count,mean:count?values.reduce((sum,value)=>sum+value,0)/count:null,median,
    zero:values.filter((value)=>value===0).length,
  };
}

function summarize(games) {
  const exits=games.filter(({outcome})=>outcome==='loss'||outcome==='promotion');
  const lowTurns=(group)=>distribution(group.filter(({firstLow})=>firstLow).map(({turnsAfterLow})=>turnsAfterLow));
  return {
    outcomes:Object.fromEntries(['win','loss','promotion','draw','mutual'].map((outcome)=>[outcome,games.filter((game)=>game.outcome===outcome).length])),
    turnsAfterFirstLow:lowTurns(games),
    turnsAfterFirstLowBeforeExit:lowTurns(exits),
    attackTurnsBeforeExit:distribution(exits.map(({attackTurns})=>attackTurns)),
    gamesKnockedOutFromFull:games.filter(({knockedOutFromFull})=>knockedOutFromFull).length,
  };
}

const startSeed=Number(process.argv[3]??0);
assert.ok(Number.isInteger(startSeed)&&startSeed>=0);
const current=simulate(engine,true,startSeed);
console.log(`Seeds ${startSeed} through ${startSeed+499}.`);
console.log('56 card types, 127 cards in unique zones, targeted rule checks and 500 complete games passed.');
const baselinePath=process.argv[2];
if (baselinePath) {
  const baselineHtml=await readFile(baselinePath,'utf8');
  const baselineScript=baselineHtml.match(/<script>([\s\S]*?)<\/script>/i);
  assert.ok(baselineScript,'expected inline script in the legacy build');
  const {engine:baseline}=loadGame(baselineScript[1]);
  const previous=simulate(baseline,false,startSeed);
  console.log('Baseline:',JSON.stringify(summarize(previous),null,2));
}
console.log('Current:',JSON.stringify(summarize(current),null,2));
