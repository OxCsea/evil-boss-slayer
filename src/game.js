const OfficeGame = (() => {
  const [B,P,C] = ['boss','you','peer'];
  const IDS = [B,P,C];
  const NAMES = { [B]:'领导', [P]:'你', [C]:'同事' };
  const RULES = Object.freeze({ turnSeconds:45, responseSeconds:20, requiredSeconds:25, activeCards:3 });
  const DB = OfficeCards;
  const workValues = { S01:1, S02:2, S03:1 };
  const jobs = new Set(['B02','B03','B04','B05','B07']);
  const bossMain = new Set(['B01','B02','B03','B05','B06','B07','B08','B09','B10']);
  const bossHit = new Set(['S21','S22','S23','S24','S26','S27']);
  const openingAttack = (card) => bossHit.has(card.code) && card.code!=='S21';
  const pressure = new Set(Object.values(DB).filter((card)=>card.id[0]==='S' && card.category==='压').map((card)=>card.id));
  const passive = new Set(['B11','B12','S06','S07','S08','S30']);
  const responses = new Set(['B16','B17','B18','B19','B20','S11','S12','S13','S14','S15','S16','S17','S18']);
  const coreExtras = new Set(['S04','S06','S07','S20','S29','S37']);
  const direct = new Set(['B01','B02','B04','B05','B07','B08','B10','B15']);
  const selfish = new Set(['B11','B12','B13','S04','S06','S07','S08','S09','S19','S20','S29','S30','S31','S36','S37']);
  const negatives = new Set(['pua','hypocrite','urgent','grudge','skipDraw','rumor','attachment','informant']);
  const titles = { pua:'煤气灯效应',hypocrite:'表里不一',urgent:'暗置任务',grudge:'暗置标记',skipDraw:'跳过摸牌',drawPenalty:'摸牌 −1',rumor:'谣言封锁',attachment:'暗置附件',informant:'暗中存档',rescue:'待救火',fallback:'外部退路',weak:'示弱',attitude:'态度积极',funded:'带资进组',alliance:'工人联盟',alone:'同事支援中断',silence:'冷眼旁观',dodge:'装傻充愣',backing:'我有后台',endure:'领导伤害 −1',debt:'画饼欠账',retaliation:'主动出牌多弃牌' };
  const timedGear = new Set(['B11','B12']);
  const clockInFlags = new Set(['urgent','pua','rescue','informant']);

  const other = (id) => id === P ? C : P;
  const pair = (a, b) => [a, b].sort().join(':');
  const distance = (s, a, b) => s.distance[pair(a, b)] ?? 0;
  const living = (s, id) => s.roles[id].hp > 0;
  const flags = (s, id, key) => s.roles[id].flags.filter((flag) => flag.key === key);
  const has = (s, id, key) => flags(s, id, key).some((flag)=>!flag.begins || flag.begins<=s.roles[id].turns);
  const gear = (s, id, code) => s.roles[id].gear.some((card) => card.code === code);
  const activeIdentity = (s) => s.round >= 3 || s.split;
  const bad = (s, id) => id === C && s.identity === 'bad' && activeIdentity(s);
  const supportOK = (s, a, t) => living(s, a) && living(s, t) && distance(s, a, t) < 3 && !(a === C && t === P && has(s, P, 'alone'));
  const core = (card) => DB[card.code].category === '反' || coreExtras.has(card.code);
  const cardName = (code) => DB[code].name;
  const showCard = (card) => cardName(card.code);

  function random(seed) {
    let state = seed >>> 0;
    return () => {
      state = (state + 0x6D2B79F5) >>> 0;
      let mixed = Math.imul(state ^ state >>> 15, state | 1);
      mixed ^= mixed + Math.imul(mixed ^ mixed >>> 7, mixed | 61);
      return ((mixed ^ mixed >>> 14) >>> 0) / 4294967296;
    };
  }

  function shuffle(items, rng) {
    for (let i = items.length - 1; i > 0; i--) {
      const j = Math.floor(rng() * (i + 1));
      [items[i], items[j]] = [items[j], items[i]];
    }
    return items;
  }

  function sample(entries, rng) {
    const pool = entries.filter((entry) => entry.weight > 0);
    if (pool.length < 2) return pool[0]?.value;
    let draw = rng() * pool.reduce((total, entry) => total + entry.weight, 0);
    for (const entry of pool) {
      draw -= entry.weight;
      if (draw < 0) return entry.value;
    }
    return pool.at(-1).value;
  }

  function note(s, text, kind, change) {
    s.log.push({ round: s.round, text, kind, change });
  }

  function displayPlay(s, actor, code, mode, target, details) {
    const play = { round:s.round, kind:'play', serial:++s.playSerial, actor, code, mode, target, ...details };
    const destination = play.edge ? play.edge.map((id)=>NAMES[id]).join(' ↔ ')
      : [target,...(play.secondary??[])].filter((id)=>id && id!==actor).map((id)=>NAMES[id]).join('、');
    play.text = `${NAMES[actor]}${mode}【${play.concealed?'暗置牌':cardName(code)}】${destination ? ` → ${destination}` : ''}。`;
    s.last = play;
    s.log.push(play);
    if (s.story && !s.story.finished) {
      s.story.primary ??= play;
      if (actor!==P) s.story.hasAI = true;
    }
  }

  function exchangeDetails(entries, primary) {
    return {
      replies:entries.filter((entry)=>entry.kind==='response' || entry.kind==='play' && entry!==primary && entry.mode!=='亮出'),
      effects:entries.filter((entry)=>entry.kind==='effect' || entry.kind==='draw'),
    };
  }

  function* showExchange(s, resolveExchange) {
    if (s.story && !s.story.finished) return yield* resolveExchange();
    const story = { round:s.round, start:s.log.length, finished:false };
    s.story = story;
    const value = yield* resolveExchange();
    story.finished = true;
    story.end = s.log.length;
    if (story.primary) {
      const { replies, effects } = exchangeDetails(s.log.slice(story.start,story.end),story.primary);
      if (replies.length || effects.length) yield { type:'tick', reason:'result' };
    }
    return value;
  }

  function discard(s, card) {
    s.decks[card.code[0]].discard.push(card);
  }

  function take(s, id, uid) {
    const hand = s.roles[id].hand;
    const index = hand.findIndex((card) => card.uid === uid);
    if (index < 0) throw Error(`Card ${uid} is missing from ${id}`);
    return hand.splice(index, 1)[0];
  }

  function drop(s, id, uid) {
    const card = take(s, id, uid);
    discard(s, card);
    return card;
  }

  function drawPile(s, deck, count) {
    const cards = [];
    for (let index = 0; index < count; index++) {
      if (!deck.draw.length && deck.discard.length) {
        deck.draw = shuffle(deck.discard.splice(0), s.deckRng);
        note(s,`${deck===s.decks.B?'领导牌堆':'共用牌堆'}用完，已将 ${deck.draw.length} 张弃牌洗回。`,'draw');
      }
      if (!deck.draw.length) break;
      cards.push(deck.draw.pop());
    }
    return cards;
  }

  function draw(s, id, count, source = s.effect?.code) {
    if (!living(s, id)) return;
    const cause = DB[source] ? `【${cardName(source)}】` : source;
    const prefix = cause ? `${cause} · ` : '';
    if (count>0 && has(s, id, 'rumor')) { note(s, `${prefix}${NAMES[id]}受谣言限制，不能摸牌。`,'draw'); return; }
    const cards = drawPile(s, s.decks[id === B ? 'B' : 'S'], count);
    s.roles[id].hand.push(...cards);
    if (source!==false) note(s, `${prefix}${NAMES[id]}摸 ${cards.length} 张牌${cards.length<count?'（可用牌不足）':''}。`,'draw');
  }

  function removeFlag(s, id, flag) {
    const list = s.roles[id].flags;
    const index = list.indexOf(flag);
    if (index < 0) return;
    list.splice(index, 1);
    if (flag.card) discard(s, flag.card);
  }

  function clean(s, id, key) {
    for (const flag of flags(s, id, key)) removeFlag(s, id, flag);
  }

  function add(s, id, key, duration, data = {}) {
    if (!living(s, id)) return;
    if (!data.stack) clean(s, id, key);
    if (data.card) s.inFlight.delete(data.card.uid);
    const flag = { key, duration, until: s.roles[id].turns + duration, ...data };
    s.roles[id].flags.push(flag);
    if (key!=='archive' && titles[key]) note(s,`${NAMES[id]}获得「${titles[key]}」。`,'effect');
    return flag;
  }

  function boundedDistance(s, a, b, value) {
    let next = Math.max(1, Math.min(3, value));
    if (a === B || b === B) {
      const id = a === B ? b : a;
      if (has(s,id,'funded')) next = Math.min(next,2);
    }
    return next;
  }

  function relation(s, a, b, value) {
    if (a === b || !living(s, a) || !living(s, b)) return;
    const key = pair(a, b);
    const next = boundedDistance(s,a,b,value);
    const previous = s.distance[key];
    s.distance[key] = next;
    if (previous !== next) note(s, `${NAMES[a]} ↔ ${NAMES[b]}距离 ${previous} → ${next}。`,'effect',{ edge:[a,b], value:next-previous, unit:'距离' });
    return { previous, next };
  }

  function shift(s, a, b, delta) { return relation(s, a, b, distance(s, a, b) + delta); }

  function heal(s, id, amount) {
    const role = s.roles[id];
    if (role.out || has(s, id, 'rumor')) return 0;
    const gain = Math.min(amount, role.max - role.hp);
    if (gain > 0) {
      role.hp += gain;
      note(s, `${NAMES[id]}恢复 ${gain} 点心气（${role.hp}/${role.max}）。`,'effect',{ target:id, value:gain, unit:'心气' });
    }
    return gain;
  }

  function game(seed = (Math.random() * 0x100000000) >>> 0, identity) {
    const make = (id, max) => ({ id, hp: max, max, hand: [], flags: [], gear: [], turns: 0, turnsDone:0, hurt:0, out: false });
    const s = { seed, rng: random(seed ^ 0x275a16bd), deckRng: random(seed ^ 0x9e3779b9), round: 1, who: B, phase: '打卡', log: [], inFlight: new Map(), distance: {}, last: null, playSerial:0, actions:0, spent:new Set(), playExpired:false, split: false, outcome: null, turn:0, roles: { [B]: make(B, 6), [P]: make(P, 4), [C]: make(C, 4) }, decks: { B: { draw: [], discard: [] }, S: { draw: [], discard: [] } } };
    s.identity = identity ?? (random(seed ^ 0x16ae7b39)() < .5 ? 'good' : 'bad');
    for (const [a, b] of [[B, P], [B, C], [P, C]]) s.distance[pair(a, b)] = 2;
    for (const entry of Object.values(DB)) {
      const pool = s.decks[entry.id[0]].draw;
      for (let copy = 1; copy <= entry.copies; copy++) pool.push({ uid: `${entry.id}.${copy}`, code: entry.id });
    }
    for (const deck of Object.values(s.decks)) shuffle(deck.draw, s.deckRng);
    for (const id of IDS) draw(s, id, id === B ? 5 : 4, false);
    const opening = s.roles[P].hand;
    if (!opening.some(openingAttack)) {
      const pile = s.decks.S.draw;
      const attack = pile.findLastIndex(openingAttack);
      const last = opening.length-1;
      [opening[last],pile[attack]] = [pile[attack],opening[last]];
    }
    note(s, '牌桌开局。同事的立场尚未公开。');
    return s;
  }

  function chooseAI(s, id, request) {
    const rng = s.rng;
    if (request.count) {
      const options = request.options.filter((option) => option.value !== 'pass');
      if (request.optional && rng() < (request.decline ?? .12)) return [];
      return options.map((option) => ({ option, score: (option.weight ?? 1) + rng() })).sort((a, b) => b.score - a.score).slice(0, request.count).map(({ option }) => option.value);
    }
    return sample(request.options.filter((option)=>!option.disabled).map((option) => ({ value: option.value, weight: option.weight ?? 1 })), rng);
  }

  function* ask(s, id, request) {
    if (request.count && request.options.length < request.count) return [];
    if (!request.count && request.options.length <= 1) return request.options[0]?.value;
    const choice = { type:'choice', actor:id, ...request };
    if (id !== P) return chooseAI(s,id,choice);
    const cause = request.cause ?? (!request.board && !request.target ? s.effect : null);
    if (cause) {
      choice.cue = { ...cause, responder:id, title:request.title };
      yield { type:'cue', cue:choice.cue };
    }
    return yield choice;
  }

  const option = (value, label, weight, extra = {}) => ({ value, label, weight, ...extra });
  const skip = (label = '放弃', weight = 1) => option('pass', label, weight);

  function handValue(s, id, card) {
    if (workValues[card.code]) return 4;
    if (card.code === 'S04' || card.code === 'B18') return s.roles[id].hp < 3 ? 10 : 6;
    return core(card) ? 5 : 3;
  }

  function* chooseCards(s, id, cards, count, title, optional = false, decline, cause) {
    if (cards.length < count) return [];
    return yield* ask(s, id, { title, count, optional, decline, cause, options: cards.map((card) => option(card.uid, showCard(card), 12 - handValue(s, id, card), { card:card.code, uid:card.uid })) });
  }

  function* cost(s, id, count, title, predicate = () => true, optional = false, cause) {
    const cards = s.roles[id].hand.filter(predicate);
    const chosen = yield* chooseCards(s, id, cards, count, title, optional, undefined, cause);
    if (chosen.length !== count) return false;
    for (const uid of chosen) drop(s, id, uid);
    note(s, `${NAMES[id]}弃置 ${count} 张牌。`);
    return true;
  }

  function randomDiscard(s, id, count) {
    let removed = 0;
    while (s.roles[id].hand.length && removed < count) {
      const hand = s.roles[id].hand;
      drop(s, id, hand[Math.floor(s.rng() * hand.length)].uid);
      removed++;
    }
    if (removed) note(s, `${NAMES[id]}随机弃置 ${removed} 张牌。`);
  }

  function useCard(s, id, uid, mode, target, details) {
    const card = take(s, id, uid);
    s.inFlight.set(card.uid, card);
    displayPlay(s,id,card.code,mode,target,details);
    return card;
  }

  function finishCard(s, card) { if (s.inFlight.delete(card.uid)) discard(s, card); }

  function terminal(s) {
    const colleague = s.roles[C];
    if (!living(s,C) && !colleague.out) {
      colleague.out = true;
      for (const card of [...colleague.hand.splice(0), ...colleague.gear.splice(0)]) discard(s,card);
      for (const flag of [...colleague.flags]) removeFlag(s,C,flag);
      note(s,'同事离职，牌局继续。');
    }
    if (!living(s,P)) {
      s.outcome = !living(s,B) ? 'mutual' : s.identity === 'bad' && living(s,C) && distance(s,B,C) === 1 ? 'promotion' : 'loss';
    } else if (!living(s,B)) s.outcome = 'win';
    return s.outcome;
  }

  function reveal(s, source, target, code, mode='翻开') {
    displayPlay(s,source,code,mode,target);
  }


  const activeKind = (code) => bossMain.has(code) ? 'main' : code==='B04' ? 'heavy' : pressure.has(code) ? 'pressure' : workValues[code] ? 'work' : null;
  const responseOnly = (code) => responses.has(code);
  const staff = (s) => [P,C].filter((id)=>living(s,id));
  const goodFlags = new Set(['attitude','funded','alliance','weak','endure','dodge']);
  const health = (s,id) => s.roles[id].hp;
  const gearCard = (s,id,code) => s.roles[id].gear.find((card)=>card.code===code);
  const liveEdges = (s) => [[B,P],[B,C],[P,C]].filter((edge)=>edge.every((id)=>living(s,id)));

  function targets(s,id,code) {
    const coworkers = staff(s).filter((t)=>t!==id);
    const hand = s.roles[id].hand;
    if (responses.has(code)) return [];
    if (passive.has(code) && gear(s,id,code)) return [];
    if (has(s,id,'pua') && DB[code].category==='摸' && !workValues[code]) return [];
    if (workValues[code] && has(s,id,'attitude')) return [];
    if (code==='B09' || code==='B03') return staff(s).length===2 ? staff(s) : [];
    if (code==='B01' || code==='B02') return staff(s).filter((t)=>distance(s,B,t)>=2);
    if (code==='B04') {
      const candidates=staff(s);
      const preferred=candidates.filter((t)=>distance(s,B,t)===2);
      const farthest=Math.max(...candidates.map((t)=>distance(s,B,t)));
      return preferred.length ? preferred : candidates.filter((t)=>distance(s,B,t)===farthest);
    }
    if (code==='B15') return staff(s).filter((t)=>distance(s,B,t)<=2 && (s.roles[t].gear.length || s.roles[t].workedRound===s.round || s.roles[t].flags.some((flag)=>goodFlags.has(flag.key))));
    if (direct.has(code)) return staff(s);
    if (code==='B06' || code==='B14') return staff(s).length ? [B] : [];
    if (code==='S04' && health(s,id)>=s.roles[id].max) return [];
    if (code==='S05') return IDS.filter((t)=>living(s,t));
    if (code==='S10') return hand.length>=2 && !gear(s,other(id),'S06') ? coworkers.filter((t)=>s.roles[t].hand.length) : [];
    if (code==='S20' && health(s,id)>1 && distance(s,B,id)<3) return [];
    if (['S21','S22'].includes(code) && hand.length<2) return [];
    if (code==='S25' && distance(s,id,B)<2) return [];
    if (code==='S23') return [B,...coworkers].filter((t)=>living(s,t));
    if (bossHit.has(code) || code==='S25') return [B];
    if (code==='S34') return [B,...coworkers].filter((t)=>living(s,t));
    if (['S32','S35'].includes(code)) return coworkers;
    if (code==='S33') return liveEdges(s);
    if (workValues[code] || selfish.has(code)) return [id];
    return [];
  }

  const evidenceCount = (s,id) => gearCard(s,id,'S30')?.charge ?? 0;

  function attackDamage(s,id,code) {
    if (code==='S22') return distance(s,id,B)===3 ? 2 : 1;
    if (code==='S23') return s.roles[B].lastPressureTurn>=Math.max(1,s.roles[B].turns-Number(s.who===B)) ? 2 : 1;
    if (code==='S24') return 1+evidenceCount(s,id);
    if (code==='S26') return Math.max(1,Math.min(3,s.roles[id].hurt));
    return 1;
  }

  function preview(s,id,code,target) {
    if (code==='B03') return `${NAMES[target]}接好活，${NAMES[other(target)]}接坏活。`;
    if (code==='S05') return target===id ? '自己喝，恢复 1 点心气。' : `${NAMES[id]} ↔ ${NAMES[target]}距离 −1，双方各从自己的牌堆摸 1 张。`;
    if (code==='S33') return `这条关系的距离 +1${pair(...target)===pair(B,C) ? '，同事下个个人回合无法恢复心气或摸牌' : ''}。`;
    if (code==='S34') return target===B ? `领导下次派活时翻开，基础伤害 2，${NAMES[id]}与领导的距离设为 3。` : `${NAMES[target]}下次打出干活牌时翻开，基础伤害 2，其与领导的距离设为 3。`;
    if (code==='S35') return `${NAMES[target]} → 领导。优先用其手中能对领导打出的施压牌，否则转嫁负担并使领导失去 1 点心气。`;
    if (code==='S23' && target!==B) return `对${NAMES[target]}造成 1 点伤害，随后其自行弃置 1 张手牌。`;
    return DB[code].rules;
  }

  function projectCard(s,id,code,choice,response=false) {
    const {target=id,edge} = choice;
    const changes = [];
    const show = (anchor,text)=>changes.push({...anchor,text});
    const heart = (who,...deltas)=>{
      const hp=health(s,who);
      const blockedHeal=has(s,who,'rumor') || (has(s,who,'hypocrite') && DB[code].category==='摸');
      const values=[...new Set(deltas.map((delta)=>{
        if (delta>0 && blockedHeal || delta<0 && has(s,who,'dodge')) return hp;
        return Math.max(0,Math.min(s.roles[who].max,hp+delta));
      }))];
      show({target:who},`心气 ${hp} → ${values.join(' 或 ')}`);
    };
    const relationTo = (a,b,value)=>{
      if (a===b || !living(s,a) || !living(s,b)) return;
      const current=distance(s,a,b);
      const next=boundedDistance(s,a,b,value);
      show({edge:[a,b]},`距离 ${current} → ${next}`);
    };
    const relationBy = (a,b,amount)=>relationTo(a,b,distance(s,a,b)+amount);

    if (response) {
      if (code==='S04') heart(id,1);
      if (['S11','S15'].includes(code)) relationBy(id,B,1);
      if (code==='S14') heart(B,-2);
      if (code==='S16' && target===B) heart(B,distance(s,id,B)===3?-2:-1);
      if (code==='S16' && target!==B) relationBy(target,B,1);
      return changes;
    }

    if (code==='S23' && target!==B) heart(target,-peerDamage(s,id,target));
    else if (bossHit.has(code)) {
      if (code==='S21') relationBy(id,B,-1);
      if (code==='S23' && attackDamage(s,id,code)===2) relationBy(id,B,1);
      if (has(s,B,'backing')) show({target:B},'本轮首次施压会被挡下');
      else if (code==='S21') heart(B,-1,0);
      else {
        heart(B,-attackDamage(s,id,code));
        if (['S22','S23','S24'].includes(code) && s.roles[B].gear.length) show({target:B},'可拆领导装备');
      }
      if (code==='S27' && !has(s,B,'backing')) {
        relationBy(B,other(id),1);
        relationBy(id,other(id),-1);
      }
    }
    if (['S01','S02'].includes(code)) relationBy(id,B,-1);
    if (code==='S02') heart(id,-1);
    if (code==='S03') relationBy(id,B,1);
    if (['S03','S04','S09','S10'].includes(code) || code==='S05' && id===target) heart(id,1);
    if (code==='S10') heart(target,1);
    if (['S05','S10'].includes(code) && id!==target) relationBy(id,target,-1);
    if (['S19','S20'].includes(code)) relationTo(id,B,2);
    if (code==='S32') relationTo(id,target,1);
    if (code==='S33' && edge) relationBy(...edge,1);
    if (code==='S36' && distance(s,id,B)>2) relationTo(id,B,2);
    return changes;
  }

  const activeFee = (s,id) => flags(s,id,'retaliation')[0]?.layers ?? 0;

  function moves(s,id,bonus=false) {
    if (!bonus && s.actions>=RULES.activeCards) return [];
    return s.roles[id].hand.flatMap((card)=>{
      const kind = activeKind(card.code);
      if (!bonus && s.spent.has(kind)) return [];
      if (!bonus && s.roles[id].hand.length<1+activeFee(s,id)+Number(['S21','S22'].includes(card.code))) return [];
      if (id===C && card.code==='S19' && distance(s,id,B)===2) return [];
      const destinations = targets(s,id,card.code);
      if (!destinations.length) return [];
      const weight = id===B ? (kind ? 10 : card.code==='B13' && health(s,B)>=5 ? 1 : 4)
        : (card.code==='S23' ? (bad(s,id) ? 12 : 10) : bossHit.has(card.code) ? (bad(s,id) ? 2 : 10)
          : card.code==='S04' ? 10 : workValues[card.code] ? 3 : 5);
      return [option(card.uid,showCard(card),weight,{ card:card.code,uid:card.uid,targets:destinations.map((t)=>Array.isArray(t)?{edge:t}:{target:t}) })];
    });
  }

  function* pickTarget(s,id,card,destinations) {
    const weights = card.code==='B03' ? [0,4,1,0] : card.code==='B02' ? [0,0,1,4] : [0,2,2,3];
    const targetName = (target)=>target===id?'自己':NAMES[target];
    const choices = destinations.map((t,index)=>{
      if (Array.isArray(t)) return option(index,t.map(targetName).join(' ↔ '),t.includes(id)?1:4,{ edge:t,preview:preview(s,id,card.code,t) });
      const weight = card.code==='B04' ? 1 : id===B ? weights[distance(s,B,t)] : card.code==='S05' ? (t===id && health(s,id)<s.roles[id].max ? 6 : t===B && !bad(s,id) ? 1 : 3) : card.code==='S23' && id===C ? (t===P)===bad(s,id)?6:1 : 1;
      return option(index,targetName(t),weight,{ target:t,preview:preview(s,id,card.code,t) });
    });
    if (!choices.some((o)=>o.weight)) choices.forEach((o)=>o.weight=1);
    if (choices.length>1 && id===P) choices.push(skip('取消选目标'));
    const pick = yield* ask(s,id,{ title:card.code==='S35'?'选择代为出牌的同事':`为【${cardName(card.code)}】选择目标`,target:true,uid:card.uid,options:choices });
    return destinations[pick];
  }

  function* react(s,id,codes,title, settings={}) {
    if (s.roles[id].out || (!settings.rescue && (settings.target===B || s.effect?.actor===B) && has(s,id,'silence'))) return;
    const cards = s.roles[id].hand.filter((card)=>codes.includes(card.code) && !(card.code==='S04' && has(s,id,'pua')));
    const cash = id===P && living(s,id) && gearCard(s,id,'S30')?.charge;
    const value = yield* ask(s,id,{ title,response:true,options:[
      ...cards.map((card)=>option(card.uid,showCard(card),settings.weight?.(card.code) ?? 5,{card:card.code,uid:card.uid})),
      ...(cash?[option('evidence','先弃置搜资举证，再处理本次响应')]:[]),skip(settings.pass??'不响应',settings.decline??2)] });
    if (value==='evidence') {
      reveal(s,id,id,'S30','弃置');
      yield {type:'tick',reason:'card'};
      yield* gather(s,id);
      return yield* react(s,id,codes,title,settings);
    }
    if (!value || value==='pass') {
      if (cards.length) note(s,`${NAMES[id]}没有打出响应牌。`,'response');
      return;
    }
    const entry = s.roles[id].hand.find((card)=>card.uid===value);
    const target = settings.targetFor ? settings.targetFor(entry.code) : settings.target ?? s.effect?.actor;
    const card = useCard(s,id,value,'响应',target,{ response:true });
    yield { type:'tick',reason:'card' };
    finishCard(s,card);
    if (card.code==='S04' && caught(s,id,card.code)) return;
    return card.code;
  }

  function caught(s,id,code) {
    if (id===B || DB[code].category!=='摸' || workValues[code]) return false;
    const role=s.roles[id];
    if (role.fishTurn!==s.turn) {
      role.fishTurn=s.turn;
      role.fishPlayed=0;
    }
    role.fishPlayed++;
    if (role.fishPlayed<2 || !gear(s,B,'B12') || gear(s,id,'S06')) return false;
    note(s,`【随时查岗】抓到${NAMES[id]}，本次牌效失效。`);
    return true;
  }

  function* thanks(s,id) {
    if (id===B || !living(s,B)) return false;
    const answer = yield* react(s,B,['B16'],'领导可以抢走下属本次收益',{target:id});
    if (!answer) return false;
    draw(s,B,1,'B16');
    if (distance(s,B,id)===1) randomDiscard(s,id,1);
    else shift(s,B,id,-1);
    note(s,`【谢主隆恩】取消${NAMES[id]}本次收益。`);
    return true;
  }

  function* grant(s,id,amounts,source=s.effect?.code,intercept=true) {
    const canHeal = amounts.heal && health(s,id)<s.roles[id].max && !(has(s,id,'hypocrite') && DB[source]?.category==='摸');
    const canDraw = amounts.draw && (living(s,id) || canHeal);
    if (has(s,id,'rumor')) {
      if (canHeal) note(s,`${NAMES[id]}受谣言限制，无法恢复心气。`);
      if (canDraw) draw(s,id,amounts.draw,source);
      return;
    }
    if (amounts.heal && !canHeal && health(s,id)<s.roles[id].max) note(s,`${NAMES[id]}受「表里不一」影响，摸鱼不能恢复心气。`);
    if ((canHeal || canDraw) && intercept && (yield* thanks(s,id))) return;
    if (canHeal) heal(s,id,amounts.heal);
    if (canDraw) draw(s,id,amounts.draw,source);
  }

  function hurt(s,id,amount,actor) {
    const previous = health(s,id);
    const loss = Math.min(previous,Math.max(0,amount));
    if (!loss) return 0;
    const role = s.roles[id];
    role.hp -= loss;
    role.hurt += loss;
    if (actor===B) role.bossDamageRound = s.round;
    note(s,`${NAMES[id]}失去 ${loss} 点心气（${role.hp}/${role.max}）。`,'effect',{ target:id,value:-loss,unit:'心气' });
    return loss;
  }

  function* life(s,id,previous) {
    const fallback = flags(s,id,'fallback')[0];
    if (health(s,id)<=1 && fallback) {
      reveal(s,id,id,'S37');
      yield { type:'tick',reason:'card' };
      removeFlag(s,id,fallback);
      yield* grant(s,id,{heal:2},'S37',false);
      if (living(s,id)) yield* grant(s,id,{draw:2},'S37');
    }
    if (living(s,id)) return;
    if (gear(s,id,'S07') && (yield* cost(s,id,2,'无可替代 · 弃 2 张牌保住 1 点心气',undefined,true))) heal(s,id,1);
    if (!living(s,id)) {
      const code = yield* react(s,id,['S04','S20'],'心气归零 · 请选择求生牌',{rescue:true});
      if (code==='S20') {
        yield* grant(s,id,{heal:Math.max(1,previous)},code,false);
        if (living(s,id)) setDodge(s,id);
      } else if (code) yield* grant(s,id,{heal:1},code,false);
    }
    if (id===P && !living(s,P) && s.identity==='good' && living(s,C) && distance(s,C,P)<=2 && !has(s,P,'alone')) {
      if (yield* react(s,C,['S04'],`同事可以用【${cardName('S04')}】救你`,{target:P,rescue:true})) yield* grant(s,P,{heal:1},'S04',false);
    }
  }

  function setDodge(s,id) {
    relation(s,id,B,2);
    add(s,id,'dodge',Infinity,{expiresRound:s.round});
  }

  function* weaken(s,id) {
    const flag = flags(s,id,'weak')[0];
    if (!flag) return false;
    flag.layers--;
    note(s,`${NAMES[id]}消耗 1 层示弱（剩 ${flag.layers} 层）。`);
    if (!flag.layers) {
      removeFlag(s,id,flag);
      hurt(s,B,1,id);
      shift(s,id,B,-1);
    }
    return true;
  }

  function* damage(s,id,amount,actor,settings={}) {
    if (!living(s,id) || amount<=0 || !settings.unpreventable && has(s,id,'dodge')) return;
    if (id!==B && actor===B && !settings.unpreventable) {
      const endure = flags(s,id,'endure').some((flag)=>flag.beginsRound===s.round && s.who===B);
      if (endure) amount--;
      const ally = other(id);
      if (amount>0 && has(s,id,'alliance') && has(s,ally,'alliance') && supportOK(s,ally,id)
        && (yield* cost(s,ally,1,`工人联盟 · 弃 1 张牌替${NAMES[id]}抵消伤害`,undefined,true))) return;
    }
    if (id!==B && !settings.fixed && !settings.unpreventable && amount>0 && (yield* weaken(s,id))) amount--;
    const previous = health(s,id);
    if (hurt(s,id,amount,actor)) yield* life(s,id,previous);
  }

  function blameTarget(s,preferredTarget) {
    return sample(staff(s).map((target)=>({value:target,weight:target===preferredTarget?3:1})),s.rng);
  }

  function* passBlame(s,t) {
    if (!t) return;
    const parent=s.effect;
    s.effect={actor:B,target:t,code:'B18'};
    try {
      note(s,`领导将黑锅交给${NAMES[t]}。`,'response');
      yield* emergencyDraw(s,t);
      if (canExplain(s,t) && (yield* react(s,t,['S12'],'嫁祸于人 · 可弃牌免除背锅',{target:B})) && (yield* explain(s,t))) {
        note(s,`${NAMES[t]}澄清了本次背锅。`,'effect');
        return;
      }
      yield* damage(s,t,1,B,{unpreventable:true});
      shift(s,B,t,1);
    } finally {
      s.effect=parent;
    }
  }

  function* againstBoss(s,id,code,amount,apply,settings={}) {
    if (!living(s,B)) return;
    const category = DB[code].category;
    if (category==='压' && has(s,B,'backing')) {
      clean(s,B,'backing');
      note(s,'「我有后台」挡下本轮首次下属施压，免疫已消耗。','effect');
      return;
    }
    const permits = [];
    if (category!=='反') {
      if (amount>0 && settings.healthLoss) permits.push('B18');
      if (amount>0 && !settings.healthLoss || apply) {
        if (code!=='S24') permits.push('B17');
        if (!settings.healthLoss) permits.push('B20');
      }
      if (category==='压' && settings.active) permits.push('B19');
      if (amount>0 && !settings.healthLoss) permits.push('B18');
    }
    const reply = yield* react(s,B,permits,'领导可以防御或反制',{targetFor:(response)=>response==='B18'?blameTarget(s,id):id});
    if (reply==='B17') {
      draw(s,B,1,reply);
      const due=s.roles[B].turns+1;
      const debt=flags(s,B,'debt').find((flag)=>flag.until===due);
      if (debt) debt.layers++;
      else add(s,B,'debt',1,{stack:true,layers:1});
      return;
    }
    if (reply==='B18') {
      yield* passBlame(s,s.last.target);
      return;
    }
    if (reply==='B19') {
      if (amount>0) yield* damage(s,id,amount,B,{unpreventable:true});
      if (settings.reflect) settings.reflect();
      return;
    }
    if (reply==='B20') {
      yield* damage(s,id,Math.max(1,amount),B,{unpreventable:true});
      if (s.who===id) add(s,id,'retaliation',0,{layers:activeFee(s,id)+1});
    }
    if (amount) yield* damage(s,B,amount,id,{unpreventable:settings.healthLoss});
    if (apply) yield* apply();
  }

  function* bossHeartLoss(s,amount,source) {
    if (!living(s,B) || !amount) return;
    if (yield* react(s,B,['B18'],'领导即将失去心气，可转嫁黑锅',{targetFor:()=>blameTarget(s,source)})) yield* passBlame(s,s.last.target);
    else yield* damage(s,B,amount,source,{unpreventable:true});
  }

  function* springAttachment(s,id) {
    const trap = flags(s,id,'attachment')[0];
    if (!trap) return;
    const parent=s.effect;
    s.effect={actor:trap.owner,target:id,code:'S34'};
    try {
      reveal(s,trap.owner,id,'S34');
      yield {type:'tick',reason:'card'};
      removeFlag(s,id,trap);
      if (id===B) {
        yield* againstBoss(s,trap.owner,'S34',2,function* (){ relation(s,trap.owner,B,3); });
        return;
      }
      const answer=yield* react(s,id,['S14','S16'],'请君入瓮 · 可响应',{target:trap.owner});
      if (!answer) {
        yield* damage(s,id,2,trap.owner);
        relation(s,id,B,3);
      } else if (answer==='S14') yield* againstBoss(s,id,'S14',2);
      else {
        randomDiscard(s,trap.owner,1);
        shift(s,trap.owner,B,1);
      }
    } finally {
      s.effect=parent;
    }
  }

  function* workPlayed(s,id,card,active) {
    yield* springAttachment(s,id);
    if (!living(s,id)) return false;
    if (card.code==='S02') {
      yield* damage(s,id,1,id,{unpreventable:true});
      if (!living(s,id)) return false;
    }
    if (active) {
      if (card.code==='S01') {
        if (distance(s,id,B)===1) yield* grant(s,id,{draw:1});
        shift(s,id,B,-1);
      } else if (card.code==='S02') {
        yield* grant(s,id,{draw:2});
        shift(s,id,B,-1);
      } else {
        yield* grant(s,id,{draw:1,heal:1});
        shift(s,id,B,1);
      }
    } else if (card.code==='S03') shift(s,id,B,1);
    if (['S01','S02'].includes(card.code) && gear(s,id,'S07')) yield* grant(s,id,{draw:1},'S07');
    return true;
  }

  function* payment(s,id,units,code,extra={}) {
    if (!living(s,id) || has(s,id,'silence')) return false;
    if (units>0 && (yield* weaken(s,id))) units--;
    if (units>0) {
      const fee = Number(code!=='B14' && gear(s,B,'B11'));
      const distanceToBoss = distance(s,id,B);
      const cards = s.roles[id].hand.filter((card)=>workValues[card.code]
        || (card.code==='S11' && distanceToBoss<=2 && !extra.grudge && !extra.responded));
      const combinations = cards.filter((c)=>(workValues[c.code]??1)>=units).map((c)=>[c]);
      if (units===2) {
        const singles = cards.filter((c)=>c.code!=='S02');
        for (let i=0;i<singles.length;i++) for (let j=i+1;j<singles.length;j++) {
          if (singles[i].code!=='S11' || singles[j].code!=='S11') combinations.push([singles[i],singles[j]]);
        }
      }
      const alt = extra.alt && extra.alt+fee;
      const choices = combinations.map((combo,index)=>{
        const workUids = combo.map(({uid})=>uid);
        const supplied = combo.reduce((total,card)=>total+(workValues[card.code]??1),0);
        const heartCost = combo.some(({code})=>code==='S02') ? ' · 心气 −1' : '';
        const label = `${combo.map(showCard).join(' ＋ ')} · 抵 ${supplied} 份${heartCost}${fee?` · 共用 ${combo.length+fee} 张（另弃 1）`:''}`;
        return option(index,label,combo.length===1?7:4,{workUids,disabled:s.roles[id].hand.length<combo.length+fee});
      });
      const selected = yield* ask(s,id,{
        title:`【${cardName(code)}】交 ${units} 份工作`,
        response:true,options:[...choices,...(alt?[option('alt',`弃 ${alt} 张手牌${fee?'（含额外弃牌）':''}`,3,
          {disabled:s.roles[id].hand.length<alt})]:[]),skip('不交工作',1)]
      });
      if (selected==='pass' || selected===undefined) {
        note(s,`${NAMES[id]}没有交足 ${units} 份工作。`);
        return false;
      }
      if (selected==='alt') {
        if (!(yield* cost(s,id,alt,'选择用来替代工作的手牌'))) return false;
      } else {
        const choice=choices[selected];
        const {hand}=s.roles[id];
        if (!choice || choice.disabled || hand.length<choice.workUids.length+fee
          || !choice.workUids.every((uid)=>hand.some((card)=>card.uid===uid))) return false;
        const reserved = choice.workUids.map((uid)=>{
          const card=take(s,id,uid);
          s.inFlight.set(card.uid,card);
          return card;
        });
        if (fee) yield* cost(s,id,fee,'词不达意 · 额外弃置 1 张手牌');
        let paid = 0;
        for (const card of reserved) {
          if (living(s,id)) {
            displayPlay(s,id,card.code,'交活',B,{response:true});
            yield {type:'tick',reason:'card'};
            if (card.code==='S11') {
              shift(s,id,B,1);
              paid++;
            } else if (yield* workPlayed(s,id,card,false)) paid+=workValues[card.code];
          }
          finishCard(s,card);
        }
        if (paid<units) return false;
      }
    }
    s.roles[id].workedRound=s.round;
    note(s,`${NAMES[id]}交付成功。`);
    if (extra.reward && living(s,id) && !(yield* thanks(s,id))) {
      const reward = yield* ask(s,id,{title:'好活交付 · 选择奖励',options:[option('draw','摸 2 张牌',4),option('heal','恢复 1 点心气',health(s,id)<s.roles[id].max?5:0)]});
      yield* grant(s,id,reward==='draw'?{draw:2}:{heal:1},code,false);
    }
    return true;
  }

  function* emergencyDraw(s,id) {
    if (id!==P || !living(s,P) || s.roles[P].hand.length || s.roles[P].emergencyRound===s.round || has(s,P,'rumor')) return;
    const {draw:available,discard:used}=s.decks.S;
    if (!available.length && !used.length) return;
    const choice=yield* ask(s,P,{title:'空手应急 · 本轮可立即摸 1 张牌',response:true,options:[
      option('emergencyDraw','立即摸 1 张牌',6),skip('留到本轮后面')],
    });
    if (choice!=='emergencyDraw') return;
    s.roles[P].emergencyRound=s.round;
    draw(s,P,1,'空手应急');
  }

  function canExplain(s,id) {
    if (gear(s,B,'B11')) return false;
    const {hand}=s.roles[id];
    if (id===P && hand.length===1 && hand[0].code==='S12') {
      note(s,'【解释清楚】还需额外弃置 1 张手牌，当前费用不足。','response');
    }
    return hand.length>=2;
  }

  function* explain(s,id) {
    const paid=yield* cost(s,id,1,'解释清楚 · 弃置 1 张手牌');
    if (paid && distance(s,B,id)===1) yield* grant(s,id,{draw:1},'S12');
    return paid;
  }

  function* bossEffect(s,id,code,settings={}) {
    if (!living(s,id) || !living(s,B)) return;
    const kind = DB[code].category;
    const { group=false,garbage=false,redirected=false } = settings;
    const job = settings.job ?? (jobs.has(code) && !group);
    let amount = settings.amount ?? 0;
    const parent = s.effect;
    s.effect = {actor:B,target:id,code,concealed:settings.concealed};
    try {
      const evidence = gearCard(s,id,'S30');
      if (evidence && !settings.repeated && ['压','机'].includes(kind) && evidence.charge<2) {
        evidence.charge++;
        if (id===P) note(s,`【搜资举证】积累 1 层黑料（${evidence.charge}/2）。`);
      }
      if (!settings.repeated && kind==='压' && has(s,id,'funded')) {
        note(s,`「带资进组」使领导先扣 1 点心气。`);
        yield* bossHeartLoss(s,1,id);
        if (!living(s,B) || !living(s,id)) return;
      }
      if (kind==='机' && has(s,id,'funded')) {
        note(s,`${NAMES[id]}的「带资进组」免疫本次心机。`);
        return;
      }
      if (job && has(s,id,'attitude')) {
        note(s,`「态度积极」让${NAMES[id]}免接本次派活。`);
        return;
      }
      const grudge = kind==='压' && flags(s,id,'grudge')[0];
      if (grudge) {
        removeFlag(s,id,grudge);
        note(s,`【记仇】翻开，${NAMES[id]}本次所受伤害 +1。`);
      }
      amount += Number(Boolean(grudge));
      if (job || jobs.has(code) || amount>0 || garbage) yield* emergencyDraw(s,id);
      const scheduleGear = job && !group ? gearCard(s,id,'S08') : undefined;
      if (scheduleGear && !has(s,id,'silence')) {
        const t=other(id);
        const schedule=yield* ask(s,id,{title:'需要排期 · 延后或转嫁后弃置装备',response:true,options:[
          option('delay','排期延后，免交活，距领导 +1',5),
          ...(!redirected&&living(s,t)?[option('transfer',`转嫁给${NAMES[t]}，同事距离 +1`,3)]:[]),skip('照常处理')]});
        if (schedule==='delay' || schedule==='transfer') {
          note(s,`${NAMES[id]}${schedule==='delay'?'延后排期':`将派活转给${NAMES[t]}`}。`);
          dropGear(s,id,scheduleGear);
          if (schedule==='delay') shift(s,id,B,1);
          else {
            shift(s,id,t,1);
            yield* bossEffect(s,t,code,{...settings,redirected:true});
          }
          return;
        }
      }
      const permits=[];
      if (!job && (amount>0 || code==='B05') && canExplain(s,id)) permits.push('S12');
      if (kind==='压') permits.push('S13');
      if (kind==='压' || settings.trap) permits.push('S14');
      if (kind==='机') permits.push('S15');
      if (kind==='压' && !group) permits.push('S16');
      if (job) permits.push('S17','S18');
      if (group && amount>0) permits.push('S19');
      if (!group && !job && !grudge && kind==='压' && amount>0 && distance(s,id,B)<=2) permits.push('S11');
      const label = settings.concealed ? '暗置牌' : cardName(code);
      const answer=yield* react(s,id,permits,`【${label}】→ ${NAMES[id]} · 可响应`,{target:B});
      if (answer==='S11') {
        amount--;
        shift(s,id,B,1);
      }
      if (answer==='S12' && (yield* explain(s,id))) {
        if (code==='B05') {
          note(s,`${NAMES[id]}通过【解释清楚】免除了本次煤气灯效应。`,'effect');
          return;
        }
        amount=0;
      }
      if (answer==='S13') {
        add(s,id,'endure',Infinity,{beginsRound:s.round+1,expiresRound:s.round+1});
        yield* grant(s,id,{draw:2},answer);
      }
      if (answer==='S14' || answer==='S16') {
        yield* againstBoss(s,id,answer,answer==='S14'||distance(s,id,B)===3?2:1);
        return;
      }
      if (answer==='S15') {
        for (const key of negatives) clean(s,id,key);
        shift(s,id,B,1);
        return;
      }
      if (answer==='S17') {
        const t=other(id);
        const pick=yield* ask(s,id,{title:'背靠大树 · 反击或转交',response:true,options:[
          option('hit','让领导失去 1 点心气',5),...(!redirected&&living(s,t)?[option('transfer',`转给${NAMES[t]}，其与领导距离 +1`,3)]:[])]});
        if (pick==='hit') yield* againstBoss(s,id,answer,1);
        else {
          shift(s,t,B,1);
          yield* bossEffect(s,t,code,{...settings,redirected:true});
        }
        return;
      }
      if (answer==='S18') {
        yield* grant(s,id,{draw:1},answer);
        return;
      }
      if (answer==='S19') return;
      if (group && code==='B06' && amount>0 && s.roles[id].hand.length>=4 && (yield* cost(s,id,2,'心情不好·全员受罪 · 可弃 2 张牌抵消',undefined,true))) return;
      if (job) {
        const paid = yield* payment(s,id,settings.units??1,code,{alt:code==='B02'?2:0,grudge,reward:settings.good,responded:Boolean(answer)});
        if (!living(s,id)) return;
        if (paid) {
          if (code==='B02') draw(s,B,2,code);
          if (settings.good || code==='B04') shift(s,id,B,-1);
          return true;
        }
        if (!answer && amount>0 && canExplain(s,id) && (yield* react(s,id,['S12'],'派活失败 · 可弃牌澄清伤害',{target:B}))
          && (yield* explain(s,id))) amount=0;
        if (!amount) {
          if (settings.distanceUp && settings.amount>0) shift(s,id,B,1);
          return;
        }
      }
      if (garbage) {
        const worn=s.roles[id].gear;
        const hand=s.roles[id].hand;
        const options=[...worn.map((card)=>option(card.uid,`弃置装备【${cardName(card.code)}】`,1,{card:card.code})),
          ...hand.map((card)=>option(card.uid,`弃置手牌 ${showCard(card)}`,3,{card:card.code,uid:card.uid}))];
        const uid=yield* ask(s,id,{title:'差异分工 · 坏活须弃置 1 张牌',options});
        const permanent=worn.find((card)=>card.uid===uid);
        if (permanent) discard(s,worn.splice(worn.indexOf(permanent),1)[0]);
        else if (uid) drop(s,id,uid);
        if (uid) note(s,`${NAMES[id]}为坏活弃置了 1 张牌。`);
        relation(s,id,B,settings.badDistance);
      }
      if (settings.apply && living(s,id) && living(s,B)) yield* settings.apply(id);
      if (amount>0) {
        yield* damage(s,id,code==='B01'?Math.min(3,amount):amount,B);
        if (settings.distanceUp) shift(s,id,B,1);
      }
      return true;
    } finally {
      s.effect=parent;
    }
  }

  function dropGear(s,id,card) {
    const equipment=s.roles[id].gear;
    const index=equipment.indexOf(card);
    if (index<0) return;
    equipment.splice(index,1);
    discard(s,card);
    note(s,`${NAMES[id]}弃置【${cardName(card.code)}】。`);
  }

  function equip(s,id,card) {
    s.inFlight.delete(card.uid);
    if (card.code==='S30') card.charge=0;
    if (timedGear.has(card.code)) card.expiresRound=s.round+2;
    s.roles[id].gear.push(card);
    if (card.code!=='S30' || id===P) note(s,`${NAMES[id]}放置【${cardName(card.code)}】。`);
  }

  function* gather(s,id) {
    const card=gearCard(s,id,'S30');
    if (!card) return;
    const count=card.charge;
    dropGear(s,id,card);
    yield* grant(s,id,{draw:count},'S30');
  }

  function* bossCard(s,card,t) {
    const {code}=card;
    if (jobs.has(code)) {
      yield* springAttachment(s,B);
      if (!living(s,B) || !living(s,P)) return;
    }
    const far=distance(s,B,t)===3;
    const farBonus=Number(far);
    if (passive.has(code)) equip(s,B,card);
    else if (code==='B01') {
      const bonus = far || s.roles[t].hand.length<=1;
      yield* bossEffect(s,t,code,{amount:2+Number(bonus)});
      relation(s,B,t,3);
    } else if (code==='B02') {
      yield* bossEffect(s,t,code,{amount:1+farBonus,distanceUp:true});
    } else if (code==='B03') {
      const unlucky=other(t);
      const reset=distance(s,B,unlucky)===1?2:3;
      note(s,`好活交给${NAMES[t]}，坏活交给${NAMES[unlucky]}。`);
      yield* bossEffect(s,t,code,{good:true});
      yield* bossEffect(s,unlucky,code,{job:false,garbage:true,badDistance:reset});
    } else if (code==='B04') {
      yield* bossEffect(s,t,code,{units:2,amount:1});
    } else if (code==='B05') {
      yield* bossEffect(s,t,code,{job:false,amount:distance(s,B,t)===1?0:1,apply:function* (id){
        relation(s,B,id,1);
        add(s,id,'pua',1);
      }});
    } else if (code==='B06') {
      for (const id of staff(s)) yield* bossEffect(s,id,code,{group:true,amount:1});
      if (living(s,B)) heal(s,B,1);
    } else if (code==='B07') {
      yield* bossEffect(s,t,code,{job:false,concealed:true,apply:function* (id){ add(s,id,'urgent',1,{card,hidden:true,owner:B}); }});
    } else if (code==='B08') {
      yield* bossEffect(s,t,code,{apply:function* (id){ relation(s,B,id,1); add(s,id,'hypocrite',2,{source:code}); }});
    } else if (code==='B09') {
      if (has(s,P,'alliance') && has(s,C,'alliance')) {
        note(s,'工人联盟使本次挑拨离间无效。');
        return;
      }
      yield* bossEffect(s,P,code,{apply:function* (){
        relation(s,P,C,3);
        add(s,P,'alone',Infinity,{expiresRound:s.round});
      }});
      if (!living(s,B)) return;
      yield* bossEffect(s,C,code,{apply:function* (){
        s.split=true;
        yield* grant(s,C,{draw:2});
        shift(s,B,C,-1);
        if (bad(s,C) && living(s,P)) {
          const options=moves(s,C,true).filter((move)=>['压','机'].includes(DB[move.card].category)
            && move.targets.some((entry)=>entry.target===P||entry.edge?.includes(P)));
          const uid=yield* ask(s,C,{title:'笑面虎 · 可趁机对你出牌',options:[...options,skip()]});
          if (uid && uid!=='pass') {
            const entry=options.find((move)=>move.uid===uid);
            const victim=entry.targets.find((destination)=>destination.target===P) ?? entry.targets.find((destination)=>destination.edge?.includes(P));
            yield* execute(s,C,uid,victim.target??victim.edge,'追击',true);
          }
        }
      }});
    } else if (code==='B10') {
      yield* bossEffect(s,t,code,{apply:function* (id){ shift(s,B,id,-1); add(s,id,'grudge',Infinity,{hidden:true}); }});
    } else if (code==='B13') {
      heal(s,B,1);
      add(s,B,'backing',Infinity,{expiresRound:s.round});
    } else if (code==='B14') {
      let rewards=0;
      for (const id of staff(s)) {
        if (!living(s,B)) break;
        s.effect={actor:B,target:id,code};
        yield* emergencyDraw(s,id);
        if (yield* payment(s,id,1,code,{alt:1})) rewards++;
        else add(s,id,'drawPenalty',Infinity,{expiresRound:s.round,source:code});
      }
      if (living(s,B)) heal(s,B,Math.min(2,rewards));
    } else if (code==='B15') {
      const applied = yield* bossEffect(s,t,code,{amount:1+farBonus,apply:function* (id){
        const r=s.roles[id];
        const buffs=r.flags.filter((flag)=>goodFlags.has(flag.key));
        const items=[...r.gear.map((item)=>option(item.uid,cardName(item.code),4,{card:item.code})),
          ...buffs.map((flag,index)=>option(index,titles[flag.key],3))];
        const pick=yield* ask(s,B,{title:'过河拆桥 · 选择夺走的装备或状态',options:items});
        if (typeof pick==='number') {
          note(s,`${NAMES[id]}失去「${titles[buffs[pick].key]}」。`);
          removeFlag(s,id,buffs[pick]);
        } else if (pick) dropGear(s,id,r.gear.find((item)=>item.uid===pick));
        else randomDiscard(s,id,1);
      }});
      if (applied) heal(s,B,1);
    }
  }

  function* trade(s,id,t) {
    const mole=[id,t].find((who)=>bad(s,who));
    const victim=mole===id?t:id;
    if (gear(s,t,'S06') || (mole && gear(s,victim,'S06'))) {
      note(s,'与世隔绝拦下了礼尚往来。');
      return;
    }
    const pick=function* (who) {
      const hand=s.roles[who].hand;
      if (mole && who===victim) {
        const cores=hand.filter(core);
        if (cores.length) return cores[Math.floor(s.rng()*cores.length)].uid;
      }
      return (yield* chooseCards(s,who,hand,1,'交换 1 张手牌'))[0];
    };
    const first=yield* pick(id);
    const second=yield* pick(t);
    if (!first || !second) return;
    const a=take(s,id,first);
    const b=take(s,t,second);
    s.roles[t].hand.push(a);
    s.roles[id].hand.push(b);
    note(s,`${NAMES[id]}和${NAMES[t]}各交换 1 张手牌。`);
    if (mole) add(s,victim,'informant',1,{hidden:true,owner:mole});
    yield* grant(s,id,{heal:1});
    yield* grant(s,t,{heal:1});
    shift(s,id,t,-1);
  }

  function* staffAttack(s,id,code) {
    const total=attackDamage(s,id,code);
    if (code==='S21') {
      if (!(yield* cost(s,id,1,'向上管理 · 弃置 1 张其他手牌'))) return;
      shift(s,id,B,-1);
      const reply=yield* ask(s,B,{title:'向上管理 · 领导二选一',options:[option('hurt','失去 1 点心气',health(s,B)>2?4:1),option('skip','跳过下次摸牌',3)]});
      yield* againstBoss(s,id,code,reply==='hurt'?1:0,reply==='skip'?function* (){add(s,B,'skipDraw',1);}:undefined,
        {active:true,healthLoss:reply==='hurt',reflect:reply==='skip'?()=>add(s,id,'skipDraw',1):undefined});
      return;
    }
    if (code==='S22') {
      const uid=(yield* chooseCards(s,id,s.roles[id].hand,1,'越级举报 · 亮出一张手牌'))[0];
      const shown=s.roles[id].hand.find((card)=>card.uid===uid);
      if (!shown) return;
      reveal(s,id,B,shown.code,'亮出');
      yield {type:'tick',reason:'card'};
    }
    if (['S22','S23','S24'].includes(code)) {
      const equipment=s.roles[B].gear;
      const strip = equipment.length && (code==='S24' || (yield* ask(s,id,{title:`【${cardName(code)}】选择效果`,options:[
        option('damage',`造成 ${total} 点基础伤害`,health(s,B)<=total?8:4),
        option('strip','拆除领导 1 件装备',5),
      ]}))==='strip');
      const gearUid=strip?(yield* ask(s,id,{title:'选择要拆除的领导装备',
        options:equipment.map((item)=>option(item.uid,cardName(item.code),4,{card:item.code}))})):undefined;
      const hits=strip && code!=='S24'?0:total;
      const shifts=code==='S23' && hits===2;
      if (shifts) shift(s,id,B,1);
      yield* againstBoss(s,id,code,hits,gearUid?function* (){
        const item=equipment.find((entry)=>entry.uid===gearUid);
        if (item) dropGear(s,B,item);
      }:undefined,{active:true,reflect:()=>{
        if (gearUid || code==='S24') {
          const own=s.roles[id].gear;
          if (own.length) dropGear(s,id,own[Math.floor(s.rng()*own.length)]);
        }
      }});
      return;
    }
    yield* againstBoss(s,id,code,total,code==='S27'?function* (){
      shift(s,B,other(id),1);
      shift(s,id,other(id),-1);
    }:undefined,{active:true,reflect:code==='S27'?()=>shift(s,B,id,1):undefined});
  }

  function peerDamage(s,id,t) {
    const distanceToPeer=distance(s,id,t);
    const sneaky=bad(s,id);
    return 1+Number(sneaky&&distanceToPeer===1&&!gear(s,t,'S06'));
  }

  function* hitPeer(s,id,t) {
    const amount=peerDamage(s,id,t);
    if (yield* react(s,t,['S16'],'开会掀桌 · 可以鱼死网破',{target:id})) {
      randomDiscard(s,id,1);
      shift(s,id,B,1);
      return;
    }
    yield* damage(s,t,amount,id);
    if (living(s,t) && s.roles[t].hand.length) yield* cost(s,t,1,'开会掀桌 · 选择弃置 1 张手牌');
  }

  function* proxy(s,id,t) {
    const options=moves(s,t,true).filter((move)=>pressure.has(move.card)&&move.targets.some(({target})=>target===B));
    if (options.length) {
      const uid=yield* ask(s,t,{title:'借刀杀人 · 选择对领导打出的牌',options});
      yield* execute(s,t,uid,B,'代打',true);
      return;
    }
    const burden=s.roles[t].flags.find((flag)=>negatives.has(flag.key));
    if (burden) removeFlag(s,t,burden);
    else {
      const work=s.roles[t].hand.find((card)=>workValues[card.code]);
      if (work) drop(s,t,work.uid);
    }
    note(s,`${NAMES[t]}没有可对领导使用的进攻牌，改为转嫁负担。`);
    yield* againstBoss(s,id,'S35',1,undefined,{healthLoss:true});
  }

  function* staffCard(s,id,card,t) {
    const {code}=card;
    if (workValues[code]) yield* workPlayed(s,id,card,true);
    else if (passive.has(code)) equip(s,id,card);
    else if (code==='S04') yield* grant(s,id,{heal:1});
    else if (code==='S05') {
      if (id===t) yield* grant(s,id,{heal:1});
      else {
        shift(s,id,t,-1);
        yield* grant(s,id,{draw:1});
        yield* grant(s,t,{draw:1});
      }
    } else if (code==='S09') {
      yield* grant(s,id,{heal:1});
      add(s,id,'attitude',2,{source:code});
    } else if (code==='S10') yield* trade(s,id,t);
    else if (code==='S19') relation(s,id,B,2);
    else if (code==='S20') setDodge(s,id);
    else if (code==='S23' && t!==B) yield* hitPeer(s,id,t);
    else if (bossHit.has(code)) yield* staffAttack(s,id,code);
    else if (code==='S25') add(s,id,'silence',Infinity,{expiresRound:s.round});
    else if (code==='S29') add(s,id,'rescue',1,{card,hidden:true});
    else if (code==='S31') {
      yield* grant(s,id,{draw:2});
      add(s,id,'weak',Infinity,{layers:2});
    } else if (code==='S32') {
      relation(s,id,t,1);
      for (const who of [id,t]) add(s,who,'alliance',Infinity,{source:code,expiresRound:s.round+1});
    } else if (code==='S33') {
      const rumor=function* (){
        shift(s,...t,1);
        if (pair(...t)===pair(B,C)) add(s,C,'rumor',1,{begins:s.roles[C].turns+1});
      };
      if (t.includes(B)) yield* againstBoss(s,id,code,0,rumor);
      else yield* rumor();
    } else if (code==='S34') add(s,t,'attachment',Infinity,{card,hidden:true,owner:id});
    else if (code==='S35') yield* proxy(s,id,t);
    else if (code==='S36') {
      add(s,id,'funded',2,{source:code});
      relation(s,id,B,Math.min(2,distance(s,id,B)));
    } else if (code==='S37') add(s,id,'fallback',Infinity,{card,hidden:true});
  }

  function* execute(s,id,uid,target,mode='打出',bonus=false) {
    const parent=s.effect;
    const entry=s.roles[id].hand.find((card)=>card.uid===uid);
    if (!entry || !living(s,id)) return;
    const {code}=entry;
    const fee=bonus?0:activeFee(s,id);
    if (fee && !(yield* cost(s,id,fee,`以暴制暴 · 出牌前额外弃 ${fee} 张牌`,(card)=>card.uid!==uid))) return;
    s.effect={actor:id,code,...(Array.isArray(target)?{edge:target}:{target})};
    const secondary=code==='B03'?[other(target)]:['B06','B09','B14'].includes(code)?staff(s).filter((t)=>t!==target):[];
    const concealed=['B07','S29','S30','S34','S37'].includes(code);
    const card=useCard(s,id,uid,concealed?'暗置':mode,Array.isArray(target)?undefined:target,{edge:Array.isArray(target)?target:undefined,secondary,concealed:concealed&&id!==P});
    if (!bonus) {
      s.actions++;
      const kind=activeKind(code);
      if (kind) s.spent.add(kind);
    }
    if (id===B && ['压','机'].includes(DB[code].category)) s.roles[B].lastPressureTurn=s.roles[B].turns;
    if (id===B && ['B02','B03'].includes(code)) {
      const debt=flags(s,B,'debt').find((flag)=>flag.until<=s.roles[B].turns);
      if (debt) {
        debt.layers--;
        note(s,'领导通过派活兑现 1 层画饼欠账。','effect');
        if (!debt.layers) removeFlag(s,B,debt);
      }
    }
    try {
      yield {type:'tick',reason:'card'};
      if (!caught(s,id,code)) {
        if (id===B) yield* bossCard(s,card,target);
        else yield* staffCard(s,id,card,target);
      }
    } finally {
      finishCard(s,card);
      s.effect=parent;
    }
  }

  function* clockIn(s,id) {
    const role=s.roles[id];
    if (has(s,id,'dodge')) {
      note(s,`${NAMES[id]}因「装傻充愣」跳过打卡判定。`);
      return;
    }
    for (const flag of [...role.flags]) {
      if (!living(s,id) || !living(s,B)) break;
      if (!role.flags.includes(flag)) continue;
      if (flag.until>role.turns || !clockInFlags.has(flag.key)) continue;
      yield* showExchange(s,function* (){
        const parent=s.effect;
        const code={urgent:'B07',pua:'B05',rescue:'S29',informant:'S10'}[flag.key];
        const actor=flag.owner??(flag.key==='pua'?B:id);
        s.effect={actor,target:id,code};
        try {
          removeFlag(s,id,flag);
          reveal(s,actor,id,code);
          yield {type:'tick',reason:'card'};
          if (flag.key==='urgent' || flag.key==='pua') {
            yield* bossEffect(s,id,code,{job:true,trap:flag.key==='urgent',units:flag.key==='urgent'?2:1,
              amount:flag.key==='urgent'?2+Number(distance(s,B,id)===3):1,distanceUp:flag.key==='urgent',repeated:true});
          } else if (flag.key==='rescue') {
            yield* grant(s,id,{heal:2});
            yield* againstBoss(s,id,code,2,function* (){relation(s,id,B,1);});
          } else if (!gear(s,id,'S06')) relation(s,id,B,3);
          else note(s,'与世隔绝拦下了告密。');
        } finally {
          s.effect=parent;
        }
      });
    }
  }

  function* beginRound(s) {
    for (const id of IDS) {
      if (!living(s,id)) continue;
      const role=s.roles[id];
      for (const item of [...role.gear]) {
        if (item.expiresRound<s.round) {
          note(s,`【${cardName(item.code)}】已到期。`,'effect');
          dropGear(s,id,item);
        }
      }
      const last=s.round-1;
      const cold=flags(s,id,'silence').find((flag)=>flag.expiresRound===last);
      for (const flag of [...role.flags]) if (flag.expiresRound<s.round) removeFlag(s,id,flag);
      if (cold && living(s,B) && role.bossDamageRound!==last) yield* showExchange(s,function* (){
        reveal(s,id,B,'S25');
        yield {type:'tick',reason:'card'};
        yield* againstBoss(s,id,'S25',1,undefined,{healthLoss:true});
        yield* grant(s,id,{draw:1},'S25');
      });
    }
  }

  const handLimit = (s,id) => living(s,id)?Math.max(3,health(s,id)):0;

  function* settleDebts(s) {
    const due=flags(s,B,'debt').filter((flag)=>flag.until<=s.roles[B].turns);
    for (const flag of due) removeFlag(s,B,flag);
    const amount=due.reduce((total,{layers})=>total+layers,0);
    if (!amount) return;
    note(s,`【画饼欠账】到期，领导须为 ${amount} 层欠账失去 ${amount} 点心气。`,'effect');
    yield* bossHeartLoss(s,amount);
  }

  function* drawPhase(s,id) {
    const penalty=Number(has(s,id,'drawPenalty'));
    clean(s,id,'drawPenalty');
    if (has(s,id,'skipDraw')) {
      clean(s,id,'skipDraw');
      note(s,`${NAMES[id]}跳过摸牌阶段。`,'draw');
      return;
    }
    const bonus=Number(has(s,id,'attitude'));
    const sources=['基础 2',...(bonus?['态度积极 +1']:[]),...(penalty?['坐享其成 −1']:[])];
    yield* showExchange(s,()=>grant(s,id,{draw:2+bonus-penalty},`摸牌阶段（${sources.join('，')}）`));
  }

  function* drive(s) {
    while (s.round<=20 && !s.outcome) {
      yield* beginRound(s);
      if (terminal(s)) break;
      for (const id of IDS) {
        if (!living(s,id) || s.outcome) continue;
        const role=s.roles[id];
        s.who=id;
        s.phase='打卡';
        s.turn++;
        role.turns++;
        s.actions=0;
        s.spent.clear();
        s.halt=false;
        s.playExpired=false;
        note(s,`第 ${s.round} 轮 · ${NAMES[id]}的回合。`);
        yield {type:'tick',reason:'turn'};
        yield* clockIn(s,id);
        if (terminal(s) || !living(s,id)) continue;
        s.phase='摸牌';
        yield* drawPhase(s,id);
        yield {type:'tick',reason:'draw'};
        s.phase='搬砖';
        while (!s.halt && !s.playExpired && living(s,id) && !s.outcome) {
          const limit=RULES.activeCards;
          if (s.actions>=limit) {
            note(s,`${NAMES[id]}已达到本回合 ${limit} 张主动出牌上限，结束出牌。`);
            break;
          }
          const options=moves(s,id);
          if (gearCard(s,id,'S30')?.charge) options.push(option('evidence','弃置搜资举证，按黑料层数摸牌',2));
          if (!options.length) break;
          const uid=yield* ask(s,id,{ title:'搬砖阶段 · 选择一张手牌',board:true,options:[...options,skip('结束出牌',id===B?1:2+s.actions)] });
          if (!uid || uid==='pass' || s.playExpired) break;
          if (uid==='evidence') yield* showExchange(s,function* (){
            reveal(s,id,id,'S30','弃置');
            yield {type:'tick',reason:'card'};
            yield* gather(s,id);
          });
          else {
            const card=role.hand.find((entry)=>entry.uid===uid);
            const t=yield* pickTarget(s,id,card,targets(s,id,card.code));
            if (s.playExpired) break;
            if (t===undefined) continue;
            yield* showExchange(s,()=>execute(s,id,uid,t));
          }
          if (terminal(s)) break;
        }
        if (terminal(s) || !living(s,id)) continue;
        if (!s.actions) {
          note(s,`${NAMES[id]}本回合没有主动出牌。`);
          yield {type:'tick',reason:'pass'};
        }
        s.phase='下班';
        if (!has(s,id,'dodge')) {
          const count=role.hand.length-handLimit(s,id);
          if (count>0) yield* cost(s,id,count,`下班弃牌 · 选择 ${count} 张牌`);
          if (has(s,id,'hypocrite') && role.hand.length) yield* cost(s,id,1,'表里不一 · 下班额外弃置 1 张手牌');
        } else note(s,`${NAMES[id]}因「装傻充愣」跳过下班弃牌。`);
        if (id===B) {
          yield* showExchange(s,()=>settleDebts(s));
          if (terminal(s)) break;
        }
        for (const flag of [...role.flags]) {
          if (clockInFlags.has(flag.key)) continue;
          if (flag.until<=role.turns) removeFlag(s,id,flag);
        }
        role.turnsDone=role.turns;
        role.hurt=0;
        yield {type:'tick',reason:'end'};
      }
      if (!s.outcome && s.round===20) s.outcome='draw';
      if (!s.outcome) s.round++;
    }
    s.phase='对局结束';
    note(s,'对局结束。');
    yield {type:'tick',reason:'gameover'};
  }

  function tutorialGame() {
    const s=game(1,'good');
    for (const id of IDS) {
      const pile=s.decks[id===B?'B':'S'].draw;
      pile.unshift(...s.roles[id].hand.splice(0));
    }
    const takeCodes=(pile,codes)=>codes.map((code)=>{
      const index=pile.findIndex((card)=>card.code===code);
      return pile.splice(index,1)[0];
    });
    s.roles[B].hand.push(...takeCodes(s.decks.B.draw,['B01']));
    const sharedPile=s.decks.S.draw;
    const player=s.roles[P];
    player.hand.push(...takeCodes(sharedPile,['S23','S14','S04']));
    // 两次摸牌各补两张，之后练习选择一张牌弃掉。
    sharedPile.push(...takeCodes(sharedPile,['S05','S15','S32','S01']));
    const [concealed]=takeCodes(sharedPile,['S29']);
    add(s,P,'rescue',1,{card:concealed,hidden:true,owner:P});
    player.hp=3;
    s.round=2;
    s.who=P;
    s.log.length=0;
    return s;
  }

  function* guidedChoices(exchange,allowed) {
    let answer;
    for (;;) {
      const next=exchange.next(answer);
      if (next.done) return next.value;
      const event=next.value;
      answer=yield event.type==='choice' ? {...event,options:event.options.filter(allowed)} : event;
    }
  }

  function tutorialPage(s,lesson) {
    s.lesson=lesson;
    return {type:'choice',actor:P,instruction:true,options:[option('next','下一步')]};
  }

  function* practice(s) {
    const player=s.roles[P];
    const [attack,response]=player.hand;
    yield tutorialPage(s,'goal');
    yield tutorialPage(s,'cards');
    yield tutorialPage(s,'library');
    yield tutorialPage(s,'clock-in');
    s.lesson='clock-result';
    player.turns++;
    yield* clockIn(s,P);
    yield tutorialPage(s,'clock-result');

    s.phase='摸牌';
    yield* drawPhase(s,P);
    yield tutorialPage(s,'draw');

    s.lesson='attack';
    s.phase='搬砖';
    note(s,'轮到你出牌。');
    let target;
    do {
      const options=moves(s,P).filter(({value})=>value===attack.uid);
      yield {type:'choice',actor:P,title:'搬砖阶段 · 选择一张手牌',board:true,options};
      target=yield* guidedChoices(pickTarget(s,P,attack,targets(s,P,attack.code)),(entry)=>entry.target===B || entry.value==='pass');
    } while (!target);
    yield* showExchange(s,()=>execute(s,P,attack.uid,target));

    // 当前手牌正好等于上限，下一轮先练习响应领导的攻击。
    s.round++;
    s.lesson='response';
    s.who=B;
    s.roles[B].turns++;
    s.actions=0;
    s.spent.clear();
    note(s,'下一轮，领导对你出牌。');
    const incoming=()=>execute(s,B,s.roles[B].hand[0].uid,P);
    yield* guidedChoices(showExchange(s,incoming),({value})=>value===response.uid);

    s.lesson='end';
    s.who=P;
    player.turns++;
    s.actions=0;
    s.spent.clear();
    s.phase='摸牌';
    yield* drawPhase(s,P);
    s.phase='搬砖';
    yield {type:'choice',actor:P,title:'结束你的出牌阶段',board:true,options:[skip('结束出牌')]};
    s.phase='下班';
    s.lesson='discard';
    const excess=player.hand.length-handLimit(s,P);
    yield* cost(s,P,excess,`下班弃牌 · 选择 ${excess} 张牌`);
    s.lesson='done';
  }

  function timeLeft(s,role,status) {
    if (Number.isFinite(status.expiresRound)) {
      const remaining=status.expiresRound-Math.max(s.round,status.beginsRound??s.round)+1;
      if (remaining>0) return {remaining,unit:'轮'};
    }
    if (Number.isFinite(status.duration) && status.duration>0) {
      const remaining=Math.min(status.duration,status.until-role.turnsDone);
      if (remaining>0) return {remaining,unit:'回合'};
    }
    return {};
  }

  function publicView(s) {
    return {
      round:s.round,who:s.who,phase:s.phase,log:s.log,outcome:s.outcome,actions:s.actions,spent:[...s.spent],
      actionLimit:RULES.activeCards,identity:s.outcome?s.identity:null,last:s.last?.round===s.round?s.last:null,
      story:s.story?.round===s.round && s.story.primary ? {primary:s.story.primary,finished:s.story.finished,entries:s.log.slice(s.story.start,s.story.end)}:null,
      distance:{bp:distance(s,B,P),bc:distance(s,B,C),pc:distance(s,P,C)},
      decks:{B:s.decks.B.draw.length,S:s.decks.S.draw.length},
      roles:Object.fromEntries(IDS.map((id)=>{
        const role=s.roles[id];
        return [id,{
          hp:role.hp,max:role.max,handCount:role.hand.length,out:role.out,limit:handLimit(s,id),
          hand:id===P?[...role.hand]:[],gear:role.gear.filter((card)=>card.code!=='S30'||id===P)
            .map((card)=>({code:card.code,...timeLeft(s,role,card)})),
          flags:role.flags.map((flag)=>({
            name:`${titles[flag.key]}${flag.layers? ` ×${flag.layers}`:''}`,
            code:!flag.hidden||flag.owner===P ? flag.card?.code ?? flag.source : undefined,
            hidden:flag.hidden,
            ...timeLeft(s,role,flag),
          })).concat(id===P&&gear(s,P,'S30')?[{name:`黑料 ${gearCard(s,P,'S30').charge}/2`,code:'S30'}]:[]),
        }];
      })),
    };
  }

  function expireTurn(s) {
    if (s.phase!=='搬砖'||s.playExpired||s.outcome) return;
    s.playExpired=true;
    note(s,`${NAMES[s.who]}出牌时间到，结束出牌。`);
  }

  function timedChoice(s,request) {
    const mayDecline = request.optional || request.options.some(({value})=>value==='pass');
    note(s,mayDecline?'你的选择超时，自动放弃。':'你的选择超时，系统已代选。');
    return mayDecline ? request.count?[]:'pass':chooseAI(s,P,request);
  }

  function autoChoice(s,request) {
    // Cancelling target selection returns humans to their hand. The bot commits to a valid target.
    return chooseAI(s,P,request.target ? { ...request, options:request.options.filter(({value})=>value!=='pass') } : request);
  }

  return {game,drive,tutorialGame,practice,publicView,cardName,NAMES,RULES,expireTurn,timedChoice,autoChoice,activeKind,responseOnly,projectCard,exchangeDetails,
    test:{B,P,C,chooseAI,targets,moves,execute,bossEffect,damage,relation,distance,add,grant,handLimit,clockIn,beginRound,payment,gear,againstBoss,terminal,gather,settleDebts,drawPhase}};
})();
