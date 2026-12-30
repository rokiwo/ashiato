import { SEED_SPOTS } from '../data/seedSpots.js';
import { extractPrefectureFromSpot } from '../db/database.js';
import {
  reverseGeocodeJapaneseAddressFast,
  isProperJapaneseAddress,
  calcDistanceMeters,
  formatDistanceLabel
} from './shrineSearchService.js';

// Overpass APIのミラーエンドポイント一覧（通信失敗時の自動フォールバック用）
const OVERPASS_ENDPOINTS = [
  'https://overpass-api.de/api/interpreter',
  'https://overpass.kumi.systems/api/interpreter',
  'https://lz4.overpass-api.de/api/interpreter'
];

/**
 * 2点間の距離（km）をHaversine公式で計算する関数
 */
export function calculateDistanceKm(lat1, lng1, lat2, lng2) {
  const toRad = (deg) => (deg * Math.PI) / 180;
  const R = 6371; // 地球半径 (km)
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) *
    Math.sin(dLng / 2) * Math.sin(dLng / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return Math.round(R * c * 10) / 10;
}

/**
 * 学校・病院・公会堂・廃寺跡・街角の小さな祠などを除外し、
 * 実在の神社・寺院かどうかを厳格に判定するフィルタ関数
 */
function isGoshuinCandidateName(name) {
  if (!name || name.length < 2) return false;
  const raw = String(name).trim();
  const clean = raw.replace(/\s*[（(].*?[）)]\s*/g, '').trim();
  if (clean.length < 2) return false;

  // 非寺社（学校・病院・公会堂・廃寺跡・遺跡・駅・市町村・山・橋・球場・商業施設・新興宗教施設・キリスト教会等）を括弧含む原名で完全除外
  const excludePattern =
    /(墓地|霊園|納骨堂|集会所|自治会館|公民館|公会堂|市民会館|文化会館|詰所|学校|学院|学園|大学|高校|中学|小学|幼稚|保育|病院|医療|クリニック|診療所|医院|薬局|廃寺|廃社|跡$|址$|古墳|遺跡|公園|駅$|停留所|インター|球場|スタジアム|博物館|美術館|資料館|記念館|図書館|ホール|ホテル|旅館|マンション|株式会社|銀行|郵便局|市役所|区役所|町役場|村役場|警察|消防|キリスト|カトリック|プロテスタント|教会|天理教|金光教|黒住教|創価|顕正|幸福の科学|エホバ|モスク|(?:市|区|町|村|郡|橋|山|岳|川|川原|池|駅|通り|商店街|の大杉|の大銀杏|のクス|のケヤキ)$)/;
  if (excludePattern.test(raw) || excludePattern.test(clean)) return false;

  // 寺社として明確な末尾（$アンカー）を持つ名称のみ採用
  const validSuffixPattern =
    /(?:神社|神宮|大社|天満宮|天神|天神社|八幡宮|八幡社|八幡|稲荷社|稲荷|戎社|恵比寿社|恵美須社|住吉社|春日社|八坂社|厳島社|権現|明神|大明神|大神宮|護國神社|護国神社|招魂社|東照宮|総社|惣社|一宮|社|宮|寺|寺院|院|精舎|精舍|大師|大師堂|観音堂|観音|不動堂|不動院|薬師堂|阿弥陀堂|毘沙門堂|弁天堂|弁財天|妙見堂|荒神|聖天|総本山|大本山|本山|別院|霊場|大仏|庵|坊)$/;
  return validSuffixPattern.test(clean);
}

/**
 * 動的に取得した寺社データに対して御朱印見本カードを生成するヘルパー
 */
function buildDynamicSampleGoshuin(name, type, denomination) {
  const cleanName = name.replace(/\s+/g, '');
  const shortCalligraphy = cleanName.length <= 5 ? cleanName : cleanName.slice(0, 4);

  if (type === 'shrine') {
    return [
      {
        id: `${cleanName}-std`,
        title: `通常御朱印「${cleanName}」`,
        badge: '社務所授与（要確認）',
        fee: '初穂料 300〜500円目安',
        calligraphy: shortCalligraphy,
        subText: '奉拝 御神前',
        stampText: `${shortCalligraphy}印`,
        motif: 'torii',
        description: `${cleanName}の御朱印イメージです。上の「ホトカミ / Instagram」ボタンから実際の参拝者投稿を確認できます。`
      }
    ];
  } else {
    return [
      {
        id: `${cleanName}-std`,
        title: `本尊御朱印「大悲殿 / 奉拝」`,
        badge: '寺務所授与（要確認）',
        fee: '納経料 300〜500円目安',
        calligraphy: '大悲殿',
        subText: cleanName,
        stampText: `${shortCalligraphy}宝印`,
        motif: 'lotus',
        description: `${cleanName}（${denomination}）の納経御朱印イメージです。上の「ホトカミ / Instagram」ボタンから実際の参拝者投稿を確認できます。`
      }
    ];
  }
}

