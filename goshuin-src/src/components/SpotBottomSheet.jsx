import React, { useState, useEffect, useRef } from 'react';
import confetti from 'canvas-confetti';
import {
  X,
  MapPin,
  Camera,
  Stamp,
  Sparkles,
  Trash2,
  NotebookPen,
  Check,
  ExternalLink,
  Loader2,
  BookOpenCheck,
  Wand2,
  Image as ImageIcon,
  Globe,
  Search,
  Calendar,
  RotateCw,
  ZoomIn,
  PlusCircle,
  FolderPlus,
  Book,
  Tag,
  ChevronLeft,
  Star
} from 'lucide-react';
import GoshuinSampleGraphic from './GoshuinSampleGraphic.jsx';
import GoshuinPhotoLightbox from './GoshuinPhotoLightbox.jsx';
import {
  db,
  saveVisitRecord,
  deleteVisitRecord,
  compressImageToBase64,
  rotateBase64Image90,
  getPlaceId,
  createAdditionalEntryId,
  suggestGroupNameForSpot,
  getAllCustomGroupNames,
  saveFavoriteSpot,
  removeFavoriteSpot,
  extractPrefectureFromSpot,
  parseVisitedDateKey,
  ALL_PREFECTURES
} from '../db/database.js';
import { geocodeJapaneseAddress } from '../services/accurateGeocoder.js';
import {
  generateSpotAiGuide,
  analyzeGoshuinPhotoWithAi,
  getGeminiApiKey
} from '../services/geminiService.js';
import {
  buildRealGoshuinLinks,
  extractSpotAreaKeywords
} from '../services/realGoshuinService.js';
import {
  calcDistanceMeters,
  formatDistanceLabel
} from '../services/shrineSearchService.js';
import { useBackHandler } from '../contexts/BackHandlerContext.jsx';
import { emitToast } from '../utils/toast.js';

/**
 * ピンまたはカードをタップした際に画面下部からスムーズにスライドアップする
 * 「ホトカミ/Instagram連携・参拝日付編集・AI調査ボトムシート」
 * ★同じ社寺の複数御朱印登録・巡拝グループ分け・実物御朱印帳への振り分けに対応
 */
