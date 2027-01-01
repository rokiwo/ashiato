import {
  ALL_PREFECTURES,
  extractPrefectureFromSpot,
  toFiniteCoord
} from '../db/database.js';
import {
  geocodeJapaneseAddress,
  detectPrefFromAddress,
  normalizeJapaneseAddress
} from '../services/accurateGeocoder.js';
import {
  inferSpotTypeFromName,
  reverseGeocodeJapaneseAddressFast,
  searchShrineCandidatesByName,
  calcDistanceMeters,
  buildDefaultSampleGoshuin
} from '../services/shrineSearchService.js';

export function formatVisitedSpotsForPrompt(visitedRecords = []) {
  if (!Array.isArray(visitedRecords) || visitedRecords.length === 0) return [];
  const seen = new Set();
  const entries = [];
  for (const rec of visitedRecords) {
    if (!rec || !rec.visited) continue;
    const rawName = String(rec.name || '').trim();
    if (!rawName) continue;
    const pref = extractPrefectureFromSpot(rec);
    const validPref = pref && pref !== '未分類' ? pref : '';
    const normKey = `${validPref}::${rawName.replace(/[\s\u3000]+/g, '')}`;
    if (seen.has(normKey)) continue;
    seen.add(normKey);
    const shortPref = validPref
      ? validPref === '北海道'
        ? '北海道'
        : validPref.replace(/[都府県]$/, '')
      : '';
    entries.push(shortPref ? `${rawName}(${shortPref})` : rawName);
  }
  return entries;
}

export function buildGoshuinGeminiPrompt(conditionText = '', visitedRecords = []) {
  const cond = String(conditionText || '').trim();
  const condBlock = cond
    ? `【調べる条件】\n${cond}`
    : '【調べる条件】\n';
  const visitedEntries = formatVisitedSpotsForPrompt(visitedRecords);
  const visitedBlock =
    visitedEntries.length > 0
      ? `\n【参考：アプリ記録済みの参拝済み社寺一覧（${visitedEntries.length}社寺）】\n${visitedEntries.join('、')}\n`
      : '';
  const excludeRuleLine =
    visitedEntries.length > 0
      ? '・Googleドライブ（@Google ドライブ）の「02_御朱印バックアップ」フォルダ内（goshuin_latest.json および 御朱印写真 フォルダ）と、下の【参考：アプリ記録済みの参拝済み社寺一覧】を確認し、そこに入っている社寺はすべて除外して、未参拝の社寺のみを候補に出してください。'
      : '・Googleドライブ（@Google ドライブ）の「02_御朱印バックアップ」フォルダ内（goshuin_latest.json および 御朱印写真 フォルダ）を確認し、そこに入っている社寺はすべて除外して、未参拝の社寺のみを候補に出してください。';

  return `行きたい神社・お寺を調べて、「御朱印めぐりアプリ」へ1タップで取り込める形式で出力してください。

【最重要：最初に必ず確認するルール】
・社寺の候補を出す前に、必ず最初に次の1点を確認してください（長い前置きは不要）。
  「これまで行ったことがある神社・お寺（Googleドライブ記録済み）は除外しますか？それとも含めますか？」
・下の【調べる条件】が空欄のときは、「どのエリア・条件で探しますか？（例：〇〇市周辺で5件、駐車場あり、切り絵御朱印など）」とあわせて2行以内で短く聞いてください。
・すでに【調べる条件】の中に「行ったことないところ」「未参拝のみ」「参拝済みも含める」など明確な指定がある場合は、聞き返さずそのまま調査に進んでください。

【「参拝済みを除外する（行ったことのない所のみ）」が選ばれた場合のルール】
${excludeRuleLine}
・社寺名の表記ゆれ（例：神社／大社／神宮、旧字体・新字体など）も同じ社寺とみなして除外してください。

【出力ルール】
・ゴール・成功の判定方法・理由・代替案・失敗しやすい点などの形式的なテンプレ見出しや長い前置きは一切書かず、スマホで読みやすく簡潔に案内してください。
・候補を出力するときは、各社寺の特徴を簡潔に案内したあと、末尾に必ず以下の \`\`\`text コードブロックを1つだけ出力してください（枠内に太字や余計な説明は混ぜないこと）。
・各行は「- 正式名称 | 神社 または お寺 | 都道府県からの正確な住所 | 緯度,経度 | 行く前メモ（受付時間・駐車場・限定御朱印など）」の形式にしてください（緯度経度が不確かな場合は空欄 \`| |\` でOK）。

\`\`\`text
# [御朱印マップ]
- 出雲大社 | 神社 | 島根県出雲市大社町杵築東195 | 35.4019,132.6855 | 受付8:30-16:30 / 無料駐車場あり
\`\`\`
${visitedBlock}
${condBlock}`;
}

