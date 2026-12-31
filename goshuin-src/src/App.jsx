import React, { useState, useEffect, useCallback, useRef } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import {
  BookOpen,
  MapPin,
  PlusCircle,
  HardDrive,
  Settings,
  Star,
  X,
  CheckCircle2,
  Sparkles
} from 'lucide-react';
import { emitToast } from './utils/toast.js';
import { db, getPlaceId, extractPrefectureFromSpot, toFiniteCoord } from './db/database.js';
import { DEFAULT_CENTER } from './data/seedSpots.js';
import { calcDistanceMeters, formatDistanceLabel } from './services/shrineSearchService.js';
import {
  repairMisplacedSpotCoordinates,
  detectPrefFromAddress,
  isLegacyAkashiFallbackCoord
} from './services/accurateGeocoder.js';
import {
  getSavedCouplePasscode,
  syncCoupleGoshuinData,
  syncCoupleIfConnectedThrottled
} from './services/coupleSyncService.js';
import MapView from './components/MapView.jsx';
import SpotBottomSheet from './components/SpotBottomSheet.jsx';
import AlbumView from './components/AlbumView.jsx';
import AiConciergeView from './components/AiConciergeView.jsx';
import PastGoshuinModal from './components/PastGoshuinModal.jsx';
import GeminiSpotImportModal from './components/GeminiSpotImportModal.jsx';
import ExitConfirmModal from './components/ExitConfirmModal.jsx';
import {
  BackHandlerProvider,
  useBackHandler,
  useBackHandlerContext
} from './contexts/BackHandlerContext.jsx';
import { isIOSDevice } from './utils/platform.js';

