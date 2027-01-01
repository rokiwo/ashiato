// 国土地理院（GSI）住所検索APIを主軸とした高精度ジオコーディング＆既存座標高速自動補正サービス
// ・明石フォールバック (34.6494, 134.9961) や座標欠損、住所と大きくズレたピンを並列処理で高速＆正確に修復
// ・住所と矛盾するお気に入り県名（例: 兵庫県丹波市なのに三重県）も自動修復
// ・失敗時にダミー座標は絶対に返さない（null を返す）

import {
  db,
  toFiniteCoord,
  extractPrefectureFromSpot,
  ALL_PREFECTURES
} from '../db/database.js';
import { calcDistanceMeters } from './shrineSearchService.js';

const VERIFIED_CACHE_KEY = 'goshuin_coord_verified_v2';

// 旧バージョンでジオコーディング失敗時に埋め込まれてしまった明石駅周辺のダミー座標
const LEGACY_AKASHI_LAT = 34.6494;
const LEGACY_AKASHI_LNG = 134.9961;

/**
 * 日本の住所文字列をジオコーディング向けに正規化
 */
export function normalizeJapaneseAddress(raw = '') {
  let s = String(raw || '').trim();
  if (!s) return '';

  s = s.replace(/^〒\s*\d{3}[-ー−―‐ｰ－]?\d{4}\s*/, '');
  s = s.replace(
    /(?:の[^市区町村]+)?にある(?:神社|寺院|高野山|真言宗|天台宗|曹洞宗|浄土|臨済|日蓮|仏教|社寺|お寺).*$/,
    ''
  );
  s = s.replace(/（Wikipedia.*?）|\(Wikipedia.*?\)/gi, '');
  s = s.replace(/[０-９]/g, (ch) => String.fromCharCode(ch.charCodeAt(0) - 0xfee0));
  s = s.replace(/[−ー―‐ｰ－]/g, '-');
  s = s.replace(/\u3000/g, ' ');
  s = s.replace(/(\d+)\s+\1番地?号?/g, '$1');
  s = s.replace(/\s+/g, '').trim();

  if (s === '日本' || ALL_PREFECTURES.includes(s)) return '';
  return s;
}

/**
 * 住所文字列から明示的な都道府県名（フルネーム）を抽出
 */
export function detectPrefFromAddress(addr = '') {
  const s = String(addr || '');
  let best = '';
  let bestIdx = Infinity;
  for (const pref of ALL_PREFECTURES) {
    const idx = s.indexOf(pref);
    if (idx >= 0 && idx < bestIdx) {
      bestIdx = idx;
      best = pref;
    }
  }
  return best;
}

function hasBanchiDetail(addr = '') {
  return /(?:[0-9]+丁目)?[0-9]+(?:-[0-9]+)*|[0-9]+番地?/.test(addr);
}

/**
 * 旧バージョンの明石ダミー座標 (34.6494, 134.9961) に張り付いてしまっているか判定
 */
export function isLegacyAkashiFallbackCoord(lat, lng, address = '') {
  const nLat = toFiniteCoord(lat);
  const nLng = toFiniteCoord(lng);
  if (nLat === undefined || nLng === undefined) return false;
  const distToAkashi = calcDistanceMeters(nLat, nLng, LEGACY_AKASHI_LAT, LEGACY_AKASHI_LNG);
  if (distToAkashi > 80) return false;

  const addr = String(address || '');
  if (!addr) return true;
  if (!addr.includes('明石市')) return true;
  if (/(魚住|二見|大久保|江井島|西明石|朝霧|松江|林崎|藤江)/.test(addr)) return true;
  return false;
}

async function fetchJsonWithTimeout(url, timeoutMs = 5500) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, { signal: controller.signal });
    if (!res.ok) return null;
    return await res.json();
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * GSI（国土地理院）住所検索APIで正確な緯度経度を取得
 */
