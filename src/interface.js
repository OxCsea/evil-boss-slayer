(() => {
  const ui = (id) => document.getElementById(id);
  const { NAMES, cardName, RULES } = OfficeGame;
  const seatNames = { ...NAMES, you:'我' };
  const categoryName = { 压:'施压', 反:'反制', 摸:'摸鱼', 机:'心机' };
  const positions = { boss:0, you:2, peer:1 };
  const links = { bc:['boss','peer'], bp:['boss','you'], pc:['peer','you'] };
  const quotaNames = { main:'主要行动', heavy:'极限施压', pressure:'主动施压', work:'主动干活' };
  const outcomes = { win:'领导的心气已归零，你赢了。', loss:'你的心气已归零，你离开了这份工作。', promotion:'你离职后，笑面虎踩着你上位。', mutual:'你与领导同时出局，本局无人获胜。', draw:'20 轮已结束，双方未分出胜负。' };
  const statsKey = 'office-boss-match-stats-v1';
  const {
    publishedGameUrl, authorMid, rankBoards, rankLimit, maxScore, rankIsThrottled,
    winRate, decodeRankScore, promotionEntries, inferredStruggleCount, struggleEntries,
  } = OfficeToy;
  const creatorName = document.querySelector('meta[name="author"]')?.content;
  const numberFormat = new Intl.NumberFormat('zh-CN');
  const rateFormat = new Intl.NumberFormat('zh-CN',{ style:'percent', minimumFractionDigits:1, maximumFractionDigits:1 });
  const nextButton = ui('story-next');
  const nextButtonHome = nextButton.parentElement;
  const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
  const phoneTouch = window.matchMedia('(max-width: 600px) and (pointer: coarse)');
  const browserPhone = navigator.userAgentData?.mobile || /iPhone|iPod|Android.*Mobile/i.test(navigator.userAgent);
  const bilibiliPage = OfficeToy.isToyHost(location.hostname)
    || /biliapp|bilidroid/i.test(navigator.userAgent) || Boolean(window.__TOY_META__);
  const root = document.documentElement;
  const stage = ui('game-stage');
  let rotated = false;
  let state;
  let iterator;
  let pending;
  let picked = [];
  let timer;
  let clockInterval;
  let pace = ui('pace').value;
  let autoplay = null;
  document.documentElement.dataset.pace = pace;
  let galleryCategory = '';
  let galleryDeck = 'all';
  let galleryDemoTimer;
  let tickReason;
  let renderedRound;
  let renderedPlay;
  let activeCue;
  let playback;
  let cardFlight;
  let previewOption;
  let cardPreview;
  let shownSpotlight = 0;
  let narrated = 0;
  let clock;
  let tutorialAnswers = [];
  let journalFilter = 'all';
  let toyInsets = { top:0, right:0, bottom:0, left:0 };
  let toyContainer;
  let requestToyLandscape;
  let localStats = readLocalStats() ?? { games:0, wins:0 };
  let matchResult;
  let rankSharing = 'ask';
  let accountStats;
  let publishedWins;
  let accountRefresh;
  let rankReadError;
  let startedFormalMatch = false;
  let accountSync = Promise.resolve();

  function shortName(code) {
    return cardName(code).split(/[·（]/)[0].trim();
  }

  function node(tag, text, className) {
    const element = document.createElement(tag);
    if (text !== undefined) element.textContent = text;
    if (className) element.className = className;
    return element;
  }

  function button(text, onClick, className, disabled = false) {
    const element = node('button',text,className);
    element.type = 'button';
    element.disabled = disabled;
    element.addEventListener('click',onClick);
    return element;
  }

  function emphasizeRules(text) {
    const fragments = document.createDocumentFragment();
    const keywords = /【[^】]+】|[+＋−-]\d+|\d+(?:\s*(?:至|～)\s*\d+)?(?:%|\s*(?:点(?:基础伤害|心气伤害|反伤|伤害|心气)?|张(?:手牌|牌)?|份(?:工作)?|回合|轮|层))|转嫁给(?:另一名)?在职下属|濒危求生|抵消|反弹|免疫|跳过|恢复|摸牌|弃置|重置/g;
    let offset = 0;
    for (const match of text.matchAll(keywords)) {
      fragments.append(text.slice(offset,match.index),node('strong',match[0]));
      offset = match.index+match[0].length;
    }
    fragments.append(text.slice(offset));
    return fragments;
  }

  function face(code, onClick, variant = 'full') {
    const data = OfficeCards[code];
    const compact = variant==='compact';
    const kind = compact ? OfficeGame.activeKind(code) : undefined;
    const element = onClick ? button(undefined,onClick) : node('article');
    element.className = `face ink-${data.category} ${compact?'compact-face':'expanded-face'}`;
    if (variant==='full') element.classList.add('square-art-face');
    const info = node('span',undefined,'face-info');
    const stamp = node('span',data.category,'face-mark');
    stamp.setAttribute('aria-label',categoryName[data.category]);
    info.append(stamp,node('strong',compact&&kind!=='work'?shortName(code):data.name,'face-name'));
    const art = node('span',undefined,`art art-${code}`);
    art.setAttribute('aria-hidden','true');
    if (compact) {
      const timing = OfficeGame.responseOnly(code) ? '仅响应' : kind ? `${quotaNames[kind]} · 限 1`
        : ['S04','S20'].includes(code) ? '主动 / 求生' : code==='S19' ? '主动 / 响应' : '主动';
      element.append(info,art,node('strong',data.numbers,'face-numbers'),node('span',timing,'face-timing'));
      element.setAttribute('aria-label',`${data.name}，${timing}，${data.numbers}`);
    } else {
      const timing = data.condition.replace('领导的【派活】类牌','领导派活');
      const description = node('span',undefined,'face-brief');
      description.append(emphasizeRules(data.rules));
      const rules = node('span',undefined,'face-rules');
      rules.append(node('span',timing,'face-condition'),description,node('span',`「${data.quote}」`,'face-quote'));
      element.append(info,art,rules);
    }
    return element;
  }

  function modal(title, content) {
    cancelGalleryDemo();
    clearCardPreview();
    ui('dialog-title').textContent = title;
    ui('dialog-content').replaceChildren(...content);
    if (!ui('dialog').open) {
      pausePlayback();
      ui('dialog').showModal();
    }
    updateClock();
  }

  function inspect(code, back, action) {
    const data = OfficeCards[code];
    if (!data) return;
    const preview = node('div',undefined,'inspect');
    const details = node('div',undefined,'inspect-meta');
    details.append(node('p',`${categoryName[data.category]} · ${code[0]==='B'?'领导专属':'共用牌堆'} · 共 ${data.copies} 张`,'note'));
    if (back) details.append(button('返回',back));
    if (action) details.append(button(action.label,action.confirm,'primary'));
    preview.append(face(code),details);
    modal(data.name,[preview]);
    ui('dialog').scrollTop = 0;
  }

  function openGallery({ demo = false } = {}) {
    let activeCategory = demo ? '' : galleryCategory;
    let activeDeck = demo ? 'all' : galleryDeck;
    const wrapper = node('div',undefined,'library-tools');
    const result = node('div',undefined,'gallery');
    const field = node('label','牌类');
    const category = node('select');
    for (const [value,label] of [['','全部牌类'],...Object.entries(categoryName)]) {
      const option = node('option',label);
      option.value = value;
      category.append(option);
    }
    category.value = activeCategory;
    field.append(category);
    const all = Object.values(OfficeCards);
    const count = (prefix)=>all.filter((card)=>card.id.startsWith(prefix)).length;
    const filters = [['all',`全部 ${all.length} 种`],['B',`领导 ${count('B')} 种`],['S',`共用 ${count('S')} 种`]].map(([id,label]) => ({ id, btn:button(label,()=>{galleryDeck=activeDeck=id;show();},'filter') }));
    function inspectGalleryCard(code) {
      const dialog = ui('dialog');
      const scroll = dialog.scrollTop;
      inspect(code,()=>{
        openGallery();
        dialog.scrollTop = scroll;
      });
    }
    function show() {
      clearCardPreview();
      for (const {id,btn} of filters) btn.setAttribute('aria-pressed',String(id===activeDeck));
      const cards = all.filter((entry)=>
        (activeDeck==='all'||entry.id.startsWith(activeDeck)) &&
        (!activeCategory||entry.category===activeCategory));
      result.replaceChildren(...cards.map(({id})=>{
        const thumbnail = face(id,()=>inspectGalleryCard(id),'compact');
        trackCardPreview(thumbnail,id);
        return thumbnail;
      }));
      if (!cards.length) result.append(node('p','没有符合条件的牌。'));
    }
    category.addEventListener('change',()=>{galleryCategory=activeCategory=category.value;show();});
    wrapper.append(field,...filters.map(({btn})=>btn),button('牌库配比',openComposition));
    show();
    modal(`牌谱 · ${all.reduce((total,card)=>total+card.copies,0)} 张`, [wrapper,result]);
    if (demo) ui('dialog').scrollTop = 0;
  }

  function cancelGalleryDemo() {
    clearTimeout(galleryDemoTimer);
    ui('dialog').removeAttribute('data-gallery-demo');
  }

  function showGalleryDemo() {
    const dialog = ui('dialog');
    galleryDemoTimer = setTimeout(()=>{
      if (state.lesson!=='library' || dialog.open) return;
      openGallery({ demo:true });
      dialog.dataset.galleryDemo = 'open';
      galleryDemoTimer = setTimeout(()=>{
        if (reducedMotion.matches) dialog.close();
        else {
          dialog.dataset.galleryDemo = 'closing';
          galleryDemoTimer = setTimeout(()=>dialog.close(),180);
        }
      },1700);
    },650);
  }

  function openComposition() {
    const cards = Object.values(OfficeCards);
    const decks = [cards.filter((card)=>card.id.startsWith('B')),cards.filter((card)=>card.id.startsWith('S')),cards];
    const copies = (entries)=>entries.reduce((count,card)=>count+card.copies,0);
    const percent = (count,total)=>`${(count/total*100).toFixed(1)}%`;
    const shared = decks[1];
    const totalShared = copies(shared);
    const table = node('table',undefined,'deck-composition');
    const head = node('thead');
    const headings = node('tr');
    headings.append(node('th','牌面类别'));
    ['领导','共用','全部'].forEach((label,index)=>headings.append(node('th',`${label} ${copies(decks[index])} 张`)));
    head.append(headings);
    const body = node('tbody');
    for (const [category,label] of Object.entries(categoryName)) {
      const row = node('tr');
      const name = node('th',label);
      name.scope = 'row';
      row.append(name);
      for (const deck of decks) {
        const count = copies(deck.filter((card)=>card.category===category));
        row.append(node('td',`${count} · ${percent(count,copies(deck))}`));
      }
      body.append(row);
    }
    table.append(head,body);
    const pressure = copies(shared.filter((card)=>OfficeGame.activeKind(card.id)==='pressure'));
    const bossDamage = copies(shared.filter((card)=>['S21','S22','S23','S24','S25','S26','S27','S29','S31','S35','S36'].includes(card.id)));
    const defence = copies(shared.filter((card)=>card.category==='反'));
    const repeats = OfficeCards.S01.copies+OfficeCards.S02.copies+OfficeCards.S03.copies;
    modal('牌库配比',[
      node('p','按牌面标签统计实际张数，百分比以各列牌堆为分母。','composition-note'),table,
      node('p',`共用牌堆的防御与反制共 ${defence} 张（${percent(defence,totalShared)}）。三种【干活】牌合计 ${repeats} 张（${percent(repeats,totalShared)}）。`,'composition-note'),
      node('p',`共用牌堆中主动施压牌 ${pressure} 张（${percent(pressure,totalShared)}）。可通过主动布局、进攻或代打扣领导心气的牌共 ${bossDamage} 张（${percent(bossDamage,totalShared)}）。`,'composition-note'),
      button('返回牌谱',openGallery),
    ]);
  }

  function ruleItem(tag, label, ...description) {
    const item = node(tag);
    item.append(node('strong',label),'　',...description);
    return item;
  }

  function openRules() {
    const steps = node('ol',undefined,'rules-list');
    steps.append(
      ruleItem('li','打卡','结算到点的卡牌。比如领导暗置在你面前的【紧急任务】，会在你下次打卡时翻开。'),
      ruleItem('li','摸牌','基础摸 2 张，补充卡牌。'),
      ruleItem('li','搬砖',`轮到你时有 ${RULES.turnSeconds} 秒出牌，每回合最多主动打 ${RULES.activeCards} 张。点发金光的手牌，需要选目标时再点高亮目标。也可以提前点「结束出牌」。`),
      ruleItem('li','下班','手牌超上限就弃掉多出的牌。上限等于当前心气，最低为 3 张。比如心气只剩 2 点，仍可留 3 张。'),
    );
    const actions = node('div',undefined,'rules-actions');
    actions.append(button('暗置牌',()=>openConcealedRules(openRules)),button('详细规则',openDetailedRules));
    if (!state.lesson) actions.append(button('新手教程',()=>{
      if (state.outcome) startTutorial();
      else modal('进入新手教程',[
        node('p','进入练习会结束当前对局。'),
        button('进入练习',startTutorial,'primary'),button('返回玩法',openRules),
      ]);
    }));
    modal('玩法',[
      ruleItem('p','怎么赢','让领导的心气归零，自己仍在职，就赢了。每轮按「领导 → 你 → 同事」行动。'),
      steps,
      actions,
      ...(creatorName ? [node('p',`开发者 · ${creatorName}`,'creator-credit')] : []),
    ]);
    ui('dialog').scrollTop = 0;
  }

  function openConcealedRules(back) {
    const examples = node('ul',undefined,'rules-list');
    examples.append(
      ruleItem('li','【紧急任务】','目标下次打卡时翻开，要求交 2 份工作。'),
      ruleItem('li','【自导自演】','自己下次打卡时翻开，恢复 2 点心气，并尝试对领导造成 2 点伤害。'),
      ruleItem('li','【请君入瓮】','扣给同事，等同事下次打出干活牌。扣给领导，等领导下次打出派活牌。'),
      ruleItem('li','【天生我才·骑驴找马】','自己心气降到 1 点或更低时翻开，恢复 2 点心气，再尝试摸 2 张牌。'),
    );
    modal('暗置牌怎么玩',[
      node('p','暗置就是先把牌扣在自己或目标面前，等牌面写的时机到了，再自动翻开结算。暗置牌可以留到下一轮。别人的暗置牌扣着时，你只能看到牌背或状态提示。'),
      examples,
      node('p','【搜资举证】扣着时会积累黑料，可以留给【证据确凿】加伤，也可以主动弃掉换牌。'),
      ...(back ? [button('返回玩法',back)] : []),
    ]);
    ui('dialog').scrollTop = 0;
  }

  function openDetailedRules() {
    const details = node('ul',undefined,'rules-list');
    details.append(
      ruleItem('li','出牌次数',`下属每回合最多主动施压 1 次、主动干活 1 次。领导的主要行动和【极限施压】各限 1 次。这些都计入每回合最多 ${RULES.activeCards} 张主动牌的上限。响应、交活、暗置牌触发和代打单独结算。`),
      ruleItem('li','交活与反制','派活按工作份数交付。要交 2 份时，可以打一张抵 2 份的牌，也可以打两张各抵 1 份的牌。每次来袭通常可用 1 张符合条件的反制牌。按提示选牌，再点确认。'),
      ruleItem('li','选择时限',`可放弃的选择有 ${RULES.responseSeconds} 秒，超时自动放弃。必须完成的选择有 ${RULES.requiredSeconds} 秒，超时由系统代选。查看牌面或播放结算动画时，计时暂停。`),
      ruleItem('li','距离与状态','距离 1 最近，3 最远。距离会影响领导的派活对象和部分牌效。'),
      ruleItem('li','轮与回合','每轮按「领导 → 你 → 同事」行动，每位在职角色各有一个回合。「轮」按整桌换轮计，例如【工人联盟】显示「2轮」时包含当前轮，换轮后变成「1轮」。「回合」按状态持有者自己的回合进度计。两种计时通常每轮各推进一次，更新时点可能不同。'),
      ruleItem('li','画饼欠账','「×1」表示还有一笔欠账，也就是 1 层。领导下回合每打一次【差异分工】或【服从测试】，可抵掉一笔。该回合下班时，每剩一笔就失去 1 点心气。'),
      ruleItem('li','求生与结局','心气归零时，先结算求生效果，救不回来才出局。你和领导同时出局，本局无人获胜。打完第 20 轮仍未分出胜负，算平局。同事的身份在结局揭晓。你离职时，如果笑面虎仍在职，且与仍在职的领导距离为 1，笑面虎就会上位。'),
      ruleItem('li','查看与取消','悬停手牌可查看牌效和可选目标，右键或按 ',node('kbd','Esc'),' 可取消选目标。完整牌面看【牌谱】，本局结算看【战报】。'),
    );
    modal('详细规则',[details,button('返回玩法',openRules)]);
    ui('dialog').scrollTop = 0;
  }

  function openJournal() {
    const tools = node('div',undefined,'library-tools');
    const filters = [['all','全部事件'],['play','只看出牌'],['draw','只看摸牌']].map(([kind,label])=>({kind,button:button(label,()=>{ journalFilter=kind; show(); },'filter')}));
    const entries = node('ol',undefined,'journal-list');
    function show() {
      for (const filter of filters) filter.button.setAttribute('aria-pressed',String(journalFilter===filter.kind));
      const events = journalFilter==='all' ? state.log : state.log.filter((entry)=>entry.kind===journalFilter);
      entries.replaceChildren(...[...events].reverse().map((event)=>{
        const row = node('li');
        row.append(node('span',`第 ${event.round} 轮`,'journal-round'));
        if (event.kind==='play' && !event.concealed) row.append(button(event.text,()=>inspect(event.code,openJournal),'log-card'));
        else row.append(node('span',event.text));
        return row;
      }));
      if (!events.length) entries.append(node('li','这局暂无该类记录。'));
    }
    tools.append(...filters.map((filter)=>filter.button));
    show();
    modal('完整对局纪要',[tools,entries]);
  }

  function readLocalStats() {
    try {
      const saved = JSON.parse(localStorage.getItem(statsKey));
      if (Number.isSafeInteger(saved?.games) && Number.isSafeInteger(saved.wins)
        && saved.wins >= 0 && saved.wins <= saved.games) return saved;
    } catch {
      // Play and in-session statistics still work when storage is unavailable.
    }
  }

  function recordMatch(outcome) {
    const won = outcome === 'win';
    const saved = readLocalStats();
    if (saved && saved.games >= localStats.games) localStats = saved;
    localStats = { games:localStats.games+1, wins:localStats.wins+Number(won) };
    try {
      localStorage.setItem(statsKey,JSON.stringify(localStats));
    } catch {
      // Keep this session's record in memory.
    }
    accountProgress.record(won).catch(()=>{});
    return { stats:localStats, won };
  }

  function accountWins() {
    if (publishedWins !== undefined || accountStats) {
      return Math.max(publishedWins ?? 0,accountStats?.wins ?? 0);
    }
  }

  function renderOpeningWins() {
    const wins = accountWins();
    const label = ui('opening-account-refresh');
    ui('opening-wins').textContent = wins === undefined ? '*' : numberFormat.format(wins);
    if (wins === undefined) {
      if (accountRefresh) label.title = '正在同步 B 站账号胜场。';
      else if (rankReadError?.type === 'not_logged_in') label.title = '游戏暂未获得 B 站登录状态，点击重试。';
      else label.title = '点击重试同步 B 站账号胜场。';
    } else if (!accountStats) {
      label.title = '显示 B 站榜上已收录的账号胜场，云存档暂未同步。';
    } else if (rankReadError && publishedWins === undefined) {
      label.title = '显示已同步的胜场，B 站历史榜单暂未读到。';
    } else label.title = '点击刷新 B 站账号胜场。';
  }

  function rememberPublishedWins(score) {
    publishedWins = score === undefined ? undefined : Math.max(publishedWins ?? 0,score);
    renderOpeningWins();
  }

  function readPersonalRank(refresh = false) {
    return toyRanks.read('getMyRank',refresh).then((rank)=>{
      rankReadError = undefined;
      rememberPublishedWins(rank.ranked ? rank.score : undefined);
      return rank;
    }).catch((error)=>{
      rankReadError = error;
      if (error?.type === 'not_logged_in') {
        accountStats = undefined;
        rankSharing = 'ask';
        rememberPublishedWins(undefined);
      } else renderOpeningWins();
      throw error;
    });
  }

  function renderGlobalCount(kind, count) {
    ui(`opening-global-${kind}-count`).textContent = numberFormat.format(count);
    ui(`opening-global-${kind}`).hidden = false;
  }

  function refreshGlobalCounts() {
    for (const kind of ['players','wins']) {
      renderGlobalCount(kind,toyRanks.counterTotal(kind));
      toyRanks.readCounter(kind).then((count)=>renderGlobalCount(kind,count)).catch(()=>{});
    }
  }

  function syncAccount(publishedScore) {
    const request = accountSync.then(async ()=>{
      const latest = publishedScore === undefined ? undefined : await readPersonalRank().catch(()=>undefined);
      if (latest?.ranked) publishedScore = Math.max(publishedScore,latest.score);
      const recoverHistory = latest?.ranked
        ? (progress)=>OfficeToy.recoverLegacyLosses(latest,()=>toyRanks.read('getRankList',true),progress)
        : undefined;
      const stats = await accountProgress.sync(publishedScore,recoverHistory);
      accountStats = stats;
      renderOpeningWins();
      if (publishedScore === undefined) return;
      if (Math.min(stats.wins,maxScore) > publishedScore) {
        const { score } = await toyRanks.submit(stats.wins);
        rememberPublishedWins(score);
        publishedScore = score;
      }
      const [rank] = await Promise.all([readPersonalRank(),toyRanks.submitRankStats(stats,publishedScore)]);
      return rank;
    });
    accountSync = request.catch(()=>{});
    return request;
  }

  function refreshAccount() {
    if (accountRefresh) return accountRefresh;
    accountRefresh = readPersonalRank(true).catch(()=>undefined).then((rank)=>{
      if (!rank?.ranked) return syncAccount();
      rankSharing = 'public';
      updateGlobalCounters();
      return syncAccount(rank.score);
    }).catch(()=>{}).finally(()=>{
      accountRefresh = undefined;
      renderOpeningWins();
    });
    renderOpeningWins();
    return accountRefresh;
  }

  function updateGlobalCounters(result) {
    if (startedFormalMatch) {
      toyRanks.countPlayer().then(()=>renderGlobalCount('players',toyRanks.counterTotal('players'))).catch(()=>{});
    }
    if (result?.won && !result.countedGlobally) {
      result.countedGlobally = true;
      toyRanks.countWin().then(()=>renderGlobalCount('wins',toyRanks.counterTotal('wins'))).catch(()=>{});
    }
  }

  function openRankings(back) {
    const boards = [
      { id:'promotion', board:rankBoards.promotion, name:'上位榜', metric:'气走领导' },
      { id:'struggle', board:rankBoards.struggle, name:'斗争榜', metric:'职场反抗' },
    ];
    const panel = node('section',undefined,'leaderboard');
    const tabs = node('div',undefined,'leaderboard-tabs');
    tabs.setAttribute('role','tablist');
    tabs.setAttribute('aria-label','榜单');
    const tabButtons = boards.map((config,index)=>{
      const tab = button(config.name,()=>select(index));
      tab.id = `leaderboard-tab-${config.id}`;
      tab.setAttribute('role','tab');
      tab.setAttribute('aria-controls','leaderboard-table-panel');
      tabs.append(tab);
      return tab;
    });
    const tablePanel = node('section');
    tablePanel.id = 'leaderboard-table-panel';
    tablePanel.setAttribute('role','tabpanel');
    const scroller = node('div',undefined,'leaderboard-scroll');
    scroller.tabIndex = 0;
    scroller.setAttribute('role','region');
    scroller.setAttribute('aria-label','前 100 名');
    const table = node('table',undefined,'leaderboard-table');
    const headers = node('tr');
    const metric = node('span');
    for (const label of ['名次','玩家']) {
      const cell = node('th',label);
      cell.scope = 'col';
      headers.append(cell);
    }
    const metricHeader = node('th');
    metricHeader.scope = 'col';
    metricHeader.append(metric,node('span','（胜率）','leaderboard-rate'));
    headers.append(metricHeader);
    const heading = node('thead');
    heading.append(headers);
    const rows = node('tbody');
    table.append(heading,rows);
    scroller.append(table);
    tablePanel.append(scroller);

    const personal = node('section',undefined,'leaderboard-personal');
    personal.setAttribute('aria-label','我的战绩');
    personal.setAttribute('aria-live','polite');
    const myPlace = node('strong');
    const myRank = node('span',undefined,'leaderboard-my-rank');
    myRank.append(node('span','我的排名 '),myPlace);
    const rate = node('strong');
    const myWinRate = node('span',undefined,'leaderboard-my-rate');
    myWinRate.append(node('span','胜率 '),rate);
    const rateDetail = node('span');
    personal.append(myRank,rateDetail,myWinRate);

    const message = node('p',undefined,'leaderboard-message');
    message.setAttribute('role','status');
    const actions = node('div',undefined,'leaderboard-actions');
    const refreshButton = button('刷新榜单',()=>load(true));
    actions.append(refreshButton);
    if (back) actions.append(button('返回结算',back));
    const footer = node('footer',undefined,'leaderboard-footer');
    footer.append(message,actions);
    panel.append(tabs,tablePanel,personal,footer);
    modal('职场牛马杀 · 全站总榜',[panel]);
    ui('dialog').scrollTop = 0;
    let selected = 0;
    let loadId = 0;
    const personalRanks = new Map();
    const personalRankErrors = new Map();
    const rateText = (value)=>value === undefined ? '—' : rateFormat.format(value/1000);
    select(0);

    tabs.addEventListener('keydown',(event)=>{
      const next = {
        ArrowLeft:(selected+boards.length-1)%boards.length,
        ArrowRight:(selected+1)%boards.length,
        Home:0, End:boards.length-1,
      }[event.key];
      if (next === undefined) return;
      event.preventDefault();
      select(next);
      tabButtons[next].focus();
    });

    function select(index) {
      selected = index;
      for (const [i,tab] of tabButtons.entries()) {
        tab.setAttribute('aria-selected',String(i===index));
        tab.tabIndex = i===index ? 0 : -1;
      }
      tablePanel.setAttribute('aria-labelledby',tabButtons[index].id);
      metric.textContent = boards[index].metric;
      scroller.scrollTop = 0;
      load(false);
    }

    function showPersonal(config, standings, loading = false) {
      const entry = personalRanks.get(config.board);
      const struggle = config.board === rankBoards.struggle;
      const stats = accountStats;
      const promotion = personalRanks.get(rankBoards.promotion);
      const fightRank = personalRanks.get(rankBoards.struggle);
      const native = fightRank?.ranked ? decodeRankScore(fightRank.score) : undefined;
      const sameRank = (source, rank)=>rank?.ranked && source?.rank === rank.rank && source.score === rank.score;
      const listed = struggle
        ? standings.find((row)=>sameRank(row.native,fightRank)) ?? standings.find((row)=>sameRank(row.promotion,promotion))
        : standings.find((row)=>sameRank(row,promotion));
      const wins = promotion?.ranked ? Math.max(promotion.score,accountWins() ?? 0) : accountWins();
      const published = struggle ? listed?.promotion : listed;
      const synced = stats && stats.wins === wins && (!published?.complete || stats.complete && stats.games >= published.games)
        ? stats : undefined;
      const currentRate = synced ? winRate(synced)
        : published?.games !== undefined ? published.rate : listed?.rate ?? native?.rate;
      const recorded = native?.count ?? 0;
      const total = synced?.games ?? published?.games;
      const count = total ?? (wins === undefined ? recorded
        : Math.max(recorded,struggle ? listed?.count ?? 0 : 0,inferredStruggleCount(wins,currentRate)));
      let place = entry?.ranked ? `第 ${numberFormat.format(entry.rank)} 名` : undefined;
      if (struggle) {
        if (listed) place = `第 ${numberFormat.format(listed.rank)} 名`;
        else if (place) place = `B 站${place}`;
        else if (promotion?.ranked && !loading) place = '暂无名次';
      }
      const loginRequired = personalRankErrors.get(config.board)?.type === 'not_logged_in';
      myPlace.textContent = place ?? (loading ? '读取中…' : loginRequired ? '请登录 B 站' : entry ? '尚未上榜' : '暂不可用');
      rate.textContent = currentRate === undefined ? '待同步' : rateText(currentRate);
      if (wins === undefined) {
        rateDetail.textContent = recorded ? `已记录 ${numberFormat.format(recorded)} 次反抗` : '账号战绩待同步';
      } else {
        const fights = numberFormat.format(count);
        const complete = synced?.complete ?? published?.complete;
        const fightsText = complete ? `${fights} 次反抗`
          : total === undefined && currentRate > 0 ? `${fights} 次反抗（估算）` : `至少 ${fights} 次反抗`;
        rateDetail.textContent = `${numberFormat.format(wins)} 胜 / ${fightsText}`;
      }
    }

    function showEntries(standings, emptyNotice) {
      if (!standings.length) {
        const row = node('tr',undefined,'leaderboard-empty');
        const notice = node('td',emptyNotice);
        notice.colSpan = 3;
        notice.setAttribute('role','status');
        row.append(notice);
        rows.replaceChildren(row);
        return;
      }
      rows.replaceChildren(...standings.slice(0,rankLimit).map((entry)=>{
        const { rank, nickname, rate } = entry;
        const tier = ['leaderboard-gold','leaderboard-silver','leaderboard-bronze'][rank-1];
        const row = node('tr',undefined,tier);
        const place = node('td');
        place.append(node('span',numberFormat.format(rank),tier ? 'leaderboard-medal' : undefined));
        const player = node('th',nickname || 'B站玩家');
        player.scope = 'row';
        if (nickname) player.title = nickname;
        const score = node('td');
        const percent = node('span',`（${rateText(rate)}）`,'leaderboard-rate');
        if (rate === undefined) percent.setAttribute('aria-label','胜率暂无数据');
        const total = node('span',`${numberFormat.format(entry.count ?? entry.score)} 次`);
        if (entry.estimated) total.title = '按上位榜历史成绩折算';
        score.append(total,percent);
        row.append(place,player,score);
        return row;
      }));
    }

    async function load(refresh) {
      const id = ++loadId;
      const config = boards[selected];
      const board = config.board;
      const isCurrent = ()=>id === loadId && panel.isConnected && ui('dialog').open;
      const struggle = board === rankBoards.struggle;
      const mainBoards = struggle ? [rankBoards.promotion,rankBoards.struggle] : [rankBoards.promotion];
      const ownBoards = [rankBoards.promotion,rankBoards.struggle];
      const sources = new Map([rankBoards.promotion,rankBoards.struggle,rankBoards.promotionRates]
        .map((key)=>[key,toyRanks.cachedList(key) ?? []]));
      let standings = [];
      let loadingOwnRanks = ownBoards.length;
      let emptyNotice = '正在读取 B 站排行榜…';

      function render() {
        if (!isCurrent()) return;
        const promotion = promotionEntries(sources.get(rankBoards.promotion),sources.get(rankBoards.promotionRates),
          sources.get(rankBoards.struggle));
        standings = struggle ? struggleEntries(sources.get(rankBoards.struggle),promotion) : promotion;
        showEntries(standings,emptyNotice);
        showPersonal(config,standings,loadingOwnRanks>0);
      }

      async function loadList(key) {
        sources.set(key,await toyRanks.read('getRankList',refresh,key));
        render();
      }

      render();
      refreshButton.disabled = true;
      message.textContent = standings.length ? '正在刷新榜单…' : '';
      const outcomes = await Promise.allSettled(mainBoards.map(loadList));
      if (!isCurrent()) return;
      const failed = outcomes.find(({status})=>status==='rejected');
      if (failed && (!standings.length || outcomes.every(({status})=>status==='rejected'))) {
        const error = failed.reason;
        const hint = rankIsThrottled(error) ? '请求较多，请稍后刷新。'
          : error?.type==='unsupported' ? '在 B 站打开游戏可查看全站排行榜。' : '暂时无法读取榜单，请稍后刷新。';
        emptyNotice = hint;
        message.textContent = standings.length ? `当前显示上次榜单。${hint}` : '';
      } else {
        emptyNotice = '还没有玩家提交成绩。';
        message.textContent = standings.length ? (failed ? '已显示可用榜单。' : `前 ${rankLimit} 名`) : '';
      }
      render();
      refreshButton.disabled = false;
      for (const key of ownBoards) {
        const ownRank = key === rankBoards.promotion ? readPersonalRank(refresh) : toyRanks.read('getMyRank',refresh,key);
        ownRank.then((rank)=>{
          if (isCurrent()) {
            personalRanks.set(key,rank);
            personalRankErrors.delete(key);
          }
        }).catch((error)=>{
          if (isCurrent()) personalRankErrors.set(key,error);
        }).finally(()=>{
          loadingOwnRanks--;
          if (isCurrent()) showPersonal(config,standings,loadingOwnRanks>0);
        });
      }
      const sync = refresh ? refreshAccount() : accountRefresh ?? accountSync;
      sync.then(()=>{
        if (!isCurrent()) return;
        render();
        if (sources.get(rankBoards.promotion).length) loadList(rankBoards.promotionRates).catch(()=>{});
      });
    }
  }

  function destinationLink(label, href) {
    const link = node('a',label,'result-link');
    link.href = href;
    link.target = '_blank';
    link.rel = 'noopener';
    return link;
  }

  function resultShare() {
    const share = node('div',undefined,'result-share');
    const gameLink = destinationLink(undefined,publishedGameUrl);
    const qr = node('img');
    qr.src = './images/game-qr.png';
    qr.alt = '扫码打开《职场牛马杀》';
    qr.width = qr.height = 100;
    gameLink.append(qr);
    toySdk.then(OfficeToy.loadShareCode).then((shareCode)=>{
      if (!shareCode) return;
      qr.src = shareCode.base64;
      gameLink.href = shareCode.url;
    });

    const profileLink = destinationLink('关注作者',`https://space.bilibili.com/${authorMid}`);
    const status = node('p',undefined,'rank-note');
    status.setAttribute('role','status');
    let useBrowserLink = false;
    profileLink.addEventListener('click',async (event)=>{
      if (useBrowserLink || typeof window.toy?.navigate!=='function') return;
      event.preventDefault();
      try {
        await window.toy.navigate({ type:'space', id:authorMid });
      } catch {
        useBrowserLink = true;
        status.textContent = '再次点击可打开 B 站空间。';
      }
    });

    const links = node('div');
    links.append(node('p','扫码让朋友开一局','rank-note'));
    if (creatorName) links.append(node('p',creatorName,'result-author'));
    links.append(profileLink,status);
    share.append(gameLink,links);
    return share;
  }

  function openMatchResult({ offerConsent = false } = {}) {
    const result = matchResult;
    if (!result) return;
    const { games, wins } = result.stats;
    const summary = node('section',undefined,'result-overview');
    const numbers = node('dl',undefined,'result-numbers');
    for (const [label,value] of [
      ['本机完赛',`${numberFormat.format(games)} 局`],
      ['击败领导',`${numberFormat.format(wins)} 次`],
      ['本机胜率',`${Math.round(wins/games*100)}%`],
    ]) {
      const metric = node('div');
      metric.append(node('dt',label),node('dd',value));
      numbers.append(metric);
    }
    const actions = node('div',undefined,'result-actions');
    actions.append(button('再来一局',start,'primary'),button('查看战报',openJournal),button('返回首页',returnToOpening));
    summary.append(node('h3',outcomes[state.outcome]),node('p',`第 ${state.round} 轮 · 同事身份为【${state.identity==='good'?'真·搭子':'笑面虎'}】`,'rank-note'),numbers,actions);
    const extras = node('section',undefined,'result-extras');
    const status = node('p',undefined,'rank-note');
    status.setAttribute('role','status');
    const rankActions = node('div',undefined,'result-actions');
    const consent = node('div',undefined,'result-consent');
    consent.hidden = true;
    const position = node('p','正在查询我的全站排名…','rank-note');
    position.setAttribute('role','status');
    const isCurrent = ()=>extras.isConnected && ui('dialog').open;
    const sharingNote = '公开 B 站昵称、累计胜场、职场反抗次数和当前胜率。公开胜局计入全站统计。';
    const publish = button('公开成绩',publishScore,undefined,true);

    function showRank(rank) {
      result.rank = rank;
      position.textContent = rank.ranked
        ? `我的全站排名：第 ${numberFormat.format(rank.rank)} 名 · 气走领导 ${numberFormat.format(rank.score)} 次`
        : '我的全站排名：尚未上榜';
    }

    function showError(error) {
      status.textContent = rankIsThrottled(error) ? '请求较多，请稍后重试。' : ({
        user_denied:'你已取消公开成绩。',
        not_logged_in:'请登录 B 站后再公开成绩。',
        unsupported:bilibiliPage ? '当前页面无法提交成绩，请通过已发布的 B 站游戏页打开。' : '在 B 站打开游戏后可公开胜场。',
      })[error?.type] ?? '战绩暂未同步，请稍后重试。';
    }

    function watchSync(request) {
      publish.disabled = true;
      status.textContent = '正在同步战绩…';
      request.then((rank)=>{
        if (!isCurrent()) return;
        showRank(rank);
        status.textContent = '';
      }).catch((error)=>{
        if (!isCurrent()) return;
        publish.textContent = '重试同步';
        publish.disabled = false;
        showError(error);
      });
    }

    function syncResult(score) {
      updateGlobalCounters(result);
      result.syncRequest ??= syncAccount(score).catch((error)=>{
        result.syncRequest = undefined;
        throw error;
      });
      watchSync(result.syncRequest);
    }

    function publishScore() {
      consent.hidden = true;
      rankActions.hidden = false;
      status.hidden = false;
      if (rankSharing === 'public') {
        syncResult(result.rank?.score ?? 0);
        return;
      }

      publish.disabled = true;
      status.textContent = '正在请求 B 站授权…';
      // The first submit must run directly from the click, before any asynchronous reads.
      result.permission ??= toyRanks.submit(0).then(({score})=>{
        rankSharing = 'public';
        rememberPublishedWins(score);
        return score;
      }).finally(()=>{ result.permission = undefined; });
      watchPermission(result.permission);
    }

    function watchPermission(request) {
      request.then(syncResult).catch((error)=>{
        if (error?.type==='user_denied' || error?.type==='not_logged_in') rankSharing = 'private';
        if (!isCurrent()) return;
        publish.disabled = false;
        position.textContent = error?.type==='not_logged_in' ? '我的全站排名：请先登录 B 站' : position.textContent;
        showError(error);
      });
    }

    const decline = button('暂不公开',()=>{
      rankSharing = 'private';
      consent.hidden = true;
      rankActions.hidden = false;
      status.hidden = false;
      status.textContent = '你选择了暂不公开成绩。';
      publish.focus({preventScroll:true});
    });
    const choiceActions = node('div',undefined,'result-actions');
    choiceActions.append(button('同意并公开',publishScore,'primary'),decline);
    consent.append(node('strong','公开成绩并参与排名？'),node('p',sharingNote,'rank-note'),choiceActions);

    function offerPublication() {
      publish.disabled = false;
      status.textContent = sharingNote;
      if (offerConsent && rankSharing==='ask' && consent.hidden) {
        consent.hidden = false;
        rankActions.hidden = true;
        status.hidden = true;
        decline.focus({preventScroll:true});
      }
    }

    toySdk.then(async (toy)=>{
      if (!isCurrent()) return;
      if (typeof toy?.submitScore !== 'function') {
        showError({type:'unsupported'});
        position.textContent = '我的全站排名：暂不可用';
        return;
      }
      if (result.permission) {
        watchPermission(result.permission);
        return;
      }
      if (result.rank) showRank(result.rank);
      if (result.syncRequest) {
        watchSync(result.syncRequest);
        return;
      }
      publish.disabled = false;
      try {
        const rank = await readPersonalRank(true);
        if (!isCurrent() || result.permission || result.syncRequest) return;
        showRank(rank);
        if (rank.ranked) {
          rankSharing = 'public';
          syncResult(rank.score);
          return;
        }
      } catch (error) {
        if (!isCurrent() || result.permission || result.syncRequest) return;
        position.textContent = error?.type==='not_logged_in' ? '我的全站排名：请先登录 B 站' : '我的全站排名：暂不可用';
      }
      offerPublication();
      syncAccount().catch(()=>{});
    });
    rankActions.append(publish,button('查看排名',()=>openRankings(openMatchResult)));

    extras.append(node('h3','职场牛马杀上位榜'),position,consent,status,rankActions,resultShare());
    const resultPage = node('div',undefined,'result-page');
    resultPage.append(summary,extras);
    modal('对局结算',[resultPage]);
    ui('dialog').scrollTop = 0;
  }

  function renderSeat(id, view) {
    const seat = ui(id);
    const subject = view.roles[id];
    const isActing = !view.outcome && actingSeat(view)===id;
    const eliminated = subject.out || subject.hp===0 && Boolean(view.outcome);
    seat.classList.toggle('current',isActing);
    seat.classList.toggle('turn-owner',!view.outcome && view.who===id);
    seat.classList.toggle('out',eliminated);
    seat.classList.toggle('effect-target',activeCue?.target===id && activeCue.actor!==id);
    seat.classList.toggle('responding',Boolean(activeCue && pending && pending.actor===id));
    const choice = targetOptions().find((option)=>option.target===id);
    seat.classList.toggle('targetable',Boolean(choice));
    if (!seat.querySelector('.seat-profile')) {
      const target = ()=>targetOptions().find((option)=>option.target===id);
      const initialPortrait = button(undefined,()=>{ const current=target(); if (current) answer(current.value); },`portrait art-${positions[id]}`);
      initialPortrait.append(node('span',id==='you'?'自己':'可选'));
      trackPreview(initialPortrait,target);
      const profile = node('div',undefined,'seat-profile');
      profile.append(initialPortrait,node('div',undefined,'seat-title'));
      seat.prepend(profile,node('div',undefined,'seat-meta'));
    }
    const [profile,meta] = seat.children;
    const statusScroll = meta.scrollTop;
    const [portrait,title] = profile.children;
    const name = seatNames[id];
    portrait.classList.toggle('pick-target',Boolean(choice));
    portrait.disabled = !choice;
    portrait.firstElementChild.hidden = !choice;
    portrait.setAttribute('aria-label',choice?.label ?? `${name}的头像`);
    portrait.title = choice?.label ?? '';
    title.replaceChildren(node('strong',name));
    if (eliminated) title.append(node('span','已出局'));
    else if (!autoplay && pending?.cue && pending.actor===id) title.append(node('span',pending.response?'等你响应':'待选择','acting-tag'));
    else if (activeCue?.actor===id) title.append(node('span','效果来源','acting-tag'));
    else if (isActing) title.append(node('span',pending && !pending.instruction && !pending.board && !pending.target?'待选择':tickReason==='card'?'出牌中':view.phase,'acting-tag'));
    else if (id==='peer') title.append(node('span',view.identity?(view.identity==='good'?'真·搭子':'笑面虎'):'立场未知'));
    const vitals = node('div',undefined,'seat-vitals');
    vitals.style.setProperty('--pips',subject.max);
    const meter = node('div',undefined,'health-meter');
    meter.title = `心气 ${subject.hp} / ${subject.max}`;
    meter.setAttribute('role','meter');
    meter.setAttribute('aria-label',`${name}的心气`);
    meter.setAttribute('aria-valuemin','0');
    meter.setAttribute('aria-valuemax',subject.max);
    meter.setAttribute('aria-valuenow',subject.hp);
    for (let i=0; i<subject.max; i++) {
      const filled = i<subject.hp;
      const heart = node('span',filled?'♥':'♡',filled?'filled':undefined);
      heart.setAttribute('aria-hidden','true');
      meter.append(heart);
    }
    const count = node('div',undefined,'seat-count');
    count.append(node('span','手牌'),node('b',String(subject.handCount)),node('small',`/ ${subject.limit}`));
    if (!eliminated && subject.handCount>subject.limit) count.title = `下班待弃 ${subject.handCount-subject.limit} 张`;
    const statuses = node('div',undefined,'statuses');
    for (const gear of subject.gear) {
      const chip = statusChip(shortName(gear.code),gear,()=>inspect(gear.code));
      trackCardPreview(chip,gear.code);
      statuses.append(chip);
    }
    for (const flag of subject.flags) {
      if (flag.name) statuses.append(statusChip(flag.name,flag,flag.code?()=>inspect(flag.code):flag.hidden?()=>openConcealedRules():undefined));
    }
    vitals.append(meter,count);
    meta.replaceChildren(vitals,statuses);
    if (statusScroll) meta.scrollTop = statusScroll;
  }

  function statusChip(name,status,onClick) {
    const chip=onClick?button(undefined,onClick,'status-chip'):node('span',undefined,'status-chip');
    chip.append(node('span',name,'status-name'));
    if (status.hidden && !status.code) chip.classList.add('concealed-status');
    if (status.remaining) {
      const label=`${status.remaining}${status.unit}`;
      const badge=node('small',label,'status-expiry');
      badge.title=`剩余 ${label}`;
      chip.append(badge);
      chip.setAttribute('aria-label',`${name}，剩余 ${label}`);
    }
    return chip;
  }

  function actingSeat(view) {
    if (activeCue?.actor) return activeCue.actor;
    if (pending) return pending.actor;
    return tickReason==='card' && view.last ? view.last.actor : view.who;
  }

  function targetOptions() { return !autoplay && pending?.target ? pending.options : []; }

  function findLink(pair) {
    if (!pair || pair[0]===pair[1]) return undefined;
    return Object.keys(links).find((id)=>pair.every((seat)=>links[id].includes(seat)));
  }

  function edge(id,text,val) {
    const element = ui(id);
    const choice = targetOptions().find((option)=>findLink(option.edge)===id);
    element.replaceChildren(document.createTextNode(`${choice?.label ?? text} `),node('b',val));
    element.disabled = !choice;
    element.classList.toggle('targetable-link',Boolean(choice));
    element.title = choice?.label ?? '';
  }

  function playCaption(play) {
    const direction = play.edge?.map((id)=>NAMES[id]).join(' ↔ ') ?? [play.target,...(play.secondary??[])].map((id)=>NAMES[id]).filter(Boolean).join('、');
    const to = direction && (play.edge || play.actor!==play.target) ? ` → ${direction}` : '';
    return `${NAMES[play.actor]}${play.mode}【${play.concealed?'暗置牌':cardName(play.code)}】${to}`;
  }

  function renderStory(story) {
    const detail = ui('exchange-details');
    detail.replaceChildren();
    const { replies, effects } = story ? OfficeGame.exchangeDetails(story.entries,story.primary) : {replies:[],effects:[]};
    detail.hidden = !story || (story.finished && !replies.length && !effects.length);
    if (detail.hidden) return;
    const row = (title,entries,fallback,limit) => {
      const text = entries.slice(0,limit).map((entry)=>entry.text).join(' ');
      const more = entries.length>limit ? ` 另 ${entries.length-limit} 项见战报。` : '';
      const item = node('div');
      item.append(node('dt',title),node('dd',(text || fallback)+more));
      detail.append(item);
    };
    row('应对',replies,story.finished?'未亮出响应牌':'等待结算',2);
    row('结果',effects,story.finished?'牌效已结算':'待结算',3);
  }

  function renderCenter(view) {
    edge('bc','领导 ↔ 同事',view.distance.bc);
    edge('bp','我 ↔ 领导',view.distance.bp);
    edge('pc','我 ↔ 同事',view.distance.pc);
    const last = view.last;
    const event = ui('event');
    event.closest('.board').classList.toggle('is-targeting',Boolean(!autoplay && pending?.target));
    event.classList.toggle('effect-caption',Boolean(activeCue));
    if (pending?.target) {
      event.textContent = pending.title;
      return;
    }
    if (activeCue) {
      const source = NAMES[activeCue.actor];
      const target = NAMES[activeCue.target];
      const direction = source && target && source!==target ? `${source} → ${target}` : source ?? target;
      const effect = activeCue.code ? `【${activeCue.concealed?'暗置牌':cardName(activeCue.code)}】` : '';
      event.textContent = [direction,effect].filter(Boolean).join(' · ') || activeCue.title;
    } else event.textContent = view.story ? playCaption(view.story.primary) : (tickReason==='card' ? last?.text : view.log.at(-1)?.text) ?? '';
    renderStory(view.story);
  }

  function renderRoundPlays(view) {
    if (renderedRound!==view.round) {
      for (const actor of Object.keys(positions)) {
        const lane = ui(`${actor}-plays`);
        lane.replaceChildren();
        lane.classList.remove('stacked');
      }
      renderedRound = view.round;
    }
    const spotlightSerial = tickReason==='card' ? view.last?.serial : undefined;
    for (const play of view.log) {
      if (play.round===view.round && play.kind==='play' && play.serial>renderedPlay && play.serial!==spotlightSerial) placeRoundPlay(play);
    }
  }

  const workRecaps = { S01:'交 1 份工作', S02:'交 2 份 · 心气 −1', S03:'交 1 份工作', S11:'交 1 份工作' };
  const concealedRecaps = { S29:'等自己打卡', S30:'积累黑料', S37:'等心气降至 1 或更低' };
  const revealedRecaps = {
    B05:'交 1 份 · 未交扣 1',
    B07:'交 2 份 · 未交受伤',
    S25:'领导受伤 1 · 摸 1',
    S29:'恢复 2 · 领导受伤 2',
    S34:'心气 −2 · 距离→3',
    S37:'恢复 2 · 摸 2',
  };

  function roundRecap(play,card) {
    if (!card) return '等待触发';
    if (play.mode==='亮出') return '展示手牌';
    if (play.mode==='交活' && workRecaps[play.code]) return workRecaps[play.code];
    if (play.mode==='暗置' && play.code==='S34') return play.target==='boss'?'等领导下次派活':'等同事下次干活';
    if (play.mode==='暗置' && concealedRecaps[play.code]) return concealedRecaps[play.code];
    if (play.mode==='翻开' && revealedRecaps[play.code]) return revealedRecaps[play.code];
    if (play.mode==='弃置' && play.code==='S30') return '黑料换摸牌';
    if (play.code==='S05') return play.actor===play.target ? '恢复 1' : '距离 −1 · 双方各摸 1';
    if (play.code==='S23' && play.target!=='boss') return '伤害 1 · 弃 1 张手牌';
    if (play.code==='S19') return play.mode==='响应' ? '免连坐或背锅' : '与领导距离→2';
    return card.numbers.split(' · ').slice(0,2).join(' · ');
  }

  function inspectPlayedCard(code, back) {
    if (code) inspect(code,back);
    else openConcealedRules(back);
  }

  function openRoundPile(lane) {
    const list = node('div',undefined,'gallery');
    for (const tile of lane.querySelectorAll('.round-card')) {
      const code = tile.dataset.publicCard;
      const open = ()=>inspectPlayedCard(code,()=>openRoundPile(lane));
      list.append(code ? face(code,open,'compact') : button('暗置牌',open,'round-concealed'));
    }
    modal(lane.getAttribute('aria-label'),[list]);
    ui('dialog').scrollTop = 0;
  }

  function placeRoundPlay(play) {
    for (const actor of Object.keys(positions)) ui(`${actor}-plays`).querySelector('.latest')?.classList.remove('latest');
    const lane = ui(`${play.actor}-plays`);
    const card = play.concealed ? undefined : OfficeCards[play.code];
    const tile = button(undefined,()=>inspectPlayedCard(card?.id),
      card ? `round-card latest ink-${card.category}` : 'round-card latest round-concealed');
    tile.setAttribute('aria-label',`${play.text}，${card?'查看牌面':'查看暗置规则'}`);
    tile.dataset.serial = play.serial;
    const recap = roundRecap(play,card);
    if (card) {
      tile.dataset.publicCard = card.id;
      trackCardPreview(tile,card.id);
    }
    else {
      tile.dataset.tip = '暗置牌 · 点击查看玩法';
      tile.title = `${play.text}\n${recap}`;
    }
    const heading = node('span',undefined,'round-card-head');
    const stamp = node('span',card?.category ?? '暗','face-mark round-mark');
    stamp.setAttribute('aria-label',card?categoryName[card.category]:'暗置');
    heading.append(stamp,node('strong',card?.name ?? '暗置牌','round-name'));
    const art = card ? node('span',undefined,`round-illustration art art-${card.id}`)
      : node('span','密','round-illustration round-card-back');
    art.setAttribute('aria-hidden','true');
    const details = node('span',undefined,'round-details');
    details.append(node('span',recap,'round-effect'));
    if (card && ['交活','响应','翻开','暗置'].includes(play.mode)) details.append(node('small',play.mode,'round-mode'));
    tile.append(heading,art,details);
    lane.append(tile);
    layoutLane(lane);
    renderedPlay = play.serial;
    return tile;
  }

  function layoutLane(lane) {
    const tiles = [...lane.querySelectorAll('.round-card')];
    const pileButton = lane.querySelector('.round-pile-count');
    if (isPhoneLayout()) {
      const columns = lane.clientWidth >= 201 ? 2 : 1;
      const stacked = tiles.length > columns;
      lane.classList.toggle('stacked',stacked);
      if (!stacked) {
        pileButton?.remove();
        return;
      }
      tiles.forEach((tile,index)=>tile.style.setProperty('--offset',index / (tiles.length-1)));
      const count = pileButton ?? button(undefined,()=>openRoundPile(lane),'round-pile-count');
      count.textContent = `${tiles.length} 张`;
      count.setAttribute('aria-label',`查看${lane.getAttribute('aria-label')}，共 ${tiles.length} 张`);
      if (count!==lane.lastElementChild) lane.append(count);
      return;
    }
    pileButton?.remove();
    const singleRow = lane.classList.contains('single-row');
    const columns = Math.max(1,Math.floor((lane.clientWidth-3)/(singleRow?175:142)));
    const rows = singleRow ? 1 : 2;
    lane.style.setProperty('--lane-cols',columns);
    const stacked = tiles.length>columns*rows;
    lane.classList.toggle('stacked',stacked);
    if (!stacked) return;
    const perRow = Math.ceil(tiles.length/rows);
    tiles.forEach((tile,index)=>{
      const row = Math.floor(index/perRow);
      const start = row*perRow;
      const count = Math.min(perRow,tiles.length-start);
      tile.style.setProperty('--row',row);
      tile.style.setProperty('--offset',(index-start)/Math.max(1,count-1));
    });
  }

  function showTargetPreview(choice) {
    if (!choice || !pending?.target || !pending.options.includes(choice) || previewOption===choice) return;
    const preview = ui('target-preview');
    if (!preview) return;
    previewOption = choice;
    preview.textContent = `${choice.label} · ${choice.preview ?? ""}`;
    renderCue();
    const card = state.roles.you.hand.find(({uid})=>uid===pending.uid);
    if (card) renderProjections(card,[choice]);
  }

  function trackPreview(element,choice) {
    const preview = ()=>showTargetPreview(choice());
    element.addEventListener('pointerenter',preview);
    element.addEventListener('focus',preview);
  }

  function gameRect(element) {
    const rect = element.getBoundingClientRect();
    if (!rotated) return rect;
    // Convert screen bounds back to the axes of the sideways game stage.
    const frame = stage.getBoundingClientRect();
    return {
      left:rect.top-frame.top, right:rect.bottom-frame.top, width:rect.height,
      top:frame.right-rect.right, bottom:frame.right-rect.left, height:rect.width,
    };
  }

  function renderCue() {
    const layer = ui('effect-lines');
    const board = gameRect(layer);
    const selected = pending?.target && state.roles.you.hand.find((card)=>card.uid===pending.uid);
    const focus = previewOption ? {actor:'you',target:previewOption.target,edge:previewOption.edge,code:selected?.code}
      : activeCue ?? (tickReason==='card' ? state.last : tickReason==='result' ? state.story?.primary : null);
    const focusPair = focus?.edge ?? (focus?.actor && focus.target ? [focus.actor,focus.target] : null);
    const activeLink = findLink(focusPair);
    const secondaryLinks = (focus?.secondary ?? []).map((id)=>findLink([focus.actor,id]));
    layer.classList.toggle('has-active-link',Boolean(activeLink || secondaryLinks.some(Boolean)));
    const category = OfficeCards[focus?.code]?.category;
    const tone = focus?.edge || category==='机' ? 'intrigue'
      : category==='摸' ? 'support' : 'pressure';
    for (const [id,seats] of Object.entries(links)) {
      const line = ui(`line-${id}`);
      const active = id===activeLink || secondaryLinks.includes(id);
      line.classList.toggle('effect-arrow',active);
      line.dataset.tone = active ? tone : '';
      ui(id).classList.toggle('changed',active);
      const [from,to] = id===activeLink ? focusPair : active ? [focus.actor,seats.find((seat)=>seat!==focus.actor)] : seats;
      const source = gameRect(ui(from).querySelector('.portrait'));
      const target = gameRect(ui(to).querySelector('.portrait'));
      const x = source.left + source.width/2;
      const y = source.top + source.height/2;
      const dx = target.left + target.width/2 - x;
      const dy = target.top + target.height/2 - y;
      const length = Math.hypot(dx,dy);
      if (!length) continue;
      const start = Math.min(length*.2,source.width*.44);
      const end = Math.min(length*.24,target.width*.53);
      line.style.setProperty('--arrow-x',`${x-board.left+dx/length*start}px`);
      line.style.setProperty('--arrow-y',`${y-board.top+dy/length*start}px`);
      line.style.setProperty('--arrow-length',`${length-start-end}px`);
      line.style.setProperty('--arrow-angle',`${Math.atan2(dy,dx)}rad`);
    }
  }

  function renderSpotlight(view) {
    const spot = ui('spotlight');
    const play = tickReason==='card' ? view.last : null;
    spot.hidden = !play;
    if (!play || shownSpotlight===play.serial) return;
    shownSpotlight = play.serial;
    const category = play.concealed ? undefined : OfficeCards[play.code]?.category;
    OfficeAudio.play(category==='压'?'pressure':category==='反'?'counter':'flip');
    const inspectPlay = isPhoneLayout() ? ()=>{
      if (!cardFlight) inspect(play.code);
    } : undefined;
    const card = play.concealed ? node('div','暗置牌','card-back') : face(play.code,inspectPlay,'spotlight');
    if (!play.concealed && inspectPlay) card.setAttribute('aria-label',`查看【${cardName(play.code)}】牌面`);
    ui('spotlight-card').replaceChildren(card,node('p',playCaption(play),'spotlight-caption'));
  }

  function landSpotlight(play) {
    const mode = currentPace();
    const spot = ui('spotlight');
    const preview = ui('spotlight-card');
    const tile = placeRoundPlay(play);
    const from = gameRect(preview);
    const to = gameRect(tile);
    const completeLanding = ()=>{
      spot.hidden = true;
      OfficeAudio.play('land');
      if (currentPace()==='read' || currentPace()==='pause') {
        step();
        return;
      }
      tickReason = 'landed';
      schedulePlayback();
    };
    if (reducedMotion.matches || typeof preview.animate!=='function' || !from.width || !to.width) {
      completeLanding();
      return;
    }
    tile.classList.add('landing');
    const x = to.left+to.width/2-from.left-from.width/2;
    const y = to.top+to.height/2-from.top-from.height/2;
    const scale = Math.min(to.width/from.width,to.height/from.height,1);
    const duration = landingDurations[mode] ?? 180;
    const animation = preview.animate([
      {transform:'none',opacity:1},
      {transform:`translate(${x}px,${y}px) scale(${scale})`,opacity:.4},
    ],{duration,easing:'cubic-bezier(.4,0,.22,1)',fill:'forwards'});
    cardFlight = animation;
    const finish = ()=>{
      clearTimeout(fallback);
      if (cardFlight!==animation) return;
      cardFlight = null;
      animation.cancel();
      tile.classList.remove('landing');
      completeLanding();
    };
    const fallback = setTimeout(finish,duration + 80);
    animation.finished?.then(finish,finish);
  }

  function renderDeltas(view) {
    const layer = ui('delta-layer');
    const board = gameRect(layer);
    for (const entry of view.log.slice(narrated)) {
      const change = entry.change;
      if (!change) continue;
      const anchor = change.edge ? ui(findLink(change.edge)) : ui(change.target)?.querySelector('.health-meter');
      if (!anchor) continue;
      const rect = gameRect(anchor);
      const tag = node('span',`${change.value>0?'＋':'−'}${Math.abs(change.value)} ${change.unit}`,'delta');
      tag.dataset.tone = change.edge?'intrigue':change.value>0?'support':'pressure';
      tag.style.left = `${rect.left-board.left+rect.width/2}px`;
      tag.style.top = `${rect.top-board.top+rect.height/2}px`;
      layer.append(tag);
      const lifetime = setTimeout(()=>tag.remove(),1700);
      tag.addEventListener('animationend',()=>{
        clearTimeout(lifetime);
        tag.remove();
      },{once:true});
    }
    narrated = view.log.length;
  }

  function handDestinations(card) {
    if (pending?.target && pending.uid===card.uid) return targetOptions().filter(({target,edge})=>target||edge);
    const choice = !pending?.count && pending?.options.find(({value})=>value===card.uid);
    if (pending?.board) return choice?.targets ?? [];
    if (pending?.response && choice) {
      const source = pending.cue?.actor ?? 'boss';
      const target = card.code==='S14' ? 'boss' : ['S16','S17'].includes(card.code) ? source : 'you';
      return [{target}];
    }
    return [];
  }

  function clearProjections() {
    ui('target-projections').replaceChildren();
    for (const element of document.querySelectorAll('.preview-target,.preview-link')) element.classList.remove('preview-target','preview-link');
  }

  function renderProjections(card,destinations) {
    clearProjections();
    const layer = ui('target-projections');
    const board = gameRect(layer);
    const labels = new Map();
    const mark = ({target,edge,text})=>{
      const link = findLink(edge);
      const anchor = ui(link ?? target);
      if (!anchor) return;
      anchor.classList.add('preview-target');
      if (link) ui(`line-${link}`).classList.add('preview-link');
      if (!text) return;
      if (!labels.has(anchor)) labels.set(anchor,new Set());
      labels.get(anchor).add(text);
    };
    for (const destination of destinations) {
      mark(destination);
      for (const change of OfficeGame.projectCard(state,'you',card.code,destination,Boolean(pending?.response))) mark(change);
    }
    for (const [anchor,values] of labels) {
      const rect = gameRect(anchor);
      const badge = node('div',undefined,'projection-tag');
      badge.append(...[...values].map((text)=>node('span',text)));
      badge.style.left = `${rect.left-board.left+rect.width/2}px`;
      badge.style.top = `${(anchor.classList.contains('edge')?rect.bottom+4:rect.top+5)-board.top}px`;
      layer.append(badge);
    }
    return labels.size>0;
  }

  function clearCardPreview(source) {
    if (!cardPreview || source && cardPreview.source!==source) return;
    if (cardPreview.handCard) clearProjections();
    cardPreview = undefined;
    ui('card-preview').hidden = true;
  }

  function showCardPreview(code,source,handCard) {
    const dialog = ui('dialog');
    const inDialog = dialog.contains(source);
    if (dialog.open!==inDialog || (!inDialog && !ui('spotlight').hidden) || cardPreview?.source===source) return;
    clearCardPreview();
    cardPreview = {source,handCard};
    const preview = ui('card-preview');
    const container = inDialog ? dialog : stage;
    if (preview.parentElement!==container) container.append(preview);
    const content = [face(code)];
    if (handCard && renderProjections(handCard,handDestinations(handCard))) {
      content.push(node('p','预计变化 · 反制前','projection-key'));
    }
    preview.replaceChildren(...content);
    preview.style.removeProperty('--square-art-max');
    preview.hidden = false;
    const rotatedDialog = rotated && inDialog ? gameRect(dialog) : null;
    let area = { left:toyInsets.left, right:innerWidth-toyInsets.right, top:toyInsets.top, bottom:innerHeight-toyInsets.bottom };
    if (rotated) area = rotatedDialog ?? { left:0, right:stage.clientWidth, top:0, bottom:stage.clientHeight };
    const left = area.left + 8;
    const right = area.right - 8;
    const top = area.top + 8;
    const bottom = area.bottom - 8;
    const overflow = preview.offsetHeight - (bottom - top);
    if (overflow>0) {
      const artWidth = preview.querySelector('.art').offsetWidth;
      preview.style.setProperty('--square-art-max',`${Math.max(48,artWidth-overflow)}px`);
    }
    const rect = gameRect(source);
    const {width,height} = gameRect(preview);
    const x = rect.right+10+width<=right ? rect.right+10
      : rect.left-10-width>=left ? rect.left-10-width
      : rect.left+(rect.width-width)/2;
    const above = rect.top-height-8;
    const y = x>=rect.right || x+width<=rect.left ? rect.bottom-height
      : above>=top || rect.top-top>bottom-rect.bottom ? above : rect.bottom+8;
    const offsetX = rotatedDialog ? rotatedDialog.left+dialog.clientLeft-dialog.scrollLeft : 0;
    const offsetY = rotatedDialog ? rotatedDialog.top+dialog.clientTop-dialog.scrollTop : 0;
    preview.style.left = `${Math.max(left,Math.min(x,right-width))-offsetX}px`;
    preview.style.top = `${Math.max(top,Math.min(y,bottom-height))-offsetY}px`;
  }

  function trackCardPreview(element,code,handCard) {
    const show = ()=>showCardPreview(code,element,handCard);
    const clear = ()=>clearCardPreview(element);
    element.addEventListener('pointerenter',(event)=>{ if (event.pointerType!=='touch') show(); });
    element.addEventListener('pointerleave',clear);
    element.addEventListener('focus',()=>{ if (element.matches(':focus-visible')) show(); });
    element.addEventListener('blur',clear);
  }

  function select(uid) {
    if (autoplay || pending?.target) return;
    if (pending?.board && pending.options.some((option)=>option.value===uid)) {
      answer(uid);
      return;
    }
    if (pending?.count && pending.options.some((entry)=>entry.value===uid)) {
      if (picked.includes(uid)) picked = picked.filter((entry)=>entry!==uid);
      else if (picked.length < pending.count) picked.push(uid);
      else picked = [...picked.slice(1),uid];
    } else picked = picked[0]===uid?[]:[uid];
    render();
    [...ui('hand').querySelectorAll('button')].find((entry)=>entry.dataset.uid===uid)?.focus({preventScroll:true});
  }

  function inspectHandCard(card) {
    const choice = pending;
    const allowed = choice?.options.some((option)=>option.value===card.uid && !option.disabled);
    let action;
    if (allowed && !choice.target) {
      const label = choice.count ? (picked.includes(card.uid)?'取消选择':'选中这张')
        : choice.response ? '打出响应' : choice.board ? '出牌' : '确认此牌';
      action = { label, confirm:()=>{
        if (pending!==choice) return;
        ui('dialog').close();
        if (choice.count) select(card.uid);
        else answer(card.uid);
      }};
    }
    inspect(card.code,undefined,action);
  }

  const canPayWith = (options,uid) => options.some((option)=>!option.disabled && option.workUids?.includes(uid));

  function renderHand(view) {
    const player = view.roles.you;
    const field = ui('hand');
    const scroll = field.scrollLeft;
    ui('hand-count').textContent = view.outcome ? `${player.handCount} 张 · 对局结束`
      : `${player.handCount} / ${player.limit} 张${player.handCount>player.limit?` · 下班弃 ${player.handCount-player.limit} 张`:''}`;
    const choices = autoplay ? [] : pending?.options ?? [];
    if (cardPreview?.handCard) clearCardPreview();
    field.replaceChildren(...player.hand.map((card)=>{
      const element = face(card.code,(event)=>{
        if (isPhoneLayout() || event.pointerType==='touch') inspectHandCard(card);
        else select(card.uid);
      },'compact');
      element.dataset.uid = card.uid;
      element.disabled = Boolean(autoplay);
      const offered = choices.some((choice)=>choice.value===card.uid);
      const playable = !autoplay && (pending?.target ? pending.uid===card.uid : offered && (pending?.board || pending?.response) && !pending?.count);
      const payable = canPayWith(choices,card.uid);
      element.classList.toggle('legal',Boolean(playable));
      element.classList.toggle('selectable',payable || offered && !playable);
      element.classList.toggle('unavailable',!playable && !offered && !payable);
      element.classList.toggle('selected',picked.includes(card.uid));
      element.setAttribute('aria-pressed',String(picked.includes(card.uid)));
      trackCardPreview(element,card.code,card);
      return element;
    }));
    if (!player.hand.length) field.append(node('p','手牌已空','empty-hand'));
    field.scrollLeft = scroll;
  }

  function answer(value) {
    if (!autoplay) commitChoice(value);
  }

  function commitChoice(value) {
    if (!pending) return;
    if (pending.count) {
      if (!Array.isArray(value) || (!value.length && !pending.optional) || value.length && value.length!==pending.count || new Set(value).size!==value.length || value.some((uid)=>!pending.options.some((option)=>option.value===uid))) return;
    } else if (!pending.options.some((option)=>option.value===value && !option.disabled)) return;
    if (state.lesson) {
      if (pending.target && value==='pass') tutorialAnswers.pop();
      else tutorialAnswers.push(value);
    }
    pending = null;
    picked = [];
    step(value);
  }

  function renderDecision(view) {
    const area = ui('decision');
    const controls = node('div',undefined,'decision-buttons');
    if (pending?.instruction || state.lesson==='done') {
      area.replaceChildren();
      return;
    }
    if (view.outcome) {
      area.replaceChildren(node('p',outcomes[view.outcome]));
      if (matchResult) {
        controls.append(button('查看结算',openMatchResult,'primary'));
        area.append(controls);
      }
      return;
    }
    if (autoplay) {
      area.replaceChildren(...(pending ? [node('p',pending.title,'hint')] : []));
      return;
    }
    const card = view.roles.you.hand.find((entry)=>picked.includes(entry.uid));
    const payable = card && pending && canPayWith(pending.options,card.uid);
    const isLegal = card && (pending?.target ? pending.uid===card.uid : payable || pending?.options.some((entry)=>entry.value===card.uid));
    const usedKind = card && pending?.board && view.spent.includes(OfficeGame.activeKind(card.code));
    const reason = usedKind ? `本回合已用过${quotaNames[OfficeGame.activeKind(card.code)]}。`
        : card && !isLegal ? OfficeGame.responseOnly(card.code) ? '仅响应 · 当前没有这张牌的响应机会。' : pending ? '当前步骤不能使用这张牌。' : '' : '';
    if (!pending) {
      area.replaceChildren();
      if (card) area.append(button('完整牌面',()=>inspect(card.code)));
      return;
    }
    const matches = pending.options.filter((option)=>picked.includes(option.value));
    const subject = card ? cardName(card.code) : '';
    const phone = isPhoneLayout();
    const prompt = phone && pending.board && state.lesson!=='end' ? '点手牌查看 · 确认后出牌' : pending.title;
    area.replaceChildren(node('p',`${prompt}${pending.count?`（${matches.length}/${pending.count}）`:''}`));
    const cue = pending.cue;
    if (!state.lesson && pending.response && cue?.code && cue.actor && cue.target && cue.actor!==cue.target) {
      const faceName=cue.concealed?'暗置牌':cardName(cue.code);
      area.prepend(node('p',`等你响应 · ${NAMES[cue.actor]}对${NAMES[cue.target]}使用了【${faceName}】`,'response-context'));
    }
    if (pending.target) {
      const hint = phone ? '点高亮目标或选项，确定出牌对象。' : '悬停或聚焦高亮目标可预览，右键或 Esc 取消。';
      const preview = node('p',previewOption ? `${previewOption.label} · ${previewOption.preview ?? ""}` : hint,'target-preview');
      preview.id = 'target-preview';
      preview.setAttribute('aria-live','polite');
      area.append(preview);
    }
    if (subject && !pending.target) area.append(node('p',payable?'可用于交活，选择下方的交付组合。':reason || subject,'hint'));
    if (pending.count) {
      for (const entry of pending.options.filter((option)=>!view.roles.you.hand.some((entry)=>entry.uid===option.value))) {
        const choice = button(entry.label,()=>select(entry.value));
        choice.setAttribute('aria-pressed',String(picked.includes(entry.value)));
        controls.append(choice);
      }
      if (pending.optional) controls.append(button('不支付 / 放弃',()=>answer([])));
      controls.append(button('确认选择',()=>answer(matches.map((entry)=>entry.value)),'primary',matches.length!==pending.count));
    } else {
      const allowed = pending.options.find((option)=>option.value===picked[0]);
      const ownHand = new Set(view.roles.you.hand.map((entry)=>entry.uid));
      const handChoices = pending.options.filter((option)=>ownHand.has(option.value));
      for (const entry of pending.options.filter((option)=>!ownHand.has(option.value))) {
        const primary = state.lesson==='end' || (state.lesson || pending.target) && entry.value!=='pass';
        const choice = button(entry.label,()=>answer(entry.value),primary?'primary':'',entry.disabled);
        if (entry.target || entry.edge) {
          choice.title = entry.label;
          trackPreview(choice,()=>entry);
        }
        controls.append(choice);
      }
      if (handChoices.length && !pending.board) controls.append(button(pending.response?'打出响应':'确认此牌',()=>answer(allowed?.value),'primary',!allowed || !ownHand.has(allowed.value)));
    }
    if (card) controls.append(button('完整牌面',()=>inspect(card.code),state.lesson==='attack' && pending.target?'tutorial-inspect':''));
    area.append(controls);
  }

  function renderTutorialCards() {
    const cards = ui('tutorial-cards');
    if (cards.childElementCount) return;
    const examples = [
      ['S23','主动出击，给对手造成伤害。'],
      ['S04','恢复心气。有些摸鱼牌也能补牌或干活。'],
      ['S14','受到攻击时，可以按牌面条件防御或反击。'],
      ['S32','改变关系或布置陷阱。这张可以拉同事一起挡伤。'],
    ];
    for (const [code,description] of examples) {
      const example = node('article',undefined,'tutorial-example');
      example.append(
        node('h2',categoryName[OfficeCards[code].category]),
        face(code,undefined,'compact'),
        node('p',description),
      );
      cards.append(example);
    }
  }

  function highlightTutorial(game,selector) {
    const targets = new Set(selector ? game.querySelectorAll(selector) : []);
    for (const element of game.querySelectorAll('[data-tutorial-focus]')) {
      if (!targets.has(element)) element.removeAttribute('data-tutorial-focus');
    }
    for (const element of targets) element.setAttribute('data-tutorial-focus','');
  }

  function renderTutorial(view) {
    const lesson = state.lesson;
    const tutorial = ui('tutorial');
    const game = ui('game');
    const cards = ui('tutorial-cards');
    const previous = game.dataset.tutorialFrame;
    if (previous==='library' && lesson!=='library') {
      const dialog = ui('dialog');
      if (dialog.hasAttribute('data-gallery-demo')) dialog.close();
      cancelGalleryDemo();
    }
    tutorial.hidden = !lesson;
    cards.hidden = lesson!=='cards';
    if (!lesson) {
      if (game.hasAttribute('data-tutorial-frame')) {
        delete game.dataset.tutorialFrame;
        highlightTutorial(game,'');
      }
      return;
    }
    game.dataset.tutorialFrame = lesson;
    if (lesson==='library' && previous!==lesson) showGalleryDemo();
    if (!cards.hidden) renderTutorialCards();
    const done = lesson==='done';
    ui('skip-tutorial').hidden = done;
    ui('tutorial-replay').hidden = !done;
    ui('tutorial-back').disabled = !tutorialAnswers.length;
    ui('tutorial-next').textContent = done ? '开始正式对局' : '下一步';
    tutorial.toggleAttribute('data-dock-bottom',lesson==='clock-result' || !pending && ['attack','response'].includes(lesson));
    const touch = isPhoneLayout();
    const frames = {
      goal:[1,'怎么赢','头像旁的爱心是心气。把领导的心气打到 0，自己还在职，就赢了。',
        '#boss .health-meter, #you .health-meter'],
      cards:[2,'认识四类牌','看牌左上角的「压、摸、反、机」，就知道这是什么牌。','.tutorial-example'],
      library:[2,'在哪里查牌','右上角的「牌谱」可以查看全部卡牌和完整牌效。','#library'],
      'clock-in':[3,'打卡','每轮按「领导 → 你 → 同事」行动。你上轮暗置的【自导自演】，这轮打卡时会自动翻开。',
        '.turn-context, #you .statuses .status-chip'],
      'clock-result':[3,'打卡结算',pending?.instruction || tickReason==='result'
        ? '你上轮暗置的【自导自演】在本轮生效。你恢复 1 点心气，领导失去 2 点，你与领导的距离变为 1。'
        : '打卡时，你上轮暗置的【自导自演】会自动翻开并结算。',
        '.turn-context, .exchange-panel, #boss .health-meter, #you .health-meter, #bp'],
      draw:[4,'摸牌','打卡后，你从共用牌堆摸 2 张。刚摸到的牌在手牌末尾。',
        '.deck-counts > div:last-child, #hand .face:nth-last-child(-n + 2)'],
      attack:[5,pending?.target?'选目标':'搬砖出牌',pending?.target
        ? (touch?'点高亮的领导头像，确定要打谁。':'点「完整牌面」查看牌效，然后点高亮的领导头像。')
        : pending?.board ? (touch?'点高亮手牌看完整牌面，再点「出牌」。':`点高亮的【开会掀桌】选牌。本回合最多主动出 ${RULES.activeCards} 张牌。`)
          : '出牌后，到牌桌中央看结算。',
      pending?.target ? '#boss .portrait, #decision .primary, .tutorial-inspect'
        : pending?.board ? '#hand .legal, #quota' : '.exchange-panel, #boss .health-meter'],
      response:[6,'反制响应',tickReason==='result' ? '【工作留痕】挡下了这次攻击，还让领导失去 2 点心气。'
        : pending?.response && picked.length ? '点高亮的「打出响应」确认。'
          : '下一轮，领导攻击你。点亮起的【工作留痕】，再点「打出响应」。',
      pending?.response ? '#hand .legal, #decision .primary:not(:disabled)' : '.exchange-panel, #boss .health-meter'],
      end:[7,'准备下班','手牌上限等于心气，最低 3 张。点「结束出牌」，下班时弃掉超出的牌。',
        '.hand-title, #decision .primary'],
      discard:[7,'下班弃牌',picked.length ? '已选好要弃的牌。点发光的「确认选择」。'
        : `你有 ${view.roles.you.handCount} 张手牌，上限 ${view.roles.you.limit} 张。选 1 张，再点「确认选择」。`,
        picked.length ? '#hand .selected, #decision .primary:not(:disabled)' : '#hand .selectable, .hand-title'],
      done:[null,'教程完成','正式局里，随时点上方发光的「玩法」回看规则。','#learn'],
    };
    const [number,title,hint,focus] = frames[lesson];
    const progress = ui('tutorial-progress');
    progress.hidden = number===null;
    if (!progress.hidden && progress.textContent!==`${number} / 7`) progress.textContent = `${number} / 7`;
    if (ui('tutorial-title').textContent!==title) ui('tutorial-title').textContent = title;
    if (ui('tutorial-hint').textContent!==hint) ui('tutorial-hint').textContent = hint;
    highlightTutorial(game,focus);
  }

  function render() {
    const view = OfficeGame.publicView(state);
    const round = `第 ${view.round} 回合`;
    const actor = view.phase==='对局结束' ? view.phase : `${seatNames[view.who]} · ${view.phase}`;
    if (ui('round').textContent!==round) ui('round').textContent = round;
    if (ui('actor').textContent!==actor) ui('actor').textContent = actor;
    ui('boss-count').textContent = view.decks.B;
    ui('shared-count').textContent = view.decks.S;
    const playerChoice = Boolean(pending && !pending.instruction && !autoplay && !view.outcome);
    const quota = ui('quota');
    quota.hidden = !(playerChoice && view.who==='you' && isActiveChoice());
    quota.textContent = quota.hidden ? '' : [
      `你主动出牌 ${view.actions}/${view.actionLimit}`,
      ...['pressure','work'].map((kind)=>`${quotaNames[kind]} ${Number(view.spent.includes(kind))}/1`),
    ].join(' · ');
    ui('autoplay-toggle').classList.toggle('is-action-ready',playerChoice);
    for (const id of Object.keys(positions)) renderSeat(id,view);
    renderCenter(view);
    renderRoundPlays(view);
    renderCue();
    renderSpotlight(view);
    renderDeltas(view);
    renderHand(view);
    renderDecision(view);
    renderTutorial(view);
  }

  function isActiveChoice() { return pending?.board || pending?.target; }

  function updateClock() {
    if (!state || !clock) return;
    if (state.lesson) {
      ui('clock').hidden = true;
      ui('response-meter').hidden = true;
      return;
    }
    const now = performance.now();
    const elapsed = Math.max(0,now-clock.last);
    clock.last = now;
    const field = ui('clock');
    const playStage = state.phase==='搬砖' && !state.outcome;
    const key = `${state.round}:${state.who}`;
    if (playStage && clock.turn !== key) {
      clock.turn = key;
      clock.playLeft = RULES.turnSeconds * 1000;
    }
    const separateChoice = pending && !isActiveChoice();
    const newPrompt = clock.prompt !== pending;
    const optional = pending?.optional || pending?.options.some(({value})=>value==='pass');
    if (newPrompt) {
      clock.prompt = pending;
      clock.promptLeft = (optional ? RULES.responseSeconds : RULES.requiredSeconds) * 1000;
    }
    if (autoplay) {
      ui('response-meter').hidden = true;
      field.hidden = true;
      return;
    }
    const isResponse = pending?.response || pending?.cue && optional;
    ui('response-meter').hidden = !isResponse;
    field.hidden = !(separateChoice || playStage && isActiveChoice());
    if (tickReason==='cue' || tickReason==='result' || !playStage && !separateChoice) return;
    const paused = ui('dialog').open || pace==='pause';
    if (!paused && separateChoice && !newPrompt) clock.promptLeft -= elapsed;
    const thinking = isActiveChoice() || (!pending && tickReason==='think');
    if (!paused && playStage && thinking && !state.playExpired) clock.playLeft -= elapsed;
    const remaining = Math.max(0,Math.ceil((separateChoice ? clock.promptLeft : clock.playLeft) / 1000));
    if (!field.hidden) {
      const label = !separateChoice ? '出牌' : isResponse ? '响应' : '选择';
      field.textContent = paused ? '计时暂停' : `${label} ${remaining} 秒`;
      field.classList.toggle('urgent',remaining<=5 && !paused);
    }
    if (isResponse) ui('response-progress').value = Math.max(0,clock.promptLeft)/((optional?RULES.responseSeconds:RULES.requiredSeconds)*10);
    if (paused || remaining>0) return;
    if (separateChoice) answer(OfficeGame.timedChoice(state,pending));
    else if (playStage && thinking && !state.playExpired) {
      OfficeGame.expireTurn(state);
      if (isActiveChoice()) answer('pass');
    }
  }

  function pausePlayback() {
    if (!playback || playback.started===null) return;
    clearTimeout(timer);
    playback.left = Math.max(0,playback.left - (performance.now() - playback.started));
    playback.started = null;
  }

  function resumePlayback() {
    if (!playback || playback.started!==null || ui('dialog').open || currentPace()==='pause' || reviewHold()) return;
    playback.started = performance.now();
    timer = setTimeout(advancePlayback,playback.left);
  }

  function advancePlayback() {
    if (!playback) return;
    pausePlayback();
    playback = null;
    playbackControls();
    if (autoplay && pending) commitChoice(OfficeGame.autoChoice(state,pending));
    else if (tickReason==='card') landSpotlight(state.last);
    else step();
  }

  function reviewHold() {
    return currentPace()==='read' && tickReason==='result' && state.story?.hasAI;
  }

  function currentPace() { return state?.lesson ? 'normal' : autoplay ?? pace; }

  const normalDelays = { cue:180, card:480, landed:500, draw:760, result:950, think:300, pass:350 };
  const aiDelays = { card:800, landed:800 };
  const readingDelays = { cue:1650, card:2000, draw:1050, result:4200, think:700, pass:850 };
  const landingDurations = { read:420, fast:100, turbo:45, rapid:12 };
  const paceMultiplier = { fast:2, turbo:8, rapid:16 };

  function presentationDelay(reason,mode) {
    const actor = state.last?.actor;
    const configured = (actor==='boss' || actor==='peer' ? aiDelays[reason] : undefined) ?? normalDelays[reason];
    if (mode==='read') return readingDelays[reason] ?? configured ?? 300;
    return (configured ?? 180) / (paceMultiplier[mode] ?? 1);
  }

  function schedulePlayback() {
    playback = { left:presentationDelay(pending ? 'think' : tickReason,currentPace()), started:null };
    resumePlayback();
    playbackControls();
    updateClock();
  }

  function step(value) {
    presentStep(iterator.next(value));
  }

  function presentStep(next) {
    clearCardPreview();
    clearProjections();
    previewOption = undefined;
    nextButton.hidden = true;
    if (next.done) {
      pending = null;
      activeCue = null;
      tickReason = null;
      render();
      if (state.lesson==='done') ui('tutorial-next').focus({preventScroll:true});
      updateClock();
      return;
    }
    if (next.value.type==='choice') {
      pending = next.value;
      activeCue = pending.cue;
      tickReason = null;
      picked = pending.uid ? [pending.uid] : [];
      if (pending.response) OfficeAudio.play('response');
      if (state.lesson==='draw') OfficeAudio.play('draw');
      const hand = ui('hand');
      if (state.lesson && (state.lesson==='attack' && pending.board || pending.response)) hand.scrollLeft = 0;
      render();
      if (state.lesson) {
        if (state.lesson==='draw') hand.scrollLeft = hand.scrollWidth;
        const control = pending.instruction ? ui('tutorial-next')
          : (pending.board && state.lesson==='attack' || pending.response) ? hand.querySelector('.legal')
          : pending.count ? hand.querySelector('.selectable')
          : ui('decision').querySelector('.tutorial-inspect, .primary:not(:disabled)');
        control?.focus({preventScroll:true});
      }
      if (autoplay) schedulePlayback();
      else updateClock();
      return;
    }
    activeCue = next.value.cue;
    tickReason = next.value.type==='cue' ? 'cue' : next.value.reason;
    if (tickReason==='turn' && state.who==='you') OfficeAudio.play('turn');
    if (tickReason==='draw' && state.who==='you') OfficeAudio.play('draw');
    if (tickReason==='gameover') {
      const cue = state.outcome==='win' ? 'win' : ['loss','promotion'].includes(state.outcome) ? 'loss' : 'drawResult';
      OfficeAudio.play(cue);
      if (!state.lesson) {
        autoplay = null;
        matchResult ??= recordMatch(state.outcome);
        syncPlaybackMode();
        render();
        openMatchResult({ offerConsent:true });
        return;
      }
    }
    render();
    schedulePlayback();
  }

  function stopPresentation() {
    clearTimeout(timer);
    playback = null;
    const flight = cardFlight;
    cardFlight = null;
    flight?.cancel();
    renderedRound = null;
    renderedPlay = 0;
    shownSpotlight = 0;
    ui('delta-layer').replaceChildren();
  }

  function nextTutorialPrompt(next) {
    while (!next.done && next.value.type!=='choice') next = iterator.next();
    return next;
  }

  function backTutorial() {
    if (!tutorialAnswers.length) return;
    tutorialAnswers.pop();
    stopPresentation();
    state = OfficeGame.tutorialGame();
    iterator = OfficeGame.practice(state);
    // Reconstruct the previous prompt without repeating already played animations.
    let next = nextTutorialPrompt(iterator.next());
    for (const value of tutorialAnswers) next = nextTutorialPrompt(iterator.next(value));
    narrated = state.log.length;
    presentStep(next);
  }

  function continueTutorial() {
    if (state.lesson==='done') {
      start();
      const learn = ui('learn');
      if (!reducedMotion.matches && typeof learn.animate==='function') {
        learn.animate([
          { scale:1, filter:'brightness(1)' },
          { scale:1.14, filter:'brightness(1.4) drop-shadow(0 0 8px #f8ca87)', offset:.35 },
          { scale:1, filter:'brightness(1)' },
        ],{ duration:1100, easing:'ease-in-out' });
      }
      return;
    }
    if (!pending) {
      if (!playback && !cardFlight) return;
      stopPresentation();
      presentStep(nextTutorialPrompt(iterator.next()));
      return;
    }
    if (pending.count) {
      if (picked.length===pending.count) answer([...picked]);
      else select(pending.options.find(({value})=>!picked.includes(value))?.value);
      return;
    }
    answer(pending.options.find(({disabled})=>!disabled)?.value);
  }

  function start() { startMatch(false); }
  function startTutorial() { startMatch(true); }

  function returnToOpening() {
    stopPresentation();
    autoplay = null;
    clearInterval(clockInterval);
    clockInterval = undefined;
    state = undefined;
    matchResult = undefined;
    ui('game').hidden = true;
    ui('opening').hidden = false;
    ui('dialog').close();
    ui('start-game').focus({preventScroll:true});
    renderOpeningWins();
    if (!accountStats || rankReadError) refreshAccount();
    refreshGlobalCounts();
  }

  function startMatch(tutorial) {
    const fromOpening = !ui('opening').hidden;
    ui('opening').hidden = true;
    ui('game').hidden = false;
    ui('game').toggleAttribute('data-tutorial',tutorial);
    autoplay = null;
    OfficeAudio.unlock('start');
    stopPresentation();
    if (ui('dialog').open) ui('dialog').close();
    matchResult = undefined;
    state = tutorial ? OfficeGame.tutorialGame() : OfficeGame.game();
    if (!tutorial) {
      startedFormalMatch = true;
      if (rankSharing==='public') updateGlobalCounters();
    }
    syncPlaybackMode();
    iterator = tutorial ? OfficeGame.practice(state) : OfficeGame.drive(state);
    pending = null;
    picked = [];
    tutorialAnswers = [];
    activeCue = null;
    narrated = 0;
    tickReason = null;
    clock = { last:performance.now(), turn:null, prompt:null, playLeft:0, promptLeft:0 };
    if (tutorial) {
      window.scrollTo(0,0);
      ui('game').parentElement.scrollTop = 0;
    }
    step();
    if (fromOpening) enterFullscreenFromStart();
    clockInterval ??= setInterval(updateClock,100);
    if (!tutorial) ui('game-title').focus({preventScroll:true});
  }

  ui('start-game').addEventListener('click',start);
  ui('start-tutorial').addEventListener('click',startTutorial);
  ui('opening-rankings').addEventListener('click',()=>openRankings());
  ui('skip-tutorial').addEventListener('click',start);
  ui('tutorial-back').addEventListener('click',backTutorial);
  ui('tutorial-next').addEventListener('click',continueTutorial);
  ui('tutorial-replay').addEventListener('click',startTutorial);
  ui('learn').addEventListener('click',openRules);
  ui('library').addEventListener('click',openGallery);
  ui('top-log').addEventListener('click',openJournal);
  const soundToggle = ui('sound-toggle');
  function renderSoundToggle() {
    const enabled = OfficeAudio.isEnabled();
    soundToggle.textContent = enabled ? '音效开' : '音效关';
    soundToggle.setAttribute('aria-pressed',String(enabled));
  }
  soundToggle.hidden = !OfficeAudio.available();
  renderSoundToggle();
  soundToggle.addEventListener('click',()=>{
    const enabled = !OfficeAudio.isEnabled();
    OfficeAudio.setEnabled(enabled);
    renderSoundToggle();
    if (enabled) OfficeAudio.unlock('flip');
  });
  document.addEventListener('click',()=>{
    if (state) OfficeAudio.unlock();
  },{capture:true});
  ui('restart').addEventListener('click',()=>modal('重新开局',[node('p','当前对局会结束，并重新随机发牌。'),button('开始新局',start,'primary')]));
  ui('close-dialog').addEventListener('click',()=>ui('dialog').close());
  const dialog = ui('dialog');
  for (const event of ['pointerdown','keydown','wheel']) {
    dialog.addEventListener(event,()=>{
      if (dialog.hasAttribute('data-gallery-demo')) cancelGalleryDemo();
    },{capture:true,passive:true});
  }
  dialog.addEventListener('close',()=>{
    if (!dialog.open) cancelGalleryDemo();
    clearCardPreview();
    resumePlayback();
    updateClock();
  });
  function playbackControls() {
    const mode = currentPace();
    const inspectingCard = playback && tickReason==='card' && mode==='pause';
    const location = inspectingCard ? ui('spotlight-actions') : nextButtonHome;
    if (nextButton.parentElement!==location) location.append(nextButton);
    nextButton.hidden = Boolean(state?.lesson || autoplay) || !playback || (tickReason!=='result' && mode!=='pause');
    nextButton.textContent = inspectingCard ? '收牌并继续' : mode==='pause' ? '下一步' : '继续';
  }

  function syncPlaybackMode() {
    const active = Boolean(autoplay);
    const tutorial = ui('game').hasAttribute('data-tutorial');
    const toggle = ui('autoplay-toggle');
    toggle.hidden = Boolean(tutorial || matchResult);
    toggle.textContent = active ? '取消托管' : '托管';
    toggle.setAttribute('aria-pressed',String(active));
    const select = ui('pace');
    for (const option of select.querySelectorAll('[data-manual], [data-autoplay]')) {
      option.hidden = option.disabled = option.hasAttribute('data-autoplay') ? !active : active;
    }
    select.value = autoplay ?? pace;
    root.dataset.pace = tutorial ? 'normal' : currentPace();
  }

  function setPlaybackMode(manual,automatic) {
    updateClock();
    const previous = currentPace();
    pausePlayback();
    const toggled = Boolean(autoplay)!==Boolean(automatic);
    pace = manual;
    autoplay = automatic;
    syncPlaybackMode();
    if (pending) {
      playback = autoplay ? { left:presentationDelay('think',currentPace()), started:null } : null;
    } else if (playback) {
      playback.left *= presentationDelay(tickReason,currentPace())/presentationDelay(tickReason,previous);
    }
    if (toggled) {
      picked = pending?.uid && !autoplay ? [pending.uid] : [];
      clearCardPreview();
      clearProjections();
      previewOption = undefined;
      render();
    }
    resumePlayback();
    playbackControls();
    updateClock();
  }

  ui('autoplay-toggle').addEventListener('click',()=>{
    if (!state || state.lesson || matchResult) return;
    if (autoplay) {
      setPlaybackMode(pace,null);
      return;
    }
    const speeds = node('div',undefined,'result-actions');
    for (const [mode,label] of [['normal','正常 1 倍'],['fast','加快 2 倍'],['turbo','飞快 8 倍'],['rapid','飞快 16 倍']]) {
      speeds.append(button(label,()=>{
        setPlaybackMode(pace,mode);
        ui('dialog').close();
      }));
    }
    modal('托管节奏',[node('p','系统会接手出牌、响应和弃牌。直接关闭窗口会以 2 倍速继续。'),speeds]);
    setPlaybackMode(pace,'fast');
  });

  ui('pace').addEventListener('change',()=>{
    const mode = ui('pace').value;
    if (autoplay) setPlaybackMode(pace,mode);
    else setPlaybackMode(mode,null);
  });
  nextButton.addEventListener('click',advancePlayback);
  for (const id of Object.keys(links)) {
    const element = ui(id);
    const choice = ()=>targetOptions().find((option)=>findLink(option.edge)===id);
    const line = node('div',undefined,'table-link');
    line.id = `line-${id}`;
    ui('effect-lines').append(line);
    element.addEventListener('click',()=>{ const selected=choice(); if (selected) answer(selected.value); });
    trackPreview(element,choice);
  }
  document.addEventListener('contextmenu',(event)=>{
    if (autoplay || !pending?.target || ui('dialog').open) return;
    event.preventDefault();
    answer('pass');
  });
  document.addEventListener('keydown',(event)=>{
    if (event.key==='Escape' && !autoplay && pending?.target && !ui('dialog').open) answer('pass');
  });
  function isPhoneLayout() {
    const device = root.dataset.toyDevice;
    return device==='phone' || ((!device || device==='unknown') && (browserPhone || phoneTouch.matches));
  }

  function updateToyInsets(phone, portrait) {
    const inToy = Boolean(toyContainer || (phone && bilibiliPage));
    root.toggleAttribute('data-toy-layout',inToy);
    root.toggleAttribute('data-toy-landscape',inToy && !phone && !portrait);

    // The WebView and the SDK can report the rotation in either order.
    const orientation = portrait ? 'portrait' : 'landscape';
    const current = !phone && toyContainer?.orientation === orientation ? toyContainer : undefined;
    const inset = (side) => {
      const px = current?.safeArea?.[side];
      return Number.isFinite(px) ? Math.max(0,px) : 0;
    };
    // Phone play fills the landscape viewport, including the sideways browser fallback.
    const top = !inToy || phone ? 0 : portrait
      ? Math.max(inset('top')+48,current?.immersive ? 0 : 96)
      : Math.max(inset('top'),32);
    const next = { top, right:inset('right'), bottom:inset('bottom'), left:inset('left') };
    for (const [side,px] of Object.entries(next)) {
      if (px!==toyInsets[side]) root.style.setProperty(`--toy-${side}`,`${px}px`);
    }
    toyInsets = next;
  }

  function refreshLayout() {
    const phone = isPhoneLayout();
    const portrait = innerHeight>innerWidth;
    rotated = phone && portrait;
    root.toggleAttribute('data-rotated',rotated);
    root.toggleAttribute('data-phone-board',phone);
    updateToyInsets(phone,portrait);
    if (!state) return;
    clearCardPreview();
    clearProjections();
    for (const actor of Object.keys(positions)) layoutLane(ui(`${actor}-plays`));
    renderCue();
    if (state.lesson) renderTutorial(OfficeGame.publicView(state));
  }

  async function followToyContainer(toy) {
    if (!toy) return;
    let revision = 0;
    let canReadState = typeof toy.getContainerState === 'function';
    let fullscreenConfirmed = false;
    let beganRequest = false;
    let checkedMode = false;

    function applyContainer(container) {
      if (!container) return;
      fullscreenConfirmed = container.orientation==='landscape' && container.immersive===true;
      const device = container.deviceType ?? 'unknown';
      if (device==='desktop') return;
      toyContainer = container;
      root.dataset.toyDevice = device;
      refreshLayout();
      if (checkedMode) tryOpeningLandscape();
    }

    async function readContainer() {
      if (!canReadState) return false;
      const request = ++revision;
      try {
        const container = await toy.getContainerState();
        if (request === revision) applyContainer(container);
        return true;
      } catch {
        return false;
      }
    }

    const requestMode = async () => {
      try {
        await toy.setContainerMode({ orientation:'landscape', immersive:true });
        // Some clients resolve before resizing the WebView or dispatching the change.
        for (const delay of [300,1100]) {
          setTimeout(() => { if (!fullscreenConfirmed) readContainer(); },delay);
        }
      } catch (error) {
        console.warn('[Toy] landscape request failed',error?.type ?? error?.code ?? error?.name);
      }
    };

    function tryOpeningLandscape() {
      if (!isPhoneLayout() || fullscreenConfirmed || beganRequest) return;
      beganRequest = true;
      requestMode();
    }

    if (typeof toy.setContainerMode === 'function') {
      requestToyLandscape = () => {
        if (!isPhoneLayout() || fullscreenConfirmed) return;
        beganRequest = true;
        requestMode();
      };
    }

    let unsubscribe;
    if (await OfficeToy.supportsAbility(toy,'onContainerChange')) {
      try {
        unsubscribe = toy.onContainerChange((container) => {
          revision++;
          applyContainer(container);
        });
      } catch {
        // Fall back to reading the container on resize.
      }
    }
    if (typeof unsubscribe === 'function') {
      window.addEventListener('pagehide', (event) => {
        if (!event.persisted) unsubscribe();
      });
    }
    OfficeToy.supportsAbility(toy,'setContainerMode').then((supported) => {
      checkedMode = supported;
      if (supported) tryOpeningLandscape();
    });
    canReadState = await OfficeToy.supportsAbility(toy,'getContainerState');
    if (canReadState) readContainer();
    if (canReadState && typeof unsubscribe !== 'function') window.addEventListener('resize',readContainer);
  }

  function enterFullscreenFromStart() {
    if (!isPhoneLayout()) return;
    if (bilibiliPage || root.dataset.toyDevice) {
      requestToyLandscape?.();
      return;
    }
    if (document.fullscreenEnabled && root.requestFullscreen && !document.fullscreenElement) {
      root.requestFullscreen().then(() => screen.orientation?.lock?.('landscape')).catch(() => {});
    }
  }

  window.addEventListener('resize',refreshLayout);
  window.matchMedia('(orientation: portrait)').addEventListener?.('change',refreshLayout);
  window.visualViewport?.addEventListener('resize',refreshLayout);
  document.addEventListener('fullscreenchange',refreshLayout);
  window.addEventListener('scroll',()=>clearCardPreview(),true);
  refreshLayout();
  const toySdk = OfficeToy.loadSdk({ bilibiliPage,phoneLayout:isPhoneLayout() });
  const toyRanks = OfficeToy.createRankClient(toySdk);
  const accountProgress = OfficeProgress.create(toyRanks,localStats.wins);
  toySdk.then(followToyContainer);
  ui('opening-account-refresh').addEventListener('click',refreshAccount);
  refreshAccount();
  refreshGlobalCounts();
  document.addEventListener('visibilitychange',()=>{
    if (document.visibilityState==='visible' && !ui('opening').hidden) {
      refreshAccount();
      refreshGlobalCounts();
    }
  });
})();