function AppContent({ activeTab, setActiveTab }) {
  const isIOS = React.useMemo(() => isIOSDevice(), []);

  // モーダル開閉ステート
  const [isAddPastModalOpen, setIsAddPastModalOpen] = useState(false);
  const [isGeminiImportOpen, setIsGeminiImportOpen] = useState(false);
  const [isSettingsMenuOpen, setIsSettingsMenuOpen] = useState(false);
  const [toastState, setToastState] = useState(null);
  const toastTimerRef = useRef(null);

  const isCoupleConnected = Boolean(getSavedCouplePasscode());

  // 現在地座標（GPS測位までの初期中心は兵庫県明石市周辺）
  const [userLocation, setUserLocation] = useState({
    lat: DEFAULT_CENTER.lat,
    lng: DEFAULT_CENTER.lng,
    isFallback: true
  });

  // 地図移動ターゲット（特定スポット選択や現在地移動時に使用）
  const [flyTarget, setFlyTarget] = useState(null);

  // マイマップのフィルタ（初期値は「参拝済＋お気に入りのすべて」）
  const [filterType, setFilterType] = useState('all');
  const [selectedMapPrefecture, setSelectedMapPrefecture] = useState('ALL');
  const [mapFitTrigger, setMapFitTrigger] = useState(0);
  const [isRepairingCoords, setIsRepairingCoords] = useState(false);

  const [selectedSpot, setSelectedSpot] = useState(null);
  const [selectedEntryIdForSheet, setSelectedEntryIdForSheet] = useState('');
  const [pastModalDefaultBookId, setPastModalDefaultBookId] = useState('');
  const spotSheetCloseRef = useRef(null);

  // ★戻るボタン連動ハンドラー登録（寺社詳細・各モーダル）
  useBackHandler({
    id: 'spot-detail-sheet',
    isOpen: Boolean(selectedSpot),
    onBack: () => {
      if (typeof spotSheetCloseRef.current === 'function') {
        spotSheetCloseRef.current();
      } else {
        setSelectedSpot(null);
        setSelectedEntryIdForSheet('');
      }
    },
    priority: 10
  });

  useBackHandler({
    id: 'add-past-modal',
    isOpen: isAddPastModalOpen,
    onBack: () => setIsAddPastModalOpen(false),
    priority: 10
  });

  useBackHandler({
    id: 'gemini-import-modal',
    isOpen: isGeminiImportOpen,
    onBack: () => setIsGeminiImportOpen(false),
    priority: 11
  });

  useBackHandler({
    id: 'settings-menu-sheet',
    isOpen: isSettingsMenuOpen,
    onBack: () => setIsSettingsMenuOpen(false),
    priority: 12
  });

  // グローバルトースト通知リスナー
  useEffect(() => {
    const handleToast = (ev) => {
      const detail = ev?.detail;
      if (!detail?.message) return;
      setToastState(detail);
      if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
      toastTimerRef.current = setTimeout(() => {
        setToastState(null);
      }, 2600);
    };
    window.addEventListener('goshuin-toast', handleToast);
    return () => {
      window.removeEventListener('goshuin-toast', handleToast);
      if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    };
  }, []);

  // アプリ終了確認アナウンスの開閉ステート
  const { isExitConfirmOpen, setIsExitConfirmOpen } = useBackHandlerContext();

  // Dexie.js (IndexedDB) から参拝記録・実物御朱印帳・お気に入りをリアルタイム購読
  const visitRecords = useLiveQuery(() => db.visits.toArray(), [], []);
  const goshuinBooks = useLiveQuery(() => db.books.toArray(), [], []);
  const favoriteRecords = useLiveQuery(() => db.favorites.toArray(), [], []);

  // お気に入り社寺ID（spotId）をキーにした参照マップ
  const favoriteMap = React.useMemo(() => {
    const map = {};
    for (const fav of favoriteRecords || []) {
      map[fav.spotId] = fav;
    }
    return map;
  }, [favoriteRecords]);

  // 社寺ID（placeId）をキーにした参照マップ（visited:true を最優先）
  const visitMap = React.useMemo(() => {
    const map = {};
    for (const rec of visitRecords || []) {
      const pid = getPlaceId(rec);
      const cur = map[pid];
      if (!cur) {
        map[pid] = rec;
      } else if (!cur.visited && rec.visited) {
        map[pid] = rec;
      } else if (cur.visited === rec.visited && rec.spotId === pid) {
        map[pid] = rec;
      }
    }
    return map;
  }, [visitRecords]);

  // ★マイスポット一覧：「行ったことのある神社・お寺（参拝済）」と「お気に入り」のみから構築
  // ・周辺検索（Overpass/Wikipedia）や初期シードピンは一切混ぜない
  // ・同一社寺が参拝済とお気に入りで別IDになっていた場合も名前＋距離で統合し、取りこぼしや色ズレを防ぐ
  const mySpots = React.useMemo(() => {
    const normName = (n = '') => String(n).replace(/（.*?）|\(.*?\)|\s+/g, '').trim();

    const attachLiveDistance = (spotObj) => {
      const lat = toFiniteCoord(spotObj.lat);
      const lng = toFiniteCoord(spotObj.lng);
      if (lat === undefined || lng === undefined) {
        return {
          ...spotObj,
          lat: undefined,
          lng: undefined,
          distanceMeters: undefined,
          distanceKm: undefined,
          distanceLabel: ''
        };
      }
      const meters = calcDistanceMeters(userLocation.lat, userLocation.lng, lat, lng);
      return {
        ...spotObj,
        lat,
        lng,
        distanceMeters: meters,
        distanceKm: Math.round((meters / 1000) * 10) / 10,
        distanceLabel: formatDistanceLabel(meters)
      };
    };

    const byId = new Map();

    // 1. 行ったことのある神社・お寺（参拝済）を placeId 単位で集約
    for (const rec of visitRecords || []) {
      if (!rec || !rec.visited) continue;
      const pid = getPlaceId(rec);
      const rLat = toFiniteCoord(rec.lat);
      const rLng = toFiniteCoord(rec.lng);
      const rAddr = String(rec.address || '').trim();
      const rBroken = isLegacyAkashiFallbackCoord(rLat, rLng, rAddr);
      const rPref = detectPrefFromAddress(rAddr) || extractPrefectureFromSpot(rec);

      const existing = byId.get(pid);
      if (!existing) {
        byId.set(pid, {
          id: pid,
          name: rec.name || '名称未設定',
          type: rec.type || 'shrine',
          denomination:
            rec.denomination || (rec.type === 'temple' ? '仏教（寺院）' : '神道（神社）'),
          address: rAddr,
          prefecture: rPref,
          lat: rLat,
          lng: rLng,
          isLegacyBroken: rBroken,
          isVisited: true,
          isFavorite: Boolean(favoriteMap[pid]),
          favoriteSpotId: favoriteMap[pid] ? pid : '',
          description: 'マイ御朱印帳に登録された参拝スポットです。',
          sampleGoshuin: rec.sampleGoshuin || [],
          hasGoshuin: true,
          updatedAt: rec.updatedAt || rec.visitedAt || ''
        });
      } else {
        if ((!existing.address || rAddr.length > existing.address.length) && rAddr) {
          existing.address = rAddr;
          existing.prefecture = detectPrefFromAddress(rAddr) || extractPrefectureFromSpot({ ...rec, address: rAddr });
        }
        if (
          (existing.lat === undefined || existing.lng === undefined || existing.isLegacyBroken) &&
          rLat !== undefined &&
          rLng !== undefined &&
          !rBroken
        ) {
          existing.lat = rLat;
          existing.lng = rLng;
          existing.isLegacyBroken = false;
        }
      }
    }

    // 2. お気に入り登録済みの社寺を統合（ID一致、または同名＆600m以内の参拝済スポットと統合）
    for (const fav of favoriteRecords || []) {
      if (!fav || !fav.spotId) continue;
      const fLat = toFiniteCoord(fav.lat);
      const fLng = toFiniteCoord(fav.lng);
      const fAddr = String(fav.address || '').trim();
      const fBroken = isLegacyAkashiFallbackCoord(fLat, fLng, fAddr);
      // 住所に都道府県が明記されていればそちらを優先（例: 兵庫県丹波市なのに三重県になっていた誤登録を解消）
      const explicitAddrPref = detectPrefFromAddress(fAddr);
      const fPref = explicitAddrPref || fav.prefecture || extractPrefectureFromSpot(fav);

      let existing = byId.get(fav.spotId);
      if (!existing) {
        const favNorm = normName(fav.name);
        if (favNorm) {
          for (const item of byId.values()) {
            if (!item.isVisited) continue;
            if (normName(item.name) !== favNorm) continue;
            const samePref = item.prefecture === fPref || !fPref || fPref === '未分類';
            const closeEnough =
              item.lat !== undefined &&
              item.lng !== undefined &&
              fLat !== undefined &&
              fLng !== undefined &&
              calcDistanceMeters(item.lat, item.lng, fLat, fLng) <= 600;
            if (closeEnough || (samePref && (item.isLegacyBroken || fBroken))) {
              existing = item;
              break;
            }
          }
        }
      }

      if (existing) {
        existing.isFavorite = true;
        existing.favoriteSpotId = fav.spotId;
        if (explicitAddrPref) {
          existing.prefecture = explicitAddrPref;
        } else if ((!existing.prefecture || existing.prefecture === '未分類') && fPref) {
          existing.prefecture = fPref;
        }
        if (!existing.address && fAddr) existing.address = fAddr;
        if (
          (existing.lat === undefined || existing.lng === undefined || existing.isLegacyBroken) &&
          fLat !== undefined &&
          fLng !== undefined &&
          !fBroken
        ) {
          existing.lat = fLat;
          existing.lng = fLng;
          existing.isLegacyBroken = false;
        }
      } else {
        byId.set(fav.spotId, {
          id: fav.spotId,
          name: fav.name || '名称未設定',
          type: fav.type || 'shrine',
          denomination:
            fav.denomination || (fav.type === 'temple' ? '仏教（寺院）' : '神道（神社）'),
          address: fAddr || fPref || '',
          prefecture: fPref,
          lat: fLat,
          lng: fLng,
          isLegacyBroken: fBroken,
          isVisited: false,
          isFavorite: true,
          favoriteSpotId: fav.spotId,
          description: `${fPref || ''}のお気に入りに登録された参拝スポットです。`,
          sampleGoshuin: fav.sampleGoshuin || [],
          hasGoshuin: true,
          updatedAt: fav.updatedAt || fav.createdAt || ''
        });
      }
    }

    const list = Array.from(byId.values()).map(attachLiveDistance);

    if (!userLocation.isFallback) {
      list.sort((a, b) => (a.distanceMeters ?? Infinity) - (b.distanceMeters ?? Infinity));
    } else {
      list.sort((a, b) => String(b.updatedAt || '').localeCompare(String(a.updatedAt || '')));
    }
    return list;
  }, [visitRecords, favoriteRecords, favoriteMap, userLocation.lat, userLocation.lng, userLocation.isFallback]);

  // 選択中スポットには常に最新のDB座標・住所・距離を反映
  const liveSelectedSpot = React.useMemo(() => {
    if (!selectedSpot) return null;
    const latest = mySpots.find((s) => s.id === selectedSpot.id);
    const merged = latest ? { ...selectedSpot, ...latest } : selectedSpot;
    const sLat = toFiniteCoord(merged.lat);
    const sLng = toFiniteCoord(merged.lng);
    if (sLat === undefined || sLng === undefined) return merged;
    const meters = calcDistanceMeters(userLocation.lat, userLocation.lng, sLat, sLng);
    return {
      ...merged,
      lat: sLat,
      lng: sLng,
      distanceMeters: meters,
      distanceKm: Math.round((meters / 1000) * 10) / 10,
      distanceLabel: formatDistanceLabel(meters)
    };
  }, [selectedSpot, mySpots, userLocation.lat, userLocation.lng]);

  const visitedCount = React.useMemo(
    () => (visitRecords || []).filter((r) => r.visited).length,
    [visitRecords]
  );

  const visitedPlaceCount = React.useMemo(() => {
    const set = new Set();
    for (const r of visitRecords || []) {
      if (r && r.visited) set.add(getPlaceId(r));
    }
    return set.size;
  }, [visitRecords]);

  const unvisitedFavCount = React.useMemo(
    () => mySpots.filter((s) => !s.isVisited && s.isFavorite).length,
    [mySpots]
  );

  // 既存データの住所⇔座標のズレを国土地理院APIで自動修復する共通関数
  const runCoordinateRepair = useCallback(async ({ forceAll = false, notifyIfNone = false } = {}) => {
    setIsRepairingCoords(true);
    try {
      const res = await repairMisplacedSpotCoordinates({ forceAll });
      if (res.totalFixed > 0) {
        const countLabel = res.fixedNames.length || res.totalFixed;
        emitToast(`📍 ${countLabel}社寺の地図位置を住所に合わせて正確に補正しました`);
        setMapFitTrigger((n) => n + 1);
      } else if (notifyIfNone) {
        emitToast('すべての社寺のピン位置は住所と一致しています');
      }
      return res;
    } catch {
      if (notifyIfNone) {
        emitToast('位置補正の通信に失敗しました。電波状況をご確認ください', 'warn');
      }
      return { fixedVisits: 0, fixedFavorites: 0, totalFixed: 0, fixedNames: [] };
    } finally {
      setIsRepairingCoords(false);
    }
  }, []);

  // 起動時および画面復帰時に最新ServiceWorkerの即時適用＆夫婦クラウド同期＆住所座標自動補正を実行
  useEffect(() => {
    let onControllerChange = null;
    try {
      if (window.self === window.top && 'serviceWorker' in navigator) {
        const hadController = Boolean(navigator.serviceWorker.controller);
        navigator.serviceWorker.getRegistrations().then((regs) => {
          regs.forEach((reg) => {
            reg.update();
            if (reg.waiting) {
              reg.waiting.postMessage({ type: 'SKIP_WAITING' });
            }
          });
        });
        let refreshing = false;
        onControllerChange = () => {
          if (hadController && !refreshing) {
            refreshing = true;
            window.location.reload();
          }
        };
        navigator.serviceWorker.addEventListener('controllerchange', onControllerChange);
      }
    } catch {
      // ignore
    }

    // 起動時：夫婦共有が有効なら先に同期してから座標修復、未接続なら即座標修復
    if (getSavedCouplePasscode()) {
      syncCoupleGoshuinData()
        .catch(() => {})
        .finally(() => {
          runCoordinateRepair({ forceAll: false });
        });
    } else {
      runCoordinateRepair({ forceAll: false });
    }

    const handleForegroundSync = () => {
      if (document.visibilityState === 'visible' && getSavedCouplePasscode()) {
        syncCoupleIfConnectedThrottled(6000)
          .then((res) => {
            if (res?.ok) {
              runCoordinateRepair({ forceAll: false });
            }
          })
          .catch(() => {});
      }
    };

    document.addEventListener('visibilitychange', handleForegroundSync);
    window.addEventListener('focus', handleForegroundSync);
    window.addEventListener('online', handleForegroundSync);

    const periodicTimer = setInterval(() => {
      if (document.visibilityState === 'visible' && getSavedCouplePasscode()) {
        syncCoupleIfConnectedThrottled(25000).catch(() => {});
      }
    }, 45000);

    return () => {
      document.removeEventListener('visibilitychange', handleForegroundSync);
      window.removeEventListener('focus', handleForegroundSync);
      window.removeEventListener('online', handleForegroundSync);
      if (onControllerChange && 'serviceWorker' in navigator) {
        navigator.serviceWorker.removeEventListener('controllerchange', onControllerChange);
      }
      clearInterval(periodicTimer);
    };
  }, [runCoordinateRepair]);

  // タブ移動時にも最新共有データを自動取得
  useEffect(() => {
    if (!isCoupleConnected) return;
    if (activeTab === 'concierge' || activeTab === 'album' || filterType === 'favorite') {
      syncCoupleIfConnectedThrottled(5000).catch(() => {});
    }
  }, [activeTab, filterType, isCoupleConnected]);

  // あしあとホームからの「結果を貼って登録」ダイレクト起動（初回クエリ & postMessage両対応）
  useEffect(() => {
    try {
      const params = new URLSearchParams(window.location.search);
      if (params.get('openImport') === '1') {
        setIsGeminiImportOpen(true);
        params.delete('openImport');
        const nextQuery = params.toString();
        const nextUrl = `${window.location.pathname}${nextQuery ? `?${nextQuery}` : ''}${window.location.hash || ''}`;
        window.history.replaceState(null, '', nextUrl);
      }
    } catch {
      // ignore
    }

    const onParentMessage = (ev) => {
      if (ev.origin && ev.origin !== window.location.origin) return;
      const msg = ev && ev.data;
      if (msg && msg.type === 'ashiato:open-goshuin-import') {
        setIsGeminiImportOpen(true);
      }
    };
    window.addEventListener('message', onParentMessage);
    return () => window.removeEventListener('message', onParentMessage);
  }, []);

  const handleQuickSyncCouple = useCallback(async () => {
    if (!getSavedCouplePasscode()) return { ok: false, skipped: true };
    const res = await syncCoupleGoshuinData();
    if (res?.ok) {
      emitToast(`共有データを最新にしました（${res.syncedAt}）`);
      runCoordinateRepair({ forceAll: false });
    } else {
      emitToast('共有同期をスキップしました', 'warn');
    }
    return res;
  }, [runCoordinateRepair]);

  const userLocationRef = useRef(userLocation);
  userLocationRef.current = userLocation;
  const hadRealGpsFixRef = useRef(false);

  // 現在地GPS測位（現在地ブルーピン＆正確な距離表示用・周辺社寺検索は行わない）
  useEffect(() => {
    if (!navigator.geolocation) return;
    let unmounted = false;

    const applyGpsFix = (pos) => {
      if (unmounted || !pos?.coords) return;
      const lat = pos.coords.latitude;
      const lng = pos.coords.longitude;
      const accuracy = pos.coords.accuracy || 999;
      if (typeof lat !== 'number' || typeof lng !== 'number' || Number.isNaN(lat) || Number.isNaN(lng)) {
        return;
      }

      const prev = userLocationRef.current;
      const movedMeters = prev?.isFallback
        ? Infinity
        : calcDistanceMeters(prev.lat, prev.lng, lat, lng);
      const improvedAccuracy = (prev?.accuracy || 9999) - accuracy > 40;

      if (!hadRealGpsFixRef.current || movedMeters >= 25 || improvedAccuracy) {
        hadRealGpsFixRef.current = true;
        const nextLoc = { lat, lng, accuracy, isFallback: false };
        userLocationRef.current = nextLoc;
        setUserLocation(nextLoc);
      }
    };

    navigator.geolocation.getCurrentPosition(applyGpsFix, () => {}, {
      enableHighAccuracy: false,
      timeout: 4500,
      maximumAge: 120000
    });

    const watchId = navigator.geolocation.watchPosition(applyGpsFix, () => {}, {
      enableHighAccuracy: true,
      timeout: 15000,
      maximumAge: 10000
    });

    return () => {
      unmounted = true;
      navigator.geolocation.clearWatch(watchId);
    };
  }, []);

  // スポット選択時に地図をスムーズに移動してボトムシートを表示
  const handleSelectSpot = (spot, initialEntryId = '') => {
    setActiveTab('map');
    setSelectedSpot(spot);
    setSelectedEntryIdForSheet(initialEntryId || '');
    const lat = toFiniteCoord(spot?.lat);
    const lng = toFiniteCoord(spot?.lng);
    if (lat !== undefined && lng !== undefined) {
      setFlyTarget({
        lat,
        lng,
        zoom: 15,
        ts: Date.now()
      });
    }
  };

  // 御朱印帳から社寺詳細を開く
  const handleOpenSpotDetailFromAlbum = (spot, initialEntryId = '') => {
    setSelectedSpot(spot);
    setSelectedEntryIdForSheet(initialEntryId || '');
  };

  // 行きたいタブから「指定県のお気に入りのみマップ表示」へジャンプ
  const handleShowPrefectureFavoritesOnMap = (prefecture) => {
    setSelectedSpot(null);
    setSelectedEntryIdForSheet('');
    setFlyTarget(null);
    setSelectedMapPrefecture(prefecture || 'ALL');
    setFilterType('favorite');
    setMapFitTrigger((n) => n + 1);
    setActiveTab('map');
  };

  // 現在地へ戻るボタン
  const handleRecenterUser = () => {
    if (navigator.geolocation) {
      navigator.geolocation.getCurrentPosition(
        (pos) => {
          const lat = pos.coords.latitude;
          const lng = pos.coords.longitude;
          hadRealGpsFixRef.current = true;
          const nextLoc = {
            lat,
            lng,
            accuracy: pos.coords.accuracy || 50,
            isFallback: false
          };
          userLocationRef.current = nextLoc;
          setUserLocation(nextLoc);
          setFlyTarget({ lat, lng, zoom: 14, ts: Date.now() });
        },
        () => {
          const cur = userLocationRef.current;
          emitToast('現在地のGPS測位に失敗しました（位置情報許可をご確認ください）', 'warn');
          setFlyTarget({
            lat: cur.lat,
            lng: cur.lng,
            zoom: 13,
            ts: Date.now()
          });
        },
        { enableHighAccuracy: true, timeout: 10000, maximumAge: 0 }
      );
      return;
    }
    const cur = userLocationRef.current;
    setFlyTarget({
      lat: cur.lat,
      lng: cur.lng,
      zoom: 13,
      ts: Date.now()
    });
  };

  return (
    <div className="min-h-screen w-full bg-sumi flex justify-center">
      <div className="w-full max-w-[430px] h-[100dvh] bg-washi flex flex-col shadow-2xl relative overflow-hidden border-x border-kin/20">
        {/* スリム1行和モダンヘッダー */}
        <header className="bg-sumi text-washi px-3 pb-1.5 safe-top-header border-b border-kin/40 shrink-0 z-30">
          <div className="flex items-center justify-between gap-2 min-w-0">
            <div className="flex items-center gap-2 min-w-0">
              <div className="w-7 h-7 rounded-lg bg-shuiro border border-kin flex items-center justify-center shadow-inner shrink-0">
                <span className="font-serif font-black text-xs text-washi">朱</span>
              </div>
              <div className="min-w-0">
                <h1 className="font-serif font-bold text-sm tracking-wider text-washi whitespace-nowrap leading-tight">
                  御朱印めぐり
                </h1>
                <p className="text-[9px] text-washi/75 flex items-center gap-1 truncate leading-tight">
                  <MapPin className="w-2.5 h-2.5 text-shuiro shrink-0" />
                  <span className="truncate">
                    参拝済 {visitedPlaceCount}社寺 ・ 未参拝★ {unvisitedFavCount}件
                  </span>
                </p>
              </div>
            </div>

            <div className="flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                onClick={() => setIsAddPastModalOpen(true)}
                className="py-1.5 px-2.5 rounded-xl bg-shuiro border border-kin/70 text-washi text-[11px] font-serif font-bold flex items-center gap-1 active:scale-95 transition shadow whitespace-nowrap"
                title="御朱印を写真・日付・住所で登録"
              >
                <PlusCircle className="w-3.5 h-3.5 text-kin shrink-0" />
                <span>追加</span>
              </button>

              <button
                type="button"
                onClick={() => setIsSettingsMenuOpen(true)}
                className="relative py-1.5 px-2.5 rounded-xl bg-sumi-light border border-kin/50 text-washi text-[11px] font-serif font-bold flex items-center gap-1 active:scale-95 transition shadow whitespace-nowrap"
                title="地図位置補正・あしあと統合設定"
              >
                <Settings className="w-3.5 h-3.5 text-kin shrink-0" />
                <span>設定</span>
              </button>
            </div>
          </div>
        </header>

        {/* メインコンテンツ領域 */}
        <main className="flex-1 relative overflow-hidden">
          {activeTab === 'map' && (
            <MapView
              userLocation={userLocation}
              spots={mySpots}
              visitMap={visitMap}
              favoriteMap={favoriteMap}
              selectedSpot={liveSelectedSpot}
              onSelectSpot={handleSelectSpot}
              filterType={filterType}
              onFilterChange={setFilterType}
              selectedPrefecture={selectedMapPrefecture}
              onChangePrefecture={setSelectedMapPrefecture}
              fitTrigger={mapFitTrigger}
              flyTarget={flyTarget}
              onRecenterUser={handleRecenterUser}
              isCoupleConnected={isCoupleConnected}
              onQuickSyncCouple={handleQuickSyncCouple}
              isRepairingCoords={isRepairingCoords}
              onRepairCoordinates={() =>
                runCoordinateRepair({ forceAll: true, notifyIfNone: true })
              }
            />
          )}

          {activeTab === 'concierge' && (
            <AiConciergeView
              userLocation={userLocation}
              spots={mySpots}
              allVisits={visitRecords || []}
              favorites={favoriteRecords || []}
              visitMap={visitMap}
              onSelectSpotOnMap={handleSelectSpot}
              onShowPrefectureFavoritesOnMap={handleShowPrefectureFavoritesOnMap}
              onOpenAiSettings={() => emitToast('御朱印側の個別API設定は廃止しました', 'warn')}
              onOpenGeminiImport={() => setIsGeminiImportOpen(true)}
              isCoupleConnected={isCoupleConnected}
              onQuickSyncCouple={handleQuickSyncCouple}
            />
          )}

          {activeTab === 'album' && (
            <AlbumView
              visitRecords={visitRecords || []}
              books={goshuinBooks || []}
              allSpots={mySpots}
              onSelectSpotOnMap={() => setActiveTab('map')}
              onOpenSpotDetail={handleOpenSpotDetailFromAlbum}
              onOpenAddPastModal={(bookId = '') => {
                setPastModalDefaultBookId(typeof bookId === 'string' ? bookId : '');
                setIsAddPastModalOpen(true);
              }}
            />
          )}
        </main>

        {/* 画面下部の軽量トースト通知 */}
        {toastState && (
          <div className="pointer-events-none fixed bottom-20 left-1/2 -translate-x-1/2 z-[1400] w-max max-w-[90vw] animate-slide-up">
            <div className="px-3.5 py-2 rounded-full bg-sumi/95 text-washi border border-kin/70 shadow-2xl flex items-center gap-1.5 text-xs font-serif font-bold backdrop-blur-md">
              <CheckCircle2 className="w-3.5 h-3.5 text-kin shrink-0" />
              <span>{toastState.message}</span>
            </div>
          </div>
        )}

        {/* 下部タブバー（シンプル3タブ：マップ / 行きたい / 御朱印帳） */}
        <nav
          className={`bg-sumi text-washi border-t border-kin/40 px-3 safe-bottom-nav shrink-0 z-30 ${
            isIOS ? 'pt-1.5' : 'pt-2'
          }`}
        >
          <div className="grid grid-cols-3 gap-2">
            <button
              type="button"
              onClick={() => setActiveTab('map')}
              className={`flex items-center justify-center gap-1.5 py-2.5 rounded-2xl font-serif font-bold text-xs transition ${
                activeTab === 'map'
                  ? 'bg-shuiro text-washi shadow-md border border-kin/40'
                  : 'text-washi/70 hover:text-washi'
              }`}
            >
              <MapPin className="w-4 h-4" />
              <span>マップ</span>
            </button>

            <button
              type="button"
              onClick={() => setActiveTab('concierge')}
              className={`relative flex items-center justify-center gap-1.5 py-2.5 rounded-2xl font-serif font-bold text-xs transition ${
                activeTab === 'concierge'
                  ? 'bg-shuiro text-washi shadow-md border border-kin/40'
                  : 'text-washi/70 hover:text-washi'
              }`}
            >
              <Star className="w-4 h-4 text-amber-400 fill-amber-400/30" />
              <span>行きたい</span>
              {(favoriteRecords || []).length > 0 && (
                <span className="px-1.5 py-0.2 rounded-full bg-amber-400 text-sumi text-[10px] font-sans font-black">
                  {(favoriteRecords || []).length}
                </span>
              )}
            </button>

            <button
              type="button"
              onClick={() => setActiveTab('album')}
              className={`relative flex items-center justify-center gap-1.5 py-2.5 rounded-2xl font-serif font-bold text-xs transition ${
                activeTab === 'album'
                  ? 'bg-shuiro text-washi shadow-md border border-kin/40'
                  : 'text-washi/70 hover:text-washi'
              }`}
            >
              <BookOpen className="w-4 h-4" />
              <span>御朱印帳</span>
              {visitedCount > 0 && (
                <span className="px-1.5 py-0.2 rounded-full bg-kin text-sumi text-[10px] font-sans font-black">
                  {visitedCount}
                </span>
              )}
            </button>
          </div>
        </nav>

        {/* ⚙ 設定ボトムメニュー（地図補正・取込・統合案内） */}
        {isSettingsMenuOpen && (
          <div className="fixed inset-0 z-[1300] flex items-end justify-center">
            <div
              className="absolute inset-0 bg-black/50 backdrop-blur-[1px]"
              onClick={() => setIsSettingsMenuOpen(false)}
            />
            <div className="relative w-full max-w-[430px] rounded-t-3xl bg-washi border-t-2 border-kin shadow-2xl p-4 pb-6 space-y-3 animate-slide-up">
              <div className="flex items-center justify-between pb-2 border-b border-kin/30">
                <h2 className="font-serif font-black text-sm text-sumi flex items-center gap-1.5">
                  <Settings className="w-4 h-4 text-shuiro" />
                  アプリ設定・共有・移行
                </h2>
                <button
                  type="button"
                  onClick={() => setIsSettingsMenuOpen(false)}
                  className="p-1.5 rounded-xl bg-sumi/10 text-sumi active:scale-95 transition"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="space-y-2">
                <button
                  type="button"
                  onClick={() => {
                    setIsSettingsMenuOpen(false);
                    setIsGeminiImportOpen(true);
                  }}
                  className="w-full p-3 rounded-2xl bg-washi-dark border border-kin/50 hover:border-amber-500 flex items-center justify-between gap-3 active:scale-[0.99] transition text-left"
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    <div className="w-9 h-9 rounded-xl bg-sumi text-kin flex items-center justify-center shrink-0">
                      <Sparkles className="w-4 h-4" />
                    </div>
                    <div className="min-w-0">
                      <p className="font-serif font-bold text-xs text-sumi">
                        Gemini・Googleマップから一括取込
                      </p>
                      <p className="text-[10px] text-sumi-muted truncate">
                        調べた神社リストを「★行きたい」へまとめて登録
                      </p>
                    </div>
                  </div>
                  <span className="text-[10px] text-shuiro font-bold shrink-0">開く →</span>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    setIsSettingsMenuOpen(false);
                    runCoordinateRepair({ forceAll: true, notifyIfNone: true });
                  }}
                  className="w-full p-3 rounded-2xl bg-washi-dark border border-kin/50 hover:border-shuiro flex items-center justify-between gap-3 active:scale-[0.99] transition text-left"
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    <div className="w-9 h-9 rounded-xl bg-shuiro text-washi flex items-center justify-center shrink-0">
                      <MapPin className="w-4 h-4" />
                    </div>
                    <div className="min-w-0">
                      <p className="font-serif font-bold text-xs text-sumi">
                        登録済み社寺の地図位置を再補正
                      </p>
                      <p className="text-[10px] text-sumi-muted truncate">
                        国土地理院データで住所とピン位置のズレを全件チェック
                      </p>
                    </div>
                  </div>
                  <span className="text-[10px] text-shuiro font-bold shrink-0">実行 →</span>
                </button>

                <div className="w-full p-3 rounded-2xl bg-washi-dark/70 border border-kin/30 flex items-center justify-between gap-3">
                  <div className="flex items-center gap-2.5 min-w-0">
                    <div className="w-9 h-9 rounded-xl bg-amber-100/80 text-amber-800 flex items-center justify-center shrink-0">
                      <HardDrive className="w-4 h-4" />
                    </div>
                    <div className="min-w-0">
                      <p className="font-serif font-bold text-xs text-sumi">
                        合言葉・同期・バックアップは「あしあと」に統合
                      </p>
                      <p className="text-[10px] text-sumi-muted">
                        あしあと設定から一括管理できます（御朱印側の個別API設定は廃止しました）
                      </p>
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </div>
        )}

        {liveSelectedSpot && (
          <SpotBottomSheet
            key={liveSelectedSpot.id}
            spot={liveSelectedSpot}
            initialEntryId={selectedEntryIdForSheet}
            closeActionRef={spotSheetCloseRef}
            userLocation={userLocation}
            visitRecord={visitMap[liveSelectedSpot.id] || null}
            favoriteRecord={
              favoriteMap[liveSelectedSpot.favoriteSpotId || liveSelectedSpot.id] ||
              favoriteMap[liveSelectedSpot.id] ||
              null
            }
            allVisits={visitRecords || []}
            books={goshuinBooks || []}
            onClose={() => {
              setSelectedSpot(null);
              setSelectedEntryIdForSheet('');
            }}
            onSaved={(updated) => {
              if (updated && Number.isFinite(updated.lat) && Number.isFinite(updated.lng)) {
                setSelectedSpot((prev) =>
                  prev
                    ? {
                        ...prev,
                        address: updated.address || prev.address,
                        lat: updated.lat,
                        lng: updated.lng
                      }
                    : prev
                );
              }
              try {
                if (window.parent && window.parent !== window) {
                  window.parent.postMessage({ type: 'life-hub:goshuin-updated' }, window.location.origin);
                }
              } catch {
                // ignore
              }
            }}
            onOpenAiSettings={() => emitToast('御朱印側の個別API設定は廃止しました', 'warn')}
          />
        )}

        <PastGoshuinModal
          isOpen={isAddPastModalOpen}
          onClose={() => {
            setIsAddPastModalOpen(false);
            setPastModalDefaultBookId('');
          }}
          defaultBookId={pastModalDefaultBookId}
          allSpots={mySpots}
          allVisits={visitRecords || []}
          favorites={favoriteRecords || []}
          books={goshuinBooks || []}
          userLocation={userLocation}
          onRegistered={() => setActiveTab('album')}
          onOpenAiSettings={() => emitToast('御朱印側の個別API設定は廃止しました', 'warn')}
        />

        <GeminiSpotImportModal
          isOpen={isGeminiImportOpen}
          onClose={() => setIsGeminiImportOpen(false)}
          favorites={favoriteRecords || []}
          allVisits={visitRecords || []}
          onImported={({ prefecture }) => {
            setActiveTab('concierge');
            if (prefecture) {
              setSelectedMapPrefecture(prefecture);
            }
            try {
              if (window.parent && window.parent !== window) {
                window.parent.postMessage({ type: 'life-hub:goshuin-data-changed' }, window.location.origin);
              }
            } catch {
              // ignore
            }
          }}
        />

        {/* どこからでもアプリを終了しようとした際に表示される確認アナウンス */}
        <ExitConfirmModal
          isOpen={isExitConfirmOpen}
          onClose={() => setIsExitConfirmOpen(false)}
        />
      </div>
    </div>
  );
}

