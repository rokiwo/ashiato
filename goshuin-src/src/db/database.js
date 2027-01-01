import Dexie from 'dexie';

// IndexedDB（Dexie.js）のデータベース定義
// 端末内に参拝記録・御朱印写真（Base64）・AI鑑定結果・AI寺社解説・AIルート履歴を完全永続化します
export const db = new Dexie('GoshuinAlbumDatabase');

db.version(2).stores({
  visits: 'spotId, name, type, visited, visitedAt, hasPhoto, updatedAt',
  aiRoutes: '++id, createdAt, areaName'
});

// v3: 実際に使っている「実物の御朱印帳」（表紙・裏表紙写真つき）を管理するテーブルを追加
db.version(3).stores({
  visits: 'spotId, name, type, visited, visitedAt, hasPhoto, updatedAt',
  aiRoutes: '++id, createdAt, areaName',
  books: 'id, name, createdAt, updatedAt'
});

// v4: 行きたい神社・お寺を保存し、都道府県ごとに整理＆AIルート最適化できる「お気に入り（favorites）」テーブルを追加
db.version(4).stores({
  visits: 'spotId, name, type, visited, visitedAt, hasPhoto, updatedAt',
  aiRoutes: '++id, createdAt, areaName',
  books: 'id, name, createdAt, updatedAt',
  favorites: 'spotId, name, type, prefecture, createdAt, updatedAt'
});

/**
 * ローカルタイムゾーン（JST等）の YYYY-MM-DD を返す共通ヘルパー（UTCズレ防止）
 */