/**
 * 宗派タグ（denomination）を日本語表記に変換するヘルパー
 */
function formatDenomination(tags, type) {
  const denom = (tags['denomination'] || '').toLowerCase();
  if (type === 'shrine') {
    if (denom.includes('inari')) return '神道（稲荷信仰）';
    if (denom.includes('hachiman')) return '神道（八幡信仰）';
    if (denom.includes('tenjin') || denom.includes('tenmangu')) return '神道（天神信仰）';
    if (denom.includes('sumiyoshi')) return '神道（住吉信仰）';
    return '神道（神社）';
  }
  if (denom.includes('shingon')) return '真言宗';
  if (denom.includes('tendai')) return '天台宗';
  if (denom.includes('jodo_shin') || denom.includes('shin')) return '浄土真宗';
  if (denom.includes('jodo')) return '浄土宗';
  if (denom.includes('soto')) return '曹洞宗';
  if (denom.includes('rinzai')) return '臨済宗';
  if (denom.includes('nichiren')) return '日蓮宗';
  return '仏教（寺院）';
}

/**
 * Wikipedia Geosearch API を使って、指定座標の周辺にある「Wikipediaに記事が存在する有名神社・寺院」
 * （＝社務所・寺務所があり御朱印がもらえる確率が極めて高い寺社）を高速検索する関数
 */
async function fetchWikipediaFamousTemplesAndShrines(centerLat, centerLng, radiusMeters = 10000) {
  try {
    const safeRadius = Math.min(Math.max(radiusMeters, 1000), 10000);
    const url = `https://ja.wikipedia.org/w/api.php?origin=*&action=query&format=json&list=geosearch&gscoord=${centerLat}|${centerLng}&gsradius=${safeRadius}&gslimit=100`;
    const res = await fetch(url);
    if (!res.ok) return [];
    const data = await res.json();
    const items = data?.query?.geosearch || [];

    const results = [];
    for (const item of items) {
      const title = item.title || '';
      if (!isGoshuinCandidateName(title)) continue;
      const cleanName = title.replace(/\s*[（(].*?[）)]\s*/g, '').trim();
      const isShrine =
        /(?:神社|神宮|大社|天満宮|天神|天神社|八幡宮|八幡社|八幡|稲荷社|稲荷|戎|戎社|恵比寿|恵比寿社|恵美須|恵美須社|皇大|住吉|住吉社|春日|春日社|八坂|八坂社|厳島|厳島社|素盞嗚|権現|明神|大明神|大神宮|護國神社|護国神社|招魂社|東照宮|総社|惣社|一宮|宮|社)$/.test(
          cleanName
        );
      const type = isShrine ? 'shrine' : 'temple';
      const denomination = isShrine ? '神道（有名神社）' : '仏教（有名寺院）';

      results.push({
        id: `wiki-${item.pageid}`,
        name: cleanName,
        reading: '',
        type,
        denomination,
        address: '',
        lat: item.lat,
        lng: item.lon,
        distanceKm: calculateDistanceKm(centerLat, centerLng, item.lat, item.lon),
        description: `${cleanName}はWikipediaにも掲載されている地域の主要な${
          isShrine ? '神社' : '寺院'
        }で、御朱印が授与されている可能性が高いスポットです。`,
        sampleGoshuin: buildDynamicSampleGoshuin(cleanName, type, denomination),
        hasGoshuin: true,
        isSeed: false
      });
    }
    return results;
  } catch {
    return [];
  }
}

/**
 * Overpass API と Wikipedia Geosearch API を並列実行し、
 * マスターデータ（確実に御朱印がある有名社寺）と統合して神社・寺院を高速に返す関数
 * ※検索中心座標（areaDistanceKm）と現在地からの実距離（distanceKm）を分離し、地図スクロール時も現在地距離が狂わない設計
 */
