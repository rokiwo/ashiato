// Gemini API 連携サービス（ブラウザから直接 Google Generative Language API を呼び出し、サーバーレスで動作）
// デフォルトモデルとして最新の「gemini-4-hydrogen（Gemini 4 Hydrogen）」を標準搭載し、
// Google検索グラウンディング＆都道府県別お気に入り神社の最適ルート算出＆過去御朱印写真の自動読み取りにも対応

const STORAGE_KEY_API = 'goshuin_gemini_api_key';
const STORAGE_KEY_MODEL = 'goshuin_gemini_model';
export const DEFAULT_GEMINI_MODEL = 'gemini-4-hydrogen';

// 公式モデル一覧に完全対応
export const AVAILABLE_GEMINI_MODELS = [
  {
    id: 'gemini-4-hydrogen',
    name: 'Gemini 4 Hydrogen（最新・デフォルト推奨）',
    description: '最新のGemini 4高速推論モデル。お気に入り神社の最適巡拝ルート設計・Web検索・写真解読に最適'
  },
  {
    id: 'gemini-3.8-flash',
    name: 'Gemini 3.8 Flash',
    description: '高速マルチモーダルFlashモデル。Web検索による実在御朱印調査・写真解読に対応'
  },
  {
    id: 'gemini-3.6-flash',
    name: 'Gemini 3.6 Flash',
    description: 'バランスの取れた高速マルチモーダルFlashモデル'
  },
  {
    id: 'gemini-3.5-flash-lite',
    name: 'Gemini 3.5 Flash-Lite（超低コスト・軽量）',
    description: '軽量・高速レスポンスでコストを最小限に抑えられるLiteモデル'
  },
  {
    id: 'gemini-3.1-flash-lite',
    name: 'Gemini 3.1 Flash-Lite',
    description: 'テキスト解説やルート作成を軽快にこなす軽量モデル'
  }
];

/**
 * 現在設定されているGemini APIキーを取得
 */
export function getGeminiApiKey() {
  try {
    const saved = typeof localStorage !== 'undefined' ? localStorage.getItem(STORAGE_KEY_API) : '';
    if (saved && saved.trim()) return saved.trim();
  } catch {
    // ignore storage errors
  }
  if (typeof import.meta !== 'undefined' && import.meta.env?.VITE_GEMINI_API_KEY) {
    return String(import.meta.env.VITE_GEMINI_API_KEY).trim();
  }
  return '';
}

/**
 * Gemini APIキーを端末に保存（夫婦同期の競合解決用タイムスタンプも更新）
 */
export function setGeminiApiKey(key) {
  try {
    if (typeof localStorage === 'undefined') return;
    const cleaned = typeof key === 'string' ? key.trim() : '';
    if (!cleaned) {
      localStorage.removeItem(STORAGE_KEY_API);
    } else {
      localStorage.setItem(STORAGE_KEY_API, cleaned);
    }
    localStorage.setItem('goshuin_gemini_api_key_updated_at', new Date().toISOString());
  } catch {
    // ignore storage errors
  }
}

/**
 * 現在選択されているGeminiモデル名を取得（初期値: gemini-4-hydrogen）
 */