export function formatLocalDateIso(dateInput = new Date()) {
  const d = dateInput instanceof Date ? dateInput : new Date(dateInput);
  if (Number.isNaN(d.getTime())) return '';
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

/**
 * 緯度・経度の安全な数値変換（null / "" / NaN を undefined にして(0,0)誤登録を防止）
 */
export function toFiniteCoord(val) {
  if (val === undefined || val === null || val === '') return undefined;
  const num = Number(val);
  return Number.isFinite(num) ? num : undefined;
}

function markPendingDelete(storageKey, id, iso = new Date().toISOString()) {
  if (!storageKey || !id || typeof localStorage === 'undefined') return;
  try {
    const raw = localStorage.getItem(storageKey);
    const parsed = raw ? JSON.parse(raw) : {};
    parsed[id] = iso;
    localStorage.setItem(storageKey, JSON.stringify(parsed));
  } catch {
    // ignore
  }
}

function clearPendingDelete(storageKey, id) {
  if (!storageKey || !id || typeof localStorage === 'undefined') return;
  try {
    const raw = localStorage.getItem(storageKey);
    if (!raw) return;
    const parsed = JSON.parse(raw);
    if (parsed && parsed[id]) {
      delete parsed[id];
      if (Object.keys(parsed).length === 0) {
        localStorage.removeItem(storageKey);
      } else {
        localStorage.setItem(storageKey, JSON.stringify(parsed));
      }
    }
  } catch {
    // ignore
  }
}

export function buildFavoriteNameKey(name, prefecture = '') {
  const norm = String(name || '')
    .replace(/[\s\u3000・･\-−ー－()（）「」『』【】]/g, '')
    .toLowerCase();
  if (!norm) return '';
  const pref = String(prefecture || '').trim();
  const validPref = pref && pref !== '未分類' ? pref : '';
  return `${validPref}::${norm}`;
}

/**
 * 夫婦共有が有効なら裏側でクラウド同期を走らせる共通ヘルパー
 * ★あしあと統合合言葉（ashiato_hub_config_v1.passcode）のみ設定されている端末でも確実に同期する
 */
function triggerBackgroundSync() {
  try {
    if (typeof localStorage === 'undefined') return;
    let savedPasscode = (localStorage.getItem('goshuin_couple_passcode') || '').trim();
    if (!savedPasscode) {
      const rawHub = localStorage.getItem('ashiato_hub_config_v1');
      if (rawHub) {
        const parsed = JSON.parse(rawHub);
        if (parsed && typeof parsed.passcode === 'string' && parsed.passcode.trim()) {
          savedPasscode = parsed.passcode.trim();
        }
      }
    }
    if (savedPasscode) {
      import('../services/coupleSyncService.js').then(({ syncCoupleGoshuinData }) => {
        syncCoupleGoshuinData().catch(() => {});
      });
    }
  } catch {
    // オフライン時は次回起動時に自動同期
  }
}

/**
 * 御朱印レコードが属する「社寺そのもの」のID
 * （同じ社寺で2枚目以降の御朱印をもらった場合、spotIdは別IDになるが placeId は共通）
 */
export function getPlaceId(record) {
  if (!record) return '';
  const raw = String(record.placeId || record.spotId || '');
  const idx = raw.indexOf('__g');
  return idx > 0 ? raw.slice(0, idx) : raw;
}

/**
 * 同じ社寺で2枚目以降の御朱印を登録するための新しいレコードIDを発行
 */
export function createAdditionalEntryId(placeId) {
  return `${placeId}__g${Date.now().toString(36)}`;
}

/**
 * 参拝状態または写真・メモ・AI解析結果を保存・更新する関数
 * 夫婦の合言葉が設定されている場合は、保存と同時にバックグラウンドで自動クラウド同期も実行します
 */
export async function saveVisitRecord(spot, updates = {}) {
  const existing = await db.visits.get(spot.id);
  const now = new Date().toISOString();
  const todayStr = new Date().toLocaleDateString('ja-JP', {
    year: 'numeric',
    month: 'long',
    day: 'numeric'
  });

  const nextVisited = updates.visited !== undefined ? updates.visited : (existing?.visited ?? false);
  const nextPhoto = updates.photoDataUrl !== undefined ? updates.photoDataUrl : (existing?.photoDataUrl ?? null);
  const photoExplicitlyRemoved =
    updates.photoDataUrl === null && Boolean(existing?.photoDataUrl);
  const nextMemo = updates.memo !== undefined ? updates.memo : (existing?.memo ?? '');
  const nextVisitedDate = updates.visitedDate || existing?.visitedDate || todayStr;
  const nextAiSpotGuide = updates.aiSpotGuide !== undefined ? updates.aiSpotGuide : (existing?.aiSpotGuide ?? null);
  const nextAiPhotoAnalysis = updates.aiPhotoAnalysis !== undefined ? updates.aiPhotoAnalysis : (existing?.aiPhotoAnalysis ?? null);

  // 社寺ID・所属する実物御朱印帳・グループ名・並び順（未指定なら既存値を維持）
  const nextPlaceId =
    updates.placeId !== undefined
      ? updates.placeId
      : (existing?.placeId ?? spot.placeId ?? spot.id);
  const nextBookId =
    updates.bookId !== undefined ? updates.bookId : (existing?.bookId ?? '');
  const nextGroupName =
    updates.groupName !== undefined ? updates.groupName : (existing?.groupName ?? '');
  const nextLat = toFiniteCoord(spot.lat) ?? toFiniteCoord(existing?.lat);
  const nextLng = toFiniteCoord(spot.lng) ?? toFiniteCoord(existing?.lng);

  const record = {
    ...(existing || {}),
    spotId: spot.id,
    placeId: nextPlaceId || spot.id,
    name: spot.name || existing?.name || '名称未設定',
    type: spot.type || existing?.type || 'shrine', // 'shrine' | 'temple'
    denomination:
      spot.denomination ||
      existing?.denomination ||
      ((spot.type || existing?.type) === 'temple' ? '仏教' : '神道'),
    address: spot.address || existing?.address || '',
    lat: nextLat,
    lng: nextLng,
    sampleGoshuin:
      (Array.isArray(spot.sampleGoshuin) && spot.sampleGoshuin.length > 0
        ? spot.sampleGoshuin
        : existing?.sampleGoshuin) || [],
    visited: Boolean(nextVisited),
    visitedDate: nextVisitedDate,
    visitedAt: existing?.visitedAt || now,
    updatedAt: now,
    photoDataUrl: nextPhoto,
    hasPhoto: Boolean(nextPhoto),
    photoDeletedAt: photoExplicitlyRemoved
      ? now
      : nextPhoto
        ? undefined
        : existing?.photoDeletedAt,
    memo: nextMemo,
    bookId: nextBookId || '',
    groupName: (nextGroupName || '').trim(),
    aiSpotGuide: nextAiSpotGuide,
    aiPhotoAnalysis: nextAiPhotoAnalysis
  };

  clearPendingDelete('goshuin_pending_deleted_visits', spot.id);
  await db.visits.put(record);
  triggerBackgroundSync();
  return record;
}

/**
 * 実物の御朱印帳（名前・表紙写真・裏表紙写真）を保存
 */
export async function saveGoshuinBook(book) {
  const now = new Date().toISOString();
  const existing = book.id ? await db.books.get(book.id) : null;
  const record = {
    id: book.id || `book-${Date.now().toString(36)}`,
    name: (book.name || '').trim() || '御朱印帳',
    coverPhoto: book.coverPhoto !== undefined ? book.coverPhoto : (existing?.coverPhoto ?? null),
    backPhoto: book.backPhoto !== undefined ? book.backPhoto : (existing?.backPhoto ?? null),
    memo: book.memo !== undefined ? book.memo : (existing?.memo ?? ''),
    startedDate: book.startedDate !== undefined ? book.startedDate : (existing?.startedDate ?? ''),
    createdAt: existing?.createdAt || now,
    updatedAt: now
  };
  clearPendingDelete('goshuin_pending_deleted_books', record.id);
  await db.books.put(record);
  triggerBackgroundSync();
  return record;
}

/**
 * 実物の御朱印帳を削除（中の御朱印記録は消さず「未分類」に戻す）
 * ★未送信削除キュー＋単一直列同期に統一し、オフライン復活や並列競合を防止
 */
export async function deleteGoshuinBook(bookId) {
  if (!bookId) return;
  markPendingDelete('goshuin_pending_deleted_books', bookId);
  await db.books.delete(bookId);
  const members = (await db.visits.toArray()).filter((v) => v.bookId === bookId);
  const now = new Date().toISOString();
  for (const m of members) {
    await db.visits.put({ ...m, bookId: '', updatedAt: now });
  }
  triggerBackgroundSync();
}

/**
 * 複数の御朱印をまとめて実物御朱印帳に振り分ける
 */
export async function assignVisitsToBook(spotIds = [], bookId = '') {
  const now = new Date().toISOString();
  for (const id of spotIds) {
    const rec = await db.visits.get(id);
    if (rec) await db.visits.put({ ...rec, bookId, updatedAt: now });
  }
  triggerBackgroundSync();
}

/**
 * 複数の御朱印にまとめてグループ名を付ける（空文字でグループ解除）
 */
export async function assignVisitsToGroup(spotIds = [], groupName = '') {
  const now = new Date().toISOString();
  for (const id of spotIds) {
    const rec = await db.visits.get(id);
    if (rec) await db.visits.put({ ...rec, groupName: groupName.trim(), updatedAt: now });
  }
  triggerBackgroundSync();
}

/**
 * 社寺名から「巡拝グループ」の候補名を自動提案する
 * 例：生田裔神八社（一宮神社〜八宮神社）、七福神、霊場めぐり など
 */
export function suggestGroupNameForSpot(name = '') {
  const n = String(name);
  // 三宮周辺の一宮神社〜八宮神社（生田神社の裔神八社）
  if (/^[一二三四五六七八]宮神社/.test(n)) {
    return '生田裔神八社めぐり（一宮〜八宮）';
  }
  if (/(恵比寿|恵美須|戎|大黒|毘沙門|弁財天|弁天|福禄寿|寿老人|布袋)/.test(n)) {
    return '七福神めぐり';
  }
  if (/八十八/.test(n)) return '八十八ヶ所霊場めぐり';
  if (/三十三/.test(n)) return '三十三所観音霊場めぐり';
  return '';
}

/**
 * 2点間の直線距離（km）を計算するハバーサイン関数
 */
function haversineKm(lat1, lng1, lat2, lng2) {
  const R = 6371;
  const dLat = ((lat2 - lat1) * Math.PI) / 180;
  const dLng = ((lng2 - lng1) * Math.PI) / 180;
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos((lat1 * Math.PI) / 180) *
      Math.cos((lat2 * Math.PI) / 180) *
      Math.sin(dLng / 2) ** 2;
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

/**
 * 社寺名の正規化キー（表記ゆれ吸収用）
 */
export function normalizeSpotName(name = '') {
  return String(name)
    .replace(/（.*?）|\(.*?\)|[\s\u3000]+/g, '')
    .trim();
}

/**
 * 入力された社寺名に対して、過去にすでに登録済み（参拝済・お気に入り）の同名・類似名社寺を検索する
 * - 同じ名前の社寺を誤って別社寺として重複登録してしまうのを防ぐための候補抽出
 */
export function findRegisteredSimilarSpots(query = '', visits = [], favorites = []) {
  const cleanQ = normalizeSpotName(query);
  if (!cleanQ) return [];

  const stripSuffix = (s) =>
    s.replace(/(?:神社|神宮|大社|八幡宮|天満宮|稲荷社|宮|社|寺院|寺|院|堂)$/, '');
  const qStem = stripSuffix(cleanQ);

  // 1. 参拝済レコードを placeId 単位で集約
  const placeMap = new Map();
  for (const rec of visits || []) {
    if (!rec || !rec.visited) continue;
    const pid = getPlaceId(rec);
    if (!pid) continue;
    const existing = placeMap.get(pid);
    if (!existing) {
      placeMap.set(pid, {
        id: pid,
        placeId: pid,
        name: rec.name || '名称未設定',
        type: rec.type || 'shrine',
        denomination: rec.denomination || '',
        address: rec.address || '',
        prefecture: extractPrefectureFromSpot(rec),
        lat: toFiniteCoord(rec.lat),
        lng: toFiniteCoord(rec.lng),
        isVisited: true,
        visitCount: 1,
        visitDates: rec.visitedDate ? [rec.visitedDate] : [],
        thumbnail: rec.photoDataUrl || null,
        isFavorite: false,
        favoriteSpotId: '',
        groupName: rec.groupName || '',
        sampleGoshuin: rec.sampleGoshuin || []
      });
    } else {
      existing.visitCount += 1;
      if (rec.visitedDate && !existing.visitDates.includes(rec.visitedDate)) {
        existing.visitDates.push(rec.visitedDate);
      }
      if (!existing.thumbnail && rec.photoDataUrl) {
        existing.thumbnail = rec.photoDataUrl;
      }
      if ((!existing.address || (rec.address || '').length > existing.address.length) && rec.address) {
        existing.address = rec.address;
        existing.prefecture = extractPrefectureFromSpot(rec);
      }
      if (existing.lat === undefined && toFiniteCoord(rec.lat) !== undefined) {
        existing.lat = toFiniteCoord(rec.lat);
        existing.lng = toFiniteCoord(rec.lng);
      }
      if (!existing.groupName && rec.groupName) {
        existing.groupName = rec.groupName;
      }
    }
  }

  // 2. お気に入りレコードを統合
  for (const fav of favorites || []) {
    if (!fav || !fav.spotId) continue;
    let existing = placeMap.get(fav.spotId);
    if (!existing) {
      const fNorm = normalizeSpotName(fav.name);
      const fLat = toFiniteCoord(fav.lat);
      const fLng = toFiniteCoord(fav.lng);
      for (const item of placeMap.values()) {
        if (normalizeSpotName(item.name) !== fNorm) continue;
        if (
          item.lat !== undefined &&
          item.lng !== undefined &&
          fLat !== undefined &&
          fLng !== undefined &&
          haversineKm(item.lat, item.lng, fLat, fLng) <= 0.6
        ) {
          existing = item;
          break;
        }
      }
    }

    if (existing) {
      existing.isFavorite = true;
      existing.favoriteSpotId = fav.spotId;
    } else {
      placeMap.set(fav.spotId, {
        id: fav.spotId,
        placeId: fav.spotId,
        name: fav.name || '名称未設定',
        type: fav.type || 'shrine',
        denomination: fav.denomination || '',
        address: fav.address || fav.prefecture || '',
        prefecture: fav.prefecture || extractPrefectureFromSpot(fav),
        lat: toFiniteCoord(fav.lat),
        lng: toFiniteCoord(fav.lng),
        isVisited: false,
        visitCount: 0,
        visitDates: [],
        thumbnail: null,
        isFavorite: true,
        favoriteSpotId: fav.spotId,
        groupName: '',
        sampleGoshuin: fav.sampleGoshuin || []
      });
    }
  }

  // 3. クエリとの一致度スコアリング
  const matched = [];
  for (const item of placeMap.values()) {
    const norm = normalizeSpotName(item.name);
    if (!norm) continue;
    const itemStem = stripSuffix(norm);

    let priority = -1;
    let isExactMatch = false;

    if (norm === cleanQ) {
      priority = 0;
      isExactMatch = true;
    } else if (cleanQ.length >= 2 && (norm.startsWith(cleanQ) || cleanQ.startsWith(norm))) {
      priority = 1;
    } else if (cleanQ.length >= 2 && (norm.includes(cleanQ) || (norm.length >= 2 && cleanQ.includes(norm)))) {
      priority = 2;
    } else if (qStem.length >= 2 && itemStem.length >= 2 && (itemStem === qStem || itemStem.includes(qStem))) {
      priority = 3;
    } else if (cleanQ.length === 1 && norm.startsWith(cleanQ)) {
      priority = 4;
    }

    if (priority >= 0) {
      matched.push({
        ...item,
        priority,
        isExactMatch
      });
    }
  }

  matched.sort((a, b) => {
    if (a.priority !== b.priority) return a.priority - b.priority;
    if (a.isVisited !== b.isVisited) return a.isVisited ? -1 : 1;
    if (a.visitCount !== b.visitCount) return b.visitCount - a.visitCount;
    return a.name.localeCompare(b.name, 'ja');
  });

  return matched.slice(0, 8);
}

/**
 * 登録済みの全レコードからユーザーが作成した巡拝グループ名を一意に抽出して返す
 */
export function getAllCustomGroupNames(records = []) {
  const set = new Set();
  // 定番の巡拝グループ
  set.add('生田裔神八社めぐり（一宮〜八宮）');
  set.add('七福神めぐり');
  set.add('八十八ヶ所霊場めぐり');
  set.add('三十三所観音霊場めぐり');

  for (const r of records) {
    const g = (r.groupName || '').trim();
    if (g) set.add(g);
  }
  return Array.from(set);
}

/**
 * 同じ社寺でいただいた御朱印を自動でまとめる
 * - placeId が同じもの
 * - placeId が違っても「同名」かつ「約400m以内」のもの（手動登録で別IDになったケースを吸収）
 * @returns {Array<{placeId:string,key:string,name:string,type:string,denomination:string,address:string,records:Array,count:number,latestDate:string}>}
 */
export function groupVisitsByPlace(records = []) {
  const groups = [];
  const byPlace = new Map();

  for (const rec of records) {
    const pid = getPlaceId(rec);
    let group = byPlace.get(pid);

    if (!group) {
      const nk = normalizeSpotName(rec.name);
      const recPref = extractPrefectureFromSpot(rec);
      group = groups.find((g) => {
        if (g.normName !== nk) return false;
        const gLat = toFiniteCoord(g.lat);
        const gLng = toFiniteCoord(g.lng);
        const rLat = toFiniteCoord(rec.lat);
        const rLng = toFiniteCoord(rec.lng);
        if (gLat !== undefined && gLng !== undefined && rLat !== undefined && rLng !== undefined) {
          const dLat = (gLat - rLat) * 111;
          const dLng = (gLng - rLng) * 91;
          return Math.hypot(dLat, dLng) < 0.4;
        }
        // 座標欠損時は同一都道府県かつ住所が矛盾しない場合のみ統合（全国の同名社寺誤統合を防止）
        const gPref = extractPrefectureFromSpot(g);
        if (recPref !== '未分類' && gPref !== '未分類') {
          return recPref === gPref;
        }
        return Boolean(g.address && rec.address && g.address === rec.address);
      });
    }

    if (!group) {
      group = {
        placeId: pid,
        key: pid,
        name: rec.name,
        normName: normalizeSpotName(rec.name),
        type: rec.type,
        denomination: rec.denomination || '',
        address: rec.address || '',
        lat: rec.lat,
        lng: rec.lng,
        records: [],
        count: 0,
        latestDate: rec.visitedDate || '',
        _latestDateKey: parseVisitedDateKey(rec)
      };
      groups.push(group);
    }
    byPlace.set(pid, group);
    group.records.push(rec);
    group.count = group.records.length;
    const recDateKey = parseVisitedDateKey(rec);
    if (
      rec.visitedDate &&
      (group._latestDateKey === '9999-12-31' ||
        (recDateKey !== '9999-12-31' && recDateKey >= group._latestDateKey))
    ) {
      group.latestDate = rec.visitedDate;
      group._latestDateKey = recDateKey;
    }
    if (!group.address && rec.address) {
      group.address = rec.address;
    }
    if (!group.denomination && rec.denomination) {
      group.denomination = rec.denomination;
    }
  }

  // 同じ社寺内の御朱印を placeOrder 順 → 正規化日付順にソート
  for (const g of groups) {
    g.records.sort((a, b) => {
      const oa = typeof a.placeOrder === 'number' ? a.placeOrder : 999999;
      const ob = typeof b.placeOrder === 'number' ? b.placeOrder : 999999;
      if (oa !== ob) return oa - ob;
      return parseVisitedDateKey(a).localeCompare(parseVisitedDateKey(b));
    });
  }

  return groups;
}

/**
 * 利用者が付けたグループ名（巡拝グループ）ごとにまとめる
 * @returns {Array<{groupName:string,name:string,records:Array,count:number}>}
 */
export function groupVisitsByCustomGroup(records = []) {
  const map = new Map();
  const ungrouped = [];

  for (const rec of records) {
    const g = (rec.groupName || '').trim();
    if (!g) {
      ungrouped.push(rec);
      continue;
    }
    if (!map.has(g)) map.set(g, []);
    map.get(g).push(rec);
  }

  const result = [...map.entries()].map(([name, recs]) => ({
    groupName: name,
    name,
    records: recs,
    count: recs.length
  }));

  // 各巡拝グループ内の御朱印を groupOrder 順 → 正規化日付順にソート
  for (const item of result) {
    item.records.sort((a, b) => {
      const oa = typeof a.groupOrder === 'number' ? a.groupOrder : 999999;
      const ob = typeof b.groupOrder === 'number' ? b.groupOrder : 999999;
      if (oa !== ob) return oa - ob;
      return parseVisitedDateKey(a).localeCompare(parseVisitedDateKey(b));
    });
  }

  // 未設定の御朱印があれば末尾に追加
  if (ungrouped.length > 0) {
    ungrouped.sort((a, b) => {
      const oa = typeof a.groupOrder === 'number' ? a.groupOrder : 999999;
      const ob = typeof b.groupOrder === 'number' ? b.groupOrder : 999999;
      if (oa !== ob) return oa - ob;
      return parseVisitedDateKey(a).localeCompare(parseVisitedDateKey(b));
    });
    result.push({
      groupName: 'その他の御朱印（グループ未設定）',
      name: 'その他の御朱印（グループ未設定）',
      records: ungrouped,
      count: ungrouped.length
    });
  }

  return result;
}

/**
 * 巡拝グループ内での御朱印の並び順（インデックス）を永続保存
 */
export async function reorderVisitsInGroup(orderedSpotIds = []) {
  const now = new Date().toISOString();
  for (let i = 0; i < orderedSpotIds.length; i++) {
    const id = orderedSpotIds[i];
    const rec = await db.visits.get(id);
    if (rec) {
      await db.visits.put({ ...rec, groupOrder: i, updatedAt: now });
    }
  }
  triggerBackgroundSync();
}

/**
 * 同じ社寺内での御朱印の並び順（インデックス）を永続保存
 */
export async function reorderVisitsInPlace(orderedSpotIds = []) {
  const now = new Date().toISOString();
  for (let i = 0; i < orderedSpotIds.length; i++) {
    const id = orderedSpotIds[i];
    const rec = await db.visits.get(id);
    if (rec) {
      await db.visits.put({ ...rec, placeOrder: i, updatedAt: now });
    }
  }
  triggerBackgroundSync();
}

/**
 * 登録済みの御朱印記録を削除する関数
 * ★未送信削除キュー＋単一直列同期に統一し、オフライン復活や同期中の競合復活を防止
 */
export async function deleteVisitRecord(spotId) {
  if (!spotId) return;
  markPendingDelete('goshuin_pending_deleted_visits', spotId);
  await db.visits.delete(spotId);
  triggerBackgroundSync();
}

/**
 * 参拝日文字列（「2026年7月31日」「令和6年5月3日」「２０２６年７月３１日」「2026-07-31」等）を比較可能な「YYYY-MM-DD」形式へ変換する
 */
export function parseVisitedDateKey(record) {
  if (!record) return '9999-12-31';
  const raw = String(record.visitedDate || '')
    .replace(/[０-９]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0))
    .trim();

  // 1. 西暦「YYYY年M月D日」「YYYY-M-D」「YYYY/M/D」「YYYY.M.D」
  const westernMatch = raw.match(/(\d{4})\s*[年/.-]\s*(\d{1,2})\s*[月/.-]\s*(\d{1,2})/);
  if (westernMatch) {
    const y = westernMatch[1];
    const m = String(Number(westernMatch[2])).padStart(2, '0');
    const d = String(Number(westernMatch[3])).padStart(2, '0');
    return `${y}-${m}-${d}`;
  }

  // 2. 和暦「令和X年M月D日」「平成X年M月D日」「R6.5.3」等
  const warekiMatch = raw.match(/(令和|平成|昭和|R|H|S)\s*(元|\d{1,2})\s*[年/.-]\s*(\d{1,2})\s*[月/.-]\s*(\d{1,2})/i);
  if (warekiMatch) {
    const era = warekiMatch[1].toUpperCase();
    const eraYear = warekiMatch[2] === '元' ? 1 : Number(warekiMatch[2]);
    let baseYear = 2018;
    if (era === '平成' || era === 'H') baseYear = 1988;
    if (era === '昭和' || era === 'S') baseYear = 1925;
    const y = String(baseYear + eraYear);
    const m = String(Number(warekiMatch[3])).padStart(2, '0');
    const d = String(Number(warekiMatch[4])).padStart(2, '0');
    return `${y}-${m}-${d}`;
  }

  // 3. フォールバック：visitedAt または updatedAt をローカル（JST）日付へ変換（UTC 1日ズレ防止）
  const fallbackRaw = record.visitedAt || record.updatedAt;
  if (fallbackRaw) {
    const localIso = formatLocalDateIso(fallbackRaw);
    if (/^\d{4}-\d{2}-\d{2}$/.test(localIso)) {
      return localIso;
    }
  }

  return '9999-12-31';
}

/**
 * 登録された御朱印を並び替え、各レコードに第1頁〜第N頁の通し番号（pageNumber）を付与して返す
 * @param {Array} visitRecords
 * @param {'asc' | 'desc'} order 'asc': 古い順（拝受順）, 'desc': 新しい順（最新参拝順）
 */
export function sortVisitsByReceivedOrder(visitRecords = [], order = 'asc') {
  const chronological = [...visitRecords]
    .filter((r) => r && r.visited)
    .sort((a, b) => {
      const keyA = parseVisitedDateKey(a);
      const keyB = parseVisitedDateKey(b);
      if (keyA !== keyB) {
        return keyA.localeCompare(keyB);
      }
      // 同じ日に複数参拝した場合は登録時刻の古い順
      const timeA = a.visitedAt || a.updatedAt || '';
      const timeB = b.visitedAt || b.updatedAt || '';
      return timeA.localeCompare(timeB);
    });

  const numbered = chronological.map((rec, idx) => ({
    ...rec,
    pageNumber: idx + 1
  }));

  if (order === 'desc') {
    return numbered.reverse();
  }
  return numbered;
}

/**
 * 画像ファイルをスマホ保存＆クラウド同期向けに適切な解像度（長辺1300px・JPEG圧縮）のBase64に変換するヘルパー
 */
export function compressImageToBase64(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = (event) => {
      const img = new Image();
      img.onload = () => {
        const maxDimension = 1300;
        let { width, height } = img;
        if (width > maxDimension || height > maxDimension) {
          if (width > height) {
            height = Math.round((height * maxDimension) / width);
            width = maxDimension;
          } else {
            width = Math.round((width * maxDimension) / height);
            height = maxDimension;
          }
        }
        const canvas = document.createElement('canvas');
        canvas.width = Math.max(1, width);
        canvas.height = Math.max(1, height);
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          reject(new Error('画像の描画コンテキスト取得に失敗しました。'));
          return;
        }
        // 透過PNGがJPEG変換時に黒塗りにならないよう白背景で初期化
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
        const compressedDataUrl = canvas.toDataURL('image/jpeg', 0.84);
        resolve(compressedDataUrl);
      };
      img.onerror = () => reject(new Error('画像形式の読み込みに失敗しました。'));
      img.src = event.target.result;
    };
    reader.onerror = () => reject(new Error('ファイルの読み込みに失敗しました。'));
    reader.readAsDataURL(file);
  });
}