export default function SpotBottomSheet({
  spot,
  initialEntryId = '',
  closeActionRef = null,
  userLocation = null,
  visitRecord,
  favoriteRecord = null,
  allVisits = [],
  books = [],
  onClose,
  onSaved,
  onOpenAiSettings
}) {
  // この社寺でいただいた全御朱印レコード
  const placeVisits = React.useMemo(() => {
    if (!spot?.id) return [];
    const list = allVisits.filter(
      (v) => (v.placeId || v.spotId) === spot.id || v.spotId === spot.id
    );
    if (list.length === 0 && visitRecord) {
      return [visitRecord];
    }
    return list;
  }, [allVisits, spot?.id, visitRecord]);

  // 現在選択されている御朱印のエントリーID（御朱印帳から2枚目以降を開いた際も initialEntryId を維持）
  const [selectedEntryId, setSelectedEntryId] = useState(
    () => initialEntryId || visitRecord?.spotId || spot?.id || ''
  );
  const pendingNewEntryIdRef = useRef('');

  useEffect(() => {
    if (initialEntryId) {
      setSelectedEntryId(initialEntryId);
    }
  }, [initialEntryId]);

  useEffect(() => {
    if (placeVisits.length > 0) {
      if (pendingNewEntryIdRef.current) {
        const foundPending = placeVisits.find((v) => v.spotId === pendingNewEntryIdRef.current);
        if (foundPending) {
          pendingNewEntryIdRef.current = '';
          setSelectedEntryId(foundPending.spotId);
        }
        return;
      }
      const exists = placeVisits.find((v) => v.spotId === selectedEntryId);
      if (!exists) {
        setSelectedEntryId(placeVisits[0].spotId);
      }
    } else {
      setSelectedEntryId(spot?.id || '');
    }
  }, [spot?.id, placeVisits, selectedEntryId]);

  // 現在表示中の御朱印レコード
  const activeRecord =
    placeVisits.find((v) => v.spotId === selectedEntryId) ||
    visitRecord ||
    null;

  const [justStamped, setJustStamped] = useState(false);
  const [memoText, setMemoText] = useState('');
  const isMemoDirtyRef = useRef(false);
  const memoTextRef = useRef('');
  memoTextRef.current = memoText;
  const lastSavedMemoRef = useRef('');
  const [favMemoText, setFavMemoText] = useState('');
  const isFavMemoDirtyRef = useRef(false);
  const [isSavingFavMemo, setIsSavingFavMemo] = useState(false);
  const [visitedDateText, setVisitedDateText] = useState('');
  const [groupNameText, setGroupNameText] = useState('');
  const isGroupDirtyRef = useRef(false);
  const [selectedBookId, setSelectedBookId] = useState('');
  const [isSavingMemo, setIsSavingMemo] = useState(false);
  const [isUploading, setIsUploading] = useState(false);
  const [isRotating, setIsRotating] = useState(false);
  const [isLightboxOpen, setIsLightboxOpen] = useState(false);
  const [isEditingAddress, setIsEditingAddress] = useState(false);
  const [addressEditText, setAddressEditText] = useState(spot?.address || '');
  const [isFixingLocation, setIsFixingLocation] = useState(false);

  useEffect(() => {
    setAddressEditText(spot?.address || '');
    setIsEditingAddress(false);
  }, [spot?.id, spot?.address]);

  // 写真拡大ライトボックスが開いている場合、戻るボタンで閉じる（優先度20）
  useBackHandler({
    id: 'spot-photo-lightbox',
    isOpen: isLightboxOpen,
    onBack: () => setIsLightboxOpen(false),
    priority: 20
  });

  // AI機能用のローディング・エラーステート
  const [isGeneratingGuide, setIsGeneratingGuide] = useState(false);
  const [isAnalyzingPhoto, setIsAnalyzingPhoto] = useState(false);
  const [aiError, setAiError] = useState('');

  const fileInputRef = useRef(null);

  const isVisited = Boolean(activeRecord?.visited);
  const photoDataUrl = activeRecord?.photoDataUrl || null;
  const aiSpotGuide = activeRecord?.aiSpotGuide || null;
  const aiPhotoAnalysis = activeRecord?.aiPhotoAnalysis || null;
  const isShrine = spot?.type === 'shrine';

  // 対象レコード（spotId）が切り替わったときにフォーム全体を初期化
  useEffect(() => {
    isMemoDirtyRef.current = false;
    isGroupDirtyRef.current = false;
    const initMemo = activeRecord?.memo || '';
    lastSavedMemoRef.current = initMemo.trim();
    setMemoText(initMemo);
    setGroupNameText(activeRecord?.groupName || '');
    setSelectedBookId(activeRecord?.bookId || '');
    const todayStr = new Date().toLocaleDateString('ja-JP', {
      year: 'numeric',
      month: 'long',
      day: 'numeric'
    });
    setVisitedDateText(activeRecord?.visitedDate || todayStr);
    setJustStamped(false);
    setAiError('');
  }, [activeRecord?.spotId, spot?.id]);

  // 編集中でない場合のみ外部更新（同期等）のメモを反映（御朱印帳・グループ変更で入力中メモが巻き戻る不具合を防止）
  useEffect(() => {
    if (!isMemoDirtyRef.current) {
      const next = activeRecord?.memo || '';
      lastSavedMemoRef.current = next.trim();
      setMemoText(next);
    }
  }, [activeRecord?.memo]);

  useEffect(() => {
    if (!isGroupDirtyRef.current) {
      setGroupNameText(activeRecord?.groupName || '');
    }
  }, [activeRecord?.groupName]);

  useEffect(() => {
    setSelectedBookId(activeRecord?.bookId || '');
  }, [activeRecord?.bookId]);

  useEffect(() => {
    if (activeRecord?.visitedDate) {
      setVisitedDateText(activeRecord.visitedDate);
    }
  }, [activeRecord?.visitedDate]);

  useEffect(() => {
    if (!isFavMemoDirtyRef.current) {
      setFavMemoText(favoriteRecord?.memo || '');
    }
  }, [favoriteRecord?.spotId, favoriteRecord?.memo]);

  if (!spot) return null;

  // 紙吹雪（朱色・金色・和紙色）を舞わせる演出
  const triggerCelebrationConfetti = () => {
    confetti({
      particleCount: 65,
      spread: 70,
      origin: { y: 0.72 },
      colors: ['#c93a40', '#c5a059', '#fcfaf2', '#e6b422']
    });
  };

  // 現在対象のスポットオブジェクト（社寺IDとレコード個別IDを正確に紐付け）
  const currentSpotTarget = {
    ...spot,
    id: activeRecord?.spotId || spot.id,
    placeId: spot.id
  };

  // 「参拝済みにする」トグル処理
  const handleToggleVisited = async () => {
    const nextVisited = !isVisited;
    if (nextVisited) {
      setJustStamped(true);
      triggerCelebrationConfetti();
    } else {
      setJustStamped(false);
    }

    const updated = await saveVisitRecord(currentSpotTarget, {
      visited: nextVisited,
      visitedDate: visitedDateText,
      memo: memoText.trim(),
      groupName: groupNameText.trim(),
      bookId: selectedBookId,
      placeId: spot.id
    });
    isMemoDirtyRef.current = false;
    if (onSaved) onSaved(updated);
  };

  // 新しくこの社寺の2枚目・3枚目の御朱印を追加する処理
  const handleAddNewEntryForSameSpot = async () => {
    const newEntryId = createAdditionalEntryId(spot.id);
    const todayStr = new Date().toLocaleDateString('ja-JP', {
      year: 'numeric',
      month: 'long',
      day: 'numeric'
    });
    const newRecord = await saveVisitRecord(
      {
        ...spot,
        id: newEntryId,
        placeId: spot.id
      },
      {
        visited: true,
        visitedDate: todayStr,
        memo: '',
        photoDataUrl: null,
        placeId: spot.id,
        bookId: selectedBookId,
        groupName: groupNameText.trim()
      }
    );
    pendingNewEntryIdRef.current = newEntryId;
    setSelectedEntryId(newEntryId);
    isMemoDirtyRef.current = false;
    lastSavedMemoRef.current = '';
    setMemoText('');
    setVisitedDateText(todayStr);
    setJustStamped(true);
    triggerCelebrationConfetti();
    if (onSaved) onSaved(newRecord);
  };

  // 選択中の御朱印記録を削除する処理
  const handleDeleteCurrentEntry = async () => {
    const targetId = activeRecord?.spotId || spot.id;
    const ok = window.confirm(
      `この御朱印記録を削除しますか？\n（※登録した写真やメモが削除されます）`
    );
    if (!ok) return;
    await deleteVisitRecord(targetId);
    if (placeVisits.length <= 1) {
      onClose();
    } else {
      const remaining = placeVisits.filter((v) => v.spotId !== targetId);
      if (remaining.length > 0) setSelectedEntryId(remaining[0].spotId);
    }
  };

  // カレンダーから参拝日を変更した際の処理
  const handleDatePickerChange = async (e) => {
    const iso = e.target.value;
    if (!iso) return;
    const parts = iso.split('-');
    const formatted =
      parts.length === 3
        ? `${parts[0]}年${Number(parts[1])}月${Number(parts[2])}日`
        : iso;
    setVisitedDateText(formatted);

    const updated = await saveVisitRecord(currentSpotTarget, {
      visited: true,
      visitedDate: formatted,
      memo: memoText.trim(),
      groupName: groupNameText.trim(),
      bookId: selectedBookId,
      placeId: spot.id
    });
    isMemoDirtyRef.current = false;
    if (onSaved) onSaved(updated);
  };

  // カメラ撮影・ギャラリー画像のアップロード処理（IndexedDBへ永続化）
  const handlePhotoUpload = async (event) => {
    const file = event.target.files?.[0];
    if (!file) return;

    try {
      setIsUploading(true);
      const base64Url = await compressImageToBase64(file);
      setJustStamped(true);
      triggerCelebrationConfetti();

      const updated = await saveVisitRecord(currentSpotTarget, {
        visited: true,
        visitedDate: visitedDateText,
        photoDataUrl: base64Url,
        memo: memoText.trim(),
        groupName: groupNameText.trim(),
        bookId: selectedBookId,
        placeId: spot.id
      });
      isMemoDirtyRef.current = false;
      emitToast(`「${spot.name}」の御朱印写真を登録しました`);
      if (onSaved) onSaved(updated);
    } catch (error) {
      console.error('写真の保存に失敗しました:', error);
      alert('画像の読み込みに失敗しました。別の画像をお試しください。');
    } finally {
      setIsUploading(false);
      if (fileInputRef.current) {
        fileInputRef.current.value = '';
      }
    }
  };

  // 登録済み写真の削除
  const handleRemovePhoto = async () => {
    const updated = await saveVisitRecord(currentSpotTarget, {
      photoDataUrl: null,
      aiPhotoAnalysis: null
    });
    if (onSaved) onSaved(updated);
  };

  // 登録済み写真を90°回転して保存（見開き御朱印を横向きにする等）
  const handleRotatePhoto90 = async () => {
    if (!photoDataUrl || isRotating) return;
    try {
      setIsRotating(true);
      const rotated = await rotateBase64Image90(photoDataUrl, true);
      const updated = await saveVisitRecord(currentSpotTarget, {
        photoDataUrl: rotated
      });
      if (onSaved) onSaved(updated);
    } finally {
      setIsRotating(false);
    }
  };

  // 参拝メモ・所属グループ・御朱印帳の保存（blur＋click等の二重保存・二重トーストを防止）
  const handleSaveMemoAndMeta = async (customMemo, { silent = false, force = false } = {}) => {
    const targetText =
      typeof customMemo === 'string' ? customMemo.trim() : memoTextRef.current.trim();
    if (!force && targetText === lastSavedMemoRef.current && !isMemoDirtyRef.current) {
      return;
    }
    setIsSavingMemo(true);
    isMemoDirtyRef.current = false;
    lastSavedMemoRef.current = targetText;
    const updated = await saveVisitRecord(currentSpotTarget, {
      visited: isVisited || Boolean(targetText) || Boolean(photoDataUrl),
      visitedDate: visitedDateText,
      memo: targetText,
      groupName: groupNameText.trim(),
      bookId: selectedBookId,
      placeId: spot.id
    });
    setTimeout(() => setIsSavingMemo(false), 600);
    if (!silent) {
      emitToast('参拝メモを保存しました');
    }
    if (onSaved) onSaved(updated);
  };

  // シートを閉じる際に未保存の参拝メモ・行く前メモがあれば自動保存してから閉じる
  const handleCloseSheet = () => {
    if (isMemoDirtyRef.current) {
      const latestMemo = memoTextRef.current.trim();
      if (latestMemo !== lastSavedMemoRef.current) {
        handleSaveMemoAndMeta(latestMemo, { silent: false, force: true }).catch(() => {});
      }
    }
    if (isFavMemoDirtyRef.current && favoriteRecord) {
      isFavMemoDirtyRef.current = false;
      saveFavoriteSpot({ ...spot, id: favoriteRecord.spotId || spot.id }, { memo: favMemoText.trim() }).catch(() => {});
    }
    onClose();
  };

  if (closeActionRef) {
    closeActionRef.current = handleCloseSheet;
  }

  // お気に入り「行く前メモ」の保存（夫婦共有）
  const handleSaveFavMemo = async () => {
    if (!spot?.id) return;
    setIsSavingFavMemo(true);
    isFavMemoDirtyRef.current = false;
    await saveFavoriteSpot({ ...spot, id: favoriteRecord?.spotId || spot.id }, { memo: favMemoText.trim() });
    setTimeout(() => setIsSavingFavMemo(false), 600);
    emitToast('行く前メモを保存しました');
  };

  // Gemini AI機能1: 登録した御朱印写真の墨書・朱印をマルチモーダル解読
  const handleAnalyzePhotoWithAi = async () => {
    setAiError('');
    if (!getGeminiApiKey()) {
      onOpenAiSettings();
      return;
    }
    if (!photoDataUrl) return;

    try {
      setIsAnalyzingPhoto(true);
      const analysis = await analyzeGoshuinPhotoWithAi(spot, photoDataUrl);
      const nextMemo = memoText.trim() || analysis.summaryForMemo || '';
      setMemoText(nextMemo);

      const updated = await saveVisitRecord(currentSpotTarget, {
        visited: true,
        visitedDate: visitedDateText,
        aiPhotoAnalysis: analysis,
        memo: nextMemo,
        groupName: groupNameText.trim(),
        bookId: selectedBookId,
        placeId: spot.id
      });
      if (onSaved) onSaved(updated);
    } catch (err) {
      if (err.message === 'API_KEY_MISSING') {
        onOpenAiSettings();
      } else {
        setAiError(err.message || '御朱印写真のAI鑑定に失敗しました。');
      }
    } finally {
      setIsAnalyzingPhoto(false);
    }
  };

  // Gemini AI機能2: この寺社でもらえる実際の御朱印情報・由緒・Web情報を調査（選択中のエントリー currentSpotTarget へ保存）
  const handleGenerateSpotGuide = async () => {
    setAiError('');
    if (!getGeminiApiKey()) {
      onOpenAiSettings();
      return;
    }

    try {
      setIsGeneratingGuide(true);
      const guide = await generateSpotAiGuide(spot);
      const updated = await saveVisitRecord(currentSpotTarget, {
        aiSpotGuide: guide,
        placeId: spot.id
      });
      if (onSaved) onSaved(updated);
    } catch (err) {
      if (err.message === 'API_KEY_MISSING') {
        onOpenAiSettings();
      } else {
        setAiError(err.message || 'AI御朱印・寺社調査に失敗しました。');
      }
    } finally {
      setIsGeneratingGuide(false);
    }
  };

  // 住所を保存し、国土地理院APIで正確なピン位置を再算出してDB（全参拝記録＋お気に入り）へ反映
  const handleFixAddressAndLocation = async (customAddr = null) => {
    const targetAddr = (customAddr !== null ? customAddr : addressEditText).trim();
    if (!targetAddr) {
      emitToast('住所を入力してください', 'warn');
      return;
    }
    setIsFixingLocation(true);
    try {
      const geo = await geocodeJapaneseAddress(targetAddr, spot.name);
      if (!geo) {
        emitToast('入力された住所から位置を特定できませんでした。番地や市町村名をご確認ください', 'warn');
        return;
      }

      const nowIso = new Date().toISOString();
      const relatedVisits = placeVisits.length > 0 ? placeVisits : [];
      if (relatedVisits.length > 0) {
        await db.transaction('rw', db.visits, async () => {
          for (const rec of relatedVisits) {
            await db.visits.put({
              ...rec,
              address: targetAddr,
              lat: geo.lat,
              lng: geo.lng,
              updatedAt: nowIso
            });
          }
        });
      }

      if (favoriteRecord) {
        const nextPref = extractPrefectureFromSpot({ address: targetAddr, lat: geo.lat, lng: geo.lng });
        await saveFavoriteSpot(
          {
            ...spot,
            id: favoriteRecord.spotId || spot.id,
            address: targetAddr,
            lat: geo.lat,
            lng: geo.lng,
            prefecture:
              nextPref && nextPref !== '未分類' ? nextPref : favoriteRecord.prefecture
          },
          {
            address: targetAddr,
            lat: geo.lat,
            lng: geo.lng
          }
        );
      } else if (relatedVisits.length > 0) {
        import('../services/coupleSyncService.js')
          .then((mod) => {
            if (mod && typeof mod.syncCoupleIfConnectedThrottled === 'function') {
              mod.syncCoupleIfConnectedThrottled(500).catch(() => {});
            }
          })
          .catch(() => {});
      }

      setIsEditingAddress(false);
      if (onSaved) {
        onSaved({
          ...activeRecord,
          address: targetAddr,
          lat: geo.lat,
          lng: geo.lng
        });
      }
      emitToast(`📍 住所に合わせてピン位置を正確に更新しました`);
    } catch {
      emitToast('位置の更新中にエラーが発生しました', 'warn');
    } finally {
      setIsFixingLocation(false);
    }
  };

  const samples = spot.sampleGoshuin || [];
  const effectivePrefecture = favoriteRecord?.prefecture || '';
  const areaKeywords = extractSpotAreaKeywords(spot, effectivePrefecture);
  const realGoshuinLinks = buildRealGoshuinLinks(spot, effectivePrefecture);

  return (
    <div className="fixed inset-0 z-40 flex items-end justify-center bg-sumi/60 backdrop-blur-[2px] transition-opacity">
      {/* 背景タップで閉じる（未保存メモは自動保存） */}
      <div className="absolute inset-0" onClick={handleCloseSheet} />

      {/* ボトムシート本体（スマホ幅最適化） */}
      <div className="relative z-10 w-full max-w-[430px] max-h-[89vh] safe-modal-sheet washi-pattern rounded-t-3xl border-t-2 border-kin shadow-2xl flex flex-col animate-slide-up overflow-hidden">
        {/* 上部ドラッグバー＆ヘッダー（余分な空白をなくし、寺社名を横幅いっぱいで綺麗に表示） */}
        <div className="pt-2 pb-2.5 px-4 bg-washi/95 border-b border-washi-border shrink-0">
          <div className="w-10 h-1 bg-sumi/20 rounded-full mx-auto mb-2" />

          {/* 1行目：種別・御朱印有力バッジ・正確な現在地距離 ＆ 右側の「★お気に入り」「閉じる」ボタン */}
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-1.5 min-w-0 flex-wrap">
              <span
                className={`px-2 py-0.5 rounded-full text-[11px] font-bold text-washi whitespace-nowrap shrink-0 ${
                  isShrine ? 'bg-shuiro' : 'bg-tera'
                }`}
              >
                {isShrine ? '神社' : '寺院'}
              </span>
              {spot.hasGoshuin && (
                <span className="px-2 py-0.5 rounded-full text-[10px] font-serif font-bold bg-kin/25 text-sumi border border-kin/60 whitespace-nowrap shrink-0">
                  {spot.isSeed ? '御朱印定番' : '御朱印有力'}
                </span>
              )}
              {(() => {
                if (userLocation?.isFallback) {
                  return (
                    <span className="text-[10px] font-medium text-sumi-muted whitespace-nowrap">
                      GPS未測位
                    </span>
                  );
                }
                const hasCoords =
                  typeof userLocation?.lat === 'number' &&
                  typeof userLocation?.lng === 'number' &&
                  typeof spot?.lat === 'number' &&
                  typeof spot?.lng === 'number';
                const label = hasCoords
                  ? formatDistanceLabel(
                      calcDistanceMeters(userLocation.lat, userLocation.lng, spot.lat, spot.lng)
                    )
                  : spot.distanceLabel || (spot.distanceKm != null ? `${spot.distanceKm}km` : '');
                return label ? (
                  <span className="text-[11px] font-semibold text-kin-dark whitespace-nowrap">
                    現在地から {label}
                  </span>
                ) : null;
              })()}
            </div>

            <div className="flex items-center gap-1.5 shrink-0">
              {/* ★お気に入り登録ボタン（都道府県別管理・ルート作成用） */}
              <button
                type="button"
                onClick={async () => {
                  if (favoriteRecord) {
                    await removeFavoriteSpot(favoriteRecord.spotId || spot.id);
                    emitToast(`「${spot.name}」をお気に入りから解除しました`);
                  } else {
                    await saveFavoriteSpot(spot);
                    emitToast(`★「${spot.name}」をお気に入りに追加しました`);
                  }
                }}
                className={`flex items-center gap-1 px-2.5 py-1 rounded-xl text-[11px] font-serif font-bold transition active:scale-95 border whitespace-nowrap ${
                  favoriteRecord
                    ? 'bg-amber-400 text-sumi border-amber-600 shadow'
                    : 'bg-washi hover:bg-amber-50 text-sumi border-kin/60'
                }`}
                title="お気に入りに登録して都道府県別一覧＆最適ルート作成に追加"
              >
                <Star
                  className={`w-3.5 h-3.5 shrink-0 ${
                    favoriteRecord ? 'fill-sumi text-sumi' : 'text-amber-500'
                  }`}
                />
                <span>{favoriteRecord ? 'お気に入り済' : 'お気に入り'}</span>
              </button>

              <button
                type="button"
                onClick={handleCloseSheet}
                className="flex items-center gap-1 px-2.5 py-1 rounded-xl bg-sumi/10 hover:bg-sumi/20 text-sumi text-[11px] font-serif font-bold transition active:scale-95 border border-sumi/20 whitespace-nowrap"
                title="閉じる"
              >
                <span>閉じる</span>
                <X className="w-3.5 h-3.5 text-sumi shrink-0" />
              </button>
            </div>
          </div>

          {/* 2行目：横幅いっぱいで寺社名・読み・宗派をスッキリ表示 */}
          <div className="mt-1.5 w-full">
            <h2 className="font-serif font-black text-lg text-sumi tracking-wide leading-snug">
              {spot.name}
            </h2>
            {(spot.reading || spot.denomination) && (
              <p className="text-[11px] text-sumi-muted leading-snug mt-0.5">
                {[spot.reading, spot.denomination].filter(Boolean).join(' ・ ')}
              </p>
            )}
          </div>

          {/* お気に入り登録時の都道府県セレクター ＆ 行く前メモ（夫婦共有） */}
          {favoriteRecord && (
            <div className="mt-2 pt-1.5 border-t border-kin/30 space-y-1.5 text-xs">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] font-serif font-bold text-amber-700 flex items-center gap-1 whitespace-nowrap">
                  <Star className="w-3.5 h-3.5 fill-amber-500 text-amber-500 shrink-0" />
                  <span>お気に入り登録県:</span>
                </span>
                <select
                  value={favoriteRecord.prefecture || extractPrefectureFromSpot(spot)}
                  onChange={(e) => {
                    saveFavoriteSpot({ ...spot, id: favoriteRecord.spotId || spot.id }, { prefecture: e.target.value });
                    emitToast(`登録県を「${e.target.value}」に変更しました`);
                  }}
                  className="rounded-lg border border-amber-500/50 bg-washi px-2 py-0.5 text-xs font-serif font-bold text-sumi focus:outline-none"
                >
                  {ALL_PREFECTURES.map((pref) => (
                    <option key={pref} value={pref}>
                      {pref}
                    </option>
                  ))}
                </select>
              </div>

              <div className="flex items-center gap-1.5 min-w-0">
                <input
                  type="text"
                  value={favMemoText}
                  onChange={(e) => {
                    isFavMemoDirtyRef.current = true;
                    setFavMemoText(e.target.value);
                  }}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && !e.nativeEvent.isComposing && e.keyCode !== 229) {
                      handleSaveFavMemo();
                    }
                  }}
                  placeholder="行く前メモ（例: 受付9-16時 / 駐車場無料 / 切り絵）"
                  className="flex-1 min-w-0 w-0 rounded-lg border border-amber-400/60 bg-washi px-2 py-1 text-[11px] text-sumi focus:outline-none focus:border-shuiro"
                />
                <button
                  type="button"
                  onClick={handleSaveFavMemo}
                  className="px-2.5 py-1 rounded-lg bg-amber-500 hover:bg-amber-600 text-white text-[10px] font-serif font-bold shrink-0 active:scale-95 transition whitespace-nowrap"
                >
                  {isSavingFavMemo ? '保存済' : 'メモ保存'}
                </button>
              </div>
            </div>
          )}
        </div>

        {/* スクロール可能なコンテンツ領域（未参拝は「行く前クイック確認」最優先、参拝済は「自分の御朱印」最優先） */}
        <div className="flex-1 overflow-y-auto px-4 py-3.5 space-y-4">
          {aiError && (
            <div className="p-3 rounded-xl bg-shuiro-light border border-shuiro text-xs text-shuiro font-medium">
              {aiError}
            </div>
          )}

          {/* ★未参拝時：最上部にホトカミ・Instagram・Googleマップ経路案内を配置（スクロール不要で即確認） */}
          {!isVisited && !photoDataUrl && (
            <div className="rounded-2xl bg-washi border-2 border-kin/70 p-3.5 shadow-sm space-y-2.5">
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <h3 className="font-serif font-black text-sm text-sumi flex items-center gap-1.5">
                  <Search className="w-4 h-4 text-shuiro" />
                  行く前に御朱印・場所を確認
                </h3>
                <span className="text-[10px] px-2 py-0.5 rounded-full bg-shuiro/10 text-shuiro font-bold">
                  📍{extractSpotAreaKeywords(spot).areaLabel}
                </span>
              </div>

              <div className="grid grid-cols-2 gap-2">
                {realGoshuinLinks.map((link) => (
                  <a
                    key={link.id}
                    href={link.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="p-2.5 rounded-xl border border-washi-border bg-washi-dark/70 hover:border-kin transition flex flex-col justify-between group"
                  >
                    <div className="flex items-center justify-between gap-1 mb-1">
                      <span
                        className={`px-2 py-0.5 rounded-md text-[10px] font-bold ${link.badgeColor}`}
                      >
                        {link.label}
                      </span>
                      <ExternalLink className="w-3.5 h-3.5 text-sumi-muted group-hover:text-shuiro shrink-0" />
                    </div>
                    <p className="text-[11px] font-serif font-bold text-sumi leading-snug">
                      {link.subLabel}
                    </p>
                  </a>
                ))}
              </div>

              <div className="pt-1 border-t border-washi-border flex items-center justify-between gap-2 text-[11px] text-sumi-muted">
                <span className="flex items-center gap-1 min-w-0 truncate">
                  <MapPin className="w-3.5 h-3.5 text-shuiro shrink-0" />
                  <span className="truncate">{spot.address || '所在地情報'}</span>
                </span>
                <a
                  href={`https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(
                    `${spot.name} ${spot.address || ''}`
                  )}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-shuiro text-washi font-bold shrink-0 hover:opacity-90 text-[11px] whitespace-nowrap"
                >
                  Googleマップ <ExternalLink className="w-3 h-3" />
                </a>
              </div>
            </div>
          )}

          {/* ★1. まず最初に御朱印（複数枚切替タブ ＆ 自分が頂いた御朱印写真／登録エリア）を表示 */}
          <div className="rounded-2xl bg-washi border border-kin/50 p-3 shadow-sm space-y-3">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-serif font-bold text-sumi flex items-center gap-1.5">
                <Book className="w-4 h-4 text-shuiro shrink-0" />
                <span>この社寺の御朱印 ({placeVisits.length}枚)</span>
              </span>
              {placeVisits.filter((v) => v.visited).length > 0 && (
                <button
                  type="button"
                  onClick={handleAddNewEntryForSameSpot}
                  className="px-2.5 py-1 rounded-xl bg-shuiro/10 hover:bg-shuiro/20 text-shuiro border border-shuiro/40 text-[10px] font-serif font-bold flex items-center gap-1 active:scale-95 transition whitespace-nowrap shrink-0"
                  title="同じ神社・お寺で別の御朱印（限定御朱印や別日付）を追加"
                >
                  <PlusCircle className="w-3 h-3 text-shuiro" />
                  <span>別の御朱印を追加</span>
                </button>
              )}
            </div>

            {placeVisits.length > 1 && (
              <div className="flex gap-1.5 overflow-x-auto no-scrollbar">
                {placeVisits.map((v, idx) => {
                  const isCur = v.spotId === selectedEntryId;
                  const label = v.memo ? `「${v.memo.slice(0, 6)}」` : `御朱印 ${idx + 1}`;
                  return (
                    <button
                      key={v.spotId}
                      type="button"
                      onClick={() => {
                        if (isMemoDirtyRef.current && v.spotId !== selectedEntryId) {
                          handleSaveMemoAndMeta(memoTextRef.current, { silent: true, force: true }).catch(() => {});
                        }
                        setSelectedEntryId(v.spotId);
                      }}
                      className={`px-3 py-1 rounded-xl text-xs font-serif font-bold transition whitespace-nowrap flex items-center gap-1 ${
                        isCur
                          ? 'bg-shuiro text-washi shadow-sm'
                          : 'bg-washi-dark text-sumi-muted border border-washi-border hover:bg-washi'
                      }`}
                    >
                      <span>{label}</span>
                      {v.photoDataUrl && <span className="text-[10px]">📷</span>}
                    </button>
                  );
                })}
              </div>
            )}

            <input
              ref={fileInputRef}
              type="file"
              accept="image/*"
              onChange={handlePhotoUpload}
              className="hidden"
            />

            {photoDataUrl ? (
              <div className="space-y-2.5">
                <div
                  onClick={() => setIsLightboxOpen(true)}
                  className="relative w-full max-h-60 rounded-xl overflow-hidden bg-washi-dark border border-kin/50 flex items-center justify-center p-1.5 shadow-inner cursor-zoom-in group"
                  title="タップして御朱印をアップで拡大表示"
                >
                  <img
                    src={photoDataUrl}
                    alt={`${spot.name}の御朱印写真`}
                    className="w-full max-h-56 object-contain rounded-lg group-hover:scale-[1.02] transition"
                  />
                  <div className="absolute bottom-2 right-2 px-2.5 py-1 rounded-full bg-sumi/85 text-kin border border-kin/50 text-[10px] font-serif font-bold flex items-center gap-1 shadow">
                    <ZoomIn className="w-3 h-3" />
                    <span>タップで拡大</span>
                  </div>
                </div>

                <div className="space-y-2">
                  <div className="flex items-center justify-between gap-2 flex-wrap">
                    <button
                      type="button"
                      disabled={isRotating}
                      onClick={handleRotatePhoto90}
                      className="px-2.5 py-1 rounded-lg bg-washi-dark border border-kin/60 text-sumi font-serif font-bold text-[11px] flex items-center gap-1 shadow-sm active:scale-95 transition"
                    >
                      <RotateCw
                        className={`w-3 h-3 text-shuiro ${
                          isRotating ? 'animate-spin' : ''
                        }`}
                      />
                      <span>90°回転</span>
                    </button>

                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => fileInputRef.current?.click()}
                        className="px-2.5 py-1 rounded-lg bg-sumi text-washi text-[11px] font-bold flex items-center gap-1"
                      >
                        <Camera className="w-3 h-3 text-kin" />
                        <span>写真変更</span>
                      </button>
                      <button
                        type="button"
                        onClick={handleRemovePhoto}
                        className="text-[11px] text-shuiro flex items-center gap-0.5 hover:underline"
                      >
                        <Trash2 className="w-3 h-3" /> 削除
                      </button>
                    </div>
                  </div>

                  <button
                    type="button"
                    disabled={isAnalyzingPhoto}
                    onClick={handleAnalyzePhotoWithAi}
                    className="w-full py-2.5 px-3 rounded-xl bg-gradient-to-r from-shuiro to-shuiro-dark text-washi text-xs font-serif font-bold flex items-center justify-center gap-1.5 shadow-md active:scale-95 transition disabled:opacity-60"
                  >
                    {isAnalyzingPhoto ? (
                      <>
                        <Loader2 className="w-3.5 h-3.5 animate-spin text-kin" />
                        <span>AIが墨書・朱印を鑑定中...</span>
                      </>
                    ) : (
                      <>
                        <Wand2 className="w-3.5 h-3.5 text-kin" />
                        <span>{aiPhotoAnalysis ? 'AIで再鑑定する' : 'AIで御朱印の文字を解読'}</span>
                      </>
                    )}
                  </button>
                </div>

                {aiPhotoAnalysis && (
                  <div className="rounded-2xl bg-washi-dark/60 border border-kin p-3 shadow-sm space-y-2 text-xs">
                    <div className="flex items-center justify-between border-b border-washi-border pb-1.5">
                      <span className="font-serif font-black text-xs text-sumi flex items-center gap-1.5">
                        <BookOpenCheck className="w-4 h-4 text-shuiro" />
                        Gemini AI 御朱印鑑定書
                      </span>
                      <span className="text-[10px] px-2 py-0.5 rounded-full bg-kin/20 text-kin-dark font-bold">
                        端末保存済
                      </span>
                    </div>

                    <div>
                      <span className="font-bold text-shuiro">【墨書（揮毫）の解読】</span>
                      <p className="text-sumi mt-0.5 leading-relaxed">
                        {aiPhotoAnalysis.calligraphyReading}
                      </p>
                    </div>
                    <div>
                      <span className="font-bold text-kin-dark">【朱印・印章の読み取り】</span>
                      <p className="text-sumi mt-0.5 leading-relaxed">
                        {aiPhotoAnalysis.sealReading}
                      </p>
                    </div>
                    <div>
                      <span className="font-bold text-tera">【言葉の意味・ご利益】</span>
                      <p className="text-sumi mt-0.5 leading-relaxed">
                        {aiPhotoAnalysis.meaningAndBlessing}
                      </p>
                    </div>
                    <div className="pt-1 border-t border-washi-border text-[11px] text-sumi-muted italic">
                      書風評: {aiPhotoAnalysis.artisticImpression}
                    </div>
                  </div>
                )}
              </div>
            ) : (
              <button
                type="button"
                disabled={isUploading}
                onClick={() => fileInputRef.current?.click()}
                className="w-full py-3.5 px-4 rounded-2xl border-2 border-dashed border-kin bg-washi-dark/40 hover:bg-washi-dark/70 transition flex flex-col items-center justify-center gap-1 shadow-sm active:scale-[0.99]"
              >
                <div className="w-9 h-9 rounded-full bg-shuiro/10 text-shuiro flex items-center justify-center">
                  <Camera className="w-4 h-4" />
                </div>
                <span className="font-serif font-bold text-xs text-sumi">
                  {isUploading ? '写真を圧縮・保存中...' : '自分が頂いた御朱印写真を登録する'}
                </span>
                <span className="text-[10px] text-sumi-muted">
                  カメラ撮影またはアルバムから選択（登録後にAI文字解読可）
                </span>
              </button>
            )}
          </div>

          {/* ★2. その下に参拝ステータス・日付・実物御朱印帳・巡拝グループ */}
          <div className="relative rounded-2xl bg-washi-dark/80 border border-kin/40 p-3.5 shadow-inner overflow-hidden space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div className="min-w-0">
                <p className="text-[11px] font-bold text-sumi-muted mb-0.5">
                  参拝ステータス
                </p>
                <p className="font-serif font-bold text-xs sm:text-sm text-sumi">
                  {isVisited
                    ? `参拝済み（${visitedDateText}）`
                    : 'まだ参拝記録がありません'}
                </p>
              </div>

              <button
                type="button"
                onClick={handleToggleVisited}
                className={`px-3 py-2 rounded-xl font-serif font-bold text-xs flex items-center gap-1.5 shadow-md transition active:scale-95 shrink-0 whitespace-nowrap ${
                  isVisited
                    ? 'bg-shuiro text-washi border border-shuiro-dark'
                    : 'bg-sumi text-kin border border-kin/50 hover:bg-sumi-light'
                }`}
              >
                <Stamp className="w-3.5 h-3.5 shrink-0" />
                <span>{isVisited ? '参拝済（解除）' : '参拝済にする'}</span>
              </button>
            </div>

            {/* 参拝日（過去の日付変更）ピッカー */}
            <div className="flex items-center justify-between gap-2 pt-2 border-t border-washi-border text-xs">
              <span className="font-serif font-bold text-sumi flex items-center gap-1 whitespace-nowrap">
                <Calendar className="w-3.5 h-3.5 text-shuiro shrink-0" />
                <span>参拝日を指定:</span>
              </span>
              <input
                type="date"
                value={(() => {
                  const k = parseVisitedDateKey({ visitedDate: visitedDateText });
                  return k && k !== '9999-12-31' ? k : '';
                })()}
                onChange={handleDatePickerChange}
                className="rounded-lg border border-kin/50 bg-washi px-2.5 py-1 text-xs text-sumi focus:outline-none focus:border-shuiro"
              />
            </div>

            {isVisited && typeof window !== 'undefined' && window.parent && window.parent !== window && (
              <div className="pt-2 border-t border-washi-border">
                <button
                  type="button"
                  onClick={() => {
                    const dateKey = parseVisitedDateKey({ visitedDate: visitedDateText });
                    const isoDate = dateKey && dateKey !== '9999-12-31' ? dateKey : '';
                    try {
                      window.parent.postMessage(
                        {
                          type: 'life-hub:add-goshuin-calendar-event',
                          name: spot.name,
                          date: isoDate,
                          address: spot.address || '',
                          memo: (memoText || '').trim()
                        },
                        window.location.origin
                      );
                      emitToast(`📅 あしあとカレンダーへ「⛩️ ${spot.name} 参拝」を送信しました`);
                    } catch {
                      emitToast('カレンダー連携に失敗しました', 'warn');
                    }
                  }}
                  className="w-full py-2 px-3 rounded-xl bg-washi border border-kin/70 hover:border-shuiro text-sumi font-serif font-bold text-[11px] flex items-center justify-center gap-1.5 shadow-sm active:scale-95 transition"
                >
                  <Calendar className="w-3.5 h-3.5 text-shuiro shrink-0" />
                  <span>あしあとカレンダーに「⛩️ {spot.name} 参拝」を追加</span>
                </button>
              </div>
            )}

            {/* ★納める実物御朱印帳（冊）の選択 */}
            <div className="pt-2 border-t border-washi-border space-y-1.5 text-xs">
              <label className="font-serif font-bold text-sumi flex items-center gap-1.5">
                <Book className="w-3.5 h-3.5 text-kin-dark" />
                納める実物御朱印帳（冊）を指定:
              </label>
              <select
                value={selectedBookId}
                onChange={(e) => {
                  const nextBookId = e.target.value;
                  setSelectedBookId(nextBookId);
                  const extra = isMemoDirtyRef.current ? { memo: memoTextRef.current.trim() } : {};
                  if (isMemoDirtyRef.current) isMemoDirtyRef.current = false;
                  saveVisitRecord(currentSpotTarget, {
                    bookId: nextBookId,
                    ...extra
                  }).then((u) => onSaved && onSaved(u));
                }}
                className="w-full rounded-xl border border-kin/40 bg-washi px-3 py-1.5 text-xs font-serif font-bold text-sumi focus:outline-none focus:border-shuiro"
              >
                <option value="">（全体の御朱印帳・未分類）</option>
                {books.map((b) => (
                  <option key={b.id} value={b.id}>
                    📖 {b.name}
                  </option>
                ))}
              </select>
            </div>

            {/* ★巡拝グループ（例: 生田裔神八社めぐり、七福神めぐり など）の指定 */}
            <div className="pt-2 border-t border-washi-border space-y-1.5 text-xs">
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <label className="font-serif font-bold text-sumi flex items-center gap-1.5">
                  <Tag className="w-3.5 h-3.5 text-shuiro" />
                  巡拝グループ（八社めぐり等）:
                </label>
                {suggestGroupNameForSpot(spot.name) && (
                  <button
                    type="button"
                    onClick={() => {
                      const sg = suggestGroupNameForSpot(spot.name);
                      setGroupNameText(sg);
                      saveVisitRecord(currentSpotTarget, {
                        groupName: sg
                      }).then((u) => onSaved && onSaved(u));
                    }}
                    className="text-[10px] text-shuiro font-serif font-bold bg-shuiro/10 px-2 py-0.5 rounded-md hover:bg-shuiro/20"
                  >
                    ✦ おすすめ「{suggestGroupNameForSpot(spot.name).slice(0, 8)}…」を適用
                  </button>
                )}
              </div>
              <div className="flex gap-1.5 min-w-0">
                <input
                  type="text"
                  value={groupNameText}
                  onChange={(e) => {
                    isGroupDirtyRef.current = true;
                    setGroupNameText(e.target.value);
                  }}
                  placeholder="例：生田裔神八社めぐり、七福神めぐり"
                  className="flex-1 min-w-0 w-0 rounded-xl border border-kin/40 bg-washi px-3 py-1.5 text-xs font-serif text-sumi focus:outline-none focus:border-shuiro"
                />
                <button
                  type="button"
                  onClick={() => {
                    isGroupDirtyRef.current = false;
                    const extra = isMemoDirtyRef.current ? { memo: memoTextRef.current.trim() } : {};
                    if (isMemoDirtyRef.current) {
                      isMemoDirtyRef.current = false;
                      lastSavedMemoRef.current = memoTextRef.current.trim();
                    }
                    saveVisitRecord(currentSpotTarget, {
                      groupName: groupNameText.trim(),
                      ...extra
                    }).then((u) => {
                      emitToast('巡拝グループを反映しました');
                      if (onSaved) onSaved(u);
                    });
                  }}
                  className="px-3 py-1 rounded-xl bg-sumi text-kin text-xs font-bold shrink-0"
                >
                  反映
                </button>
              </div>

              {/* 既存・登録済みの巡拝グループ候補チップ */}
              {getAllCustomGroupNames(allVisits).length > 0 && (
                <div className="pt-1 space-y-1">
                  <p className="text-[10px] text-sumi-muted font-serif">
                    候補から選択:
                  </p>
                  <div className="flex flex-wrap gap-1 max-h-20 overflow-y-auto">
                    {getAllCustomGroupNames(allVisits).map((g) => (
                      <button
                        key={g}
                        type="button"
                        onClick={() => {
                          setGroupNameText(g);
                          saveVisitRecord(currentSpotTarget, {
                            groupName: g
                          }).then((u) => onSaved && onSaved(u));
                        }}
                        className={`text-[10px] px-2 py-0.5 rounded-lg border transition ${
                          groupNameText === g
                            ? 'bg-shuiro text-washi border-shuiro font-bold'
                            : 'bg-washi border-kin/30 text-sumi-muted hover:text-sumi hover:border-shuiro/40'
                        }`}
                      >
                        {g}
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </div>

            {isVisited && (
              <div
                key={justStamped ? 'stamped-fresh' : 'stamped-static'}
                className={`space-y-2 p-2.5 rounded-xl bg-shuiro-light border border-shuiro/30 ${
                  justStamped ? 'animate-stamp-pop' : ''
                }`}
              >
                <div className="flex items-center gap-3">
                  <div className="w-11 h-11 rounded-lg border-2 border-shuiro flex flex-col items-center justify-center bg-washi text-shuiro font-serif font-black leading-none shrink-0 shadow-sm rotate-[-8deg]">
                    <span className="text-[9px]">奉拝</span>
                    <span className="text-xs mt-0.5">参拝済</span>
                  </div>
                  <div className="text-xs text-sumi flex-1">
                    <p className="font-serif font-bold text-shuiro">
                      御朱印帳に参拝印が刻まれました（{visitedDateText}）
                    </p>
                  </div>
                </div>

                <div className="flex justify-end pt-1 border-t border-shuiro/20">
                  <button
                    type="button"
                    onClick={handleDeleteCurrentEntry}
                    className="px-3 py-1 rounded-lg bg-washi hover:bg-shuiro hover:text-washi text-shuiro border border-shuiro/40 text-[11px] font-serif font-bold flex items-center gap-1 transition active:scale-95"
                  >
                    <Trash2 className="w-3 h-3" />
                    <span>この御朱印記録を削除する</span>
                  </button>
                </div>
              </div>
            )}
          </div>

          {/* 参拝済み時：自分の御朱印の下にホトカミ公式Web・Instagram確認カードを配置 */}
          {(isVisited || photoDataUrl) && (
            <div className="rounded-2xl bg-washi border-2 border-kin/60 p-4 shadow-sm space-y-2.5">
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <h3 className="font-serif font-black text-sm text-sumi flex items-center gap-1.5">
                  <Search className="w-4 h-4 text-shuiro" />
                  ホトカミ・Instagramで御朱印を確認
                </h3>
                <span className="text-[10px] px-2 py-0.5 rounded-full bg-shuiro/10 text-shuiro font-bold">
                  📍{extractSpotAreaKeywords(spot).areaLabel}で同名除外
                </span>
              </div>

              <p className="text-[11px] text-sumi-muted leading-relaxed">
                ホトカミは所在地（{extractSpotAreaKeywords(spot).areaLabel}）を自動付与して同名神社を除外、Instagramはハッシュタグへ直接移動します。
              </p>

              <div className="grid grid-cols-2 gap-2 pt-1">
                {realGoshuinLinks.map((link) => (
                  <a
                    key={link.id}
                    href={link.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="p-3 rounded-xl border border-washi-border bg-washi-dark/70 hover:border-kin transition flex flex-col justify-between group"
                  >
                    <div className="flex items-center justify-between gap-1 mb-1.5">
                      <span
                        className={`px-2 py-0.5 rounded-md text-[10px] font-bold ${link.badgeColor}`}
                      >
                        {link.label}
                      </span>
                      <ExternalLink className="w-3.5 h-3.5 text-sumi-muted group-hover:text-shuiro shrink-0" />
                    </div>
                    <p className="text-[11px] font-serif font-bold text-sumi leading-snug">
                      {link.subLabel}
                    </p>
                  </a>
                ))}
              </div>
            </div>
          )}

          {/* Gemini 3.8 Flash + Google検索による「実在御朱印レポート＆寺社深掘り調査」 */}
          <div className="space-y-2.5">
            <div className="flex items-center justify-between">
              <h3 className="font-serif font-bold text-sm text-sumi flex items-center gap-1.5">
                <Globe className="w-4 h-4 text-shuiro" />
                AI＋Web検索で「もらえる御朱印の種類」を調査
              </h3>
            </div>

            {aiSpotGuide ? (
              <div className="rounded-2xl bg-washi border-2 border-kin p-4 space-y-3 text-xs shadow-sm">
                {Array.isArray(aiSpotGuide.realGoshuinList) &&
                  aiSpotGuide.realGoshuinList.length > 0 && (
                    <div className="space-y-2">
                      <span className="font-serif font-black text-xs text-shuiro block">
                        📖 Web・SNSで確認されている授与御朱印レポート
                      </span>
                      {aiSpotGuide.realGoshuinList.map((item, idx) => (
                        <div
                          key={idx}
                          className="p-3 rounded-xl bg-washi-dark border border-kin/40 space-y-1"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="font-serif font-bold text-sm text-sumi">
                              {item.name}
                            </span>
                            <span className="text-[10px] px-2 py-0.5 rounded bg-shuiro/10 text-shuiro font-bold shrink-0">
                              {item.feeAndStyle}
                            </span>
                          </div>
                          <p className="text-xs text-sumi-muted leading-relaxed">
                            {item.visualDetail}
                          </p>
                        </div>
                      ))}
                    </div>
                  )}

                {aiSpotGuide.webSearchSummary && (
                  <div className="p-3 rounded-xl bg-washi-dark/60 border border-washi-border space-y-1.5">
                    <span className="font-serif font-bold text-xs text-kin-dark block">
                      🔍 Googleリアルタイム検索結果まとめ
                    </span>
                    <p className="text-xs text-sumi leading-relaxed whitespace-pre-line">
                      {aiSpotGuide.webSearchSummary}
                    </p>
                    {Array.isArray(aiSpotGuide.webSources) &&
                      aiSpotGuide.webSources.length > 0 && (
                        <div className="pt-1.5 flex flex-wrap gap-1.5">
                          {aiSpotGuide.webSources.slice(0, 4).map((src, i) => (
                            <a
                              key={i}
                              href={src.uri}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-sumi text-kin text-[10px] hover:underline"
                            >
                              <ExternalLink className="w-2.5 h-2.5" />
                              <span className="truncate max-w-[150px]">{src.title}</span>
                            </a>
                          ))}
                        </div>
                      )}
                  </div>
                )}

                <div className="flex flex-wrap gap-1.5 pt-1">
                  {(aiSpotGuide.blessings || []).map((b, i) => (
                    <span
                      key={i}
                      className="px-2.5 py-0.5 rounded-full bg-shuiro/10 text-shuiro border border-shuiro/30 font-serif font-bold text-[11px]"
                    >
                      ✦ {b}
                    </span>
                  ))}
                </div>

                <div>
                  <span className="font-bold text-sumi">
                    ■ {isShrine ? '御祭神' : '御本尊'}:
                  </span>{' '}
                  <span className="text-sumi-muted">{aiSpotGuide.deityOrBuddha}</span>
                </div>

                <div>
                  <span className="font-bold text-sumi">■ 由緒と見どころ:</span>
                  <p className="text-sumi-muted mt-0.5 leading-relaxed">
                    {aiSpotGuide.historyAndHighlights}
                  </p>
                </div>

                <div className="p-2.5 rounded-xl bg-washi-dark border border-kin/30">
                  <span className="font-serif font-bold text-kin-dark block mb-0.5">
                    🖌️ 受付・拝受アドバイス（代表揮毫:「{aiSpotGuide.recommendedCalligraphy}」）
                  </span>
                  <p className="text-sumi-muted leading-relaxed">
                    {aiSpotGuide.goshuinAdvice}
                  </p>
                </div>
              </div>
            ) : (
              <button
                type="button"
                disabled={isGeneratingGuide}
                onClick={handleGenerateSpotGuide}
                className="w-full py-3.5 px-4 rounded-2xl bg-gradient-to-r from-sumi to-sumi-light text-washi border border-kin shadow-md flex items-center justify-center gap-2 font-serif font-bold text-xs active:scale-95 transition disabled:opacity-60"
              >
                {isGeneratingGuide ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin text-kin" />
                    <span>Gemini 3.8 FlashがWeb上の御朱印情報を検索・調査中...</span>
                  </>
                ) : (
                  <>
                    <Sparkles className="w-4 h-4 text-kin" />
                    <span>AI＋Web検索で「{spot.name}」の実在御朱印・初穂料・由緒を調べる</span>
                  </>
                )}
              </button>
            )}
          </div>

          {/* 伝統書式イメージ見本（参考） */}
          <div className="space-y-2.5">
            <h3 className="font-serif font-bold text-sm text-sumi flex items-center gap-1.5">
              <Sparkles className="w-4 h-4 text-kin-dark" />
              代表的な揮毫・墨書レイアウト見本
            </h3>

            <div className="space-y-3">
              {samples.map((sample) => (
                <div
                  key={sample.id}
                  className="rounded-2xl bg-washi border border-washi-border p-3.5 shadow-sm flex gap-3.5 items-center"
                >
                  <GoshuinSampleGraphic sample={sample} spotType={spot.type} compact />

                  <div className="flex-1 min-w-0">
                    <div className="flex flex-wrap items-center gap-1.5 mb-1">
                      <span className="px-2 py-0.5 rounded bg-kin/20 text-kin-dark text-[10px] font-bold">
                        {sample.badge}
                      </span>
                      <span className="text-[11px] font-semibold text-shuiro">
                        {sample.fee}
                      </span>
                    </div>
                    <h4 className="font-serif font-bold text-sm text-sumi leading-snug">
                      {sample.title}
                    </h4>
                    <p className="text-xs text-sumi-muted mt-1.5 leading-relaxed">
                      {sample.description}
                    </p>
                  </div>
                </div>
              ))}
            </div>
          </div>

          {/* 由緒・所在地情報＆住所からの位置再補正＆Googleマップアプリ連携 */}
          <div className="rounded-2xl bg-washi border border-washi-border p-3.5 space-y-2.5 text-xs">
            <p className="text-sumi leading-relaxed">{spot.description}</p>
            <div className="pt-2 border-t border-washi-border space-y-2">
              <div className="flex items-center justify-between gap-2 text-sumi-muted">
                <span className="flex items-center gap-1.5 min-w-0">
                  <MapPin className="w-3.5 h-3.5 text-shuiro shrink-0" />
                  <span className="break-all">{spot.address || '住所未設定'}</span>
                </span>
                <a
                  href={`https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(
                    `${spot.name} ${spot.address || ''}`.trim()
                  )}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-shuiro text-washi font-bold shrink-0 hover:opacity-90 whitespace-nowrap"
                >
                  Googleマップ <ExternalLink className="w-3 h-3" />
                </a>
              </div>

              {isEditingAddress ? (
                <div className="space-y-1.5 bg-washi-dark/70 p-2.5 rounded-xl border border-kin/50">
                  <label className="text-[10px] font-serif font-bold text-sumi block">
                    正確な住所を入力（国土地理院データでピン位置を補正します）
                  </label>
                  <input
                    type="text"
                    value={addressEditText}
                    onChange={(e) => setAddressEditText(e.target.value)}
                    placeholder="例：兵庫県神戸市中央区下山手通1-2-1"
                    className="w-full rounded-lg border border-kin/60 bg-washi px-2.5 py-1.5 text-xs text-sumi focus:outline-none focus:border-shuiro"
                  />
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      disabled={isFixingLocation}
                      onClick={() => handleFixAddressAndLocation()}
                      className="flex-1 py-1.5 rounded-lg bg-sumi text-kin font-serif font-bold text-[11px] flex items-center justify-center gap-1 active:scale-95 transition disabled:opacity-60"
                    >
                      {isFixingLocation ? (
                        <>
                          <Loader2 className="w-3 h-3 animate-spin" />
                          <span>補正中...</span>
                        </>
                      ) : (
                        <>
                          <Check className="w-3 h-3" />
                          <span>住所保存＆ピン位置を補正</span>
                        </>
                      )}
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setAddressEditText(spot.address || '');
                        setIsEditingAddress(false);
                      }}
                      className="px-3 py-1.5 rounded-lg bg-washi border border-washi-border text-sumi-muted text-[11px] font-bold"
                    >
                      キャンセル
                    </button>
                  </div>
                </div>
              ) : (
                <div className="flex items-center gap-1.5 flex-wrap">
                  <button
                    type="button"
                    disabled={isFixingLocation}
                    onClick={() => setIsEditingAddress(true)}
                    className="px-2.5 py-1 rounded-lg bg-washi-dark border border-kin/50 text-sumi font-serif font-bold text-[10px] flex items-center gap-1 active:scale-95 transition"
                  >
                    <MapPin className="w-3 h-3 text-shuiro" />
                    <span>住所を編集・ピン位置を補正</span>
                  </button>
                  {spot.address && (
                    <button
                      type="button"
                      disabled={isFixingLocation}
                      onClick={() => handleFixAddressAndLocation(spot.address)}
                      className="px-2.5 py-1 rounded-lg bg-sumi/90 text-kin border border-kin/40 font-serif font-bold text-[10px] flex items-center gap-1 active:scale-95 transition disabled:opacity-60"
                    >
                      {isFixingLocation ? (
                        <Loader2 className="w-3 h-3 animate-spin" />
                      ) : (
                        <Check className="w-3 h-3" />
                      )}
                      <span>今の住所で再測位</span>
                    </button>
                  )}
                </div>
              )}
            </div>
          </div>

          {/* 参拝メモ入力欄（入力後フォーカスアウト／閉じる時も自動保存・IME対応・二重保存防止） */}
          <div className="space-y-2 pb-2">
            <label className="font-serif font-bold text-sm text-sumi flex items-center gap-1.5">
              <NotebookPen className="w-4 h-4 text-kin-dark" />
              参拝ひとことメモ
            </label>
            <div className="flex gap-2 min-w-0">
              <input
                type="text"
                value={memoText}
                onChange={(e) => {
                  isMemoDirtyRef.current = true;
                  setMemoText(e.target.value);
                }}
                onBlur={() => {
                  if (isMemoDirtyRef.current) {
                    handleSaveMemoAndMeta(memoTextRef.current, { silent: false });
                  }
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !e.nativeEvent.isComposing && e.keyCode !== 229) {
                    handleSaveMemoAndMeta(memoTextRef.current, { silent: false });
                    e.currentTarget.blur();
                  }
                }}
                placeholder="例：明石海峡の景色が最高でした！限定御朱印を拝受"
                className="flex-1 min-w-0 w-0 rounded-xl border border-washi-border bg-washi px-3 py-2 text-xs text-sumi focus:outline-none focus:border-kin"
              />
              <button
                type="button"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => handleSaveMemoAndMeta(memoTextRef.current, { silent: false, force: true })}
                className="px-3.5 py-2 rounded-xl bg-sumi text-kin text-xs font-bold shrink-0 flex items-center gap-1 active:scale-95 transition"
              >
                {isSavingMemo ? (
                  <>
                    <Check className="w-3.5 h-3.5" /> 保存済
                  </>
                ) : (
                  'メモ保存'
                )}
              </button>
            </div>
          </div>

          {/* 前の画面（マップ）に戻るボタン */}
          <button
            type="button"
            onClick={handleCloseSheet}
            className="w-full py-2.5 rounded-2xl bg-sumi text-washi hover:bg-sumi-light font-serif font-bold text-xs flex items-center justify-center gap-1.5 active:scale-95 transition shadow"
          >
            <ChevronLeft className="w-3.5 h-3.5 text-kin" />
            <span>前の画面（マップ）に戻る</span>
          </button>
        </div>
      </div>

      {/* ★画像タップで開くアップ拡大＆見開き回転ライトボックス */}
      <GoshuinPhotoLightbox
        record={
          isLightboxOpen && photoDataUrl
            ? {
                spotId: currentSpotTarget.id,
                name: spot.name,
                type: spot.type,
                denomination: spot.denomination,
                address: spot.address,
                lat: spot.lat,
                lng: spot.lng,
                visitedDate: visitedDateText,
                photoDataUrl,
                memo: memoText
              }
            : null
        }
        onClose={() => setIsLightboxOpen(false)}
        onUpdatedRecord={(updated) => {
          if (onSaved) onSaved(updated);
        }}
      />
    </div>
  );
}