export function getGeminiModel() {
  try {
    const saved = typeof localStorage !== 'undefined' ? localStorage.getItem(STORAGE_KEY_MODEL) : '';
    if (saved && saved.trim()) {
      return saved.trim().replace(/^models\//i, '');
    }
  } catch {
    // ignore storage errors
  }
  return DEFAULT_GEMINI_MODEL;
}

/**
 * 使用するGeminiモデル名を端末に保存
 */
export function setGeminiModel(modelId) {
  try {
    if (typeof localStorage === 'undefined') return;
    const cleaned = typeof modelId === 'string' ? modelId.trim().replace(/^models\//i, '') : '';
    localStorage.setItem(STORAGE_KEY_MODEL, cleaned || DEFAULT_GEMINI_MODEL);
    localStorage.setItem('goshuin_settings_updated_at', new Date().toISOString());
  } catch {
    // ignore storage errors
  }
}

/**
 * 指定されたモデルIDでGoogle Generative Language APIへリクエストを送る内部関数
 * - APIキーはURLではなく x-goog-api-key ヘッダーで送信
 * - タイムアウト（45秒）付き
 */
async function requestGeminiEndpoint(modelId, parts, generationConfig, apiKey, tools = null) {
  const cleanModel = String(modelId || DEFAULT_GEMINI_MODEL).replace(/^models\//i, '');
  const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(
    cleanModel
  )}:generateContent`;

  const payload = {
    contents: [
      {
        role: 'user',
        parts
      }
    ]
  };

  if (generationConfig && Object.keys(generationConfig).length > 0) {
    payload.generationConfig = generationConfig;
  }

  if (tools) {
    payload.tools = tools;
  }

  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), 45000);
  try {
    return await fetch(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-goog-api-key': apiKey
      },
      body: JSON.stringify(payload),
      signal: controller.signal
    });
  } finally {
    clearTimeout(timeoutId);
  }
}

function parseJsonSafely(rawText) {
  const cleaned = String(rawText || '')
    .trim()
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();
  try {
    return JSON.parse(cleaned);
  } catch {
    const firstBrace = cleaned.indexOf('{');
    const lastBrace = cleaned.lastIndexOf('}');
    if (firstBrace >= 0 && lastBrace > firstBrace) {
      try {
        return JSON.parse(cleaned.slice(firstBrace, lastBrace + 1));
      } catch {
        // fall through
      }
    }
    throw new Error('AIからの応答データ形式を読み取れませんでした。もう一度お試しください。');
  }
}

/**
 * Gemini API 共通呼び出し関数（JSON構造化出力＆Google検索グラウンディング＆フォールバック対応）
 */
async function callGeminiApi({
  parts,
  responseSchema = null,
  useGoogleSearch = false,
  preferredModel = null,
  returnMeta = false
}) {
  const apiKey = getGeminiApiKey();
  if (!apiKey) {
    throw new Error('API_KEY_MISSING');
  }

  const primaryModel = preferredModel || getGeminiModel();
  const generationConfig = {};

  if (responseSchema && !useGoogleSearch) {
    generationConfig.responseMimeType = 'application/json';
    generationConfig.responseSchema = responseSchema;
  }

  // Gemini 2.5 は廃止済みのため除外し、現行サポートモデルのみでフォールバック
  const candidateModels = [
    primaryModel,
    'gemini-4-hydrogen',
    'gemini-3.8-flash',
    'gemini-3.6-flash',
    'gemini-3.5-flash-lite',
    'gemini-3.1-flash-lite'
  ].filter((m, idx, arr) => Boolean(m) && arr.indexOf(m) === idx);

  let response = null;
  let usedModel = primaryModel;
  let lastErrorText = '';
  let lastStatus = 0;

  const tools = useGoogleSearch ? [{ google_search: {} }] : null;

  for (const modelId of candidateModels) {
    usedModel = modelId;
    try {
      response = await requestGeminiEndpoint(modelId, parts, generationConfig, apiKey, tools);
    } catch (netErr) {
      lastStatus = 0;
      lastErrorText =
        netErr?.name === 'AbortError'
          ? '通信がタイムアウトしました。電波状況をご確認のうえ再試行してください。'
          : netErr?.message || 'ネットワーク通信エラー';
      response = null;
      continue;
    }

    if (response.ok) {
      break;
    }
    if (useGoogleSearch && response.status === 400) {
      try {
        response = await requestGeminiEndpoint(modelId, parts, generationConfig, apiKey, null);
        if (response.ok) break;
      } catch {
        // fall through to error handling
      }
    }

    lastStatus = response.status;
    try {
      const errJson = await response.json();
      lastErrorText = errJson?.error?.message || response.statusText;
    } catch {
      lastErrorText = response.statusText;
    }
    // 404（モデル非対応）、429（一時的なレート上限）、500/503（サーバー混雑）は次モデルへフォールバック
    if (![404, 429, 500, 503].includes(response.status)) {
      break;
    }
  }

  if (!response || !response.ok) {
    throw new Error(`Gemini APIエラー (${lastStatus || '通信失敗'}): ${lastErrorText}`);
  }

  const data = await response.json();
  const candidate = data?.candidates?.[0];
  // 思考モデルが返す thought: true パートを除外して本文のみを連結
  const text =
    (candidate?.content?.parts || [])
      .filter((p) => p && !p.thought && typeof p.text === 'string')
      .map((p) => p.text)
      .join('\n')
      .trim() || '';
  if (!text) {
    throw new Error('AIからの応答テキストが空でした。');
  }

  const groundingChunks = candidate?.groundingMetadata?.groundingChunks || [];
  const webSources = groundingChunks
    .map((c) => c.web)
    .filter((w) => w && w.uri)
    .map((w) => ({
      title: w.title || '参照Webサイト',
      uri: w.uri
    }));

  let result;
  if (responseSchema && !useGoogleSearch) {
    result = parseJsonSafely(text);
  } else if (useGoogleSearch) {
    result = { text, webSources };
  } else {
    result = text;
  }

  return returnMeta ? { data: result, usedModel } : result;
}

/**
 * 機能1: 寺社のAI深掘り解説＋Web上の実在御朱印レポート（ホトカミ・Instagram・公式情報）を検索・生成
 */
export async function generateSpotAiGuide(spot) {
  const safeAddress = spot?.address || '日本';
  const hasCoords = Number.isFinite(Number(spot?.lat)) && Number.isFinite(Number(spot?.lng));
  const coordNote = hasCoords ? `（緯度:${spot.lat}, 経度:${spot.lng}）` : '';

  const prompt = `
あなたは日本の神社仏閣と御朱印文化に精通した専門リサーチャーです。
以下の「所在地が一致する特定の1寺社」について、ホトカミ（hotokami.jp）・Instagram・公式サイト等の授与実績に基づきJSON形式で作成してください。
※全国に同名の神社・寺院がある場合は、必ず所在地「${safeAddress}」${coordNote}の寺社だけに限定し、他県・他地域の同名神社の御朱印情報を絶対に混ぜないでください。

【対象寺社】
- 名称: ${spot?.name || '名称不明'}
- 種別: ${spot?.type === 'shrine' ? '神社' : '寺院'}
- 宗派・系統: ${spot?.denomination || '不明'}
- 所在地: ${safeAddress}
${hasCoords ? `- 緯度経度: ${spot.lat}, ${spot.lng}` : ''}

【重要】
- realGoshuinList には、この所在地の寺社で実際に授与されている（ホトカミ等で確認されている）御朱印の種類、デザイン特徴、初穂料目安、授与形態（直書き／書き置き等）を2〜3件挙げてください。
- もし無人社等で御朱印の有無が不確定な場合は、本務社（兼務社）で授与されるケースや事前確認方法を明記してください。
`;

  const schema = {
    type: 'OBJECT',
    properties: {
      deityOrBuddha: {
        type: 'STRING',
        description: '主祭神または御本尊の名前と分かりやすい説明'
      },
      blessings: {
        type: 'ARRAY',
        items: { type: 'STRING' },
        description: '代表的なご利益（3〜4個、例：縁結び、厄除け、海上安全など）'
      },
      historyAndHighlights: {
        type: 'STRING',
        description: '由緒・歴史的背景・境内の見どころ（150〜250文字程度）'
      },
      goshuinAdvice: {
        type: 'STRING',
        description: '社務所・寺務所の受付時間目安や拝受する際のアドバイス（100〜160文字程度）'
      },
      recommendedCalligraphy: {
        type: 'STRING',
        description: 'この寺社の御朱印に実際に書かれる代表的な揮毫（墨書）文字'
      },
      realGoshuinList: {
        type: 'ARRAY',
        items: {
          type: 'OBJECT',
          properties: {
            name: {
              type: 'STRING',
              description: '御朱印の名称（例：通常御朱印「生田神社」、季節限定切り絵御朱印など）'
            },
            visualDetail: {
              type: 'STRING',
              description: 'インスタやWebで投稿されている実物の見た目・朱印のモチーフ・紙の特徴'
            },
            feeAndStyle: {
              type: 'STRING',
              description: '初穂料・納経料の目安と授与スタイル（直書き・書き置きなど）'
            }
          },
          required: ['name', 'visualDetail', 'feeAndStyle']
        }
      }
    },
    required: [
      'deityOrBuddha',
      'blessings',
      'historyAndHighlights',
      'goshuinAdvice',
      'recommendedCalligraphy',
      'realGoshuinList'
    ]
  };

  const structuredGuide = await callGeminiApi({
    parts: [{ text: prompt }],
    responseSchema: schema
  });

  try {
    const searchPrompt = `site:hotokami.jp または公式情報をもとに、「${spot?.name || ''}」（所在地: ${safeAddress}）の御朱印授与実績（確実に御朱印があるか・直書き/書置き・最新の限定御朱印・初穂料・受付時間）を、他県の同名社寺と絶対に混同しないよう注意して簡潔にまとめてください。`;
    const grounded = await callGeminiApi({
      parts: [{ text: searchPrompt }],
      useGoogleSearch: true
    });
    structuredGuide.webSearchSummary = grounded.text;
    structuredGuide.webSources = grounded.webSources || [];
  } catch {
    structuredGuide.webSources = [];
  }

  return structuredGuide;
}

/**
 * 機能2: 撮影した御朱印写真（Base64）をGemini Visionでマルチモーダル解析し、
 * 墨書（達筆な文字）の解読・朱印の意味・ご利益を鑑定する
 */
export async function analyzeGoshuinPhotoWithAi(spot, photoDataUrl) {
  if (typeof photoDataUrl !== 'string') {
    throw new Error('画像データが選択されていません。');
  }
  const matches = photoDataUrl.match(/^data:([^;]+);base64,([\s\S]+)$/);
  if (!matches) {
    throw new Error('画像データの形式が不正です。');
  }
  const mimeType = matches[1].trim();
  const base64Data = matches[2].replace(/\s+/g, '');

  const prompt = `
あなたは書道・古文書・神社仏閣の御朱印鑑定の専門家です。
添付された御朱印の写真（参拝先候補: ${spot?.name || '不明な寺社'}）を注意深く観察し、以下の項目をJSONで解読・解説してください。

1. calligraphyReading: 中央や左右に墨で書かれている主な文字（墨書・揮毫）の解読（奉拝・寺社名・御本尊名・日付など）
2. sealReading: 押されている赤い朱印やスタンプ・梵字・モチーフの特徴と読み取れる文字
3. meaningAndBlessing: 書かれている言葉や御本尊の意味・ご利益の分かりやすい解説
4. artisticImpression: 筆致（力強い、流麗、繊細など）や全体のデザインの魅力についての感想コメント
5. summaryForMemo: 御朱印帳のひとことメモにそのまま使える60文字以内の要約
`;

  const schema = {
    type: 'OBJECT',
    properties: {
      calligraphyReading: {
        type: 'STRING',
        description: '墨書（黒い文字）で書かれている内容の解読結果'
      },
      sealReading: {
        type: 'STRING',
        description: '朱印（赤い印章・スタンプ・モチーフ）の読み取り結果'
      },
      meaningAndBlessing: {
        type: 'STRING',
        description: '揮毫された言葉や御神徳・御本尊の意味とご利益の解説'
      },
      artisticImpression: {
        type: 'STRING',
        description: '書風や印の配置など芸術的な魅力のコメント'
      },
      summaryForMemo: {
        type: 'STRING',
        description: '参拝メモ用の60文字以内の要約文'
      }
    },
    required: [
      'calligraphyReading',
      'sealReading',
      'meaningAndBlessing',
      'artisticImpression',
      'summaryForMemo'
    ]
  };

  return await callGeminiApi({
    parts: [
      { text: prompt },
      {
        inlineData: {
          mimeType,
          data: base64Data
        }
      }
    ],
    responseSchema: schema
  });
}

/**
 * 機能3: 過去にいただいた御朱印の写真から「寺社名・参拝日・場所（都道府県市区町村）・種別（神社/寺院）・メモ」をAIで自動読み取りする関数
 */
export async function extractPastGoshuinFromPhoto(photoDataUrl) {
  if (typeof photoDataUrl !== 'string') {
    throw new Error('画像データが選択されていません。');
  }
  const matches = photoDataUrl.match(/^data:([^;]+);base64,([\s\S]+)$/);
  if (!matches) {
    throw new Error('画像データの形式が不正です。');
  }
  const mimeType = matches[1].trim();
  const base64Data = matches[2].replace(/\s+/g, '');

  const prompt = `
あなたは日本の御朱印の鑑定・読み取りの専門家です。
添付された御朱印の写真から、以下の情報を読み取ってJSONで返してください。

- spotName: 神社または寺院の名前（朱印や墨書から特定できる正式名称。不明な場合は書かれている主要な文字）
- spotType: 神社なら "shrine"、寺院なら "temple"
- visitedDateISO: 写真内に書かれている参拝日付を西暦の "YYYY-MM-DD" 形式に変換したもの（例：令和六年五月三日 → "2024-05-03"、平成三十年十月一日 → "2018-10-01"）。年や日が読み取れない場合は空文字 ""
- visitedDateText: 写真に書かれている日付の和暦または日本語表記（例：「2024年5月3日（令和6年5月3日）」）
- estimatedAddress: その寺社がある都道府県・市区町村（分かる範囲で、例：「京都府京都市伏見区」）
- memoSummary: 墨書されている文字とご利益の簡潔な説明（50文字程度）
`;

  const schema = {
    type: 'OBJECT',
    properties: {
      spotName: { type: 'STRING' },
      spotType: { type: 'STRING', enum: ['shrine', 'temple'] },
      visitedDateISO: { type: 'STRING' },
      visitedDateText: { type: 'STRING' },
      estimatedAddress: { type: 'STRING' },
      memoSummary: { type: 'STRING' }
    },
    required: [
      'spotName',
      'spotType',
      'visitedDateISO',
      'visitedDateText',
      'estimatedAddress',
      'memoSummary'
    ]
  };

  return await callGeminiApi({
    parts: [
      { text: prompt },
      {
        inlineData: {
          mimeType,
          data: base64Data
        }
      }
    ],
    responseSchema: schema
  });
}

/**
 * 機能4: 現在地周辺の寺社リストから「AI御朱印めぐりモデルコース」を自動作成する
 */
export async function generateAiPilgrimageRoute({
  userLocation,
  spots = [],
  visitMap = {},
  transportMode = 'walk_train',
  durationHours = 3
}) {
  if (!Array.isArray(spots) || spots.length === 0) {
    throw new Error('周辺の社寺リストがまだ取得できていません。マップタブで周辺の社寺を読み込んでからお試しください。');
  }

  const safeLat = Number.isFinite(Number(userLocation?.lat)) ? Number(userLocation.lat) : 34.6494;
  const safeLng = Number.isFinite(Number(userLocation?.lng)) ? Number(userLocation.lng) : 134.9961;

  // 御朱印有力（hasGoshuin=true）を最優先しつつ、現在地から近い順に18件を厳選
  const sortedByDist = [...spots].sort((a, b) => {
    const aHas = a.hasGoshuin ? 0 : 1;
    const bHas = b.hasGoshuin ? 0 : 1;
    if (aHas !== bHas) return aHas - bHas;
    const da = Number.isFinite(a.distanceKm) ? a.distanceKm : 9999;
    const db = Number.isFinite(b.distanceKm) ? b.distanceKm : 9999;
    return da - db;
  });

  const candidateSpots = sortedByDist.slice(0, 18).map((s) => ({
    id: s.id,
    name: s.name,
    address: s.address || '',
    lat: s.lat,
    lng: s.lng,
    type: s.type === 'shrine' ? '神社' : '寺院',
    denomination: s.denomination,
    hasGoshuinLikely: Boolean(s.hasGoshuin),
    distanceKm: s.distanceKm,
    visited: Boolean(visitMap[s.id]?.visited)
  }));

  const modeLabel =
    transportMode === 'walk'
      ? '徒歩メインでお散歩'
      : transportMode === 'car'
      ? '車・ドライブで広域巡拝'
      : '電車・バス＋徒歩で快適巡拝';

  const prompt = `
あなたは御朱印めぐりの旅プランナーです。
現在地（緯度:${safeLat}, 経度:${safeLng}）の周辺にある以下の神社仏閣リストから、
「${modeLabel}」「所要時間：約${durationHours}時間」で楽しく回れる最適な御朱印めぐりコース（3〜5箇所）を提案してください。
【必須ルール】
- ホトカミ（hotokami.jp）や公式情報で御朱印の授与実績が確実にある有名な神社・寺院（hasGoshuinLikely: true 等）だけを厳選し、御朱印のない小さな無人祠は選ばないでください。
- 未参拝のスポットを優先しつつ、緯度・経度をもとに地理的に無理のない順番で組んでください。

【候補スポット一覧】
${JSON.stringify(candidateSpots, null, 2)}
`;

  const schema = {
    type: 'OBJECT',
    properties: {
      courseTitle: {
        type: 'STRING',
        description: 'ワクワクするような御朱印めぐりコースのタイトル'
      },
      concept: {
        type: 'STRING',
        description: 'このコースの魅力・テーマ（100文字程度）'
      },
      totalEstimatedTime: {
        type: 'STRING',
        description: '全体の所要時間目安（例：約2時間45分）'
      },
      steps: {
        type: 'ARRAY',
        items: {
          type: 'OBJECT',
          properties: {
            order: { type: 'INTEGER' },
            spotId: {
              type: 'STRING',
              description: '候補スポット一覧の id と完全一致する文字列'
            },
            spotName: { type: 'STRING' },
            stayMinutes: { type: 'INTEGER', description: '滞在目安分数' },
            travelNote: {
              type: 'STRING',
              description: '前の地点からの移動手段・所要時間の目安'
            },
            highlightTip: {
              type: 'STRING',
              description: 'この寺社での参拝ポイントや御朱印の楽しみ方'
            }
          },
          required: ['order', 'spotId', 'spotName', 'stayMinutes', 'travelNote', 'highlightTip']
        }
      },
      closingAdvice: {
        type: 'STRING',
        description: '社務所の受付時間（通常9:00〜16:30頃）や小銭の準備など参拝のワンポイントアドバイス'
      }
    },
    required: ['courseTitle', 'concept', 'totalEstimatedTime', 'steps', 'closingAdvice']
  };

  const { data: routeResult, usedModel } = await callGeminiApi({
    parts: [{ text: prompt }],
    responseSchema: schema,
    returnMeta: true
  });

  return {
    ...routeResult,
    transportMode,
    modelUsed: usedModel
  };
}

/**
 * 機能5: 選択した都道府県のお気に入り神社・お寺リストを「Gemini 4 Hydrogen (gemini-4-hydrogen)」APIで解析し、
 * 最短かつ無理のない最適な参拝順序（巡拝ルート・タイムスケジュール）を自動作成する
 */
export async function generateFavoritePrefectureRoute({
  prefecture,
  favoriteSpots = [],
  userLocation = null,
  visitMap = {},
  transportMode = 'car',
  startTime = '09:00',
  startPointNote = ''
}) {
  if (!favoriteSpots || favoriteSpots.length === 0) {
    throw new Error('お気に入り神社が選択されていません。');
  }

  const spotsPayload = favoriteSpots.map((s, idx) => ({
    id: s.spotId || s.id || `fav-${idx}`,
    name: s.name,
    type: s.type === 'temple' ? '寺院' : '神社',
    address: s.address || prefecture,
    lat: s.lat,
    lng: s.lng,
    memo: s.memo || '',
    visited: Boolean(visitMap[s.spotId || s.id]?.visited)
  }));

  const modeLabel =
    transportMode === 'walk'
      ? '徒歩メイン'
      : transportMode === 'car'
      ? '車・レンタカー（駐車場・幹線道路を考慮）'
      : '電車・バス＋徒歩（最寄り駅・バス路線を考慮）';

  const startContext = startPointNote.trim()
    ? `出発地点: 「${startPointNote.trim()}」`
    : userLocation && !userLocation.isFallback
    ? `参考現在地（緯度:${userLocation.lat}, 経度:${userLocation.lng}）または${prefecture}の主要駅・ICからスタート`
    : `${prefecture}の主要駅・ICまたは最初の神社に最もアクセスしやすい地点からスタート`;

  const prompt = `
あなたは日本の地理・交通網・神社仏閣めぐりに精通した「Gemini 4 Hydrogen 最適巡拝ルートプランナー」です。
ユーザーが「${prefecture}」でお気に入り登録した以下の神社・お寺（全${spotsPayload.length}箇所）を、**すべて漏らさず、最も効率よく回れる最適な順番**に並び替えて巡拝ルートを作成してください。

【条件】
- 対象都道府県: ${prefecture}
- 移動手段: ${modeLabel}
- 出発時刻の目安: ${startTime}頃
- ${startContext}
- すべての候補スポット（全${spotsPayload.length}件）を steps に含め、緯度・経度および実際の道路・鉄道路線に基づき、一筆書きで無駄な往復がない最適順序（order: 1〜${spotsPayload.length}）を計算してください。
- 各スポットの memo 欄に受付時間・休業日・駐車場・限定御朱印などの記載がある場合は必ずスケジュールやアドバイスに反映してください。
- 社務所・授与所の受付時間（原則9:00〜16:30頃、山間部や兼務社は早め）も考慮した到着・出発目安時刻（arrivalTime / departureTime）を入れてください。

【お気に入り登録スポット一覧】
${JSON.stringify(spotsPayload, null, 2)}
`;

  const schema = {
    type: 'OBJECT',
    properties: {
      courseTitle: {
        type: 'STRING',
        description: '都道府県名を含んだ魅力的な巡拝ルートタイトル'
      },
      concept: {
        type: 'STRING',
        description: 'なぜこの順番が最適なのか（地理的・時間的な根拠とルートの特徴、100〜160文字程度）'
      },
      totalEstimatedTime: {
        type: 'STRING',
        description: '全体の所要時間目安（例：約4時間30分）'
      },
      totalDistanceEstimate: {
        type: 'STRING',
        description: '総移動距離の目安（例：総移動 約28km）'
      },
      steps: {
        type: 'ARRAY',
        items: {
          type: 'OBJECT',
          properties: {
            order: { type: 'INTEGER', description: '参拝順序（1からの連番）' },
            spotId: {
              type: 'STRING',
              description: 'お気に入り登録スポット一覧の id と完全一致する文字列'
            },
            spotName: { type: 'STRING' },
            arrivalTime: {
              type: 'STRING',
              description: '到着目安時刻（例: 09:30）'
            },
            departureTime: {
              type: 'STRING',
              description: '出発目安時刻（例: 10:10）'
            },
            stayMinutes: { type: 'INTEGER', description: '参拝・御朱印拝受の滞在目安分数' },
            travelNote: {
              type: 'STRING',
              description: '前の地点（または出発地）からの移動手段・ルート・所要時間の目安'
            },
            routeReason: {
              type: 'STRING',
              description: 'この順番で回る理由やアクセス上のポイント'
            },
            highlightTip: {
              type: 'STRING',
              description: 'この寺社の見どころ・御朱印拝受のアドバイス'
            }
          },
          required: [
            'order',
            'spotId',
            'spotName',
            'arrivalTime',
            'departureTime',
            'stayMinutes',
            'travelNote',
            'routeReason',
            'highlightTip'
          ]
        }
      },
      closingAdvice: {
        type: 'STRING',
        description: 'ランチ休憩のおすすめタイミングや社務所受付時間・駐車場などの総合アドバイス'
      }
    },
    required: [
      'courseTitle',
      'concept',
      'totalEstimatedTime',
      'totalDistanceEstimate',
      'steps',
      'closingAdvice'
    ]
  };

  // ユーザーがAI設定で選択したモデルを優先して呼び出す
  const { data: result, usedModel } = await callGeminiApi({
    parts: [{ text: prompt }],
    responseSchema: schema,
    returnMeta: true
  });

  return {
    ...result,
    prefecture,
    transportMode,
    modelUsed: usedModel
  };
}