/**
 * Base64画像データを90度回転させた新しいBase64データURLを返すヘルパー
 * （縦向きで撮影された見開き御朱印を横向きに直したいとき等にワンタップで使用）
 */
export function rotateBase64Image90(base64Url, clockwise = true) {
  return new Promise((resolve, reject) => {
    if (!base64Url) {
      reject(new Error('画像がありません'));
      return;
    }
    const img = new Image();
    img.onload = () => {
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, img.height);
      canvas.height = Math.max(1, img.width);
      const ctx = canvas.getContext('2d');
      if (!ctx) {
        reject(new Error('画像の回転処理に失敗しました。'));
        return;
      }
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.translate(canvas.width / 2, canvas.height / 2);
      ctx.rotate((clockwise ? 90 : -90) * (Math.PI / 180));
      ctx.drawImage(img, -img.width / 2, -img.height / 2);
      resolve(canvas.toDataURL('image/jpeg', 0.86));
    };
    img.onerror = () => reject(new Error('画像の回転読み込みに失敗しました。'));
    img.src = base64Url;
  });
}

/**
 * 全ての御朱印データ・実物御朱印帳・お気に入り神社・巡拝グループ・設定をJSON形式でエクスポートしてファイルダウンロード
 */
export async function exportGoshuinBackup() {
  const visits = await db.visits.toArray();
  const books = await db.books.toArray();
  const favorites = await db.favorites.toArray();
  const aiRoutes = await db.aiRoutes.toArray();

  const settings = {
    bookTheme: localStorage.getItem('goshuin_book_theme') || '',
    bookTitle: localStorage.getItem('goshuin_book_title') || '',
    viewMode: localStorage.getItem('goshuin_book_viewmode') || '',
    couplePasscode: localStorage.getItem('goshuin_couple_passcode') || '',
    coupleIsHost: localStorage.getItem('goshuin_couple_is_host') || '',
    geminiApiKey:
      localStorage.getItem('goshuin_gemini_api_key') ||
      localStorage.getItem('gemini_api_key') ||
      '',
    geminiModel: localStorage.getItem('goshuin_gemini_model') || '',
    searchRadiusKm: localStorage.getItem('goshuin_search_radius_km') || ''
  };

  const backupData = {
    app: 'GoshuinAlbum',
    version: 4,
    exportedAt: new Date().toISOString(),
    totalVisits: visits.length,
    totalBooks: books.length,
    totalFavorites: favorites.length,
    visits,
    books,
    favorites,
    aiRoutes,
    settings
  };

  const jsonStr = JSON.stringify(backupData, null, 2);
  const blob = new Blob([jsonStr], { type: 'application/json' });
  const now = new Date();
  const nowStr = formatLocalDateIso(now);
  const timeStr = `${String(now.getHours()).padStart(2, '0')}${String(now.getMinutes()).padStart(2, '0')}`;
  const fileName = `goshuin_backup_${nowStr}_${timeStr}.json`;

  const objectUrl = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = objectUrl;
  link.download = fileName;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  // iOS Safari 等でダウンロード開始前に破棄されないよう遅延 revoke
  setTimeout(() => URL.revokeObjectURL(objectUrl), 1500);

  return {
    fileName,
    visitsCount: visits.filter((v) => v.visited).length,
    booksCount: books.length,
    favoritesCount: favorites.length
  };
}

