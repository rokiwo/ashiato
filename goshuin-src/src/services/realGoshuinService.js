// ホトカミ（公式Web）＆ Instagram（地域指定・同名混入防止）連携サービス
import { extractPrefectureFromSpot } from '../db/database.js';

/**
 * スポット情報から「都道府県」「市区町村」を抽出し、全国の同名神社との混同を防ぐ検索キーワードを作る
 * ★郵便番号除去＋「東村山市・大村市・大町市・仲多度郡琴平町」等の誤切断を防止する正規表現に修正
 */
export function extractSpotAreaKeywords(spot = {}, overridePrefecture = '') {
  const pref =
    overridePrefecture && overridePrefecture !== '未分類'
      ? overridePrefecture
      : extractPrefectureFromSpot(spot);
  const validPref = pref && pref !== '未分類' ? pref : '';
  const rawAddr = String(spot.address || '')
    .replace(/^〒\s*\d{3}-?\d{4}\s*/, '')
    .trim();
  const prefPos = validPref ? rawAddr.indexOf(validPref) : -1;
  const withoutPref =
    prefPos >= 0 ? rawAddr.slice(prefPos + validPref.length).trim() : rawAddr;

  // 1. 「〇〇市」（東村山市・大村市・大町市・十日町市・四日市市等を含め市まで正確に抽出）
  // 2. 「〇〇郡〇〇町/村」
  // 3. 「〇〇区」（東京23区など）
  // 4. 「〇〇町/村」
  const muniMatch =
    withoutPref.match(/^([^\s\d]+?市)/) ||
    withoutPref.match(/^([^\s\d]+?郡[^\s\d]+?[町村])/) ||
    withoutPref.match(/^([^\s\d]+?区)/) ||
    withoutPref.match(/^([^\s\d]+?[町村])/);
  const rawCity = muniMatch ? muniMatch[1].trim() : '';
  const city = rawCity && rawCity !== validPref ? rawCity : '';
  const areaQuery = [validPref, city].filter(Boolean).join(' ');
  const areaLabel = `${validPref}${city}` || '所在地指定';

  return {
    prefecture: validPref,
    city,
    areaQuery,
    areaLabel
  };
}

/**
 * ホトカミ公式Web（name + location + goshuin=1）と Instagram（#寺社名ハッシュタグ直遷移）の2リンクを生成
 */
export function buildRealGoshuinLinks(spot, overridePrefecture = '') {
  const cleanName = (spot?.name || '').replace(/（.*?）|\(.*?\)|\s+/g, '');
  const { prefecture, city, areaLabel } = extractSpotAreaKeywords(spot, overridePrefecture);
  const hotokamiLocation = `${prefecture}${city}`.trim();
  const instaTag = cleanName.replace(/[・･／/!！?？「」『』【】、。,.\s#＃]/g, '') || '御朱印';

  const hotokamiParams = new URLSearchParams();
  if (cleanName) hotokamiParams.set('name', cleanName);
  if (hotokamiLocation) hotokamiParams.set('location', hotokamiLocation);
  hotokamiParams.set('goshuin', '1');

  return [
    {
      id: 'hotokami',
      label: 'ホトカミ',
      subLabel: `${areaLabel}「${cleanName}」の御朱印情報`,
      url: `https://hotokami.jp/search/?${hotokamiParams.toString()}`,
      badgeColor: 'bg-shuiro text-washi'
    },
    {
      id: 'instagram',
      label: 'Instagram',
      subLabel: `#${instaTag} の投稿を開く`,
      url: `https://www.instagram.com/explore/tags/${encodeURIComponent(instaTag)}/`,
      badgeColor: 'bg-gradient-to-r from-pink-600 via-rose-500 to-amber-500 text-white'
    }
  ];
}