export const GOSHUIN_GEMINI_PROMPT = buildGoshuinGeminiPrompt('');

function isValidJapanCoord(lat, lng) {
  const nLat = toFiniteCoord(lat);
  const nLng = toFiniteCoord(lng);
  if (nLat === null || nLng === null) return false;
  return nLat >= 20 && nLat <= 46 && nLng >= 122 && nLng <= 154;
}

function parseCoordPair(str = '') {
  const m = String(str || '').match(/(-?\d{1,2}\.\d{3,})\s*[,、\s]\s*(-?\d{2,3}\.\d{3,})/);
  if (!m) return null;
  const lat = Number(m[1]);
  const lng = Number(m[2]);
  if (isValidJapanCoord(lat, lng)) return { lat, lng };
  return null;
}

function extractCoordFromMapUrl(url = '') {
  const raw = String(url || '');
  // @lat,lng
  let m = raw.match(/@(-?\d{1,2}\.\d{3,}),(-?\d{2,3}\.\d{3,})/);
  if (m && isValidJapanCoord(m[1], m[2])) {
    return { lat: Number(m[1]), lng: Number(m[2]) };
  }
  // !3dlat!4dlng
  m = raw.match(/!3d(-?\d{1,2}\.\d{3,})!4d(-?\d{2,3}\.\d{3,})/);
  if (m && isValidJapanCoord(m[1], m[2])) {
    return { lat: Number(m[1]), lng: Number(m[2]) };
  }
  // q=lat,lng or query=lat,lng or ll=lat,lng
  m = raw.match(/[?&](?:q|query|ll)=(-?\d{1,2}\.\d{3,})(?:,|%2C)(-?\d{2,3}\.\d{3,})/i);
  if (m && isValidJapanCoord(m[1], m[2])) {
    return { lat: Number(m[1]), lng: Number(m[2]) };
  }
  return null;
}

function extractPlaceNameFromMapUrl(url = '') {
  const raw = String(url || '');
  const m = raw.match(/\/maps\/place\/([^/@?]+)/i);
  if (m && m[1]) {
    try {
      const decoded = decodeURIComponent(m[1].replace(/\+/g, ' ')).trim();
      if (decoded && !/^-?\d+\.\d+/.test(decoded)) return decoded;
    } catch {
      // ignore
    }
  }
  const qm = raw.match(/[?&](?:q|query)=([^&]+)/i);
  if (qm && qm[1]) {
    try {
      const decoded = decodeURIComponent(qm[1].replace(/\+/g, ' ')).trim();
      if (decoded && !parseCoordPair(decoded)) return decoded;
    } catch {
      // ignore
    }
  }
  return '';
}

function normalizeType(rawType = '', name = '') {
  const t = String(rawType || '').trim().toLowerCase();
  if (t === 'temple' || /寺|寺院|観音|不動|大師|堂|院/.test(t)) return 'temple';
  if (t === 'shrine' || /神社|神宮|大社|八幡|稲荷|天満|宮/.test(t)) return 'shrine';
  return inferSpotTypeFromName(name, 'shrine');
}