/**
 * JSONバックアップファイルの内容を読み込み、IndexedDBに復元する
 * ★復元レコードの updatedAt を現在時刻に更新して、クラウド同期の古い削除履歴で再削除されるバグを防止
 * @param {string|object} content 
 * @param {'replace'|'merge'} mode 
 */
export async function importGoshuinBackup(content, mode = 'merge') {
  let data = content;
  if (typeof content === 'string') {
    data = JSON.parse(content);
  }
  if (!data || (!Array.isArray(data.visits) && !Array.isArray(data.books) && !Array.isArray(data.favorites))) {
    throw new Error('有効な御朱印バックアップファイル形式ではありません。');
  }

  const visitsToImport = Array.isArray(data.visits) ? data.visits : [];
  const booksToImport = Array.isArray(data.books) ? data.books : [];
  const favoritesToImport = Array.isArray(data.favorites) ? data.favorites : [];
  const routesToImport = Array.isArray(data.aiRoutes) ? data.aiRoutes : [];
  const restoreNow = new Date().toISOString();

  await db.transaction('rw', db.visits, db.books, db.favorites, db.aiRoutes, async () => {
    if (mode === 'replace') {
      // replace 時は削除される既存IDを未送信削除キューにも記録し、同期で旧データが復活するのを防止
      const prevVisits = await db.visits.toArray();
      const prevBooks = await db.books.toArray();
      const prevFavs = await db.favorites.toArray();
      const nextVisitIds = new Set(visitsToImport.filter((v) => v?.spotId).map((v) => v.spotId));
      const nextBookIds = new Set(booksToImport.filter((b) => b?.id).map((b) => b.id));
      const nextFavIds = new Set(favoritesToImport.filter((f) => f?.spotId).map((f) => f.spotId));
      for (const pv of prevVisits) {
        if (pv.spotId && !nextVisitIds.has(pv.spotId)) {
          markPendingDelete('goshuin_pending_deleted_visits', pv.spotId, restoreNow);
        }
      }
      for (const pb of prevBooks) {
        if (pb.id && !nextBookIds.has(pb.id)) {
          markPendingDelete('goshuin_pending_deleted_books', pb.id, restoreNow);
        }
      }
      for (const pf of prevFavs) {
        if (pf.spotId && !nextFavIds.has(pf.spotId)) {
          markPendingDelete('goshuin_pending_deleted_favs', pf.spotId, restoreNow);
        }
      }
      await db.visits.clear();
      await db.books.clear();
      await db.favorites.clear();
      await db.aiRoutes.clear();
    }

    for (const v of visitsToImport) {
      if (v && v.spotId) {
        clearPendingDelete('goshuin_pending_deleted_visits', v.spotId);
        await db.visits.put({ ...v, updatedAt: restoreNow });
      }
    }

    for (const b of booksToImport) {
      if (b && b.id) {
        clearPendingDelete('goshuin_pending_deleted_books', b.id);
        await db.books.put({ ...b, updatedAt: restoreNow });
      }
    }

    for (const f of favoritesToImport) {
      if (f && f.spotId) {
        clearPendingDelete('goshuin_pending_deleted_favs', f.spotId);
        await db.favorites.put({ ...f, updatedAt: restoreNow });
      }
    }

    // merge 時の aiRoutes 重複増加を防ぐ（createdAt + areaName で重複判定）
    const existingRoutes = await db.aiRoutes.toArray();
    const existingRouteKeys = new Set(
      existingRoutes.map((r) => `${r.createdAt || ''}::${r.areaName || ''}`)
    );
    for (const r of routesToImport) {
      if (r) {
        const key = `${r.createdAt || ''}::${r.areaName || ''}`;
        if (mode === 'merge' && existingRouteKeys.has(key)) continue;
        existingRouteKeys.add(key);
        const { id, ...rest } = r;
        await db.aiRoutes.add(rest);
      }
    }
  });

  // settings の復元（存在すれば）
  if (data.settings) {
    if (data.settings.bookTheme) localStorage.setItem('goshuin_book_theme', data.settings.bookTheme);
    if (data.settings.bookTitle) localStorage.setItem('goshuin_book_title', data.settings.bookTitle);
    if (data.settings.viewMode) localStorage.setItem('goshuin_book_viewmode', data.settings.viewMode);
    if (data.settings.couplePasscode) localStorage.setItem('goshuin_couple_passcode', data.settings.couplePasscode);
    if (data.settings.coupleIsHost) localStorage.setItem('goshuin_couple_is_host', data.settings.coupleIsHost);
    if (data.settings.geminiApiKey) {
      localStorage.setItem('goshuin_gemini_api_key', data.settings.geminiApiKey);
    }
    if (data.settings.geminiModel) {
      localStorage.setItem('goshuin_gemini_model', data.settings.geminiModel);
    }
    if (data.settings.searchRadiusKm) {
      localStorage.setItem('goshuin_search_radius_km', data.settings.searchRadiusKm);
    }
  }

  triggerBackgroundSync();

  return {
    visitsCount: visitsToImport.filter((v) => v?.visited).length,
    booksCount: booksToImport.length,
    favoritesCount: favoritesToImport.length
  };
}

