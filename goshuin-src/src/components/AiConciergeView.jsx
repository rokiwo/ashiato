import React, { useState, useEffect, useMemo, useRef } from 'react';
import {
  Sparkles,
  Footprints,
  Train,
  Car,
  Clock,
  MapPin,
  CheckCircle2,
  Compass,
  Loader2,
  Star,
  Trash2,
  Search,
  Plus,
  ExternalLink,
  Navigation,
  CheckSquare,
  Square,
  RefreshCw,
  NotebookPen,
  Check,
  Copy,
  ChevronDown,
  ChevronUp,
  Award
} from 'lucide-react';
import { emitToast } from '../utils/toast.js';
import {
  db,
  ALL_PREFECTURES,
  extractPrefectureFromSpot,
  groupFavoritesByPrefecture,
  saveFavoriteSpot,
  removeFavoriteSpot,
  toFiniteCoord,
  findRegisteredSimilarSpots,
  normalizeSpotName
} from '../db/database.js';
import {
  searchShrineCandidatesByName,
  calcDistanceMeters
} from '../services/shrineSearchService.js';
import { geocodeJapaneseAddress } from '../services/accurateGeocoder.js';
import { useLiveQuery } from 'dexie-react-hooks';

/**
 * 1. 都道府県別の参拝済みカウント＆「★行きたい」お気に入り神社・お寺の検索追加・管理
 * 2. API不要でチェックした「★行きたい」社寺をそのまま Gemini へ渡せる「最適巡拝ルート提案」
 * 3. ワンタップで選んだ社寺を複数経由地 Google マップで開くナビ導線
 */