function cleanText(str = '') {
  return String(str || '')
    .replace(/\*\*/g, '')
    .replace(/`/g, '')
    .replace(/^[・•\-*●■◆◇⛩️🛕📍\s]+/, '')
    .replace(/^\d+[.)．、]\s*/, '')
    .trim();
}

function looksLikeJapaneseAddress(str = '') {
  const s = String(str || '').trim();
  if (!s) return false;
  if (/〒\s*\d{3}-?\d{4}/.test(s)) return true;
  if (detectPrefFromAddress(s)) return true;
  if (/[都道府県].+[市区町村郡]/.test(s)) return true;
  return false;
}

function normalizeImportedRecord(obj) {
  if (!obj || typeof obj !== 'object') return null;
  const name = cleanText(obj.name || obj.title || obj.spotName || obj.社寺名 || obj.神社名 || '');
  const address = normalizeJapaneseAddress(
    String(obj.address || obj.addr || obj.住所 || obj.所在地 || '').trim()
  );
  const memo = String(obj.memo || obj.note || obj.notes || obj.メモ || obj.備考 || '').trim();
  const rawLat = obj.lat ?? obj.latitude ?? obj.緯度;
  const rawLng = obj.lng ?? obj.lon ?? obj.longitude ?? obj.経度;
  let lat = isValidJapanCoord(rawLat, rawLng) ? Number(rawLat) : null;
  let lng = isValidJapanCoord(rawLat, rawLng) ? Number(rawLng) : null;
  if ((lat === null || lng === null) && (obj.coords || obj.location)) {
    const pair = parseCoordPair(
      typeof obj.coords === 'string' ? obj.coords : JSON.stringify(obj.coords || obj.location)
    );
    if (pair) {
      lat = pair.lat;
      lng = pair.lng;
    }
  }
  const url = String(obj.url || obj.mapUrl || obj.googleMapsUrl || '').trim();
  if ((lat === null || lng === null) && url) {
    const urlCoord = extractCoordFromMapUrl(url);
    if (urlCoord) {
      lat = urlCoord.lat;
      lng = urlCoord.lng;
    }
  }
  const finalName = name || (url ? extractPlaceNameFromMapUrl(url) : '');
  if (!finalName && !address && (lat === null || lng === null)) return null;

  const pref =
    (obj.prefecture && ALL_PREFECTURES.includes(obj.prefecture) ? obj.prefecture : '') ||
    detectPrefFromAddress(address) ||
    '';

  return {
    name: finalName || address || '地図スポット',
    type: normalizeType(obj.type || obj.kind || obj.種別 || '', finalName),
    address,
    prefecture: pref,
    lat,
    lng,
    memo,
    sourceUrl: url
  };
}

function tryParseJsonSpots(rawText = '') {
  const candidates = [];
  const fencedMatches = [...rawText.matchAll(/```(?:json)?\s*([\s\S]*?)```/gi)];
  for (const m of fencedMatches) {
    if (m[1]) candidates.push(m[1].trim());
  }
  candidates.push(rawText.trim());

  for (const chunk of candidates) {
    if (!chunk || (!chunk.startsWith('[') && !chunk.startsWith('{'))) continue;
    try {
      const parsed = JSON.parse(chunk);
      const list = Array.isArray(parsed)
        ? parsed
        : Array.isArray(parsed?.spots)
          ? parsed.spots
          : Array.isArray(parsed?.items)
            ? parsed.items
            : Array.isArray(parsed?.favorites)
              ? parsed.favorites
              : [parsed];
      const normalized = list.map(normalizeImportedRecord).filter(Boolean);
      if (normalized.length > 0) return normalized;
    } catch {
      // ignore non-JSON
    }
  }
  return [];
}

/**
 * Gemini出力コードブロック / JSON / GoogleマップURL / 箇条書きテキストから社寺候補を抽出
 * @returns {{ spots: Array, hasShortMapUrlOnly: boolean }}
 */
export function parseGoshuinImportText(rawInput = '') {
  const text = String(rawInput || '').replace(/\r\n/g, '\n').trim();
  if (!text) return { spots: [], hasShortMapUrlOnly: false };

  // 1. まずJSON形式（配列・単体・spotsキー付き）を試行
  const jsonSpots = tryParseJsonSpots(text);
  if (jsonSpots.length > 0) {
    return { spots: jsonSpots, hasShortMapUrlOnly: false };
  }

  // コードフェンスがあれば中身を優先（# [御朱印マップ] など）
  let body = text;
  const fencedText = text.match(/```(?:text|txt|markdown|md)?\s*([\s\S]*?)```/i);
  if (fencedText && fencedText[1] && /\[御朱印マップ\]|\|/.test(fencedText[1])) {
    body = fencedText[1].trim();
  }

  const lines = body
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean);

  const spots = [];
  let hasShortUrl = false;
  let currentBlock = null;

  const flushBlock = () => {
    if (!currentBlock) return;
    const rec = normalizeImportedRecord(currentBlock);
    if (rec) spots.push(rec);
    currentBlock = null;
  };

  for (const rawLine of lines) {
    if (/^#+\s*\[?御朱印マップ\]?/.test(rawLine)) continue;
    if (/^```/.test(rawLine)) continue;
    if (/^[-=]{3,}$/.test(rawLine)) continue;

    // 短縮URLチェック
    if (/https?:\/\/(?:maps\.app\.goo\.gl|goo\.gl\/maps)\/\S+/i.test(rawLine)) {
      hasShortUrl = true;
      if (currentBlock) {
        currentBlock.url = rawLine.match(/https?:\/\/\S+/i)?.[0] || '';
      }
      continue;
    }

    // A. パイプ区切り形式: "- 神社名 | 種別 | 住所 | lat,lng | メモ"
    if (rawLine.includes('|')) {
      flushBlock();
      const cols = rawLine
        .replace(/^[-•*・]\s*/, '')
        .split('|')
        .map((c) => c.trim());
      if (cols.length >= 2) {
        const name = cleanText(cols[0]);
        if (!name || /^(?:社寺名|神社名|名称|名前)$/.test(name)) continue;
        let typeRaw = '';
        let address = '';
        let lat = null;
        let lng = null;
        const memoParts = [];

        for (let i = 1; i < cols.length; i++) {
          const c = cols[i];
          if (!c) continue;
          if (!typeRaw && /^(?:神社|お寺|寺|寺院|shrine|temple)$/i.test(c)) {
            typeRaw = c;
            continue;
          }
          const coord = parseCoordPair(c) || extractCoordFromMapUrl(c);
          if (coord && lat === null) {
            lat = coord.lat;
            lng = coord.lng;
            continue;
          }
          if (!address && looksLikeJapaneseAddress(c)) {
            address = c;
            continue;
          }
          memoParts.push(c);
        }

        const rec = normalizeImportedRecord({
          name,
          type: typeRaw,
          address,
          lat,
          lng,
          memo: memoParts.join(' / ')
        });
        if (rec) spots.push(rec);
        continue;
      }
    }

    // B. Googleマップ完全URL（単独行またはブロック内）
    const mapUrlMatch = rawLine.match(/https?:\/\/(?:www\.)?(?:google\.[^\s/]+\/maps|maps\.google\.[^\s/]+)\S*/i);
    if (mapUrlMatch) {
      const mapUrl = mapUrlMatch[0];
      const coord = extractCoordFromMapUrl(mapUrl);
      const urlName = extractPlaceNameFromMapUrl(mapUrl);
      if (currentBlock) {
        if (coord && currentBlock.lat === null) {
          currentBlock.lat = coord.lat;
          currentBlock.lng = coord.lng;
        }
        if (!currentBlock.name && urlName) currentBlock.name = urlName;
        currentBlock.url = mapUrl;
      } else {
        const rec = normalizeImportedRecord({
          name: urlName,
          lat: coord?.lat ?? null,
          lng: coord?.lng ?? null,
          url: mapUrl
        });
        if (rec) spots.push(rec);
      }
      continue;
    }

    // C. ラベル付き行（住所: / メモ: / 緯度経度: など）
    const addrLabel = rawLine.match(/^(?:[-•*・]\s*)?(?:住所|所在地|場所)\s*[:：]\s*(.+)$/);
    if (addrLabel) {
      if (!currentBlock) currentBlock = { name: '', address: '', lat: null, lng: null, memo: '' };
      currentBlock.address = addrLabel[1].trim();
      continue;
    }
    const coordLabel = rawLine.match(/^(?:[-•*・]\s*)?(?:緯度経度|座標|位置)\s*[:：]\s*(.+)$/);
    if (coordLabel) {
      const coord = parseCoordPair(coordLabel[1]);
      if (coord) {
        if (!currentBlock) currentBlock = { name: '', address: '', lat: null, lng: null, memo: '' };
        currentBlock.lat = coord.lat;
        currentBlock.lng = coord.lng;
      }
      continue;
    }
    const memoLabel = rawLine.match(/^(?:[-•*・]\s*)?(?:メモ|備考|ポイント|駐車場|受付時間|御朱印)\s*[:：]\s*(.+)$/);
    if (memoLabel) {
      if (!currentBlock) currentBlock = { name: '', address: '', lat: null, lng: null, memo: '' };
      currentBlock.memo = [currentBlock.memo, memoLabel[1].trim()].filter(Boolean).join(' / ');
      continue;
    }

    // D. 単独の住所行（直前の社寺名ブロックに紐付ける）
    if (currentBlock && !currentBlock.address && looksLikeJapaneseAddress(rawLine)) {
      currentBlock.address = cleanText(rawLine);
      continue;
    }

    // E. 「社寺名（住所）」または「社寺名：住所」または「社寺名 〒住所」の1行形式
    const cleaned = cleanText(rawLine);
    if (!cleaned) continue;

    // 括弧内に住所が入っているパターン: 出雲大社（島根県出雲市...）
    const parenMatch = cleaned.match(/^(.+?)[（(]([^()（）]+)[）)]\s*(.*)$/);
    if (parenMatch && looksLikeJapaneseAddress(parenMatch[2])) {
      flushBlock();
      const rec = normalizeImportedRecord({
        name: parenMatch[1],
        address: parenMatch[2],
        memo: parenMatch[3] || ''
      });
      if (rec) spots.push(rec);
      continue;
    }

    // コロン区切り: 出雲大社：島根県出雲市...
    const colonMatch = cleaned.match(/^([^:：]{2,30})[:：]\s*(.+)$/);
    if (colonMatch && looksLikeJapaneseAddress(colonMatch[2])) {
      flushBlock();
      const rec = normalizeImportedRecord({
        name: colonMatch[1],
        address: colonMatch[2]
      });
      if (rec) spots.push(rec);
      continue;
    }

    // スペース区切りで後ろが住所: 出雲大社 島根県出雲市...
    const prefMatch = cleaned.match(
      /^(.+?)\s+((?:〒\s*\d{3}-?\d{4}\s*)?(?:北海道|青森県|岩手県|宮城県|秋田県|山形県|福島県|茨城県|栃木県|群馬県|埼玉県|千葉県|東京都|神奈川県|新潟県|富山県|石川県|福井県|山梨県|長野県|岐阜県|静岡県|愛知県|三重県|滋賀県|京都府|大阪府|兵庫県|奈良県|和歌山県|鳥取県|島根県|岡山県|広島県|山口県|徳島県|香川県|愛媛県|高知県|福岡県|佐賀県|長崎県|熊本県|大分県|宮崎県|鹿児島県|沖縄県).+)$/
    );
    if (prefMatch) {
      flushBlock();
      const rec = normalizeImportedRecord({
        name: prefMatch[1],
        address: prefMatch[2]
      });
      if (rec) spots.push(rec);
      continue;
    }

    // 社寺名っぽい単独行は新ブロック開始（次の行の住所やURLを吸える）
    if (looksLikeJapaneseAddress(cleaned)) {
      flushBlock();
      const rec = normalizeImportedRecord({ name: '', address: cleaned });
      if (rec) spots.push(rec);
      continue;
    }

    flushBlock();
    currentBlock = { name: cleaned, address: '', lat: null, lng: null, memo: '' };
  }

  flushBlock();

  // 重複除去（同名かつ同住所）
  const deduped = [];
  const seen = new Set();
  for (const s of spots) {
    const key = `${s.name}__${s.address || ''}`;
    if (seen.has(key)) continue;
    seen.add(key);
    deduped.push(s);
  }

  return {
    spots: deduped,
    hasShortMapUrlOnly: hasShortUrl && deduped.length === 0
  };
}