// ==========================================
// ★ お気に入り神社・お寺（都道府県別整理＆ルート作成用）管理関数
// ==========================================

export const ALL_PREFECTURES = [
  '北海道',
  '青森県', '岩手県', '宮城県', '秋田県', '山形県', '福島県',
  '茨城県', '栃木県', '群馬県', '埼玉県', '千葉県', '東京都', '神奈川県',
  '新潟県', '富山県', '石川県', '福井県', '山梨県', '長野県', '岐阜県', '静岡県', '愛知県',
  '三重県', '滋賀県', '京都府', '大阪府', '兵庫県', '奈良県', '和歌山県',
  '鳥取県', '島根県', '岡山県', '広島県', '山口県',
  '徳島県', '香川県', '愛媛県', '高知県',
  '福岡県', '佐賀県', '長崎県', '熊本県', '大分県', '宮崎県', '鹿児島県',
  '沖縄県'
];

// 各都道府県の代表座標（緯度経度から住所の都道府県が抜けていた場合の自動推定フォールバック用）
const PREF_CENTERS = [
  { name: '北海道', lat: 43.064, lng: 141.347 },
  { name: '青森県', lat: 40.824, lng: 140.74 },
  { name: '岩手県', lat: 39.704, lng: 141.153 },
  { name: '宮城県', lat: 38.269, lng: 140.872 },
  { name: '秋田県', lat: 39.719, lng: 140.102 },
  { name: '山形県', lat: 38.24, lng: 140.363 },
  { name: '福島県', lat: 37.75, lng: 140.468 },
  { name: '茨城県', lat: 36.342, lng: 140.447 },
  { name: '栃木県', lat: 36.566, lng: 139.884 },
  { name: '群馬県', lat: 36.391, lng: 139.06 },
  { name: '埼玉県', lat: 35.857, lng: 139.649 },
  { name: '千葉県', lat: 35.605, lng: 140.123 },
  { name: '東京都', lat: 35.689, lng: 139.692 },
  { name: '神奈川県', lat: 35.448, lng: 139.643 },
  { name: '新潟県', lat: 37.902, lng: 139.023 },
  { name: '富山県', lat: 36.695, lng: 137.211 },
  { name: '石川県', lat: 36.594, lng: 136.626 },
  { name: '福井県', lat: 36.065, lng: 136.222 },
  { name: '山梨県', lat: 35.664, lng: 138.568 },
  { name: '長野県', lat: 36.651, lng: 138.181 },
  { name: '岐阜県', lat: 35.391, lng: 136.722 },
  { name: '静岡県', lat: 34.977, lng: 138.383 },
  { name: '愛知県', lat: 35.18, lng: 136.907 },
  { name: '三重県', lat: 34.73, lng: 136.509 },
  { name: '滋賀県', lat: 35.004, lng: 135.869 },
  { name: '京都府', lat: 35.021, lng: 135.756 },
  { name: '大阪府', lat: 34.686, lng: 135.52 },
  { name: '兵庫県', lat: 34.691, lng: 135.183 },
  { name: '奈良県', lat: 34.685, lng: 135.833 },
  { name: '和歌山県', lat: 34.226, lng: 135.168 },
  { name: '鳥取県', lat: 35.504, lng: 134.238 },
  { name: '島根県', lat: 35.472, lng: 133.051 },
  { name: '岡山県', lat: 34.662, lng: 133.935 },
  { name: '広島県', lat: 34.397, lng: 132.46 },
  { name: '山口県', lat: 34.186, lng: 131.471 },
  { name: '徳島県', lat: 34.066, lng: 134.559 },
  { name: '香川県', lat: 34.34, lng: 134.043 },
  { name: '愛媛県', lat: 33.842, lng: 132.766 },
  { name: '高知県', lat: 33.56, lng: 133.531 },
  { name: '福岡県', lat: 33.606, lng: 130.418 },
  { name: '佐賀県', lat: 33.249, lng: 130.299 },
  { name: '長崎県', lat: 32.745, lng: 129.874 },
  { name: '熊本県', lat: 32.79, lng: 130.742 },
  { name: '大分県', lat: 33.238, lng: 131.613 },
  { name: '宮崎県', lat: 31.911, lng: 131.424 },
  { name: '鹿児島県', lat: 31.56, lng: 130.558 },
  { name: '沖縄県', lat: 26.212, lng: 127.681 },
  // 県境の誤判定を防ぐ主要サブ地域代表点（淡路島・播磨・但馬・函館・丹後・泉南・吉野・伊勢志摩・東讃/西讃・備中など）
  { name: '北海道', lat: 41.769, lng: 140.729 }, // 函館
  { name: '北海道', lat: 43.771, lng: 142.365 }, // 旭川
  { name: '北海道', lat: 42.985, lng: 144.382 }, // 釧路
  { name: '兵庫県', lat: 34.815, lng: 134.685 }, // 姫路
  { name: '兵庫県', lat: 34.756, lng: 134.391 }, // 赤穂
  { name: '兵庫県', lat: 34.342, lng: 134.897 }, // 洲本（淡路島）
  { name: '兵庫県', lat: 34.294, lng: 134.765 }, // 南あわじ
  { name: '兵庫県', lat: 35.545, lng: 134.82 },  // 豊岡・城崎
  { name: '兵庫県', lat: 34.738, lng: 135.341 }, // 西宮
  { name: '兵庫県', lat: 34.734, lng: 135.406 }, // 尼崎
  { name: '兵庫県', lat: 34.649, lng: 134.996 }, // 明石
  { name: '大阪府', lat: 34.46, lng: 135.376 },  // 岸和田・泉南
  { name: '大阪府', lat: 34.573, lng: 135.483 }, // 堺
  { name: '京都府', lat: 35.448, lng: 135.386 }, // 舞鶴
  { name: '京都府', lat: 35.536, lng: 135.196 }, // 宮津・天橋立
  { name: '京都府', lat: 34.884, lng: 135.8 },   // 宇治
  { name: '奈良県', lat: 34.357, lng: 135.858 }, // 吉野
  { name: '三重県', lat: 34.487, lng: 136.709 }, // 伊勢
  { name: '和歌山県', lat: 33.729, lng: 135.377 }, // 田辺・白浜
  { name: '和歌山県', lat: 33.724, lng: 135.991 }, // 新宮・熊野
  { name: '岡山県', lat: 34.585, lng: 133.772 }, // 倉敷
  { name: '香川県', lat: 34.251, lng: 134.358 }, // 東かがわ
  { name: '香川県', lat: 34.185, lng: 133.816 }, // 琴平・善通寺
  { name: '香川県', lat: 34.128, lng: 133.663 }, // 観音寺
  { name: '広島県', lat: 34.486, lng: 133.362 }, // 福山
  { name: '島根県', lat: 35.367, lng: 132.755 }, // 出雲
  { name: '長野県', lat: 36.238, lng: 137.972 }, // 松本
  { name: '静岡県', lat: 34.711, lng: 137.726 }, // 浜松
  { name: '愛知県', lat: 34.769, lng: 137.391 }, // 豊橋
  { name: '福島県', lat: 37.05, lng: 140.888 }   // いわき
];