async function geocodeViaGsi(normAddr, expectedPref) {
  const withoutAza = normAddr.replace(/字[^0-9甲乙丙丁]+/g, '');
  const townOnly = withoutAza.replace(/(\d+丁目)?(?:[甲乙丙丁])?[\d-]+.*$/, '$1');

  const queries = [
    { q: normAddr, stage: hasBanchiDetail(normAddr) ? 'banchi' : 'town' },
    { q: withoutAza, stage: hasBanchiDetail(withoutAza) ? 'banchi' : 'town' },
    { q: townOnly, stage: 'town' }
  ].filter(
    (item, idx, arr) =>
      item.q &&
      item.q.length >= 4 &&
      !ALL_PREFECTURES.includes(item.q) &&
      arr.findIndex((a) => a.q === item.q) === idx
  );

  for (const { q, stage } of queries) {
    const url = `https://msearch.gsi.go.jp/address-search/AddressSearch?q=${encodeURIComponent(q)}`;
    const data = await fetchJsonWithTimeout(url, 5500);
    if (!Array.isArray(data) || data.length === 0) continue;

    const validCandidates = data.filter((item) => {
      const coords = item?.geometry?.coordinates;
      if (!Array.isArray(coords) || coords.length < 2) return false;
      const lat = toFiniteCoord(coords[1]);
      const lng = toFiniteCoord(coords[0]);
      if (lat === undefined || lng === undefined) return false;
      if (lat < 20 || lat > 46 || lng < 122 || lng > 154) return false;
      if (expectedPref) {
        const title = String(item?.properties?.title || '');
        const titlePref = detectPrefFromAddress(title);
        if (titlePref && titlePref !== expectedPref) return false;
      }
      return true;
    });

    if (validCandidates.length === 0) continue;

    const best =
      validCandidates.find((c) => /[０-９0-9]+番/.test(c?.properties?.title || '')) ||
      validCandidates[0];
    const title = String(best?.properties?.title || '');
    const lat = Number(best.geometry.coordinates[1]);
    const lng = Number(best.geometry.coordinates[0]);

    let precision = 'city';
    if (/[０-９0-9]+番|号$/.test(title)) {
      precision = 'banchi';
    } else if (stage === 'banchi' && /[一二三四五六七八九十０-９0-9]+丁目/.test(title)) {
      precision = 'town';
    } else if (
      /(?:町|村|丁目|字|山|通|浜|島|丘|台|園|谷|里|川|原|森|林|野)/.test(
        title.replace(/^.+?[市区郡]/, '')
      )
    ) {
      precision = 'town';
    }

    return {
      lat,
      lng,
      matchedTitle: title,
      precision,
      source: 'gsi'
    };
  }

  return null;
}

/**
 * フォールバック：OSM Nominatim（GSIで見つからない住所や社寺名＋県名からの測位用）
 */
async function geocodeViaNominatim(normAddr, spotName, expectedPref) {
  const queries = [
    normAddr,
    spotName && normAddr ? `${spotName} ${normAddr}` : '',
    spotName && expectedPref ? `${spotName} ${expectedPref}` : '',
    spotName && !normAddr ? spotName : ''
  ].filter((q, idx, arr) => q && q.length >= 2 && arr.indexOf(q) === idx);

  for (const q of queries) {
    const url = `https://nominatim.openstreetmap.org/search?format=jsonv2&addressdetails=1&countrycodes=jp&q=${encodeURIComponent(
      q
    )}&limit=3&accept-language=ja`;
    const data = await fetchJsonWithTimeout(url, 5500);
    if (!Array.isArray(data) || data.length === 0) continue;

    const match = data.find((item) => {
      const lat = toFiniteCoord(item?.lat);
      const lng = toFiniteCoord(item?.lon);
      if (lat === undefined || lng === undefined) return false;
      if (expectedPref) {
        const disp = String(item?.display_name || '');
        const itemPref = detectPrefFromAddress(disp);
        if (itemPref && itemPref !== expectedPref) return false;
      }
      return true;
    });

    if (match) {
      return {
        lat: Number(match.lat),
        lng: Number(match.lon),
        matchedTitle: String(match.display_name || ''),
        precision: match.address?.house_number ? 'banchi' : 'town',
        source: 'nominatim'
      };
    }
  }
  return null;
}

/**
 * 日本の住所（または社寺名＋県名）から正確な緯度経度を算出する統一関数
 * - 国土地理院（GSI）住所検索APIを最優先
 * - ダミー座標は絶対に返さない
 */
export async function geocodeJapaneseAddress(address, spotName = '', fallbackPref = '') {
  const normAddr = normalizeJapaneseAddress(address);
  const expectedPref =
    detectPrefFromAddress(normAddr || address) ||
    (fallbackPref && ALL_PREFECTURES.includes(fallbackPref) ? fallbackPref : '');

  if (normAddr) {
    const gsiResult = await geocodeViaGsi(normAddr, expectedPref);
    if (gsiResult) return gsiResult;
  }

  if (normAddr || spotName) {
    const nomResult = await geocodeViaNominatim(normAddr, spotName, expectedPref);
    if (nomResult) return nomResult;
  }

  return null;
}