/**
 * 抽出したスポット1件の住所・座標を国土地理院API等で検証・補完する
 */
export async function resolveImportedSpot(rawSpot) {
  let name = String(rawSpot.name || '').trim();
  let address = normalizeJapaneseAddress(rawSpot.address || '');
  let prefecture = rawSpot.prefecture || detectPrefFromAddress(address) || '';
  let lat = isValidJapanCoord(rawSpot.lat, rawSpot.lng) ? Number(rawSpot.lat) : null;
  let lng = isValidJapanCoord(rawSpot.lat, rawSpot.lng) ? Number(rawSpot.lng) : null;
  let verifiedBy = 'input';

  // 1. 住所がある場合は国土地理院APIで正確座標を検証・補完
  if (address) {
    try {
      const geo = await geocodeJapaneseAddress(address, name, prefecture);
      if (geo && isValidJapanCoord(geo.lat, geo.lng)) {
        if (lat === null || lng === null) {
          lat = geo.lat;
          lng = geo.lng;
          verifiedBy = 'gsi';
        } else {
          const dist = calcDistanceMeters(lat, lng, geo.lat, geo.lng);
          // 入力座標と国土地理院の番地座標が600m以上ズレていれば国土地理院を優先
          if (geo.precision === 'banchi' && dist > 600) {
            lat = geo.lat;
            lng = geo.lng;
            verifiedBy = 'gsi_fixed';
          } else {
            verifiedBy = 'verified';
          }
        }
        if (geo.prefecture && ALL_PREFECTURES.includes(geo.prefecture)) {
          prefecture = geo.prefecture;
        }
      }
    } catch {
      // ignore
    }
  }

  // 2. 座標だけあって住所が空の場合は逆ジオコーディングで住所を補完
  if (!address && lat !== null && lng !== null) {
    try {
      const rev = await reverseGeocodeJapaneseAddressFast(lat, lng);
      if (rev) {
        address = normalizeJapaneseAddress(rev);
        prefecture = detectPrefFromAddress(address) || prefecture;
        verifiedBy = 'reverse_geo';
      }
    } catch {
      // ignore
    }
  }

  // 3. 住所も座標も無い（名前だけ）場合は全国社寺検索で上位候補から補完
  if (!address && (lat === null || lng === null) && name.length >= 2) {
    try {
      const cands = await searchShrineCandidatesByName(name, prefecture, null, {
        enableAiFallback: false
      });
      if (Array.isArray(cands) && cands.length > 0) {
        const top = cands[0];
        if (top.address) address = normalizeJapaneseAddress(top.address);
        if (isValidJapanCoord(top.lat, top.lng)) {
          lat = Number(top.lat);
          lng = Number(top.lng);
        }
        prefecture = top.prefecture || detectPrefFromAddress(address) || prefecture;
        verifiedBy = 'search';
      }
    } catch {
      // ignore
    }
  }

  if (!prefecture) {
    prefecture = extractPrefectureFromSpot({ name, address });
  }
  const type = normalizeType(rawSpot.type, name);
  const stableSlug = `${name}_${prefecture}_${address}`
    .replace(/\s+/g, '')
    .slice(0, 48);
  const hash = Array.from(stableSlug).reduce(
    (acc, ch) => ((acc * 31 + ch.charCodeAt(0)) >>> 0),
    7
  );
  const id = `import_${hash.toString(36)}_${Date.now().toString(36).slice(-4)}`;

  return {
    id,
    name: name || address || '地図スポット',
    type,
    denomination: type === 'temple' ? '仏教（寺院）' : '神道（神社）',
    address,
    prefecture: prefecture || '未分類',
    lat,
    lng,
    memo: String(rawSpot.memo || '').trim(),
    verifiedBy,
    hasValidCoord: lat !== null && lng !== null,
    sampleGoshuin: buildDefaultSampleGoshuin(name || '社寺', type)
  };
}
