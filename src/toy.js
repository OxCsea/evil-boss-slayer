const OfficeToy = (() => {
  const publishedGameUrl = 'https://www.bilibili.com/toy/IbCtIt5KSIRRCnGZ/index.html';
  const authorMid = '353495040';
  const rankBoard = { board:1, period:'all' };
  const rankLimit = 10;
  let shareCodeRequest;

  const rankIsThrottled = (error) => Number(error?.code) === 307044;

  function createRankClient(sdk) {
    const reads = { getRankList:{}, getMyRank:{} };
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

    function read(ability, refresh = false) {
      const cache = reads[ability];
      if (cache.request) return cache.request;
      if (Date.now() - cache.loadedAt < (refresh ? 2_000 : 30_000)) {
        return Promise.resolve(cache.value);
      }
      const params = ability === 'getRankList' ? { ...rankBoard, limit:rankLimit } : rankBoard;
      cache.request = sdk.then((toy) => {
        if (typeof toy?.[ability] !== 'function') throw { type:'unsupported' };
        checkCooldown();
        return toy[ability](params);
      }).then((value) => {
        cache.value = value;
        cache.loadedAt = Date.now();
        if (cache.loadedAt >= retryAt) backoff = 0;
        return value;
      }).catch((error) => {
        recordFailure(error);
        throw error;
      }).finally(() => {
        cache.request = undefined;
      });
      return cache.request;
    }

    async function submit(score) {
      try {
        checkCooldown();
        // Call the SDK in the click handler's turn so its consent prompt can open.
        const response = await window.toy.submitScore({ board:rankBoard.board, score });
        reads.getRankList = { value:reads.getRankList.value };
        reads.getMyRank = {};
        return response;
      } catch (error) {
        recordFailure(error);
        throw error;
      }
    }

    return { read, submit, cachedList:() => reads.getRankList.value };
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
    if (window.toy?.isSupport || window.toy?.getRankList || window.toy?.getContainerState || window.toy?.setContainerMode) return window.toy;
    if (location.protocol !== 'https:' || !(bilibiliPage || phoneLayout)) return;
    return new Promise((resolve) => {
      const script = document.createElement('script');
      script.src = 'https://s1.hdslb.com/bfs/seed/toy/app/sdk/toy-sdk.js';
      script.addEventListener('load', () => resolve(window.toy), { once:true });
      script.addEventListener('error', () => resolve(undefined), { once:true });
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

  return { publishedGameUrl, authorMid, createRankClient, loadSdk, supportsAbility, loadShareCode, rankLimit, rankIsThrottled };
})();
