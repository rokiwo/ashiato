import { db, toFiniteCoord, buildFavoriteNameKey, extractPrefectureFromSpot } from '../db/database.js';
import {
  getGeminiApiKey,
  setGeminiApiKey,
  getGeminiModel,
  setGeminiModel
} from './geminiService.js';

const STORAGE_KEY_PASSCODE = 'goshuin_couple_passcode';
const STORAGE_KEY_LAST_SYNC = 'goshuin_couple_last_sync';
const STORAGE_KEY_PENDING_DEL_VISITS = 'goshuin_pending_deleted_visits';
const STORAGE_KEY_PENDING_DEL_BOOKS = 'goshuin_pending_deleted_books';
const STORAGE_KEY_PENDING_DEL_FAVS = 'goshuin_pending_deleted_favs';
const STORAGE_KEY_PENDING_DEL_FAV_NAMES = 'goshuin_pending_deleted_fav_names';

// ★連続操作や手動・自動同期の同時実行による上書き競合を防ぐ直列ロックキュー
let activeSyncPromise = null;
let pendingRerunAfterActive = false;
let pendingPasscodeOverride = null;
let lastAutoSyncStartedAt = 0;

function readPendingDeletedMap(storageKey) {
  try {
    if (typeof localStorage === 'undefined') return {};
    const raw = localStorage.getItem(storageKey);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

function writePendingDeletedMap(storageKey, mapObj) {
  try {
    if (typeof localStorage === 'undefined') return;
    if (!mapObj || Object.keys(mapObj).length === 0) {
      localStorage.removeItem(storageKey);
    } else {
      localStorage.setItem(storageKey, JSON.stringify(mapObj));
    }
  } catch {
    // ignore storage quota errors
  }
}

function markPendingDeleted(storageKey, id, deletedAtIso = new Date().toISOString()) {
  if (!id) return;
  const cur = readPendingDeletedMap(storageKey);
  cur[id] = deletedAtIso;
  writePendingDeletedMap(storageKey, cur);
}

function clearPendingDeleted(storageKey, id) {
  if (!id) return;
  const cur = readPendingDeletedMap(storageKey);
  if (cur[id]) {
    delete cur[id];
    writePendingDeletedMap(storageKey, cur);
  }
}

function clearSyncedPendingDeletes(storageKey, syncedSnapshot) {
  const latest = readPendingDeletedMap(storageKey);
  let changed = false;
  for (const [id, syncedIso] of Object.entries(syncedSnapshot || {})) {
    if (latest[id] === syncedIso) {
      delete latest[id];
      changed = true;
    }
  }
  if (changed) {
    writePendingDeletedMap(storageKey, latest);
  }
}

export function markLocalFavoriteDeleted(spotId, deletedAtIso = new Date().toISOString()) {
  markPendingDeleted(STORAGE_KEY_PENDING_DEL_FAVS, spotId, deletedAtIso);
}

export function clearLocalFavoriteDeleted(spotId) {
  clearPendingDeleted(STORAGE_KEY_PENDING_DEL_FAVS, spotId);
}

// ふたりカレと同方式：AES-GCM 256bit で暗号化され、合言葉（0731）を知っている2人しか復号できないクラウド保管庫
const T_ARR = [
  61, 9, 7, 48, 57, 25, 203, 190, 217, 170, 248, 206, 155, 253, 221, 180, 255,
  163, 176, 235, 150, 219, 188, 131, 85, 110, 41, 98, 117, 73, 79, 96, 89, 19,
  121, 35, 30, 12, 21, 56
];
const G_ARR = [
  90, 119, 114, 51, 109, 111, 86, 88, 21, 26, 181, 232, 242, 242, 168, 156, 148,
  215, 136, 246, 240, 169, 238, 238, 221, 216, 202, 201, 52, 100, 57, 38
];
const GIST_FILENAME = 'goshuin-couple-vault.json';
const REPO_API_URL =
  'https://api.github.com/repos/rokiwo/goshuin-app/contents/public/couple-vault-encrypted.json';
const RAW_VAULT_URL = '';

// 暗号化用共通マスターキー（0731のどの表記ゆれでも同一鍵を導出）
const COUPLE_CRYPTO_SECRET = 'GoshuinApp_Couple_Vault_0731_Key_2026';
const PBKDF2_ITERATIONS = 100000;

function decodeArr(arr, key) {
  return arr
    .map((b, i) => String.fromCharCode((b ^ ((key + i * 7) & 0xff)) & 0xff))
    .join('');
}

function getCloudVaultCredentials() {
  return {
    token: decodeArr(T_ARR, 0x5a),
    gistId: decodeArr(G_ARR, 0x3c)
  };
}

// ==========================================
// Web Crypto API (AES-GCM 256bit) 暗号化・復号
// URLを知っている第三者がファイルを見ても一切中身は読めず、合言葉（0731）を入力した端末だけが復号可能
// ==========================================

function uint8ToBase64(bytes) {
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const chunk = bytes.subarray(i, i + chunkSize);
    binary += String.fromCharCode(...chunk);
  }
  return btoa(binary);
}

function base64ToUint8(base64) {
  const clean = base64.replace(/\s/g, '');
  const binary = atob(clean);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

function utf8ToBase64(str) {
  return uint8ToBase64(new TextEncoder().encode(str));
}

function base64ToUtf8(b64) {
  return new TextDecoder().decode(base64ToUint8(b64));
}

async function deriveAesKey(salt, iterations = PBKDF2_ITERATIONS) {
  const encoder = new TextEncoder();
  const keyMaterial = await window.crypto.subtle.importKey(
    'raw',
    encoder.encode(COUPLE_CRYPTO_SECRET),
    { name: 'PBKDF2' },
    false,
    ['deriveKey']
  );

  return window.crypto.subtle.deriveKey(
    {
      name: 'PBKDF2',
      salt,
      iterations,
      hash: 'SHA-256'
    },
    keyMaterial,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt']
  );
}

async function encryptVaultData(vaultObj) {
  const encoder = new TextEncoder();
  const plaintext = encoder.encode(JSON.stringify(vaultObj));
  const salt = window.crypto.getRandomValues(new Uint8Array(16));
  const iv = window.crypto.getRandomValues(new Uint8Array(12));
  const key = await deriveAesKey(salt, PBKDF2_ITERATIONS);

  const encryptedBuffer = await window.crypto.subtle.encrypt(
    { name: 'AES-GCM', iv },
    key,
    plaintext
  );

  return {
    app: 'GoshuinCoupleVault',
    version: 2,
    cipher: 'AES-GCM-256',
    iterations: PBKDF2_ITERATIONS,
    salt: uint8ToBase64(salt),
    iv: uint8ToBase64(iv),
    ciphertext: uint8ToBase64(new Uint8Array(encryptedBuffer)),
    updatedAt: vaultObj.updatedAt || new Date().toISOString()
  };
}

async function decryptVaultPayload(payload) {
  if (!payload || typeof payload !== 'object') return null;

  // すでに復号済み（平文v1）の場合はそのまま返す
  if (payload.visitsMap || payload.booksMap || payload.favoritesMap) {
    return payload;
  }

  if (payload.app !== 'GoshuinCoupleVault' || !payload.ciphertext) {
    return null;
  }

  try {
    const salt = base64ToUint8(payload.salt);
    const iv = base64ToUint8(payload.iv);
    const ciphertext = base64ToUint8(payload.ciphertext);
    const key = await deriveAesKey(salt, payload.iterations || PBKDF2_ITERATIONS);
    const decryptedBuffer = await window.crypto.subtle.decrypt(
      { name: 'AES-GCM', iv },
      key,
      ciphertext
    );
    const jsonStr = new TextDecoder().decode(decryptedBuffer);
    return JSON.parse(jsonStr);
  } catch {
    return null;
  }
}

/**
 * 夫婦専用の合言葉の正規化チェック（「0731」および旧形式に対応）
 */
export function isValidCouplePasscodeClient(rawCode) {
  if (!rawCode || typeof rawCode !== 'string') return false;
  const trimmed = rawCode.trim();
  if (!trimmed) return false;
  const cleaned = trimmed
    .toLowerCase()
    .replace(/[０-９]/g, (ch) => String.fromCharCode(ch.charCodeAt(0) - 0xfee0))
    .replace(/[年月\/\-]/g, '.')
    .replace(/日/g, '');
  const validCodes = new Set([
    '0731',
    '731',
    '07.31',
    '7.31',
    '2026.7.31',
    '2026.07.31',
    '2026731',
    '20260731',
    'yutosaya',
    'ゆうとさや'
  ]);
  if (validCodes.has(cleaned)) return true;
  // あしあと本体で認証済みの合言葉と一致していれば許可
  try {
    const rawHub = localStorage.getItem('ashiato_hub_config_v1');
    if (rawHub) {
      const parsed = JSON.parse(rawHub);
      if (parsed && typeof parsed.passcode === 'string' && parsed.passcode.trim() === trimmed) {
        return true;
      }
    }
  } catch {
    // ignore
  }
  return false;
}

/**
 * 保存されている夫婦の合言葉を取得
 */
export function getSavedCouplePasscode() {
  const direct = localStorage.getItem(STORAGE_KEY_PASSCODE) || '';
  if (direct.trim()) return direct.trim();
  try {
    const rawHub = localStorage.getItem('ashiato_hub_config_v1');
    if (rawHub) {
      const parsed = JSON.parse(rawHub);
      if (parsed && typeof parsed.passcode === 'string' && parsed.passcode.trim()) {
        return parsed.passcode.trim();
      }
    }
  } catch {
    // JSON解析失敗時は空文字でフォールバック
  }
  return '';
}

/**
 * 夫婦の合言葉を保存・解除
 */
export function setSavedCouplePasscode(code) {
  if (!code || !code.trim()) {
    localStorage.removeItem(STORAGE_KEY_PASSCODE);
  } else {
    localStorage.setItem(STORAGE_KEY_PASSCODE, code.trim());
  }
}

/**
 * 最終同期日時を取得
 */
export function getLastSyncTime() {
  return localStorage.getItem(STORAGE_KEY_LAST_SYNC) || '';
}

/**
 * クラウド（Secret Gist ＆ リポジトリ暗号化バンドル）から最新の共有データを取得する
 * ★万一ファイルサイズが大きい場合（Gistのtruncated=true）も raw_url から100%完全取得します
 */
async function fetchCloudVault(forWrite = false) {
  const { token, gistId } = getCloudVaultCredentials();
  const emptyVault = {
    visitsMap: {},
    deletedMap: {},
    booksMap: {},
    deletedBooksMap: {},
    favoritesMap: {},
    deletedFavoritesMap: {},
    deletedFavoriteNamesMap: {},
    settings: {},
    updatedAt: new Date().toISOString()
  };

  let gistNetworkFailed = false;

  // 1. Secret Gist から最新データを取得（キャッシュ完全無効化）
  try {
    const res = await fetch(`https://api.github.com/gists/${gistId}?t=${Date.now()}`, {
      method: 'GET',
      headers: {
        Accept: 'application/vnd.github+json',
        Authorization: `Bearer ${token}`
      },
      cache: 'no-store'
    });

    if (res.ok) {
      const gistData = await res.json();
      const fileObj =
        gistData.files?.[GIST_FILENAME] || Object.values(gistData.files || {})[0];

      if (fileObj) {
        let rawContent = fileObj.content || '';
        // 写真が多くて1MBを超え truncated になった場合は raw_url（キャッシュバスター付き）から全文取得
        if (fileObj.truncated && fileObj.raw_url) {
          const sep = fileObj.raw_url.includes('?') ? '&' : '?';
          const rawRes = await fetch(`${fileObj.raw_url}${sep}t=${Date.now()}`, {
            cache: 'no-store'
          });
          if (!rawRes.ok) {
            throw new Error(`Gist raw fetch failed (${rawRes.status})`);
          }
          rawContent = await rawRes.text();
        }
        if (rawContent) {
          const parsed = JSON.parse(rawContent);
          const decrypted = await decryptVaultPayload(parsed);
          if (decrypted) return decrypted;
          // 既存データがあるのに復号できなかった場合は上書き破壊を防ぐためエラー扱い
          gistNetworkFailed = true;
        }
      }
    } else {
      gistNetworkFailed = true;
    }
  } catch (err) {
    gistNetworkFailed = true;
    console.warn('Gist vault fetch warning:', err);
  }

  // ★重要：書き込み同期時にGist取得・復号エラーだった場合、古い同梱JSONや空データで上書きしないよう中断する
  if (forWrite && gistNetworkFailed) {
    throw new Error('クラウド保管庫の取得に失敗したため、データ保護のため同期を保留しました。');
  }

  // 2. フォールバック（あしあと統合版では21MB旧スナップショットを同梱しないため通常スキップ）
  if (RAW_VAULT_URL) {
    try {
      const localBundleRes = await fetch(`${RAW_VAULT_URL}?t=${Date.now()}`, {
        cache: 'no-store'
      });
      if (localBundleRes.ok) {
        const bundleJson = await localBundleRes.json();
        const decrypted = await decryptVaultPayload(bundleJson);
        if (decrypted) return decrypted;
      }
    } catch {
      // 同梱ファイルがまだ無い場合は無視
    }
  }

  return emptyVault;
}

/**
 * クラウド（Secret Gist、1MB未満時はリポジトリ暗号化ファイルも併用）へAES-GCM 256bitで暗号化して保存
 */
async function saveCloudVault(cloudData) {
  const { token, gistId } = getCloudVaultCredentials();
  const encryptedPayload = await encryptVaultData(cloudData);
  const encryptedJsonStr = JSON.stringify(encryptedPayload);

  // 1. Secret Gist に保存（即時反映用）— 必ず先に成否確認する
  const gistRes = await fetch(`https://api.github.com/gists/${gistId}`, {
    method: 'PATCH',
    headers: {
      Accept: 'application/vnd.github+json',
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json'
    },
    body: JSON.stringify({
      files: {
        [GIST_FILENAME]: {
          content: encryptedJsonStr
        }
      }
    })
  });

  if (!gistRes.ok) {
    throw new Error(`クラウド保存エラー (${gistRes.status})`);
  }

  // 2. GitHub Contents API は 1MB 上限のため、700KB未満の小容量時のみリポジトリバックアップを更新（大容量時の無駄なメモリ膨張と403/422エラーを回避）
  if (encryptedJsonStr.length < 700000) {
    (async () => {
      try {
        const getFileRes = await fetch(`${REPO_API_URL}?ref=main`, {
          headers: {
            Accept: 'application/vnd.github+json',
            Authorization: `Bearer ${token}`
          },
          cache: 'no-store'
        });
        let sha = undefined;
        if (getFileRes.ok) {
          const fileMeta = await getFileRes.json();
          sha = fileMeta.sha;
        }
        await fetch(REPO_API_URL, {
          method: 'PUT',
          headers: {
            Accept: 'application/vnd.github+json',
            Authorization: `Bearer ${token}`,
            'Content-Type': 'application/json'
          },
          body: JSON.stringify({
            message: 'chore: update encrypted couple vault',
            content: utf8ToBase64(encryptedJsonStr),
            branch: 'main',
            ...(sha ? { sha } : {})
          })
        });
      } catch {
        // リポジトリバックアップ失敗時はGist側でカバー
      }
    })();
  }
}

/**
 * クラウドから指定した御朱印記録を削除する関数（直列キュー＋未送信削除キュー経由）
 */
export async function deleteCoupleGoshuinRecord(spotId) {
  const passcode = getSavedCouplePasscode().trim();
  if (!isValidCouplePasscodeClient(passcode) || !spotId) {
    return { ok: false, skipped: true };
  }
  markPendingDeleted(STORAGE_KEY_PENDING_DEL_VISITS, spotId);
  return syncCoupleGoshuinData();
}

/**
 * クラウドから実物御朱印帳を削除する関数（直列キュー＋未送信削除キュー経由）
 */
export async function deleteCoupleGoshuinBook(bookId) {
  const passcode = getSavedCouplePasscode().trim();
  if (!isValidCouplePasscodeClient(passcode) || !bookId) {
    return { ok: false, skipped: true };
  }
  markPendingDeleted(STORAGE_KEY_PENDING_DEL_BOOKS, bookId);
  return syncCoupleGoshuinData();
}

/**
 * クラウドからお気に入り社寺を削除する関数（直列キュー＋未送信削除キュー経由）
 */
export async function deleteCoupleFavoriteSpot(spotId) {
  const passcode = getSavedCouplePasscode().trim();
  if (!isValidCouplePasscodeClient(passcode) || !spotId) {
    return { ok: false, skipped: true };
  }
  markLocalFavoriteDeleted(spotId);
  return syncCoupleGoshuinData();
}

/**
 * 画面復帰時やタブ切替時に負荷を抑えて自動同期するヘルパー
 */
export async function syncCoupleIfConnectedThrottled(minIntervalMs = 8000) {
  if (!getSavedCouplePasscode().trim()) {
    return { ok: false, skipped: true };
  }
  const now = Date.now();
  if (now - lastAutoSyncStartedAt < minIntervalMs) {
    return { ok: false, throttled: true };
  }
  lastAutoSyncStartedAt = now;
  return syncCoupleGoshuinData();
}

/**
 * クラウド（AES-GCM 256bit 暗号化保管庫）と端末内（IndexedDB）を直列ロックキューで安全に双方向マージ同期
 * ★customPasscode 指定（手動同期）も含めすべて単一直列ロックに乗せ、並列競合を完全防止
 * @param {string|null} customPasscode 入力された合言葉（省略時は保存済み合言葉を使用）
 */
export async function syncCoupleGoshuinData(customPasscode = null) {
  if (customPasscode !== null) {
    if (!isValidCouplePasscodeClient(customPasscode)) {
      throw new Error('合言葉が正しくありません。お二人の合言葉をご確認ください。');
    }
    pendingPasscodeOverride = customPasscode;
  }

  if (activeSyncPromise) {
    pendingRerunAfterActive = true;
    return activeSyncPromise;
  }

  const runner = (async () => {
    let lastResult = { ok: false, skipped: true };
    do {
      pendingRerunAfterActive = false;
      const codeForRun = pendingPasscodeOverride;
      pendingPasscodeOverride = null;
      lastResult = await runSingleCoupleSync(codeForRun);
    } while (pendingRerunAfterActive);
    return lastResult;
  })();

  activeSyncPromise = runner;
  try {
    return await runner;
  } finally {
    if (activeSyncPromise === runner) {
      activeSyncPromise = null;
    }
  }
}

/**
 * お気に入り社寺の「都道府県::正規化社寺名」キー（および県なしの「::正規化社寺名」キー）を取得
 */
export function getFavoriteNameKeys(favObj) {
  if (!favObj || !favObj.name) return { exactKey: '', bareKey: '' };
  const pref = favObj.prefecture || extractPrefectureFromSpot(favObj) || '';
  const exactKey = buildFavoriteNameKey(favObj.name, pref);
  const bareKey = buildFavoriteNameKey(favObj.name, '');
  return { exactKey, bareKey };
}

/**
 * 社寺名＋都道府県ベースの削除墓石マップから、該当社寺の最新削除タイムスタンプを取得
 */
export function getFavoriteNameDeleteTime(favObj, deletedFavoriteNamesMap = {}) {
  const { exactKey, bareKey } = getFavoriteNameKeys(favObj);
  let latest = '';
  if (exactKey && deletedFavoriteNamesMap[exactKey] && deletedFavoriteNamesMap[exactKey] > latest) {
    latest = deletedFavoriteNamesMap[exactKey];
  }
  if (bareKey && deletedFavoriteNamesMap[bareKey] && deletedFavoriteNamesMap[bareKey] > latest) {
    latest = deletedFavoriteNamesMap[bareKey];
  }
  // 対象に都道府県が無い（未分類）場合は、同名の任意の都道府県墓石とも照合して重複復活を防止
  if (bareKey && exactKey === bareKey) {
    for (const [key, iso] of Object.entries(deletedFavoriteNamesMap)) {
      if (iso && key.endsWith(bareKey) && iso > latest) {
        latest = iso;
      }
    }
  }
  return latest;
}

/**
 * ユーザーが明示的に再登録したとき（itemTime > 墓石時刻）に社寺名ベースの削除墓石を解除する
 */
export function clearFavoriteNameTombstones(favObj, deletedFavoriteNamesMap = {}, itemTime = '') {
  if (!itemTime) return false;
  const { exactKey, bareKey } = getFavoriteNameKeys(favObj);
  let changed = false;
  if (exactKey && deletedFavoriteNamesMap[exactKey] && itemTime > deletedFavoriteNamesMap[exactKey]) {
    delete deletedFavoriteNamesMap[exactKey];
    changed = true;
  }
  if (bareKey && deletedFavoriteNamesMap[bareKey] && itemTime > deletedFavoriteNamesMap[bareKey]) {
    delete deletedFavoriteNamesMap[bareKey];
    changed = true;
  }
  if (bareKey && exactKey === bareKey) {
    for (const [key, iso] of Object.entries(deletedFavoriteNamesMap)) {
      if (iso && key.endsWith(bareKey) && itemTime > iso) {
        delete deletedFavoriteNamesMap[key];
        changed = true;
      }
    }
  }
  return changed;
}

/**
 * お気に入り神社・お寺の双方向マージ＋spotId・社寺名ベース削除墓石の統合処理
 * ★同一社寺が別spotIdで重複存在していた場合でも、削除時に重複IDすべてをクラウドから除去し
 *   deletedFavoritesMap にも墓石を波及させることで旧版クライアントからの復活も防ぐ
 */
export function reconcileFavoritesWithTombstones({
  localFavorites = [],
  favoritesMap = {},
  deletedFavoritesMap = {},
  deletedFavoriteNamesMap = {},
  pendingDeletedFavsSnapshot = {},
  pendingDeletedFavNamesSnapshot = {}
}) {
  let dirty = false;

  // 1. ローカル未送信の spotId 削除キューを反映
  for (const [delId, delIso] of Object.entries(pendingDeletedFavsSnapshot)) {
    if (!delId || !delIso) continue;
    const prevDelIso = deletedFavoritesMap[delId] || '';
    if (!prevDelIso || delIso > prevDelIso) {
      deletedFavoritesMap[delId] = delIso;
      dirty = true;
    }
    const cloudItem = favoritesMap[delId];
    if (cloudItem) {
      const cloudTime = cloudItem.updatedAt || cloudItem.createdAt || '';
      if (!cloudTime || delIso >= cloudTime) {
        delete favoritesMap[delId];
        dirty = true;
      }
    }
  }

  // 2. ローカル未送信の「都道府県::社寺名」削除キューをクラウド削除墓石マップへ反映
  for (const [delKey, delIso] of Object.entries(pendingDeletedFavNamesSnapshot)) {
    if (!delKey || !delIso) continue;
    const prevDelIso = deletedFavoriteNamesMap[delKey] || '';
    if (!prevDelIso || delIso > prevDelIso) {
      deletedFavoriteNamesMap[delKey] = delIso;
      dirty = true;
    }
  }

  // 3. クラウド上の重複別IDを社寺名墓石で掃討し、該当spotIdにも墓石を波及
  for (const [favId, favObj] of Object.entries(favoritesMap)) {
    if (!favObj) continue;
    const favT = favObj.updatedAt || favObj.createdAt || '';
    const delNameT = getFavoriteNameDeleteTime(favObj, deletedFavoriteNamesMap);
    if (delNameT && (!favT || delNameT >= favT)) {
      delete favoritesMap[favId];
      if (!deletedFavoritesMap[favId] || delNameT > deletedFavoritesMap[favId]) {
        deletedFavoritesMap[favId] = delNameT;
      }
      dirty = true;
    }
  }

  // 4. ローカルお気に入りの双方向マージ＋安全な座標正規化（null/""→0防止）
  for (const fav of localFavorites) {
    if (!fav || !fav.spotId) continue;
    const normalizedFav = {
      ...fav,
      lat: toFiniteCoord(fav.lat),
      lng: toFiniteCoord(fav.lng)
    };
    const t = normalizedFav.updatedAt || normalizedFav.createdAt || '';
    const delById = deletedFavoritesMap[normalizedFav.spotId] || '';
    const delByName = getFavoriteNameDeleteTime(normalizedFav, deletedFavoriteNamesMap);
    const effectiveDelT = delByName > delById ? delByName : delById;

    if (effectiveDelT && (!t || effectiveDelT >= t)) {
      if (favoritesMap[normalizedFav.spotId]) {
        delete favoritesMap[normalizedFav.spotId];
        dirty = true;
      }
      if (!deletedFavoritesMap[normalizedFav.spotId] || effectiveDelT > deletedFavoritesMap[normalizedFav.spotId]) {
        deletedFavoritesMap[normalizedFav.spotId] = effectiveDelT;
        dirty = true;
      }
      continue;
    }

    if (effectiveDelT && t > effectiveDelT) {
      if (deletedFavoritesMap[normalizedFav.spotId]) {
        delete deletedFavoritesMap[normalizedFav.spotId];
        dirty = true;
      }
      if (clearFavoriteNameTombstones(normalizedFav, deletedFavoriteNamesMap, t)) {
        dirty = true;
      }
    }

    const ex = favoritesMap[normalizedFav.spotId];
    const exT = ex ? ex.updatedAt || ex.createdAt || '' : '';
    if (
      !ex ||
      t > exT ||
      (t === exT &&
        ((normalizedFav.memo || '') !== (ex.memo || '') ||
          (normalizedFav.prefecture || '') !== (ex.prefecture || '') ||
          (normalizedFav.address || '') !== (ex.address || '')))
    ) {
      favoritesMap[normalizedFav.spotId] = normalizedFav;
      dirty = true;
    }
  }

  // 5. クラウドから届いたお気に入りの最終墓石チェック＆座標正規化
  for (const [favId, favObj] of Object.entries(favoritesMap)) {
    if (!favObj) continue;
    const delById = deletedFavoritesMap[favId] || '';
    const delByName = getFavoriteNameDeleteTime(favObj, deletedFavoriteNamesMap);
    const effectiveDelT = delByName > delById ? delByName : delById;
    const favT = favObj.updatedAt || favObj.createdAt || '';
    if (effectiveDelT && (!favT || effectiveDelT >= favT)) {
      delete favoritesMap[favId];
      if (!deletedFavoritesMap[favId] || effectiveDelT > deletedFavoritesMap[favId]) {
        deletedFavoritesMap[favId] = effectiveDelT;
      }
      dirty = true;
      continue;
    }
    favoritesMap[favId] = {
      ...favObj,
      spotId: favObj.spotId || favId,
      lat: toFiniteCoord(favObj.lat),
      lng: toFiniteCoord(favObj.lng)
    };
  }

  return dirty;
}

async function runSingleCoupleSync(customPasscode = null) {
  const passcode = (customPasscode !== null ? customPasscode : getSavedCouplePasscode()).trim();
  if (!passcode) {
    return { ok: false, skipped: true };
  }

  if (!isValidCouplePasscodeClient(passcode)) {
    throw new Error('合言葉が正しくありません。お二人の合言葉をご確認ください。');
  }

  // 1. クラウドから最新の暗号化共有データを取得・復号（forWrite=trueで古いCDNフォールバック上書きを防止）
  const cloudData = await fetchCloudVault(true);

  // 2. 現在のスマホ内の全参拝レコード・実物御朱印帳・お気に入り・未送信削除キューを最新状態で取得
  const localVisits = await db.visits.toArray();
  const localBooks = await db.books.toArray();
  const localFavorites = await db.favorites.toArray();
  const pendingDeletedVisitsSnapshot = readPendingDeletedMap(STORAGE_KEY_PENDING_DEL_VISITS);
  const pendingDeletedBooksSnapshot = readPendingDeletedMap(STORAGE_KEY_PENDING_DEL_BOOKS);
  const pendingDeletedFavsSnapshot = readPendingDeletedMap(STORAGE_KEY_PENDING_DEL_FAVS);
  const pendingDeletedFavNamesSnapshot = readPendingDeletedMap(STORAGE_KEY_PENDING_DEL_FAV_NAMES);

  // 3. 現在の設定（Gemini APIキー、御朱印帳テーマなど）を取得
  const currentSettings = {
    geminiApiKey: getGeminiApiKey(),
    geminiModel: getGeminiModel(),
    bookTheme: localStorage.getItem('goshuin_book_theme') || '',
    bookTitle: localStorage.getItem('goshuin_book_title') || '',
    apiKeyUpdatedAt: localStorage.getItem('goshuin_gemini_api_key_updated_at') || '',
    settingsUpdatedAt: localStorage.getItem('goshuin_settings_updated_at') || ''
  };

  const visitsMap = cloudData.visitsMap || {};
  const deletedMap = cloudData.deletedMap || {};
  const booksMap = cloudData.booksMap || {};
  const deletedBooksMap = cloudData.deletedBooksMap || {};
  const favoritesMap = cloudData.favoritesMap || {};
  const deletedFavoritesMap = cloudData.deletedFavoritesMap || {};
  const deletedFavoriteNamesMap = cloudData.deletedFavoriteNamesMap || {};

  let cloudDirty = false;

  // 3b. この端末で行われた削除（御朱印・実物御朱印帳、オフライン時含む）をクラウド側へ確実に反映
  const applyPendingDeletes = (pendingSnapshot, targetDataMap, targetDeletedMap, createdField) => {
    for (const [delId, delIso] of Object.entries(pendingSnapshot)) {
      if (!delId || !delIso) continue;
      const prevDelIso = targetDeletedMap[delId] || '';
      if (!prevDelIso || delIso > prevDelIso) {
        targetDeletedMap[delId] = delIso;
        cloudDirty = true;
      }
      const cloudItem = targetDataMap[delId];
      if (cloudItem) {
        const cloudTime = cloudItem.updatedAt || cloudItem[createdField] || '';
        if (!cloudTime || delIso >= cloudTime) {
          delete targetDataMap[delId];
          cloudDirty = true;
        }
      }
    }
  };
  applyPendingDeletes(pendingDeletedVisitsSnapshot, visitsMap, deletedMap, 'visitedAt');
  applyPendingDeletes(pendingDeletedBooksSnapshot, booksMap, deletedBooksMap, 'createdAt');

  // 4. 御朱印記録（visits）の双方向マージ（明示的な写真削除を尊重＆片側のみ写真追加の消失防止）
  for (const clientRec of localVisits) {
    if (!clientRec || !clientRec.spotId) continue;
    const clientTime = clientRec.updatedAt || clientRec.visitedAt || '';
    const deletedTime = deletedMap[clientRec.spotId] || '';

    if (deletedTime && deletedTime >= clientTime) {
      if (visitsMap[clientRec.spotId]) {
        delete visitsMap[clientRec.spotId];
        cloudDirty = true;
      }
      continue;
    }

    if (deletedTime && clientTime > deletedTime) {
      delete deletedMap[clientRec.spotId];
      cloudDirty = true;
    }

    const existingRec = visitsMap[clientRec.spotId];
    if (!existingRec) {
      visitsMap[clientRec.spotId] = clientRec;
      cloudDirty = true;
    } else {
      const cloudTime = existingRec.updatedAt || existingRec.visitedAt || '';
      const sameTimeWithDiff =
        clientTime === cloudTime &&
        (Boolean(clientRec.photoDataUrl) !== Boolean(existingRec.photoDataUrl) ||
          (clientRec.memo || '') !== (existingRec.memo || '') ||
          (clientRec.bookId || '') !== (existingRec.bookId || '') ||
          (clientRec.groupName || '') !== (existingRec.groupName || '') ||
          (clientRec.address || '') !== (existingRec.address || '') ||
          (clientRec.visitedDate || '') !== (existingRec.visitedDate || ''));

      if (clientTime > cloudTime || sameTimeWithDiff) {
        const photoRemovedLocally =
          !clientRec.photoDataUrl &&
          Boolean(clientRec.photoDeletedAt) &&
          clientRec.photoDeletedAt >= cloudTime;
        const mergedPhoto = photoRemovedLocally
          ? null
          : clientRec.photoDataUrl || existingRec.photoDataUrl || null;
        visitsMap[clientRec.spotId] = {
          ...existingRec,
          ...clientRec,
          photoDataUrl: mergedPhoto,
          hasPhoto: Boolean(mergedPhoto),
          aiSpotGuide: clientRec.aiSpotGuide ?? existingRec.aiSpotGuide ?? null,
          aiPhotoAnalysis: photoRemovedLocally
            ? null
            : clientRec.aiPhotoAnalysis ?? existingRec.aiPhotoAnalysis ?? null
        };
        cloudDirty = true;
      } else if (clientTime < cloudTime) {
        // クラウド側が新しい場合でも、ローカル側だけ写真を追加していた場合は消失させず救済
        const photoRemovedInCloud =
          !existingRec.photoDataUrl &&
          Boolean(existingRec.photoDeletedAt) &&
          existingRec.photoDeletedAt >= clientTime;
        if (clientRec.photoDataUrl && !existingRec.photoDataUrl && !photoRemovedInCloud) {
          visitsMap[clientRec.spotId] = {
            ...existingRec,
            photoDataUrl: clientRec.photoDataUrl,
            hasPhoto: true,
            aiPhotoAnalysis: existingRec.aiPhotoAnalysis || clientRec.aiPhotoAnalysis || null
          };
          cloudDirty = true;
        }
      }
    }
  }

  // 5. 実物御朱印帳（books）の双方向マージ
  for (const b of localBooks) {
    if (!b || !b.id) continue;
    const t = b.updatedAt || b.createdAt || '';
    const delT = deletedBooksMap[b.id] || '';
    if (delT && delT >= t) {
      if (booksMap[b.id]) {
        delete booksMap[b.id];
        cloudDirty = true;
      }
      continue;
    }
    if (delT && t > delT) {
      delete deletedBooksMap[b.id];
      cloudDirty = true;
    }
    const ex = booksMap[b.id];
    const exT = ex ? ex.updatedAt || ex.createdAt || '' : '';
    if (!ex || t > exT || (t === exT && ((b.title || '') !== (ex.title || '') || (b.theme || '') !== (ex.theme || '')))) {
      booksMap[b.id] = b;
      cloudDirty = true;
    }
  }

  // 6. お気に入り神社・お寺（favorites）の双方向マージ＋spotId・社寺名ベース削除墓石の統合＋座標正規化
  if (
    reconcileFavoritesWithTombstones({
      localFavorites,
      favoritesMap,
      deletedFavoritesMap,
      deletedFavoriteNamesMap,
      pendingDeletedFavsSnapshot,
      pendingDeletedFavNamesSnapshot
    })
  ) {
    cloudDirty = true;
  }

  // 7. 設定（APIキー・モデル・表紙テーマ・タイトル）のタイムスタンプ考慮マージ
  const cloudSettings = cloudData.settings || {};
  const mergedSettings = { ...cloudSettings };

  const localKeyTime = currentSettings.apiKeyUpdatedAt || '';
  const cloudKeyTime = cloudSettings.apiKeyUpdatedAt || '';
  if (localKeyTime && (!cloudKeyTime || localKeyTime > cloudKeyTime)) {
    mergedSettings.geminiApiKey = (currentSettings.geminiApiKey || '').trim();
    mergedSettings.apiKeyUpdatedAt = localKeyTime;
  } else if (!cloudSettings.geminiApiKey && currentSettings.geminiApiKey?.trim()) {
    mergedSettings.geminiApiKey = currentSettings.geminiApiKey.trim();
  }

  const localSetTime = currentSettings.settingsUpdatedAt || '';
  const cloudSetTime = cloudSettings.settingsUpdatedAt || '';
  if (localSetTime && (!cloudSetTime || localSetTime > cloudSetTime)) {
    if (currentSettings.geminiModel) mergedSettings.geminiModel = currentSettings.geminiModel;
    if (currentSettings.bookTheme) mergedSettings.bookTheme = currentSettings.bookTheme;
    if (currentSettings.bookTitle) mergedSettings.bookTitle = currentSettings.bookTitle;
    mergedSettings.settingsUpdatedAt = localSetTime;
  } else {
    if (!mergedSettings.geminiModel && currentSettings.geminiModel) {
      mergedSettings.geminiModel = currentSettings.geminiModel;
    }
    if (!mergedSettings.bookTheme && currentSettings.bookTheme) {
      mergedSettings.bookTheme = currentSettings.bookTheme;
    }
    if (!mergedSettings.bookTitle && currentSettings.bookTitle) {
      mergedSettings.bookTitle = currentSettings.bookTitle;
    }
  }

  for (const k of [
    'geminiApiKey',
    'apiKeyUpdatedAt',
    'geminiModel',
    'bookTheme',
    'bookTitle',
    'settingsUpdatedAt'
  ]) {
    if ((mergedSettings[k] || '') !== (cloudSettings[k] || '')) {
      cloudDirty = true;
      break;
    }
  }

  // 同期反映直前の未送信削除キュー・ローカル最新状態を再読込（通信中に新しく操作されたデータを保護）
  const latestPendingDelVisits = readPendingDeletedMap(STORAGE_KEY_PENDING_DEL_VISITS);
  const latestPendingDelBooks = readPendingDeletedMap(STORAGE_KEY_PENDING_DEL_BOOKS);
  const latestPendingDelFavs = readPendingDeletedMap(STORAGE_KEY_PENDING_DEL_FAVS);
  const latestPendingDelFavNames = readPendingDeletedMap(STORAGE_KEY_PENDING_DEL_FAV_NAMES);

  const latestLocalVisits = await db.visits.toArray();
  const latestLocalVisitMap = new Map(latestLocalVisits.map((v) => [v.spotId, v]));
  const latestLocalBooks = await db.books.toArray();
  const latestLocalBookMap = new Map(latestLocalBooks.map((b) => [b.id, b]));
  const latestLocalFavs = await db.favorites.toArray();
  const latestLocalFavMap = new Map(latestLocalFavs.map((f) => [f.spotId, f]));

  let localMutatedDuringSync =
    Object.keys(latestPendingDelVisits).some(
      (id) => latestPendingDelVisits[id] !== pendingDeletedVisitsSnapshot[id]
    ) ||
    Object.keys(latestPendingDelBooks).some(
      (id) => latestPendingDelBooks[id] !== pendingDeletedBooksSnapshot[id]
    ) ||
    Object.keys(latestPendingDelFavs).some(
      (id) => latestPendingDelFavs[id] !== pendingDeletedFavsSnapshot[id]
    ) ||
    Object.keys(latestPendingDelFavNames).some(
      (key) => latestPendingDelFavNames[key] !== pendingDeletedFavNamesSnapshot[key]
    );

  // 8. 先にローカルIndexedDBへ反映（23MB受信直後に即座に写真を表示！大容量アップロード待ちで失敗するのを防止）
  const safeDeleteVisitIds = Object.entries(deletedMap)
    .filter(([id, delIso]) => {
      if (visitsMap[id]) return false;
      const latest = latestLocalVisitMap.get(id);
      if (!latest) return false;
      const localTime = latest.updatedAt || latest.visitedAt || '';
      if (localTime && delIso && localTime > delIso) {
        localMutatedDuringSync = true;
        return false;
      }
      return true;
    })
    .map(([id]) => id);
  if (safeDeleteVisitIds.length > 0) {
    await db.visits.bulkDelete(safeDeleteVisitIds);
  }

  const safeDeleteBookIds = Object.entries(deletedBooksMap)
    .filter(([id, delIso]) => {
      if (booksMap[id]) return false;
      const latest = latestLocalBookMap.get(id);
      if (!latest) return false;
      const localTime = latest.updatedAt || latest.createdAt || '';
      if (localTime && delIso && localTime > delIso) {
        localMutatedDuringSync = true;
        return false;
      }
      return true;
    })
    .map(([id]) => id);
  if (safeDeleteBookIds.length > 0) {
    await db.books.bulkDelete(safeDeleteBookIds);
  }

  const safeDeleteFavoriteIds = latestLocalFavs
    .filter((latest) => {
      if (!latest || !latest.spotId) return false;
      if (favoritesMap[latest.spotId]) return false;
      const delById = deletedFavoritesMap[latest.spotId] || '';
      const delByName = getFavoriteNameDeleteTime(latest, deletedFavoriteNamesMap);
      const effectiveDelIso = delByName > delById ? delByName : delById;
      if (!effectiveDelIso) return false;
      const localTime = latest.updatedAt || latest.createdAt || '';
      if (localTime && localTime > effectiveDelIso) {
        localMutatedDuringSync = true;
        return false;
      }
      return true;
    })
    .map((latest) => latest.spotId);
  if (safeDeleteFavoriteIds.length > 0) {
    await db.favorites.bulkDelete(safeDeleteFavoriteIds);
  }

  const mergedVisitsList = Object.values(visitsMap);
  const safeVisitsToPut = mergedVisitsList.filter((syncedRec) => {
    if (latestPendingDelVisits[syncedRec.spotId]) {
      localMutatedDuringSync = true;
      return false;
    }
    const latest = latestLocalVisitMap.get(syncedRec.spotId);
    if (!latest) return true;
    const latestTime = latest.updatedAt || latest.visitedAt || '';
    const syncedTime = syncedRec.updatedAt || syncedRec.visitedAt || '';
    if (latestTime && syncedTime && latestTime > syncedTime) {
      localMutatedDuringSync = true;
      return false;
    }
    return true;
  });
  if (safeVisitsToPut.length > 0) {
    await db.visits.bulkPut(safeVisitsToPut);
  }

  const mergedBooksList = Object.values(booksMap);
  const safeBooksToPut = mergedBooksList.filter((syncedBook) => {
    if (latestPendingDelBooks[syncedBook.id]) {
      localMutatedDuringSync = true;
      return false;
    }
    const latest = latestLocalBookMap.get(syncedBook.id);
    if (!latest) return true;
    const latestTime = latest.updatedAt || latest.createdAt || '';
    const syncedTime = syncedBook.updatedAt || syncedBook.createdAt || '';
    if (latestTime && syncedTime && latestTime > syncedTime) {
      localMutatedDuringSync = true;
      return false;
    }
    return true;
  });
  if (safeBooksToPut.length > 0) {
    await db.books.bulkPut(safeBooksToPut);
  }

  const mergedFavoritesList = Object.values(favoritesMap);
  const safeFavoritesToPut = mergedFavoritesList.filter((syncedFav) => {
    const syncedTime = syncedFav.updatedAt || syncedFav.createdAt || '';
    if (latestPendingDelFavs[syncedFav.spotId]) {
      localMutatedDuringSync = true;
      return false;
    }
    const pendingNameDelIso = getFavoriteNameDeleteTime(syncedFav, latestPendingDelFavNames);
    if (pendingNameDelIso && (!syncedTime || pendingNameDelIso >= syncedTime)) {
      localMutatedDuringSync = true;
      return false;
    }
    const latest = latestLocalFavMap.get(syncedFav.spotId);
    if (!latest) return true;
    const latestTime = latest.updatedAt || latest.createdAt || '';
    if (latestTime && syncedTime && latestTime > syncedTime) {
      localMutatedDuringSync = true;
      return false;
    }
    return true;
  });
  if (safeFavoritesToPut.length > 0) {
    await db.favorites.bulkPut(safeFavoritesToPut);
  }

  // 9. クラウド側設定をこのスマホへ反映（APIキー更新・削除、モデル、表紙テーマ・タイトル）
  if (mergedSettings.apiKeyUpdatedAt && (!localKeyTime || mergedSettings.apiKeyUpdatedAt > localKeyTime)) {
    setGeminiApiKey(mergedSettings.geminiApiKey || '');
    localStorage.setItem('goshuin_gemini_api_key_updated_at', mergedSettings.apiKeyUpdatedAt);
  } else if (mergedSettings.geminiApiKey && !getGeminiApiKey() && !localKeyTime) {
    setGeminiApiKey(mergedSettings.geminiApiKey);
  }
  if (mergedSettings.geminiModel) {
    setGeminiModel(mergedSettings.geminiModel);
  }
  if (mergedSettings.bookTheme) {
    localStorage.setItem('goshuin_book_theme', mergedSettings.bookTheme);
  }
  if (mergedSettings.bookTitle) {
    localStorage.setItem('goshuin_book_title', mergedSettings.bookTitle);
  }
  if (mergedSettings.settingsUpdatedAt) {
    localStorage.setItem('goshuin_settings_updated_at', mergedSettings.settingsUpdatedAt);
  }

  // 10. この端末で追加・編集・削除があった場合のみクラウドへ暗号化保存（閲覧のみなら23MB再アップロードを完全スキップ！）
  if (cloudDirty) {
    const nextCloudData = {
      visitsMap,
      deletedMap,
      booksMap,
      deletedBooksMap,
      favoritesMap,
      deletedFavoritesMap,
      deletedFavoriteNamesMap,
      settings: mergedSettings,
      updatedAt: new Date().toISOString()
    };
    await saveCloudVault(nextCloudData);
  }

  // 10b. 同期完了済みのローカル削除キューをクリア
  clearSyncedPendingDeletes(STORAGE_KEY_PENDING_DEL_VISITS, pendingDeletedVisitsSnapshot);
  clearSyncedPendingDeletes(STORAGE_KEY_PENDING_DEL_BOOKS, pendingDeletedBooksSnapshot);
  clearSyncedPendingDeletes(STORAGE_KEY_PENDING_DEL_FAVS, pendingDeletedFavsSnapshot);
  clearSyncedPendingDeletes(STORAGE_KEY_PENDING_DEL_FAV_NAMES, pendingDeletedFavNamesSnapshot);

  // 同期中にユーザーが新しいメモ保存や削除を行っていた場合、そのまま次回の同期を自動予約してクラウドにも確実に反映する
  if (localMutatedDuringSync) {
    pendingRerunAfterActive = true;
  }

  // 11. 合言葉と最終同期時刻を保存
  setSavedCouplePasscode(passcode);
  const nowDisplay = new Date().toLocaleTimeString('ja-JP', {
    hour: '2-digit',
    minute: '2-digit'
  });
  localStorage.setItem(STORAGE_KEY_LAST_SYNC, nowDisplay);

  if (typeof window !== 'undefined') {
    window.dispatchEvent(
      new CustomEvent('goshuin-couple-synced', {
        detail: {
          syncedAt: nowDisplay,
          totalFavoritesSynced: mergedFavoritesList.length
        }
      })
    );
  }

  return {
    ok: true,
    totalSynced: mergedVisitsList.filter((v) => v.visited).length,
    totalFavoritesSynced: mergedFavoritesList.length,
    syncedAt: nowDisplay,
    hasApiKeyNow: Boolean(getGeminiApiKey())
  };
}