export async function fetchNearbyWorshipSpots(
  centerLat,
  centerLng,
  radiusMeters = 12000,
  userLat = null,
  userLng = null
) {
  const originLat = typeof userLat === 'number' && !Number.isNaN(userLat) ? userLat : centerLat;
  const originLng = typeof userLng === 'number' && !Number.isNaN(userLng) ? userLng : centerLng;

  // 1. マスターデータ全件に検索中心距離と現在地距離を付与（ホトカミ・定番確認済み社寺）
  const enrichedSeeds = SEED_SPOTS.map((spot) => {
    const meters = calcDistanceMeters(originLat, originLng, spot.lat, spot.lng);
    return {
      ...spot,
      areaDistanceKm: calculateDistanceKm(centerLat, centerLng, spot.lat, spot.lng),
      distanceMeters: meters,
      distanceKm: Math.round((meters / 1000) * 10) / 10,
      distanceLabel: formatDistanceLabel(meters),
      hasGoshuin: true,
      goshuinConfidence: 'verified',
      isSeed: true
    };
  });

  // 2. Wikipedia Geosearch（有名社寺抽出）と Overpass API（OSM全社寺抽出）を並列スタート
  const wikiPromise = fetchWikipediaFamousTemplesAndShrines(centerLat, centerLng, radiusMeters);

  // Overpass QL: 路傍の小祠（wayside_shrine）を除き、神社・寺院をnode / way / relation 全対応で取得
  const query = `
    [out:json][timeout:25];
    (
      node["amenity"="place_of_worship"]["name"](around:${radiusMeters},${centerLat},${centerLng});
      way["amenity"="place_of_worship"]["name"](around:${radiusMeters},${centerLat},${centerLng});
      relation["amenity"="place_of_worship"]["name"](around:${radiusMeters},${centerLat},${centerLng});
      node["historic"~"^(shrine|temple|monastery)$"]["name"](around:${radiusMeters},${centerLat},${centerLng});
      way["historic"~"^(shrine|temple|monastery)$"]["name"](around:${radiusMeters},${centerLat},${centerLng});
    );
    out center 1500;
  `;

  const overpassPromise = (async () => {
    for (const endpoint of OVERPASS_ENDPOINTS) {
      try {
        const controller = new AbortController();
        const timeoutId = setTimeout(() => controller.abort(), 16000);

        const response = await fetch(endpoint, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8'
          },
          body: `data=${encodeURIComponent(query)}`,
          signal: controller.signal
        });

        clearTimeout(timeoutId);
        if (!response.ok) continue;

        const data = await response.json();
        if (data && Array.isArray(data.elements)) {
          return { elements: data.elements, ok: true };
        }
      } catch {
        // 次のミラーサーバーへ
      }
    }
    return { elements: [], ok: false };
  })();

  const [wikiSpots, overpassResult] = await Promise.all([wikiPromise, overpassPromise]);

  // 名前の正規化キー（重複排除用：同名でも500m以上離れた別地域の神社は別々にすべて残す）
  const normalizeNameKey = (n) =>
    n.replace(/（.*?）|\(.*?\)|\s+/g, '').trim();

  const allCollected = [...enrichedSeeds];
  const dynamicSpots = [];

  const isDuplicateSpot = (name, lat, lng) => {
    const key = normalizeNameKey(name);
    if (!key) return true;
    return allCollected.some(
      (ex) =>
        normalizeNameKey(ex.name) === key &&
        calculateDistanceKm(ex.lat, ex.lng, lat, lng) < 0.45
    );
  };

  // まずWikipediaの有名寺社を追加
  for (const wSpot of wikiSpots) {
    if (isDuplicateSpot(wSpot.name, wSpot.lat, wSpot.lng)) continue;
    allCollected.push(wSpot);
    dynamicSpots.push(wSpot);
  }

  // 次にOverpass APIの寺社を追加（同名社寺でも場所が違えばすべて表示）
  for (const el of overpassResult.elements) {
    const tags = el.tags || {};
    if (
      tags.religion &&
      tags.religion !== 'shinto' &&
      tags.religion !== 'buddhist'
    ) {
      continue;
    }
    const name = (tags['name:ja'] || tags['name'] || '').trim();
    if (!isGoshuinCandidateName(name)) continue;

    const lat = el.lat ?? el.center?.lat;
    const lng = el.lon ?? el.center?.lon;
    if (typeof lat !== 'number' || typeof lng !== 'number') continue;

    if (isDuplicateSpot(name, lat, lng)) continue;

    const isShrineByName = /(?:神社|神宮|大社|天満宮|天神|八幡|稲荷|戎|恵比寿|恵美須|皇大|住吉|春日|八坂|厳島|素盞嗚|権現|明神|社|宮|祠|御旅所|遥拝所)$/.test(
      name
    );
    const type =
      tags.religion === 'shinto'
        ? 'shrine'
        : tags.religion === 'buddhist'
        ? 'temple'
        : isShrineByName
        ? 'shrine'
        : 'temple';
    const denomination = formatDenomination(tags, type);

    const city = tags['addr:city'] || tags['addr:town'] || tags['addr:village'] || '';
    const ward = tags['addr:ward'] || '';
    const sub = tags['addr:suburb'] || tags['addr:quarter'] || tags['addr:neighbourhood'] || '';
    const block = tags['addr:block_number'] || tags['addr:housenumber'] || '';
    const fullAddr =
      tags['addr:full'] ||
      `${tags['addr:province'] || ''}${city}${ward}${sub}${block}`.trim();

    // 社務所・公式サイト・Wikipedia・連絡先・文化財・主要社格がある寺社を「御朱印有力（ホトカミ掲載クラス）」として判定（小祠・道祖神は除外）
    const isWaysideMinor =
      tags.historic === 'wayside_shrine' ||
      /(?:小祠|祠|道祖神|庚申塔|馬頭観音|地蔵尊|御旅所|遥拝所)$/.test(name);
    const hasRichTag =
      !isWaysideMinor &&
      Boolean(
        tags.goshuin === 'yes' ||
          tags['goshuin:ja'] ||
          tags.website ||
          tags['contact:website'] ||
          tags.url ||
          tags.wikidata ||
          tags.wikipedia ||
          tags.phone ||
          tags['contact:phone'] ||
          tags.opening_hours ||
          tags.heritage ||
          tags['heritage:operator'] ||
          tags.historic === 'monastery' ||
          /(?:神宮|大社|天満宮|東照宮|護国神社|護國神社|八幡宮|総本山|大本山|本山|国分寺|大師|観音寺|不動院|招魂社|総社)/.test(
            name
          )
      );

    const meters = calcDistanceMeters(originLat, originLng, lat, lng);
    const newSpot = {
      id: `osm-${el.type}-${el.id}`,
      name,
      reading: tags['name:ja-Hira'] || tags['name:reading'] || '',
      type,
      denomination,
      address: fullAddr || '',
      lat,
      lng,
      areaDistanceKm: calculateDistanceKm(centerLat, centerLng, lat, lng),
      distanceMeters: meters,
      distanceKm: Math.round((meters / 1000) * 10) / 10,
      distanceLabel: formatDistanceLabel(meters),
      description:
        tags.description ||
        (type === 'shrine'
          ? `${name}は地域で篤く崇敬される神社です。詳細シートのホトカミ・Instagramボタンから御朱印の授与状況を確認できます。`
          : `${name}は歴史と信仰を伝える寺院です。詳細シートのホトカミ・Instagramボタンから御朱印の授与状況を確認できます。`),
      sampleGoshuin: buildDynamicSampleGoshuin(name, type, denomination),
      hasGoshuin: hasRichTag,
      goshuinConfidence: hasRichTag ? 'high' : 'unknown',
      isSeed: false
    };

    allCollected.push(newSpot);
    dynamicSpots.push(newSpot);
  }

  // Wikipedia由来スポットにも検索中心距離と現在地距離・御朱印有力フラグを統一付与
  for (const w of dynamicSpots) {
    if (w.areaDistanceKm == null) {
      const meters = calcDistanceMeters(originLat, originLng, w.lat, w.lng);
      w.areaDistanceKm = calculateDistanceKm(centerLat, centerLng, w.lat, w.lng);
      w.distanceMeters = meters;
      w.distanceKm = Math.round((meters / 1000) * 10) / 10;
      w.distanceLabel = formatDistanceLabel(meters);
      w.goshuinConfidence = 'high';
    }
  }

  // 統合して「検索中心から指定半径内」に絞り込み、検索中心から近い順（同距離帯では御朱印有力社寺を優先）にソート
  const radiusKm = radiusMeters / 1000;
  const combined = [...enrichedSeeds, ...dynamicSpots]
    .filter((s) => s.areaDistanceKm <= radiusKm)
    .sort((a, b) => {
      const bandDiff = Math.abs(a.areaDistanceKm - b.areaDistanceKm);
      if (bandDiff < 0.4 && Boolean(a.hasGoshuin) !== Boolean(b.hasGoshuin)) {
        return a.hasGoshuin ? -1 : 1;
      }
      return a.areaDistanceKm - b.areaDistanceKm;
    });

  // 検索中心に近い上位10件のうち住所が未取得のものを無料逆ジオコーディングで「都道府県＋市区町村＋町名」へ補完
  const needsAddr = combined
    .filter((s) => !isProperJapaneseAddress(s.address))
    .slice(0, 10);
  if (needsAddr.length > 0) {
    await Promise.allSettled(
      needsAddr.map(async (spot) => {
        const rev = await reverseGeocodeJapaneseAddressFast(spot.lat, spot.lng);
        if (rev?.address) {
          spot.address = rev.address;
        }
      })
    );
  }
  for (const spot of combined) {
    if (!spot.address) {
      spot.address = extractPrefectureFromSpot(spot) || '';
    }
  }

  return {
    spots: combined,
    source: overpassResult.ok || wikiSpots.length > 0 ? 'overpass+wiki+seed' : 'seed-fallback',
    dynamicCount: dynamicSpots.length
  };
}
