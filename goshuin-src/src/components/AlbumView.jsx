import React, { useState, useEffect } from 'react';
import {
  BookOpen,
  Camera,
  MapPin,
  Sparkles,
  Compass,
  PlusCircle,
  Calendar,
  Palette,
  LayoutGrid,
  BookOpenText,
  Maximize2,
  X,
  Edit3,
  Heart,
  Trash2,
  RotateCw,
  ZoomIn,
  Layers,
  Award,
  Plus,
  Settings,
  ChevronRight,
  HardDrive,
  ArrowUpDown,
  Search,
  Map as MapIcon,
  Grid3X3
} from 'lucide-react';
import GoshuinSampleGraphic from './GoshuinSampleGraphic.jsx';
import GoshuinShowcaseModal from './GoshuinShowcaseModal.jsx';
import GoshuinPhotoLightbox from './GoshuinPhotoLightbox.jsx';
import BookManageModal from './BookManageModal.jsx';
import BookAssignModal from './BookAssignModal.jsx';
import AlbumPlaceGroupView from './AlbumPlaceGroupView.jsx';
import AlbumCustomGroupView from './AlbumCustomGroupView.jsx';
import JapanConquestMap from './JapanConquestMap.jsx';
import {
  sortVisitsByReceivedOrder,
  deleteVisitRecord,
  rotateBase64Image90,
  saveVisitRecord,
  extractPrefectureFromSpot,
  ALL_PREFECTURES
} from '../db/database.js';
import { useBackHandler } from '../contexts/BackHandlerContext.jsx';

// 着せ替え可能な5種類の御朱印帳装丁テーマ（かわいい＆おしゃれな和モダン配色）
const COVER_THEMES = [
  {
    id: 'sakura',
    name: '桜金襴（さくら）',
    emoji: '🌸',
    coverBg: 'bg-gradient-to-br from-[#e88b9c] via-[#d96b82] to-[#b84a62]',
    patternColor: 'rgba(255, 245, 247, 0.22)',
    accentBorder: 'border-[#f7d6dc]',
    tagBg: 'bg-[#fff0f3] text-[#b84a62] border-[#f2bac6]',
    pageBg: 'bg-[#fff9fa]',
    badgeText: '華やか桜仕立て'
  },
  {
    id: 'matcha',
    name: '抹茶椿（まっちゃ）',
    emoji: '🍵',
    coverBg: 'bg-gradient-to-br from-[#3b6e52] via-[#2d5a40] to-[#1e402c]',
    patternColor: 'rgba(232, 215, 180, 0.18)',
    accentBorder: 'border-[#c5a059]',
    tagBg: 'bg-[#eef6f0] text-[#2d5a40] border-[#b7d6c2]',
    pageBg: 'bg-[#f9fbf9]',
    badgeText: 'レトロ京抹茶'
  },
  {
    id: 'ruri',
    name: '瑠璃星夜（るり）',
    emoji: '🌊',
    coverBg: 'bg-gradient-to-br from-[#274472] via-[#1d3557] to-[#0f1e36]',
    patternColor: 'rgba(197, 160, 89, 0.22)',
    accentBorder: 'border-[#e8d7b4]',
    tagBg: 'bg-[#eef3f9] text-[#1d3557] border-[#b6cae2]',
    pageBg: 'bg-[#f8fafd]',
    badgeText: '明石海峡・星夜'
  },
  {
    id: 'fuji',
    name: '藤紫（ふじむらさき）',
    emoji: '💜',
    coverBg: 'bg-gradient-to-br from-[#8e6baf] via-[#6f4e91] to-[#513570]',
    patternColor: 'rgba(252, 240, 255, 0.2)',
    accentBorder: 'border-[#e5d4f5]',
    tagBg: 'bg-[#f6f0fc] text-[#6f4e91] border-[#d8c2ee]',
    pageBg: 'bg-[#fcf9ff]',
    badgeText: '雅ラベンダー'
  },
  {
    id: 'sumi',
    name: '漆黒金彩（しっこく）',
    emoji: '✨',
    coverBg: 'bg-gradient-to-br from-[#2b2927] via-[#1a1a1a] to-[#0d0d0d]',
    patternColor: 'rgba(197, 160, 89, 0.22)',
    accentBorder: 'border-[#c5a059]',
    tagBg: 'bg-[#f7f2e4] text-[#8a6826] border-[#dec692]',
    pageBg: 'bg-[#fcfaf2]',
    badgeText: '伝統漆黒金襴'
  }
];

const PILGRIM_RANK_TIERS = [
  { min: 0, next: 1, level: 0, title: 'はじまりの参拝者', icon: '🌱' },
  { min: 1, next: 3, level: 1, title: '初穂の旅人', icon: '🌸' },
  { min: 3, next: 7, level: 2, title: '御朱印めぐり見習い', icon: '⛩️' },
  { min: 7, next: 15, level: 3, title: '福徳の巡拝者', icon: '✨' },
  { min: 15, next: 30, level: 4, title: '神社仏閣ソムリエ', icon: '🕊️' },
  { min: 30, next: 50, level: 5, title: '御朱印マイスター', icon: '👑' },
  { min: 50, next: 75, level: 6, title: '朱印帳の達人', icon: '🦊' },
  { min: 75, next: 100, level: 7, title: '百社めぐり候補生', icon: '🏮' },
  { min: 100, next: 150, level: 8, title: '百社達成・大願巡礼師', icon: '🐉' },
  { min: 150, next: 200, level: 9, title: '雅の社寺案内人', icon: '🌙' },
  { min: 200, next: 300, level: 10, title: '二百社達成・霊場踏破師', icon: '🔥' },
  { min: 300, next: 400, level: 11, title: '三百社達成・神仏の語り部', icon: '💎' },
  { min: 400, next: 500, level: 12, title: '天下の御朱印大名', icon: '🏯' },
  { min: 500, next: 700, level: 13, title: '五百社達成・国宝級巡拝家', icon: '🌟' },
  { min: 700, next: 1000, level: 14, title: '八百万の結縁マスター', icon: '🌌' }
];

export function getPilgrimRank(rawCount) {
  const count = Math.max(0, Number(rawCount) || 0);
  if (count >= 1000) {
    const step = Math.floor((count - 1000) / 100);
    const min = 1000 + step * 100;
    const next = min + 100;
    const stars = step > 0 ? `・極${step}段` : '';
    const nextStars = `・極${step + 1}段`;
    return {
      level: 15 + step,
      title: `千社達成・伝説の大巡礼神${stars}`,
      icon: '🏛️',
      prev: min,
      next,
      remaining: next - count,
      nextTitle: `千社達成・伝説の大巡礼神${nextStars}`
    };
  }

  for (let i = PILGRIM_RANK_TIERS.length - 1; i >= 0; i--) {
    const tier = PILGRIM_RANK_TIERS[i];
    if (count >= tier.min) {
      const nextTier = PILGRIM_RANK_TIERS[i + 1];
      const nextTitle = nextTier ? nextTier.title : '千社達成・伝説の大巡礼神';
      return {
        level: tier.level,
        title: tier.title,
        icon: tier.icon,
        prev: tier.min,
        next: tier.next,
        remaining: Math.max(0, tier.next - count),
        nextTitle
      };
    }
  }

  const first = PILGRIM_RANK_TIERS[0];
  return {
    level: 0,
    title: first.title,
    icon: first.icon,
    prev: 0,
    next: 1,
    remaining: 1,
    nextTitle: PILGRIM_RANK_TIERS[1].title
  };
}

