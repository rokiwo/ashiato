import React, { useMemo, useState, useEffect, useRef } from 'react';
import { MapPin, Award, ChevronRight, Sparkles, Filter } from 'lucide-react';
import { extractPrefectureFromSpot, ALL_PREFECTURES } from '../db/database.js';

// 13列×11行の和モダン日本列島タイル配置（47都道府県・重複漏れなし・スマホでも全県タップ可能）
export const JAPAN_PREFECTURE_TILES = [
  // 北海道・東北
  { pref: '北海道', short: '北海', region: '北海道・東北', col: 12, row: 1, colSpan: 2 },
  { pref: '青森県', short: '青森', region: '北海道・東北', col: 12, row: 2, colSpan: 2 },
  { pref: '秋田県', short: '秋田', region: '北海道・東北', col: 12, row: 3 },
  { pref: '岩手県', short: '岩手', region: '北海道・東北', col: 13, row: 3 },
  { pref: '山形県', short: '山形', region: '北海道・東北', col: 12, row: 4 },
  { pref: '宮城県', short: '宮城', region: '北海道・東北', col: 13, row: 4 },
  { pref: '福島県', short: '福島', region: '北海道・東北', col: 12, row: 5, colSpan: 2 },

  // 中部・北陸・甲信越
  { pref: '石川県', short: '石川', region: '中部', col: 9, row: 5 },
  { pref: '富山県', short: '富山', region: '中部', col: 10, row: 5 },
  { pref: '新潟県', short: '新潟', region: '中部', col: 11, row: 5 },
  { pref: '福井県', short: '福井', region: '中部', col: 9, row: 6 },
  { pref: '長野県', short: '長野', region: '中部', col: 10, row: 6 },
  { pref: '岐阜県', short: '岐阜', region: '中部', col: 9, row: 7 },
  { pref: '山梨県', short: '山梨', region: '中部', col: 10, row: 7 },
  { pref: '愛知県', short: '愛知', region: '中部', col: 9, row: 8 },
  { pref: '静岡県', short: '静岡', region: '中部', col: 10, row: 8 },

  // 関東
  { pref: '群馬県', short: '群馬', region: '関東', col: 11, row: 6 },
  { pref: '栃木県', short: '栃木', region: '関東', col: 12, row: 6 },
  { pref: '茨城県', short: '茨城', region: '関東', col: 13, row: 6 },
  { pref: '埼玉県', short: '埼玉', region: '関東', col: 11, row: 7 },
  { pref: '東京都', short: '東京', region: '関東', col: 12, row: 7 },
  { pref: '千葉県', short: '千葉', region: '関東', col: 13, row: 7 },
  { pref: '神奈川県', short: '神奈', region: '関東', col: 11, row: 8 },

  // 近畿
  { pref: '兵庫県', short: '兵庫', region: '近畿', col: 6, row: 6 },
  { pref: '京都府', short: '京都', region: '近畿', col: 7, row: 6 },
  { pref: '滋賀県', short: '滋賀', region: '近畿', col: 8, row: 6 },
  { pref: '大阪府', short: '大阪', region: '近畿', col: 7, row: 7 },
  { pref: '奈良県', short: '奈良', region: '近畿', col: 8, row: 7 },
  { pref: '和歌山県', short: '和歌', region: '近畿', col: 7, row: 8 },
  { pref: '三重県', short: '三重', region: '近畿', col: 8, row: 8 },

  // 中国
  { pref: '島根県', short: '島根', region: '中国', col: 4, row: 6 },
  { pref: '鳥取県', short: '鳥取', region: '中国', col: 5, row: 6 },
  { pref: '山口県', short: '山口', region: '中国', col: 3, row: 7 },
  { pref: '広島県', short: '広島', region: '中国', col: 4, row: 7 },
  { pref: '岡山県', short: '岡山', region: '中国', col: 5, row: 7 },

  // 四国
  { pref: '香川県', short: '香川', region: '四国', col: 5, row: 9 },
  { pref: '徳島県', short: '徳島', region: '四国', col: 6, row: 9 },
  { pref: '愛媛県', short: '愛媛', region: '四国', col: 5, row: 10 },
  { pref: '高知県', short: '高知', region: '四国', col: 6, row: 10 },

  // 九州・沖縄
  { pref: '佐賀県', short: '佐賀', region: '九州・沖縄', col: 1, row: 8 },
  { pref: '福岡県', short: '福岡', region: '九州・沖縄', col: 2, row: 8 },
  { pref: '大分県', short: '大分', region: '九州・沖縄', col: 3, row: 8 },
  { pref: '長崎県', short: '長崎', region: '九州・沖縄', col: 1, row: 9 },
  { pref: '熊本県', short: '熊本', region: '九州・沖縄', col: 2, row: 9 },
  { pref: '宮崎県', short: '宮崎', region: '九州・沖縄', col: 3, row: 9 },
  { pref: '鹿児島県', short: '鹿児', region: '九州・沖縄', col: 2, row: 10 },
  { pref: '沖縄県', short: '沖縄', region: '九州・沖縄', col: 1, row: 11 }
];