/**
 * 予期せぬ描画エラー発生時に画面ブラックアウトを防ぎ、再読み込み案内を表示する安全ガード
 */
class AppErrorBoundary extends React.Component {
  constructor(props) {
    super(props);
    this.state = { hasError: false, message: '' };
  }

  static getDerivedStateFromError(error) {
    return { hasError: true, message: error?.message || '' };
  }

  componentDidCatch(error) {
    console.error('App render error:', error);
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="min-h-screen w-full bg-sumi text-washi flex items-center justify-center p-6">
          <div className="w-full max-w-[360px] rounded-3xl bg-washi text-sumi border-2 border-kin p-6 text-center space-y-3 shadow-2xl">
            <h2 className="font-serif font-black text-base text-shuiro">
              画面の表示中にエラーが発生しました
            </h2>
            <p className="text-xs text-sumi-muted leading-relaxed">
              保存されている御朱印データ・お気に入りは安全に保持されています。下のボタンで再読み込みしてください。
            </p>
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="w-full py-2.5 rounded-xl bg-shuiro text-washi font-serif font-bold text-xs shadow active:scale-95 transition"
            >
              アプリを再読み込みする
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}

/**
 * アプリのルートエントリーコンポーネント
 * 戻るボタン集中管理プロバイダー（BackHandlerProvider）で全体をラップ
 */
export default function App() {
  const [activeTab, setActiveTab] = useState('map');

  return (
    <AppErrorBoundary>
      <BackHandlerProvider activeTab={activeTab} setActiveTab={setActiveTab}>
        <AppContent activeTab={activeTab} setActiveTab={setActiveTab} />
      </BackHandlerProvider>
    </AppErrorBoundary>
  );
}