/**
 * 住所・都道府県プロパティ・緯度経度から都道府県名（47都道府県）を確実に判定する
 * ★2パス化により「大阪府大阪市福島区→福島県」「大阪府河内長野市→長野県」等の略称誤爆を完全防止
 */
export function extractPrefectureFromSpot(spot = {}) {
  const rawPref = String(spot.prefecture || '').trim();
  if (rawPref && ALL_PREFECTURES.includes(rawPref)) {
    return rawPref;
  }

  const addrText = String(spot.address || '').trim();
  const cleanAddr = addrText.replace(/^〒\s*\d{3}-?\d{4}\s*/, '');

  // パス1: 住所文字列内の「正式47都道府県フル名」を最優先で検索（最も先頭に近い一致を採用）
  if (cleanAddr) {
    let earliestPref = '';
    let earliestIdx = Infinity;
    for (const p of ALL_PREFECTURES) {
      const idx = cleanAddr.indexOf(p);
      if (idx !== -1 && idx < earliestIdx) {
        earliestIdx = idx;
        earliestPref = p;
      }
    }
    if (earliestPref) return earliestPref;
  }

  // パス2: rawPref（例: "大阪", "京都"）または住所の先頭が短縮都道府県名で始まっている場合のみ採用
  const prefCandidateTexts = [rawPref, cleanAddr].filter(Boolean);
  for (const t of prefCandidateTexts) {
    for (const p of ALL_PREFECTURES) {
      if (t.startsWith(p)) return p;
      const shortName = p.replace(/[都府県]$/, '');
      if (shortName.length >= 2 && p !== '北海道' && t.startsWith(shortName)) {
        if (shortName === '東京') return '東京都';
        if (shortName === '京都') return '京都府';
        return p;
      }
    }
  }

  // パス3: 座標があれば代表点（主要サブ地域含む）から最寄りの都道府県を推定
  const lat = toFiniteCoord(spot.lat);
  const lng = toFiniteCoord(spot.lng);
  if (lat !== undefined && lng !== undefined) {
    let bestPref = '兵庫県';
    let minD = Infinity;
    for (const c of PREF_CENTERS) {
      const d = Math.hypot((lat - c.lat) * 111, (lng - c.lng) * 91);
      if (d < minD) {
        minD = d;
        bestPref = c.name;
      }
    }
    return bestPref;
  }

  return '未分類';
}