const REGION_ORDER = ['北海道・東北', '関東', '中部', '近畿', '中国', '四国', '九州・沖縄'];

export function getPrefectureHeatStyle(count) {
  if (count >= 10) {
    return {
      bg: 'bg-gradient-to-br from-[#e7c768] via-[#cfa13c] to-[#a97b1e]',
      text: 'text-[#1a1408]',
      border: 'border-[#f5dfa0]',
      badge: '★',
      tierLabel: '金襴（10体〜）'
    };
  }
  if (count >= 6) {
    return {
      bg: 'bg-[#8f1d24]',
      text: 'text-washi',
      border: 'border-[#c5a059]',
      badge: '',
      tierLabel: '深紅（6〜9体）'
    };
  }
  if (count >= 3) {
    return {
      bg: 'bg-[#c93a40]',
      text: 'text-washi',
      border: 'border-[#e68a8e]',
      badge: '',
      tierLabel: '朱色（3〜5体）'
    };
  }
  if (count >= 1) {
    return {
      bg: 'bg-[#f4b3af]',
      text: 'text-[#5b1619]',
      border: 'border-[#e08984]',
      badge: '',
      tierLabel: '薄朱（1〜2体）'
    };
  }
  return {
    bg: 'bg-[#efe9dc]',
    text: 'text-[#8c8475]',
    border: 'border-[#dcd3bf]',
    badge: '',
    tierLabel: '未参拝（0体）'
  };
}

/**
 * 47都道府県の御朱印獲得数を色分けで可視化する和モダン日本地図コンポーネント
 */
