import React, { useEffect, useState, useRef } from 'react';
import { MapContainer, TileLayer, Marker, useMap, useMapEvents } from 'react-leaflet';
import L from 'leaflet';
import {
  Navigation,
  RefreshCw,
  CheckCircle2,
  MapPin,
  Layers,
  Star,
  Search,
  X,
  Loader2,
  Sparkles,
  AlertCircle
} from 'lucide-react';
import {
  searchShrineCandidatesByName,
  isJapaneseAddressQuery,
  filterAndGroupCandidatesByPrefecture,
  calcDistanceMeters
} from '../services/shrineSearchService.js';
import {
  geocodeJapaneseAddress,
  detectPrefFromAddress
} from '../services/accurateGeocoder.js';
import {
  toggleFavoriteSpot,
  extractPrefectureFromSpot,
  groupFavoritesByPrefecture,
  toFiniteCoord,
  normalizeSpotName
} from '../db/database.js';
import { emitToast } from '../utils/toast.js';

// 地図タイルレイヤー定義（デフォルト：見やすいGoogleマップ日本語標準地図）
const MAP_TILE_STYLES = {
  google_road: {
    id: 'google_road',
    label: 'Googleマップ',
    url: 'https://mt1.google.com/vt/lyrs=m&x={x}&y={y}&z={z}&hl=ja',
    attribution: '&copy; Google Maps'
  },
  google_hybrid: {
    id: 'google_hybrid',
    label: '航空写真',
    url: 'https://mt1.google.com/vt/lyrs=y&x={x}&y={y}&z={z}&hl=ja',
    attribution: '&copy; Google Maps Satellite'
  },
  osm: {
    id: 'osm',
    label: 'OSM地図',
    url: 'https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png',
    attribution: '&copy; OpenStreetMap'
  }
};

/**
 * 状態が一目で分かるカスタムSVGピン
 * - 行ったことのある神社（参拝済）: 朱色 (#c93a40) ＋ 右上「済」
 * - 行ったことのある寺院（参拝済）: 深緑 (#2d6a4f) ＋ 右上「済」
 * - まだ行っていないお気に入り（未参拝）: 鮮やかな紫 (#7c3aed) ＋ 金枠 ＋ 左上「★」
 * - 検索で一時表示中の未登録社寺: 紺色 (#1e40af) ＋ 金枠
 */
function createCustomSpotIcon(spot, isVisited, isSelected, isFavorite = false, isSearchPreview = false) {
  const isShrine = spot.type === 'shrine';
  let bgColor;
  let borderColor;

  if (isSearchPreview && !isVisited && !isFavorite) {
    bgColor = '#1e40af'; // 検索プレビュー（一時表示）
    borderColor = '#fbbf24';
  } else if (!isVisited && isFavorite) {
    bgColor = '#7c3aed'; // 未参拝のお気に入り（鮮やかな紫で一目で区別）
    borderColor = isSelected ? '#ffffff' : '#fbbf24';
  } else {
    bgColor = isShrine ? '#c93a40' : '#2d6a4f';
    borderColor = isSelected ? '#c5a059' : isFavorite ? '#f59e0b' : '#fcfaf2';
  }

  const scale = isSelected ? 1.2 : 1;

  const innerSvg = isShrine
    ? `<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="#fcfaf2" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">
         <path d="M3 6c5 1.2 13 1.2 18 0" />
         <path d="M5 10h14" />
         <path d="M7 6v15" />
         <path d="M17 6v15" />
         <path d="M12 6v4" />
       </svg>`
    : `<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="#fcfaf2" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">
         <path d="M4 10c4-4 12-4 16 0" />
         <path d="M12 3v3" />
         <path d="M6 10v9h12v-9" />
         <path d="M3 19h18" />
         <path d="M10 14h4v5h-4z" />
       </svg>`;

  const visitedBadge = isVisited
    ? `<div style="position:absolute;top:-5px;right:-6px;background:#c5a059;color:#1a1a1a;font-size:9px;font-weight:900;width:16px;height:16px;border-radius:9999px;display:flex;align-items:center;justify-content:center;border:1.5px solid #fcfaf2;box-shadow:0 2px 4px rgba(0,0,0,0.3);">済</div>`
    : '';

  const favoriteBadge = isFavorite
    ? `<div style="position:absolute;top:-5px;left:-6px;background:#f59e0b;color:#ffffff;font-size:9px;font-weight:900;width:16px;height:16px;border-radius:9999px;display:flex;align-items:center;justify-content:center;border:1.5px solid #fcfaf2;box-shadow:0 2px 4px rgba(0,0,0,0.3);">★</div>`
    : '';

  const html = `
    <div class="custom-pin-wrapper" style="position:relative;width:38px;height:46px;transform:scale(${scale});transform-origin:bottom center;">
      <div style="
        width:36px;
        height:36px;
        border-radius:9999px;
        background:${bgColor};
        border:2.5px solid ${borderColor};
        box-shadow:0 4px 10px rgba(26,26,26,0.38);
        display:flex;
        align-items:center;
        justify-content:center;
      ">
        ${innerSvg}
      </div>
      <div style="
        width:0;
        height:0;
        border-left:6px solid transparent;
        border-right:6px solid transparent;
        border-top:9px solid ${bgColor};
        margin:-2px auto 0 auto;
      "></div>
      ${visitedBadge}
      ${favoriteBadge}
    </div>
  `;

  return L.divIcon({
    className: 'bg-transparent border-0',
    html,
    iconSize: [38, 46],
    iconAnchor: [19, 44]
  });
}