/**
 * 神社・お寺をお気に入りに追加・更新する
 * ★ユーザーが手動変更した登録県（existing.prefecture）を行く前メモ保存等で上書きしない優先順位に修正
 */
export async function saveFavoriteSpot(spot, updates = {}) {
  if (!spot || !spot.id) return null;
  const existing = await db.favorites.get(spot.id);
  const now = new Date().toISOString();

  const existingValidPref =
    existing?.prefecture && ALL_PREFECTURES.includes(existing.prefecture)
      ? existing.prefecture
      : '';
  const updatesValidPref =
    updates.prefecture && ALL_PREFECTURES.includes(updates.prefecture)
      ? updates.prefecture
      : '';
  const spotValidPref =
    spot.prefecture && ALL_PREFECTURES.includes(spot.prefecture)
      ? spot.prefecture
      : '';

  const prefecture =
    updatesValidPref ||
    existingValidPref ||
    spotValidPref ||
    extractPrefectureFromSpot(spot);

  const parsedLat = toFiniteCoord(spot.lat) ?? toFiniteCoord(existing?.lat);
  const parsedLng = toFiniteCoord(spot.lng) ?? toFiniteCoord(existing?.lng);

  const record = {
    spotId: spot.id,
    name: spot.name || existing?.name || '名称未設定',
    type: spot.type || existing?.type || 'shrine',
    denomination:
      spot.denomination ||
      existing?.denomination ||
      ((spot.type || existing?.type) === 'temple' ? '仏教（寺院）' : '神道（神社）'),
    address: spot.address || existing?.address || '',
    prefecture,
    lat: parsedLat,
    lng: parsedLng,
    memo: updates.memo !== undefined ? updates.memo : (existing?.memo ?? ''),
    sampleGoshuin: spot.sampleGoshuin || existing?.sampleGoshuin || [],
    createdAt: existing?.createdAt || now,
    updatedAt: now
  };

  clearPendingDelete('goshuin_pending_deleted_favs', spot.id);
  const nameKey = buildFavoriteNameKey(record.name, record.prefecture);
  if (nameKey) clearPendingDelete('goshuin_pending_deleted_fav_names', nameKey);
  const bareNameKey = buildFavoriteNameKey(record.name, '');
  if (bareNameKey) clearPendingDelete('goshuin_pending_deleted_fav_names', bareNameKey);
  await db.favorites.put(record);
  triggerBackgroundSync();
  return record;
}

