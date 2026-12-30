import React, { useState, useEffect, useRef, useMemo } from 'react';
import confetti from 'canvas-confetti';
import {
  X,
  Camera,
  Calendar,
  MapPin,
  Sparkles,
  Wand2,
  Loader2,
  Check,
  Search,
  RotateCw,
  BookOpen,
  Layers,
  ChevronLeft,
  Trash2,
  AlertTriangle,
  History,
  Star,
  CheckCircle2
} from 'lucide-react';
import {
  db,
  saveVisitRecord,
  compressImageToBase64,
  rotateBase64Image90,
  createAdditionalEntryId,
  suggestGroupNameForSpot,
  getAllCustomGroupNames,
  formatLocalDateIso,
  toFiniteCoord,
  findRegisteredSimilarSpots,
  ALL_PREFECTURES,
  extractPrefectureFromSpot
} from '../db/database.js';
import {
  extractPastGoshuinFromPhoto,
  getGeminiApiKey
} from '../services/geminiService.js';
import {
  searchShrineCandidatesByName,
  inferSpotTypeFromName,
  calcDistanceMeters
} from '../services/shrineSearchService.js';
import { geocodeJapaneseAddress } from '../services/accurateGeocoder.js';
import MiniSpotMapPreview from './MiniSpotMapPreview.jsx';

/**
 * すでに持っている過去の御朱印を「写真・日付・場所（寺社名・所在地）」で
 * 自由にデジタル御朱印帳＆マップへ追加登録できるモーダルコンポーネント
 * ★神社・お寺の名前を入力すると全国の同名社寺を含めた「住所候補リスト」を自動表示します
 * ★実物の御朱印帳への振り分けや巡拝グループ設定にも対応
 */