/**
 * 現在地を示す青いパルスマーカー
 */
const userLocationIcon = L.divIcon({
  className: 'bg-transparent border-0',
  html: `
    <div style="position:relative;width:22px;height:22px;display:flex;align-items:center;justify-content:center;">
      <div style="position:absolute;width:22px;height:22px;border-radius:9999px;background:rgba(59,130,246,0.35);animation:ping 1.8s cubic-bezier(0,0,0.2,1) infinite;"></div>
      <div style="position:relative;width:12px;height:12px;border-radius:9999px;background:#2563eb;border:2.5px solid #ffffff;box-shadow:0 2px 6px rgba(0,0,0,0.3);"></div>
    </div>
  `,
  iconSize: [22, 22],
  iconAnchor: [11, 11]
});

/**
 * 地図の中心移動・県別／全体フィット・空き領域タップ検出コントローラー
 */
function MapController({ targetCoord, boundsTarget, onMapBlankClick }) {
  const map = useMap();

  useEffect(() => {
    if (
      targetCoord &&
      typeof targetCoord.lat === 'number' &&
      typeof targetCoord.lng === 'number' &&
      Number.isFinite(targetCoord.lat) &&
      Number.isFinite(targetCoord.lng)
    ) {
      map.flyTo([targetCoord.lat, targetCoord.lng], targetCoord.zoom || 15, {
        duration: 0.75
      });
    }
  }, [targetCoord, map]);

  useEffect(() => {
    if (!boundsTarget || !Array.isArray(boundsTarget.coords) || boundsTarget.coords.length === 0) {
      return;
    }
    const valid = boundsTarget.coords.filter(
      (c) =>
        typeof c.lat === 'number' &&
        typeof c.lng === 'number' &&
        Number.isFinite(c.lat) &&
        Number.isFinite(c.lng)
    );
    if (valid.length === 0) return;

    if (valid.length === 1) {
      map.flyTo([valid[0].lat, valid[0].lng], 14, { duration: 0.7 });
      return;
    }

    const bounds = L.latLngBounds(valid.map((c) => [c.lat, c.lng]));
    map.fitBounds(bounds, {
      paddingTopLeft: [28, 128],
      paddingBottomRight: [48, 52],
      maxZoom: 14,
      animate: true
    });
  }, [boundsTarget, map]);

  useMapEvents({
    click: () => {
      if (onMapBlankClick) onMapBlankClick();
    }
  });

  return null;
}

/**
 * 25m以内に完全に重なってしまう別社寺ピンを視覚的に約18mだけ横並びへずらし、
 * すべての社寺ピンが隠れずタップできるようにする表示座標計算（DBの座標自体は一切変えない）
 */
function computeDisplayPositions(spotList) {
  const placed = [];
  return spotList.map((spot) => {
    let lat = spot.lat;
    let lng = spot.lng;
    let overlapCount = 0;
    for (const prev of placed) {
      if (calcDistanceMeters(lat, lng, prev.origLat, prev.origLng) < 25) {
        overlapCount++;
      }
    }
    if (overlapCount > 0) {
      const angle = (overlapCount * 2 * Math.PI) / Math.max(4, overlapCount + 2);
      const radiusDeg = 0.00018; // 約18〜20mの微調整
      lat = spot.lat + Math.sin(angle) * radiusDeg;
      lng = spot.lng + Math.cos(angle) * radiusDeg * 1.2;
    }
    placed.push({ origLat: spot.lat, origLng: spot.lng });
    return { spot, displayLat: lat, displayLng: lng };
  });
}

/**
 * 行ったことのある神社・お寺（参拝済）と、お気に入り（行きたい）だけを正確に表示する「マイマップ」
 * ★未参拝お気に入りは紫ピンで明確に色分け
 * ★下のカードは廃止し地図をフル画面で広く表示
 * ★上部検索バーからマイスポット検索＆全国社寺／住所コピペ検索（お気に入り追加・詳細確認）が可能
 */