/**
 * お気に入りから削除する
 * ★同一社寺が別spotIdで重複登録されていた場合もまとめて削除・削除キュー登録し、復活を完全防止する
 */
export async function removeFavoriteSpot(spotId) {
  if (!spotId) return;
  const delIso = new Date().toISOString();
  const target = await db.favorites.get(spotId).catch(() => null);
  const idsToDelete = new Set([spotId]);

  if (target && target.name) {
    const targetPref = target.prefecture || extractPrefectureFromSpot(target) || '';
    const targetKey = buildFavoriteNameKey(target.name, targetPref);
    if (targetKey) {
      markPendingDelete('goshuin_pending_deleted_fav_names', targetKey, delIso);
    }
    const targetNorm = buildFavoriteNameKey(target.name, '');
    try {
      const allFavs = await db.favorites.toArray();
      for (const f of allFavs) {
        if (!f || !f.spotId) continue;
        const fPref = f.prefecture || extractPrefectureFromSpot(f) || '';
        const fKey = buildFavoriteNameKey(f.name, fPref);
        const fNorm = buildFavoriteNameKey(f.name, '');
        if (
          (targetKey && fKey === targetKey) ||
          (targetNorm && fNorm === targetNorm && (!targetPref || !fPref || targetPref === '未分類' || fPref === '未分類'))
        ) {
          idsToDelete.add(f.spotId);
        }
      }
    } catch {
      // ignore
    }
  }

  for (const id of idsToDelete) {
    markPendingDelete('goshuin_pending_deleted_favs', id, delIso);
  }
  await db.favorites.bulkDelete(Array.from(idsToDelete));
  triggerBackgroundSync();
}

/**
 * お気に入り登録状態をトグル（ON/OFF切り替え）する
 */
export async function toggleFavoriteSpot(spot) {
  if (!spot || !spot.id) return { isFavorite: false };
  const existing = await db.favorites.get(spot.id);
  if (existing) {
    await removeFavoriteSpot(spot.id);
    return { isFavorite: false, record: null };
  } else {
    const rec = await saveFavoriteSpot(spot);
    return { isFavorite: true, record: rec };
  }
}

/**
 * お気に入りリストを都道府県ごとにグループ化し、47都道府県コード順で返す
 */
export function groupFavoritesByPrefecture(favorites = []) {
  const map = new Map();
  for (const fav of favorites) {
    const pref = fav.prefecture && ALL_PREFECTURES.includes(fav.prefecture)
      ? fav.prefecture
      : extractPrefectureFromSpot(fav);
    if (!map.has(pref)) {
      map.set(pref, []);
    }
    map.get(pref).push({ ...fav, prefecture: pref });
  }

  const groups = [...map.entries()].map(([prefecture, items]) => ({
    prefecture,
    items,
    count: items.length
  }));

  groups.sort((a, b) => {
    const idxA = ALL_PREFECTURES.indexOf(a.prefecture);
    const idxB = ALL_PREFECTURES.indexOf(b.prefecture);
    const orderA = idxA === -1 ? 999 : idxA;
    const orderB = idxB === -1 ? 999 : idxB;
    return orderA - orderB;
  });

  return groups;
}


