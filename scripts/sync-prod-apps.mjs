import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const userHome = process.env.USERPROFILE || process.env.HOME;

const SRC_RECEIPT = path.join(userHome, '.gemini', 'antigravity', 'scratch', 'receipt-hub');
const SRC_KAKEIBO = path.join(userHome, 'OneDrive', 'デスクトップ', 'kakeiflow');
const SRC_PAIRCAL = path.join(userHome, 'OneDrive', 'デスクトップ', 'futari-calendar');

const PROD_APP_VERSION = 'v8.4.34';

function ensureDir(dir) {
  fs.mkdirSync(dir, { recursive: true });
}

function copyText(src, dst, transform) {
  ensureDir(path.dirname(dst));
  let txt = fs.readFileSync(src, 'utf8');
  if (typeof transform === 'function') txt = transform(txt);
  fs.writeFileSync(dst, txt, 'utf8');
}

function copyBin(src, dst) {
  if (!fs.existsSync(src)) return;
  ensureDir(path.dirname(dst));
  fs.copyFileSync(src, dst);
}

function mustReplace(txt, target, replacement, label) {
  if (!txt.includes(target)) {
    throw new Error(`[sync-prod-apps] Transform anchor not found: ${label}`);
  }
  return txt.replace(target, replacement);
}

// 1. Receipt Hub (Unified Plan A 1-screen flow from hub-receipt/)
{
  const srcHubReceipt = path.join(rootDir, 'hub-receipt');
  const out = path.join(rootDir, 'apps', 'receipt');
  ensureDir(out);
  copyText(path.join(srcHubReceipt, 'index.html'), path.join(out, 'index.html'));
  copyText(path.join(SRC_RECEIPT, 'styles.css'), path.join(out, 'styles.css'));
  copyText(path.join(srcHubReceipt, 'hub-theme.css'), path.join(out, 'hub-theme.css'));
  copyText(path.join(srcHubReceipt, 'app.js'), path.join(out, 'app.js'));
  copyBin(path.join(rootDir, 'icon-192.png'), path.join(out, 'icon-192.png'));
}