function readVerifiedCache() {
  try {
    if (typeof localStorage === 'undefined') return {};
    const raw = localStorage.getItem(VERIFIED_CACHE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

function writeVerifiedCache(cacheObj) {
  try {
    if (typeof localStorage === 'undefined') return;
    localStorage.setItem(VERIFIED_CACHE_KEY, JSON.stringify(cacheObj));
  } catch {
    // ignore quota errors
  }
}

// 同時実行数を制限した並列実行ヘルパー（6並列で数十件を1〜2秒で完了）
async function runWithConcurrency(items, limit, worker) {
  let idx = 0;
  const runners = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (idx < items.length) {
      const current = items[idx++];
      await worker(current);
    }
  });
  await Promise.all(runners);
}

let activeRepairPromise = null;

/**
 * 既に保存されている参拝記録（db.visits）とお気に入り（db.favorites）の座標＆県名を高速並列チェックし、
 * 1. 明石ダミー座標や座標欠損を最優先で即時修復（1秒以内にマップ反映）
 * 2. 住所に明記された都道府県と食い違うお気に入り県名（例: 兵庫県丹波市なのに三重県）を自動修復
 * 3. 番地・町丁と大きくズレている既存ピンを国土地理院APIの正確座標へ修復
 */
export function repairMisplacedSpotCoordinates({ forceAll = false } = {}) {
  if (activeRepairPromise && !forceAll) {
    return activeRepairPromise;
  }

  const run = async () => {
    const visits = await db.visits.toArray();
    const favorites = await db.favorites.toArray();
    const verifiedCache = forceAll ? {} : readVerifiedCache();
    let cacheChanged = false;

    const geocodeMemo = new Map();
    const resolveAddr = async (addr, name, fallbackPref = '') => {
      const norm = normalizeJapaneseAddress(addr);
      const memoKey = norm || `${name}|${fallbackPref}`;
      if (!memoKey) return null;
      if (geocodeMemo.has(memoKey)) return geocodeMemo.get(memoKey);
      const p = geocodeJapaneseAddress(addr, name, fallbackPref);
      geocodeMemo.set(memoKey, p);
      return await p;
    };

    const shouldUpdateCoord = (curLat, curLng, addr, geo) => {
      if (!geo) return false;
      const lat = toFiniteCoord(curLat);
      const lng = toFiniteCoord(curLng);
      if (lat === undefined || lng === undefined) return true;
      if (isLegacyAkashiFallbackCoord(lat, lng, addr)) return true;

      const dist = calcDistanceMeters(lat, lng, geo.lat, geo.lng);
      const addrPref = detectPrefFromAddress(addr);
      const coordPref = extractPrefectureFromSpot({ address: '', lat, lng });
      if (addrPref && coordPref !== '未分類' && addrPref !== coordPref && dist > 8000) {
        return true;
      }

      if (geo.precision === 'banchi' && dist > 600) return true;
      if (geo.precision === 'town' && dist > 4000) return true;
      if (geo.precision === 'city' && dist > 12000) return true;
      return false;
    };

    const nowIso = new Date().toISOString();
    let fixedVisitsCount = 0;
    let fixedFavoritesCount = 0;
    const fixedNameSet = new Set();

    // タスク一覧を作成し、「破損・未測位（最優先）」と「通常検証」に分離
    const urgentTasks = [];
    const normalTasks = [];

    for (const rec of visits) {
      if (!rec?.spotId) continue;
      const addr = String(rec.address || '').trim();
      const norm = normalizeJapaneseAddress(addr);
      const cacheKey = `v:${rec.spotId}`;
      const isBroken =
        toFiniteCoord(rec.lat) === undefined ||
        toFiniteCoord(rec.lng) === undefined ||
        isLegacyAkashiFallbackCoord(rec.lat, rec.lng, addr);

      if (!norm && !isBroken) continue;
      if (!forceAll && !isBroken && verifiedCache[cacheKey] === norm) continue;

      const task = { kind: 'visit', rec, addr, norm, cacheKey, isBroken };
      if (isBroken) urgentTasks.push(task);
      else normalTasks.push(task);
    }

    for (const fav of favorites) {
      if (!fav?.spotId) continue;
      const addr = String(fav.address || '').trim();
      const norm = normalizeJapaneseAddress(addr);
      const cacheKey = `f:${fav.spotId}`;
      const explicitPref = detectPrefFromAddress(addr);
      const hasWrongPref = Boolean(explicitPref && fav.prefecture && fav.prefecture !== explicitPref);
      const isBroken =
        toFiniteCoord(fav.lat) === undefined ||
        toFiniteCoord(fav.lng) === undefined ||
        isLegacyAkashiFallbackCoord(fav.lat, fav.lng, addr) ||
        hasWrongPref;

      if (!norm && !isBroken) continue;
      if (!forceAll && !isBroken && verifiedCache[cacheKey] === norm) continue;

      const task = { kind: 'fav', rec: fav, addr, norm, cacheKey, isBroken, explicitPref, hasWrongPref };
      if (isBroken) urgentTasks.push(task);
      else normalTasks.push(task);
    }

    const processBatch = async (tasks) => {
      if (tasks.length === 0) return;
      const visitUpdates = [];
      const favUpdates = [];

      await runWithConcurrency(tasks, 6, async (t) => {
        const geo = await resolveAddr(
          t.addr,
          t.rec.name || '',
          t.kind === 'fav' ? t.explicitPref || t.rec.prefecture : ''
        );

        let needsCoordUpdate = false;
        if (geo && shouldUpdateCoord(t.rec.lat, t.rec.lng, t.addr, geo)) {
          needsCoordUpdate = true;
        }

        if (t.kind === 'visit') {
          if (needsCoordUpdate) {
            visitUpdates.push({
              ...t.rec,
              lat: geo.lat,
              lng: geo.lng
            });
            if (t.rec.name) fixedNameSet.add(t.rec.name);
          }
          if (geo && t.norm) {
            verifiedCache[t.cacheKey] = t.norm;
            cacheChanged = true;
          }
        } else {
          if (needsCoordUpdate || t.hasWrongPref) {
            favUpdates.push({
              ...t.rec,
              lat: needsCoordUpdate ? geo.lat : t.rec.lat,
              lng: needsCoordUpdate ? geo.lng : t.rec.lng,
              prefecture: t.hasWrongPref ? t.explicitPref : t.rec.prefecture
            });
            if (t.rec.name) fixedNameSet.add(t.rec.name);
          }
          if ((geo || t.hasWrongPref) && t.norm) {
            verifiedCache[t.cacheKey] = t.norm;
            cacheChanged = true;
          }
        }
      });

      if (visitUpdates.length > 0 || favUpdates.length > 0) {
        let appliedV = 0;
        let appliedF = 0;
        const readPendingDelSet = (key) => {
          try {
            const raw = localStorage.getItem(key);
            const parsed = raw ? JSON.parse(raw) : {};
            return new Set(Object.keys(parsed || {}));
          } catch {
            return new Set();
          }
        };
        const delVisitSet = readPendingDelSet('goshuin_pending_deleted_visits');
        const delFavSet = readPendingDelSet('goshuin_pending_deleted_favs');

        await db.transaction('rw', db.visits, db.favorites, async () => {
          if (visitUpdates.length > 0) {
            const aliveVisits = [];
            for (const vu of visitUpdates) {
              if (delVisitSet.has(vu.spotId)) continue;
              const cur = await db.visits.get(vu.spotId);
              if (!cur) continue;
              aliveVisits.push({ ...cur, lat: vu.lat, lng: vu.lng });
            }
            if (aliveVisits.length > 0) {
              await db.visits.bulkPut(aliveVisits);
              appliedV = aliveVisits.length;
            }
          }
          if (favUpdates.length > 0) {
            const aliveFavs = [];
            for (const fu of favUpdates) {
              if (delFavSet.has(fu.spotId)) continue;
              const cur = await db.favorites.get(fu.spotId);
              if (!cur) continue;
              aliveFavs.push({ ...cur, lat: fu.lat, lng: fu.lng, prefecture: fu.prefecture });
            }
            if (aliveFavs.length > 0) {
              await db.favorites.bulkPut(aliveFavs);
              appliedF = aliveFavs.length;
            }
          }
        });
        fixedVisitsCount += appliedV;
        fixedFavoritesCount += appliedF;
      }
    };

    // Phase 1: 明石ダミー座標・欠損・県名ズレを最優先で即時修復（ここで即マップが更新される）
    await processBatch(urgentTasks);
    // Phase 2: 残りの既存データの座標ズレを並列検証
    await processBatch(normalTasks);

    if (fixedVisitsCount > 0 || fixedFavoritesCount > 0) {
      import('./coupleSyncService.js')
        .then((mod) => {
          if (mod && typeof mod.syncCoupleIfConnectedThrottled === 'function') {
            mod.syncCoupleIfConnectedThrottled(500).catch(() => {});
          }
        })
        .catch(() => {});
    }

    if (cacheChanged) {
      writeVerifiedCache(verifiedCache);
    }

    return {
      fixedVisits: fixedVisitsCount,
      fixedFavorites: fixedFavoritesCount,
      totalFixed: fixedVisitsCount + fixedFavoritesCount,
      fixedNames: Array.from(fixedNameSet)
    };
  };

  const p = run().finally(() => {
    if (activeRepairPromise === p) {
      activeRepairPromise = null;
    }
  });
  activeRepairPromise = p;
  return p;
}
