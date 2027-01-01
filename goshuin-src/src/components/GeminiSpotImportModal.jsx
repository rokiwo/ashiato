import React, { useState, useEffect } from 'react';
import {
  X,
  Sparkles,
  ClipboardPaste,
  Check,
  MapPin,
  Loader2,
  AlertTriangle,
  ExternalLink,
  Copy,
  Star,
  ChevronDown,
  ChevronUp
} from 'lucide-react';
import { saveFavoriteSpot } from '../db/database.js';
import { emitToast } from '../utils/toast.js';
import {
  buildGoshuinGeminiPrompt,
  parseGoshuinImportText,
  resolveImportedSpot
} from '../utils/goshuinImportParser.js';
import MiniSpotMapPreview from './MiniSpotMapPreview.jsx';

/**
 * Geminiで調べた神社リスト（コードブロック・JSON）やGoogleマップURL・住所テキストを
 * 確認プレビュー付きで「★行きたい」リストへ一括登録するモーダル
 */
export default function GeminiSpotImportModal({
  isOpen,
  onClose,
  favorites = [],
  allVisits = [],
  onImported
}) {
  const [searchCondition, setSearchCondition] = useState('');
  const [rawText, setRawText] = useState('');
  const [isParsing, setIsParsing] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [items, setItems] = useState([]);
  const [expandedMapIdx, setExpandedMapIdx] = useState(null);

  useEffect(() => {
    if (!isOpen) {
      setErrorMsg('');
      setExpandedMapIdx(null);
    }
  }, [isOpen]);

  if (!isOpen) return null;

  const isAlreadyRegistered = (spot) => {
    const norm = String(spot.name || '').replace(/\s+/g, '');
    if (!norm) return { fav: false, visited: false };
    const fav = favorites.some(
      (f) =>
        String(f.name || '').replace(/\s+/g, '') === norm &&
        (!spot.prefecture ||
          spot.prefecture === '未分類' ||
          !f.prefecture ||
          f.prefecture === spot.prefecture)
    );
    const visited = allVisits.some(
      (v) =>
        v.visited &&
        String(v.name || '').replace(/\s+/g, '') === norm &&
        (!spot.prefecture ||
          spot.prefecture === '未分類' ||
          !v.prefecture ||
          v.prefecture === spot.prefecture)
    );
    return { fav, visited };
  };

  const handleCopyPromptAndOpenGemini = async () => {
    const promptText = buildGoshuinGeminiPrompt(searchCondition, allVisits);
    try {
      await navigator.clipboard.writeText(promptText);
      emitToast(
        searchCondition.trim()
          ? '✨ 条件入りプロンプトをコピーしました！Geminiに貼ってそのまま送信してください'
          : '✨ Gemini用プロンプトをコピーしました！条件を書き足して送信してください'
      );
    } catch {
      emitToast('Geminiを開きます（プロンプトの手動コピーが必要です）', 'warn');
    }
    try {
      window.open('https://gemini.google.com/app', '_blank', 'noopener,noreferrer');
    } catch {
      // ignore
    }
  };

  const handleCopyPromptOnly = async () => {
    const promptText = buildGoshuinGeminiPrompt(searchCondition, allVisits);
    try {
      await navigator.clipboard.writeText(promptText);
      emitToast('📋 Gemini用プロンプトをコピーしました');
    } catch {
      setErrorMsg('クリップボードへのコピーに失敗しました。');
    }
  };

  const runParseAndResolve = async (inputText) => {
    const text = String(inputText || '').trim();
    if (!text) {
      setErrorMsg('Geminiの出力やGoogleマップのURL・住所テキストを貼り付けてください。');
      setItems([]);
      return;
    }

    setErrorMsg('');
    setIsParsing(true);
    setExpandedMapIdx(null);

    try {
      const { spots, hasShortMapUrlOnly } = parseGoshuinImportText(text);
      if (hasShortMapUrlOnly) {
        setErrorMsg(
          'Googleマップの短縮URL（maps.app.goo.gl）だけはブラウザの仕様で中身を読めません。神社名＋住所を一緒に貼るか、Geminiでコードブロック出力して貼り付けてください。'
        );
        setItems([]);
        return;
      }
      if (spots.length === 0) {
        setErrorMsg(
          '社寺データを読み取れませんでした。「- 神社名 | 神社 | 住所」形式、JSON、または神社名＋住所のテキストを貼り付けてください。'
        );
        setItems([]);
        return;
      }

      const resolved = [];
      for (const s of spots.slice(0, 30)) {
        const res = await resolveImportedSpot(s);
        const dup = isAlreadyRegistered(res);
        resolved.push({
          ...res,
          alreadyFav: dup.fav,
          alreadyVisited: dup.visited,
          checked: !dup.fav
        });
      }
      setItems(resolved);
      if (resolved.length === 1 && resolved[0].hasValidCoord) {
        setExpandedMapIdx(0);
      }
    } catch (err) {
      setErrorMsg('解析中にエラーが発生しました: ' + (err?.message || ''));
    } finally {
      setIsParsing(false);
    }
  };

  const handlePasteFromClipboard = async () => {
    setErrorMsg('');
    try {
      const clip = await navigator.clipboard.readText();
      if (!clip || !clip.trim()) {
        setErrorMsg('クリップボードが空でした。下の入力欄に長押しで貼り付けてください。');
        return;
      }
      setRawText(clip);
      await runParseAndResolve(clip);
    } catch {
      setErrorMsg('クリップボード読取が許可されていません。下の入力欄に長押しで貼り付けて「読み取る」を押してください。');
    }
  };

  const handleToggleItem = (idx) => {
    setItems((prev) =>
      prev.map((it, i) => (i === idx ? { ...it, checked: !it.checked } : it))
    );
  };

  const handleToggleType = (idx) => {
    setItems((prev) =>
      prev.map((it, i) => {
        if (i !== idx) return it;
        const nextType = it.type === 'temple' ? 'shrine' : 'temple';
        return {
          ...it,
          type: nextType,
          denomination: nextType === 'temple' ? '仏教（寺院）' : '神道（神社）'
        };
      })
    );
  };

  const selectedItems = items.filter((it) => it.checked);

  const handleCommitImport = async () => {
    if (selectedItems.length === 0 || isSaving) return;
    setIsSaving(true);
    setErrorMsg('');
    try {
      let savedCount = 0;
      const firstPref = selectedItems.find(
        (it) => it.prefecture && it.prefecture !== '未分類'
      )?.prefecture;

      for (const spot of selectedItems) {
        await saveFavoriteSpot(spot, {
          memo: spot.memo || '',
          prefecture: spot.prefecture && spot.prefecture !== '未分類' ? spot.prefecture : undefined
        });
        savedCount++;
      }

      // あしあと側のGoogleドライブ自動バックアップを裏で予約
      try {
        if (typeof window !== 'undefined' && window.parent && window.parent !== window) {
          window.parent.postMessage({ type: 'life-hub:goshuin-updated' }, window.location.origin);
        }
      } catch {
        // ignore
      }

      emitToast(`★ ${savedCount}件を「行きたい」リストへ登録しました！`);
      setSearchCondition('');
      setRawText('');
      setItems([]);
      setExpandedMapIdx(null);
      if (onImported) onImported({ count: savedCount, prefecture: firstPref || '' });
      onClose();
    } catch (err) {
      setErrorMsg('保存中にエラーが発生しました: ' + (err?.message || ''));
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-[1350] flex items-end sm:items-center justify-center bg-sumi/75 backdrop-blur-sm">
      <div className="absolute inset-0" onClick={onClose} />

      <div className="relative z-10 w-full max-w-[430px] max-h-[92vh] safe-modal-sheet washi-pattern rounded-t-3xl sm:rounded-3xl border-t-2 sm:border-2 border-kin shadow-2xl flex flex-col animate-slide-up overflow-hidden">
        {/* ヘッダー */}
        <div className="bg-sumi text-washi px-4 py-3 border-b border-kin/40 flex items-center justify-between gap-2 shrink-0">
          <div className="flex items-center gap-2 min-w-0">
            <div className="w-7 h-7 rounded-lg bg-amber-500 text-sumi flex items-center justify-center shrink-0">
              <Sparkles className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <h2 className="font-serif font-bold text-sm text-washi truncate">
                Gemini・マップから一括取込
              </h2>
              <p className="text-[10px] text-washi/70 truncate">
                Geminiの出力やGoogleマップ情報を「★行きたい」へそのまま登録
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-xl bg-washi/10 hover:bg-washi/20 text-washi active:scale-95 transition shrink-0"
            aria-label="閉じる"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* 本体 */}
        <div className="flex-1 overflow-y-auto p-4 space-y-3.5 text-xs text-sumi">
          {/* Step 1: Geminiで調べるボタン */}
          <div className="rounded-2xl bg-washi border border-kin/60 p-3 space-y-2 shadow-sm">
            <p className="font-serif font-bold text-xs text-sumi flex items-center gap-1.5">
              <Sparkles className="w-3.5 h-3.5 text-shuiro shrink-0" />
              <span>1. Geminiで調べてコードブロックを作成</span>
            </p>
            <input
              type="text"
              value={searchCondition}
              onChange={(e) => setSearchCondition(e.target.value)}
              placeholder="調べたいエリア・条件（例: 姫路市周辺で5件、駐車場あり）"
              className="w-full rounded-xl border border-kin/60 bg-washi-dark/50 px-2.5 py-2 text-xs text-sumi focus:outline-none focus:border-shuiro"
            />
            <div className="flex gap-1.5">
              <button
                type="button"
                onClick={handleCopyPromptAndOpenGemini}
                className="flex-1 py-2 px-3 rounded-xl bg-sumi text-kin border border-kin/60 font-serif font-bold text-[11px] flex items-center justify-center gap-1.5 shadow active:scale-95 transition"
              >
                <ExternalLink className="w-3.5 h-3.5 shrink-0" />
                <span>
                  {searchCondition.trim()
                    ? 'この条件でコピーしてGeminiを開く'
                    : 'プロンプトをコピーしてGeminiを開く'}
                </span>
              </button>
              <button
                type="button"
                onClick={handleCopyPromptOnly}
                className="px-2.5 py-2 rounded-xl bg-washi-dark border border-kin/50 text-sumi font-serif font-bold text-[11px] flex items-center gap-1 active:scale-95 transition shrink-0"
                title="プロンプトだけコピー"
              >
                <Copy className="w-3.5 h-3.5 text-shuiro" />
              </button>
            </div>
            <p className="text-[10px] text-sumi-muted leading-relaxed">
              ※ Geminiへ貼って送ると、最初に「これまで行った社寺（ドライブ＆アプリ記録済み）を除外するか・含めるか」を確認してから候補を出してくれます。
            </p>
          </div>

          {/* Step 2: 貼り付け＆解析 */}
          <div className="rounded-2xl bg-washi border border-kin/60 p-3 space-y-2 shadow-sm">
            <div className="flex items-center justify-between gap-2">
              <p className="font-serif font-bold text-xs text-sumi flex items-center gap-1.5">
                <ClipboardPaste className="w-3.5 h-3.5 text-shuiro shrink-0" />
                <span>2. 調べた結果を貼り付け</span>
              </p>
              <button
                type="button"
                disabled={isParsing}
                onClick={handlePasteFromClipboard}
                className="px-2.5 py-1 rounded-lg bg-shuiro text-washi font-serif font-bold text-[10px] flex items-center gap-1 shadow-sm active:scale-95 transition disabled:opacity-60"
              >
                <ClipboardPaste className="w-3 h-3" />
                <span>コピーから即読取</span>
              </button>
            </div>

            <textarea
              rows={4}
              value={rawText}
              onChange={(e) => setRawText(e.target.value)}
              placeholder={`ここに貼り付け（複数件OK）\n例:\n# [御朱印マップ]\n- 出雲大社 | 神社 | 島根県出雲市大社町杵築東195 | 35.4019,132.6855 | 駐車場無料\nまたは GoogleマップのURL・神社名＋住所のメモ`}
              className="w-full rounded-xl border border-kin/50 bg-washi-dark/40 px-2.5 py-2 text-[11px] text-sumi focus:outline-none focus:border-shuiro leading-relaxed"
            />

            <button
              type="button"
              disabled={isParsing || !rawText.trim()}
              onClick={() => runParseAndResolve(rawText)}
              className="w-full py-2 rounded-xl bg-amber-500 hover:bg-amber-600 text-sumi font-serif font-bold text-xs flex items-center justify-center gap-1.5 shadow-sm active:scale-95 transition disabled:opacity-50"
            >
              {isParsing ? (
                <>
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  <span>住所・座標を国土地理院データで照合中...</span>
                </>
              ) : (
                <>
                  <MapPin className="w-3.5 h-3.5" />
                  <span>貼り付けた内容を解析してプレビュー</span>
                </>
              )}
            </button>
          </div>

          {errorMsg && (
            <div className="p-3 rounded-xl bg-shuiro-light border border-shuiro text-[11px] text-shuiro font-medium flex items-start gap-2">
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
              <span className="leading-relaxed">{errorMsg}</span>
            </div>
          )}

          {/* Step 3: 抽出・照合プレビュー */}
          {items.length > 0 && (
            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <p className="font-serif font-bold text-xs text-sumi">
                  3. 登録候補を確認（{selectedItems.length} / {items.length}件 選択中）
                </p>
                <span className="text-[10px] text-sumi-muted">地図タップで位置確認</span>
              </div>

              <div className="space-y-2">
                {items.map((it, idx) => {
                  const isMapOpen = expandedMapIdx === idx;
                  return (
                    <div
                      key={`${it.id}-${idx}`}
                      className={`rounded-2xl border p-2.5 transition space-y-2 ${
                        it.checked
                          ? 'bg-washi border-shuiro/60 shadow-sm'
                          : 'bg-washi-dark/50 border-washi-border opacity-70'
                      }`}
                    >
                      <div className="flex items-start gap-2">
                        <input
                          type="checkbox"
                          checked={it.checked}
                          onChange={() => handleToggleItem(idx)}
                          className="mt-1 w-4 h-4 accent-[#c93a40] shrink-0"
                        />
                        <div className="min-w-0 flex-1 space-y-1">
                          <div className="flex items-center gap-1.5 flex-wrap">
                            <button
                              type="button"
                              onClick={() => handleToggleType(idx)}
                              className={`px-1.5 py-0.5 rounded text-[9px] font-bold border ${
                                it.type === 'temple'
                                  ? 'bg-tera/10 text-tera border-tera/40'
                                  : 'bg-shuiro/10 text-shuiro border-shuiro/40'
                              }`}
                              title="タップで神社／お寺を切替"
                            >
                              {it.type === 'temple' ? '🛕 お寺' : '⛩️ 神社'}
                            </button>
                            {it.prefecture && it.prefecture !== '未分類' && (
                              <span className="px-1.5 py-0.5 rounded bg-kin/25 text-sumi font-serif font-bold text-[10px]">
                                {it.prefecture}
                              </span>
                            )}
                            <span className="font-serif font-bold text-xs text-sumi">
                              {it.name}
                            </span>
                            {it.alreadyFav && (
                              <span className="px-1.5 py-0.5 rounded bg-amber-100 text-amber-800 text-[9px] font-bold">
                                ★登録済
                              </span>
                            )}
                            {it.alreadyVisited && (
                              <span className="px-1.5 py-0.5 rounded bg-shuiro text-washi text-[9px] font-bold">
                                参拝済
                              </span>
                            )}
                          </div>

                          <p className="text-[10px] text-sumi-muted leading-snug">
                            {it.address || '住所未取得'}
                          </p>

                          {it.memo && (
                            <p className="text-[10px] text-amber-900 bg-amber-50/80 border border-amber-200 rounded-lg px-2 py-1">
                              📝 {it.memo}
                            </p>
                          )}

                          <div className="flex items-center justify-between gap-2 pt-0.5">
                            <span
                              className={`text-[9px] font-bold ${
                                it.hasValidCoord ? 'text-emerald-700' : 'text-amber-700'
                              }`}
                            >
                              {it.hasValidCoord
                                ? it.verifiedBy === 'gsi_fixed'
                                  ? '✓ 国土地理院データでピン位置を自動補正済'
                                  : '✓ 地図ピン位置を確認済'
                                : '⚠ 座標未取得（保存後に住所から補正可）'}
                            </span>
                            {it.hasValidCoord && (
                              <button
                                type="button"
                                onClick={() => setExpandedMapIdx(isMapOpen ? null : idx)}
                                className="text-[10px] font-bold text-shuiro flex items-center gap-0.5 shrink-0"
                              >
                                <span>{isMapOpen ? '地図を閉じる' : '地図で確認'}</span>
                                {isMapOpen ? (
                                  <ChevronUp className="w-3 h-3" />
                                ) : (
                                  <ChevronDown className="w-3 h-3" />
                                )}
                              </button>
                            )}
                          </div>
                        </div>
                      </div>

                      {isMapOpen && it.hasValidCoord && (
                        <MiniSpotMapPreview
                          lat={it.lat}
                          lng={it.lng}
                          name={it.name}
                          address={it.address}
                          type={it.type}
                        />
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </div>

        {/* フッター登録ボタン */}
        {items.length > 0 && (
          <div className="p-3.5 bg-washi border-t border-kin/40 shrink-0">
            <button
              type="button"
              disabled={isSaving || selectedItems.length === 0}
              onClick={handleCommitImport}
              className="w-full py-3 rounded-2xl bg-shuiro text-washi font-serif font-bold text-xs shadow-lg border border-kin/50 flex items-center justify-center gap-1.5 active:scale-95 transition disabled:opacity-50"
            >
              {isSaving ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin text-kin" />
                  <span>「行きたい」リストへ登録中...</span>
                </>
              ) : (
                <>
                  <Star className="w-4 h-4 fill-amber-300 text-amber-300" />
                  <span>選択した {selectedItems.length}件 を「★行きたい」に一括登録</span>
                </>
              )}
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