// 2. KakeiFlow (PRODUCTION: real KakeiFlowBackupDB + per-owner store & settings isolation + Hub-embed UI)
{
  const out = path.join(rootDir, 'apps', 'kakeibo');
  ensureDir(out);

  const hubEmbedCss = `
/* Hub統合埋め込みモード（二重ボトムバー廃止・上部固定セグメント・余裕ある余白・横スクロール完全防止） */
html, body {
  max-width: 100%;
  overflow-x: clip;
  overscroll-behavior-x: none;
}
html.is-ios input:not([type="checkbox"]):not([type="radio"]),
html.is-ios select,
html.is-ios textarea {
  font-size: 16px !important;
}
html.is-ios .kf-header.kf-header-hub {
  padding: 6px 12px 6px;
  gap: 5px;
}
html.is-ios .kf-shell.kf-hub-embed .kf-main {
  padding-top: 86px;
  padding-left: 12px;
  padding-right: 12px;
}
html.is-ios .kf-shell.kf-hub-embed.kf-hub-input .kf-main {
  padding-top: 50px;
}
.kf-shell.kf-hub-embed {
  max-width: 100%;
  padding-bottom: 52px;
}
.kf-shell.kf-hub-embed .kf-main {
  padding-top: 104px;
  padding-left: 14px;
  padding-right: 14px;
}
.kf-shell.kf-hub-embed.kf-hub-input .kf-main {
  padding-top: 60px;
}
.kf-header.kf-header-hub {
  position: fixed;
  top: 0;
  left: 0;
  right: 0;
  z-index: 35;
  flex-direction: column;
  align-items: stretch;
  gap: 8px;
  padding: 10px 14px 10px;
  background: rgba(243, 246, 250, 0.96);
  backdrop-filter: blur(14px);
  -webkit-backdrop-filter: blur(14px);
  border-bottom: 1px solid rgba(203, 213, 225, 0.75);
}
.kf-hub-top-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}
.kf-hub-title {
  font-size: 15px;
  font-weight: 900;
  color: var(--navy);
  letter-spacing: -0.01em;
}
.kf-hub-back-btn {
  border: 1px solid var(--border);
  background: var(--surface);
  color: var(--navy);
  border-radius: 999px;
  padding: 5px 11px;
  font-size: 12px;
  font-weight: 800;
  cursor: pointer;
}
.kf-hub-receipt-pill {
  border: 1px solid #A7F3D0;
  background: #ECFDF5;
  color: #047857;
  border-radius: 999px;
  padding: 6px 11px;
  font-size: 12px;
  font-weight: 800;
  cursor: pointer;
  white-space: nowrap;
}
.kf-hub-receipt-pill:active {
  transform: scale(0.95);
}
.kf-hub-seg {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 4px;
  background: #E5EBF3;
  padding: 3px;
  border-radius: 12px;
}
.kf-hub-seg-btn {
  position: relative;
  border: none;
  background: transparent;
  color: #475569;
  font-size: 12px;
  font-weight: 800;
  padding: 7px 4px;
  border-radius: 9px;
  cursor: pointer;
  white-space: nowrap;
}
.kf-hub-seg-btn.active {
  background: #FFFFFF;
  color: var(--navy);
  box-shadow: 0 1px 4px rgba(15, 23, 42, 0.08);
}

/* Main Content */`;

  copyText(path.join(SRC_KAKEIBO, 'index.html'), path.join(out, 'index.html'), (txt) => {
    let outTxt = txt;

    // Unified hub handles receipt review in one place (apps/receipt)
    outTxt = outTxt.replace(/<script\s+src="\.\/receipt-gas-sync\.js[^"]*"><\/script>/g, '<!-- Unified receipt flow handled by hub -->');

    // Hub-embed CSS
    outTxt = mustReplace(outTxt, `/* Main Content */`, hubEmbedCss, 'kakeibo hub-embed CSS');

    // Per-owner KakeiFlow store & settings isolation (yuto <-> saya invisible even on same phone!)
    outTxt = mustReplace(
      outTxt,
      `  const STORE_KEY_PRIMARY = 'kakeiflow_store_data_permanent';
  const STORE_KEY_LEGACY = 'kakeiflow_store_data_v6';
  const STORE_SEARCH_KEYS = [
    'kakeiflow_store_data_permanent',
    'kakeiflow_store_data_v6',
    'kakeiflow_store_data_v5',
    'kakeiflow_store_data_v4',
    'kakeiflow_store_data_v3',
    'kakeiflow_store_data_v2',
    'kakeiflow_store_data_v1',
    'kakeiflow_store_data'
  ];`,
      `  const __HUB_OWNER__ = (function () {
    try {
      const qOs = new URLSearchParams(window.location.search).get('os');
      const lsOs = localStorage.getItem('ashiato_device_os_pref_v1') || 'auto';
      const pref = (qOs === 'ios' || qOs === 'android') ? qOs : lsOs;
      const ua = navigator.userAgent || '';
      const autoIos = /iPhone|iPad|iPod/i.test(ua) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
      const isIos = pref === 'ios' ? true : pref === 'android' ? false : autoIos;
      document.documentElement.classList.toggle('is-ios', isIos);
      document.documentElement.classList.toggle('is-android', !isIos);
    } catch (e) {}
    try {
      const qOwner = new URLSearchParams(window.location.search).get('owner');
      if (qOwner === 'saya' || qOwner === 'yuto') return qOwner;
    } catch (e) {}
    try {
      const c = JSON.parse(localStorage.getItem('ashiato_hub_config_v1') || '{}');
      return c && c.owner === 'saya' ? 'saya' : 'yuto';
    } catch (e) { return 'yuto'; }
  })();
  if (typeof window !== 'undefined') window.__ASHIATO_KAKEI_OWNER__ = __HUB_OWNER__;
  const IDB_STORE_KEY = 'latest_store_' + __HUB_OWNER__;
  const STORE_KEY_PRIMARY = 'kakeiflow_store_data_permanent_' + __HUB_OWNER__;
  const STORE_KEY_LEGACY = 'kakeiflow_store_data_v6_' + __HUB_OWNER__;
  const STORE_SEARCH_KEYS = [STORE_KEY_PRIMARY];`,
      'kakeibo per-owner store isolation'
    );

    // #6 Fix: Per-owner KakeiFlow settings (monthlyBudget etc.) & auto-backups isolation
    outTxt = mustReplace(
      outTxt,
      `  const SETTINGS_KEY_PRIMARY = 'kakeiflow_secure_settings_permanent';
  const SETTINGS_KEY_LEGACY = 'kakeiflow_secure_settings_v6';
  const AUTO_BACKUP_KEY = 'kakeiflow_auto_backups_v1';
  const MAX_AUTO_BACKUPS = 7;
  const IDB_NAME = 'KakeiFlowBackupDB';
  const IDB_STORE = 'kv';
  const SETTINGS_SEARCH_KEYS = [
    'kakeiflow_secure_settings_permanent',
    'kakeiflow_secure_settings_v6',
    'kakeiflow_secure_settings_v5',
    'kakeiflow_secure_settings_v4',
    'kakeiflow_secure_settings'
  ];`,
      `  const SETTINGS_KEY_PRIMARY = 'kakeiflow_secure_settings_permanent_' + __HUB_OWNER__;
  const SETTINGS_KEY_LEGACY = 'kakeiflow_secure_settings_v6_' + __HUB_OWNER__;
  const AUTO_BACKUP_KEY = 'kakeiflow_auto_backups_v1_' + __HUB_OWNER__;
  const MAX_AUTO_BACKUPS = 7;
  const IDB_NAME = 'KakeiFlowBackupDB';
  const IDB_STORE = 'kv';
  const SETTINGS_SEARCH_KEYS = [SETTINGS_KEY_PRIMARY];`,
      'kakeibo per-owner settings isolation'
    );

    outTxt = mustReplace(
      outTxt,
      `            const getReq = tx.objectStore(IDB_STORE).get('latest_store');`,
      `            const getReq = tx.objectStore(IDB_STORE).get(IDB_STORE_KEY);`,
      'kakeibo per-owner IDB recovery key'
    );

    outTxt = mustReplace(
      outTxt,
      `        profileMode: rawStore.profileMode || 'personal',
        migrations: Object.assign({}, rawStore.migrations || {})
      };`,
      `        profileMode: rawStore.profileMode || 'personal',
        _savedAt: Number(rawStore._savedAt) || 0,
        migrations: Object.assign({}, rawStore.migrations || {})
      };`,
      'kakeibo preserve _savedAt in loadAndInitializeStore'
    );

    outTxt = mustReplace(
      outTxt,
      `    saveStore(store, st);`,
      `    /* IDB-first boot reconciles IndexedDB vs localStorage before saving, so stale LS can never overwrite IDB */`,
      'kakeibo loadAndInitializeStore no-early-overwrite'
    );

    outTxt = mustReplace(
      outTxt,
      `  function saveStore(store, storage) {
    const st = storage || (typeof localStorage !== 'undefined' ? localStorage : null);
    if (!st) return false;
    try {
      const json = JSON.stringify(store);
      st.setItem(STORE_KEY_PRIMARY, json);
      st.setItem(STORE_KEY_LEGACY, json);
      saveAutoBackupSnapshot(store, st);
      mirrorToIndexedDB('latest_store', store);
      return true;
    } catch (e) {
      return false;
    }
  }`,
      `  function saveStore(store, storage) {
    const nowTs = Date.now();
    if (store && typeof store === 'object') store._savedAt = nowTs;
    const stamped = Object.assign({}, store, { _savedAt: nowTs });
    if (typeof window !== 'undefined') {
      window.__ASHIATO_KAKEI_STORE__ = stamped;
      window.__ASHIATO_LIVE_EDIT_COUNT__ = (window.__ASHIATO_LIVE_EDIT_COUNT__ || 0) + 1;
    }
    mirrorToIndexedDB(IDB_STORE_KEY, stamped);
    const st = storage || (typeof localStorage !== 'undefined' ? localStorage : null);
    if (!st) return true;
    try {
      const json = JSON.stringify(stamped);
      st.setItem(STORE_KEY_PRIMARY, json);
      saveAutoBackupSnapshot(stamped, st);
    } catch (e) {
      // 容量不足時は再取得可能なキャッシュだけを整理して再保存を試みる（本番家計簿のLSデータは絶対に消さない）
      try { st.removeItem('oishikattaFridge.cache.v1'); } catch (e2) {}
      try {
        st.setItem(STORE_KEY_PRIMARY, JSON.stringify(stamped));
      } catch (e3) {
        // IDBへは保存済み。既存LSは削除せず維持する（起動時に新しい方を安全採用）
      }
    }
    return true;
  }`,
      'kakeibo saveStore IDB-first with stale-LS guard'
    );

    // Hub-embed JS hooks
    outTxt = mustReplace(
      outTxt,
      `  function armHomeHistoryEntry() {
    if (state.showExitConfirm) return;`,
      `  const IS_HUB_EMBED = (typeof window !== 'undefined' && window.self !== window.top);

  function armHomeHistoryEntry() {
    if (IS_HUB_EMBED || state.showExitConfirm) return;`,
      'kakeibo IS_HUB_EMBED flag'
    );

    outTxt = mustReplace(
      outTxt,
      `  function pushNavState() {
    if (typeof window === 'undefined' || !window.history || !window.history.pushState) return;`,
      `  function pushNavState() {
    if (IS_HUB_EMBED) return;
    if (typeof window === 'undefined' || !window.history || !window.history.pushState) return;`,
      'kakeibo pushNavState embed guard'
    );

    outTxt = mustReplace(
      outTxt,
      `  function replaceNavState() {
    if (typeof window === 'undefined' || !window.history || !window.history.replaceState) return;`,
      `  function replaceNavState() {
    if (IS_HUB_EMBED) return;
    if (typeof window === 'undefined' || !window.history || !window.history.replaceState) return;`,
      'kakeibo replaceNavState embed guard'
    );

    outTxt = mustReplace(
      outTxt,
      `    replaceNavState();
    render();
    if (toastMsg) showToast(toastMsg);
  }

  function commitSettings(nextSettings, toastMsg) {
    state.settings = nextSettings;
    StoreAPI.saveSettings(state.settings);
    replaceNavState();
    render();
    if (toastMsg) showToast(toastMsg);
  }`,
      `    replaceNavState();
    render();
    if (toastMsg) showToast(toastMsg);
    if (IS_HUB_EMBED) {
      try { window.parent.postMessage({ type: 'life-hub:kakeibo-updated' }, '*'); } catch (e) {}
    }
  }

  function commitSettings(nextSettings, toastMsg) {
    state.settings = nextSettings;
    StoreAPI.saveSettings(state.settings);
    replaceNavState();
    render();
    if (toastMsg) showToast(toastMsg);
    if (IS_HUB_EMBED) {
      try { window.parent.postMessage({ type: 'life-hub:kakeibo-updated' }, '*'); } catch (e) {}
    }
  }`,
      'kakeibo commitStore/Settings parent notify'
    );

    outTxt = mustReplace(
      outTxt,
      `  function renderHeader() {
    const showMonth = state.activeTab === 'home' || state.activeTab === 'ledger';
    return (`,
      `  function renderHeader() {
    const showMonth = state.activeTab === 'home' || state.activeTab === 'ledger';
    if (IS_HUB_EMBED) {
      const inv = Investments.getInvestmentSummary(state.store);
      const ui = getUiPrefs();
      const showFriDot = (ui.showNisa || ui.showIdeco) && inv.needsFridayPrompt;
      const isInput = state.activeTab === 'input';
      return (
        '<header class="kf-header kf-header-hub">' +
          '<div class="kf-hub-top-row">' +
            (isInput
              ? '<button type="button" class="kf-hub-back-btn" data-action="go-tab" data-tab="home">‹ 戻る</button>' +
                '<span class="kf-hub-title">かんたん記帳</span>'
              : (showMonth
                  ? '<div class="kf-month-pill">' +
                      '<button type="button" data-action="shift-month" data-delta="-1" aria-label="前月">‹</button>' +
                      '<span class="num">' + esc(fmtMonthJP(state.selectedMonth)) + '</span>' +
                      '<button type="button" data-action="shift-month" data-delta="1" aria-label="翌月">›</button>' +
                    '</div>'
                  : '<span class="kf-hub-title">' + esc(getTabTitle(state.activeTab)) + '</span>')) +
            '<button type="button" class="kf-hub-receipt-pill" data-action="hub-open-receipt">📷 レシート</button>' +
          '</div>' +
          (!isInput
            ? '<div class="kf-hub-seg" role="tablist">' +
                '<button type="button" class="kf-hub-seg-btn ' + (state.activeTab === 'home' ? 'active' : '') + '" data-action="go-tab" data-tab="home">サマリー</button>' +
                '<button type="button" class="kf-hub-seg-btn ' + (state.activeTab === 'ledger' ? 'active' : '') + '" data-action="go-tab" data-tab="ledger">明細</button>' +
                '<button type="button" class="kf-hub-seg-btn ' + (state.activeTab === 'accounts' ? 'active' : '') + '" data-action="go-tab" data-tab="accounts">' + (showFriDot ? '● ' : '') + '口座・資産</button>' +
                '<button type="button" class="kf-hub-seg-btn ' + (state.activeTab === 'menu' ? 'active' : '') + '" data-action="go-tab" data-tab="menu">管理</button>' +
              '</div>'
            : '') +
        '</header>'
      );
    }
    return (`,
      'kakeibo hub-embed renderHeader'
    );

    outTxt = mustReplace(
      outTxt,
      `  function renderNav() {
    const inv = Investments.getInvestmentSummary(state.store);`,
      `  function renderNav() {
    if (IS_HUB_EMBED) return '';
    const inv = Investments.getInvestmentSummary(state.store);`,
      'kakeibo hub-embed hide bottom nav'
    );

    outTxt = mustReplace(
      outTxt,
      `    root.innerHTML =
      '<div class="kf-shell">' +`,
      `    root.innerHTML =
      '<div class="kf-shell' + (IS_HUB_EMBED ? ' kf-hub-embed' : '') + (IS_HUB_EMBED && state.activeTab === 'input' ? ' kf-hub-input' : '') + '">' +`,
      'kakeibo hub-embed shell class'
    );

    outTxt = mustReplace(
      outTxt,
      `    } else if (action === 'go-tab') {`,
      `    } else if (action === 'hub-open-receipt') {
      if (IS_HUB_EMBED) {
        try { window.parent.postMessage({ type: 'life-hub:open-receipt' }, '*'); } catch (e) {}
      }
    } else if (action === 'go-tab') {`,
      'kakeibo hub-open-receipt action'
    );

    outTxt = mustReplace(
      outTxt,
      `    } else if (action === 'open-gas-modal') {
      if (typeof window.openKakeiGasSyncModal === 'function') {`,
      `    } else if (action === 'open-gas-modal') {
      if (IS_HUB_EMBED) {
        try { window.parent.postMessage({ type: 'life-hub:open-receipt' }, '*'); } catch (e) {}
        return;
      }
      if (typeof window.openKakeiGasSyncModal === 'function') {`,
      'kakeibo open-gas-modal embed redirect'
    );

    outTxt = mustReplace(
      outTxt,
      `    const res = StoreAPI.loadAndInitializeStore(undefined, undefined, { starterMode: starterMode });
    state.store = res.store;`,
      `    const res = StoreAPI.loadAndInitializeStore(undefined, undefined, { starterMode: starterMode });
    state.store = res.store;
    window.__ASHIATO_KAKEI_STORE__ = res.store;`,
      'kakeibo init __ASHIATO_KAKEI_STORE__'
    );

    outTxt = mustReplace(
      outTxt,
      `    document.addEventListener('pointerdown', armHomeHistoryEntry, { passive: true });
    document.addEventListener('click', handleClick);
    document.addEventListener('submit', handleSubmit);
    window.addEventListener('popstate', handlePopState);
    initHistoryGuard();`,
      `    if (!IS_HUB_EMBED) {
      document.addEventListener('pointerdown', armHomeHistoryEntry, { passive: true });
      window.addEventListener('popstate', handlePopState);
      initHistoryGuard();
    }
    document.addEventListener('click', handleClick);
    document.addEventListener('submit', handleSubmit);

    if (IS_HUB_EMBED) {
      window.addEventListener('message', function (ev) {
        const msg = ev && ev.data;
        if (!msg || msg.type !== 'hub:kakeibo-action') return;
        if (msg.action === 'open-input') {
          stopVoiceInput();
          state.activeTab = 'input';
          state.modal = null;
          if (!String(state.inputForm.amount || '').trim()) {
            state.inputForm.fromAccountId = getDefaultFromAccountId();
            state.inputForm.toAccountId = getDefaultBankId();
            state.inputForm.linkedReserveId = '';
            state.inputForm.linkedReserveTouched = false;
          }
          render();
          window.scrollTo(0, 0);
        } else if (msg.action === 'open-tab' && msg.tab) {
          state.activeTab = msg.tab;
          state.modal = null;
          render();
          window.scrollTo(0, 0);
        } else if (msg.action === 'open-modal' && msg.modal) {
          state.modal = { type: msg.modal };
          render();
        } else if (msg.action === 'open-annual') {
          const yr = Number(String(state.selectedMonth || '').slice(0, 4)) || Number(CardBilling.todayYMD().slice(0, 4));
          state.selectedYear = yr;
          state.modal = { type: 'annual-summary' };
          render();
        } else if (msg.action === 'sync-budget') {
          state.settings = Object.assign({}, state.settings, { monthlyBudget: Number(msg.monthlyBudget) || 0 });
          StoreAPI.saveSettings(state.settings);
          render();
        }
      });
    }`,
      'kakeibo hub-embed message bridge'
    );

    outTxt = mustReplace(
      outTxt,
      `    window.addEventListener('kakeiflow:store-updated', function () {
      const refreshed = StoreAPI.loadAndInitializeStore();
      state.store = refreshed.store;
      state.settings = StoreAPI.loadSettings();
      render();
      showToast('🧾 レシート明細を反映しました');
    });

    render();`,
      `    window.addEventListener('kakeiflow:store-updated', function () {
      if (window.__ASHIATO_KAKEI_STORE__ && Array.isArray(window.__ASHIATO_KAKEI_STORE__.accounts)) {
        state.store = window.__ASHIATO_KAKEI_STORE__;
      } else {
        const refreshed = StoreAPI.loadAndInitializeStore();
        state.store = refreshed.store;
        window.__ASHIATO_KAKEI_STORE__ = state.store;
      }
      state.settings = StoreAPI.loadSettings();
      render();
      showToast('🧾 レシート明細を反映しました');
    });

    render();
    if (IS_HUB_EMBED) {
      try { window.parent.postMessage({ type: 'life-hub:kakeibo-ready' }, '*'); } catch (e) {}
    }`,
      'kakeibo store-updated & ready'
    );

    outTxt = mustReplace(
      outTxt,
      `    if (!starterMode && !res.hadExistingData && typeof StoreAPI.tryRecoverFromIndexedDB === 'function') {
      StoreAPI.tryRecoverFromIndexedDB().then(function (idbStore) {
        if (idbStore && Array.isArray(idbStore.accounts) && (idbStore.transactions || []).length > 0) {
          if (window.confirm('端末内の自動バックアップ（IndexedDB）から前回の家計簿データが見つかりました。復元しますか？')) {
            const recovered = StoreAPI.normalizeImportedStore(idbStore, CardBilling.todayYMD());
            commitStore(recovered, '🛡️ 自動バックアップからデータを復元しました');
          }
        }
      }).catch(function () {});
    }`,
      `    // ALWAYS reconcile IndexedDB vs localStorage safely on boot:
    // - Never overwrite a live edit made by the user while IDB was opening
    // - Never roll back to an older IDB snapshot if localStorage has strictly newer _savedAt or newer transactions!
    const __bootInitialSavedAt = Number(state.store && state.store._savedAt) || 0;
    const __bootInitialEditCount = (typeof window !== 'undefined' && window.__ASHIATO_LIVE_EDIT_COUNT__) || 0;
    if (!starterMode && typeof StoreAPI.tryRecoverFromIndexedDB === 'function') {
      StoreAPI.tryRecoverFromIndexedDB().then(function (idbStore) {
        // If the user already edited & saved after boot started, never clobber live in-memory state!
        const liveSavedAt = Number(state.store && state.store._savedAt) || 0;
        const liveEditCount = (typeof window !== 'undefined' && window.__ASHIATO_LIVE_EDIT_COUNT__) || 0;
        if (liveEditCount > __bootInitialEditCount || liveSavedAt > __bootInitialSavedAt) return;

        const hasIdb = Boolean(idbStore && Array.isArray(idbStore.accounts) && idbStore.accounts.length > 0);
        const idbTs = hasIdb ? (Number(idbStore._savedAt) || 0) : 0;
        const lsTs = res.hadExistingData ? (Number(res.store && res.store._savedAt) || 0) : 0;
        const getLatestTxMs = function (stObj) {
          if (!stObj || !Array.isArray(stObj.transactions)) return 0;
          let maxMs = 0;
          for (let i = 0; i < stObj.transactions.length; i++) {
            const t = stObj.transactions[i];
            const ms = Date.parse((t && (t.updatedAt || t.createdAt)) || '') || 0;
            if (ms > maxMs) maxMs = ms;
          }
          return maxMs;
        };
        const idbLatestTxMs = hasIdb ? getLatestTxMs(idbStore) : 0;
        const lsLatestTxMs = res.hadExistingData ? getLatestTxMs(res.store) : 0;
        const idbTxLen = hasIdb && Array.isArray(idbStore.transactions) ? idbStore.transactions.length : 0;
        const lsTxLen = res.hadExistingData && Array.isArray(res.store && res.store.transactions) ? res.store.transactions.length : 0;

        // Prefer whichever store has the genuinely newest transaction/save timestamp (strictly > so equal boot never double-runs)
        const idbEffectiveTs = Math.max(idbTs, idbLatestTxMs);
        const lsEffectiveTs = Math.max(lsTs, lsLatestTxMs);
        const preferIdb = hasIdb && (
          !res.hadExistingData ||
          idbEffectiveTs > lsEffectiveTs ||
          (idbEffectiveTs === lsEffectiveTs && idbTxLen > lsTxLen)
        );
        if (preferIdb) {
          const todayStr = CardBilling.todayYMD();
          let recovered = StoreAPI.normalizeImportedStore(idbStore, todayStr);
          const recRes = StoreAPI.runMonthlyRecurringRules(recovered, todayStr);
          recovered = recRes.store;
          const cardRes = CardBilling.processCardWithdrawals(recovered, todayStr);
          recovered = cardRes.store;
          recovered._savedAt = Math.max(idbTs, idbLatestTxMs) || Date.now();
          state.store = recovered;
          window.__ASHIATO_KAKEI_STORE__ = recovered;
          // Mirror recovered store back to LS too so both stay aligned
          StoreAPI.saveStore(recovered);
          render();
          if (IS_HUB_EMBED) {
            try { window.parent.postMessage({ type: 'life-hub:kakeibo-updated' }, '*'); } catch (e) {}
          }
        } else if (res.hadExistingData) {
          // localStorage was strictly newer (e.g. iOS suspended before async IDB write finished): immediately sync LS -> IDB!
          StoreAPI.saveStore(state.store);
        }
      }).catch(function () {});
    }`,
      'kakeibo always-reconcile IDB-first boot'
    );

    return outTxt;
  });

  copyBin(path.join(rootDir, 'icon-192.png'), path.join(out, 'icon-192.png'));
}