export default function MapView({
  userLocation,
  spots = [],
  visitMap = {},
  favoriteMap = {},
  selectedSpot,
  onSelectSpot,
  filterType = 'all',
  onFilterChange,
  selectedPrefecture = 'ALL',
  onChangePrefecture,
  fitTrigger = 0,
  flyTarget,
  onRecenterUser,
  isCoupleConnected = false,
  onQuickSyncCouple,
  isRepairingCoords = false,
  onRepairCoordinates
}) {
  const [tileStyleKey, setTileStyleKey] = useState('google_road');
  const [isQuickSyncing, setIsQuickSyncing] = useState(false);
  const [favUnvisitedOnly, setFavUnvisitedOnly] = useState(false);
  const [boundsTarget, setBoundsTarget] = useState(null);
  const [manualFitCount, setManualFitCount] = useState(0);
  const lastFitSigRef = useRef('');

  // 上部検索バー用ステート（マイスポット即時検索＋全国社寺＆住所コピペ検索）
  const [searchQuery, setSearchQuery] = useState('');
  const [searchResults, setSearchResults] = useState([]);
  const [isSearchingName, setIsSearchingName] = useState(false);
  const [isSearchOpen, setIsSearchOpen] = useState(false);
  const [searchPrefFilter, setSearchPrefFilter] = useState('');

  const currentTile = MAP_TILE_STYLES[tileStyleKey] || MAP_TILE_STYLES.google_road;

  const cycleTileStyle = () => {
    if (tileStyleKey === 'google_road') setTileStyleKey('google_hybrid');
    else if (tileStyleKey === 'google_hybrid') setTileStyleKey('osm');
    else setTileStyleKey('google_road');
  };

  // スポットの都道府県解決（住所明記 ＞ お気に入り手動指定 ＞ スポット保持 ＞ 自動判定）
  const resolveSpotPrefecture = React.useCallback(
    (spot) => {
      const explicitAddrPref = detectPrefFromAddress(spot.address || '');
      if (explicitAddrPref) return explicitAddrPref;
      const favKey = spot.favoriteSpotId || spot.id;
      return (
        favoriteMap[favKey]?.prefecture ||
        spot.prefecture ||
        extractPrefectureFromSpot(spot)
      );
    },
    [favoriteMap]
  );

  // 都道府県＆参拝/お気に入り状態付きマイスポット一覧
  const enrichedSpots = React.useMemo(
    () =>
      spots.map((s) => {
        const favKey = s.favoriteSpotId || s.id;
        return {
          ...s,
          isVisited: Boolean(s.isVisited || visitMap[s.id]?.visited),
          isFavorite: Boolean(s.isFavorite || favoriteMap[favKey] || favoriteMap[s.id]),
          prefecture: resolveSpotPrefecture(s)
        };
      }),
    [spots, visitMap, favoriteMap, resolveSpotPrefecture]
  );

  const spotsRef = useRef(enrichedSpots);
  spotsRef.current = enrichedSpots;
  const userLocationRef = useRef(userLocation);
  userLocationRef.current = userLocation;

  // 検索バー入力時のリアルタイム検索（マイスポット優先＋全国社寺・住所コピペ検索）
  useEffect(() => {
    const q = searchQuery.trim();
    setSearchPrefFilter('');
    if (q.length < 2) {
      setSearchResults([]);
      setIsSearchingName(false);
      return;
    }

    let cancelled = false;
    const controller = new AbortController();
    const isAddrQuery = isJapaneseAddressQuery(q);
    setIsSearchingName(true);
    setIsSearchOpen(true);

    // 1. まず自分の参拝済・お気に入りから即時一致を表示
    const lowerQ = q.toLowerCase();
    const ownMatches = spotsRef.current.filter((s) => {
      const hay = `${s.name || ''} ${s.address || ''} ${s.prefecture || ''}`.toLowerCase();
      return hay.includes(lowerQ);
    });
    if (ownMatches.length > 0) {
      setSearchResults(ownMatches);
    }

    const mergeWithOwn = (list) => {
      const merged = [];
      const seen = new Set();
      for (const item of [...ownMatches, ...(list || [])]) {
        if (!item?.id || seen.has(item.id)) continue;
        seen.add(item.id);
        merged.push(item);
      }
      return merged;
    };

    const timer = setTimeout(async () => {
      try {
        const curUser = userLocationRef.current;
        const list = await searchShrineCandidatesByName(
          q,
          '',
          spotsRef.current,
          curUser,
          {
            signal: controller.signal,
            onPartialResults: (partial) => {
              if (!cancelled && Array.isArray(partial) && partial.length > 0) {
                setSearchResults(mergeWithOwn(partial));
              }
            }
          }
        );
        if (!cancelled) {
          setSearchResults(mergeWithOwn(list));
        }
      } catch {
        if (!cancelled) {
          setSearchResults(ownMatches);
        }
      } finally {
        if (!cancelled) {
          setIsSearchingName(false);
        }
      }
    }, isAddrQuery ? 180 : 340);

    return () => {
      cancelled = true;
      controller.abort();
      clearTimeout(timer);
    };
  }, [searchQuery]);

  // 検索結果の候補を正確なGSI座標へ補正し、既存の参拝済・お気に入り社寺と同一ならIDも統一する
  const resolveAccurateCandidate = async (cand) => {
    const existingMine = enrichedSpots.find((s) => s.id === cand.id);
    if (existingMine) return existingMine;

    let finalLat = toFiniteCoord(cand.lat);
    let finalLng = toFiniteCoord(cand.lng);
    const addr = String(cand.address || '').trim();
    if (addr) {
      const geo = await geocodeJapaneseAddress(addr, cand.name);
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

    // すでに登録済みの同名社寺が600m以内にあればそのIDを再利用（重複登録・ID分裂を防止）
    const candNorm = normalizeSpotName(cand.name);
    if (candNorm && finalLat !== undefined && finalLng !== undefined) {
      const nearExisting = enrichedSpots.find(
        (s) =>
          normalizeSpotName(s.name) === candNorm &&
          s.lat !== undefined &&
          s.lng !== undefined &&
          calcDistanceMeters(s.lat, s.lng, finalLat, finalLng) <= 600
      );
      if (nearExisting) return nearExisting;
    }

    const pref = detectPrefFromAddress(addr) || cand.prefecture || extractPrefectureFromSpot(cand);
    return {
      ...cand,
      id: cand.id,
      name: cand.name,
      type: cand.type || 'shrine',
      denomination:
        cand.denomination || (cand.type === 'temple' ? '仏教（寺院）' : '神道（神社）'),
      address: addr || pref || '',
      prefecture: pref,
      lat: finalLat,
      lng: finalLng,
      description:
        cand.description ||
        `${cand.name}（${addr || pref || ''}）の参拝・御朱印スポットです。`,
      sampleGoshuin: cand.sampleGoshuin || [],
      hasGoshuin: true
    };
  };

  const handlePickSearchResult = async (cand) => {
    const spotObj = await resolveAccurateCandidate(cand);
    setIsSearchOpen(false);
    onSelectSpot(spotObj);
  };

  const handleToggleFavFromSearch = async (e, cand) => {
    e.stopPropagation();
    const spotObj = await resolveAccurateCandidate(cand);
    const favId = spotObj.favoriteSpotId || spotObj.id;
    const wasFav = Boolean(favoriteMap[favId] || favoriteMap[spotObj.id]);
    await toggleFavoriteSpot({
      ...spotObj,
      id: wasFav ? favId : spotObj.id
    });
    emitToast(
      wasFav
        ? `「${spotObj.name}」をお気に入りから解除しました`
        : `★「${spotObj.name}」をお気に入りに追加しました`
    );
    if (!wasFav && searchResults.length === 1 && cand.isAddressExactMatch) {
      setIsSearchOpen(false);
      onSelectSpot(spotObj);
    }
  };

  // 種別フィルタのみ適用した一覧
  const typeFilteredSpots = React.useMemo(
    () =>
      enrichedSpots.filter((spot) => {
        if (filterType === 'visited') return spot.isVisited;
        if (filterType === 'favorite') {
          if (!spot.isFavorite) return false;
          if (favUnvisitedOnly && spot.isVisited) return false;
          return true;
        }
        if (filterType === 'shrine') return spot.type === 'shrine';
        if (filterType === 'temple') return spot.type === 'temple';
        return true; // 'all': 参拝済 ＋ お気に入り
      }),
    [enrichedSpots, filterType, favUnvisitedOnly]
  );

  // 都道府県ごとのグループ
  const prefGroups = React.useMemo(
    () => groupFavoritesByPrefecture(typeFilteredSpots),
    [typeFilteredSpots]
  );

  // 選択中の県が0件になったら自動で「全国」に戻す
  useEffect(() => {
    if (
      selectedPrefecture !== 'ALL' &&
      !prefGroups.some((g) => g.prefecture === selectedPrefecture)
    ) {
      if (onChangePrefecture) onChangePrefecture('ALL');
    }
  }, [selectedPrefecture, prefGroups, onChangePrefecture]);

  // 最終的に地図に表示するマイスポット一覧
  const filteredSpots = React.useMemo(() => {
    if (selectedPrefecture === 'ALL') return typeFilteredSpots;
    return typeFilteredSpots.filter((s) => s.prefecture === selectedPrefecture);
  }, [typeFilteredSpots, selectedPrefecture]);

  // 有効な座標を持つピンのみ抽出し、25m以内の近接ピンが隠れないよう表示座標を微調整
  const mappableSpots = React.useMemo(
    () =>
      filteredSpots.filter(
        (spot) =>
          typeof spot.lat === 'number' &&
          typeof spot.lng === 'number' &&
          Number.isFinite(spot.lat) &&
          Number.isFinite(spot.lng)
      ),
    [filteredSpots]
  );

  const displayMarkers = React.useMemo(
    () => computeDisplayPositions(mappableSpots),
    [mappableSpots]
  );

  const unlocatedCount = filteredSpots.length - mappableSpots.length;

  // 検索から一時選択中の未登録スポット（詳細シートを閉じると消える）
  const previewSpot = React.useMemo(() => {
    if (!selectedSpot) return null;
    if (mappableSpots.some((s) => s.id === selectedSpot.id)) return null;
    if (
      typeof selectedSpot.lat === 'number' &&
      typeof selectedSpot.lng === 'number' &&
      Number.isFinite(selectedSpot.lat) &&
      Number.isFinite(selectedSpot.lng)
    ) {
      return selectedSpot;
    }
    return null;
  }, [selectedSpot, mappableSpots]);

  // カウント集計
  const counts = React.useMemo(() => {
    let visited = 0;
    let favorite = 0;
    let unvisitedFav = 0;
    let shrine = 0;
    let temple = 0;
    for (const s of enrichedSpots) {
      if (s.isVisited) visited++;
      if (s.isFavorite) favorite++;
      if (!s.isVisited && s.isFavorite) unvisitedFav++;
      if (s.type === 'shrine') shrine++;
      else temple++;
    }
    return {
      all: enrichedSpots.length,
      visited,
      favorite,
      unvisitedFav,
      shrine,
      temple
    };
  }, [enrichedSpots]);

  // 初回表示・フィルタ切替・県切替・位置補正完了時にピン全体が収まる位置へ自動フィット
  useEffect(() => {
    if (mappableSpots.length === 0) return;
    const sig = `${filterType}:${selectedPrefecture}:${favUnvisitedOnly}:${fitTrigger}:${manualFitCount}:${
      mappableSpots.length > 0 ? 'has' : 'empty'
    }`;
    if (lastFitSigRef.current === sig) return;
    lastFitSigRef.current = sig;

    setBoundsTarget({
      key: `${sig}:${Date.now()}`,
      coords: mappableSpots.map((s) => ({ lat: s.lat, lng: s.lng }))
    });
  }, [filterType, selectedPrefecture, favUnvisitedOnly, fitTrigger, manualFitCount, mappableSpots]);

  const handleSelectFilter = (nextFilter) => {
    if (onFilterChange) onFilterChange(nextFilter);
    setManualFitCount((c) => c + 1);
  };

  const handleSelectPref = (pref) => {
    if (onChangePrefecture) onChangePrefecture(pref);
    setManualFitCount((c) => c + 1);
  };

  return (
    <div className="relative w-full h-full flex flex-col overflow-hidden">
      {/* 上部フローティング：検索バー ＋ 種別フィルタ ＋ 都道府県切替（コンパクト設計） */}
      <div className="absolute top-2 left-2 right-2 z-30 flex flex-col gap-1 pointer-events-none">
        {/* 1行目：検索バー（マイスポット検索 ＋ 全国社寺・住所コピペ検索） */}
        <div className="relative pointer-events-auto">
          <div className="flex items-center gap-1.5 bg-washi/95 backdrop-blur-md px-3 py-1.5 rounded-2xl border-2 border-kin shadow-lg">
            <Search className="w-4 h-4 text-shuiro shrink-0" />
            <input
              type="text"
              value={searchQuery}
              onFocus={() => setIsSearchOpen(true)}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="神社・お寺名や住所（コピペ可）で検索"
              className="flex-1 bg-transparent text-xs font-serif font-bold text-sumi placeholder:text-sumi-muted/75 focus:outline-none min-w-0"
            />
            {isSearchingName && (
              <Loader2 className="w-3.5 h-3.5 text-shuiro animate-spin shrink-0" />
            )}
            {searchQuery && (
              <button
                type="button"
                onClick={() => {
                  setSearchQuery('');
                  setSearchResults([]);
                  setIsSearchOpen(false);
                }}
                className="p-0.5 rounded-full hover:bg-sumi/10 text-sumi-muted shrink-0"
                title="検索クリア"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>

          {/* 検索候補ドロップダウン */}
          {isSearchOpen &&
            searchQuery.trim().length >= 2 &&
            (() => {
              const { prefOptions, hasMultiPrefs, visibleResults } =
                filterAndGroupCandidatesByPrefecture(searchResults, searchPrefFilter);

              return (
                <div className="mt-1.5 max-h-72 overflow-y-auto rounded-2xl bg-washi/95 backdrop-blur-md border-2 border-kin shadow-2xl divide-y divide-washi-border animate-slide-up">
                  <div className="px-3 py-1.5 bg-sumi text-washi flex items-center justify-between text-[10px] font-serif sticky top-0 z-10">
                    <span className="flex items-center gap-1 min-w-0 truncate">
                      <Sparkles className="w-3 h-3 text-kin shrink-0" />
                      <span className="truncate">
                        {isSearchingName && searchResults.length === 0
                          ? isJapaneseAddressQuery(searchQuery)
                            ? '住所から神社・お寺を特定中...'
                            : `「${searchQuery.trim()}」を検索中...`
                          : isSearchingName
                          ? `候補 ${searchResults.length}件（追加取得中...）`
                          : `候補 ${visibleResults.length}件（タップで移動・★でお気に入り）`}
                      </span>
                    </span>
                    <button
                      type="button"
                      onClick={() => setIsSearchOpen(false)}
                      className="text-kin font-bold hover:underline shrink-0 ml-2"
                    >
                      閉じる
                    </button>
                  </div>

                  {hasMultiPrefs && (
                    <div className="px-2.5 py-1.5 bg-washi-dark/60 flex items-center gap-1 overflow-x-auto no-scrollbar">
                      <button
                        type="button"
                        onClick={() => setSearchPrefFilter('')}
                        className={`px-2 py-0.5 rounded-full text-[10px] font-serif font-bold whitespace-nowrap shrink-0 border transition ${
                          !searchPrefFilter
                            ? 'bg-sumi text-kin border-kin'
                            : 'bg-washi text-sumi border-kin/40'
                        }`}
                      >
                        すべて ({searchResults.length})
                      </button>
                      {prefOptions.map(([prefName, count]) => (
                        <button
                          key={prefName}
                          type="button"
                          onClick={() =>
                            setSearchPrefFilter((prev) => (prev === prefName ? '' : prefName))
                          }
                          className={`px-2 py-0.5 rounded-full text-[10px] font-serif font-bold whitespace-nowrap shrink-0 border transition ${
                            searchPrefFilter === prefName
                              ? 'bg-shuiro text-washi border-shuiro'
                              : 'bg-washi text-sumi border-kin/40'
                          }`}
                        >
                          {prefName} ({count})
                        </button>
                      ))}
                    </div>
                  )}

                  {!isSearchingName && visibleResults.length === 0 ? (
                    <div className="p-3 text-center">
                      <p className="text-xs text-sumi-muted leading-relaxed">
                        候補が見つかりませんでした。社寺名やGoogleマップの住所（例: 香川県東かがわ市松原69）をお試しください。
                      </p>
                    </div>
                  ) : (
                    (() => {
                      const mineList = visibleResults.filter((cand) =>
                        enrichedSpots.some((s) => s.id === cand.id)
                      );
                      const externalList = visibleResults.filter(
                        (cand) => !enrichedSpots.some((s) => s.id === cand.id)
                      );

                      const renderCandidateRow = (cand, isRegisteredRow = false) => {
                        const matchedMine = enrichedSpots.find((s) => s.id === cand.id);
                        const isFav = Boolean(matchedMine?.isFavorite || favoriteMap[cand.id]);
                        const isVisited = Boolean(
                          matchedMine?.isVisited || visitMap[cand.id]?.visited
                        );
                        const pref =
                          detectPrefFromAddress(cand.address || '') ||
                          cand.prefecture ||
                          extractPrefectureFromSpot(cand);

                        return (
                          <div
                            key={cand.id}
                            onClick={() => handlePickSearchResult(cand)}
                            className={`p-2.5 transition flex items-center justify-between gap-2 cursor-pointer ${
                              isRegisteredRow
                                ? 'bg-amber-50/75 hover:bg-amber-100/70'
                                : 'hover:bg-washi-dark/70'
                            }`}
                          >
                            <div className="min-w-0 flex-1">
                              <div className="flex items-center gap-1.5 flex-wrap">
                                <span
                                  className={`px-1.5 py-0.5 rounded text-[9px] font-bold text-washi ${
                                    cand.type === 'temple' ? 'bg-tera' : 'bg-shuiro'
                                  }`}
                                >
                                  {cand.type === 'temple' ? '寺院' : '神社'}
                                </span>
                                {pref && pref !== '未分類' && (
                                  <span className="px-1.5 py-0.5 rounded bg-kin/25 text-sumi font-serif font-bold text-[10px]">
                                    {pref}
                                  </span>
                                )}
                                <span className="font-serif font-bold text-xs text-sumi truncate">
                                  {cand.name}
                                </span>
                                {isVisited && (
                                  <span className="text-[9px] px-1.5 py-0.2 rounded bg-shuiro/15 text-shuiro font-bold">
                                    参拝済
                                  </span>
                                )}
                                {!isVisited && isFav && (
                                  <span className="text-[9px] px-1.5 py-0.2 rounded bg-violet-100 text-violet-700 font-bold">
                                    未参拝★
                                  </span>
                                )}
                              </div>
                              <p className="text-[10px] text-sumi-muted truncate mt-0.5 flex items-center gap-1">
                                <MapPin className="w-2.5 h-2.5 text-shuiro shrink-0" />
                                <span>{cand.address || pref}</span>
                              </p>
                            </div>

                            <button
                              type="button"
                              onClick={(e) => handleToggleFavFromSearch(e, cand)}
                              className={`px-2.5 py-1.5 rounded-xl border text-[10px] font-serif font-bold flex items-center gap-1 shrink-0 active:scale-95 transition ${
                                isFav
                                  ? 'bg-violet-600 text-white border-amber-400 shadow-sm'
                                  : 'bg-washi border-kin/50 text-sumi hover:border-violet-500'
                              }`}
                            >
                              <Star
                                className={`w-3.5 h-3.5 ${
                                  isFav ? 'fill-amber-300 text-amber-300' : 'text-amber-500'
                                }`}
                              />
                              <span>{isFav ? '登録済' : 'お気に入り'}</span>
                            </button>
                          </div>
                        );
                      };

                      return (
                        <>
                          {mineList.length > 0 && (
                            <>
                              <div className="px-2.5 py-1 bg-amber-100/90 text-amber-950 text-[10px] font-serif font-bold flex items-center gap-1">
                                <CheckCircle2 className="w-3 h-3 text-shuiro shrink-0" />
                                <span>登録済みの同名・類似社寺（{mineList.length}件）</span>
                              </div>
                              {mineList.map((cand) => renderCandidateRow(cand, true))}
                            </>
                          )}
                          {externalList.length > 0 && mineList.length > 0 && (
                            <div className="px-2.5 py-1 bg-washi-dark/80 text-sumi-muted text-[10px] font-serif font-bold">
                              全国の検索候補（{externalList.length}件）
                            </div>
                          )}
                          {externalList.map((cand) => renderCandidateRow(cand, false))}
                        </>
                      );
                    })()
                  )}
                </div>
              );
            })()}
        </div>

        {/* 2行目：マイスポット種別タブ（検索展開中は隠してスッキリ表示） */}
        {!isSearchOpen && (
          <div className="pointer-events-auto flex items-center gap-1 bg-sumi/95 backdrop-blur-md p-1 rounded-2xl border border-kin/70 shadow-lg overflow-x-auto no-scrollbar">
            <button
              type="button"
              onClick={() => handleSelectFilter('all')}
              className={`px-2.5 py-1 rounded-xl text-[11px] font-serif font-bold whitespace-nowrap shrink-0 transition ${
                filterType === 'all'
                  ? 'bg-shuiro text-washi shadow border border-kin/60'
                  : 'text-washi/80 hover:text-washi'
              }`}
            >
              すべて({counts.all})
            </button>

            <button
              type="button"
              onClick={() => handleSelectFilter('visited')}
              className={`px-2.5 py-1 rounded-xl text-[11px] font-serif font-bold whitespace-nowrap shrink-0 flex items-center gap-1 transition ${
                filterType === 'visited'
                  ? 'bg-kin text-sumi shadow'
                  : 'text-washi/80 hover:text-washi'
              }`}
            >
              <CheckCircle2 className="w-3 h-3 shrink-0" />
              <span>参拝済({counts.visited})</span>
            </button>

            <button
              type="button"
              onClick={() => handleSelectFilter('favorite')}
              className={`px-2.5 py-1 rounded-xl text-[11px] font-serif font-bold whitespace-nowrap shrink-0 flex items-center gap-1 transition ${
                filterType === 'favorite'
                  ? 'bg-violet-600 text-white shadow border border-amber-300'
                  : 'text-violet-300 hover:text-violet-200'
              }`}
            >
              <Star className="w-3 h-3 fill-amber-400 text-amber-400 shrink-0" />
              <span>お気に入り({counts.favorite})</span>
            </button>

            <button
              type="button"
              onClick={() => handleSelectFilter('shrine')}
              className={`px-2 py-1 rounded-xl text-[11px] font-serif font-bold whitespace-nowrap shrink-0 flex items-center gap-1 transition ${
                filterType === 'shrine'
                  ? 'bg-shuiro text-washi shadow'
                  : 'text-washi/75 hover:text-washi'
              }`}
            >
              <span className="w-2 h-2 rounded-full bg-shuiro border border-washi/70 shrink-0" />
              <span>神社({counts.shrine})</span>
            </button>

            <button
              type="button"
              onClick={() => handleSelectFilter('temple')}
              className={`px-2 py-1 rounded-xl text-[11px] font-serif font-bold whitespace-nowrap shrink-0 flex items-center gap-1 transition ${
                filterType === 'temple'
                  ? 'bg-tera text-washi shadow'
                  : 'text-washi/75 hover:text-washi'
              }`}
            >
              <span className="w-2 h-2 rounded-full bg-tera border border-washi/70 shrink-0" />
              <span>寺院({counts.temple})</span>
            </button>
          </div>
        )}

        {/* 3行目：都道府県ワンタップ切替バー */}
        {!isSearchOpen && prefGroups.length > 0 && (
          <div className="pointer-events-auto flex items-center gap-1.5 bg-washi/95 backdrop-blur-md px-2.5 py-1 rounded-2xl border border-kin/70 shadow-md overflow-x-auto no-scrollbar">
            <button
              type="button"
              onClick={() => handleSelectPref('ALL')}
              className={`px-2.5 py-0.5 rounded-full text-[10px] font-serif font-bold whitespace-nowrap shrink-0 transition border ${
                selectedPrefecture === 'ALL'
                  ? 'bg-sumi text-kin border-kin shadow-sm'
                  : 'bg-washi-dark text-sumi border-kin/40 hover:border-shuiro'
              }`}
            >
              全国({typeFilteredSpots.length})
            </button>

            {filterType === 'favorite' && (
              <button
                type="button"
                onClick={() => {
                  setFavUnvisitedOnly((v) => !v);
                  setManualFitCount((c) => c + 1);
                }}
                className={`px-2 py-0.5 rounded-full text-[10px] font-serif font-bold whitespace-nowrap shrink-0 transition border ${
                  favUnvisitedOnly
                    ? 'bg-violet-600 text-white border-violet-700 shadow-sm'
                    : 'bg-washi text-sumi-muted border-washi-border'
                }`}
              >
                {favUnvisitedOnly ? '✓ 未参拝のみ' : '未参拝のみ'}
              </button>
            )}

            {prefGroups.map((grp) => {
              const active = selectedPrefecture === grp.prefecture;
              return (
                <button
                  key={grp.prefecture}
                  type="button"
                  onClick={() => handleSelectPref(grp.prefecture)}
                  className={`px-2.5 py-0.5 rounded-full text-[10px] font-serif font-bold whitespace-nowrap shrink-0 flex items-center gap-1 transition border ${
                    active
                      ? 'bg-shuiro text-washi border-shuiro shadow-sm'
                      : 'bg-washi-dark text-sumi border-kin/30 hover:border-shuiro'
                  }`}
                >
                  <span>{grp.prefecture}</span>
                  <span
                    className={`px-1 rounded-full text-[9px] font-sans font-black ${
                      active ? 'bg-kin text-sumi' : 'bg-sumi/10 text-sumi'
                    }`}
                  >
                    {grp.count}
                  </span>
                </button>
              );
            })}

            {isCoupleConnected && onQuickSyncCouple && (
              <button
                type="button"
                onClick={async () => {
                  if (isQuickSyncing) return;
                  setIsQuickSyncing(true);
                  try {
                    await onQuickSyncCouple();
                  } catch {
                    // ignore
                  } finally {
                    setIsQuickSyncing(false);
                  }
                }}
                className="ml-auto px-2 py-0.5 rounded-full bg-pink-600/90 hover:bg-pink-600 text-white text-[10px] font-serif font-bold whitespace-nowrap shrink-0 flex items-center gap-1 active:scale-95 transition"
                title="お二人の最新データを今すぐ同期"
              >
                <RefreshCw className={`w-2.5 h-2.5 ${isQuickSyncing ? 'animate-spin' : ''}`} />
                <span>{isQuickSyncing ? '同期中' : '共有更新'}</span>
              </button>
            )}
          </div>
        )}

        {/* 住所からの自動位置補正中バッジ / 座標未設定社寺の通知 */}
        {!isSearchOpen && isRepairingCoords ? (
          <div className="self-center pointer-events-auto bg-sumi/90 text-washi text-[10px] px-3 py-1 rounded-full border border-kin/50 shadow-md flex items-center gap-1.5">
            <RefreshCw className="w-3 h-3 text-kin animate-spin" />
            <span>住所から正確なピン位置を確認・補正中...</span>
          </div>
        ) : !isSearchOpen && unlocatedCount > 0 ? (
          <button
            type="button"
            onClick={onRepairCoordinates}
            className="self-center pointer-events-auto bg-amber-50/95 text-amber-900 text-[10px] font-serif font-bold px-3 py-1 rounded-full border border-amber-400 shadow flex items-center gap-1 active:scale-95 transition"
          >
            <AlertCircle className="w-3 h-3 text-amber-600 shrink-0" />
            <span>位置未設定が{unlocatedCount}件あります（タップで住所から補正）</span>
          </button>
        ) : null}
      </div>

      {/* 右下フローティングの親指操作ボタン群（下カード撤去後の空きスペースへ配置・上部バーと絶対に被らない） */}
      {!isSearchOpen && (
        <div className="absolute right-2.5 bottom-3 z-20 flex flex-col gap-2 pointer-events-auto">
          {onRepairCoordinates && (
            <button
              type="button"
              onClick={onRepairCoordinates}
              disabled={isRepairingCoords}
              title="全社寺のピン位置を住所から再確認・補正"
              className="w-9 h-9 rounded-full bg-sumi/90 text-kin border border-kin/60 shadow-lg flex items-center justify-center active:scale-95 transition disabled:opacity-60"
            >
              <RefreshCw className={`w-4 h-4 ${isRepairingCoords ? 'animate-spin' : ''}`} />
            </button>
          )}

          <button
            type="button"
            onClick={cycleTileStyle}
            title={`地図切替（現在: ${currentTile.label}）`}
            className="w-9 h-9 rounded-full bg-washi/95 text-sumi border border-kin shadow-lg flex items-center justify-center active:scale-95 transition"
          >
            <Layers className="w-4 h-4 text-sumi" />
          </button>

          <button
            type="button"
            onClick={onRecenterUser}
            title="現在地へ移動"
            className="w-9 h-9 rounded-full bg-washi/95 text-sumi border-2 border-kin shadow-lg flex items-center justify-center active:scale-95 transition"
          >
            <Navigation className="w-4 h-4 text-shuiro" />
          </button>
        </div>
      )}

      {/* マップ本体（フル画面表示：下のカードは廃止） */}
      <div className="flex-1 w-full h-full">
        <MapContainer
          center={[userLocation.lat, userLocation.lng]}
          zoom={11}
          zoomControl={false}
          className="w-full h-full"
        >
          <TileLayer
            key={currentTile.id}
            attribution={currentTile.attribution}
            url={currentTile.url}
            maxZoom={20}
          />

          <MapController
            targetCoord={flyTarget}
            boundsTarget={boundsTarget}
            onMapBlankClick={() => {
              if (isSearchOpen) setIsSearchOpen(false);
            }}
          />

          {/* GPS測位済みの場合のみ現在地ブルーピンを表示 */}
          {!userLocation.isFallback &&
            Number.isFinite(userLocation.lat) &&
            Number.isFinite(userLocation.lng) && (
              <Marker position={[userLocation.lat, userLocation.lng]} icon={userLocationIcon} />
            )}

          {/* 行ったことのある社寺＆お気に入りのみの正確なカスタムピン */}
          {displayMarkers.map(({ spot, displayLat, displayLng }) => {
            const isSelected = selectedSpot?.id === spot.id;
            const zOffset = isSelected
              ? 600
              : !spot.isVisited && spot.isFavorite
              ? 350
              : 150;
            return (
              <Marker
                key={spot.id}
                position={[displayLat, displayLng]}
                zIndexOffset={zOffset}
                icon={createCustomSpotIcon(spot, spot.isVisited, isSelected, spot.isFavorite, false)}
                eventHandlers={{
                  click: () => {
                    onSelectSpot(spot);
                  }
                }}
              />
            );
          })}

          {/* 検索から詳細確認中の一時プレビューピン（閉じたら消える） */}
          {previewSpot && (
            <Marker
              key={`preview-${previewSpot.id}`}
              position={[previewSpot.lat, previewSpot.lng]}
              zIndexOffset={700}
              icon={createCustomSpotIcon(previewSpot, false, true, false, true)}
              eventHandlers={{
                click: () => onSelectSpot(previewSpot)
              }}
            />
          )}
        </MapContainer>
      </div>

      {/* 左下の控えめなピン色凡例（参拝済神社／参拝済寺院／未参拝お気に入り） */}
      <div className="absolute left-2.5 bottom-2.5 z-20 pointer-events-none">
        <div className="flex items-center gap-2 bg-sumi/85 backdrop-blur-sm text-washi px-2.5 py-1 rounded-full border border-kin/40 shadow-md text-[10px] font-serif font-bold">
          <span className="inline-flex items-center gap-1">
            <span className="w-2.5 h-2.5 rounded-full bg-shuiro border border-washi inline-block" />
            神社済
          </span>
          <span className="inline-flex items-center gap-1">
            <span className="w-2.5 h-2.5 rounded-full bg-tera border border-washi inline-block" />
            寺院済
          </span>
          <span className="inline-flex items-center gap-1 text-violet-200">
            <span className="w-2.5 h-2.5 rounded-full bg-violet-600 border border-amber-400 inline-block" />
            未参拝★
          </span>
        </div>
      </div>

      {/* 未登録時の案内カード */}
      {enrichedSpots.length === 0 && (
        <div className="absolute inset-x-4 bottom-12 z-20 pointer-events-auto">
          <div className="rounded-2xl bg-washi/95 backdrop-blur-md border-2 border-kin p-4 shadow-2xl text-center space-y-1.5">
            <p className="font-serif font-bold text-sm text-sumi">
              まだ表示する神社・お寺がありません
            </p>
            <p className="text-[11px] text-sumi-muted leading-relaxed">
              上の検索バーからお気に入りを追加するか、右上の「＋追加」から参拝済みの御朱印を登録すると、正確な住所位置にピンが表示されます。
            </p>
          </div>
        </div>
      )}
    </div>
  );
}