export default function AlbumView({
  visitRecords = [],
  books = [],
  allSpots = [],
  onSelectSpotOnMap,
  onOpenSpotDetail,
  onOpenAddPastModal,
  onOpenBackupModal
}) {
  // 実物の御朱印帳選択（'all': 全体の御朱印帳, それ以外: bookId）
  const [selectedBookId, setSelectedBookId] = useState('all');
  const [isBookModalOpen, setIsBookModalOpen] = useState(false);
  const [editingBook, setEditingBook] = useState(null);
  const [isAssignModalOpen, setIsAssignModalOpen] = useState(false);

  // 鑑賞スタイル（'timeline': 時系列, 'place': 社寺別まとめ, 'group': 巡拝グループ）
  const [displayStyle, setDisplayStyle] = useState('timeline');

  const [themeId, setThemeId] = useState(
    () => localStorage.getItem('goshuin_book_theme') || 'sakura'
  );
  const [bookTitle, setBookTitle] = useState(
    () => localStorage.getItem('goshuin_book_title') || 'わたしの御朱印帖'
  );
  const [isEditingTitle, setIsEditingTitle] = useState(false);

  const [viewMode, setViewMode] = useState(
    () => localStorage.getItem('goshuin_book_viewmode') || 'jabara'
  );

  // 御朱印の並び順（'asc': 古い順/拝受順, 'desc': 新しい順/最新参拝順）
  const [sortOrder, setSortOrder] = useState(
    () => localStorage.getItem('goshuin_sort_order') || 'asc'
  );

  const [tabFilter, setTabFilter] = useState('all');
  const [showThemePicker, setShowThemePicker] = useState(false);
  const [lightboxRecord, setLightboxRecord] = useState(null);

  // 横長（見開き御朱印）かどうかを自動判定して保持するマップ { [spotId]: boolean }
  const [wideSpotMap, setWideSpotMap] = useState({});
  const [rotatingSpotId, setRotatingSpotId] = useState(null);

  // ★表紙タップで起動する特別鑑賞モード（'book3d' | 'skywall' | null）
  const [showcaseMode, setShowcaseMode] = useState(null);

  const isFirstThemeRenderRef = React.useRef(true);

  useEffect(() => {
    localStorage.setItem('goshuin_book_theme', themeId);
    if (isFirstThemeRenderRef.current) {
      isFirstThemeRenderRef.current = false;
    } else {
      try {
        localStorage.setItem('goshuin_settings_updated_at', new Date().toISOString());
      } catch {
        // ignore storage errors
      }
    }
  }, [themeId]);

  useEffect(() => {
    localStorage.setItem('goshuin_book_viewmode', viewMode);
  }, [viewMode]);

  useEffect(() => {
    localStorage.setItem('goshuin_sort_order', sortOrder);
  }, [sortOrder]);

  // 写真拡大ライトボックスが開いている場合（優先度25）
  useBackHandler({
    id: 'album-photo-lightbox',
    isOpen: Boolean(lightboxRecord),
    onBack: () => setLightboxRecord(null),
    priority: 25
  });

  // 特別鑑賞モードが開いている場合（優先度25）
  useBackHandler({
    id: 'album-showcase-mode',
    isOpen: Boolean(showcaseMode),
    onBack: () => setShowcaseMode(null),
    priority: 25
  });

  // 実物御朱印帳への振り分けモーダル（優先度15）
  useBackHandler({
    id: 'album-assign-modal',
    isOpen: isAssignModalOpen,
    onBack: () => setIsAssignModalOpen(false),
    priority: 15
  });

  // 実物御朱印帳の作成・編集モーダル（優先度15）
  useBackHandler({
    id: 'album-book-modal',
    isOpen: isBookModalOpen,
    onBack: () => {
      setIsBookModalOpen(false);
      setEditingBook(null);
    },
    priority: 15
  });

  // 同期等で選択中の実物御朱印帳が削除された場合は自動で「全体の御朱印帳」に戻す
  useEffect(() => {
    if (selectedBookId !== 'all' && !books.some((b) => b.id === selectedBookId)) {
      setSelectedBookId('all');
    }
  }, [selectedBookId, books]);

  const currentTheme =
    COVER_THEMES.find((t) => t.id === themeId) || COVER_THEMES[0];

  // 選択中の実物御朱印帳オブジェクト
  const activeBook =
    selectedBookId === 'all'
      ? null
      : books.find((b) => b.id === selectedBookId) || null;

  // 実物御朱印帳による絞り込み（'all' なら全件、特定 bookId ならその冊の御朱印のみ）
  const bookScopedRecords =
    selectedBookId === 'all'
      ? visitRecords
      : visitRecords.filter((r) => r.bookId === selectedBookId);

  // 御朱印の並び順（古い順 ⇔ 新しい順）にソート
  const visitedList = sortVisitsByReceivedOrder(bookScopedRecords, sortOrder);

  const totalVisited = visitedList.length;
  const totalPhotos = visitedList.filter((r) => Boolean(r.photoDataUrl)).length;
  const shrineCount = visitedList.filter((r) => r.type === 'shrine').length;
  const templeCount = visitedList.filter((r) => r.type === 'temple').length;

  const rankInfo = getPilgrimRank(totalVisited);
  const tierSpan = Math.max(1, rankInfo.next - rankInfo.prev);
  const progressPercent = Math.min(
    100,
    Math.max(4, Math.round(((totalVisited - rankInfo.prev) / tierSpan) * 100))
  );

  // 御朱印帳内の社寺名検索 ＆ 都道府県絞り込み
  const [searchText, setSearchText] = useState('');
  const [selectedPrefFilter, setSelectedPrefFilter] = useState('ALL');

  const prefectureStats = React.useMemo(() => {
    const counts = {};
    for (const r of visitedList) {
      const validRawPref =
        r.prefecture && ALL_PREFECTURES.includes(r.prefecture) ? r.prefecture : '';
      const pref = validRawPref || extractPrefectureFromSpot(r);
      if (pref && pref !== '未分類') {
        counts[pref] = (counts[pref] || 0) + 1;
      }
    }
    const ordered = ALL_PREFECTURES.filter((p) => counts[p] > 0).map((p) => ({
      prefecture: p,
      count: counts[p]
    }));
    return {
      list: ordered,
      conqueredCount: ordered.length
    };
  }, [visitedList]);

  // 冊切替・削除等で選択中の都道府県が0件になった場合は自動で「全国」に戻す
  useEffect(() => {
    if (
      selectedPrefFilter !== 'ALL' &&
      !prefectureStats.list.some((ps) => ps.prefecture === selectedPrefFilter)
    ) {
      setSelectedPrefFilter('ALL');
    }
  }, [selectedPrefFilter, prefectureStats.list]);

  const filteredList = visitedList.filter((item) => {
    if (tabFilter === 'photo' && !item.photoDataUrl) return false;
    if (tabFilter === 'shrine' && item.type !== 'shrine') return false;
    if (tabFilter === 'temple' && item.type !== 'temple') return false;
    if (selectedPrefFilter !== 'ALL') {
      const validRawPref =
        item.prefecture && ALL_PREFECTURES.includes(item.prefecture) ? item.prefecture : '';
      const pref = validRawPref || extractPrefectureFromSpot(item);
      if (pref !== selectedPrefFilter) return false;
    }
    const q = searchText.trim().toLowerCase();
    if (q) {
      const hay = `${item.name || ''} ${item.address || ''} ${item.memo || ''} ${item.groupName || ''}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });

  // 2枚目以降の御朱印でも placeId（社寺本体ID）に正規化して詳細シートを開き、初期選択タブとして record.spotId を渡す
  const handleCardClick = (record) => {
    const placeId = record.placeId || record.spotId;
    const matchedSpot =
      allSpots.find((s) => s.id === placeId) ||
      allSpots.find((s) => s.id === record.spotId) || {
        id: placeId,
        name: record.name || '名称未設定',
        type: record.type || 'shrine',
        denomination: record.denomination || '',
        address: record.address || '',
        lat: record.lat,
        lng: record.lng,
        description: 'マイ御朱印帳に保存された参拝記録です。',
        sampleGoshuin: record.sampleGoshuin || []
      };
    onOpenSpotDetail(matchedSpot, record.spotId);
  };

  // 画像ロード時に横長（見開き御朱印）かどうかを自動判定
  const handleImageLoaded = (spotId, e) => {
    const img = e.currentTarget;
    if (img.naturalWidth && img.naturalHeight) {
      const isWide = img.naturalWidth > img.naturalHeight * 1.02;
      setWideSpotMap((prev) =>
        prev[spotId] === isWide ? prev : { ...prev, [spotId]: isWide }
      );
    }
  };

  // 縦向きで登録されてしまった見開き御朱印などをワンタップで90°回転して保存
  const handleQuickRotate90 = async (e, record) => {
    e.stopPropagation();
    if (!record?.photoDataUrl || rotatingSpotId) return;
    try {
      setRotatingSpotId(record.spotId);
      const rotated = await rotateBase64Image90(record.photoDataUrl, true);
      await saveVisitRecord(
        {
          id: record.spotId,
          name: record.name,
          type: record.type,
          denomination: record.denomination,
          address: record.address,
          lat: record.lat,
          lng: record.lng,
          sampleGoshuin: record.sampleGoshuin || []
        },
        {
          photoDataUrl: rotated
        }
      );
    } finally {
      setRotatingSpotId(null);
    }
  };

  const handleSaveBookTitle = (newTitle) => {
    const clean = newTitle.trim() || 'わたしの御朱印帖';
    setBookTitle(clean);
    localStorage.setItem('goshuin_book_title', clean);
    try {
      localStorage.setItem('goshuin_settings_updated_at', new Date().toISOString());
    } catch {
      // ignore storage errors
    }
    setIsEditingTitle(false);
  };

  // 登録済み御朱印の削除処理
  const handleDeleteRecord = async (e, record) => {
    e.stopPropagation();
    if (!record?.spotId) return;
    const ok = window.confirm(
      `「${record.name}」の御朱印記録を削除しますか？\n（※削除すると御朱印帳から取り除かれます）`
    );
    if (!ok) return;
    await deleteVisitRecord(record.spotId);
  };

  // 表紙タップ時のアクション（記録があればぶわーっと展開モーダルを開く）
  const handleCoverClick = () => {
    if (visitedList.length > 0) {
      setShowcaseMode('skywall');
    } else {
      onOpenAddPastModal();
    }
  };

  return (
    <div className={`w-full h-full overflow-y-auto ${currentTheme.pageBg} px-4 py-4 space-y-4 transition-colors duration-300`}>
      {/* ★実物の御朱印帳セレクター ＆ 新規登録ボタン */}
      <div className="flex items-center justify-between gap-2 overflow-x-auto no-scrollbar pb-0.5">
        <div className="flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            onClick={() => setSelectedBookId('all')}
            className={`px-3 py-1.5 rounded-full text-xs font-serif font-bold transition flex items-center gap-1.5 whitespace-nowrap shrink-0 ${
              selectedBookId === 'all'
                ? 'bg-shuiro text-washi shadow-md border border-kin'
                : 'bg-washi text-sumi-muted border border-washi-border hover:text-sumi'
            }`}
          >
            <BookOpen className="w-3.5 h-3.5" />
            <span>全体の御朱印帳</span>
            <span className="px-1.5 py-0.2 rounded-full bg-kin text-sumi text-[10px] font-sans font-black">
              {visitRecords.filter((r) => r && r.visited).length}
            </span>
          </button>

          {books.map((b) => {
            const count = visitRecords.filter((r) => r && r.visited && r.bookId === b.id).length;
            const isSelected = selectedBookId === b.id;
            return (
              <button
                key={b.id}
                type="button"
                onClick={() => setSelectedBookId(b.id)}
                className={`px-3 py-1.5 rounded-full text-xs font-serif font-bold transition flex items-center gap-1.5 whitespace-nowrap ${
                  isSelected
                    ? 'bg-shuiro text-washi shadow-md border border-kin'
                    : 'bg-washi text-sumi-muted border border-washi-border hover:text-sumi'
                }`}
              >
                <span>📖 {b.name}</span>
                <span className="px-1.5 py-0.2 rounded-full bg-kin text-sumi text-[10px] font-sans font-black">
                  {count}
                </span>
              </button>
            );
          })}
        </div>

        <button
          type="button"
          onClick={() => {
            setEditingBook(null);
            setIsBookModalOpen(true);
          }}
          className="px-2.5 py-1.5 rounded-full bg-sumi text-kin border border-kin text-[11px] font-serif font-bold flex items-center gap-1 shrink-0 shadow-sm active:scale-95 transition"
        >
          <Plus className="w-3.5 h-3.5" />
          <span>冊を登録</span>
        </button>
      </div>

      {/* ★実物の御朱印帳が選択されている場合の専用カバー表示 */}
      {selectedBookId !== 'all' && activeBook ? (
        <div className="relative rounded-3xl bg-gradient-to-br from-[#2c2826] via-[#1f1d1b] to-[#121110] text-washi p-4 sm:p-5 border-2 border-kin shadow-2xl overflow-hidden animate-fade-in">
          <div className="space-y-2.5 mb-3">
            <div className="flex items-center justify-between gap-2">
              <span className="px-2.5 py-0.5 rounded-full bg-kin text-sumi font-serif font-black text-[10px] whitespace-nowrap shrink-0">
                実物の御朱印帳
              </span>
              <span className="text-xs text-washi/80 font-serif whitespace-nowrap">
                収載 {totalVisited} 枚
              </span>
            </div>

            <div className="grid grid-cols-3 gap-1.5">
              <button
                type="button"
                onClick={() => {
                  setEditingBook(activeBook);
                  setIsBookModalOpen(true);
                }}
                className="px-2 py-1.5 rounded-xl bg-white/15 hover:bg-white/25 text-washi text-[11px] font-serif font-bold flex items-center justify-center gap-1 border border-white/20 active:scale-95 transition whitespace-nowrap"
                title="表紙写真・冊の名前・メモを編集"
              >
                <Settings className="w-3 h-3 text-kin shrink-0" />
                <span>表紙・編集</span>
              </button>
              <button
                type="button"
                onClick={() => setIsAssignModalOpen(true)}
                className="px-2 py-1.5 rounded-xl bg-kin/20 hover:bg-kin/30 text-kin-light text-[11px] font-serif font-bold flex items-center justify-center gap-1 border border-kin/40 active:scale-95 transition whitespace-nowrap"
                title="登録済みの御朱印をこの冊にまとめて追加・解除"
              >
                <Layers className="w-3 h-3 text-kin shrink-0" />
                <span>振り分け</span>
              </button>
              <button
                type="button"
                onClick={() => onOpenAddPastModal(activeBook.id)}
                className="px-2 py-1.5 rounded-xl bg-shuiro text-washi border border-kin text-[11px] font-serif font-bold flex items-center justify-center gap-1 shadow active:scale-95 transition whitespace-nowrap"
              >
                <PlusCircle className="w-3 h-3 shrink-0" />
                <span>新規追加</span>
              </button>
            </div>
          </div>

          {/* 表紙・裏表紙の写真展示 */}
          <div className="grid grid-cols-2 gap-3 my-2">
            {/* 表紙 */}
            <div
              onClick={() => {
                if (activeBook.coverPhoto) {
                  setLightboxRecord({
                    spotId: activeBook.id,
                    bookId: activeBook.id,
                    isBookCover: true,
                    coverSide: 'cover',
                    name: `${activeBook.name}（表紙）`,
                    photoDataUrl: activeBook.coverPhoto,
                    visitedDate: activeBook.startedDate,
                    memo: activeBook.memo
                  });
                } else {
                  setEditingBook(activeBook);
                  setIsBookModalOpen(true);
                }
              }}
              className="w-full aspect-[3/4] rounded-2xl bg-black/40 border border-kin/50 overflow-hidden flex flex-col items-center justify-center p-1 cursor-pointer group shadow-inner relative"
            >
              {activeBook.coverPhoto ? (
                <>
                  <img
                    src={activeBook.coverPhoto}
                    alt="表紙"
                    className="w-full h-full object-contain rounded-xl"
                  />
                  <div className="absolute bottom-1.5 bg-sumi/80 px-2 py-0.5 rounded-full text-[9px] font-serif text-kin">
                    表紙（タップで拡大）
                  </div>
                </>
              ) : (
                <div className="flex flex-col items-center gap-1 text-washi/50">
                  <Camera className="w-6 h-6" />
                  <span className="text-[10px] font-serif">表紙写真を未登録</span>
                </div>
              )}
            </div>

            {/* 裏表紙 */}
            <div
              onClick={() => {
                if (activeBook.backPhoto) {
                  setLightboxRecord({
                    spotId: `${activeBook.id}-back`,
                    bookId: activeBook.id,
                    isBookCover: true,
                    coverSide: 'back',
                    name: `${activeBook.name}（裏表紙）`,
                    photoDataUrl: activeBook.backPhoto,
                    visitedDate: activeBook.startedDate,
                    memo: activeBook.memo
                  });
                } else {
                  setEditingBook(activeBook);
                  setIsBookModalOpen(true);
                }
              }}
              className="w-full aspect-[3/4] rounded-2xl bg-black/40 border border-kin/50 overflow-hidden flex flex-col items-center justify-center p-1 cursor-pointer group shadow-inner relative"
            >
              {activeBook.backPhoto ? (
                <>
                  <img
                    src={activeBook.backPhoto}
                    alt="裏表紙"
                    className="w-full h-full object-contain rounded-xl"
                  />
                  <div className="absolute bottom-1.5 bg-sumi/80 px-2 py-0.5 rounded-full text-[9px] font-serif text-kin">
                    裏表紙（タップで拡大）
                  </div>
                </>
              ) : (
                <div className="flex flex-col items-center gap-1 text-washi/50">
                  <Camera className="w-6 h-6" />
                  <span className="text-[10px] font-serif">裏表紙写真を未登録</span>
                </div>
              )}
            </div>
          </div>

          {/* 冊情報 */}
          <div className="mt-2 pt-2 border-t border-white/15">
            <h2 className="font-serif font-black text-lg text-kin tracking-wider truncate">
              {activeBook.name}
            </h2>
            <div className="flex items-center justify-between text-[11px] text-washi/70 mt-1 flex-wrap gap-2">
              {activeBook.startedDate && (
                <span className="flex items-center gap-1">
                  <Calendar className="w-3 h-3 text-shuiro" />
                  使い始め: {activeBook.startedDate}
                </span>
              )}
              {activeBook.memo && (
                <span className="italic">「{activeBook.memo}」</span>
              )}
            </div>
          </div>
        </div>
      ) : (
        /* ★本物の和装本・御朱印帳の表紙風デザインカード（全体の御朱印帳） */
        <div
          onClick={handleCoverClick}
          className={`relative rounded-3xl ${currentTheme.coverBg} text-washi p-5 border-2 ${currentTheme.accentBorder} shadow-2xl overflow-hidden transition-all duration-500 cursor-pointer active:scale-[0.99]`}
        >
          {/* 和柄の透かしSVG背景 */}
          <svg
            className="absolute inset-0 w-full h-full pointer-events-none opacity-25"
            xmlns="http://www.w3.org/2000/svg"
          >
            <defs>
              <pattern id="wagara-circles" x="0" y="0" width="40" height="40" patternUnits="userSpaceOnUse">
                <circle cx="20" cy="20" r="16" fill="none" stroke="currentColor" strokeWidth="1" />
                <circle cx="20" cy="20" r="10" fill="none" stroke="currentColor" strokeWidth="0.8" />
                <circle cx="0" cy="40" r="16" fill="none" stroke="currentColor" strokeWidth="1" />
                <circle cx="40" cy="40" r="16" fill="none" stroke="currentColor" strokeWidth="1" />
              </pattern>
            </defs>
            <rect width="100%" height="100%" fill="url(#wagara-circles)" />
          </svg>

          {/* 上部アクションバー（装丁着せ替えボタン ＆ データ保存・移行 ＆ 過去御朱印追加ボタン） */}
          <div
            onClick={(e) => e.stopPropagation()}
            className="relative z-10 flex items-center justify-between gap-1.5 mb-4 flex-wrap"
          >
            <div className="flex items-center gap-1.5 flex-wrap">
              <button
                type="button"
                onClick={() => setShowThemePicker(!showThemePicker)}
                className="px-2.5 py-1.5 rounded-full bg-white/20 backdrop-blur-md border border-white/40 text-white text-[11px] font-serif font-bold flex items-center gap-1 shadow-sm active:scale-95 transition"
              >
                <Palette className="w-3.5 h-3.5" />
                <span>着せ替え</span>
              </button>

              {onOpenBackupModal && (
                <button
                  type="button"
                  onClick={onOpenBackupModal}
                  className="px-2.5 py-1.5 rounded-full bg-kin/20 hover:bg-kin/30 backdrop-blur-md border border-kin/50 text-kin-light text-[11px] font-serif font-bold flex items-center gap-1 shadow-sm active:scale-95 transition"
                  title="これまでの御朱印データを丸ごと書き出し・復元"
                >
                  <HardDrive className="w-3.5 h-3.5 text-kin" />
                  <span>保存・移行</span>
                </button>
              )}
            </div>

            <button
              type="button"
              onClick={onOpenAddPastModal}
              className="px-3 py-1.5 rounded-full bg-washi text-sumi border-2 border-kin text-xs font-serif font-bold flex items-center gap-1 shadow-lg active:scale-95 transition"
            >
              <PlusCircle className="w-3.5 h-3.5 text-shuiro" />
              <span>過去の御朱印を追加</span>
            </button>
          </div>

          {/* テーマ着せ替えパレット（開閉式） */}
          {showThemePicker && (
            <div
              onClick={(e) => e.stopPropagation()}
              className="relative z-10 mb-4 p-3 rounded-2xl bg-sumi/85 backdrop-blur-md border border-white/25 space-y-2 animate-slide-up"
            >
              <p className="text-[11px] font-serif font-bold text-washi flex items-center gap-1">
                <Sparkles className="w-3.5 h-3.5 text-kin" />
                御朱印帳の装丁デザインを選ぶ
              </p>
              <div className="grid grid-cols-5 gap-1.5">
                {COVER_THEMES.map((t) => (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => {
                      setThemeId(t.id);
                      setShowThemePicker(false);
                    }}
                    className={`p-2 rounded-xl border text-center transition flex flex-col items-center gap-1 ${
                      themeId === t.id
                        ? 'bg-washi text-sumi border-kin ring-2 ring-kin font-bold scale-105'
                        : 'bg-white/10 text-white border-white/20 hover:bg-white/20'
                    }`}
                  >
                    <span className="text-base">{t.emoji}</span>
                    <span className="text-[9px] leading-tight font-serif">
                      {t.name.split('（')[0]}
                    </span>
                  </button>
                ))}
              </div>
            </div>
          )}

          {/* 中央：御朱印帳の表題短冊（題箋）とスタッツ */}
          <div className="relative z-10 flex items-center gap-4">
            {/* 本物の御朱印帳の白い縦長題箋（表題シール） */}
            <div
              onClick={(e) => {
                e.stopPropagation();
                setIsEditingTitle(true);
              }}
              title="タップして御朱印帳の名前を変更"
              className="shrink-0 bg-washi text-sumi px-3 py-3.5 rounded-xl border-2 border-kin shadow-xl flex flex-col items-center justify-between cursor-pointer hover:scale-[1.03] transition min-h-[132px]"
            >
              <span className="text-[8px] font-serif text-shuiro font-bold tracking-widest border-b border-shuiro/40 pb-0.5 mb-1">
                奉拝
              </span>
              <span className="font-serif font-black text-base text-sumi writing-vertical tracking-widest max-h-[86px] overflow-hidden">
                {bookTitle}
              </span>
              <Edit3 className="w-2.5 h-2.5 text-sumi-muted mt-1 opacity-60" />
            </div>

            {/* 右側：称号バッジ＆参拝カウンター */}
            <div className="flex-1 min-w-0 space-y-2.5">
              <div className="bg-black/25 backdrop-blur-sm rounded-2xl p-2.5 border border-white/20">
                <div className="flex items-center justify-between gap-1 text-[11px]">
                  <span className="font-serif font-bold text-white flex items-center gap-1 min-w-0">
                    <span className="px-1.5 py-0.5 rounded bg-kin/30 border border-kin/60 text-[9px] font-mono text-kin-light shrink-0">
                      Lv.{rankInfo.level}
                    </span>
                    <span className="shrink-0">{rankInfo.icon}</span>
                    <span className="truncate">{rankInfo.title}</span>
                  </span>
                  <span className="text-[10px] text-white/85 font-mono shrink-0">
                    {totalVisited}/{rankInfo.next}
                  </span>
                </div>
                <div className="w-full h-1.5 bg-white/20 rounded-full overflow-hidden mt-1.5">
                  <div
                    className="h-full bg-gradient-to-r from-kin-light via-kin to-shuiro rounded-full transition-all duration-500"
                    style={{ width: `${totalVisited === 0 ? 0 : progressPercent}%` }}
                  />
                </div>
                <p className="text-[9px] text-white/75 mt-1 truncate">
                  あと<span className="font-bold text-kin-light mx-0.5">{rankInfo.remaining}</span>
                  社寺で「{rankInfo.nextTitle}」
                </p>
              </div>

              <div className="grid grid-cols-3 gap-1.5 text-center">
                <div className="bg-white/15 backdrop-blur-sm rounded-xl p-2 border border-white/20">
                  <p className="text-[9px] text-white/80">参拝社寺</p>
                  <p className="font-serif font-black text-lg text-white leading-tight mt-0.5">
                    {totalVisited}
                    <span className="text-[9px] font-normal ml-0.5">ヶ所</span>
                  </p>
                </div>
                <div className="bg-white/15 backdrop-blur-sm rounded-xl p-2 border border-white/20">
                  <p className="text-[9px] text-white/80">御朱印写真</p>
                  <p className="font-serif font-black text-lg text-kin-light leading-tight mt-0.5">
                    {totalPhotos}
                    <span className="text-[9px] font-normal ml-0.5">枚</span>
                  </p>
                </div>
                <div className="bg-white/15 backdrop-blur-sm rounded-xl p-2 border border-white/20">
                  <p className="text-[9px] text-white/80">神社 / 寺</p>
                  <p className="font-serif font-bold text-xs text-white leading-tight mt-1.5">
                    {shrineCount} / {templeCount}
                  </p>
                </div>
              </div>
            </div>
          </div>

          {/* ★表紙下部：「3Dページめくり」＆「天空の御朱印ウォール」起動ボタンバー */}
          {totalVisited > 0 && (
            <div
              onClick={(e) => e.stopPropagation()}
              className="relative z-10 mt-4 pt-3 border-t border-white/25 grid grid-cols-2 gap-2"
            >
              <button
                type="button"
                onClick={() => setShowcaseMode('book3d')}
                className="py-2 px-3 rounded-2xl bg-sumi/80 hover:bg-sumi text-kin border border-kin/60 font-serif font-bold text-xs flex items-center justify-center gap-1.5 shadow-lg active:scale-95 transition"
              >
                <BookOpen className="w-3.5 h-3.5" />
                <span>3D表紙で開いてめくる</span>
              </button>
              <button
                type="button"
                onClick={() => setShowcaseMode('skywall')}
                className="py-2 px-3 rounded-2xl bg-washi/95 hover:bg-washi text-shuiro border border-kin font-serif font-bold text-xs flex items-center justify-center gap-1.5 shadow-lg active:scale-95 transition"
              >
                <Sparkles className="w-3.5 h-3.5 text-kin-dark" />
                <span>天空ウォールで一斉展開</span>
              </button>
            </div>
          )}

          {/* 御朱印帳タイトル編集ミニフォーム */}
          {isEditingTitle && (
            <div
              onClick={(e) => e.stopPropagation()}
              className="relative z-10 mt-3 pt-3 border-t border-white/25 flex items-center gap-2"
            >
              <input
                type="text"
                defaultValue={bookTitle}
                maxLength={10}
                placeholder="御朱印帳の名前（10文字以内）"
                onKeyDown={(e) => {
                  if (e.key === 'Enter') handleSaveBookTitle(e.currentTarget.value);
                }}
                id="book-title-input"
                className="flex-1 rounded-xl bg-washi text-sumi px-3 py-1.5 text-xs font-serif font-bold focus:outline-none"
              />
              <button
                type="button"
                onClick={() => {
                  const el = document.getElementById('book-title-input');
                  handleSaveBookTitle(el ? el.value : bookTitle);
                }}
                className="px-3 py-1.5 rounded-xl bg-sumi text-kin text-xs font-serif font-bold border border-kin"
              >
                決定
              </button>
            </div>
          )}
        </div>
      )}

      {/* ★鑑賞スタイル切り替えバー（時系列・社寺別・グループ・47都道府県日本地図） */}
      <div className="p-1 rounded-2xl bg-washi border border-kin/40 shadow-sm grid grid-cols-4 gap-1">
        <button
          type="button"
          onClick={() => setDisplayStyle('timeline')}
          className={`py-1.5 px-1 rounded-xl font-serif font-bold text-[11px] flex items-center justify-center gap-1 transition whitespace-nowrap ${
            displayStyle === 'timeline'
              ? 'bg-shuiro text-washi shadow-sm'
              : 'text-sumi-muted hover:text-sumi'
          }`}
        >
          <BookOpenText className="w-3.5 h-3.5 shrink-0" />
          <span>時系列</span>
        </button>

        <button
          type="button"
          onClick={() => setDisplayStyle('place')}
          className={`py-1.5 px-1 rounded-xl font-serif font-bold text-[11px] flex items-center justify-center gap-1 transition whitespace-nowrap ${
            displayStyle === 'place'
              ? 'bg-shuiro text-washi shadow-sm'
              : 'text-sumi-muted hover:text-sumi'
          }`}
        >
          <Layers className="w-3.5 h-3.5 shrink-0" />
          <span>社寺別</span>
        </button>

        <button
          type="button"
          onClick={() => setDisplayStyle('group')}
          className={`py-1.5 px-1 rounded-xl font-serif font-bold text-[11px] flex items-center justify-center gap-1 transition whitespace-nowrap ${
            displayStyle === 'group'
              ? 'bg-shuiro text-washi shadow-sm'
              : 'text-sumi-muted hover:text-sumi'
          }`}
        >
          <Award className="w-3.5 h-3.5 shrink-0" />
          <span>グループ</span>
        </button>

        <button
          type="button"
          onClick={() => setDisplayStyle('map')}
          className={`py-1.5 px-1 rounded-xl font-serif font-bold text-[11px] flex items-center justify-center gap-1 transition whitespace-nowrap ${
            displayStyle === 'map'
              ? 'bg-shuiro text-washi shadow-sm'
              : 'text-sumi-muted hover:text-sumi'
          }`}
          title="47都道府県の御朱印獲得数を色分けした日本地図"
        >
          <MapIcon className="w-3.5 h-3.5 shrink-0" />
          <span>日本地図</span>
        </button>
      </div>

      {/* ★47都道府県制覇マップ以外のとき：御朱印帳内検索 ＆ 都道府県フィルタ ＆ 種別ピル */}
      {displayStyle !== 'map' && (
        <>
          <div className="flex items-center gap-1.5 min-w-0">
            <div className="flex-1 min-w-0 flex items-center gap-1.5 rounded-xl border border-kin/50 bg-washi px-2.5 py-1.5 shadow-sm">
              <Search className="w-3.5 h-3.5 text-shuiro shrink-0" />
              <input
                type="text"
                value={searchText}
                onChange={(e) => setSearchText(e.target.value)}
                placeholder="御朱印帳を検索（社寺名・メモ）"
                className="w-full min-w-0 bg-transparent text-xs font-serif text-sumi focus:outline-none"
              />
              {searchText && (
                <button
                  type="button"
                  onClick={() => setSearchText('')}
                  className="text-sumi-muted hover:text-sumi shrink-0"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>

            <select
              value={selectedPrefFilter}
              onChange={(e) => setSelectedPrefFilter(e.target.value)}
              className={`rounded-xl border px-2 py-1.5 text-xs font-serif font-bold shrink-0 focus:outline-none shadow-sm ${
                selectedPrefFilter !== 'ALL'
                  ? 'bg-shuiro text-washi border-shuiro'
                  : 'bg-washi text-sumi border-kin/50'
              }`}
              title="都道府県で絞り込み"
            >
              <option value="ALL" className="text-sumi bg-washi">
                全国 ({prefectureStats.conqueredCount}県)
              </option>
              {prefectureStats.list.map((ps) => (
                <option key={ps.prefecture} value={ps.prefecture} className="text-sumi bg-washi">
                  {ps.prefecture} ({ps.count})
                </option>
              ))}
            </select>
          </div>

          {/* 絞り込みピル */}
          <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar py-0.5">
            {[
              { id: 'all', label: `すべて (${totalVisited})` },
              { id: 'photo', label: `写真 (${totalPhotos})` },
              { id: 'shrine', label: `⛩️神社 (${shrineCount})` },
              { id: 'temple', label: `☸️お寺 (${templeCount})` }
            ].map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setTabFilter(tab.id)}
                className={`px-3 py-1.5 rounded-full text-xs font-serif font-bold transition whitespace-nowrap shrink-0 ${
                  tabFilter === tab.id
                    ? 'bg-sumi text-kin border border-kin shadow-sm'
                    : 'bg-washi text-sumi-muted border border-washi-border'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>
        </>
      )}

      {/* 時系列ビュー専用：表示スタイル切替（蛇腹帖 / 2列 / 3列写真）＆ 並び順切替 */}
      {displayStyle === 'timeline' && (
        <div className="flex items-center justify-between gap-2 pt-0.5">
          {/* 左：蛇腹帖 / 2列 / 3列写真 切替 */}
          <div className="flex items-center bg-washi border border-washi-border rounded-full p-0.5 shadow-sm shrink-0">
            <button
              type="button"
              onClick={() => setViewMode('jabara')}
              title="蛇腹ブック表示"
              className={`px-2 py-1 rounded-full text-[11px] font-serif font-bold flex items-center gap-1 transition whitespace-nowrap ${
                viewMode === 'jabara'
                  ? 'bg-shuiro text-washi shadow-sm'
                  : 'text-sumi-muted hover:text-sumi'
              }`}
            >
              <BookOpenText className="w-3 h-3" />
              <span>蛇腹</span>
            </button>
            <button
              type="button"
              onClick={() => setViewMode('grid')}
              title="2列カード表示"
              className={`px-2 py-1 rounded-full text-[11px] font-serif font-bold flex items-center gap-1 transition whitespace-nowrap ${
                viewMode === 'grid'
                  ? 'bg-shuiro text-washi shadow-sm'
                  : 'text-sumi-muted hover:text-sumi'
              }`}
            >
              <LayoutGrid className="w-3 h-3" />
              <span>2列</span>
            </button>
            <button
              type="button"
              onClick={() => setViewMode('gallery3')}
              title="3列写真ギャラリー表示"
              className={`px-2 py-1 rounded-full text-[11px] font-serif font-bold flex items-center gap-1 transition whitespace-nowrap ${
                viewMode === 'gallery3'
                  ? 'bg-shuiro text-washi shadow-sm'
                  : 'text-sumi-muted hover:text-sumi'
              }`}
            >
              <Grid3X3 className="w-3 h-3" />
              <span>3列</span>
            </button>
          </div>

          {/* 右：古い順 / 新しい順 切替 */}
          <div className="flex items-center bg-washi border border-washi-border rounded-full p-0.5 shadow-sm shrink-0">
            <button
              type="button"
              onClick={() => setSortOrder('asc')}
              title="参拝日・拝受順（古い順）"
              className={`px-2 py-1 rounded-full text-[11px] font-serif font-bold flex items-center gap-1 transition whitespace-nowrap ${
                sortOrder === 'asc'
                  ? 'bg-shuiro text-washi shadow-sm'
                  : 'text-sumi-muted hover:text-sumi'
              }`}
            >
              <ArrowUpDown className="w-3 h-3" />
              <span>古い順</span>
            </button>
            <button
              type="button"
              onClick={() => setSortOrder('desc')}
              title="参拝日・最新順（新しい順）"
              className={`px-2 py-1 rounded-full text-[11px] font-serif font-bold flex items-center gap-1 transition whitespace-nowrap ${
                sortOrder === 'desc'
                  ? 'bg-shuiro text-washi shadow-sm'
                  : 'text-sumi-muted hover:text-sumi'
              }`}
            >
              <ArrowUpDown className="w-3 h-3" />
              <span>新しい順</span>
            </button>
          </div>
        </div>
      )}

      {/* ★47都道府県「御朱印制覇 日本地図」モード */}
      {displayStyle === 'map' ? (
        <JapanConquestMap
          records={visitedList}
          onSelectRecord={handleCardClick}
          onFilterByPrefecture={(pref) => {
            setSearchText('');
            setTabFilter('all');
            setSelectedPrefFilter(pref);
            setDisplayStyle('timeline');
          }}
        />
      ) : filteredList.length === 0 ? (
        <div className="jabara-card gold-corner-frame rounded-3xl p-8 text-center space-y-3 my-3">
          {searchText.trim() || selectedPrefFilter !== 'ALL' || tabFilter !== 'all' || selectedBookId !== 'all' ? (
            <>
              <p className="font-serif font-black text-sm text-sumi">
                {selectedBookId !== 'all' && visitedList.length === 0
                  ? 'この御朱印帳にはまだ御朱印が振り分けられていません'
                  : '条件に一致する御朱印が見つかりませんでした'}
              </p>
              <div className="flex flex-wrap justify-center gap-2">
                {selectedBookId !== 'all' && visitedList.length === 0 ? (
                  <button
                    type="button"
                    onClick={() => setIsAssignModalOpen(true)}
                    className="inline-flex items-center gap-1.5 px-4 py-2 rounded-2xl bg-shuiro text-washi font-serif font-bold text-xs shadow active:scale-95 transition"
                  >
                    <Layers className="w-3.5 h-3.5" />
                    <span>登録済みの御朱印をこの冊へ振り分ける</span>
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => {
                      setSearchText('');
                      setSelectedPrefFilter('ALL');
                      setTabFilter('all');
                    }}
                    className="inline-flex items-center gap-1.5 px-4 py-2 rounded-2xl bg-sumi text-kin font-serif font-bold text-xs shadow active:scale-95 transition"
                  >
                    <X className="w-3.5 h-3.5" />
                    <span>検索・絞り込みをクリア</span>
                  </button>
                )}
              </div>
            </>
          ) : (
            <>
              <div className="w-16 h-16 rounded-full bg-shuiro/10 text-shuiro mx-auto flex items-center justify-center border-2 border-shuiro/30 shadow-inner">
                <BookOpen className="w-7 h-7" />
              </div>
              <h3 className="font-serif font-black text-base text-sumi">
                あなただけの御朱印帳をはじめましょう
              </h3>
              <p className="text-xs text-sumi-muted leading-relaxed">
                すでにお持ちの御朱印写真を「過去の御朱印を追加」から登録するか、
                <br />
                マップから訪れた神社・お寺をタップして参拝印を押してみましょう！
              </p>
              <div className="flex flex-wrap justify-center gap-2.5 pt-2">
                <button
                  type="button"
                  onClick={onOpenAddPastModal}
                  className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-2xl bg-shuiro text-washi font-serif font-bold text-xs shadow-md active:scale-95 transition"
                >
                  <PlusCircle className="w-4 h-4" />
                  手持ちの御朱印写真を登録する
                </button>
                <button
                  type="button"
                  onClick={onSelectSpotOnMap}
                  className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-2xl bg-sumi text-kin font-serif font-bold text-xs shadow-md active:scale-95 transition"
                >
                  <Compass className="w-4 h-4" />
                  マップで神社・お寺を探す
                </button>
              </div>
            </>
          )}
        </div>
      ) : displayStyle === 'place' ? (
        <AlbumPlaceGroupView
          records={filteredList}
          allSpots={allSpots}
          wideSpotMap={wideSpotMap}
          rotatingSpotId={rotatingSpotId}
          onCardClick={handleCardClick}
          onQuickRotate={handleQuickRotate90}
          onDeleteRecord={handleDeleteRecord}
          onOpenLightbox={(r) => setLightboxRecord(r)}
        />
      ) : displayStyle === 'group' ? (
        <AlbumCustomGroupView
          records={filteredList}
          allSpots={allSpots}
          wideSpotMap={wideSpotMap}
          rotatingSpotId={rotatingSpotId}
          onCardClick={handleCardClick}
          onQuickRotate={handleQuickRotate90}
          onDeleteRecord={handleDeleteRecord}
          onOpenLightbox={(r) => setLightboxRecord(r)}
        />
      ) : viewMode === 'gallery3' ? (
        <div className="grid grid-cols-3 gap-2 pb-8">
          {filteredList.map((record, idx) => (
            <div
              key={record.spotId}
              onClick={() =>
                record.photoDataUrl ? setLightboxRecord(record) : handleCardClick(record)
              }
              className="rounded-2xl bg-washi border border-kin/50 overflow-hidden shadow-sm flex flex-col cursor-pointer active:scale-95 transition group"
            >
              <div className="relative aspect-[3/4] w-full bg-washi-dark flex items-center justify-center overflow-hidden">
                {record.photoDataUrl ? (
                  <img
                    src={record.photoDataUrl}
                    alt={record.name}
                    className="w-full h-full object-cover group-hover:scale-105 transition"
                  />
                ) : (
                  <div className="flex flex-col items-center justify-center p-2 text-center">
                    <span className="w-8 h-8 rounded-lg bg-shuiro/15 border border-shuiro/40 text-shuiro font-serif font-black text-xs flex items-center justify-center">
                      朱
                    </span>
                    <span className="text-[9px] text-sumi-muted mt-1 line-clamp-2 font-serif">
                      {record.name}
                    </span>
                  </div>
                )}
                <span className="absolute top-1 left-1 px-1.5 py-0.2 rounded bg-sumi/75 text-kin text-[8px] font-mono font-bold">
                  {record.pageNumber || idx + 1}
                </span>
              </div>
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  handleCardClick(record);
                }}
                className="px-1.5 py-1 bg-washi text-left hover:bg-washi-dark transition"
              >
                <p className="text-[10px] font-serif font-bold text-sumi truncate leading-tight">
                  {record.name}
                </p>
                <p className="text-[8px] text-sumi-muted truncate">
                  {record.visitedDate || '参拝済'}
                </p>
              </button>
            </div>
          ))}
        </div>
      ) : viewMode === 'jabara' ? (
        <div className="space-y-4 pb-8">
          {filteredList.map((record, idx) => {
            const isShrine = record.type === 'shrine';
            const pageNumber = record.pageNumber || idx + 1;
            const isLeftFold = idx % 2 === 0;
            const isWide = Boolean(wideSpotMap[record.spotId]);
            const firstSample = record.sampleGoshuin?.[0] || {
              calligraphy: record.name.slice(0, 4),
              subText: record.visitedDate || '奉拝',
              stampText: `${record.name.slice(0, 3)}印`
            };

            return (
              <div
                key={record.spotId}
                onClick={() => handleCardClick(record)}
                className={`${
                  isLeftFold ? 'jabara-fold-left' : 'jabara-fold-right'
                } gold-corner-frame rounded-3xl p-4 border-2 border-kin/45 cursor-pointer transition hover:shadow-xl active:scale-[0.99]`}
              >
                <div className="flex items-center justify-between mb-3 pb-2 border-b border-kin/30 flex-wrap gap-1.5">
                  <div className="flex items-center gap-1.5 flex-wrap">
                    <span className="px-2.5 py-0.5 rounded-full bg-sumi text-kin font-serif font-bold text-[10px]">
                      第 {pageNumber} 頁
                    </span>
                    <span
                      className={`px-2 py-0.5 rounded-full text-[10px] font-serif font-bold ${currentTheme.tagBg} border`}
                    >
                      {isShrine ? '⛩️ 神社参拝' : '☸️ 寺院参拝'}
                    </span>
                    {isWide && record.photoDataUrl && (
                      <span className="px-2 py-0.5 rounded-full bg-kin text-sumi font-serif font-black text-[10px] shadow-sm">
                        📖 見開き御朱印
                      </span>
                    )}
                  </div>

                  <div className="flex items-center gap-2">
                    {record.photoDataUrl && (
                      <button
                        type="button"
                        onClick={(e) => handleQuickRotate90(e, record)}
                        disabled={rotatingSpotId === record.spotId}
                        className="px-2 py-0.5 rounded-full bg-washi-dark hover:bg-kin/25 text-sumi border border-kin/50 text-[10px] font-serif font-bold flex items-center gap-1 transition active:scale-95"
                        title="見開き御朱印が縦になっている場合などに写真を90°回転します"
                      >
                        <RotateCw
                          className={`w-2.5 h-2.5 text-shuiro ${
                            rotatingSpotId === record.spotId ? 'animate-spin' : ''
                          }`}
                        />
                        <span>{isWide ? '向き回転' : '横向きにする'}</span>
                      </button>
                    )}
                    <span className="text-[11px] font-serif font-bold text-sumi-muted flex items-center gap-1">
                      <Calendar className="w-3 h-3 text-shuiro" />
                      {record.visitedDate || '記録済'}
                    </span>
                  </div>
                </div>

                {/* ★見開き（横長）御朱印の場合は、左右が切れないように横幅いっぱいの見開き専用フレームで全体像を表示 */}
                {isWide && record.photoDataUrl ? (
                  <div className="space-y-3">
                    <div
                      onClick={(e) => {
                        e.stopPropagation();
                        setLightboxRecord(record);
                      }}
                      className="relative w-full rounded-2xl overflow-hidden bg-washi-dark border-2 border-kin shadow-md flex items-center justify-center p-1.5 group cursor-zoom-in"
                      title="タップして見開き御朱印をアップで拡大表示"
                    >
                      <img
                        src={record.photoDataUrl}
                        alt={record.name}
                        onLoad={(e) => handleImageLoaded(record.spotId, e)}
                        className="w-full max-h-64 object-contain rounded-xl group-hover:scale-[1.02] transition duration-300"
                      />

                      <div className="absolute top-2.5 left-2.5 px-2 py-0.5 rounded bg-washi/95 border border-shuiro text-shuiro font-serif font-black text-[10px] rotate-[-6deg] shadow-sm">
                        奉拝・見開き
                      </div>

                      <div className="absolute bottom-2.5 right-2.5 px-2.5 py-1 rounded-full bg-sumi/85 text-kin border border-kin/50 text-[10px] font-serif font-bold flex items-center gap-1 shadow">
                        <ZoomIn className="w-3 h-3" />
                        <span>タップでアップ表示</span>
                      </div>
                    </div>

                    <div className="space-y-1.5">
                      <div className="flex items-start justify-between gap-2">
                        <div>
                          <h3 className="font-serif font-black text-lg text-sumi leading-snug">
                            {record.name}
                          </h3>
                          {record.address && (
                            <p className="text-[11px] text-sumi-muted flex items-center gap-1 mt-0.5">
                              <MapPin className="w-3 h-3 text-shuiro shrink-0" />
                              <span>{record.address}</span>
                            </p>
                          )}
                        </div>
                      </div>

                      {record.memo && (
                        <div className="p-2.5 rounded-xl bg-washi/90 border border-kin/35 text-xs text-sumi font-serif leading-relaxed shadow-inner">
                          「{record.memo}」
                        </div>
                      )}

                      {record.aiPhotoAnalysis?.calligraphyReading && (
                        <div className="p-2 rounded-xl bg-shuiro/5 border border-shuiro/25 text-[11px] text-sumi">
                          <span className="font-serif font-bold text-shuiro block">
                            ✦ AI墨書解読:
                          </span>
                          <span className="line-clamp-2 text-sumi-muted">
                            {record.aiPhotoAnalysis.calligraphyReading}
                          </span>
                        </div>
                      )}

                      <div className="pt-1.5 flex items-center justify-between text-[11px] font-serif font-bold text-shuiro">
                        <button
                          type="button"
                          onClick={(e) => handleDeleteRecord(e, record)}
                          className="px-2.5 py-1 rounded-lg bg-shuiro/10 hover:bg-shuiro/20 text-shuiro border border-shuiro/30 flex items-center gap-1 transition active:scale-95"
                          title="この御朱印記録を削除"
                        >
                          <Trash2 className="w-3 h-3" />
                          <span>削除</span>
                        </button>
                        <span>詳細・編集 →</span>
                      </div>
                    </div>
                  </div>
                ) : (
                  /* 通常（縦型）御朱印のレイアウト：画像タップで即アップ表示 */
                  <div className="flex gap-4 items-stretch">
                    <div
                      onClick={(e) => {
                        if (record.photoDataUrl) {
                          e.stopPropagation();
                          setLightboxRecord(record);
                        }
                      }}
                      className={`relative w-36 sm:w-40 aspect-[3/4] rounded-2xl overflow-hidden bg-washi-dark border-2 border-kin/50 shadow-md shrink-0 flex items-center justify-center group ${
                        record.photoDataUrl ? 'cursor-zoom-in' : ''
                      }`}
                      title={
                        record.photoDataUrl
                          ? 'タップして御朱印をアップで拡大表示'
                          : undefined
                      }
                    >
                      {record.photoDataUrl ? (
                        <>
                          <img
                            src={record.photoDataUrl}
                            alt={record.name}
                            onLoad={(e) => handleImageLoaded(record.spotId, e)}
                            className="w-full h-full object-contain bg-washi-dark group-hover:scale-105 transition duration-300"
                          />
                          <div className="absolute bottom-2 right-2 px-2 py-0.5 rounded-full bg-sumi/85 text-kin border border-kin/50 flex items-center gap-1 text-[9px] font-serif font-bold shadow">
                            <ZoomIn className="w-3 h-3" />
                            <span>拡大</span>
                          </div>
                        </>
                      ) : (
                        <div className="scale-95">
                          <GoshuinSampleGraphic
                            sample={firstSample}
                            spotType={record.type}
                            compact
                          />
                        </div>
                      )}

                      <div className="absolute top-2 left-2 px-1.5 py-0.5 rounded bg-washi/95 border border-shuiro text-shuiro font-serif font-black text-[10px] rotate-[-8deg] shadow-sm">
                        奉拝済
                      </div>
                    </div>

                    <div className="flex-1 min-w-0 flex flex-col justify-between py-0.5">
                      <div className="space-y-1.5">
                        <h3 className="font-serif font-black text-lg text-sumi leading-snug">
                          {record.name}
                        </h3>

                        {record.address && (
                          <p className="text-[11px] text-sumi-muted flex items-center gap-1 truncate">
                            <MapPin className="w-3 h-3 text-shuiro shrink-0" />
                            <span className="truncate">{record.address}</span>
                          </p>
                        )}

                        {record.memo ? (
                          <div className="mt-2 p-2.5 rounded-xl bg-washi/90 border border-kin/35 text-xs text-sumi font-serif leading-relaxed shadow-inner">
                            「{record.memo}」
                          </div>
                        ) : (
                          <p className="text-[11px] text-sumi-muted italic pt-1">
                            画像をタップするとアップで拡大表示できます
                          </p>
                        )}

                        {record.aiPhotoAnalysis?.calligraphyReading && (
                          <div className="p-2 rounded-xl bg-shuiro/5 border border-shuiro/25 text-[11px] text-sumi">
                            <span className="font-serif font-bold text-shuiro block">
                              ✦ AI墨書解読:
                            </span>
                            <span className="line-clamp-2 text-sumi-muted">
                              {record.aiPhotoAnalysis.calligraphyReading}
                            </span>
                          </div>
                        )}
                      </div>

                      <div className="pt-2 flex items-center justify-between text-[11px] font-serif font-bold text-shuiro">
                        <button
                          type="button"
                          onClick={(e) => handleDeleteRecord(e, record)}
                          className="px-2 py-1 rounded-lg bg-shuiro/10 hover:bg-shuiro/20 text-shuiro border border-shuiro/30 flex items-center gap-1 transition active:scale-95"
                          title="この御朱印記録を削除"
                        >
                          <Trash2 className="w-3 h-3" />
                          <span>削除</span>
                        </button>
                        <span>詳細・編集 →</span>
                      </div>
                    </div>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      ) : (
        <div className="grid grid-cols-2 gap-3.5 pb-8">
          {filteredList.map((record, idx) => {
            const isShrine = record.type === 'shrine';
            const isWide = Boolean(wideSpotMap[record.spotId]);
            const firstSample = record.sampleGoshuin?.[0] || {
              calligraphy: record.name.slice(0, 4),
              subText: record.visitedDate || '奉拝',
              stampText: `${record.name.slice(0, 3)}印`
            };

            return (
              <div
                key={record.spotId}
                onClick={() => handleCardClick(record)}
                className={`jabara-card gold-corner-frame rounded-2xl p-3 flex flex-col justify-between cursor-pointer active:scale-[0.98] transition hover:shadow-xl ${
                  isWide && record.photoDataUrl ? 'col-span-2' : ''
                }`}
              >
                <div className="flex items-center justify-between mb-2">
                  <div className="flex items-center gap-1.5">
                    <span className="text-[10px] font-serif text-kin-dark font-bold">
                      第{record.pageNumber || idx + 1}頁
                    </span>
                    {isWide && record.photoDataUrl && (
                      <span className="px-2 py-0.5 rounded-full bg-kin text-sumi font-serif font-black text-[9px]">
                        📖 見開き
                      </span>
                    )}
                  </div>
                  <div className="flex items-center gap-1">
                    {record.photoDataUrl && (
                      <button
                        type="button"
                        onClick={(e) => handleQuickRotate90(e, record)}
                        className="p-1 rounded-full bg-washi-dark hover:bg-kin/20 text-sumi border border-kin/40"
                        title="写真を90°回転（横向きにする）"
                      >
                        <RotateCw className="w-2.5 h-2.5 text-shuiro" />
                      </button>
                    )}
                    <span
                      className={`px-2 py-0.5 rounded-full text-[9px] font-bold text-washi ${
                        isShrine ? 'bg-shuiro' : 'bg-tera'
                      }`}
                    >
                      {isShrine ? '⛩️ 神社' : '☸️ 寺院'}
                    </span>
                    <button
                      type="button"
                      onClick={(e) => handleDeleteRecord(e, record)}
                      className="p-1 rounded-full bg-shuiro/10 hover:bg-shuiro/20 text-shuiro border border-shuiro/30"
                      title="この御朱印記録を削除"
                    >
                      <Trash2 className="w-2.5 h-2.5" />
                    </button>
                  </div>
                </div>

                <div
                  onClick={(e) => {
                    if (record.photoDataUrl) {
                      e.stopPropagation();
                      setLightboxRecord(record);
                    }
                  }}
                  className={`relative w-full ${
                    isWide && record.photoDataUrl
                      ? 'max-h-56 py-1'
                      : 'aspect-[3/4]'
                  } rounded-xl overflow-hidden bg-washi-dark border border-kin/40 flex items-center justify-center mb-2.5 shadow-sm ${
                    record.photoDataUrl ? 'cursor-zoom-in' : ''
                  }`}
                >
                  {record.photoDataUrl ? (
                    <>
                      <img
                        src={record.photoDataUrl}
                        alt={record.name}
                        onLoad={(e) => handleImageLoaded(record.spotId, e)}
                        className={`w-full ${
                          isWide ? 'max-h-52 object-contain' : 'h-full object-contain'
                        }`}
                      />
                      <div className="absolute bottom-1.5 right-1.5 bg-sumi/85 text-kin px-2 py-0.5 rounded-full shadow flex items-center gap-1 text-[9px] font-serif font-bold">
                        <ZoomIn className="w-3 h-3" />
                        <span>拡大</span>
                      </div>
                    </>
                  ) : (
                    <div className="scale-95">
                      <GoshuinSampleGraphic
                        sample={firstSample}
                        spotType={record.type}
                        compact
                      />
                    </div>
                  )}

                  <div className="absolute top-1.5 left-1.5 w-7 h-7 rounded bg-washi/95 border border-shuiro flex items-center justify-center text-shuiro font-serif font-black text-[10px] rotate-[-8deg] shadow-sm">
                    奉拝
                  </div>
                </div>

                <div>
                  <h3 className="font-serif font-bold text-sm text-sumi truncate">
                    {record.name}
                  </h3>
                  <p className="text-[10px] text-sumi-muted mt-0.5 flex items-center gap-1">
                    <Calendar className="w-2.5 h-2.5 text-shuiro shrink-0" />
                    <span>{record.visitedDate || '記録済'}</span>
                  </p>
                  {record.memo && (
                    <p className="mt-1.5 text-[10px] text-sumi bg-washi-dark/90 px-2 py-1 rounded border border-washi-border line-clamp-1 font-serif">
                      「{record.memo}」
                    </p>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* ★表紙タップで開く『3Dページめくり ＆ 天空の御朱印ウォール』モーダル */}
      <GoshuinShowcaseModal
        isOpen={Boolean(showcaseMode)}
        initialMode={showcaseMode || 'book3d'}
        onClose={() => setShowcaseMode(null)}
        visitedList={visitedList}
        currentTheme={currentTheme}
        bookTitle={bookTitle}
        onSelectRecordDetail={handleCardClick}
      />

      {/* ★御朱印画像タップで開く「ズーム＆見開き横回転対応 アップ表示ライトボックス」 */}
      <GoshuinPhotoLightbox
        record={lightboxRecord}
        onClose={() => setLightboxRecord(null)}
        onUpdatedRecord={(updated) => {
          setLightboxRecord((prev) =>
            prev ? { ...prev, photoDataUrl: updated.photoDataUrl } : null
          );
        }}
      />

      {/* ★実物の御朱印帳（冊）の作成・編集モーダル */}
      <BookManageModal
        isOpen={isBookModalOpen}
        onClose={() => {
          setIsBookModalOpen(false);
          setEditingBook(null);
        }}
        book={editingBook}
        onSaved={(saved) => {
          setSelectedBookId(saved.id);
        }}
        onDeleted={(deletedId) => {
          if (selectedBookId === deletedId) setSelectedBookId('all');
        }}
      />

      {/* ★登録済み御朱印を実物御朱印帳（冊）にまとめて振り分けるモーダル */}
      <BookAssignModal
        isOpen={isAssignModalOpen}
        onClose={() => setIsAssignModalOpen(false)}
        activeBook={activeBook}
        allVisits={visitRecords.filter((r) => r && r.visited)}
      />
    </div>
  );
}