// 3. Recipe Book: Keep hub-embedded apps/recipe/ intact (production keys & PROD GAS)

// 4. PairCal (PRODUCTION: real FutariCalDB & Gist sync ENABLED + hub-bridge.js)
{
  const out = path.join(rootDir, 'apps', 'paircal');
  ensureDir(out);
  copyText(path.join(SRC_PAIRCAL, 'index.html'), path.join(out, 'index.html'), (txt) =>
    txt.replace('</body>', `  <script src="./hub-bridge.js?v=${PROD_APP_VERSION.slice(1)}"></script>\n</body>`)
  );
  copyBin(path.join(rootDir, 'icon-192.png'), path.join(out, 'icon-192.png'));
}

// 5. 自動バージョン整合チェック（トップ・フッター・設定・iframe・SW・各子アプリのバージョンズレを完全防止）
{
  const verNum = PROD_APP_VERSION.slice(1);
  const mustContain = [
    ['index.html', `class="ver-pill" title="あしあと">${PROD_APP_VERSION}</span>`],
    ['index.html', `あしあと ${PROD_APP_VERSION}（ふたりの軌跡）`],
    ['index.html', `あしあと 設定（${PROD_APP_VERSION}）`],
    ['index.html', `data-src="./apps/paircal/index.html?v=${verNum}"`],
    ['index.html', `data-src="./apps/receipt/index.html?v=${verNum}"`],
    ['index.html', `data-src="./apps/kakeibo/index.html?v=${verNum}"`],
    ['index.html', `data-src="./apps/recipe/index.html?v=${verNum}"`],
    ['sw.js', `ashiato-${PROD_APP_VERSION}`],
    ['hub-receipt/index.html', `<strong>${PROD_APP_VERSION}</strong>`],
    ['apps/recipe/index.html', `<strong>${PROD_APP_VERSION}</strong>`]
  ];
  for (const [rel, needle] of mustContain) {
    const txt = fs.readFileSync(path.join(rootDir, rel), 'utf8');
    if (!txt.includes(needle)) {
      throw new Error(`[sync-prod-apps] Version mismatch in ${rel}: expected "${needle}"`);
    }
  }
}

console.log(`Synced PRODUCTION apps (${PROD_APP_VERSION}) into ashiato!`);