export default function AiConciergeView({
  userLocation,
  spots = [],
  allVisits = [],
  favorites = [],
  visitMap = {},
  onSelectSpotOnMap,
  onShowPrefectureFavoritesOnMap,
  onOpenGeminiImport,
  isCoupleConnected = false,
  onQuickSyncCouple
}) {
  const [isQuickSyncing, setIsQuickSyncing] = useState(false);
  const [quickSyncLabel, setQuickSyncLabel] = useState('');
  const [showPrefStatsDrawer, setShowPrefStatsDrawer] = useState(false);

  const handleManualFavSync = async () => {
    if (!onQuickSyncCouple || isQuickSyncing) return;
    setIsQuickSyncing(true);
    setQuickSyncLabel('');
    try {
      const res = await onQuickSyncCouple();
      if (res?.ok) {
        setQuickSyncLabel('同期済');
        setTimeout(() => setQuickSyncLabel(''), 2500);
      }
    } catch {
      setQuickSyncLabel('通信確認');
      setTimeout(() => setQuickSyncLabel(''), 2500);
    } finally {
      setIsQuickSyncing(false);
    }
  };

  // 都道府県ごとのお気に入りグループ
  const prefectureGroups = useMemo(
    () => groupFavoritesByPrefecture(favorites),
    [favorites]
  );

  // 都道府県ごとの「参拝済み社寺数・御朱印体数・★行きたい件数」を集計
  const prefStatsSummary = useMemo(() => {
    const visitByPref = {};
    const spotIdSets = {};
    let totalStamps = 0;
    let totalVisitedSpots = 0;

    for (const v of allVisits) {
      if (!v || !v.visited) continue;
      const rawPref = v.prefecture && ALL_PREFECTURES.includes(v.prefecture) ? v.prefecture : '';
      const pref = rawPref || extractPrefectureFromSpot(v) || '未分類';
      if (!visitByPref[pref]) {
        visitByPref[pref] = { visitedSpots: 0, stamps: 0 };
        spotIdSets[pref] = new Set();
      }
      const spotKey = v.spotId || v.id || `${v.name || ''}_${v.address || ''}`;
      if (!spotIdSets[pref].has(spotKey)) {
        spotIdSets[pref].add(spotKey);
        visitByPref[pref].visitedSpots += 1;
        totalVisitedSpots += 1;
      }
      const stampCount =
        Array.isArray(v.photos) && v.photos.length > 0
          ? v.photos.length
          : Math.max(1, Number(v.visitCount) || 1);
      visitByPref[pref].stamps += stampCount;
      totalStamps += stampCount;
    }

    const favCountByPref = {};
    for (const grp of prefectureGroups) {
      favCountByPref[grp.prefecture] = grp.count;
    }

    const conqueredPrefCount = ALL_PREFECTURES.filter(
      (p) => (visitByPref[p]?.visitedSpots || 0) > 0
    ).length;

    const allPrefRows = [...new Set([...Object.keys(visitByPref), ...Object.keys(favCountByPref)])]
      .filter((p) => (visitByPref[p]?.visitedSpots || 0) > 0 || (favCountByPref[p] || 0) > 0)
      .map((pref) => ({
        prefecture: pref,
        visitedSpots: visitByPref[pref]?.visitedSpots || 0,
        stamps: visitByPref[pref]?.stamps || 0,
        favCount: favCountByPref[pref] || 0
      }))
      .sort((a, b) => {
        if (b.visitedSpots !== a.visitedSpots) return b.visitedSpots - a.visitedSpots;
        if (b.favCount !== a.favCount) return b.favCount - a.favCount;
        return ALL_PREFECTURES.indexOf(a.prefecture) - ALL_PREFECTURES.indexOf(b.prefecture);
      });

    return {
      visitByPref,
      favCountByPref,
      conqueredPrefCount,
      totalVisitedSpots,
      totalStamps,
      totalFavCount: favorites.length,
      favPrefCount: prefectureGroups.length,
      allPrefRows
    };
  }, [allVisits, prefectureGroups, favorites.length]);

  // 現在選択されている都道府県
  const [selectedPrefecture, setSelectedPrefecture] = useState('');
  const pendingPrefSelectionRef = useRef('');

  // 初回またはお気に入り変化時に、お気に入りがある最初の都道府県を自動選択
  // （新しく追加した県がDexieから届くまでの間に前の県へ戻らないようpendingPrefSelectionRefで保護）
  useEffect(() => {
    if (prefectureGroups.length > 0) {
      if (
        pendingPrefSelectionRef.current &&
        prefectureGroups.some((g) => g.prefecture === pendingPrefSelectionRef.current)
      ) {
        setSelectedPrefecture(pendingPrefSelectionRef.current);
        pendingPrefSelectionRef.current = '';
        return;
      }
      if (
        pendingPrefSelectionRef.current &&
        selectedPrefecture === pendingPrefSelectionRef.current
      ) {
        return;
      }
      const exists = prefectureGroups.some((g) => g.prefecture === selectedPrefecture);
      if (!exists) {
        setSelectedPrefecture(prefectureGroups[0].prefecture);
      }
    } else if (!selectedPrefecture) {
      setSelectedPrefecture('兵庫県');
    }
  }, [prefectureGroups, selectedPrefecture]);

  // 選択中の都道府県に属するお気に入り一覧
  const currentPrefFavorites = useMemo(() => {
    const found = prefectureGroups.find((g) => g.prefecture === selectedPrefecture);
    return found ? found.items : [];
  }, [prefectureGroups, selectedPrefecture]);

  // ルート計算に含めるスポットIDの選択セット（デフォルトは選択中の県の全お気に入り）
  const [checkedSpotIds, setCheckedSpotIds] = useState(new Set());
  const [onlyUnvisitedFavs, setOnlyUnvisitedFavs] = useState(false);
  const [editingFavMemoId, setEditingFavMemoId] = useState(null);
  const [editingFavMemoText, setEditingFavMemoText] = useState('');
  const prevPrefForCheckRef = useRef('');
  const prevFavIdsRef = useRef(new Set());

  const visiblePrefFavorites = useMemo(
    () =>
      onlyUnvisitedFavs
        ? currentPrefFavorites.filter((f) => !visitMap[f.spotId]?.visited)
        : currentPrefFavorites,
    [currentPrefFavorites, onlyUnvisitedFavs, visitMap]
  );

  // 表示中のリストとチェック状態の積集合（未参拝フィルタON時でもボタン件数・ルート対象を完全一致させる）
  const effectiveCheckedFavorites = useMemo(
    () => visiblePrefFavorites.filter((f) => checkedSpotIds.has(f.spotId)),
    [visiblePrefFavorites, checkedSpotIds]
  );

  const handleSaveInlineFavMemo = async (fav) => {
    await saveFavoriteSpot(
      { ...fav, id: fav.spotId },
      { memo: editingFavMemoText.trim() }
    );
    setEditingFavMemoId(null);
    emitToast(
      isCoupleConnected ? '行く前メモを保存しました（共有中）' : '行く前メモを保存しました'
    );
  };

  // 県切替時は全選択、同一県内での追加・削除時は既存の手動チェック外しを維持しつつ差分のみ反映
  useEffect(() => {
    const currentIds = new Set(currentPrefFavorites.map((f) => f.spotId));
    if (prevPrefForCheckRef.current !== selectedPrefecture) {
      prevPrefForCheckRef.current = selectedPrefecture;
      prevFavIdsRef.current = currentIds;
      setCheckedSpotIds(new Set(currentIds));
      return;
    }

    const prevIds = prevFavIdsRef.current;
    prevFavIdsRef.current = currentIds;
    setCheckedSpotIds((prev) => {
      const next = new Set();
      for (const id of currentIds) {
        if (prev.has(id) || !prevIds.has(id)) {
          next.add(id);
        }
      }
      return next;
    });
  }, [selectedPrefecture, currentPrefFavorites]);

  const toggleCheckSpot = (spotId) => {
    setCheckedSpotIds((prev) => {
      const next = new Set(prev);
      if (next.has(spotId)) {
        next.delete(spotId);
      } else {
        next.add(spotId);
      }
      return next;
    });
  };

  // この画面からも直接神社を検索してお気に入りに追加できるクイック検索ステート
  const [quickQuery, setQuickQuery] = useState('');
  const [quickAreaFilter, setQuickAreaFilter] = useState('');
  const [quickCandidates, setQuickCandidates] = useState([]);
  const [isQuickSearching, setIsQuickSearching] = useState(false);

  const spotsRef = useRef(spots);
  const userLocationRef = useRef(userLocation);
  useEffect(() => {
    spotsRef.current = spots;
  }, [spots]);
  useEffect(() => {
    userLocationRef.current = userLocation;
  }, [userLocation]);

  useEffect(() => {
    const q = quickQuery.trim();
    if (q.length < 2) {
      setQuickCandidates([]);
      setIsQuickSearching(false);
      return;
    }

    let cancelled = false;
    const controller = new AbortController();
    setIsQuickSearching(true);

    const timer = setTimeout(async () => {
      try {
        const list = await searchShrineCandidatesByName(
          q,
          quickAreaFilter.trim(),
          spotsRef.current,
          userLocationRef.current,
          {
            signal: controller.signal,
            onPartialResults: (partial) => {
              if (!cancelled && Array.isArray(partial) && partial.length > 0) {
                setQuickCandidates(partial);
              }
            }
          }
        );
        if (!cancelled) {
          setQuickCandidates(list);
        }
      } catch {
        if (!cancelled) {
          setQuickCandidates([]);
        }
      } finally {
        if (!cancelled) {
          setIsQuickSearching(false);
        }
      }
    }, 360);

    return () => {
      cancelled = true;
      controller.abort();
      clearTimeout(timer);
    };
  }, [quickQuery, quickAreaFilter]);

  // クイック検索欄に入力中の社寺名と一致する過去の登録済み社寺（参拝済・お気に入り済）
  const quickPastMatches = useMemo(() => {
    const q = quickQuery.trim();
    if (q.length < 1) return [];
    return findRegisteredSimilarSpots(q, allVisits, favorites);
  }, [quickQuery, allVisits, favorites]);

  const handleAddCandidateToFavorite = async (cand) => {
    const pref = cand.prefecture || extractPrefectureFromSpot(cand);
    let finalLat = toFiniteCoord(cand.lat);
    let finalLng = toFiniteCoord(cand.lng);

    // 住所がある場合は国土地理院APIで番地レベルの正確な座標を検証・補完
    if (cand.address) {
      const geo = await geocodeJapaneseAddress(cand.address, cand.name);
      if (geo) {
        if (finalLat === undefined || finalLng === undefined) {
          finalLat = geo.lat;
          finalLng = geo.lng;
        } else if (geo.precision === 'banchi') {
          const dist = calcDistanceMeters(finalLat, finalLng, geo.lat, geo.lng);
          if (dist > 600) {
            finalLat = geo.lat;
            finalLng = geo.lng;
          }
        }
      }
    }

    // すでに参拝済みの同名社寺が600m以内にあればそのIDを再利用（重複ID分裂を防止）
    let finalId = cand.id;
    const candNorm = normalizeSpotName(cand.name);
    if (candNorm && finalLat !== undefined && finalLng !== undefined) {
      const matchedExisting = spots.find(
        (s) =>
          normalizeSpotName(s.name) === candNorm &&
          s.lat !== undefined &&
          s.lng !== undefined &&
          calcDistanceMeters(s.lat, s.lng, finalLat, finalLng) <= 600
      );
      if (matchedExisting) {
        finalId = matchedExisting.id;
      }
    }

    pendingPrefSelectionRef.current = pref;
    setSelectedPrefecture(pref);
    await saveFavoriteSpot({
      ...cand,
      id: finalId,
      prefecture: pref,
      lat: finalLat,
      lng: finalLng
    });
    emitToast(`「${cand.name}」を${pref}のお気に入りに追加しました`);
  };

  // ルート作成オプション（API不要・Geminiプロンプト連携）
  const [transportMode, setTransportMode] = useState('car');
  const [startTime, setStartTime] = useState('09:00');
  const [startPointNote, setStartPointNote] = useState('');
  const [routeWishNote, setRouteWishNote] = useState('');
  const [showRoutePromptPreview, setShowRoutePromptPreview] = useState(false);

  const [favErrorMsg, setFavErrorMsg] = useState('');
  const [currentRoute] = useState(null);

  // 過去に保存されたルート履歴をIndexedDBから取得（既存データ閲覧用）
  const savedRoutes = useLiveQuery(
    () => db.aiRoutes.orderBy('createdAt').reverse().limit(8).toArray(),
    [],
    []
  );

  const copyTextSafely = async (text) => {
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        await navigator.clipboard.writeText(text);
        return true;
      }
    } catch {
      // fallback below
    }
    try {
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.setAttribute('readonly', '');
      ta.style.position = 'fixed';
      ta.style.top = '-9999px';
      document.body.appendChild(ta);
      ta.select();
      const ok = document.execCommand('copy');
      document.body.removeChild(ta);
      return ok;
    } catch {
      return false;
    }
  };

  // チェックした「★行きたい」社寺をそのまま Gemini へ渡すルート提案プロンプトを生成
  const buildFavoriteRouteGeminiPrompt = () => {
    const targetList = effectiveCheckedFavorites;
    const modeLabel =
      transportMode === 'car'
        ? '車・ドライブ（駐車場情報も優先）'
        : transportMode === 'walk'
        ? '徒歩メイン'
        : '電車・バス併用（最寄り駅・バス案内付き）';

    const startLine = startPointNote.trim()
      ? startPointNote.trim()
      : userLocation && toFiniteCoord(userLocation.lat) !== undefined && toFiniteCoord(userLocation.lng) !== undefined
      ? `現在地付近（${Number(userLocation.lat).toFixed(4)}, ${Number(userLocation.lng).toFixed(4)}）`
      : `${selectedPrefecture}内の回りやすい起点から`;

    const spotLines = targetList.map((f, idx) => {
      const typeLabel = f.type === 'temple' ? '寺院' : '神社';
      const visitedTag = visitMap[f.spotId]?.visited ? '【再訪（参拝済）】' : '【未参拝】';
      const addr = f.address ? ` / 住所: ${f.address}` : '';
      const memo = f.memo ? ` / メモ: ${f.memo}` : '';
      return `${idx + 1}. ${f.name}（${typeLabel}）${visitedTag}${addr}${memo}`;
    });

    const wishBlock = routeWishNote.trim() ? `\n・希望・こだわり：${routeWishNote.trim()}` : '';

    return `以下の「★行きたい」神社・お寺リスト（${selectedPrefecture}・全${targetList.length}社寺）を、最も効率よく気持ちよく回れる御朱印巡りルートに組み替えて提案してください。

【巡拝条件】
・エリア：${selectedPrefecture}
・移動手段：${modeLabel}
・出発時刻：${startTime || '09:00'}頃
・出発地点：${startLine}${wishBlock}

【行きたい社寺リスト】
${spotLines.join('\n')}

【出力ルール】
・ゴール・成功の判定方法・理由・代替案・失敗しやすい点などの形式的なテンプレ見出しや長い前置きは書かず、すぐ見返せる実用的なプランにしてください。
・次の構成でスマホで見やすくまとめてください：
  1. おすすめの巡拝順と並べ替えの理由（一筆書きで無駄がない順）
  2. 時間割タイムライン（到着〜出発時刻、移動時間・手段、滞在目安、御朱印受付時間への注意点）
  3. 途中のランチ・休憩カフェのおすすめ（ルート上または近隣で1〜2候補）
  4. 駐車場・アクセス・御朱印のワンポイント注意
  5. この順番でそのまま開ける Googleマップの経路リンク（URL）`;
  };

  // ★API不要：プロンプトをコピーして Gemini を開く
  const handleCopyRoutePromptAndOpenGemini = async () => {
    setFavErrorMsg('');
    if (effectiveCheckedFavorites.length === 0) {
      setFavErrorMsg('ルートに含めるお気に入り社寺にチェックを入れてください。');
      return;
    }
    const promptText = buildFavoriteRouteGeminiPrompt();
    const copied = await copyTextSafely(promptText);
    if (copied) {
      emitToast(
        `✨ ${selectedPrefecture}（${effectiveCheckedFavorites.length}社寺）のルート作成プロンプトをコピーしました！Geminiに貼り付けて送信してください`
      );
    } else {
      setShowRoutePromptPreview(true);
      emitToast('Geminiを開きます（下のプレビューからコピーしてください）', 'warn');
    }
    try {
      window.open('https://gemini.google.com/app', '_blank', 'noopener,noreferrer');
    } catch {
      // ignore
    }
  };

  // プロンプトだけコピー
  const handleCopyRoutePromptOnly = async () => {
    setFavErrorMsg('');
    if (effectiveCheckedFavorites.length === 0) {
      setFavErrorMsg('ルートに含めるお気に入り社寺にチェックを入れてください。');
      return;
    }
    const promptText = buildFavoriteRouteGeminiPrompt();
    const copied = await copyTextSafely(promptText);
    if (copied) {
      emitToast('📋 Geminiルート提案プロンプトをコピーしました');
    } else {
      setShowRoutePromptPreview(true);
      setFavErrorMsg('クリップボードへの自動コピーに失敗しました。下のプレビュー欄からコピーしてください。');
    }
  };

  // 選んだ「★行きたい」社寺をそのまま複数経由地 Google マップで開くURL
  const selectedFavoritesGoogleMapsUrl = useMemo(() => {
    const list = effectiveCheckedFavorites;
    if (!list || list.length === 0) return '';
    const pts = list.map((f) => {
      const lat = toFiniteCoord(f.lat);
      const lng = toFiniteCoord(f.lng);
      if (lat !== undefined && lng !== undefined) return `${lat},${lng}`;
      return `${f.name} ${f.prefecture || selectedPrefecture || ''}`.trim();
    });
    if (pts.length === 1) {
      return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(pts[0])}`;
    }
    const travelmode =
      transportMode === 'walk'
        ? 'walking'
        : transportMode === 'car'
        ? 'driving'
        : 'transit';
    const origin = encodeURIComponent(pts[0]);
    const destination = encodeURIComponent(pts[pts.length - 1]);
    const waypoints =
      travelmode === 'transit'
        ? ''
        : pts
            .slice(1, -1)
            .slice(0, 9)
            .map((w) => encodeURIComponent(w))
            .join('%7C');
    return `https://www.google.com/maps/dir/?api=1&origin=${origin}&destination=${destination}${
      waypoints ? `&waypoints=${waypoints}` : ''
    }&travelmode=${travelmode}`;
  }, [effectiveCheckedFavorites, transportMode, selectedPrefecture]);

  // ステップに対応するスポットを「ID完全一致優先 → 名称一致」の2段階で特定（同名別県誤爆を防止）
  const findSpotForStep = (step) => {
    const favById = favorites.find((f) => f.spotId === step.spotId);
    if (favById) return { spot: { ...favById, id: favById.spotId }, key: favById.spotId };
    const spotById = spots.find((s) => s.id === step.spotId);
    if (spotById) return { spot: spotById, key: spotById.id };
    const favByName = favorites.find((f) => f.name === step.spotName);
    if (favByName) return { spot: { ...favByName, id: favByName.spotId }, key: favByName.spotId };
    const spotByName = spots.find((s) => s.name === step.spotName);
    if (spotByName) return { spot: spotByName, key: spotByName.id };
    return { spot: null, key: null };
  };

  // コース内のスポットをタップした際に地図上のピン＆ボトムシートへジャンプ
  const handleJumpToSpot = (step) => {
    const { spot } = findSpotForStep(step);
    if (spot) {
      onSelectSpotOnMap(spot);
    }
  };

  const activePlan = currentRoute || savedRoutes?.[0]?.plan || null;

  // 生成されたルートの全スポットを順番通り繋いだ Googleマップ 複数経由地ナビURLを作成
  const buildGoogleMapsMultiStopUrl = (plan) => {
    if (!plan?.steps || plan.steps.length === 0) return '';
    const coordsOrNames = plan.steps.map((st) => {
      const { spot } = findSpotForStep(st);
      const lat = toFiniteCoord(spot?.lat);
      const lng = toFiniteCoord(spot?.lng);
      if (lat !== undefined && lng !== undefined) {
        return `${lat},${lng}`;
      }
      return `${st.spotName} ${plan.prefecture || ''}`.trim();
    });

    if (coordsOrNames.length === 1) {
      return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(
        coordsOrNames[0]
      )}`;
    }

    const planMode = plan.transportMode || transportMode;
    const travelmode =
      planMode === 'walk'
        ? 'walking'
        : planMode === 'car'
        ? 'driving'
        : 'transit';

    const origin = encodeURIComponent(coordsOrNames[0]);
    const destination = encodeURIComponent(coordsOrNames[coordsOrNames.length - 1]);
    // Googleマップ仕様: transitはwaypoints非対応、またwaypoints上限は9件
    const waypoints =
      travelmode === 'transit'
        ? ''
        : coordsOrNames
            .slice(1, -1)
            .slice(0, 9)
            .map((w) => encodeURIComponent(w))
            .join('%7C');

    return `https://www.google.com/maps/dir/?api=1&origin=${origin}&destination=${destination}${
      waypoints ? `&waypoints=${waypoints}` : ''
    }&travelmode=${travelmode}`;
  };

  return (
    <div className="w-full h-full overflow-y-auto washi-pattern px-4 py-4 space-y-4">
      <>
          {/* ★1. 神社を検索してお気に入りに追加＆都道府県別に整理カード */}
          <div className="rounded-2xl bg-washi border-2 border-kin/60 p-3.5 shadow-md space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <div className="w-8 h-8 rounded-xl bg-amber-500 text-white flex items-center justify-center shadow-sm shrink-0">
                  <Star className="w-4 h-4 fill-white" />
                </div>
                <div>
                  <h2 className="font-serif font-black text-sm text-sumi">
                    県別お気に入り神社・お寺リスト
                  </h2>
                  <p className="text-[10px] text-sumi-muted">
                    検索してお気に入り登録すると自動で都道府県ごとに振り分けられます
                  </p>
                </div>
              </div>
              {isCoupleConnected && onQuickSyncCouple && (
                <button
                  type="button"
                  onClick={handleManualFavSync}
                  disabled={isQuickSyncing}
                  className="shrink-0 px-2.5 py-1.5 rounded-xl bg-pink-50 border border-pink-300 text-pink-700 text-[10px] font-serif font-bold flex items-center gap-1 active:scale-95 transition disabled:opacity-60"
                  title="お二人の最新お気に入りを今すぐ同期"
                >
                  <RefreshCw className={`w-3 h-3 ${isQuickSyncing ? 'animate-spin' : ''}`} />
                  <span>{isQuickSyncing ? '同期中' : quickSyncLabel || '共有更新'}</span>
                </button>
              )}
            </div>

            {/* ⛩️ 都道府県別カウントサマリー（参拝済み＆★行きたい） */}
            <div className="rounded-xl bg-gradient-to-r from-washi-dark/90 to-amber-50/70 border border-kin/50 p-2.5 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 flex-wrap text-[11px] font-serif font-bold text-sumi">
                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-shuiro text-washi">
                    <Award className="w-3 h-3 text-kin" />
                    <span>制覇 {prefStatsSummary.conqueredPrefCount}/47県</span>
                  </span>
                  <span className="text-sumi">
                    ⛩️ 参拝済 <strong>{prefStatsSummary.totalVisitedSpots}</strong>社寺
                    <span className="text-[10px] text-sumi-muted font-normal ml-0.5">
                      ({prefStatsSummary.totalStamps}体)
                    </span>
                  </span>
                  <span className="text-amber-800">
                    ★ 行きたい <strong>{prefStatsSummary.totalFavCount}</strong>件
                  </span>
                </div>
                {prefStatsSummary.allPrefRows.length > 0 && (
                  <button
                    type="button"
                    onClick={() => setShowPrefStatsDrawer((v) => !v)}
                    className="shrink-0 px-2 py-1 rounded-lg bg-washi border border-kin/50 text-[10px] font-serif font-bold text-sumi flex items-center gap-0.5 active:scale-95 transition"
                  >
                    <span>県別内訳</span>
                    {showPrefStatsDrawer ? (
                      <ChevronUp className="w-3 h-3" />
                    ) : (
                      <ChevronDown className="w-3 h-3" />
                    )}
                  </button>
                )}
              </div>

              {showPrefStatsDrawer && prefStatsSummary.allPrefRows.length > 0 && (
                <div className="pt-1.5 border-t border-kin/30 grid grid-cols-2 sm:grid-cols-3 gap-1.5 max-h-44 overflow-y-auto pr-0.5">
                  {prefStatsSummary.allPrefRows.map((row) => {
                    const hasFav = row.favCount > 0;
                    const isSelected = hasFav && row.prefecture === selectedPrefecture;
                    return (
                      <button
                        key={row.prefecture}
                        type="button"
                        onClick={() => {
                          if (hasFav) {
                            setSelectedPrefecture(row.prefecture);
                            setShowPrefStatsDrawer(false);
                          }
                        }}
                        className={`text-left px-2 py-1.5 rounded-lg border text-[10px] transition ${
                          isSelected
                            ? 'bg-shuiro text-washi border-kin shadow-sm'
                            : hasFav
                            ? 'bg-washi border-kin/40 text-sumi hover:border-shuiro cursor-pointer'
                            : 'bg-washi/60 border-washi-border text-sumi-muted cursor-default'
                        }`}
                      >
                        <div className="font-serif font-bold truncate">{row.prefecture}</div>
                        <div
                          className={`flex items-center gap-1.5 mt-0.5 font-sans font-bold ${
                            isSelected ? 'text-kin-light' : 'text-sumi-muted'
                          }`}
                        >
                          <span className={isSelected ? 'text-washi' : 'text-shuiro'}>
                            ⛩️{row.visitedSpots}
                          </span>
                          <span className={isSelected ? 'text-kin' : 'text-amber-700'}>
                            ★{row.favCount}
                          </span>
                        </div>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>

            {/* ✨ Gemini・Googleマップから一括取込ボタン */}
            {onOpenGeminiImport && (
              <button
                type="button"
                onClick={onOpenGeminiImport}
                className="w-full py-2.5 px-3 rounded-xl bg-gradient-to-r from-sumi to-sumi-light border border-kin/70 text-washi font-serif font-bold text-xs flex items-center justify-between gap-2 shadow-sm active:scale-[0.99] transition"
              >
                <span className="flex items-center gap-1.5 min-w-0">
                  <Sparkles className="w-3.5 h-3.5 text-kin shrink-0" />
                  <span className="truncate">Gemini・Googleマップから一括取込</span>
                </span>
                <span className="text-[10px] text-kin font-bold shrink-0">コピペ登録 →</span>
              </button>
            )}

            {/* 神社クイック検索＆お気に入り追加バー */}
            <div className="space-y-1.5">
              <div className="flex gap-1.5 min-w-0">
                <div className="flex-1 min-w-0 flex items-center gap-1.5 rounded-xl border border-kin/50 bg-washi-dark/60 px-2.5 py-1.5">
                  <Search className="w-3.5 h-3.5 text-shuiro shrink-0" />
                  <input
                    type="text"
                    value={quickQuery}
                    onChange={(e) => setQuickQuery(e.target.value)}
                    placeholder="神社名や住所コピペで検索 (例: 出雲大社)"
                    className="w-full min-w-0 bg-transparent text-xs font-serif font-bold text-sumi focus:outline-none"
                  />
                  {isQuickSearching && (
                    <Loader2 className="w-3.5 h-3.5 animate-spin text-shuiro shrink-0" />
                  )}
                </div>
                <input
                  type="text"
                  value={quickAreaFilter}
                  onChange={(e) => setQuickAreaFilter(e.target.value)}
                  placeholder="県名絞込"
                  className="w-20 shrink-0 rounded-xl border border-kin/40 bg-washi px-2 py-1.5 text-xs text-sumi focus:outline-none"
                />
              </div>

              {/* クイック検索候補リスト（登録済みの同名・類似社寺を最優先で明示し重複追加を防止） */}
              {(quickQuery.trim().length >= 2 || quickPastMatches.length > 0) && (
                <div className="rounded-xl border border-kin/50 bg-washi max-h-56 overflow-y-auto divide-y divide-washi-border shadow-inner">
                  {quickPastMatches.length > 0 && (
                    <>
                      <div className="px-2.5 py-1 bg-amber-100/90 text-amber-950 text-[10px] font-serif font-bold flex items-center gap-1 sticky top-0 z-10">
                        <CheckCircle2 className="w-3 h-3 text-shuiro shrink-0" />
                        <span>登録済みの同名・類似社寺（{quickPastMatches.length}件）</span>
                      </div>
                      {quickPastMatches.map((item) => {
                        const favId = item.favoriteSpotId || item.id;
                        const isFav = Boolean(
                          item.isFavorite || favorites.some((f) => f.spotId === favId)
                        );
                        return (
                          <div
                            key={`past-${item.id}`}
                            className="p-2 flex items-center justify-between gap-2 bg-amber-50/70 hover:bg-amber-100/60"
                          >
                            <div
                              onClick={() =>
                                onSelectSpotOnMap({
                                  ...item,
                                  id: item.placeId || item.id
                                })
                              }
                              className="min-w-0 flex-1 cursor-pointer"
                            >
                              <div className="flex items-center gap-1 flex-wrap">
                                {item.isVisited && (
                                  <span className="px-1.5 py-0.2 rounded text-[9px] font-bold bg-shuiro text-washi">
                                    参拝済 {item.visitCount}枚
                                  </span>
                                )}
                                {item.prefecture && item.prefecture !== '未分類' && (
                                  <span className="px-1.5 py-0.2 rounded bg-kin/25 text-sumi font-serif font-bold text-[10px]">
                                    {item.prefecture}
                                  </span>
                                )}
                                <span className="font-serif font-bold text-xs text-sumi truncate">
                                  {item.name}
                                </span>
                              </div>
                              <p className="text-[10px] text-sumi-muted truncate mt-0.5">
                                {item.address}
                              </p>
                            </div>

                            <button
                              type="button"
                              onClick={async () => {
                                if (isFav) {
                                  await removeFavoriteSpot(favId);
                                  emitToast(`「${item.name}」をお気に入りから解除しました`);
                                } else {
                                  await handleAddCandidateToFavorite(item);
                                }
                              }}
                              className={`px-2.5 py-1 rounded-lg text-[10px] font-serif font-bold flex items-center gap-1 shrink-0 transition border ${
                                isFav
                                  ? 'bg-violet-600 text-white border-amber-400'
                                  : 'bg-sumi text-kin border-kin/50 hover:bg-sumi-light'
                              }`}
                            >
                              {isFav ? (
                                <>
                                  <Star className="w-3 h-3 fill-amber-300 text-amber-300" /> 登録済
                                </>
                              ) : (
                                <>
                                  <Plus className="w-3 h-3" /> お気に入り
                                </>
                              )}
                            </button>
                          </div>
                        );
                      })}
                    </>
                  )}

                  {quickQuery.trim().length >= 2 && (
                    <>
                      {quickPastMatches.length > 0 && (
                        <div className="px-2.5 py-1 bg-washi-dark/80 text-sumi-muted text-[10px] font-serif font-bold">
                          全国の検索候補
                        </div>
                      )}
                      {isQuickSearching ? (
                        <div className="p-3 text-center text-xs text-sumi-muted flex items-center justify-center gap-1.5">
                          <Loader2 className="w-3.5 h-3.5 animate-spin text-shuiro" />
                          <span>全国の神社・お寺から「{quickQuery.trim()}」を検索中...</span>
                        </div>
                      ) : quickCandidates.length === 0 ? (
                        <div className="p-2.5 text-center text-[11px] text-sumi-muted">
                          候補が見つかりませんでした。県名や正式名称でお試しください。
                        </div>
                      ) : (
                        quickCandidates
                          .filter((cand) => !quickPastMatches.some((p) => p.id === cand.id))
                          .map((cand) => {
                            const isFav = favorites.some((f) => f.spotId === cand.id);
                            const pref = cand.prefecture || extractPrefectureFromSpot(cand);
                            return (
                              <div
                                key={cand.id}
                                className="p-2 flex items-center justify-between gap-2 hover:bg-washi-dark/60"
                              >
                                <div
                                  onClick={() =>
                                    onSelectSpotOnMap({
                                      ...cand,
                                      id: cand.id,
                                      prefecture: pref
                                    })
                                  }
                                  className="min-w-0 flex-1 cursor-pointer"
                                >
                                  <div className="flex items-center gap-1 flex-wrap">
                                    <span
                                      className={`px-1.5 py-0.2 rounded text-[9px] font-bold text-washi ${
                                        cand.type === 'temple' ? 'bg-tera' : 'bg-shuiro'
                                      }`}
                                    >
                                      {cand.type === 'temple' ? '寺院' : '神社'}
                                    </span>
                                    <span className="px-1.5 py-0.2 rounded bg-kin/25 text-sumi font-serif font-bold text-[10px]">
                                      {pref}
                                    </span>
                                    <span className="font-serif font-bold text-xs text-sumi truncate">
                                      {cand.name}
                                    </span>
                                  </div>
                                  <p className="text-[10px] text-sumi-muted truncate mt-0.5">
                                    {cand.address}
                                  </p>
                                </div>

                                <button
                                  type="button"
                                  onClick={async () => {
                                    if (isFav) {
                                      await removeFavoriteSpot(cand.id);
                                      emitToast(`「${cand.name}」をお気に入りから解除しました`);
                                    } else {
                                      await handleAddCandidateToFavorite(cand);
                                    }
                                  }}
                                  className={`px-2.5 py-1 rounded-lg text-[10px] font-serif font-bold flex items-center gap-1 shrink-0 transition border ${
                                    isFav
                                      ? 'bg-violet-600 text-white border-amber-400'
                                      : 'bg-sumi text-kin border-kin/50 hover:bg-sumi-light'
                                  }`}
                                >
                                  {isFav ? (
                                    <>
                                      <Star className="w-3 h-3 fill-amber-300 text-amber-300" /> 追加済
                                    </>
                                  ) : (
                                    <>
                                      <Plus className="w-3 h-3" /> お気に入り追加
                                    </>
                                  )}
                                </button>
                              </div>
                            );
                          })
                      )}
                    </>
                  )}
                </div>
              )}
            </div>

            {/* 都道府県タブピル一覧（お気に入り登録がある県をバッジ付きで表示） */}
            {prefectureGroups.length > 0 ? (
              <div className="space-y-2 pt-1">
                <div className="flex items-center justify-between">
                  <span className="text-[11px] font-serif font-bold text-sumi">
                    都道府県を選択（{prefectureGroups.length}都道府県に登録あり）:
                  </span>
                </div>

                <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-1">
                  {prefectureGroups.map((grp) => {
                    const active = grp.prefecture === selectedPrefecture;
                    const visitedCnt = prefStatsSummary.visitByPref[grp.prefecture]?.visitedSpots || 0;
                    return (
                      <button
                        key={grp.prefecture}
                        type="button"
                        onClick={() => setSelectedPrefecture(grp.prefecture)}
                        className={`px-3 py-1.5 rounded-full text-xs font-serif font-bold flex items-center gap-1.5 shrink-0 transition ${
                          active
                            ? 'bg-shuiro text-washi shadow-md border border-kin'
                            : 'bg-washi-dark text-sumi border border-kin/40 hover:border-shuiro'
                        }`}
                      >
                        <span>{grp.prefecture}</span>
                        <span
                          className={`px-1.5 py-0.2 rounded-full text-[10px] font-sans font-black ${
                            active ? 'bg-kin text-sumi' : 'bg-amber-100 text-amber-900'
                          }`}
                        >
                          ★{grp.count}
                        </span>
                        {visitedCnt > 0 && (
                          <span
                            className={`px-1.5 py-0.2 rounded-full text-[10px] font-sans font-black ${
                              active ? 'bg-washi/20 text-washi' : 'bg-shuiro/10 text-shuiro'
                            }`}
                          >
                            ⛩️{visitedCnt}
                          </span>
                        )}
                      </button>
                    );
                  })}
                </div>

                {/* 選択した都道府県のお気に入り神社リスト */}
                <div className="rounded-xl bg-washi-dark/70 border border-kin/40 p-2.5 space-y-2">
                  <div className="flex items-center justify-between gap-2 text-[11px] flex-wrap">
                    <span className="font-serif font-bold text-sumi flex items-center gap-1 min-w-0 truncate">
                      <MapPin className="w-3.5 h-3.5 text-shuiro shrink-0" />
                      <span className="truncate">
                        {selectedPrefecture}（★{visiblePrefFavorites.length}件・⛩️参拝済
                        {prefStatsSummary.visitByPref[selectedPrefecture]?.visitedSpots || 0}社寺）
                      </span>
                    </span>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        onClick={() => setOnlyUnvisitedFavs((v) => !v)}
                        className={`px-2 py-0.5 rounded-lg text-[10px] font-serif font-bold border transition whitespace-nowrap ${
                          onlyUnvisitedFavs
                            ? 'bg-shuiro text-washi border-shuiro'
                            : 'bg-washi text-sumi-muted border-washi-border hover:text-sumi'
                        }`}
                      >
                        {onlyUnvisitedFavs ? '✓ 未参拝のみ' : '未参拝のみ'}
                      </button>
                      {onShowPrefectureFavoritesOnMap && visiblePrefFavorites.length > 0 && (
                        <button
                          type="button"
                          onClick={() => onShowPrefectureFavoritesOnMap(selectedPrefecture)}
                          className="px-2 py-0.5 rounded-lg bg-sumi text-kin border border-kin/50 text-[10px] font-serif font-bold flex items-center gap-1 active:scale-95 transition whitespace-nowrap"
                          title="この県のお気に入りだけをマップに表示"
                        >
                          <MapPin className="w-2.5 h-2.5" />
                          <span>地図で見る</span>
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => {
                          const allVisibleChecked =
                            visiblePrefFavorites.length > 0 &&
                            effectiveCheckedFavorites.length === visiblePrefFavorites.length;
                          setCheckedSpotIds((prev) => {
                            const next = new Set(prev);
                            if (allVisibleChecked) {
                              visiblePrefFavorites.forEach((f) => next.delete(f.spotId));
                            } else {
                              visiblePrefFavorites.forEach((f) => next.add(f.spotId));
                            }
                            return next;
                          });
                        }}
                        className="text-[10px] font-serif font-bold text-shuiro hover:underline whitespace-nowrap"
                      >
                        {visiblePrefFavorites.length > 0 &&
                        effectiveCheckedFavorites.length === visiblePrefFavorites.length
                          ? '全解除'
                          : '全選択'}
                      </button>
                    </div>
                  </div>

                  <div className="space-y-1.5 max-h-64 overflow-y-auto pr-0.5">
                    {visiblePrefFavorites.length === 0 ? (
                      <p className="text-[11px] text-sumi-muted text-center py-3">
                        この県の未参拝お気に入りはありません 🎉
                      </p>
                    ) : (
                      visiblePrefFavorites.map((fav) => {
                        const isChecked = checkedSpotIds.has(fav.spotId);
                        const isVisited = Boolean(visitMap[fav.spotId]?.visited);
                        const isEditingMemo = editingFavMemoId === fav.spotId;
                        return (
                          <div
                            key={fav.spotId}
                            className={`p-2 rounded-xl border transition space-y-1.5 ${
                              isChecked
                                ? 'bg-washi border-kin shadow-sm'
                                : 'bg-washi/50 border-washi-border opacity-75'
                            }`}
                          >
                            <div className="flex items-center justify-between gap-2">
                              <button
                                type="button"
                                onClick={() => toggleCheckSpot(fav.spotId)}
                                className="text-shuiro shrink-0"
                                title="ルート計算に含める"
                              >
                                {isChecked ? (
                                  <CheckSquare className="w-4 h-4 text-shuiro" />
                                ) : (
                                  <Square className="w-4 h-4 text-sumi-muted" />
                                )}
                              </button>

                              <div
                                onClick={() =>
                                  onSelectSpotOnMap({
                                    ...fav,
                                    id: fav.spotId
                                  })
                                }
                                className="min-w-0 flex-1 cursor-pointer"
                              >
                                <div className="flex items-center gap-1.5 flex-wrap">
                                  <span
                                    className={`px-1.5 py-0.2 rounded text-[9px] font-bold text-washi ${
                                      fav.type === 'temple' ? 'bg-tera' : 'bg-shuiro'
                                    }`}
                                  >
                                    {fav.type === 'temple' ? '寺院' : '神社'}
                                  </span>
                                  <span className="font-serif font-bold text-xs text-sumi truncate">
                                    {fav.name}
                                  </span>
                                  {isVisited && (
                                    <span className="text-[9px] px-1.5 py-0.2 rounded bg-shuiro/10 text-shuiro font-bold">
                                      参拝済
                                    </span>
                                  )}
                                </div>
                                <p className="text-[10px] text-sumi-muted truncate mt-0.5">
                                  {fav.address}
                                </p>
                              </div>

                              <div className="flex items-center gap-1 shrink-0">
                                <button
                                  type="button"
                                  onClick={() => {
                                    if (isEditingMemo) {
                                      setEditingFavMemoId(null);
                                    } else {
                                      setEditingFavMemoId(fav.spotId);
                                      setEditingFavMemoText(fav.memo || '');
                                    }
                                  }}
                                  className={`p-1.5 rounded-lg text-[10px] transition ${
                                    fav.memo || isEditingMemo
                                      ? 'bg-amber-100 text-amber-800 border border-amber-300'
                                      : 'bg-washi-dark text-sumi-muted hover:text-sumi'
                                  }`}
                                  title="行く前メモ（受付時間・駐車場など）を編集"
                                >
                                  <NotebookPen className="w-3 h-3" />
                                </button>

                                <select
                                  value={fav.prefecture || selectedPrefecture}
                                  onChange={(e) => {
                                    saveFavoriteSpot(
                                      { ...fav, id: fav.spotId },
                                      { prefecture: e.target.value }
                                    );
                                    emitToast(`登録県を「${e.target.value}」に変更しました`);
                                  }}
                                  className="rounded border border-kin/40 bg-washi px-1 py-0.5 text-[10px] font-serif text-sumi"
                                  title="所属する都道府県を変更"
                                >
                                  {ALL_PREFECTURES.map((p) => (
                                    <option key={p} value={p}>
                                      {p}
                                    </option>
                                  ))}
                                </select>

                                <button
                                  type="button"
                                  onClick={() =>
                                    onSelectSpotOnMap({
                                      ...fav,
                                      id: fav.spotId
                                    })
                                  }
                                  className="p-1.5 rounded-lg bg-sumi text-kin text-[10px]"
                                  title="マップ上で見る"
                                >
                                  <MapPin className="w-3 h-3" />
                                </button>

                                <button
                                  type="button"
                                  onClick={async () => {
                                    await removeFavoriteSpot(fav.spotId);
                                    emitToast(`「${fav.name}」をお気に入りから解除しました`);
                                  }}
                                  className="p-1.5 rounded-lg bg-shuiro/10 text-shuiro hover:bg-shuiro hover:text-washi transition"
                                  title="お気に入りから削除"
                                >
                                  <Trash2 className="w-3 h-3" />
                                </button>
                              </div>
                            </div>

                            {isEditingMemo ? (
                              <div className="flex items-center gap-1.5 pl-6">
                                <input
                                  type="text"
                                  value={editingFavMemoText}
                                  onChange={(e) => setEditingFavMemoText(e.target.value)}
                                  onKeyDown={(e) => {
                                    if (
                                      e.key === 'Enter' &&
                                      !e.nativeEvent?.isComposing &&
                                      e.keyCode !== 229
                                    ) {
                                      handleSaveInlineFavMemo(fav);
                                    }
                                  }}
                                  placeholder="例: 受付9-16時 / 駐車場無料 / 切り絵御朱印"
                                  className="flex-1 min-w-0 w-0 rounded-lg border border-amber-400 bg-washi px-2 py-1 text-[11px] text-sumi focus:outline-none"
                                  autoFocus
                                />
                                <button
                                  type="button"
                                  onClick={() => handleSaveInlineFavMemo(fav)}
                                  className="px-2 py-1 rounded-lg bg-amber-500 text-white text-[10px] font-bold flex items-center gap-0.5 shrink-0"
                                >
                                  <Check className="w-3 h-3" />
                                  <span>保存</span>
                                </button>
                              </div>
                            ) : fav.memo ? (
                              <button
                                type="button"
                                onClick={() => {
                                  setEditingFavMemoId(fav.spotId);
                                  setEditingFavMemoText(fav.memo || '');
                                }}
                                className="ml-6 text-left text-[10px] text-amber-800 bg-amber-50 border border-amber-200/80 rounded-lg px-2 py-0.5 block max-w-[calc(100%-1.5rem)] truncate"
                              >
                                📝 {fav.memo}
                              </button>
                            ) : null}
                          </div>
                        );
                      })
                    )}
                  </div>
                </div>
              </div>
            ) : (
              <div className="rounded-xl bg-washi-dark/70 border border-dashed border-kin p-4 text-center space-y-1.5">
                <p className="font-serif font-bold text-xs text-sumi">
                  まだお気に入り神社が登録されていません
                </p>
                <p className="text-[11px] text-sumi-muted leading-relaxed">
                  上の検索欄に神社・お寺名やGoogleマップの住所をコピペして「＋お気に入り追加」を押すと、県ごとに整理されマイマップにも正確な位置で表示されます。
                </p>
              </div>
            )}
          </div>

          {/* ★2. API不要：Geminiへプロンプト送信で「選択した県の★行きたい社寺 最適巡拝ルート提案」パネル */}
          <div className="rounded-2xl bg-sumi text-washi p-4 border-2 border-kin shadow-xl space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2.5">
                <div className="w-9 h-9 rounded-xl bg-kin/20 border border-kin flex items-center justify-center text-kin shrink-0">
                  <Sparkles className="w-5 h-5" />
                </div>
                <div>
                  <div className="flex items-center gap-1.5">
                    <span className="px-2 py-0.2 rounded-full bg-kin text-sumi font-serif font-black text-[9px]">
                      API不要・無料
                    </span>
                    <span className="text-[10px] text-kin font-serif font-bold">
                      Geminiプロンプト連携
                    </span>
                  </div>
                  <h3 className="font-serif font-bold text-sm text-washi mt-0.5">
                    {selectedPrefecture}の★行きたい社寺 巡拝ルート提案
                  </h3>
                </div>
              </div>
            </div>

            {/* 移動手段の選択 */}
            <div className="space-y-1.5">
              <p className="text-[11px] text-washi/80 font-medium">1. 当日の移動手段</p>
              <div className="grid grid-cols-3 gap-2">
                {[
                  { id: 'car', label: '車・ドライブ', icon: Car },
                  { id: 'walk_train', label: '電車・バス併用', icon: Train },
                  { id: 'walk', label: '徒歩メイン', icon: Footprints }
                ].map((item) => {
                  const Icon = item.icon;
                  const active = transportMode === item.id;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => setTransportMode(item.id)}
                      className={`py-2 px-2 rounded-xl border text-xs font-serif font-bold flex flex-col items-center gap-1 transition ${
                        active
                          ? 'bg-shuiro text-washi border-kin shadow-md'
                          : 'bg-sumi-light text-washi/70 border-washi/15'
                      }`}
                    >
                      <Icon className="w-4 h-4" />
                      <span>{item.label}</span>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* 出発時刻・出発地点（任意） */}
            <div className="grid grid-cols-3 gap-2">
              <div className="space-y-1">
                <label className="text-[10px] text-washi/80 block">2. 出発時刻</label>
                <input
                  type="time"
                  value={startTime}
                  onChange={(e) => setStartTime(e.target.value)}
                  className="w-full rounded-xl bg-sumi-light border border-kin/40 px-2.5 py-1.5 text-xs text-washi focus:outline-none"
                />
              </div>
              <div className="col-span-2 space-y-1">
                <label className="text-[10px] text-washi/80 block">
                  3. 出発駅・IC・ホテル等（任意）
                </label>
                <input
                  type="text"
                  value={startPointNote}
                  onChange={(e) => setStartPointNote(e.target.value)}
                  placeholder={`例: ${selectedPrefecture}の主要駅、自宅など`}
                  className="w-full rounded-xl bg-sumi-light border border-kin/40 px-2.5 py-1.5 text-xs text-washi placeholder:text-washi/40 focus:outline-none"
                />
              </div>
            </div>

            {/* 希望・こだわり（任意） */}
            <div className="space-y-1">
              <label className="text-[10px] text-washi/80 block">
                4. 希望・こだわり（任意）
              </label>
              <input
                type="text"
                value={routeWishNote}
                onChange={(e) => setRouteWishNote(e.target.value)}
                placeholder="例: ご当地ランチも寄りたい、16時までに帰りたい、階段少なめ"
                className="w-full rounded-xl bg-sumi-light border border-kin/40 px-2.5 py-1.5 text-xs text-washi placeholder:text-washi/40 focus:outline-none"
              />
            </div>

            {/* メインアクション：プロンプトをコピーして Gemini を開く */}
            <button
              type="button"
              disabled={effectiveCheckedFavorites.length === 0}
              onClick={handleCopyRoutePromptAndOpenGemini}
              className="w-full py-3 px-3 rounded-xl bg-gradient-to-r from-shuiro to-shuiro-dark text-washi font-serif font-bold text-xs sm:text-sm border border-kin shadow-lg flex items-center justify-center gap-2 active:scale-95 transition disabled:opacity-50"
            >
              <Sparkles className="w-4 h-4 text-kin shrink-0" />
              <span>
                プロンプトをコピーして Gemini でルート作成（{effectiveCheckedFavorites.length}件）
              </span>
              <ExternalLink className="w-3.5 h-3.5 text-kin shrink-0" />
            </button>

            {/* サブアクション：プロンプトだけコピー / Googleマップで直接開く */}
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                disabled={effectiveCheckedFavorites.length === 0}
                onClick={handleCopyRoutePromptOnly}
                className="py-2 px-2.5 rounded-xl bg-sumi-light border border-kin/50 text-washi font-serif font-bold text-[11px] flex items-center justify-center gap-1.5 active:scale-95 transition disabled:opacity-45"
              >
                <Copy className="w-3.5 h-3.5 text-kin shrink-0" />
                <span>プロンプトのみコピー</span>
              </button>

              {selectedFavoritesGoogleMapsUrl ? (
                <a
                  href={selectedFavoritesGoogleMapsUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="py-2 px-2.5 rounded-xl bg-kin/15 border border-kin text-kin font-serif font-bold text-[11px] flex items-center justify-center gap-1.5 active:scale-95 transition"
                >
                  <Navigation className="w-3.5 h-3.5 text-shuiro shrink-0" />
                  <span>Googleマップで開く</span>
                </a>
              ) : (
                <button
                  type="button"
                  disabled
                  className="py-2 px-2.5 rounded-xl bg-sumi-light border border-washi/15 text-washi/40 font-serif font-bold text-[11px] flex items-center justify-center gap-1.5"
                >
                  <Navigation className="w-3.5 h-3.5 shrink-0" />
                  <span>Googleマップで開く</span>
                </button>
              )}
            </div>

            {/* 送信するプロンプトのプレビュー開閉 */}
            {effectiveCheckedFavorites.length > 0 && (
              <div className="pt-0.5">
                <button
                  type="button"
                  onClick={() => setShowRoutePromptPreview((v) => !v)}
                  className="text-[10px] text-kin/90 font-serif font-bold flex items-center gap-1 hover:underline"
                >
                  {showRoutePromptPreview ? (
                    <ChevronUp className="w-3 h-3" />
                  ) : (
                    <ChevronDown className="w-3 h-3" />
                  )}
                  <span>
                    {showRoutePromptPreview ? 'プロンプト内容を閉じる' : 'Geminiに送るプロンプト内容を確認'}
                  </span>
                </button>
                {showRoutePromptPreview && (
                  <textarea
                    readOnly
                    value={buildFavoriteRouteGeminiPrompt()}
                    rows={8}
                    onFocus={(e) => e.target.select()}
                    className="mt-1.5 w-full rounded-xl bg-black/40 border border-kin/30 p-2.5 text-[10px] leading-relaxed text-washi/90 font-mono focus:outline-none"
                  />
                )}
              </div>
            )}

            {favErrorMsg && (
              <div className="p-2.5 rounded-xl bg-shuiro/20 border border-shuiro text-washi text-xs">
                {favErrorMsg}
              </div>
            )}
          </div>
      </>

      {/* ★生成された最適巡拝ルートの表示 */}
      {activePlan ? (
        <div className="jabara-card rounded-2xl p-4 space-y-4 pb-6">
          <div className="border-b border-washi-border pb-3 space-y-1.5">
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <div className="flex items-center gap-1.5">
                <span className="px-2 py-0.5 rounded bg-shuiro text-washi font-serif font-bold text-[10px]">
                  {activePlan.prefecture
                    ? `${activePlan.prefecture} 最適巡拝ルート`
                    : 'AIご提案モデルコース'}
                </span>
                {activePlan.modelUsed && (
                  <span className="px-2 py-0.5 rounded bg-sumi text-kin font-mono font-bold text-[9px]">
                    {activePlan.modelUsed}
                  </span>
                )}
              </div>

              <div className="flex items-center gap-2 text-xs font-bold text-kin-dark">
                {activePlan.totalDistanceEstimate && (
                  <span>{activePlan.totalDistanceEstimate}</span>
                )}
                <span className="flex items-center gap-1">
                  <Clock className="w-3.5 h-3.5" />
                  {activePlan.totalEstimatedTime}
                </span>
              </div>
            </div>

            <h3 className="font-serif font-black text-lg text-sumi leading-snug">
              {activePlan.courseTitle}
            </h3>
            <p className="text-xs text-sumi-muted leading-relaxed">
              {activePlan.concept}
            </p>

            {/* Googleマップの経路ナビ（複数経由地）で一発起動するボタン */}
            {buildGoogleMapsMultiStopUrl(activePlan) && (
              <div className="pt-1.5 space-y-1">
                <a
                  href={buildGoogleMapsMultiStopUrl(activePlan)}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="w-full py-2.5 px-3 rounded-xl bg-sumi text-kin border border-kin font-serif font-bold text-xs flex items-center justify-center gap-1.5 shadow active:scale-95 transition"
                >
                  <Navigation className="w-3.5 h-3.5 text-shuiro" />
                  <span>この順番でGoogleマップ経路ナビを開く</span>
                  <ExternalLink className="w-3 h-3" />
                </a>
                {(activePlan.transportMode || transportMode) === 'walk_train' &&
                  (activePlan.steps?.length || 0) > 2 && (
                    <p className="text-[10px] text-sumi-muted text-center">
                      ※電車・バス移動はGoogleマップ仕様上、1件目→最終地の経路で開きます。途中の社寺は各カードの「地図で見る」をご利用ください。
                    </p>
                  )}
              </div>
            )}
          </div>

          {/* ステップタイムライン */}
          <div className="space-y-3">
            {(activePlan.steps || []).map((step, index) => {
              const { spot: matchedSpot, key: spotKey } = findSpotForStep(step);
              const isVisited = spotKey ? Boolean(visitMap[spotKey]?.visited) : false;

              return (
                <div
                  key={`${step.order}-${index}`}
                  className="relative pl-7 pb-1 border-l-2 border-kin/50 last:border-l-0"
                >
                  {/* 順番バッジ */}
                  <div className="absolute -left-3.5 top-0 w-7 h-7 rounded-full bg-sumi text-kin border-2 border-kin font-serif font-black text-xs flex items-center justify-center shadow">
                    {step.order || index + 1}
                  </div>

                  <div className="rounded-xl bg-washi border border-washi-border p-3 shadow-sm space-y-1.5">
                    <div className="flex items-center justify-between gap-2 flex-wrap">
                      <span className="text-[11px] font-semibold text-shuiro">
                        {step.travelNote}
                      </span>
                      <div className="flex items-center gap-1.5 text-[11px] text-sumi-muted">
                        {step.arrivalTime && (
                          <span className="px-1.5 py-0.2 rounded bg-kin/20 text-sumi font-mono font-bold">
                            {step.arrivalTime}〜{step.departureTime || ''}
                          </span>
                        )}
                        <span>滞在: 約{step.stayMinutes ?? 30}分</span>
                      </div>
                    </div>

                    <div className="flex items-center justify-between gap-2">
                      <h4 className="font-serif font-bold text-base text-sumi flex items-center gap-1.5 flex-wrap">
                        <span>{step.spotName}</span>
                        {isVisited && (
                          <span className="inline-flex items-center gap-0.5 text-[10px] px-1.5 py-0.5 rounded bg-shuiro/10 text-shuiro font-bold">
                            <CheckCircle2 className="w-3 h-3" /> 参拝済
                          </span>
                        )}
                      </h4>

                      {matchedSpot && (
                        <button
                          type="button"
                          onClick={() => handleJumpToSpot(step)}
                          className="px-2.5 py-1 rounded-lg bg-sumi text-kin text-[11px] font-serif font-bold flex items-center gap-1 shrink-0 active:scale-95"
                        >
                          <MapPin className="w-3 h-3" /> 地図で見る
                        </button>
                      )}
                    </div>

                    {step.routeReason && (
                      <p className="text-[11px] text-kin-dark font-medium bg-washi-dark/70 px-2.5 py-1 rounded-lg border border-kin/30">
                        💡 順序のポイント: {step.routeReason}
                      </p>
                    )}

                    <p className="text-xs text-sumi-muted leading-relaxed">
                      {step.highlightTip}
                    </p>
                  </div>
                </div>
              );
            })}
          </div>

          {/* 参拝アドバイス */}
          {activePlan.closingAdvice && (
            <div className="rounded-xl bg-washi-dark p-3 border border-kin/40 text-xs text-sumi space-y-1">
              <p className="font-serif font-bold text-kin-dark flex items-center gap-1">
                <Compass className="w-3.5 h-3.5" /> 巡拝ワンポイントアドバイス
              </p>
              <p className="text-sumi-muted leading-relaxed">{activePlan.closingAdvice}</p>
            </div>
          )}
        </div>
      ) : (
        <div className="jabara-card rounded-2xl p-4 text-center space-y-1.5">
          <p className="font-serif font-bold text-xs sm:text-sm text-sumi">
            行きたい社寺にチェックを入れて「Gemini でルート作成」を押すだけ！
          </p>
          <p className="text-[11px] text-sumi-muted leading-relaxed">
            API設定・課金は不要です。コピーされたプロンプトをそのまま Gemini に貼るだけで、一筆書きの巡拝順・時間割・ランチ候補・Googleマップ経路リンクまで作れます。
          </p>
        </div>
      )}
    </div>
  );
}
