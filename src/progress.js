const OfficeProgress = (() => {
  const prefix = 'office_boss_progress_v2_';
  const installKey = prefix + 'install';
  const empty = { games:0, wins:0 };
  const validCount = (value) => Number.isSafeInteger(value) && value >= 0;
  const highest = (a,b) => Math.max(a ?? 0,b ?? 0);

  function parseRecord(json) {
    try {
      const value = JSON.parse(json);
      if (typeof value?.id === 'string' && validCount(value.games) && validCount(value.wins)
          && value.wins <= value.games && (value.baseWins === null || validCount(value.baseWins))
          && validCount(value.legacyWins ?? 0) && validCount(value.baseLosses ?? 0)) return value;
    } catch {
      // A malformed record does not contribute to account totals.
    }
  }

  function readLocal(key) {
    try { return localStorage.getItem(key); } catch { return null; }
  }

  function saveLocal(key,value) {
    try { localStorage.setItem(key,JSON.stringify(value)); } catch {
      // Cloud sync can still proceed when local storage is unavailable.
    }
  }

  function newId() {
    return Array.from(crypto.getRandomValues(new Uint8Array(16)),(byte) => byte.toString(16).padStart(2,'0')).join('');
  }

  function create(api,legacyWins) {
    const install = parseRecord(readLocal(installKey)) ?? { ...empty, id:newId(), baseWins:legacyWins };
    saveLocal(installKey,install);
    const deviceKey = prefix + install.id;
    const pendingKey = deviceKey + '_pending';
    const legacyOwnerKey = deviceKey + '_legacy_owner';
    let legacyOwner;
    let pending = parseRecord(readLocal(pendingKey)) ?? { ...empty, id:newId(), baseWins:null };
    let device;
    let queue = Promise.resolve();

    function exclusive(operation) {
      const request = queue.then(() => navigator.locks?.request(deviceKey,operation) ?? operation());
      queue = request.catch(() => {});
      return request;
    }

    function localCopy(record) {
      const saved = parseRecord(readLocal(deviceKey + '_' + record.id));
      const local = device?.id === record.id && device.games > (saved?.games ?? -1) ? device : saved;
      if (!local) return record;
      return {
        ...(local.games > record.games ? local : record),
        baseWins:local.baseWins === null && record.baseWins === null ? null : highest(local.baseWins,record.baseWins),
        legacyWins:highest(local.legacyWins,record.legacyWins),
        baseLosses:local.baseLosses === undefined && record.baseLosses === undefined ? undefined : highest(local.baseLosses,record.baseLosses),
      };
    }

    function record(won) {
      return exclusive(() => {
        const previous = device ? localCopy(device) : parseRecord(readLocal(pendingKey)) ?? pending;
        const next = { ...previous, games:previous.games+1, wins:previous.wins+Number(won) };
        if (device) {
          device = next;
          saveLocal(deviceKey + '_' + device.id,device);
        } else {
          pending = next;
          saveLocal(pendingKey,pending);
        }
      });
    }

    function sync(publishedScore, recoverLegacyLosses) {
      return exclusive(async () => {
        const cloud = await api.readProgress();
        const records = new Map(Object.entries(cloud)
          .filter(([key]) => key.startsWith(prefix))
          .map(([key,json]) => [key,parseRecord(json)])
          .filter(([,value]) => value));
        let remote = records.get(deviceKey);
        if (!remote) {
          remote = { ...empty, id:newId(), baseWins:null };
          // Establish the account's device ID before moving any locally queued games.
          await api.saveProgress({ [deviceKey]:JSON.stringify(remote) });
        }
        device = localCopy(remote);
        if (install.baseWins > 0) {
          // Old browser totals have no match IDs. Claim the history for one account and merge by maximum.
          legacyOwner = readLocal(legacyOwnerKey) ?? legacyOwner;
          if (!legacyOwner) {
            legacyOwner = JSON.stringify(device.id);
            saveLocal(legacyOwnerKey,device.id);
          }
          if (legacyOwner === JSON.stringify(device.id)) {
            device = { ...device, legacyWins:highest(device.legacyWins,install.baseWins) };
          }
        }
        if (publishedScore !== undefined) {
          const savedDevices = [...records.values()];
          const hasBase = device.baseWins !== null || savedDevices.some((entry)=>entry.baseWins !== null);
          const savedWins = savedDevices.reduce((sum,entry)=>sum+entry.wins,0);
          const savedBase = savedDevices.reduce((base,entry)=>Math.max(base,entry.baseWins ?? 0,entry.legacyWins ?? 0),
            highest(device.baseWins,device.legacyWins));
          // Recover a higher published total against the confirmed snapshot, before adding this device's queued wins.
          if (!hasBase || publishedScore > savedBase+savedWins) {
            device = { ...device, baseWins:hasBase ? publishedScore-savedWins : publishedScore };
          }
        }
        pending = parseRecord(readLocal(pendingKey)) ?? pending;
        const transferred = pending.games > 0;
        if (transferred && device.pendingId !== pending.id) {
          device = { ...device, games:device.games+pending.games, wins:device.wins+pending.wins, pendingId:pending.id };
        }
        records.set(deviceKey,device);

        let games = 0;
        let wins = 0;
        let baseWins = 0;
        let baseLosses;
        for (const entry of records.values()) {
          games += entry.games;
          wins += entry.wins;
          baseWins = Math.max(baseWins,entry.baseWins ?? 0,entry.legacyWins ?? 0);
          if (entry.baseLosses !== undefined) baseLosses = highest(baseLosses,entry.baseLosses);
        }
        if (baseWins && baseLosses === undefined && recoverLegacyLosses) {
          const recovered = await recoverLegacyLosses({ baseWins, games, wins });
          if (validCount(recovered)) {
            baseLosses = recovered;
            device = { ...device, baseLosses };
          }
        }

        saveLocal(deviceKey + '_' + device.id,device);
        if (device.games !== remote.games || device.baseWins !== remote.baseWins
            || (device.legacyWins ?? 0) !== (remote.legacyWins ?? 0) || device.baseLosses !== remote.baseLosses) {
          await api.saveProgress({ [deviceKey]:JSON.stringify(device) });
        }
        if (transferred) {
          pending = { ...empty, id:newId(), baseWins:null };
          saveLocal(pendingKey,pending);
        }
        return { games:games+baseWins+(baseLosses ?? 0), wins:baseWins+wins, complete:baseWins===0 || baseLosses!==undefined };
      });
    }

    return { record, sync };
  }

  return { create };
})();