export default function PastGoshuinModal({
  isOpen,
  onClose,
  allSpots = [],
  allVisits = [],
  favorites = [],
  books = [],
  defaultBookId = '',
  userLocation,
  onRegistered,
  onOpenAiSettings
}) {
  const [photoDataUrl, setPhotoDataUrl] = useState(null);
  const [spotName, setSpotName] = useState('');
  const [spotType, setSpotType] = useState('shrine'); // 'shrine' | 'temple'
  const [visitedDateIso, setVisitedDateIso] = useState(() => formatLocalDateIso());
  const [addressText, setAddressText] = useState('');
  const [memoText, setMemoText] = useState('');
  const [selectedBookId, setSelectedBookId] = useState('');
  const [groupNameText, setGroupNameText] = useState('');
  const [existingGroupNames, setExistingGroupNames] = useState([]);

  // 過去の登録済み同名・類似社寺候補の選択＆重複確認ステート
  const [selectedPastSpot, setSelectedPastSpot] = useState(null);
  const [duplicateConfirmTarget, setDuplicateConfirmTarget] = useState(null);

  // 全国社寺・同名神社の住所候補ステート（家で登録するため「都道府県で厳格絞り込み」を最優先）
  const [selectedPref, setSelectedPref] = useState('');
  const [areaFilter, setAreaFilter] = useState('');
  const [candidates, setCandidates] = useState([]);
  const [isSearchingCandidates, setIsSearchingCandidates] = useState(false);
  const [selectedCandidate, setSelectedCandidate] = useState(null);

  const [isCompressing, setIsCompressing] = useState(false);
  const [isAiReading, setIsAiReading] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [addToAshiatoCalendar, setAddToAshiatoCalendar] = useState(false);

  const fileInputRef = useRef(null);
  const wasOpenRef = useRef(false);
  const memoAutoFilledRef = useRef(false);
  const allSpotsRef = useRef(allSpots);
  const userLocationRef = useRef(userLocation);

  useEffect(() => {
    allSpotsRef.current = allSpots;
  }, [allSpots]);

  useEffect(() => {
    userLocationRef.current = userLocation;
  }, [userLocation]);

  // モーダルオープン時にフォームを初期化し、既存のグループ名一覧をDBから収集
  useEffect(() => {
    if (isOpen && !wasOpenRef.current) {
      wasOpenRef.current = true;
      setPhotoDataUrl(null);
      setSpotName('');
      setSpotType('shrine');
      setVisitedDateIso(formatLocalDateIso());
      setAddressText('');
      setMemoText('');
      memoAutoFilledRef.current = false;
      setGroupNameText('');
      setSelectedPref('');
      setAreaFilter('');
      setCandidates([]);
      setSelectedCandidate(null);
      setSelectedPastSpot(null);
      setDuplicateConfirmTarget(null);
      setAddToAshiatoCalendar(false);
      setErrorMsg('');

      const initialBook =
        defaultBookId && books.some((b) => b.id === defaultBookId)
          ? defaultBookId
          : books[0]?.id || '';
      setSelectedBookId(initialBook);

      db.visits.toArray().then((recs) => {
        setExistingGroupNames(getAllCustomGroupNames(recs));
      }).catch(() => {});
    } else if (!isOpen && wasOpenRef.current) {
      wasOpenRef.current = false;
    }
  }, [isOpen, defaultBookId, books]);

  // 選択中の御朱印帳が削除された場合のみ未分類へ戻す（ユーザーが「未分類」を選んだ場合は上書きしない）
  useEffect(() => {
    if (selectedBookId && !books.some((b) => b.id === selectedBookId)) {
      setSelectedBookId('');
    }
  }, [books, selectedBookId]);

  // 社寺名から巡拝グループ候補を算出
  const suggestedGroup = suggestGroupNameForSpot(spotName);

  // ★直近・よく行く都道府県チップ（前回登録県 → 履歴/お気に入り頻度順）
  const quickPrefChips = useMemo(() => {
    const counts = new Map();
    const bump = (pref, w = 1) => {
      if (pref && pref !== '未分類' && ALL_PREFECTURES.includes(pref)) {
        counts.set(pref, (counts.get(pref) || 0) + w);
      }
    };
    let lastPref = '';
    try {
      lastPref = localStorage.getItem('goshuin_last_pref_v1') || '';
    } catch {}
    if (lastPref) bump(lastPref, 100);
    (allVisits || []).forEach((v) => bump(extractPrefectureFromSpot(v), 2));
    (favorites || []).forEach((f) => bump(f.prefecture || extractPrefectureFromSpot(f), 3));
    return Array.from(counts.entries())
      .sort((a, b) => b[1] - a[1])
      .slice(0, 6)
      .map(([pref]) => pref);
  }, [allVisits, favorites, isOpen]);

  const lastUsedPref = useMemo(() => {
    try {
      return localStorage.getItem('goshuin_last_pref_v1') || '';
    } catch {
      return '';
    }
  }, [isOpen]);

  // ★「行きたい（未参拝）」リストからワンタップで選べるクイック候補（家で登録する時の最強ショートカット）
  const unvisitedFavoritePicks = useMemo(() => {
    const visitedIds = new Set(
      (allVisits || []).filter((v) => v && v.visited).map((v) => v.placeId || v.spotId)
    );
    return (favorites || [])
      .filter((f) => f && f.spotId && !visitedIds.has(f.spotId))
      .filter((f) => {
        if (!selectedPref) return true;
        const p = f.prefecture || extractPrefectureFromSpot(f);
        return p === selectedPref;
      })
      .slice(0, 12);
  }, [favorites, allVisits, selectedPref]);

  // 厳格な都道府県フィルタ（選択されている県と一致する候補のみ残す）
  const filterBySelectedPref = (list) => {
    if (!selectedPref) return list;
    return (list || []).filter((cand) => {
      const cp = cand.prefecture || extractPrefectureFromSpot(cand);
      const addr = String(cand.address || '');
      return cp === selectedPref || addr.includes(selectedPref);
    });
  };

  // ★過去にすでに登録済み（参拝済・お気に入り）の同じ名前・類似名の社寺候補をリアルタイム抽出
  const pastRegisteredMatches = useMemo(() => {
    const clean = spotName.trim();
    if (!clean) return [];
    return findRegisteredSimilarSpots(clean, allVisits, favorites);
  }, [spotName, allVisits, favorites]);

  // YYYY-MM-DD を「2026年10月18日」形式に整形
  const formatJapaneseDate = (isoStr) => {
    if (!isoStr) return '記録済';
    const parts = isoStr.split('-');
    if (parts.length !== 3) return isoStr;
    return `${parts[0]}年${Number(parts[1])}月${Number(parts[2])}日`;
  };

  // 同じ社寺＋同じ日付で既に登録済みかチェック
  const formattedTargetDate = formatJapaneseDate(visitedDateIso);
  const isSameDateAlreadyRegistered = Boolean(
    selectedPastSpot &&
      selectedPastSpot.visitDates?.includes(formattedTargetDate)
  );

  // 神社・お寺の名前（または都道府県・市区町村絞り込み）が入力されたら住所候補を自動検索
  useEffect(() => {
    if (!isOpen) return;
    const cleanName = spotName.trim();
    if (cleanName.length < 2) {
      setCandidates([]);
      setIsSearchingCandidates(false);
      return;
    }

    let cancelled = false;
    const controller = new AbortController();
    setIsSearchingCandidates(true);
    const effectiveArea = [selectedPref, areaFilter.trim()].filter(Boolean).join(' ');

    const timer = setTimeout(async () => {
      try {
        const list = await searchShrineCandidatesByName(
          cleanName,
          effectiveArea,
          allSpotsRef.current,
          userLocationRef.current,
          {
            signal: controller.signal,
            onPartialResults: (partial) => {
              if (!cancelled && Array.isArray(partial) && partial.length > 0) {
                const filteredPartial = filterBySelectedPref(partial);
                if (filteredPartial.length > 0) setCandidates(filteredPartial);
              }
            }
          }
        );
        if (!cancelled) {
          setCandidates(filterBySelectedPref(list));
        }
      } catch {
        if (!cancelled) {
          setCandidates([]);
        }
      } finally {
        if (!cancelled) {
          setIsSearchingCandidates(false);
        }
      }
    }, 320);

    return () => {
      cancelled = true;
      controller.abort();
      clearTimeout(timer);
    };
  }, [spotName, selectedPref, areaFilter, isOpen]);

  if (!isOpen) return null;

  // 過去の登録済み社寺候補をタップしたときの反映処理（重複登録防止・2枚目以降の確実な紐づけ）
  const handleSelectPastSpot = (pastItem) => {
    setSelectedPastSpot(pastItem);
    setDuplicateConfirmTarget(null);
    setSelectedCandidate({
      id: pastItem.placeId || pastItem.id,
      name: pastItem.name,
      type: pastItem.type,
      denomination: pastItem.denomination,
      address: pastItem.address,
      lat: pastItem.lat,
      lng: pastItem.lng,
      sampleGoshuin: pastItem.sampleGoshuin
    });
    setSpotName(pastItem.name);
    setSpotType(pastItem.type || inferSpotTypeFromName(pastItem.name, spotType));
    if (pastItem.address) setAddressText(pastItem.address);
    if (pastItem.groupName && !groupNameText.trim()) {
      setGroupNameText(pastItem.groupName);
    }
  };

  // 写真選択時の処理
  const handleFileChange = async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setErrorMsg('');
    try {
      setIsCompressing(true);
      const base64 = await compressImageToBase64(file);
      setPhotoDataUrl(base64);
    } catch {
      setErrorMsg('画像の読み込みに失敗しました。');
    } finally {
      setIsCompressing(false);
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  // 見開き御朱印などで写真が縦向きになっている場合に90°回転する処理
  const handleRotatePhoto = async () => {
    if (!photoDataUrl || isCompressing) return;
    try {
      setIsCompressing(true);
      const rotated = await rotateBase64Image90(photoDataUrl, true);
      setPhotoDataUrl(rotated);
    } catch {
      setErrorMsg('写真の回転に失敗しました。');
    } finally {
      setIsCompressing(false);
    }
  };

  // AIで御朱印写真から「神社・お寺の名前」「日付」「場所」「メモ」を自動入力
  const handleAiAutoFill = async () => {
    if (!photoDataUrl) return;
    if (!getGeminiApiKey()) {
      onOpenAiSettings();
      return;
    }
    setErrorMsg('');
    try {
      setIsAiReading(true);
      const result = await extractPastGoshuinFromPhoto(photoDataUrl);
      if (result.spotName) {
        setSpotName(result.spotName);
        setSelectedCandidate(null);
        setAreaFilter('');
      }
      if (result.spotType === 'shrine' || result.spotType === 'temple') {
        setSpotType(result.spotType);
      }
      if (result.visitedDateISO && /^\d{4}-\d{2}-\d{2}$/.test(result.visitedDateISO)) {
        setVisitedDateIso(result.visitedDateISO);
      }
      if (result.estimatedAddress) setAddressText(result.estimatedAddress);
      if (result.memoSummary && (!memoText.trim() || memoAutoFilledRef.current)) {
        setMemoText(result.memoSummary);
        memoAutoFilledRef.current = true;
      }
    } catch (err) {
      if (err.message === 'API_KEY_MISSING') {
        onOpenAiSettings();
      } else {
        setErrorMsg(err.message || 'AI自動読み取りに失敗しました。手入力でも登録できます。');
      }
    } finally {
      setIsAiReading(false);
    }
  };

  // 住所候補をタップしたときの反映処理
  const handleSelectCandidate = (cand) => {
    setSelectedCandidate(cand);
    setSelectedPastSpot(null);
    setDuplicateConfirmTarget(null);
    setSpotName(cand.name);
    setSpotType(cand.type || inferSpotTypeFromName(cand.name, spotType));
    setAddressText(cand.address || '');
    const pref = cand.prefecture || extractPrefectureFromSpot(cand);
    if (pref && pref !== '未分類' && ALL_PREFECTURES.includes(pref)) {
      setSelectedPref(pref);
    }
  };

  // ★行きたい（未参拝）リストからワンタップ選択（名前・住所・座標が100%一致）
  const handlePickFavoriteSpot = (fav) => {
    if (!fav) return;
    const pref = fav.prefecture || extractPrefectureFromSpot(fav);
    if (pref && pref !== '未分類' && ALL_PREFECTURES.includes(pref)) {
      setSelectedPref(pref);
    }
    setSelectedPastSpot({
      id: fav.spotId,
      placeId: fav.spotId,
      name: fav.name,
      type: fav.type || 'shrine',
      address: fav.address || '',
      lat: fav.lat,
      lng: fav.lng,
      prefecture: pref,
      isFavorite: true,
      isVisited: false,
      visitCount: 0,
      visitDates: []
    });
    setSelectedCandidate({
      id: fav.spotId,
      name: fav.name,
      type: fav.type || 'shrine',
      address: fav.address || '',
      prefecture: pref,
      lat: fav.lat,
      lng: fav.lng
    });
    setDuplicateConfirmTarget(null);
    setSpotName(fav.name || '');
    setSpotType(fav.type || inferSpotTypeFromName(fav.name || '', spotType));
    setAddressText(fav.address || '');
  };

  // 手動で今すぐ候補を再検索するボタン用
  const handleManualSearchCandidates = async () => {
    const cleanName = spotName.trim();
    if (!cleanName) return;
    setIsSearchingCandidates(true);
    const effectiveArea = [selectedPref, areaFilter.trim()].filter(Boolean).join(' ');
    try {
      const list = await searchShrineCandidatesByName(
        cleanName,
        effectiveArea,
        allSpots,
        userLocation
      );
      setCandidates(filterBySelectedPref(list));
    } finally {
      setIsSearchingCandidates(false);
    }
  };

  // 入力された寺社・選択された過去候補/住所候補をもとに保存
  const executeSaveRecord = async ({ forcedPastSpot = null, allowNewSeparateSpot = false } = {}) => {
    const cleanName = spotName.trim();
    if (!cleanName) {
      setErrorMsg('神社・お寺の名前を入力してください。');
      return;
    }

    const activePastSpot = forcedPastSpot || selectedPastSpot;

    // 重複登録ガード：過去の完全一致社寺があるのに未選択のまま登録しようとした場合、確認パネルを表示
    if (!activePastSpot && !allowNewSeparateSpot) {
      const exactPast = pastRegisteredMatches.find((m) => m.isExactMatch);
      if (exactPast) {
        const cleanAddr = addressText.trim();
        const isClearlyDifferentPref =
          cleanAddr &&
          exactPast.prefecture &&
          exactPast.prefecture !== '未分類' &&
          !cleanAddr.includes(exactPast.prefecture) &&
          /(?:北海道|東京都|(?:京都|大阪)府|.{2,3}県)/.test(cleanAddr);
        if (!isClearlyDifferentPref) {
          setDuplicateConfirmTarget(exactPast);
          return;
        }
      }
    }

    setDuplicateConfirmTarget(null);
    setIsSaving(true);
    setErrorMsg('');

    try {
      let targetSpot = null;

      // 0. 過去の登録済み社寺を明示的に選んだ場合はその placeId・座標を確実に再利用（2枚目以降として紐づけ）
      if (activePastSpot) {
        targetSpot = {
          id: activePastSpot.placeId || activePastSpot.id,
          name: cleanName,
          type: spotType,
          denomination:
            activePastSpot.denomination ||
            (spotType === 'shrine' ? '神道（神社）' : '仏教（寺院）'),
          address: addressText.trim() || activePastSpot.address || '日本',
          lat: toFiniteCoord(activePastSpot.lat),
          lng: toFiniteCoord(activePastSpot.lng),
          description: 'マイ御朱印帳に登録された参拝スポットです。',
          sampleGoshuin: activePastSpot.sampleGoshuin || []
        };
      }

      // 1. ユーザーが住所候補リストから選択している場合はその座標・住所を優先使用
      if (
        !targetSpot &&
        selectedCandidate &&
        selectedCandidate.name === cleanName &&
        typeof selectedCandidate.lat === 'number' &&
        typeof selectedCandidate.lng === 'number'
      ) {
        // 既存スポットに同一IDまたは同座標のものがあればそれを利用
        const matchedExisting = allSpots.find(
          (s) =>
            s.id === selectedCandidate.id ||
            (Math.abs(s.lat - selectedCandidate.lat) < 0.002 &&
              Math.abs(s.lng - selectedCandidate.lng) < 0.002 &&
              s.name === cleanName)
        );

        if (matchedExisting) {
          targetSpot = {
            ...matchedExisting,
            type: spotType,
            address: addressText.trim() || matchedExisting.address
          };
        } else {
          targetSpot = {
            id: selectedCandidate.id.startsWith('local-')
              ? `custom-${Date.now()}`
              : selectedCandidate.id,
            name: cleanName,
            type: spotType,
            denomination:
              selectedCandidate.denomination ||
              (spotType === 'shrine' ? '神道（神社）' : '仏教（寺院）'),
            address: addressText.trim() || selectedCandidate.address || '日本',
            lat: selectedCandidate.lat,
            lng: selectedCandidate.lng,
            description: 'マイ御朱印帳に追加登録された参拝スポットです。',
            sampleGoshuin: selectedCandidate.sampleGoshuin || [
              {
                id: `custom-sample-${Date.now()}`,
                title: `御朱印「${cleanName}」`,
                badge: 'マイ御朱印帳登録',
                fee: '拝受済',
                calligraphy: cleanName.slice(0, 4),
                subText: formatJapaneseDate(visitedDateIso),
                stampText: `${cleanName.slice(0, 3)}印`,
                motif: spotType === 'shrine' ? 'torii' : 'lotus',
                description: `${cleanName}にて拝受した御朱印の記録です。`
              }
            ]
          };
        }
      }

      // 2. 候補未選択の場合は、既存スポット一覧で名前＆住所が一致するものを探す（別社寺として新規登録指定時はスキップ）
      if (!targetSpot && !allowNewSeparateSpot) {
        const cleanAddr = addressText.trim();
        const sameNameSpots = allSpots.filter(
          (s) =>
            s.name === cleanName ||
            (s.name || '').replace(/（.*?）|\(.*?\)/g, '') === cleanName
        );
        let existingSpot = null;
        if (cleanAddr) {
          existingSpot =
            sameNameSpots.find((s) => {
              const sAddr = (s.address || '').trim();
              if (!sAddr) return false;
              return sAddr.includes(cleanAddr) || cleanAddr.includes(sAddr);
            }) || null;
        } else if (sameNameSpots.length === 1) {
          existingSpot = sameNameSpots[0];
        }
        if (existingSpot) {
          targetSpot = {
            ...existingSpot,
            type: spotType,
            address: cleanAddr || existingSpot.address
          };
        }
      }

      // 3. まだtargetSpotが決まっていない場合は、国土地理院（GSI）優先の高精度ジオコーダーで正確な座標を取得
      if (!targetSpot) {
        const cleanAddr = addressText.trim();
        const geo = await geocodeJapaneseAddress(cleanAddr, cleanName);
        const lat = geo ? toFiniteCoord(geo.lat) : undefined;
        const lng = geo ? toFiniteCoord(geo.lng) : undefined;
        const resolvedAddr = cleanAddr || geo?.matchedTitle || '日本';

        targetSpot = {
          id: `custom-${Date.now()}`,
          name: cleanName,
          type: spotType,
          denomination: spotType === 'shrine' ? '神道（神社）' : '仏教（寺院）',
          address: resolvedAddr,
          lat,
          lng,
          description: 'マイ御朱印帳に追加登録された参拝スポットです。',
          sampleGoshuin: [
            {
              id: `custom-sample-${Date.now()}`,
              title: `御朱印「${cleanName}」`,
              badge: 'マイ御朱印帳登録',
              fee: '拝受済',
              calligraphy: cleanName.slice(0, 4),
              subText: formatJapaneseDate(visitedDateIso),
              stampText: `${cleanName.slice(0, 3)}印`,
              motif: spotType === 'shrine' ? 'torii' : 'lotus',
              description: `${cleanName}にて拝受した御朱印の記録です。`
            }
          ]
        };
      } else {
        // 既存候補・選択候補を使った場合も、住所が入力されていればGSI番地座標と大きくズレていないか検証して補正
        const finalAddr = (addressText.trim() || targetSpot.address || '').trim();
        const addrEditedByUser =
          Boolean(addressText.trim()) &&
          selectedCandidate &&
          addressText.trim() !== (selectedCandidate.address || '').trim();
        const missingCoord =
          toFiniteCoord(targetSpot.lat) === undefined ||
          toFiniteCoord(targetSpot.lng) === undefined;

        if (finalAddr && (addrEditedByUser || missingCoord)) {
          const geo = await geocodeJapaneseAddress(finalAddr, cleanName);
          if (geo) {
            targetSpot = {
              ...targetSpot,
              address: finalAddr,
              lat: geo.lat,
              lng: geo.lng
            };
          }
        } else if (finalAddr) {
          const geo = await geocodeJapaneseAddress(finalAddr, cleanName);
          if (geo && geo.precision === 'banchi') {
            const dist = calcDistanceMeters(targetSpot.lat, targetSpot.lng, geo.lat, geo.lng);
            if (dist > 600) {
              targetSpot = {
                ...targetSpot,
                lat: geo.lat,
                lng: geo.lng
              };
            }
          }
        }
      }

      // 同一社寺で既に登録があるかどうかをチェックし、複数登録の場合は新IDを発行
      const existingRecord = await db.visits.get(targetSpot.id);
      let actualSpotToSave = targetSpot;
      if (existingRecord && existingRecord.visited) {
        actualSpotToSave = {
          ...targetSpot,
          id: createAdditionalEntryId(targetSpot.id),
          placeId: targetSpot.id
        };
      }

      // IndexedDB（Dexie.js）に永続保存
      const savedRecord = await saveVisitRecord(actualSpotToSave, {
        visited: true,
        visitedDate: formatJapaneseDate(visitedDateIso),
        photoDataUrl: photoDataUrl || undefined,
        memo: memoText.trim(),
        bookId: selectedBookId || '',
        groupName: groupNameText.trim(),
        placeId: targetSpot.id
      });

      confetti({
        particleCount: 70,
        spread: 75,
        origin: { y: 0.65 },
        colors: ['#c93a40', '#c5a059', '#fcfaf2']
      });

      // 次回以降（同じ日の2枚目登録）が爆速になるよう都道府県を記憶
      const savedPref = extractPrefectureFromSpot(targetSpot) || selectedPref;
      if (savedPref && savedPref !== '未分類' && ALL_PREFECTURES.includes(savedPref)) {
        try { localStorage.setItem('goshuin_last_pref_v1', savedPref); } catch {}
      }

      // あしあと統合連携：裏でGoogleドライブ自動バックアップ予約 ＋ 希望時のみカレンダーへ参拝記録を追加
      try {
        if (typeof window !== 'undefined' && window.parent && window.parent !== window) {
          window.parent.postMessage({ type: 'life-hub:goshuin-updated' }, window.location.origin);
          if (addToAshiatoCalendar) {
            window.parent.postMessage(
              {
                type: 'life-hub:add-goshuin-calendar-event',
                name: targetSpot.name,
                date: visitedDateIso,
                address: targetSpot.address || '',
                memo: memoText.trim()
              },
              window.location.origin
            );
          }
        }
      } catch {
        // ignore
      }

      // フォームをリセットして閉じる
      setPhotoDataUrl(null);
      setSpotName('');
      setAddressText('');
      setSelectedPref('');
      setAreaFilter('');
      setMemoText('');
      setGroupNameText('');
      setCandidates([]);
      setSelectedCandidate(null);
      setSelectedPastSpot(null);
      setDuplicateConfirmTarget(null);
      setAddToAshiatoCalendar(false);
      if (onRegistered) onRegistered(targetSpot, savedRecord);
      onClose();
    } catch (err) {
      setErrorMsg('保存中にエラーが発生しました: ' + (err.message || ''));
    } finally {
      setIsSaving(false);
    }
  };

  const handleSubmit = (e) => {
    e.preventDefault();
    executeSaveRecord();
  };

  return (
    <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-sumi/75 backdrop-blur-sm">
      <div className="absolute inset-0" onClick={onClose} />

      <div className="relative z-10 w-full max-w-[430px] max-h-[92vh] safe-modal-sheet washi-pattern rounded-t-3xl sm:rounded-3xl border-t-2 sm:border-2 border-kin shadow-2xl flex flex-col animate-slide-up overflow-hidden">
        {/* スマホ用シートグラブハンドル */}
        <div className="w-full flex justify-center pt-2 pb-1 bg-sumi sm:hidden">
          <div className="w-12 h-1 rounded-full bg-washi/30" />
        </div>

        {/* ヘッダー: 左に戻るボタン、右に閉じるボタン */}
        <div className="bg-sumi text-washi px-3 sm:px-5 py-3 border-b border-kin/40 flex items-center justify-between shrink-0 gap-2">
          {/* 左: 戻るボタン */}
          <button
            type="button"
            onClick={onClose}
            className="flex items-center gap-1 px-2.5 py-1.5 rounded-xl bg-washi/10 hover:bg-washi/20 text-washi text-xs font-serif font-bold active:scale-95 transition border border-washi/20"
            title="前の画面に戻る"
          >
            <ChevronLeft className="w-4 h-4 text-kin" />
            <span>戻る</span>
          </button>

          {/* 中央: タイトル */}
          <div className="flex items-center gap-1.5 min-w-0">
            <div className="w-6 h-6 rounded-lg bg-shuiro border border-kin flex items-center justify-center font-serif font-black text-xs text-washi shrink-0">
              追
            </div>
            <h2 className="font-serif font-bold text-xs sm:text-sm tracking-wide text-washi truncate">
              御朱印の登録
            </h2>
          </div>

          {/* 右: 閉じるボタン */}
          <button
            type="button"
            onClick={onClose}
            className="flex items-center gap-1 px-2.5 py-1.5 rounded-xl bg-shuiro/30 hover:bg-shuiro/50 text-washi text-xs font-serif font-bold active:scale-95 transition border border-shuiro/50"
            title="閉じる"
          >
            <span>閉じる</span>
            <X className="w-4 h-4 text-washi" />
          </button>
        </div>

        {/* フォーム本体 */}
        <form onSubmit={handleSubmit} className="flex-1 overflow-y-auto overflow-x-hidden p-4 sm:p-5 space-y-4 text-xs text-sumi">
          {errorMsg && (
            <div className="p-3 rounded-xl bg-shuiro-light border border-shuiro text-shuiro font-medium">
              {errorMsg}
            </div>
          )}

          {/* 1. 御朱印の写真登録＆AI自動読み取り */}
          <div className="space-y-2">
            <label className="font-serif font-bold text-sm flex items-center gap-1.5">
              <Camera className="w-4 h-4 text-shuiro" />
              1. 御朱印の写真を選択
            </label>

            <input
              ref={fileInputRef}
              type="file"
              accept="image/*"
              onChange={handleFileChange}
              className="hidden"
            />

            {photoDataUrl ? (
              <div className="jabara-card p-3 rounded-2xl space-y-2.5">
                <div className="w-full max-h-48 rounded-xl overflow-hidden bg-washi-dark border border-kin/50 flex items-center justify-center p-1 shadow-inner">
                  <img
                    src={photoDataUrl}
                    alt="登録する御朱印"
                    className="w-full max-h-44 object-contain rounded-lg"
                  />
                </div>
                <div className="space-y-2">
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      disabled={isCompressing}
                      onClick={handleRotatePhoto}
                      className="flex-1 py-2 px-2 rounded-xl bg-washi border border-kin text-sumi font-serif font-bold text-[11px] flex items-center justify-center gap-1 shadow-sm active:scale-95 transition"
                    >
                      <RotateCw className="w-3.5 h-3.5 text-shuiro shrink-0" />
                      <span>90°回転</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => fileInputRef.current?.click()}
                      className="flex-1 py-2 px-2 rounded-xl bg-sumi text-washi text-[11px] font-bold flex items-center justify-center gap-1 active:scale-95 transition"
                    >
                      <Camera className="w-3.5 h-3.5 text-kin shrink-0" />
                      <span>変更</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => setPhotoDataUrl(null)}
                      className="py-2 px-2.5 rounded-xl bg-washi border border-shuiro/40 text-shuiro text-[11px] font-bold flex items-center justify-center gap-1 active:scale-95 transition shrink-0"
                      title="選択した写真を解除"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      <span>解除</span>
                    </button>
                  </div>

                  {/* AIで写真から名前・日付を自動入力する便利ボタン */}
                  <button
                    type="button"
                    disabled={isAiReading}
                    onClick={handleAiAutoFill}
                    className="w-full py-2.5 px-3 rounded-xl bg-gradient-to-r from-shuiro to-shuiro-dark text-washi font-serif font-bold text-xs flex items-center justify-center gap-1.5 shadow-md active:scale-95 transition disabled:opacity-60"
                  >
                    {isAiReading ? (
                      <>
                        <Loader2 className="w-3.5 h-3.5 animate-spin text-kin" />
                        AIが写真から寺社名・日付を読取中...
                      </>
                    ) : (
                      <>
                        <Wand2 className="w-3.5 h-3.5 text-kin" />
                        AIで写真から寺社名・日付を自動入力
                      </>
                    )}
                  </button>
                </div>
              </div>
            ) : (
              <button
                type="button"
                disabled={isCompressing}
                onClick={() => fileInputRef.current?.click()}
                className="w-full py-4 px-4 rounded-2xl border-2 border-dashed border-kin bg-washi hover:bg-washi-dark/60 transition flex flex-col items-center justify-center gap-1 shadow-sm"
              >
                <div className="w-10 h-10 rounded-full bg-shuiro/10 text-shuiro flex items-center justify-center">
                  <Camera className="w-5 h-5" />
                </div>
                <span className="font-serif font-bold text-sm text-sumi">
                  {isCompressing ? '写真を読み込み中...' : 'スマホから御朱印の写真を選ぶ・撮影する'}
                </span>
                <span className="text-[10px] text-sumi-muted">
                  ※写真を選ぶと、AIで書かれている寺社名や日付の自動読み取りもできます
                </span>
              </button>
            )}
          </div>

          {/* 2. 神社・お寺の名前と全国の同名社寺・住所候補検索 */}
          <div className="space-y-2.5">
            <label className="font-serif font-bold text-sm flex items-center gap-1.5">
              <Sparkles className="w-4 h-4 text-kin-dark" />
              2. 場所をしぼって神社・お寺を選ぶ
            </label>

            {/* ★家で登録する時の最重要UI：先に「都道府県」で厳格に絞り込む（同名社寺の場所違いを防止） */}
            <div className="rounded-2xl border border-kin/50 bg-washi-dark/70 p-2.5 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] font-serif font-bold text-sumi flex items-center gap-1">
                  <MapPin className="w-3.5 h-3.5 text-shuiro shrink-0" />
                  <span>都道府県で絞る{selectedPref ? `（${selectedPref}のみ表示）` : ''}</span>
                </span>
                {selectedPref && (
                  <button
                    type="button"
                    onClick={() => setSelectedPref('')}
                    className="text-[10px] font-bold text-shuiro underline shrink-0"
                  >
                    解除
                  </button>
                )}
              </div>

              {quickPrefChips.length > 0 && (
                <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5 no-scrollbar">
                  {quickPrefChips.map((pref) => {
                    const active = selectedPref === pref;
                    const isLast = pref === lastUsedPref;
                    return (
                      <button
                        key={pref}
                        type="button"
                        onClick={() => setSelectedPref(active ? '' : pref)}
                        className={`px-2.5 py-1 rounded-full text-[11px] font-serif font-bold whitespace-nowrap shrink-0 border transition ${
                          active
                            ? 'bg-shuiro text-washi border-shuiro shadow-sm'
                            : 'bg-washi text-sumi border-kin/40 hover:border-shuiro/60'
                        }`}
                      >
                        {isLast ? '前回:' : ''}{pref.replace(/(都|府|県)$/, '')}
                      </button>
                    );
                  })}
                </div>
              )}

              <div className="grid grid-cols-2 gap-1.5">
                <select
                  value={selectedPref}
                  onChange={(e) => setSelectedPref(e.target.value)}
                  className="w-full rounded-xl border border-kin/40 bg-washi px-2.5 py-1.5 text-[11px] font-serif font-bold text-sumi focus:outline-none focus:border-shuiro"
                >
                  <option value="">全国（すべて表示）</option>
                  {ALL_PREFECTURES.map((pref) => (
                    <option key={pref} value={pref}>{pref}</option>
                  ))}
                </select>
                <input
                  type="text"
                  value={areaFilter}
                  onChange={(e) => setAreaFilter(e.target.value)}
                  placeholder="市区町村 (例: 明石市)"
                  className="w-full min-w-0 rounded-xl border border-kin/40 bg-washi px-2.5 py-1.5 text-[11px] text-sumi focus:outline-none focus:border-shuiro"
                />
              </div>
            </div>

            {/* ★行きたい（未参拝）からワンタップ選択（名前・住所・ピン位置が100%一致） */}
            {unvisitedFavoritePicks.length > 0 && (
              <div className="space-y-1">
                <span className="text-[10px] font-serif font-bold text-violet-800 flex items-center gap-1">
                  <Star className="w-3 h-3 fill-amber-400 text-amber-500 shrink-0" />
                  <span>★行きたいリストから1タップで選ぶ{selectedPref ? `（${selectedPref}）` : ''}</span>
                </span>
                <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5 no-scrollbar">
                  {unvisitedFavoritePicks.map((fav) => {
                    const isPicked = selectedPastSpot?.id === fav.spotId;
                    return (
                      <button
                        key={fav.spotId}
                        type="button"
                        onClick={() => handlePickFavoriteSpot(fav)}
                        className={`px-2.5 py-1 rounded-full text-[11px] font-serif font-bold whitespace-nowrap shrink-0 border transition ${
                          isPicked
                            ? 'bg-violet-600 text-white border-violet-600 shadow-sm'
                            : 'bg-violet-50 text-violet-900 border-violet-300 hover:bg-violet-100'
                        }`}
                      >
                        {fav.name}
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => setSpotType('shrine')}
                className={`py-2 rounded-xl font-serif font-bold text-xs border transition ${
                  spotType === 'shrine'
                    ? 'bg-shuiro text-washi border-shuiro shadow-sm'
                    : 'bg-washi text-sumi-muted border-washi-border'
                }`}
              >
                ⛩️ 神社
              </button>
              <button
                type="button"
                onClick={() => setSpotType('temple')}
                className={`py-2 rounded-xl font-serif font-bold text-xs border transition ${
                  spotType === 'temple'
                    ? 'bg-tera text-washi border-tera shadow-sm'
                    : 'bg-washi text-sumi-muted border-washi-border'
                }`}
              >
                ☸️ 寺院（お寺）
              </button>
            </div>

            <div className="flex items-center gap-1.5 w-full min-w-0">
              <input
                type="text"
                value={spotName}
                onChange={(e) => {
                  const val = e.target.value;
                  setSpotName(val);
                  setSelectedCandidate(null);
                  setSelectedPastSpot(null);
                  setDuplicateConfirmTarget(null);
                  if (val.trim()) {
                    setSpotType(inferSpotTypeFromName(val, spotType));
                  }
                }}
                placeholder="例：住吉神社、生田神社、清水寺"
                required
                className="flex-1 min-w-0 w-0 rounded-xl border border-washi-border bg-washi px-3 py-2 text-xs font-serif font-bold text-sumi focus:outline-none focus:border-shuiro"
              />
              <button
                type="button"
                onClick={handleManualSearchCandidates}
                disabled={isSearchingCandidates || !spotName.trim()}
                className="px-2.5 py-2 rounded-xl bg-sumi text-kin font-serif font-bold text-xs flex items-center gap-1 shrink-0 disabled:opacity-40 active:scale-95 transition whitespace-nowrap"
                title="全国の神社・お寺から住所候補を検索"
              >
                {isSearchingCandidates ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
                ) : (
                  <Search className="w-3.5 h-3.5 shrink-0" />
                )}
                <span>候補検索</span>
              </button>
            </div>

            {/* ★過去の登録済み同名・類似社寺候補ボックス（誤って重複登録するのを防止） */}
            {pastRegisteredMatches.length > 0 && (
              <div className="rounded-2xl border-2 border-amber-500 bg-amber-50/95 p-3 space-y-2 shadow-sm">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-serif font-bold text-[11px] text-amber-950 flex items-center gap-1.5">
                    <History className="w-3.5 h-3.5 text-amber-700 shrink-0" />
                    <span>
                      過去に同じ名前・似た名前の登録があります（{pastRegisteredMatches.length}件）
                    </span>
                  </span>
                  {selectedPastSpot && (
                    <button
                      type="button"
                      onClick={() => {
                        setSelectedPastSpot(null);
                        setSelectedCandidate(null);
                      }}
                      className="text-[10px] font-bold text-amber-800 underline shrink-0"
                    >
                      紐づけ解除
                    </button>
                  )}
                </div>

                <p className="text-[10px] text-amber-900/85 leading-relaxed">
                  同じ社寺の2枚目以降（またはお気に入りからの参拝記録）の場合は、下の過去候補をタップすると重複登録を防いで住所・ピン位置もそのまま引き継げます。
                </p>

                <div className="max-h-44 overflow-y-auto space-y-1.5 pr-0.5">
                  {pastRegisteredMatches.map((item) => {
                    const isPicked = selectedPastSpot?.id === item.id;
                    return (
                      <button
                        key={item.id}
                        type="button"
                        onClick={() => handleSelectPastSpot(item)}
                        className={`w-full text-left p-2 rounded-xl border transition flex items-center gap-2.5 ${
                          isPicked
                            ? 'bg-amber-200/80 border-shuiro ring-1 ring-shuiro shadow-sm'
                            : 'bg-washi border-amber-300/80 hover:border-amber-500'
                        }`}
                      >
                        {item.thumbnail ? (
                          <img
                            src={item.thumbnail}
                            alt={item.name}
                            className="w-10 h-12 rounded-lg object-cover border border-kin/50 shrink-0 bg-washi-dark"
                          />
                        ) : (
                          <div className="w-10 h-12 rounded-lg bg-washi-dark border border-kin/40 flex items-center justify-center shrink-0 text-sm">
                            {item.type === 'temple' ? '☸️' : '⛩️'}
                          </div>
                        )}

                        <div className="min-w-0 flex-1 space-y-0.5">
                          <div className="flex items-center gap-1 flex-wrap">
                            {item.isVisited && (
                              <span className="inline-flex items-center gap-0.5 px-1.5 py-0.2 rounded bg-shuiro text-washi text-[9px] font-bold">
                                <CheckCircle2 className="w-2.5 h-2.5" />
                                参拝済 {item.visitCount}枚
                              </span>
                            )}
                            {item.isFavorite && (
                              <span className="inline-flex items-center gap-0.5 px-1.5 py-0.2 rounded bg-violet-600 text-white text-[9px] font-bold">
                                <Star className="w-2.5 h-2.5 fill-amber-300 text-amber-300" />
                                お気に入り
                              </span>
                            )}
                            {item.prefecture && item.prefecture !== '未分類' && (
                              <span className="px-1.5 py-0.2 rounded bg-kin/25 text-sumi font-serif font-bold text-[9px]">
                                {item.prefecture}
                              </span>
                            )}
                            <span className="font-serif font-bold text-xs text-sumi truncate">
                              {item.name}
                            </span>
                          </div>

                          <p className="text-[10px] text-sumi-muted truncate flex items-center gap-1">
                            <MapPin className="w-2.5 h-2.5 text-shuiro shrink-0" />
                            <span>{item.address || '住所未設定'}</span>
                          </p>

                          {item.visitDates.length > 0 && (
                            <p className="text-[9px] text-amber-900 font-medium truncate">
                              過去の拝受日: {item.visitDates.slice(0, 2).join(' / ')}
                              {item.visitDates.length > 2 ? ` ほか${item.visitDates.length - 2}件` : ''}
                            </p>
                          )}
                        </div>

                        <span
                          className={`px-2 py-1 rounded-full text-[10px] font-serif font-bold shrink-0 whitespace-nowrap ${
                            isPicked
                              ? 'bg-shuiro text-washi'
                              : 'bg-sumi text-kin'
                          }`}
                        >
                          {isPicked ? '✓ 紐づけ中' : item.isVisited ? '2枚目追加' : 'これを選ぶ'}
                        </span>
                      </button>
                    );
                  })}
                </div>

                {selectedPastSpot && (
                  <div className="rounded-xl bg-washi border border-shuiro/40 px-2.5 py-1.5 text-[10px] text-sumi flex items-center gap-1.5">
                    <Check className="w-3.5 h-3.5 text-shuiro shrink-0" />
                    <span>
                      既存の「<strong>{selectedPastSpot.name}</strong>」に紐づけて登録します（住所・ピン位置もそのまま保持）
                    </span>
                  </div>
                )}

                {isSameDateAlreadyRegistered && (
                  <div className="rounded-xl bg-shuiro/10 border border-shuiro/50 px-2.5 py-1.5 text-[10px] text-shuiro font-bold flex items-center gap-1.5">
                    <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                    <span>
                      同じ日付（{formattedTargetDate}）の御朱印がすでに登録済みです。別種類の御朱印（限定等）ならそのまま登録できます。
                    </span>
                  </div>
                )}
              </div>
            )}

            {/* ★複数候補（同名神社・お寺の全国住所リスト）表示ボックス */}
            {spotName.trim().length >= 2 && (
              <div className="rounded-2xl border-2 border-kin/50 bg-washi-dark/90 p-3 space-y-2 shadow-inner">
                <div className="flex items-center justify-between gap-2 flex-wrap">
                  <span className="font-serif font-bold text-[11px] text-sumi flex items-center gap-1">
                    <MapPin className="w-3.5 h-3.5 text-shuiro shrink-0" />
                    <span>
                      住所候補{selectedPref ? `（${selectedPref}のみ` : '（全国'}{candidates.length > 0 ? `・${candidates.length}件` : ''}）
                    </span>
                  </span>
                </div>

                {isSearchingCandidates ? (
                  <div className="py-3 text-center text-[11px] text-sumi-muted flex items-center justify-center gap-1.5">
                    <Loader2 className="w-3.5 h-3.5 animate-spin text-shuiro" />
                    <span>{selectedPref ? `${selectedPref}の` : '全国の'}「{spotName.trim()}」を検索中...</span>
                  </div>
                ) : candidates.length === 0 ? (
                  <p className="text-[11px] text-sumi-muted py-1.5">
                    {selectedPref
                      ? `${selectedPref}で一致する候補が見つかりませんでした。「全国」に切り替えるか、下の「4. 場所・住所」に直接入力できます。`
                      : '一致する候補が見つかりませんでした。上の都道府県や市区町村で絞るか、下の「4. 場所・住所」に直接入力できます。'}
                  </p>
                ) : (
                  <>
                    <div className="max-h-48 overflow-y-auto space-y-1.5 pr-0.5">
                      {candidates.map((cand) => {
                        const isSelected = selectedCandidate?.id === cand.id;
                        return (
                          <button
                            key={cand.id}
                            type="button"
                            onClick={() => handleSelectCandidate(cand)}
                            className={`w-full text-left p-2.5 rounded-xl border transition flex items-start justify-between gap-2 ${
                              isSelected
                                ? 'bg-shuiro/10 border-shuiro ring-1 ring-shuiro shadow-sm'
                                : 'bg-washi border-kin/30 hover:border-shuiro/60'
                            }`}
                          >
                            <div className="min-w-0 flex-1">
                              <div className="flex items-center gap-1.5 flex-wrap">
                                <span
                                  className={`px-1.5 py-0.5 rounded text-[9px] font-bold text-washi ${
                                    cand.type === 'shrine' ? 'bg-shuiro' : 'bg-tera'
                                  }`}
                                >
                                  {cand.type === 'shrine' ? '神社' : '寺院'}
                                </span>
                                {cand.prefecture && (
                                  <span className="px-1.5 py-0.5 rounded bg-kin/25 text-sumi font-serif font-bold text-[10px]">
                                    {cand.prefecture}
                                  </span>
                                )}
                                <span className="font-serif font-bold text-xs text-sumi">
                                  {cand.name}
                                </span>
                              </div>
                              <p className="text-[11px] text-sumi-muted mt-1 flex items-center gap-1 break-all">
                                <MapPin className="w-3 h-3 text-shuiro shrink-0" />
                                <span>{cand.address}</span>
                              </p>
                            </div>

                            <div className="shrink-0 self-center">
                              {isSelected ? (
                                <span className="inline-flex items-center gap-0.5 px-2 py-1 rounded-full bg-shuiro text-washi text-[10px] font-bold">
                                  <Check className="w-3 h-3" /> 選択中
                                </span>
                              ) : (
                                <span className="px-2 py-1 rounded-full bg-washi-dark border border-kin/40 text-sumi text-[10px] font-serif font-bold">
                                  選択
                                </span>
                              )}
                            </div>
                          </button>
                        );
                      })}
                    </div>
                  </>
                )}
              </div>
            )}

            {/* ★登録前のミニ地図プレビュー（選んだ場所が本当に合っているか1秒で目視確認！） */}
            {selectedCandidate && Number.isFinite(Number(selectedCandidate.lat)) && Number.isFinite(Number(selectedCandidate.lng)) && (
              <MiniSpotMapPreview
                lat={selectedCandidate.lat}
                lng={selectedCandidate.lng}
                name={selectedCandidate.name || spotName}
                address={selectedCandidate.address || addressText}
                type={selectedCandidate.type || spotType}
              />
            )}
          </div>

          {/* 3. 参拝日（日付） */}
          <div className="space-y-1.5">
            <label className="font-serif font-bold text-sm flex items-center gap-1.5">
              <Calendar className="w-4 h-4 text-shuiro" />
              3. 参拝した日付（もらった日順で御朱印帳に並びます）
            </label>
            <input
              type="date"
              value={visitedDateIso}
              onChange={(e) => setVisitedDateIso(e.target.value)}
              className="w-full rounded-xl border border-washi-border bg-washi px-3.5 py-2.5 text-xs font-medium text-sumi focus:outline-none focus:border-shuiro"
            />
          </div>

          {/* 4. 場所（都道府県・市区町村・住所） */}
          <div className="space-y-1.5">
            <label className="font-serif font-bold text-sm flex items-center gap-1.5">
              <MapPin className="w-4 h-4 text-tera" />
              4. 場所・住所（上の候補を選ぶと自動入力されます）
            </label>
            <input
              type="text"
              value={addressText}
              onChange={(e) => setAddressText(e.target.value)}
              placeholder="例：兵庫県神戸市中央区下山手通1丁目（手入力・編集も可）"
              className="w-full rounded-xl border border-washi-border bg-washi px-3.5 py-2 text-xs text-sumi focus:outline-none focus:border-kin"
            />
          </div>

          {/* 5. ひとことメモ */}
          <div className="space-y-1.5">
            <label className="font-serif font-bold text-sm flex items-center gap-1.5">
              5. 思い出・ひとことメモ（任意）
            </label>
            <input
              type="text"
              value={memoText}
              onChange={(e) => {
                setMemoText(e.target.value);
                memoAutoFilledRef.current = false;
              }}
              placeholder="例：家族旅行で参拝。限定の切り絵御朱印を拝受"
              className="w-full rounded-xl border border-washi-border bg-washi px-3.5 py-2 text-xs text-sumi focus:outline-none focus:border-kin"
            />
          </div>

          {/* 6. 実物の御朱印帳の選択 */}
          <div className="space-y-1.5">
            <label className="font-serif font-bold text-sm flex items-center gap-1.5">
              <BookOpen className="w-4 h-4 text-kin-dark" />
              6. 収める御朱印帳（冊）（任意）
            </label>
            {books && books.length > 0 ? (
              <select
                value={selectedBookId}
                onChange={(e) => setSelectedBookId(e.target.value)}
                className="w-full rounded-xl border border-washi-border bg-washi px-3 py-2 text-xs text-sumi focus:outline-none focus:border-kin"
              >
                <option value="">未分類（全体の御朱印帳のみに表示）</option>
                {books.map((b) => (
                  <option key={b.id} value={b.id}>
                    📖 {b.name}
                  </option>
                ))}
              </select>
            ) : (
              <p className="text-[11px] text-sumi-muted bg-washi-dark/40 p-2.5 rounded-xl border border-washi-border">
                ※実物の御朱印帳（表紙・裏表紙登録）は、画面下の「御朱印帳」タブで作成できます。
              </p>
            )}
          </div>

          {/* 7. 巡拝グループ設定 */}
          <div className="space-y-1.5">
            <div className="flex items-center justify-between">
              <label className="font-serif font-bold text-sm flex items-center gap-1.5">
                <Layers className="w-4 h-4 text-shuiro" />
                7. 巡拝グループ名（任意）
              </label>
              {suggestedGroup && groupNameText !== suggestedGroup && (
                <button
                  type="button"
                  onClick={() => setGroupNameText(suggestedGroup)}
                  className="text-[10px] text-shuiro font-bold bg-shuiro/10 hover:bg-shuiro/20 px-2 py-0.5 rounded-full border border-shuiro/30 transition flex items-center gap-1"
                >
                  <Sparkles className="w-3 h-3" />
                  「{suggestedGroup}」を設定
                </button>
              )}
            </div>
            <input
              type="text"
              value={groupNameText}
              onChange={(e) => setGroupNameText(e.target.value)}
              placeholder="例：生田裔神八社めぐり、七福神めぐり など"
              className="w-full rounded-xl border border-washi-border bg-washi px-3.5 py-2 text-xs text-sumi focus:outline-none focus:border-kin"
            />
            <div className="pt-1 space-y-1">
              <p className="text-[10px] text-sumi-muted font-serif">
                候補からワンタップで選択:
              </p>
              <div className="flex flex-wrap gap-1 max-h-20 overflow-y-auto">
                {existingGroupNames.map((g) => (
                  <button
                    key={g}
                    type="button"
                    onClick={() => setGroupNameText(g)}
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
          </div>

          {/* 重複確認インラインパネル（登録済みの完全一致社寺があるのに未選択のまま登録ボタンを押したとき表示） */}
          {duplicateConfirmTarget && (
            <div className="rounded-2xl border-2 border-shuiro bg-shuiro-light/95 p-3.5 space-y-2.5 shadow-md animate-slide-up">
              <div className="flex items-start gap-2">
                <AlertTriangle className="w-4 h-4 text-shuiro shrink-0 mt-0.5" />
                <div className="space-y-1 text-[11px] text-sumi">
                  <p className="font-serif font-black text-xs text-shuiro">
                    同じ名前の社寺がすでに登録されています
                  </p>
                  <p className="leading-relaxed">
                    登録済み: <strong>{duplicateConfirmTarget.name}</strong>
                    {duplicateConfirmTarget.address ? `（${duplicateConfirmTarget.address}）` : ''}
                    {duplicateConfirmTarget.visitDates?.length > 0
                      ? ` / 過去参拝: ${duplicateConfirmTarget.visitDates[0]}`
                      : ''}
                  </p>
                  <p className="text-[10px] text-sumi-muted">
                    間違い登録を防ぐため、どちらとして登録するか選んでください。
                  </p>
                </div>
              </div>
              <div className="grid grid-cols-1 gap-1.5">
                <button
                  type="button"
                  disabled={isSaving}
                  onClick={() => executeSaveRecord({ forcedPastSpot: duplicateConfirmTarget })}
                  className="w-full py-2.5 px-3 rounded-xl bg-shuiro text-washi font-serif font-bold text-xs flex items-center justify-center gap-1.5 shadow active:scale-95 transition"
                >
                  <Check className="w-3.5 h-3.5 text-kin" />
                  <span>
                    既存の「{duplicateConfirmTarget.name}」に
                    {duplicateConfirmTarget.isVisited ? '2枚目以降として追加' : '参拝済として登録'}
                  </span>
                </button>
                <button
                  type="button"
                  disabled={isSaving}
                  onClick={() => executeSaveRecord({ allowNewSeparateSpot: true })}
                  className="w-full py-2 px-3 rounded-xl bg-washi border border-sumi/30 text-sumi font-serif font-bold text-[11px] active:scale-95 transition"
                >
                  別の場所にある同名社寺として新規登録する
                </button>
              </div>
            </div>
          )}

          {/* あしあとカレンダー連携（任意・デフォルトOFF） */}
          {typeof window !== 'undefined' && window.parent && window.parent !== window && (
            <label className="flex items-center gap-2 px-3 py-2.5 rounded-xl bg-washi-dark/70 border border-kin/40 text-xs text-sumi cursor-pointer select-none">
              <input
                type="checkbox"
                checked={addToAshiatoCalendar}
                onChange={(e) => setAddToAshiatoCalendar(e.target.checked)}
                className="w-4 h-4 accent-[#c93a40] rounded shrink-0"
              />
              <span className="font-serif font-bold leading-snug">
                📅 あしあとカレンダーにも「⛩️ {spotName.trim() || '〇〇'} 参拝」を追加
              </span>
            </label>
          )}

          {/* 登録ボタン */}
          <button
            type="submit"
            disabled={isSaving}
            className="w-full py-3.5 rounded-2xl bg-shuiro text-washi font-serif font-bold text-sm shadow-lg border border-kin/50 flex items-center justify-center gap-2 active:scale-95 transition disabled:opacity-60"
          >
            {isSaving ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin text-kin" />
                <span>御朱印帳とマップに保存中...</span>
              </>
            ) : (
              <>
                <Check className="w-4 h-4 text-kin" />
                <span>御朱印帳に登録する</span>
              </>
            )}
          </button>

          {/* キャンセル・戻るボタン */}
          <button
            type="button"
            onClick={onClose}
            className="w-full py-2.5 rounded-2xl bg-washi-dark/80 hover:bg-washi-dark text-sumi-muted hover:text-sumi font-serif font-bold text-xs border border-washi-border flex items-center justify-center gap-1.5 active:scale-95 transition shadow-sm"
          >
            <ChevronLeft className="w-3.5 h-3.5 text-sumi-muted" />
            <span>キャンセルして前の画面に戻る</span>
          </button>
        </form>
      </div>
    </div>
  );
}
