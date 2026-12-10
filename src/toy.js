const OfficeToy = (() => {
  const publishedGameUrl = 'https://www.bilibili.com/toy/IbCtIt5KSIRRCnGZ/index.html';
  const authorMid = '353495040';
  const rankBoards = { promotion:1, struggle:2, promotionRates:5 };
  const rankLimit = 100;
  const counterBoards = { players:3, wins:4 };
  const counterBaselines = { players:317, wins:12 };
  const counterCutoffs = { wins:6 };
  const maxScore = 16_777_215;
  const rateScale = 1000;
  const rateBase = rateScale+1;
  const lifetimeRankMarker = 16_000_000;
  const accountRetryDelays = [450,1_200,2_500];
  const leaderboardRetryDelays = [700,1_800];
  const rankCacheKey = `office-boss-public-rank-${publishedGameUrl.split('/').at(-2)}-`;
  const legacyCheckpoint = { nickname:'傲娇小洋葱', wins:6, games:12, trackedWins:1, trackedGames:2 };
  let shareCodeRequest;

  const rankIsThrottled = (error) => Number(error?.code) === 307044;
  const isToyHost = (hostname) => /(^|\.)(bilibili\.com|bilibilitoy\.com)$/i.test(hostname);

  function winRate({ games, wins, complete }) {
    if (complete !== false && Number.isSafeInteger(games) && games > 0 && Number.isSafeInteger(wins)
        && wins >= 0 && wins <= games) return Math.round(wins/games*rateScale);
  }

  function encodeRankScore(count, rate) {
    const score = count*rateBase+rate;
    if (Number.isSafeInteger(count) && count >= 0 && Number.isSafeInteger(score) && score <= maxScore) return score;
  }

  function decodeRankScore(score) {
    return { count:Math.floor(score/rateBase), rate:score%rateBase };
  }

  function profileKey({ nickname, avatar }) {
    if (nickname && avatar) return JSON.stringify([nickname,avatar]);
  }

  function uniqueProfiles(entries) {
    const matches = new Map();
    for (const entry of entries) {
      const key = profileKey(entry);
      if (key === undefined) continue;
      matches.set(key,matches.has(key) ? null : entry);
    }
    return matches;
  }

  function promotionEntries(entries, rates, fights = []) {
    // The public SDK exposes display identity only. Skip ambiguous matches and older victory totals.
    const profiles = uniqueProfiles(entries);
    const details = uniqueProfiles(rates);
    const fightProfiles = uniqueProfiles(fights);
    const checkpointEntries = entries.filter((entry)=>entry.nickname === legacyCheckpoint.nickname);
    const checkpointEntry = checkpointEntries.length === 1 ? checkpointEntries[0] : undefined;
    return entries.map((entry)=>{
      const key = profileKey(entry);
      const match = details.get(key);
      if (profiles.get(key) !== entry) return entry;
      const detail = Number.isSafeInteger(match?.score) && match.score >= 0 ? match.score : undefined;
      let published;
      let legacyRate;
      if (detail >= lifetimeRankMarker) {
        const offset = match.score-lifetimeRankMarker;
        const games = Math.floor(offset/2);
        const complete = offset%2 === 1;
        if (games >= entry.score) published = { games, complete, rate:winRate({ games, wins:entry.score, complete }) };
      } else if (detail !== undefined) {
        const { count, rate } = decodeRankScore(detail);
        if (count === entry.score) legacyRate = rateScale-rate;
      }
      if (entry === checkpointEntry && entry.score >= legacyCheckpoint.wins) {
        const corrected = checkpointStats(entry.score,fightProfiles.get(key),legacyRate,published?.games);
        if (corrected.complete || !published?.complete) return { ...entry, ...corrected };
      }
      if (published) return { ...entry, ...published };
      return legacyRate === undefined ? entry : { ...entry, rate:legacyRate };
    });
  }

  function checkpointStats(wins, fight, legacyRate, publishedGames = 0) {
    // Reconcile the old leaderboard's tracked-only stats before cloud updates reach the public boards.
    const { wins:previousWins, games:previousGames, trackedWins, trackedGames } = legacyCheckpoint;
    const addedWins = wins-previousWins;
    const minimum = Math.max(publishedGames,previousGames+addedWins);
    const recordedWins = trackedWins+addedWins;
    const native = fight ? decodeRankScore(fight.score) : undefined;
    if (native?.count >= minimum && winRate({ games:native.count, wins }) === native.rate) {
      return { games:native.count, rate:native.rate, complete:true };
    }
    let recordedGames;
    if (native?.count >= trackedGames+addedWins && winRate({ games:native.count, wins:recordedWins }) === native.rate) {
      recordedGames = native.count;
    } else if (legacyRate > 0) {
      const candidate = inferredStruggleCount(recordedWins,legacyRate);
      const hasRate = (games)=>winRate({ games, wins:recordedWins }) === legacyRate;
      if (candidate >= trackedGames+addedWins && hasRate(candidate) && !hasRate(candidate-1) && !hasRate(candidate+1)) {
        recordedGames = candidate;
      }
    }
    const games = previousGames-trackedGames+(recordedGames ?? 0);
    return games >= minimum ? { games, rate:winRate({ games, wins }), complete:true }
      : { games:minimum, complete:false };
  }

  function inferredStruggleCount(wins, rate) {
    if (!Number.isSafeInteger(wins) || wins < 0) return 0;
    return rate > 0 && rate <= rateScale ? Math.round(wins*rateScale/rate) : wins;
  }

  function struggleEntries(entries, promotions) {
    const nativeProfiles = uniqueProfiles(entries);
    const promotionProfiles = uniqueProfiles(promotions);
    const combined = entries.map((native)=>{
      const key = profileKey(native);
      const promotion = nativeProfiles.get(key) === native ? promotionProfiles.get(key) : undefined;
      const { count, rate } = decodeRankScore(native.score);
      if (promotion?.games !== undefined) {
        return { nickname:native.nickname, count:Math.max(count,promotion.games), rate:promotion.rate,
          native, promotion, estimated:!promotion.complete };
      }
      const currentRate = promotion?.rate ?? rate;
      const inferred = promotion ? inferredStruggleCount(promotion.score,currentRate) : 0;
      return { nickname:native.nickname, count:Math.max(count,inferred), rate:currentRate,
        native, promotion, estimated:inferred > count };
    });
    for (const promotion of promotions) {
      // Keep known fight records when the public profile cannot be disambiguated.
      if (nativeProfiles.has(profileKey(promotion))) continue;
      combined.push({ nickname:promotion.nickname, count:promotion.games ?? inferredStruggleCount(promotion.score,promotion.rate),
        rate:promotion.rate, promotion, estimated:!promotion.complete });
    }
    return combined.sort((a,b)=>b.count-a.count).map((entry,index)=>({ ...entry, rank:index+1 }));
  }

  async function recoverLegacyLosses(rank, loadStandings, { baseWins, games, wins }) {
    // The author confirmed a 6/12 checkpoint when the cloud tracked only 1/2.
    const knownWins = legacyCheckpoint.wins-legacyCheckpoint.trackedWins;
    const knownLosses = legacyCheckpoint.games-legacyCheckpoint.trackedGames-knownWins;
    if (baseWins !== knownWins || wins < legacyCheckpoint.trackedWins
        || games-wins < legacyCheckpoint.trackedGames-legacyCheckpoint.trackedWins || rank.score < legacyCheckpoint.wins) return;
    const standings = await loadStandings().catch(()=>[]);
    const matches = standings.filter((entry)=>entry.nickname === legacyCheckpoint.nickname);
    if (matches.length === 1 && matches[0].rank === rank.rank && matches[0].score === rank.score) return knownLosses;
  }

  function createRankClient(sdk) {
    const reads = {};
    const counters = {};
    const syncedScores = {};
    let playerCounted = false;
    let playerRequest;
    let counterWrites = Promise.resolve();
    let backoff = 0;
    let retryAt = 0;

    function checkCooldown() {
      if (Date.now() < retryAt) throw { code:307044 };
    }

    function recordFailure(error) {
      if (rankIsThrottled(error) && Date.now() >= retryAt) {
        backoff = Math.min(backoff * 2 || 2_000, 30_000);
        retryAt = Date.now() + backoff;
      }
    }

    async function call(ability, params) {
      try {
        const loaded = await sdk;
        const toy = window.toy ?? loaded;
        if (typeof toy?.[ability] !== 'function') throw { type:'unsupported' };
        checkCooldown();
        const value = await toy[ability](params);
        if (Date.now() >= retryAt) backoff = 0;
        return value;
      } catch (error) {
        recordFailure(error);
        throw error;
      }
    }

    async function readWithRetry(ability, params, delays = accountRetryDelays) {
      let retry = 0;
      while (true) {
        let deadline;
        try {
          const timeout = new Promise((_,reject)=>{
            deadline = setTimeout(()=>reject({ type:'timeout' }),5_000);
          });
          return await Promise.race([call(ability,params),timeout]).finally(()=>clearTimeout(deadline));
        } catch (error) {
          const delay = delays[retry++];
          const hostNotReady = /toy id not available on host/i.test(error?.message ?? error);
          if (delay === undefined || !(hostNotReady || rankIsThrottled(error) || error?.type === 'http_error')) throw error;
          await new Promise((resolve)=>setTimeout(resolve,Math.max(delay,retryAt-Date.now())));
        }
      }
    }

    function savedList(board) {
      try {
        const entries = JSON.parse(localStorage.getItem(rankCacheKey+board));
        if (Array.isArray(entries) && entries.every(({rank,score})=>Number.isSafeInteger(rank) && Number.isSafeInteger(score))) return entries;
      } catch {
        // Public snapshots are optional when storage is unavailable.
      }
    }

    function saveList(board, entries) {
      try {
        const snapshot = entries.slice(0,rankLimit).map(({rank,score,nickname,avatar})=>({rank,score,nickname,avatar}));
        localStorage.setItem(rankCacheKey+board,JSON.stringify(snapshot));
      } catch {}
    }

    function cached(cache, ability, params, maxAge) {
      if (cache.request) return cache.request;
      if (Date.now() - cache.loadedAt < maxAge) return Promise.resolve(cache.value);
      const isPublicList = ability === 'getRankList' && params.limit === rankLimit;
      const request = isPublicList ? readWithRetry(ability,params,leaderboardRetryDelays)
        : ability === 'getMyRank' ? readWithRetry(ability,params) : call(ability,params);
      cache.request = request.then((value) => {
        if (isPublicList) {
          if (!Array.isArray(value)) throw { type:'invalid_response' };
          saveList(params.board,value);
        }
        cache.value = value;
        cache.loadedAt = Date.now();
        return value;
      }).finally(() => {
        cache.request = undefined;
      });
      return cache.request;
    }

    function read(ability, refresh = false, board = rankBoards.promotion) {
      const boardReads = reads[board] ??= {};
      const params = { board, period:'all' };
      if (ability === 'getRankList') params.limit = rankLimit;
      return cached(boardReads[ability] ??= {},ability,params,refresh ? 2_000 : 30_000);
    }

    async function submit(score, board = rankBoards.promotion) {
      try {
        checkCooldown();
        // Call the SDK in the click handler's turn so its consent prompt can open.
        if (typeof window.toy?.submitScore !== 'function') throw { type:'unsupported' };
        const response = await window.toy.submitScore({ board, score:Math.min(score,maxScore) });
        const previous = reads[board]?.getRankList?.value;
        if (reads[board]) reads[board] = { getRankList:{ value:previous } };
        return response;
      } catch (error) {
        recordFailure(error);
        throw error;
      }
    }

    async function submitRankStats(stats, publishedWins) {
      const { games } = stats;
      if (!games || publishedWins !== stats.wins) return;
      const rate = winRate(stats) ?? 0;
      // Board 5 stores lifetime games and whether the historical denominator is complete.
      // Games are monotonic even when the win rate moves in either direction.
      const details = lifetimeRankMarker+games*2+Number(stats.complete !== false);
      const scores = [
        [rankBoards.struggle, encodeRankScore(games,rate)],
        [rankBoards.promotionRates, details <= maxScore ? details : undefined],
      ];
      for (const [board,score] of scores) {
        if (score === undefined || score <= (syncedScores[board] ?? -1)) continue;
        try {
          syncedScores[board] = (await submit(score,board)).score;
        } catch {
          // Keep the original victory board usable if an auxiliary submission fails.
        }
      }
    }

    function counterTotal(kind) {
      const entries = counters[counterBoards[kind]]?.value;
      const added = (entries?.[0]?.score ?? 0) - (counterCutoffs[kind] ?? 0);
      return counterBaselines[kind] + Math.max(0,added);
    }

    function readCounter(kind) {
      const board = counterBoards[kind];
      return cached(counters[board] ??= {},'getRankList',{ board, period:'all', limit:1 },60_000)
        .then(() => counterTotal(kind));
    }

    function incrementCounter(board) {
      const params = { board, period:'all' };
      const request = counterWrites.then(async () => {
        if (board === counterBoards.players && (await call('getMyRank',params)).ranked) return;
        const entries = await call('getRankList',{ ...params, limit:1 });
        const score = (entries[0]?.score ?? 0) + 1;
        if (score > maxScore) return;
        const saved = await submit(score,board);
        counters[board] = { value:[{score:saved.score}], loadedAt:Date.now() };
      });
      counterWrites = request.catch(() => {});
      return request;
    }

    function countPlayer() {
      if (playerCounted) return Promise.resolve();
      playerRequest ??= incrementCounter(counterBoards.players)
        .then(() => { playerCounted = true; })
        .finally(() => { playerRequest = undefined; });
      return playerRequest;
    }

    return {
      read, submit, submitRankStats, readCounter, counterTotal, countPlayer,
      countWin:() => incrementCounter(counterBoards.wins),
      readProgress:() => readWithRetry('getCloudStorage'),
      saveProgress:(items) => call('setCloudStorage',items),
      cachedList:(board = rankBoards.promotion) => reads[board]?.getRankList?.value ?? savedList(board),
    };
  }

  async function supportsAbility(toy, ability) {
    if (typeof toy?.[ability] !== 'function') return false;
    try {
      return typeof toy.isSupport !== 'function' || await toy.isSupport(ability);
    } catch {
      return false;
    }
  }

  async function loadSdk({ bilibiliPage, phoneLayout }) {
    if (window.toy?.getRankList && window.toy?.submitScore && window.toy?.getMyRank && window.toy?.getCloudStorage) return window.toy;
    if (location.protocol !== 'https:' || !(bilibiliPage || phoneLayout || isToyHost(location.hostname))) return window.toy;
    return new Promise((resolve) => {
      const script = document.createElement('script');
      script.src = 'https://s1.hdslb.com/bfs/seed/toy/app/sdk/toy-sdk.js';
      script.addEventListener('load', () => resolve(window.toy), { once:true });
      script.addEventListener('error', () => resolve(window.toy), { once:true });
      document.head.append(script);
    });
  }

  function loadShareCode(toy) {
    if (typeof toy?.getQrCode !== 'function') return;
    shareCodeRequest ??= Promise.resolve().then(async () => {
      const { base64, url } = await toy.getQrCode({ size:360 });
      const target = new URL(url);
      if (target.protocol !== 'https:' || target.hostname !== 'www.bilibili.com' ||
        !target.pathname.startsWith('/toy/') || !base64.startsWith('data:image/png;base64,')) return;
      const image = new Image();
      image.src = base64;
      await image.decode();
      return { base64, url:target.href };
    }).catch(() => {
      shareCodeRequest = undefined;
    });
    return shareCodeRequest;
  }

  return {
    publishedGameUrl, authorMid, createRankClient, loadSdk, supportsAbility, loadShareCode, isToyHost,
    rankBoards, rankLimit, maxScore, rankIsThrottled, winRate, decodeRankScore, promotionEntries,
    inferredStruggleCount, struggleEntries, recoverLegacyLosses,
  };
})();