export default function JapanConquestMap({
  records = [],
  onSelectRecord,
  onFilterByPrefecture
}) {
  const { prefMap, conqueredCount, topPref } = useMemo(() => {
    const map = {};
    for (const tile of JAPAN_PREFECTURE_TILES) {
      map[tile.pref] = [];
    }
    for (const rec of records) {
      if (!rec) continue;
      const validRawPref =
        rec.prefecture && ALL_PREFECTURES.includes(rec.prefecture) ? rec.prefecture : '';
      const pref = validRawPref || extractPrefectureFromSpot(rec);
      if (pref && map[pref]) {
        map[pref].push(rec);
      }
    }

    let conquered = 0;
    let bestPref = '兵庫県';
    let bestCount = -1;
    for (const tile of JAPAN_PREFECTURE_TILES) {
      const cnt = map[tile.pref].length;
      if (cnt > 0) conquered += 1;
      if (cnt > bestCount) {
        bestCount = cnt;
        bestPref = tile.pref;
      }
    }
    return {
      prefMap: map,
      conqueredCount: conquered,
      topPref: bestCount > 0 ? bestPref : '東京都'
    };
  }, [records]);

  const [selectedPref, setSelectedPref] = useState(topPref);
  const userPickedPrefRef = useRef(false);

  // 非同期読込完了時や実物御朱印帳の切替時に、0件の古い県のまま固まらず獲得最多県へ自動追従
  useEffect(() => {
    const currentCount = prefMap[selectedPref]?.length || 0;
    const topCount = prefMap[topPref]?.length || 0;
    if ((!userPickedPrefRef.current || currentCount === 0) && topCount > 0 && selectedPref !== topPref) {
      setSelectedPref(topPref);
    }
  }, [prefMap, topPref, selectedPref]);

  const activePref = prefMap[selectedPref] ? selectedPref : topPref;
  const activeRecords = prefMap[activePref] || [];
  const conquestPercent = Math.round((conqueredCount / 47) * 100);

  const regionStats = useMemo(() => {
    return REGION_ORDER.map((region) => {
      const tiles = JAPAN_PREFECTURE_TILES.filter((t) => t.region === region);
      const done = tiles.filter((t) => (prefMap[t.pref]?.length || 0) > 0).length;
      const totalStamps = tiles.reduce((sum, t) => sum + (prefMap[t.pref]?.length || 0), 0);
      return { region, done, total: tiles.length, totalStamps };
    });
  }, [prefMap]);

  return (
    <div className="space-y-3.5 pb-8 animate-fade-in">
      {/* 制覇サマリー＆カラー凡例カード */}
      <div className="rounded-3xl bg-gradient-to-br from-[#2b2421] via-[#1c1816] to-[#12100f] text-washi p-4 border-2 border-kin shadow-xl space-y-3">
        <div className="flex items-center justify-between gap-2">
          <div>
            <p className="text-[10px] font-serif text-kin tracking-widest flex items-center gap-1">
              <Sparkles className="w-3 h-3" />
              <span>全国47都道府県 御朱印制覇マップ</span>
            </p>
            <h3 className="font-serif font-black text-xl text-washi mt-0.5 flex items-baseline gap-1.5">
              <span>{conqueredCount}</span>
              <span className="text-xs text-washi/70 font-normal">/ 47 都道府県 制覇</span>
              <span className="ml-1 px-2 py-0.5 rounded-full bg-kin/20 border border-kin/60 text-kin-light text-[10px] font-mono">
                {conquestPercent}%
              </span>
            </h3>
          </div>
          <div className="w-11 h-11 rounded-2xl bg-shuiro/90 border border-kin flex flex-col items-center justify-center shrink-0 shadow">
            <Award className="w-5 h-5 text-kin" />
          </div>
        </div>

        {/* 全国制覇プログレスバー */}
        <div className="w-full h-2 bg-white/15 rounded-full overflow-hidden">
          <div
            className="h-full bg-gradient-to-r from-[#f4b3af] via-[#c93a40] to-[#e7c768] rounded-full transition-all duration-500"
            style={{ width: `${Math.max(conqueredCount > 0 ? 3 : 0, conquestPercent)}%` }}
          />
        </div>

        {/* 色分け凡例 */}
        <div className="flex items-center justify-between gap-1 flex-wrap pt-0.5 text-[9px] text-washi/80">
          {[
            { label: '0', cls: 'bg-[#efe9dc] border-[#dcd3bf]' },
            { label: '1〜2', cls: 'bg-[#f4b3af] border-[#e08984]' },
            { label: '3〜5', cls: 'bg-[#c93a40] border-[#e68a8e]' },
            { label: '6〜9', cls: 'bg-[#8f1d24] border-[#c5a059]' },
            { label: '10〜★', cls: 'bg-gradient-to-br from-[#e7c768] to-[#a97b1e] border-[#f5dfa0]' }
          ].map((item) => (
            <span key={item.label} className="inline-flex items-center gap-1">
              <span className={`w-3 h-3 rounded-sm border inline-block ${item.cls}`} />
              <span>{item.label}</span>
            </span>
          ))}
        </div>
      </div>

      {/* 47都道府県 和モダン日本地図タイル本体 */}
      <div className="rounded-3xl bg-washi border-2 border-kin/60 p-3 shadow-md space-y-2">
        <div className="flex items-center justify-between text-[10px] text-sumi-muted px-0.5">
          <span className="font-serif font-bold text-sumi">
            県をタップすると内訳と御朱印を表示します
          </span>
          <span>合計 {records.length} 体</span>
        </div>

        <div
          className="grid gap-[3px] w-full select-none"
          style={{
            gridTemplateColumns: 'repeat(13, minmax(0, 1fr))',
            gridTemplateRows: 'repeat(11, minmax(26px, auto))'
          }}
        >
          {JAPAN_PREFECTURE_TILES.map((tile) => {
            const count = prefMap[tile.pref]?.length || 0;
            const style = getPrefectureHeatStyle(count);
            const isSelected = activePref === tile.pref;

            return (
              <button
                key={tile.pref}
                type="button"
                onClick={() => {
                  userPickedPrefRef.current = true;
                  setSelectedPref(tile.pref);
                }}
                style={{
                  gridColumn: tile.colSpan
                    ? `${tile.col} / span ${tile.colSpan}`
                    : `${tile.col}`,
                  gridRow: `${tile.row}`
                }}
                className={`rounded-md border flex flex-col items-center justify-center leading-none py-0.5 px-0.5 transition active:scale-95 ${
                  style.bg
                } ${style.text} ${
                  isSelected
                    ? 'ring-2 ring-sumi ring-offset-1 ring-offset-washi border-sumi z-10 scale-[1.06] shadow-md'
                    : style.border
                }`}
                title={`${tile.pref}: ${count}体`}
              >
                <span className="text-[7.5px] sm:text-[8.5px] font-serif font-bold tracking-tighter">
                  {tile.short}
                </span>
                <span className="text-[8px] sm:text-[9px] font-mono font-black mt-[1px]">
                  {count > 0 ? `${style.badge}${count}` : '・'}
                </span>
              </button>
            );
          })}
        </div>

        {/* 地方別ミニ達成バッジ */}
        <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pt-1.5 border-t border-kin/25">
          {regionStats.map((rs) => (
            <span
              key={rs.region}
              className={`px-2 py-0.5 rounded-full text-[9px] font-serif font-bold whitespace-nowrap shrink-0 border ${
                rs.done === rs.total
                  ? 'bg-kin/25 text-sumi border-kin'
                  : rs.done > 0
                  ? 'bg-shuiro/10 text-shuiro border-shuiro/30'
                  : 'bg-washi-dark text-sumi-muted border-washi-border'
              }`}
            >
              {rs.region} {rs.done}/{rs.total}
            </span>
          ))}
        </div>
      </div>

      {/* タップ選択した都道府県の詳細＆御朱印リスト */}
      <div className="rounded-2xl bg-washi border-2 border-kin/55 p-3.5 shadow-sm space-y-2.5">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-1.5 min-w-0">
            <MapPin className="w-4 h-4 text-shuiro shrink-0" />
            <h4 className="font-serif font-black text-sm text-sumi truncate">
              {activePref}
            </h4>
            <span className="px-2 py-0.5 rounded-full bg-shuiro text-washi text-[10px] font-mono font-bold shrink-0">
              {activeRecords.length} 体
            </span>
          </div>

          {activeRecords.length > 0 && onFilterByPrefecture && (
            <button
              type="button"
              onClick={() => onFilterByPrefecture(activePref)}
              className="px-2.5 py-1 rounded-xl bg-sumi text-kin border border-kin/60 text-[10px] font-serif font-bold flex items-center gap-1 active:scale-95 transition shrink-0 whitespace-nowrap"
            >
              <Filter className="w-3 h-3" />
              <span>この県を一覧で見る</span>
            </button>
          )}
        </div>

        {activeRecords.length === 0 ? (
          <p className="text-xs text-sumi-muted py-2 text-center bg-washi-dark/60 rounded-xl border border-dashed border-kin/40">
            {activePref}の御朱印はまだ未登録です。次のお出かけ候補にいかがですか？
          </p>
        ) : (
          <div className="space-y-1.5 max-h-60 overflow-y-auto pr-0.5">
            {activeRecords.map((rec) => (
              <button
                key={rec.spotId}
                type="button"
                onClick={() => onSelectRecord && onSelectRecord(rec)}
                className="w-full p-2 rounded-xl bg-washi-dark/70 hover:bg-washi-dark border border-washi-border flex items-center justify-between gap-2 text-left transition active:scale-[0.99]"
              >
                <div className="flex items-center gap-2 min-w-0">
                  {rec.photoDataUrl ? (
                    <img
                      src={rec.photoDataUrl}
                      alt={rec.name}
                      className="w-9 h-11 object-cover rounded-lg border border-kin/40 shrink-0 bg-washi"
                    />
                  ) : (
                    <div className="w-9 h-11 rounded-lg bg-shuiro/10 border border-shuiro/30 flex items-center justify-center text-shuiro font-serif font-black text-xs shrink-0">
                      朱
                    </div>
                  )}
                  <div className="min-w-0">
                    <p className="font-serif font-bold text-xs text-sumi truncate">
                      {rec.name}
                    </p>
                    <p className="text-[10px] text-sumi-muted truncate">
                      {rec.visitedDate || '参拝済'}
                      {rec.memo ? ` ・ ${rec.memo}` : ''}
                    </p>
                  </div>
                </div>
                <ChevronRight className="w-4 h-4 text-sumi-muted shrink-0" />
              </button>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
