(function () {
  'use strict';

  const HUB_CFG_KEY = 'ashiato_hub_config_v1';
  const LEGACY_MIGRATION_FLAG = 'ashiato_prod_kakei_migrated_owner_v1';
  const CAT_MIGRATED_FLAG = 'ashiato_prod_cat_migrated_v8';
  const DEFAULT_PROD_GAS_URL = 'https://script.google.com/macros/s/AKfycbyY3xqAnhJdvk9gd8Tf1ZU36cp_764ChF9tW7ZGlg8jK5a6y8-9Ssi4EcfB5UfA_dfBCQ/exec';
  const DEFAULT_PROD_PASS = 'yutosaya';
  const DEFAULT_SPLASH_MSG = '今日も一日お疲れ様💕';
  const GAS_REFRESH_COOLDOWN_MS = 30000;

  let currentTab = 'home';
  let currentHomeSub = 'today';
  let splashTimer = null;
  let pendingReceiptCount = 0;
  let lastGasRefreshAt = 0;
  let paircalStoreInFlight = null;
  let paircalStoreCacheAt = 0;
  const debouncedReloadTimers = {};

  const DEVICE_OS_KEY = 'ashiato_device_os_pref_v1';

  function getDeviceOsPref() {
    try {
      const v = localStorage.getItem(DEVICE_OS_KEY);
      if (v === 'ios' || v === 'android' || v === 'auto') return v;
    } catch (ignore) {}
    return 'auto';
  }

  function resolveEffectiveOs(prefOverride) {
    const pref = prefOverride || getDeviceOsPref();
    if (pref === 'ios' || pref === 'android') return pref;
    const ua = navigator.userAgent || '';
    const autoIos = /iPhone|iPad|iPod/i.test(ua) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
    return autoIos ? 'ios' : 'android';
  }

  // iPhone / Android / PWAスタンドアロン判定（自動判定＋ユーザー手動選択対応）
  function applyPlatformClasses(prefOverride) {
    try {
      const eff = resolveEffectiveOs(prefOverride);
      const isIos = eff === 'ios';
      const isAndroid = eff === 'android';
      const isStandalone = Boolean(
        (window.matchMedia && window.matchMedia('(display-mode: standalone)').matches) ||
        window.navigator.standalone === true
      );
      const root = document.documentElement;
      root.classList.toggle('is-ios', isIos);
      root.classList.toggle('is-android', isAndroid);
      root.classList.toggle('is-standalone', isStandalone);
    } catch (ignore) {}
  }

  function getActiveOwnerKey() {
    const o = String(loadHubConfig().owner || 'yuto').trim().toLowerCase();
    return o === 'saya' ? 'saya' : 'yuto';
  }

  function kakeiboIdbKeyForOwner(owner) {
    return 'latest_store_' + (owner === 'saya' ? 'saya' : 'yuto');
  }

  function kakeiboLsKeyForOwner(owner) {
    return 'kakeiflow_store_data_permanent_' + (owner === 'saya' ? 'saya' : 'yuto');
  }

  function kakeiboSettingsKeyForOwner(owner) {
    return 'kakeiflow_secure_settings_permanent_' + (owner === 'saya' ? 'saya' : 'yuto');
  }

  function personalDriveCfgKeyForOwner(owner) {
    return 'ashiato_personal_drive_backup_' + (owner === 'saya' ? 'saya' : 'yuto') + '_v1';
  }

  const DEFAULT_DRIVE_FOLDER_YUTO = '1l1kov-KzHVYi4r7evDNh0a69HmktgWx3'; // 01_ゆうと用
  const DEFAULT_DRIVE_FOLDER_SAYA = '1a-_MO0lcIpRZAF1TBmKK7N8PtR78xkfN'; // 02_さや用
  const DEFAULT_DRIVE_FOLDER_FULL_APP = '1UlyQ_Oi1fjs6-FzZ4Tfwh9i0JtkJnETY'; // 03_アプリ全体のデータ保存

  function defaultDriveFolderForOwner(owner) {
    return owner === 'saya' ? DEFAULT_DRIVE_FOLDER_SAYA : DEFAULT_DRIVE_FOLDER_YUTO;
  }

  function defaultDriveFolderLabelForOwner(owner) {
    return owner === 'saya' ? '02_さや用' : '01_ゆうと用';
  }

  function normalizeFolderTargetForOwner(raw, owner) {
    const s = String(raw || '').trim();
    if (!s || s === 'あしあと_個人バックアップ') {
      return defaultDriveFolderForOwner(owner);
    }
    return s;
  }

  function resolveEffectivePersonalDriveGas(cfg) {
    const customUrl = String((cfg && cfg.gasUrl) || '').trim();
    if (customUrl.startsWith('http')) {
      const hubUrl = String(loadHubConfig().gasUrl || DEFAULT_PROD_GAS_URL || '').trim();
      return {
        url: customUrl,
        usingMainGas: customUrl === hubUrl || customUrl === DEFAULT_PROD_GAS_URL
      };
    }
    const mainUrl = String(loadHubConfig().gasUrl || DEFAULT_PROD_GAS_URL || '').trim();
    return {
      url: mainUrl,
      usingMainGas: true
    };
  }

  function defaultPersonalDriveConfig(owner) {
    const who = owner === 'saya' ? 'saya' : 'yuto';
    return {
      gasUrl: '',
      folderTarget: defaultDriveFolderForOwner(who),
      autoEnabled: true,
      lastBackupAt: '',
      lastTxCount: 0,
      lastAccountCount: 0,
      lastFolderName: defaultDriveFolderLabelForOwner(who),
      lastFolderUrl: '',
      lastFullBackupFolderName: '03_アプリ全体のデータ保存',
      lastExportWarning: '',
      lastError: ''
    };
  }

  const personalDriveCfgCache = { yuto: null, saya: null };
  let personalDriveAutoTimer = null;
  let personalDriveBackupInFlight = false;
  let personalDriveBackupPending = false;

  function loadPersonalDriveConfig(owner) {
    const who = (owner || getActiveOwnerKey()) === 'saya' ? 'saya' : 'yuto';
    if (personalDriveCfgCache[who]) {
      const cached = Object.assign(defaultPersonalDriveConfig(who), personalDriveCfgCache[who]);
      cached.folderTarget = normalizeFolderTargetForOwner(cached.folderTarget, who);
      return cached;
    }
    try {
      const raw = localStorage.getItem(personalDriveCfgKeyForOwner(who));
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && typeof parsed === 'object') {
          const merged = Object.assign(defaultPersonalDriveConfig(who), parsed);
          merged.folderTarget = normalizeFolderTargetForOwner(merged.folderTarget, who);
          personalDriveCfgCache[who] = merged;
          return Object.assign({}, merged);
        }
      }
    } catch (ignore) {}
    return defaultPersonalDriveConfig(who);
  }

  async function hydratePersonalDriveConfigFromIdb(owner) {
    const who = (owner || getActiveOwnerKey()) === 'saya' ? 'saya' : 'yuto';
    const cur = loadPersonalDriveConfig(who);
    try {
      const fromIdb = await readIdbKey('HubLocalDB', 'kv', personalDriveCfgKeyForOwner(who));
      if (fromIdb && typeof fromIdb === 'object') {
        const merged = Object.assign(
          defaultPersonalDriveConfig(who),
          fromIdb,
          cur.gasUrl ? cur : {},
          {
            gasUrl: cur.gasUrl || fromIdb.gasUrl || '',
            folderTarget: normalizeFolderTargetForOwner(cur.folderTarget || fromIdb.folderTarget, who),
            lastBackupAt:
              (Date.parse(cur.lastBackupAt || '') || 0) >= (Date.parse(fromIdb.lastBackupAt || '') || 0)
                ? (cur.lastBackupAt || fromIdb.lastBackupAt || '')
                : (fromIdb.lastBackupAt || '')
          }
        );
        personalDriveCfgCache[who] = merged;
        safeSetLs(personalDriveCfgKeyForOwner(who), JSON.stringify(merged));
        return merged;
      }
    } catch (ignore) {}
    return cur;
  }

  function savePersonalDriveConfig(owner, cfg) {
    const who = (owner || getActiveOwnerKey()) === 'saya' ? 'saya' : 'yuto';
    const next = Object.assign(defaultPersonalDriveConfig(who), loadPersonalDriveConfig(who), cfg || {});
    next.folderTarget = normalizeFolderTargetForOwner(next.folderTarget, who);
    personalDriveCfgCache[who] = next;
    safeSetLs(personalDriveCfgKeyForOwner(who), JSON.stringify(next));
    void writeIdbKey('HubLocalDB', 'kv', personalDriveCfgKeyForOwner(who), next);
    return next;
  }

  function calcKakeiStoreFreshnessMs(s) {
    if (!s || typeof s !== 'object') return 0;
    let maxMs = Number(s._savedAt) || 0;
    if (Array.isArray(s.transactions)) {
      for (let i = 0; i < s.transactions.length; i++) {
        const t = s.transactions[i];
        if (!t) continue;
        const cMs = Date.parse(t.updatedAt || t.createdAt || '') || 0;
        if (cMs > maxMs) maxMs = cMs;
      }
    }
    return maxMs;
  }

  async function readLatestKakeiStoreForOwner(owner) {
    const who = (owner || getActiveOwnerKey()) === 'saya' ? 'saya' : 'yuto';
    let idbStore = null;
    let lsStore = null;
    try {
      idbStore = await readIdbKey('KakeiFlowBackupDB', 'kv', kakeiboIdbKeyForOwner(who));
    } catch (ignore) {}
    try {
      const raw = localStorage.getItem(kakeiboLsKeyForOwner(who));
      if (raw) lsStore = JSON.parse(raw);
    } catch (ignore) {}
    const idbOk = idbStore && Array.isArray(idbStore.accounts);
    const lsOk = lsStore && Array.isArray(lsStore.accounts);
    if (idbOk && lsOk) {
      const idbMs = calcKakeiStoreFreshnessMs(idbStore);
      const lsMs = calcKakeiStoreFreshnessMs(lsStore);
      const idbTx = Array.isArray(idbStore.transactions) ? idbStore.transactions.length : 0;
      const lsTx = Array.isArray(lsStore.transactions) ? lsStore.transactions.length : 0;
      if (lsMs > idbMs) return lsStore;
      if (idbMs > lsMs) return idbStore;
      return lsTx > idbTx ? lsStore : idbStore;
    }
    return idbOk ? idbStore : (lsOk ? lsStore : null);
  }

  function formatShortJstDateTime(isoStr) {
    const ms = Date.parse(isoStr || '');
    if (!ms) return '';
    const d = new Date(ms);
    const m = d.getMonth() + 1;
    const day = d.getDate();
    const hh = String(d.getHours()).padStart(2, '0');
    const mm = String(d.getMinutes()).padStart(2, '0');
    return `${m}/${day} ${hh}:${mm}`;
  }

  function renderPersonalDriveStatusUi(owner) {
    const who = (owner || getActiveOwnerKey()) === 'saya' ? 'saya' : 'yuto';
    const whoLabel = who === 'saya' ? 'さや' : 'ゆうと';
    const folderDefaultLabel = defaultDriveFolderLabelForOwner(who);
    const cfg = loadPersonalDriveConfig(who);
    const effGas = resolveEffectivePersonalDriveGas(cfg);
    const noteEl = document.getElementById('hubPersonalDriveOwnerNote');
    if (noteEl) {
      noteEl.textContent = `☁️ ${whoLabel}用フォルダ（${folderDefaultLabel}）へ家計簿・月別スプシ・Geminiレポートを自動保存し、同時に「03_アプリ全体のデータ保存」へ全体JSONもバックアップします。`;
    }
    const badgeEl = document.getElementById('hubPersonalDriveBadge');
    if (badgeEl) {
      if (effGas.url && effGas.url.startsWith('http')) {
        badgeEl.textContent = cfg.autoEnabled !== false
          ? (effGas.usingMainGas ? '✓ 自動連携ON（設定済）' : '✓ 自動保存ON')
          : '✓ 設定済(手動)';
        badgeEl.style.color = '#047857';
      } else {
        badgeEl.textContent = '未設定';
        badgeEl.style.color = '#D97706';
      }
    }
    const statusEl = document.getElementById('hubPersonalDriveStatus');
    if (!statusEl) return;
    if (!effGas.url || !effGas.url.startsWith('http')) {
      statusEl.style.color = '#475569';
      statusEl.textContent = '未設定：連携GAS URLを設定すると自動バックアップが始まります。';
      return;
    }
    if (cfg.lastError) {
      statusEl.style.color = '#DC2626';
      statusEl.textContent = `⚠️ 前回エラー：${cfg.lastError}`;
      return;
    }
    if (cfg.lastBackupAt) {
      const folderDisp = cfg.lastFolderName || folderDefaultLabel;
      const warnSuffix = cfg.lastExportWarning ? ` / ⚠️ ${cfg.lastExportWarning}` : '';
      statusEl.style.color = cfg.lastExportWarning ? '#B45309' : '#047857';
      statusEl.textContent = `✅ 最終自動バックアップ：${formatShortJstDateTime(cfg.lastBackupAt)}（明細${cfg.lastTxCount || 0}件 / ${folderDisp} ＋ 03_アプリ全体のデータ保存${warnSuffix}）`;
    } else {
      statusEl.style.color = '#0369A1';
      statusEl.textContent = `✓ 自動連携済み（保存先：${folderDefaultLabel} ＋ 03_アプリ全体のデータ保存）：「☁️ 今すぐ保存」ですぐに初回バックアップ＆レポートを作成できます。`;
    }
  }

  async function loadPersonalDriveFieldsIntoSettings(owner) {
    const who = (owner || getActiveOwnerKey()) === 'saya' ? 'saya' : 'yuto';
    const cfg = await hydratePersonalDriveConfigFromIdb(who);
    const urlInp = document.getElementById('hubPersonalDriveGasInput');
    const folderInp = document.getElementById('hubPersonalDriveFolderInput');
    const autoChk = document.getElementById('hubPersonalDriveAutoToggle');
    if (urlInp) urlInp.value = cfg.gasUrl || '';
    if (folderInp) folderInp.value = normalizeFolderTargetForOwner(cfg.folderTarget, who);
    if (autoChk) autoChk.checked = cfg.autoEnabled !== false;
    const sel = document.getElementById('hubPersonalDriveSnapshotSelect');
    if (sel) {
      sel.innerHTML = '<option value="">最新バックアップ（自動選択）</option>';
    }
    renderPersonalDriveStatusUi(who);
  }

  async function buildFullAppBackupPayload(owner, includePhotos = false) {
    const cur = loadHubConfig();
    const who = (owner || getActiveOwnerKey()) === 'saya' ? 'saya' : 'yuto';
    const kStore = await readLatestKakeiStoreForOwner(who);
    const kSettings = loadKakeiSettingsObj(who);
    let pStore = await loadPaircalStore(false);
    // 写真非含有バックアップではペアカレ内の静的画像（約1MBのwelcomeImageConfig）を除外して軽量化
    if (!includePhotos && pStore && pStore.metadata && pStore.metadata.welcomeImageConfig) {
      const cleanMeta = Object.assign({}, pStore.metadata);
      delete cleanMeta.welcomeImageConfig;
      pStore = Object.assign({}, pStore, { metadata: cleanMeta });
    }
    const paircalMetaLs = {};
    [
      'futarical_active_partner_v1',
      'futarical_shared_keyword_v1',
      'futarical_custom_keyword_def_v1'
    ].forEach((k) => {
      const v = localStorage.getItem(k);
      if (v !== null) paircalMetaLs[k] = v;
    });
    const splashMedia = includePhotos ? await loadEffectiveSplashMedia(who) : null;
    const goshuinRaw = await readAllGoshuinTablesReadOnly().catch(() => null);
    const goshuinData = goshuinRaw ? buildLightGoshuinPayload(goshuinRaw).payload : null;
    return {
      format: 'ashiato_full_backup_v1',
      appName: 'あしあと',
      version: 'v9.0.9',
      exportedAt: new Date().toISOString(),
      owner: who,
      hubConfig: cur,
      kakeiboStore: kStore || null,
      kakeiboSettings: kSettings || {},
      paircalStore: pStore || null,
      paircalMetaLs,
      goshuinData,
      splashMedia
    };
  }

  async function buildPersonalDriveBackupPayload(owner) {
    const who = (owner || getActiveOwnerKey()) === 'saya' ? 'saya' : 'yuto';
    const cur = loadHubConfig();
    const kStore = await readLatestKakeiStoreForOwner(who);
    const kSettings = loadKakeiSettingsObj(who);
    const paircalGas = await readPaircalGcalGasUrls();
    const splashPrefs = getSplashPrefsForOwner(cur, who);
    return {
      format: 'ashiato_personal_drive_backup_v1',
      appName: 'あしあと',
      version: 'v9.0.9',
      owner: who,
      exportedAt: new Date().toISOString(),
      kakeiboStore: kStore || null,
      kakeiboSettings: kSettings || {},
      personalSettings: {
        owner: who,
        theme: cur.theme || 'emerald',
        deviceOs: getDeviceOsPref(),
        splashPrefs,
        gasUrl: cur.gasUrl || DEFAULT_PROD_GAS_URL,
        passcode: cur.passcode || DEFAULT_PROD_PASS,
        paircalGasAUrl: paircalGas.urlA || DEFAULT_PAIRCAL_GAS_A_URL,
        paircalGasBUrl: paircalGas.urlB || DEFAULT_PAIRCAL_GAS_B_URL
      }
    };
  }

  async function applyPersonalDriveBackupPayload(payload, targetOwner) {
    if (!payload || typeof payload !== 'object') return { restoredParts: [], txCount: 0 };
    const who = (targetOwner || payload.owner || getActiveOwnerKey()) === 'saya' ? 'saya' : 'yuto';
    const restoredParts = [];
    let txCount = 0;

    if (payload.kakeiboStore && Array.isArray(payload.kakeiboStore.accounts)) {
      txCount = Array.isArray(payload.kakeiboStore.transactions) ? payload.kakeiboStore.transactions.length : 0;
      await writeKakeiStoreSafely(who, payload.kakeiboStore);
      restoredParts.push(`家計簿(明細${txCount}件)`);
    }
    if (payload.kakeiboSettings && typeof payload.kakeiboSettings === 'object') {
      saveKakeiSettingsObj(payload.kakeiboSettings, who);
      restoredParts.push('家計簿設定・予算');
    }
    if (payload.personalSettings && typeof payload.personalSettings === 'object') {
      const ps = payload.personalSettings;
      const cur = loadHubConfig();
      const nextProfiles = Object.assign({}, cur.splashProfiles || { yuto: defaultSplashPrefs(), saya: defaultSplashPrefs() });
      const sp = (ps.splashPrefs && typeof ps.splashPrefs === 'object')
        ? Object.assign(defaultSplashPrefs(), ps.splashPrefs)
        : getSplashPrefsForOwner(cur, who);
      nextProfiles[who] = sp;
      const nextHubCfg = Object.assign({}, cur, {
        owner: who,
        theme: ps.theme || cur.theme || 'emerald',
        splashEnabled: sp.splashEnabled,
        splashShowToday: sp.splashShowToday,
        splashDurationMs: sp.splashDurationMs,
        splashMessage: sp.splashMessage,
        splashProfiles: nextProfiles,
        gasUrl: (ps.gasUrl && String(ps.gasUrl).startsWith('http')) ? String(ps.gasUrl).trim() : cur.gasUrl,
        passcode: (ps.passcode && String(ps.passcode).trim()) ? String(ps.passcode).trim() : cur.passcode
      });
      syncConfigToAllProdApps(nextHubCfg);
      if (ps.deviceOs === 'ios' || ps.deviceOs === 'android' || ps.deviceOs === 'auto') {
        safeSetLs(DEVICE_OS_KEY, ps.deviceOs);
        applyPlatformClasses(ps.deviceOs);
      }
      if (ps.paircalGasAUrl || ps.paircalGasBUrl) {
        await savePaircalGcalGasUrls(
          ps.paircalGasAUrl || DEFAULT_PAIRCAL_GAS_A_URL,
          ps.paircalGasBUrl || DEFAULT_PAIRCAL_GAS_B_URL
        );
      }
      restoredParts.push('個人設定');
    }
    return { restoredParts, txCount };
  }

  async function postPersonalDriveGas(gasUrlOrEmpty, bodyObj, timeoutMs = 45000) {
    const eff = resolveEffectivePersonalDriveGas({ gasUrl: gasUrlOrEmpty });
    const cleanUrl = eff.url;
    if (!cleanUrl.startsWith('http')) {
      throw new Error('バックアップGAS URLが未設定です');
    }
    const reqBody = Object.assign({}, bodyObj || {});
    if (eff.usingMainGas) {
      const actionMap = {
        ping: 'personalDrivePing',
        listBackups: 'personalDriveListBackups',
        loadBackup: 'personalDriveLoadBackup',
        saveBackup: 'personalDriveSaveBackup',
        saveFullAppBackup: 'saveFullAppBackupJson',
        listFullBackups: 'listFullAppBackups',
        loadFullBackup: 'loadFullAppBackupJson'
      };
      if (actionMap[reqBody.action]) {
        reqBody.action = actionMap[reqBody.action];
      }
      reqBody.passcode = loadHubConfig().passcode || DEFAULT_PROD_PASS;
    }
    const ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const tid = ctrl ? setTimeout(() => ctrl.abort(), timeoutMs) : null;
    try {
      const res = await fetch(cleanUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'text/plain;charset=utf-8' },
        signal: ctrl ? ctrl.signal : undefined,
        body: JSON.stringify(reqBody)
      });
      const txt = await res.text();
      if (txt.trim().startsWith('<!DOCTYPE') || txt.includes('accounts.google.com')) {
        throw new Error('GASのアクセス権限を「全員」にしてデプロイしてください');
      }
      const data = JSON.parse(txt);
      const isOk = Boolean(data && (data.ok === true || data.status === 'ok'));
      if (!isOk) {
        throw new Error((data && (data.error || data.message)) || `通信エラー (${res.status})`);
      }
      return data;
    } finally {
      if (tid !== null) clearTimeout(tid);
    }
  }

  async function runPersonalDriveBackupNow(owner, opts = {}) {
    const who = (owner || getActiveOwnerKey()) === 'saya' ? 'saya' : 'yuto';
    const cfg = await hydratePersonalDriveConfigFromIdb(who);
    const eff = resolveEffectivePersonalDriveGas(cfg);
    if (!eff.url || !eff.url.startsWith('http')) {
      return { ok: false, skipped: true, reason: 'not_configured' };
    }
    if (personalDriveBackupInFlight) {
      personalDriveBackupPending = true;
      return { ok: false, skipped: true, reason: 'in_flight' };
    }
    personalDriveBackupInFlight = true;
    try {
      const payload = await buildPersonalDriveBackupPayload(who);
      const fullAppPayload = await buildFullAppBackupPayload(who, false);
      const txCount = (payload.kakeiboStore && Array.isArray(payload.kakeiboStore.transactions))
        ? payload.kakeiboStore.transactions.length
        : 0;
      // 安全ガード：自動バックアップ時に明細0件で既存クラウドデータを上書きしない
      if (!opts.force && txCount === 0 && (cfg.lastTxCount || 0) > 0) {
        return { ok: false, skipped: true, reason: 'empty_guard' };
      }
      const folderTarget = normalizeFolderTargetForOwner(cfg.folderTarget, who);
      const data = await postPersonalDriveGas(cfg.gasUrl, {
        action: 'saveBackup',
        owner: who,
        folderTarget,
        fullAppFolderTarget: DEFAULT_DRIVE_FOLDER_FULL_APP,
        forceOverwrite: Boolean(opts.forceOverwrite),
        payload,
        fullAppPayload
      });
      if (data.skippedEmptyOverwrite) {
        savePersonalDriveConfig(who, {
          lastFolderName: data.folderName || cfg.lastFolderName,
          lastFolderUrl: data.folderUrl || cfg.lastFolderUrl,
          lastExportWarning: '',
          lastError: ''
        });
        renderPersonalDriveStatusUi(who);
        return { ok: true, skippedEmptyOverwrite: true, data };
      }
      savePersonalDriveConfig(who, {
        lastBackupAt: data.savedAt || new Date().toISOString(),
        lastTxCount: typeof data.txCount === 'number' ? data.txCount : txCount,
        lastAccountCount: typeof data.accountCount === 'number' ? data.accountCount : 0,
        lastFolderName: data.folderName || defaultDriveFolderLabelForOwner(who),
        lastFolderUrl: data.folderUrl || cfg.lastFolderUrl || '',
        lastExportWarning: data.exportWarning || '',
        lastError: ''
      });
      renderPersonalDriveStatusUi(who);
      // 既存のUIやバックアップ速度を崩さず、裏側で御朱印データ＋未保存写真も 02_御朱印バックアップ へ同期
      syncGoshuinBackupToDrive(cfg.gasUrl).catch(() => {});
      return { ok: true, data };
    } catch (err) {
      const msg = (err && err.name === 'AbortError') ? 'タイムアウトしました（45秒）' : (err && err.message ? err.message : String(err));
      savePersonalDriveConfig(who, { lastError: msg });
      renderPersonalDriveStatusUi(who);
      return { ok: false, error: msg };
    } finally {
      personalDriveBackupInFlight = false;
      if (personalDriveBackupPending) {
        personalDriveBackupPending = false;
        setTimeout(() => {
          void runPersonalDriveBackupNow(getActiveOwnerKey(), { silent: true });
        }, 1200);
      }
    }
  }

  // =========================================================
  // 御朱印めぐり 自動Driveバックアップ（GoshuinAlbumDatabase 読取専用＋写真差分保存）
  // =========================================================
  let goshuinDriveSyncInFlight = false;
  const GOSHUIN_PHOTO_HASH_KEY = 'ashiato_goshuin_photo_hashes_v1';

  function computeGoshuinPhotoHash(dataUrl) {
    const s = String(dataUrl || '');
    if (!s) return '';
    return `${s.length}:${s.slice(0, 48)}:${s.slice(-48)}`;
  }

  function sanitizeGoshuinFilePart(raw, fallback) {
    const cleaned = String(raw || '')
      .replace(/[\\/:*?"<>|\u0000-\u001f]+/g, '_')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 48);
    return cleaned || String(fallback || '未設定');
  }

  function extractGoshuinDatePrefix(rawDate, fallbackIso) {
    const s = String(rawDate || '').trim();
    const mIso = s.match(/(\d{4})-(\d{1,2})-(\d{1,2})/);
    if (mIso) return `${mIso[1]}-${mIso[2].padStart(2, '0')}-${mIso[3].padStart(2, '0')}`;
    const mJp = s.match(/(\d{4})年(\d{1,2})月(\d{1,2})日/);
    if (mJp) return `${mJp[1]}-${mJp[2].padStart(2, '0')}-${mJp[3].padStart(2, '0')}`;
    const d = fallbackIso ? new Date(fallbackIso) : new Date();
    if (Number.isNaN(d.getTime())) return todayYmd();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  }

  function readAllGoshuinTablesReadOnly() {
    return new Promise((resolve) => {
      if (typeof indexedDB === 'undefined') { resolve(null); return; }
      const openDb = () => {
        try {
          let abortedNew = false;
          const req = indexedDB.open('GoshuinAlbumDatabase');
          req.onupgradeneeded = (ev) => {
            if (ev.oldVersion === 0) {
              abortedNew = true;
              try { req.transaction.abort(); } catch (ignore) {}
            }
          };
          req.onerror = () => resolve(null);
          req.onsuccess = () => {
            const db = req.result;
            if (abortedNew) { try { db.close(); } catch (ignore) {} resolve(null); return; }
            const storeNames = ['visits', 'books', 'favorites', 'aiRoutes'];
            const existingStores = storeNames.filter((n) => db.objectStoreNames.contains(n));
            if (existingStores.length === 0) {
              try { db.close(); } catch (ignore) {}
              resolve(null);
              return;
            }
            const out = { visits: [], books: [], favorites: [], aiRoutes: [] };
            let remaining = existingStores.length;
            try {
              const tx = db.transaction(existingStores, 'readonly');
              existingStores.forEach((name) => {
                const getAll = tx.objectStore(name).getAll();
                getAll.onsuccess = () => {
                  out[name] = Array.isArray(getAll.result) ? getAll.result : [];
                  remaining--;
                  if (remaining === 0) {
                    try { db.close(); } catch (ignore) {}
                    resolve(out);
                  }
                };
                getAll.onerror = () => {
                  remaining--;
                  if (remaining === 0) {
                    try { db.close(); } catch (ignore) {}
                    resolve(out);
                  }
                };
              });
            } catch (ignore) {
              try { db.close(); } catch (ignore2) {}
              resolve(null);
            }
          };
        } catch (ignore) {
          resolve(null);
        }
      };

      if (typeof indexedDB.databases === 'function') {
        indexedDB.databases().then((list) => {
          const exists = Array.isArray(list) && list.some((d) => d && d.name === 'GoshuinAlbumDatabase');
          if (!exists) { resolve(null); return; }
          openDb();
        }).catch(() => openDb());
      } else {
        openDb();
      }
    });
  }

  async function syncGoshuinBackupToDrive(gasUrl, opts = {}) {
    if (goshuinDriveSyncInFlight) return { ok: false, skipped: true, reason: 'in_flight' };
    goshuinDriveSyncInFlight = true;
    try {
      const tables = await readAllGoshuinTablesReadOnly();
      if (!tables) return { ok: false, skipped: true, reason: 'no_db' };
      const { payload: lightPayload, photoQueue } = buildLightGoshuinPayload(tables);
      if (lightPayload.visits.length === 0 && lightPayload.books.length === 0 && lightPayload.favorites.length === 0) {
        return { ok: true, skipped: true, reason: 'empty' };
      }

      await postPersonalDriveGas(gasUrl, {
        action: 'saveGoshuinBackup',
        payload: lightPayload
      }, 30000);

      // 2. 未保存・更新された写真を全件差分アップロード（1枚ごとにハッシュ保存し中断しても次回続きから再開）
      let savedHashes = {};
      try {
        savedHashes = JSON.parse(localStorage.getItem(GOSHUIN_PHOTO_HASH_KEY) || '{}') || {};
      } catch (ignore) {
        savedHashes = {};
      }
      const pendingItems = photoQueue
        .map((item) => ({ item, hash: computeGoshuinPhotoHash(item.dataUrl) }))
        .filter((x) => x.hash && savedHashes[x.item.key] !== x.hash);

      let uploaded = 0;
      const totalPending = pendingItems.length;
      for (const { item, hash } of pendingItems) {
        try {
          await postPersonalDriveGas(gasUrl, {
            action: 'uploadGoshuinPhoto',
            fileName: item.fileName,
            dataUrl: item.dataUrl
          }, 35000);
          savedHashes[item.key] = hash;
          uploaded++;
          try {
            localStorage.setItem(GOSHUIN_PHOTO_HASH_KEY, JSON.stringify(savedHashes));
          } catch (ignore) {}
          if (opts.showProgress && totalPending >= 3 && (uploaded === 1 || uploaded % 5 === 0 || uploaded === totalPending)) {
            showToast(`⛩️ 御朱印写真をドライブへ保存中 (${uploaded}/${totalPending})`);
          }
        } catch (ignore) {}
      }

      if (opts.showProgress && uploaded > 0) {
        showToast(`⛩️ 御朱印写真 ${uploaded}枚をドライブへバックアップ完了！`);
      }

      return { ok: true, visitCount: lightPayload.visits.length, uploadedPhotos: uploaded, totalPhotos: photoQueue.length };
    } finally {
      goshuinDriveSyncInFlight = false;
    }
  }

  function buildLightGoshuinPayload(tables) {
    const visits = Array.isArray(tables && tables.visits) ? tables.visits : [];
    const books = Array.isArray(tables && tables.books) ? tables.books : [];
    const favorites = Array.isArray(tables && tables.favorites) ? tables.favorites : [];
    const aiRoutes = Array.isArray(tables && tables.aiRoutes) ? tables.aiRoutes : [];

    const photoQueue = [];
    const usedNames = new Map();
    const makeUniqueName = (base) => {
      const cnt = (usedNames.get(base) || 0) + 1;
      usedNames.set(base, cnt);
      return cnt === 1 ? `${base}.jpg` : `${base}_${cnt}.jpg`;
    };

    const lightVisits = visits.map((v) => {
      const copy = Object.assign({}, v);
      if (v && typeof v.photoDataUrl === 'string' && v.photoDataUrl.startsWith('data:')) {
        const datePart = extractGoshuinDatePrefix(v.visitedDate, v.visitedAt || v.updatedAt);
        const spotPart = sanitizeGoshuinFilePart(v.name, v.spotId || '社寺');
        const fileName = makeUniqueName(`${datePart}_${spotPart}`);
        photoQueue.push({
          key: `visit:${v.spotId || fileName}`,
          fileName,
          dataUrl: v.photoDataUrl
        });
        copy.photoDriveFileName = fileName;
      }
      delete copy.photoDataUrl;
      return copy;
    });

    const lightBooks = books.map((b) => {
      const copy = Object.assign({}, b);
      const bookPart = sanitizeGoshuinFilePart(b && b.name, '御朱印帳');
      if (b && typeof b.coverPhoto === 'string' && b.coverPhoto.startsWith('data:')) {
        const coverName = makeUniqueName(`御朱印帳_表紙_${bookPart}`);
        photoQueue.push({
          key: `book_cover:${b.id || coverName}`,
          fileName: coverName,
          dataUrl: b.coverPhoto
        });
        copy.coverPhotoDriveFileName = coverName;
      }
      if (b && typeof b.backPhoto === 'string' && b.backPhoto.startsWith('data:')) {
        const backName = makeUniqueName(`御朱印帳_裏表紙_${bookPart}`);
        photoQueue.push({
          key: `book_back:${b.id || backName}`,
          fileName: backName,
          dataUrl: b.backPhoto
        });
        copy.backPhotoDriveFileName = backName;
      }
      delete copy.coverPhoto;
      delete copy.backPhoto;
      return copy;
    });

    return {
      payload: {
        visits: lightVisits,
        books: lightBooks,
        favorites,
        aiRoutes
      },
      photoQueue
    };
  }

  function openGoshuinDbForWrite() {
    return new Promise((resolve) => {
      if (typeof indexedDB === 'undefined') { resolve(null); return; }
      try {
        // Dexie v4 スキーマと完全互換でオープン（新端末でも安全に作成）
        const req = indexedDB.open('GoshuinAlbumDatabase', 40);
        req.onupgradeneeded = () => {
          const db = req.result;
          if (!db.objectStoreNames.contains('visits')) {
            const os = db.createObjectStore('visits', { keyPath: 'spotId' });
            ['name', 'type', 'visited', 'visitedAt', 'hasPhoto', 'updatedAt'].forEach((idx) => os.createIndex(idx, idx, { unique: false }));
          }
          if (!db.objectStoreNames.contains('aiRoutes')) {
            const os = db.createObjectStore('aiRoutes', { keyPath: 'id', autoIncrement: true });
            ['createdAt', 'areaName'].forEach((idx) => os.createIndex(idx, idx, { unique: false }));
          }
          if (!db.objectStoreNames.contains('books')) {
            const os = db.createObjectStore('books', { keyPath: 'id' });
            ['name', 'createdAt', 'updatedAt'].forEach((idx) => os.createIndex(idx, idx, { unique: false }));
          }
          if (!db.objectStoreNames.contains('favorites')) {
            const os = db.createObjectStore('favorites', { keyPath: 'spotId' });
            ['name', 'type', 'prefecture', 'createdAt', 'updatedAt'].forEach((idx) => os.createIndex(idx, idx, { unique: false }));
          }
        };
        req.onerror = () => resolve(null);
        req.onsuccess = () => resolve(req.result);
      } catch (ignore) {
        resolve(null);
      }
    });
  }

  async function restoreGoshuinBackupFromData(goshuinPayload, gasUrlForPhotos) {
    if (!goshuinPayload || typeof goshuinPayload !== 'object') return { visitCount: 0, photoCount: 0 };
    const visits = Array.isArray(goshuinPayload.visits) ? goshuinPayload.visits : [];
    const books = Array.isArray(goshuinPayload.books) ? goshuinPayload.books : [];
    const favorites = Array.isArray(goshuinPayload.favorites) ? goshuinPayload.favorites : [];
    const aiRoutes = Array.isArray(goshuinPayload.aiRoutes) ? goshuinPayload.aiRoutes : [];
    if (visits.length === 0 && books.length === 0 && favorites.length === 0 && aiRoutes.length === 0) {
      return { visitCount: 0, photoCount: 0 };
    }

    const db = await openGoshuinDbForWrite();
    if (!db) return { visitCount: 0, photoCount: 0 };

    let photoCount = 0;
    try {
      const existingTables = await readAllGoshuinTablesReadOnly().catch(() => null);
      const exVisitPhoto = new Map();
      const exBookCover = new Map();
      const exBookBack = new Map();
      if (existingTables) {
        (existingTables.visits || []).forEach((v) => { if (v && v.spotId && v.photoDataUrl) exVisitPhoto.set(v.spotId, v.photoDataUrl); });
        (existingTables.books || []).forEach((b) => {
          if (b && b.id && b.coverPhoto) exBookCover.set(b.id, b.coverPhoto);
          if (b && b.id && b.backPhoto) exBookBack.set(b.id, b.backPhoto);
        });
      }

      const hydratedVisits = [];
      for (const v of visits) {
        if (!v || !v.spotId) continue;
        const copy = Object.assign({}, v);
        if (!copy.photoDataUrl && exVisitPhoto.has(copy.spotId)) {
          copy.photoDataUrl = exVisitPhoto.get(copy.spotId);
        }
        if (!copy.photoDataUrl && copy.photoDriveFileName && gasUrlForPhotos) {
          try {
            const pRes = await postPersonalDriveGas(gasUrlForPhotos, { action: 'loadGoshuinPhoto', fileName: copy.photoDriveFileName }, 20000);
            if (pRes && pRes.found && pRes.dataUrl) {
              copy.photoDataUrl = pRes.dataUrl;
              photoCount++;
            }
          } catch (ignore) {}
        }
        copy.hasPhoto = Boolean(copy.photoDataUrl);
        hydratedVisits.push(copy);
      }

      const hydratedBooks = [];
      for (const b of books) {
        if (!b || !b.id) continue;
        const copy = Object.assign({}, b);
        if (!copy.coverPhoto && exBookCover.has(copy.id)) copy.coverPhoto = exBookCover.get(copy.id);
        if (!copy.backPhoto && exBookBack.has(copy.id)) copy.backPhoto = exBookBack.get(copy.id);
        if (!copy.coverPhoto && copy.coverPhotoDriveFileName && gasUrlForPhotos) {
          try {
            const cRes = await postPersonalDriveGas(gasUrlForPhotos, { action: 'loadGoshuinPhoto', fileName: copy.coverPhotoDriveFileName }, 20000);
            if (cRes && cRes.found && cRes.dataUrl) {
              copy.coverPhoto = cRes.dataUrl;
              photoCount++;
            }
          } catch (ignore) {}
        }
        if (!copy.backPhoto && copy.backPhotoDriveFileName && gasUrlForPhotos) {
          try {
            const bRes = await postPersonalDriveGas(gasUrlForPhotos, { action: 'loadGoshuinPhoto', fileName: copy.backPhotoDriveFileName }, 20000);
            if (bRes && bRes.found && bRes.dataUrl) {
              copy.backPhoto = bRes.dataUrl;
              photoCount++;
            }
          } catch (ignore) {}
        }
        hydratedBooks.push(copy);
      }

      await new Promise((resolve) => {
        try {
          const stores = ['visits', 'books', 'favorites', 'aiRoutes'].filter((s) => db.objectStoreNames.contains(s));
          const tx = db.transaction(stores, 'readwrite');
          if (stores.includes('visits')) {
            const os = tx.objectStore('visits');
            hydratedVisits.forEach((v) => os.put(v));
          }
          if (stores.includes('books')) {
            const os = tx.objectStore('books');
            hydratedBooks.forEach((b) => os.put(b));
          }
          if (stores.includes('favorites')) {
            const os = tx.objectStore('favorites');
            favorites.forEach((f) => { if (f && f.spotId) os.put(f); });
          }
          if (stores.includes('aiRoutes') && aiRoutes.length > 0) {
            const os = tx.objectStore('aiRoutes');
            aiRoutes.forEach((r) => { if (r && typeof r === 'object') os.put(r); });
          }
          tx.oncomplete = () => resolve(true);
          tx.onerror = () => resolve(false);
        } catch (ignore) {
          resolve(false);
        }
      });

      const gFrame = document.getElementById('hubGoshuinFrame');
      if (gFrame && gFrame.getAttribute('src')) {
        try { gFrame.contentWindow.location.reload(); } catch (ignore) {}
      }
      return { visitCount: hydratedVisits.length, photoCount };
    } finally {
      try { db.close(); } catch (ignore) {}
    }
  }

  function schedulePersonalDriveBackup(delayMs = 4000) {
    const who = getActiveOwnerKey();
    const cfg = loadPersonalDriveConfig(who);
    const eff = resolveEffectivePersonalDriveGas(cfg);
    if (!eff.url || !eff.url.startsWith('http') || cfg.autoEnabled === false) return;
    clearTimeout(personalDriveAutoTimer);
    personalDriveAutoTimer = setTimeout(() => {
      void runPersonalDriveBackupNow(who, { silent: true });
    }, delayMs);
  }

  async function applyFullAppBackupPayload(parsed, fallbackOwner) {
    if (!parsed || typeof parsed !== 'object') return [];
    const activeWho = (fallbackOwner || getActiveOwnerKey()) === 'saya' ? 'saya' : 'yuto';
    const restoredParts = [];

    if (parsed.format === 'ashiato_full_backup_v2' || parsed.format === 'ashiato_full_backup_v1') {
      const targetOwner = (parsed.owner === 'saya' || parsed.owner === 'yuto') ? parsed.owner : activeWho;

      if (parsed.hubConfig && typeof parsed.hubConfig === 'object') {
        const mergedCfg = Object.assign({}, loadHubConfig(), parsed.hubConfig, { owner: activeWho });
        syncConfigToAllProdApps(mergedCfg);
        restoredParts.push('共通＆GAS設定');
      }

      // ゆうと・さや両方の家計簿が含まれている場合はそれぞれの保存領域へ安全に復元（現在の利用者切替は維持）
      let restoredYuto = false;
      let restoredSaya = false;
      if (parsed.kakeiboYuto && Array.isArray(parsed.kakeiboYuto.accounts)) {
        await writeKakeiStoreSafely('yuto', parsed.kakeiboYuto);
        if (parsed.kakeiboSettingsYuto && typeof parsed.kakeiboSettingsYuto === 'object') {
          saveKakeiSettingsObj(parsed.kakeiboSettingsYuto, 'yuto');
        }
        restoredYuto = true;
        restoredParts.push(`家計簿(ゆうと ${Array.isArray(parsed.kakeiboYuto.transactions) ? parsed.kakeiboYuto.transactions.length : 0}件)`);
      }
      if (parsed.kakeiboSaya && Array.isArray(parsed.kakeiboSaya.accounts)) {
        await writeKakeiStoreSafely('saya', parsed.kakeiboSaya);
        if (parsed.kakeiboSettingsSaya && typeof parsed.kakeiboSettingsSaya === 'object') {
          saveKakeiSettingsObj(parsed.kakeiboSettingsSaya, 'saya');
        }
        restoredSaya = true;
        restoredParts.push(`家計簿(さや ${Array.isArray(parsed.kakeiboSaya.transactions) ? parsed.kakeiboSaya.transactions.length : 0}件)`);
      }

      // 旧v1形式（単体kakeiboStore）フォールバック
      if (!restoredYuto && !restoredSaya && parsed.kakeiboStore && Array.isArray(parsed.kakeiboStore.accounts)) {
        await writeKakeiStoreSafely(targetOwner, parsed.kakeiboStore);
        restoredParts.push(`家計簿(${targetOwner === 'saya' ? 'さや' : 'ゆうと'})`);
        if (parsed.kakeiboSettings && typeof parsed.kakeiboSettings === 'object') {
          saveKakeiSettingsObj(parsed.kakeiboSettings, targetOwner);
          restoredParts.push('予算設定');
        }
      }

      if (parsed.paircalStore && typeof parsed.paircalStore === 'object') {
        await savePaircalStore(parsed.paircalStore, { replaceAll: true });
        restoredParts.push('ペアカレ');
      }
      if (parsed.paircalMetaLs && typeof parsed.paircalMetaLs === 'object') {
        Object.entries(parsed.paircalMetaLs).forEach(([k, v]) => {
          if (typeof v === 'string') safeSetLs(k, v);
        });
      }
      if (parsed.splashMedia && typeof parsed.splashMedia === 'object') {
        await saveSplashMedia(activeWho, parsed.splashMedia.photos || [], parsed.splashMedia.message || DEFAULT_SPLASH_MSG);
        restoredParts.push('起動時写真');
      }
      if (parsed.goshuinData && typeof parsed.goshuinData === 'object') {
        const gRes = await restoreGoshuinBackupFromData(parsed.goshuinData, '');
        if (gRes.visitCount > 0) {
          restoredParts.push(`御朱印(${gRes.visitCount}件)`);
        }
      }
    } else if (parsed.app === 'goshuin-app' || (Array.isArray(parsed.visits) && !parsed.accounts)) {
      const gRes = await restoreGoshuinBackupFromData(parsed, '');
      if (gRes.visitCount > 0) {
        restoredParts.push(`御朱印(${gRes.visitCount}件)`);
      }
    } else if (Array.isArray(parsed.accounts) || (parsed.store && Array.isArray(parsed.store.accounts))) {
      const kStoreObj = Array.isArray(parsed.accounts) ? parsed : parsed.store;
      await writeKakeiStoreSafely(activeWho, kStoreObj);
      restoredParts.push(`家計簿(${activeWho === 'saya' ? 'さや' : 'ゆうと'})`);
      if (parsed.settings && typeof parsed.settings === 'object') {
        saveKakeiSettingsObj(parsed.settings, activeWho);
        restoredParts.push('予算設定');
      }
    } else if (parsed.events && (parsed.shifts || parsed.stamps || parsed.version)) {
      await savePaircalStore(parsed, { replaceAll: true });
      restoredParts.push('ペアカレ');
    }

    return restoredParts;
  }

  async function maybeAutoRecoverOrPeriodicBackup(owner) {
    const who = (owner || getActiveOwnerKey()) === 'saya' ? 'saya' : 'yuto';
    const cfg = await hydratePersonalDriveConfigFromIdb(who);
    const eff = resolveEffectivePersonalDriveGas(cfg);
    if (!eff.url || !eff.url.startsWith('http')) return;
    try {
      const localK = await readLatestKakeiStoreForOwner(who);
      const localTxCount = (localK && Array.isArray(localK.transactions)) ? localK.transactions.length : 0;
      const localP = await loadPaircalStore(false).catch(() => null);
      const localEventCount = (localP && localP.events && typeof localP.events === 'object') ? Object.keys(localP.events).length : 0;
      const localG = await readAllGoshuinTablesReadOnly().catch(() => null);
      const localGCount = (localG && Array.isArray(localG.visits)) ? localG.visits.length : 0;
      const folderTarget = normalizeFolderTargetForOwner(cfg.folderTarget, who);

      let recoveredAny = false;
      const recoveredLabels = [];

      // ① ローカル家計簿が空なら 01_ゆうと用 / 02_さや用 から自動復元
      if (localTxCount === 0) {
        const res = await postPersonalDriveGas(cfg.gasUrl, {
          action: 'loadBackup',
          owner: who,
          folderTarget
        }, 25000).catch(() => null);
        if (res && res.found && res.payload) {
          const remoteTx = (res.payload.kakeiboStore && Array.isArray(res.payload.kakeiboStore.transactions))
            ? res.payload.kakeiboStore.transactions.length
            : 0;
          if (remoteTx > 0) {
            await applyPersonalDriveBackupPayload(res.payload, who);
            recoveredAny = true;
            recoveredLabels.push(`家計簿(${remoteTx}件)`);
          }
        }
      }

      // ② ペアカレも空（または個人フォルダが空だった）場合は 03_アプリ全体のデータ保存 から自動復元
      if (localEventCount === 0 || (localTxCount === 0 && !recoveredAny)) {
        const fullRes = await postPersonalDriveGas(cfg.gasUrl, {
          action: 'loadFullBackup',
          owner: who,
          fullAppFolderTarget: DEFAULT_DRIVE_FOLDER_FULL_APP
        }, 25000).catch(() => null);
        if (fullRes && fullRes.found && fullRes.payload) {
          const fp = fullRes.payload;
          const hasK = Boolean(
            (who === 'saya' ? fp.kakeiboSaya : fp.kakeiboYuto)?.transactions?.length ||
            fp.kakeiboStore?.transactions?.length
          );
          const hasP = Boolean(fp.paircalStore && fp.paircalStore.events && Object.keys(fp.paircalStore.events).length > 0);
          if ((localTxCount === 0 && !recoveredAny && hasK) || (localEventCount === 0 && hasP)) {
            const parts = await applyFullAppBackupPayload(fp, who);
            if (parts.length > 0) {
              recoveredAny = true;
              recoveredLabels.push(...parts);
            }
          }
        }
      }

      // ③ 御朱印データが空なら 02_御朱印バックアップ（データ＋写真）から自動復元（機種変更対応）
      if (localGCount === 0) {
        const gRes = await postPersonalDriveGas(cfg.gasUrl, { action: 'loadGoshuinBackup' }, 25000).catch(() => null);
        if (gRes && gRes.found && gRes.payload) {
          const restoredG = await restoreGoshuinBackupFromData(gRes.payload, cfg.gasUrl);
          if (restoredG.visitCount > 0) {
            recoveredAny = true;
            recoveredLabels.push(`御朱印(${restoredG.visitCount}件・写真${restoredG.photoCount}枚)`);
          }
        }
      }

      if (recoveredAny) {
        paircalStoreCacheAt = 0;
        reloadLoadedFrames();
        await refreshHomeDashboard(true, true);
        showToast(`☁️ Googleドライブから自動復元しました：${[...new Set(recoveredLabels)].join('・')}`);
        return;
      }

      // 普段の起動ではドライブを読まず、12時間以上バックアップが空いていれば裏で1回だけ保存
      if (cfg.autoEnabled !== false && localTxCount > 0) {
        const lastMs = Date.parse(cfg.lastBackupAt || '') || 0;
        if (!lastMs || (Date.now() - lastMs) > 12 * 3600 * 1000) {
          void runPersonalDriveBackupNow(who, { silent: true });
        }
      }
    } catch (ignore) {}
  }

  async function writeKakeiStoreSafely(ownerKey, storeObj) {
    const who = ownerKey === 'saya' ? 'saya' : 'yuto';
    const stamped = Object.assign({}, storeObj, { _savedAt: Date.now() });
    const okIdb = await writeIdbKey('KakeiFlowBackupDB', 'kv', kakeiboIdbKeyForOwner(who), stamped);
    const lsKey = kakeiboLsKeyForOwner(who);
    try {
      localStorage.setItem(lsKey, JSON.stringify(stamped));
    } catch (ignore) {
      // IDBへは保存済み。既存LSは削除せず維持（起動時は新しい方を安全採用）
    }
    return okIdb;
  }

  async function fetchWithTimeout(url, options = {}, timeoutMs = 25000) {
    const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const timer = controller ? setTimeout(() => controller.abort(), timeoutMs) : null;
    try {
      const opts = controller ? Object.assign({}, options, { signal: controller.signal }) : options;
      const res = await fetch(url, opts);
      if (!res.ok) {
        throw new Error(`通信エラー (${res.status})`);
      }
      return res;
    } catch (err) {
      if (err && err.name === 'AbortError') {
        throw new Error(`通信がタイムアウトしました（${Math.round(timeoutMs / 1000)}秒）`);
      }
      throw err;
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  /**
   * 買い物項目追加（ホーム／レシピ／チラシ）→ 裏でGoogle ToDo（買い物リスト）にも即時追加（#5修正）
   */
  async function syncAddedShoppingItemToGas(rawTitle) {
    const clean = String(rawTitle || '').replace(/^(?:🛒|🛍️?)\s*/, '').trim();
    if (!clean) return;
    const cur = loadHubConfig();
    if (!cur.gasUrl) return;
    try {
      await fetchWithTimeout(cur.gasUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'text/plain;charset=utf-8' },
        body: JSON.stringify({
          action: 'addTask',
          passcode: cur.passcode,
          title: clean,
          notes: 'あしあとから追加'
        })
      }, 20000);
    } catch (ignore) {}
  }

  /**
   * 買い物タスク完了（ホーム買い物タブ／ペアカレ内どちらでも）→ 冷蔵庫在庫へ即時自動反映
   */
  async function syncCompletedShoppingItemToFridge(rawTitle, taskId, listId) {
    const clean = String(rawTitle || '').replace(/^(?:🛒|🛍️?)\s*/, '').trim();
    if (!clean) return;
    const cur = loadHubConfig();
    if (!cur.gasUrl) return;
    try {
      const res = await fetchWithTimeout(cur.gasUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'text/plain;charset=utf-8' },
        body: JSON.stringify({
          action: 'syncShoppingTaskCompleted',
          passcode: cur.passcode,
          title: clean,
          taskId: taskId || '',
          listId: listId || ''
        })
      }, 25000);
      const data = await res.json();
      if (data && data.status === 'ok' && data.result && data.result.synced && data.result.item) {
        const it = data.result.item;
        const isNewLabel = data.result.autoCreated ? '・新規登録' : '';
        scheduleReloadFrame('recipe');
        refreshGasSummaryCards(cur, true);
        showToast(
          `🥬 冷蔵庫に「${it.name}」を入れました（${it.category}${isNewLabel}）`,
          async () => {
            try {
              await fetchWithTimeout(cur.gasUrl, {
                method: 'POST',
                headers: { 'Content-Type': 'text/plain;charset=utf-8' },
                body: JSON.stringify({
                  action: 'setStock',
                  passcode: cur.passcode,
                  ingredientId: it.id,
                  status: 'なし',
                  addToTask: false
                })
              }, 20000);
              reloadFrame('recipe');
              refreshGasSummaryCards(cur, true);
              showToast(`↩️ 冷蔵庫の「${it.name}」を取り消しました`);
            } catch (e) {
              showToast('取り消しに失敗しました。冷蔵庫タブから変更してください');
            }
          }
        );
      }
    } catch (ignore) {}
  }

  // 遅延読み込みiframeへの確実なメッセージ配送キュー
  const frameReady = { paircal: false, receipt: false, kakeibo: false, recipe: false };
  const pendingFrameMessages = { paircal: [], receipt: [], kakeibo: [], recipe: [] };

  // ペアカレStoreキャッシュ & 起動時写真エディタの編集中リスト
  let paircalStoreCache = null;
  let activeHubConfigCache = null;
  let editingSplashPhotos = [];
  let splashPhotosTouched = false;

  const FAB_ICONS = {
    camera: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M23 19a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4l2-3h6l2 3h4a2 2 0 0 1 2 2z"/><circle cx="12" cy="13" r="4"/></svg>',
    calPlus: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="4" width="18" height="18" rx="3"/><line x1="16" y1="2" x2="16" y2="6"/><line x1="8" y1="2" x2="8" y2="6"/><line x1="3" y1="10" x2="21" y2="10"/><line x1="12" y1="13" x2="12" y2="19"/><line x1="9" y1="16" x2="15" y2="16"/></svg>',
    plus: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/></svg>'
  };

  function safeSetLs(key, val) {
    try {
      localStorage.setItem(key, val);
      return true;
    } catch (e) {
      // localStorage 5MB上限到達時：再取得可能なキャッシュと旧テストキーのみ整理（本番家計簿データは絶対に消さない！）
      try {
        [
          'oishikattaFridge.cache.v1',
          'TEST_oishikattaFridge.cache.v1',
          'TEST_kakeiflow_store_data_permanent_yuto',
          'TEST_kakeiflow_store_data_permanent_saya'
        ].forEach((k) => {
          if (k !== key) {
            try { localStorage.removeItem(k); } catch (ignore) {}
          }
        });
        localStorage.setItem(key, val);
        return true;
      } catch (e2) {
        return false;
      }
    }
  }

  function readIdbKey(dbName, storeName, key) {
    return new Promise((resolve) => {
      if (typeof indexedDB === 'undefined') { resolve(null); return; }
      try {
        const req = indexedDB.open(dbName, 1);
        req.onupgradeneeded = () => {
          const db = req.result;
          if (!db.objectStoreNames.contains(storeName)) db.createObjectStore(storeName);
        };
        req.onerror = () => resolve(null);
        req.onsuccess = () => {
          const db = req.result;
          try {
            if (!db.objectStoreNames.contains(storeName)) {
              db.close();
              resolve(null);
              return;
            }
            const tx = db.transaction(storeName, 'readonly');
            const getReq = tx.objectStore(storeName).get(key);
            getReq.onsuccess = () => {
              const val = getReq.result ?? null;
              try { db.close(); } catch (ignore) {}
              resolve(val);
            };
            getReq.onerror = () => {
              try { db.close(); } catch (ignore) {}
              resolve(null);
            };
          } catch (ignore) {
            try { db.close(); } catch (e2) {}
            resolve(null);
          }
        };
      } catch (ignore) {
        resolve(null);
      }
    });
  }

  function writeIdbKey(dbName, storeName, key, value) {
    return new Promise((resolve) => {
      if (typeof indexedDB === 'undefined') { resolve(false); return; }
      try {
        const req = indexedDB.open(dbName, 1);
        req.onupgradeneeded = () => {
          const db = req.result;
          if (!db.objectStoreNames.contains(storeName)) db.createObjectStore(storeName);
        };
        req.onerror = () => resolve(false);
        req.onsuccess = () => {
          const db = req.result;
          try {
            const tx = db.transaction(storeName, 'readwrite');
            tx.objectStore(storeName).put(value, key);
            tx.oncomplete = () => { try { db.close(); } catch (ignore) {} resolve(true); };
            tx.onerror = () => { try { db.close(); } catch (ignore) {} resolve(false); };
          } catch (ignore) {
            try { db.close(); } catch (e2) {}
            resolve(false);
          }
        };
      } catch (ignore) {
        resolve(false);
      }
    });
  }

  function defaultSplashPrefs() {
    return {
      splashEnabled: true,
      splashShowToday: true,
      splashDurationMs: 2500,
      splashMessage: DEFAULT_SPLASH_MSG
    };
  }

  function readLegacyRecipeCredentials() {
    try {
      const raw = localStorage.getItem('oishikattaFridge.settings.v1');
      if (raw) {
        const p = JSON.parse(raw);
        return {
          gasUrl: p && p.apiUrl ? String(p.apiUrl).trim() : '',
          passcode: p && p.passcode ? String(p.passcode).trim() : ''
        };
      }
    } catch (ignore) {}
    return { gasUrl: '', passcode: '' };
  }

  function loadHubConfig() {
    if (activeHubConfigCache && typeof activeHubConfigCache === 'object') {
      return Object.assign({}, activeHubConfigCache);
    }
    const legacyCreds = readLegacyRecipeCredentials();
    const defaults = {
      owner: 'yuto',
      gasUrl: legacyCreds.gasUrl || DEFAULT_PROD_GAS_URL,
      passcode: legacyCreds.passcode || DEFAULT_PROD_PASS,
      theme: 'emerald',
      splashProfiles: {
        yuto: defaultSplashPrefs(),
        saya: defaultSplashPrefs()
      }
    };
    try {
      const raw = localStorage.getItem(HUB_CFG_KEY);
      if (raw) {
        const p = JSON.parse(raw);
        const owner = p.owner === 'saya' ? 'saya' : 'yuto';
        const legacyPrefs = {
          splashEnabled: p.splashEnabled !== false,
          splashShowToday: p.splashShowToday !== false,
          splashDurationMs: typeof p.splashDurationMs === 'number' ? p.splashDurationMs : 2500,
          splashMessage: typeof p.splashMessage === 'string' && p.splashMessage.trim() ? p.splashMessage.trim() : DEFAULT_SPLASH_MSG
        };
        const rawProfiles = (p.splashProfiles && typeof p.splashProfiles === 'object') ? p.splashProfiles : {};
        const normalizeProfile = (src, fallback) => ({
          splashEnabled: src && typeof src.splashEnabled === 'boolean' ? src.splashEnabled : fallback.splashEnabled,
          splashShowToday: src && typeof src.splashShowToday === 'boolean' ? src.splashShowToday : fallback.splashShowToday,
          splashDurationMs: src && typeof src.splashDurationMs === 'number' ? src.splashDurationMs : fallback.splashDurationMs,
          splashMessage: (src && typeof src.splashMessage === 'string' && src.splashMessage.trim()) ? src.splashMessage.trim() : fallback.splashMessage
        });
        const splashProfiles = {
          yuto: normalizeProfile(rawProfiles.yuto, owner === 'yuto' ? legacyPrefs : defaultSplashPrefs()),
          saya: normalizeProfile(rawProfiles.saya, owner === 'saya' ? legacyPrefs : defaultSplashPrefs())
        };
        const activeSp = splashProfiles[owner];
        const rawPass = String(p.passcode || defaults.passcode).trim();
        const normalizedPass = (!rawPass || rawPass === 'fridge2026' || rawPass === 'ゆうとさや') ? DEFAULT_PROD_PASS : rawPass;
        activeHubConfigCache = {
          owner,
          gasUrl: String(p.gasUrl || defaults.gasUrl).trim(),
          passcode: normalizedPass,
          theme: ['emerald', 'indigo', 'rose', 'amber'].includes(p.theme) ? p.theme : defaults.theme,
          splashEnabled: activeSp.splashEnabled,
          splashShowToday: activeSp.splashShowToday,
          splashDurationMs: activeSp.splashDurationMs,
          splashMessage: activeSp.splashMessage,
          splashProfiles
        };
        return Object.assign({}, activeHubConfigCache);
      }
    } catch (ignore) {}
    return Object.assign({}, defaults, defaultSplashPrefs());
  }

  async function hydrateHubConfigFromIdb() {
    try {
      const idbCfg = await readIdbKey('HubLocalDB', 'kv', HUB_CFG_KEY);
      if (idbCfg && typeof idbCfg === 'object' && (idbCfg.owner === 'yuto' || idbCfg.owner === 'saya')) {
        // 正規化（旧パスコード移行・splashProfiles補完）を必ず通す
        activeHubConfigCache = null;
        safeSetLs(HUB_CFG_KEY, JSON.stringify(idbCfg));
        loadHubConfig();
        return true;
      }
    } catch (ignore) {}
    return Boolean(localStorage.getItem(HUB_CFG_KEY));
  }

  function getSplashPrefsForOwner(cfg, ownerKey) {
    const k = ownerKey === 'saya' ? 'saya' : 'yuto';
    return (cfg && cfg.splashProfiles && cfg.splashProfiles[k]) ? cfg.splashProfiles[k] : defaultSplashPrefs();
  }

  function getActivePartnerId(cfg) {
    return (cfg && cfg.owner === 'saya') ? 'partnerB' : 'partnerA';
  }

  function applyHubTheme(themeName) {
    const t = ['emerald', 'indigo', 'rose', 'amber'].includes(themeName) ? themeName : 'emerald';
    document.documentElement.setAttribute('data-theme', t);
  }

  function loadKakeiSettingsObj(ownerOverride) {
    const who = ownerOverride ? (ownerOverride === 'saya' ? 'saya' : 'yuto') : getActiveOwnerKey();
    try {
      const raw = localStorage.getItem(kakeiboSettingsKeyForOwner(who));
      if (raw) return JSON.parse(decodeURIComponent(atob(raw)));
    } catch (ignore) {}
    return {};
  }

  function saveKakeiSettingsObj(kSettings, ownerOverride) {
    const who = ownerOverride ? (ownerOverride === 'saya' ? 'saya' : 'yuto') : getActiveOwnerKey();
    try {
      const enc = btoa(encodeURIComponent(JSON.stringify(kSettings)));
      safeSetLs(kakeiboSettingsKeyForOwner(who), enc);
      return true;
    } catch (ignore) {
      return false;
    }
  }

  /**
   * 初回起動（または手動実行）：旧単独版KakeiFlowの本番データ＆設定を選択された利用者専用領域へ安全引継ぎ
   */
  async function migrateLegacyProdKakeiboForOwner(ownerKey, forceManual = false) {
    const who = ownerKey === 'saya' ? 'saya' : 'yuto';
    const alreadyMigratedFor = localStorage.getItem(LEGACY_MIGRATION_FLAG);
    if (!forceManual && alreadyMigratedFor) return { migratedStore: false, migratedSettings: false };

    let migratedStore = false;
    let migratedSettings = false;

    const existingOwnIdb = await readIdbKey('KakeiFlowBackupDB', 'kv', kakeiboIdbKeyForOwner(who));
    const existingOwnLs = localStorage.getItem(kakeiboLsKeyForOwner(who));
    if (forceManual || (!existingOwnIdb && !existingOwnLs)) {
      let legacyStore = await readIdbKey('KakeiFlowBackupDB', 'kv', 'latest_store');
      if (!legacyStore || !Array.isArray(legacyStore.accounts)) {
        for (const k of ['kakeiflow_store_data_permanent', 'kakeiflow_store_data_v6']) {
          try {
            const raw = localStorage.getItem(k);
            if (raw) {
              const parsed = JSON.parse(raw);
              if (parsed && Array.isArray(parsed.accounts)) {
                legacyStore = parsed;
                break;
              }
            }
          } catch (ignore) {}
        }
      }
      if (legacyStore && Array.isArray(legacyStore.accounts)) {
        await writeKakeiStoreSafely(who, legacyStore);
        migratedStore = true;
      }
    }

    if (forceManual || !localStorage.getItem(kakeiboSettingsKeyForOwner(who))) {
      for (const sk of ['kakeiflow_secure_settings_permanent', 'kakeiflow_secure_settings_v6']) {
        try {
          const raw = localStorage.getItem(sk);
          if (raw) {
            const parsed = JSON.parse(decodeURIComponent(atob(raw)));
            if (parsed && typeof parsed === 'object') {
              saveKakeiSettingsObj(parsed, who);
              migratedSettings = true;
              break;
            }
          }
        } catch (ignore) {}
      }
    }

    if (!alreadyMigratedFor) safeSetLs(LEGACY_MIGRATION_FLAG, who);
    return { migratedStore, migratedSettings };
  }

  function syncConfigToAllProdApps(cfg) {
    activeHubConfigCache = Object.assign({}, cfg);
    safeSetLs(HUB_CFG_KEY, JSON.stringify(cfg));
    void writeIdbKey('HubLocalDB', 'kv', HUB_CFG_KEY, activeHubConfigCache);
    applyHubTheme(cfg.theme);

    safeSetLs('receipt_hub_v1_config', JSON.stringify({
      owner: cfg.owner,
      apiUrl: cfg.gasUrl,
      passcode: cfg.passcode
    }));

    safeSetLs('oishikattaFridge.settings.v1', JSON.stringify({
      apiUrl: cfg.gasUrl,
      passcode: cfg.passcode
    }));

    // ペアカレのアクティブパートナーも利用者に同期
    safeSetLs('futarical_active_partner_v1', getActivePartnerId(cfg));

    // アプリ全体のパスワード1本化：あしあと共通パスコード（yutosaya）でペアカレ側の別合言葉入力を不要化
    if (!localStorage.getItem('futarical_shared_keyword_v1')) {
      safeSetLs('futarical_shared_keyword_v1', 'yutosaya');
    }
    try { localStorage.removeItem('futarical_pass_hash_v1'); } catch (ignore) {}
    try {
      const rawPcSync = localStorage.getItem('futarical_sync_config_v1');
      if (rawPcSync) {
        const sc = JSON.parse(rawPcSync);
        if (sc && sc.enabled === false) {
          sc.enabled = true;
          safeSetLs('futarical_sync_config_v1', JSON.stringify(sc));
        }
      }
    } catch (ignore) {}

    const kSettings = loadKakeiSettingsObj(cfg.owner);
    kSettings.receiptHubGasUrl = cfg.gasUrl;
    kSettings.receiptHubPasscode = cfg.passcode;
    kSettings.receiptHubOwner = cfg.owner;
    saveKakeiSettingsObj(kSettings, cfg.owner);
  }

  let confirmResolveFn = null;
  function showHubConfirm(message, okLabel = '削除する') {
    const bg = document.getElementById('hubConfirmModal');
    const msgEl = document.getElementById('hubConfirmMsg');
    const okBtn = document.getElementById('hubConfirmOkBtn');
    const cancelBtn = document.getElementById('hubConfirmCancelBtn');
    if (!bg || !msgEl || !okBtn || !cancelBtn) {
      return Promise.resolve(window.confirm(message));
    }
    if (confirmResolveFn) {
      try { confirmResolveFn(false); } catch (ignore) {}
      confirmResolveFn = null;
    }
    msgEl.textContent = message;
    okBtn.textContent = okLabel;
    bg.hidden = false;
    return new Promise((resolve) => {
      confirmResolveFn = resolve;
      const cleanup = (result) => {
        bg.hidden = true;
        okBtn.onclick = null;
        cancelBtn.onclick = null;
        bg.onclick = null;
        const fn = confirmResolveFn;
        confirmResolveFn = null;
        if (fn) fn(result);
      };
      okBtn.onclick = () => cleanup(true);
      cancelBtn.onclick = () => cleanup(false);
      bg.onclick = (e) => { if (e.target === bg) cleanup(false); };
    });
  }

  let toastTimer = null;
  function showToast(msg, undoFn) {
    const el = document.getElementById('hubToast');
    if (!el) return;
    el.innerHTML = '';
    const textSpan = document.createElement('span');
    textSpan.textContent = msg;
    el.appendChild(textSpan);
    if (typeof undoFn === 'function') {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'hub-toast-undo';
      btn.textContent = '取消';
      btn.addEventListener('click', () => {
        el.hidden = true;
        clearTimeout(toastTimer);
        void undoFn();
      });
      el.appendChild(btn);
    }
    el.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { el.hidden = true; }, typeof undoFn === 'function' ? 5200 : 3400);
  }

  function escapeHtml(s) {
    return String(s || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function normalizeItemKey(s) {
    return String(s || '')
      .normalize('NFKC')
      .replace(/[\u{1F300}-\u{1FAFF}\u2600-\u27BF\uFE0F]/gu, '')
      .replace(/^[【\[]?(?:買い物|買うもの)[】\]]?\s*/g, '')
      .replace(/\s*[(\[（【][^)\]）】]*[)\]）】]\s*$/g, '')
      .replace(/(?:\s+|×|x|X)*(?:\d+(?:\.\d+)?|[一二三四五六七八九十]+)\s*(?:個|本|袋|箱|パック|玉|束|枚|組|セット|缶|瓶|丁|切れ|ロール|足|冊|尾|匹|株|房|kg|g|ml|mL|L|リットル)$/i, '')
      .replace(/\s*(?:詰め替え(?:用)?|詰替(?:用)?|つめかえ(?:用)?|大容量|特大|徳用)$/, '')
      .replace(/[\u30a1-\u30f6]/g, (ch) => String.fromCharCode(ch.charCodeAt(0) - 96))
      .replace(/[\s・,、。]+/g, '')
      .trim()
      .toLowerCase();
  }

  function todayYmd() {
    const d = new Date();
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    return `${y}-${m}-${day}`;
  }

  function formatJapaneseToday() {
    const d = new Date();
    const w = ['日', '月', '火', '水', '木', '金', '土'][d.getDay()];
    return `${d.getMonth() + 1}月${d.getDate()}日（${w}）`;
  }

  function updateGreeting(cfg) {
    const h = new Date().getHours();
    const greet = h < 11 ? 'おはようございます' : (h < 18 ? 'こんにちは' : 'こんばんは');
    const gEl = document.getElementById('homeGreeting');
    const uEl = document.getElementById('homeUserName');
    const who = cfg.owner === 'saya' ? 'さや' : 'ゆうと';
    if (gEl) gEl.textContent = greet;
    if (uEl) uEl.textContent = who + ' 👋';
    const taskHead = document.getElementById('homeTaskHeading');
    if (taskHead) taskHead.textContent = `✅ ${who}のタスク`;
  }

  // =========================================================
  // ペアカレ準拠：個人タスク非共有・買い物共有の可視性判定（Qn / Ps 再実装）
  // =========================================================
  function isShoppingEvent(ev) {
    if (!ev) return false;
    return !!(
      ev.isShoppingItem ||
      ev.taskCategory === 'shopping' ||
      (ev.isTask && /(?:🛒|🛍️?)/.test(String(ev.title || '')))
    );
  }

  function getPrivateOwner(ev) {
    if (!ev) return null;
    if (ev.privateFor === 'partnerA' || ev.privateFor === 'partnerB') return ev.privateFor;
    // 買い物系タスクは常にふたり共有（お互いに表示）
    if (isShoppingEvent(ev)) return null;
    // それ以外のタスク（Google ToDo由来を含む個人タスク）は必ず登録者/対象者のみに表示
    if (ev.isTask) {
      const idStr = String(ev.id || '');
      if (idStr.startsWith('gtask_partnerB_')) return 'partnerB';
      if (idStr.startsWith('gtask_partnerA_')) return 'partnerA';
      if (ev.categoryId === 'partnerA' || ev.notifyTarget === 'partnerA') return 'partnerA';
      if (ev.categoryId === 'partnerB' || ev.notifyTarget === 'partnerB') return 'partnerB';
      return ev.createdBy === 'partnerB' ? 'partnerB' : 'partnerA';
    }
    return null;
  }

  function isEventVisibleToPartner(ev, myPartnerId) {
    const owner = getPrivateOwner(ev);
    return !owner || owner === myPartnerId;
  }

  // =========================================================
  // ペアカレStore 読込・保存ヘルパー（速-3：起動時の2重IDB読込を統合）
  // =========================================================
  async function loadPaircalStore(force = false) {
    const now = Date.now();
    if (!force && paircalStoreCache && (now - paircalStoreCacheAt) < 1500) {
      return paircalStoreCache;
    }
    if (!force && paircalStoreInFlight) {
      return paircalStoreInFlight;
    }
    paircalStoreInFlight = (async () => {
      let pStore = await readIdbKey('FutariCalDB', 'keyval', 'futarical_store_v1');
      if (!pStore || typeof pStore !== 'object') {
        try {
          const raw = localStorage.getItem('futarical_store_v1');
          if (raw) pStore = JSON.parse(raw);
        } catch (ignore) {}
      }
      paircalStoreCache = (pStore && typeof pStore === 'object') ? pStore : null;
      paircalStoreCacheAt = Date.now();
      paircalStoreInFlight = null;
      return paircalStoreCache;
    })();
    return paircalStoreInFlight;
  }

  function mergeRecordByUpdatedAt(baseMap, incomingMap) {
    const out = Object.assign({}, baseMap || {});
    Object.entries(incomingMap || {}).forEach(([k, inc]) => {
      if (!inc || typeof inc !== 'object') return;
      const cur = out[k];
      if (!cur || typeof cur !== 'object') {
        out[k] = inc;
        return;
      }
      const curMs = Date.parse(cur.updatedAt || cur.deletedAt || cur.createdAt || '') || 0;
      const incMs = Date.parse(inc.updatedAt || inc.deletedAt || inc.createdAt || '') || 0;
      const winner = incMs >= curMs ? inc : cur;
      const loser = incMs >= curMs ? cur : inc;
      const clearedTaskIds = winner.googleTaskSynced === true && !winner.googleTaskId && (!winner.googleTaskIds || Object.keys(winner.googleTaskIds).length === 0);
      const clearedEventIds = winner.googleCalSynced === true && !winner.googleEventId && (!winner.googleEventIds || Object.keys(winner.googleEventIds).length === 0);
      const mergedTaskIds = clearedTaskIds
        ? undefined
        : Object.assign({}, loser.googleTaskIds || {}, winner.googleTaskIds || {});
      const mergedTaskListIds = clearedTaskIds
        ? undefined
        : Object.assign({}, loser.googleTaskListIds || {}, winner.googleTaskListIds || {});
      const mergedEventIds = clearedEventIds
        ? undefined
        : Object.assign({}, loser.googleEventIds || {}, winner.googleEventIds || {});
      const nextRec = Object.assign({}, winner);
      if (mergedTaskIds && Object.keys(mergedTaskIds).length > 0) {
        nextRec.googleTaskIds = mergedTaskIds;
        if (!nextRec.googleTaskId) nextRec.googleTaskId = mergedTaskIds.partnerA || mergedTaskIds.partnerB || loser.googleTaskId;
      } else if (!clearedTaskIds && !nextRec.googleTaskId && loser.googleTaskId) {
        nextRec.googleTaskId = loser.googleTaskId;
      }
      if (mergedTaskListIds && Object.keys(mergedTaskListIds).length > 0) {
        nextRec.googleTaskListIds = mergedTaskListIds;
        if (!nextRec.googleTaskListId) nextRec.googleTaskListId = mergedTaskListIds.partnerA || mergedTaskListIds.partnerB || loser.googleTaskListId;
      } else if (!clearedTaskIds && !nextRec.googleTaskListId && loser.googleTaskListId) {
        nextRec.googleTaskListId = loser.googleTaskListId;
      }
      if (mergedEventIds && Object.keys(mergedEventIds).length > 0) {
        nextRec.googleEventIds = mergedEventIds;
        if (!nextRec.googleEventId && loser.googleEventId) nextRec.googleEventId = loser.googleEventId;
      } else if (!clearedEventIds && !nextRec.googleEventId && loser.googleEventId) {
        nextRec.googleEventId = loser.googleEventId;
      }
      out[k] = nextRec;
    });
    return out;
  }

  async function savePaircalStore(nextStore, opts = {}) {
    let storeToWrite = nextStore;
    if (!opts || !opts.replaceAll) {
      // ペアカレ側の最新シフト・スタンプ等をホーム側の古いキャッシュで絶対に上書きしない安全マージ
      let latest = null;
      try {
        latest = await readIdbKey('FutariCalDB', 'keyval', 'futarical_store_v1');
      } catch (ignore) {}
      if (latest && typeof latest === 'object') {
        const mergedCats = (Array.isArray(nextStore.categories) && nextStore.categories.length >= (Array.isArray(latest.categories) ? latest.categories.length : 0))
          ? nextStore.categories
          : latest.categories;
        const mergedStamps = (Array.isArray(latest.stamps) && latest.stamps.length > 0 && (!Array.isArray(nextStore.stamps) || nextStore.stamps.length <= latest.stamps.length))
          ? latest.stamps
          : (nextStore.stamps || latest.stamps || []);
        const latestMeta = (latest.metadata && typeof latest.metadata === 'object') ? latest.metadata : {};
        const nextMeta = (nextStore.metadata && typeof nextStore.metadata === 'object') ? nextStore.metadata : {};
        const latestGcalMs = Date.parse(latestMeta.googleCalendarSyncConfig?.updatedAt || '') || 0;
        const nextGcalMs = Date.parse(nextMeta.googleCalendarSyncConfig?.updatedAt || '') || 0;
        const mergedMeta = Object.assign({}, latestMeta, {
          ...(nextGcalMs >= latestGcalMs && nextMeta.googleCalendarSyncConfig
            ? { googleCalendarSyncConfig: nextMeta.googleCalendarSyncConfig }
            : {})
        });
        storeToWrite = Object.assign({}, latest, nextStore, {
          metadata: mergedMeta,
          shifts: mergeRecordByUpdatedAt(latest.shifts, nextStore.shifts),
          events: mergeRecordByUpdatedAt(latest.events, nextStore.events),
          daySupports: Object.assign({}, latest.daySupports || {}, nextStore.daySupports || {}),
          stamps: mergedStamps,
          categories: mergedCats,
          updatedAt: new Date().toISOString()
        });
      }
    }
    paircalStoreCache = storeToWrite;
    paircalStoreCacheAt = Date.now();
    await writeIdbKey('FutariCalDB', 'keyval', 'futarical_store_v1', storeToWrite);
    try {
      const light = Object.assign({}, storeToWrite);
      if (light.metadata && light.metadata.welcomeImageConfig) {
        light.metadata = Object.assign({}, light.metadata, {
          welcomeImageConfig: Object.assign({}, light.metadata.welcomeImageConfig, { dataUrl: '', photos: [] })
        });
      }
      safeSetLs('futarical_store_v1', JSON.stringify(light));
    } catch (ignore) {}
  }

  function extractTodayScheduleData(pStore, myPartnerId) {
    const out = { shifts: [], events: [], myOpenTasks: [], myDoneTasks: [], shoppingActive: [], shoppingDone: [] };
    if (!pStore || typeof pStore !== 'object') return out;
    const today = todayYmd();
    const partners = (pStore.metadata && pStore.metadata.partners) || {};
    const nameA = (partners.partnerA && partners.partnerA.name) || 'ゆうと';
    const nameB = (partners.partnerB && partners.partnerB.name) || 'さや';
    const stampsById = {};
    (pStore.stamps || []).forEach((st) => { if (st && st.id) stampsById[st.id] = st; });

    const shiftList = Object.values(pStore.shifts || {}).filter((s) => s && !s.deletedAt && s.date === today);
    ['partnerA', 'partnerB'].forEach((pid) => {
      const sh = shiftList.find((s) => s.partnerId === pid);
      const who = pid === 'partnerA' ? nameA : nameB;
      if (sh) {
        const st = stampsById[sh.stampId];
        const label = sh.customLabel || (st && st.label) || '予定あり';
        const timeStr = (sh.startTime && sh.endTime)
          ? ` ${sh.startTime}-${sh.endTime}`
          : ((st && st.startTime && st.endTime) ? ` ${st.startTime}-${st.endTime}` : '');
        out.shifts.push({ pid, who, text: `${who}：${label}${timeStr}` });
      }
    });

    const allEvents = Object.values(pStore.events || {}).filter((e) => e && !e.deletedAt);

    // 今日の予定（個人非共有予定は自分の分だけ）
    out.events = allEvents
      .filter((e) => {
        if (e.isTask || isShoppingEvent(e)) return false;
        if (!isEventVisibleToPartner(e, myPartnerId)) return false;
        const end = (e.endDate && e.endDate >= e.date) ? e.endDate : e.date;
        return e.date <= today && end >= today;
      })
      .sort((a, b) => (a.startTime || '').localeCompare(b.startTime || ''));

    // 個人タスク（お互いに非表示：myPartnerIdのものだけ！）
    const myTasks = allEvents.filter((e) => e.isTask && !isShoppingEvent(e) && isEventVisibleToPartner(e, myPartnerId));
    out.myOpenTasks = myTasks
      .filter((e) => !e.isCompleted)
      .sort((a, b) => String(a.date || '9999-99-99').localeCompare(String(b.date || '9999-99-99')));
    out.myDoneTasks = myTasks
      .filter((e) => !!e.isCompleted)
      .sort((a, b) => String(b.updatedAt || '').localeCompare(String(a.updatedAt || '')));

    // 買い物リスト（ペアカレに一本化・ふたり共有）
    const seenShop = new Set();
    const seenShopDone = new Set();
    allEvents
      .filter((e) => isShoppingEvent(e))
      .sort((a, b) => String(b.updatedAt || b.createdAt || '').localeCompare(String(a.updatedAt || a.createdAt || '')))
      .forEach((ev) => {
        const cleanTitle = String(ev.title || '').replace(/^(?:🛒|🛍️?)\s*/, '').trim();
        if (!cleanTitle) return;
        const entry = {
          id: String(ev.id || ''),
          title: cleanTitle,
          completed: !!ev.isCompleted,
          createdBy: ev.createdBy === 'partnerB' ? nameB : nameA,
          date: ev.shoppingHasDate && ev.date ? ev.date : '',
          place: String(ev.shoppingPlace || '').trim(),
          memo: String(ev.memo || '').replace(/\n?\[PAIRCAL_SHOPPING:[^\]]*\]/g, '').replace(/(?:^|\s)📍\s*[^\s]+/g, '').trim()
        };
        const key = normalizeItemKey(cleanTitle);
        if (entry.completed) {
          if (!key || !seenShopDone.has(key)) {
            if (key) seenShopDone.add(key);
            out.shoppingDone.push(entry);
          }
        } else {
          if (!key || !seenShop.has(key)) {
            if (key) seenShop.add(key);
            out.shoppingActive.push(entry);
          }
        }
      });

    return out;
  }

  // =========================================================
  // 起動時スプラッシュ写真＆コメント設定（設定から直接編集可能）
  // =========================================================
  function extractPhotoArray(cfg) {
    if (!cfg || typeof cfg !== 'object') return [];
    const list = [];
    if (Array.isArray(cfg.photos)) {
      cfg.photos.forEach((p) => {
        const u = typeof p === 'string' ? p : (p && (p.dataUrl || p.url)) || '';
        if (u) list.push(u);
      });
    }
    if (list.length === 0 && typeof cfg.dataUrl === 'string' && cfg.dataUrl) {
      list.push(cfg.dataUrl);
    }
    return list;
  }

  async function loadEffectiveSplashMedia(ownerKey) {
    const who = ownerKey === 'saya' ? 'saya' : 'yuto';
    const idbKey = 'splash_profile_' + who;
    const lsKey = 'ashiato_splash_profile_' + who + '_v1';

    // 1. 家計簿と同様に完全独立した端末ローカルDB（HubLocalDB）から対象ユーザー専用設定を読む
    let localCfg = null;
    try {
      localCfg = await readIdbKey('HubLocalDB', 'kv', idbKey);
    } catch (ignore) {}
    if (!localCfg) {
      try {
        const raw = localStorage.getItem(lsKey);
        if (raw) localCfg = JSON.parse(raw);
      } catch (ignore) {}
    }

    if (localCfg && typeof localCfg === 'object') {
      return {
        photos: extractPhotoArray(localCfg),
        message: typeof localCfg.message === 'string' ? localCfg.message : ''
      };
    }

    // 2. 初回未設定時のみ、既存のペアカレ写真を読取専用フォールバックとして参照
    let prodCfg = null;
    try {
      prodCfg = await readIdbKey('FutariCalDB', 'keyval', 'paircal_welcome_photo_dedicated_v1');
    } catch (ignore) {}
    if (!prodCfg) {
      try {
        const raw = localStorage.getItem('paircal_welcome_photo_dedicated_v1');
        if (raw) prodCfg = JSON.parse(raw);
      } catch (ignore) {}
    }
    return {
      photos: extractPhotoArray(prodCfg),
      message: (prodCfg && typeof prodCfg.message === 'string') ? prodCfg.message : ''
    };
  }

  async function saveSplashMedia(ownerKey, photos, message) {
    const who = ownerKey === 'saya' ? 'saya' : 'yuto';
    const idbKey = 'splash_profile_' + who;
    const lsKey = 'ashiato_splash_profile_' + who + '_v1';
    const cleanPhotos = Array.isArray(photos) ? photos.filter(Boolean).slice(0, 12) : [];
    const payload = {
      owner: who,
      enabled: true,
      photos: cleanPhotos,
      dataUrl: cleanPhotos[0] || '',
      message: String(message || '').trim() || DEFAULT_SPLASH_MSG,
      updatedAt: new Date().toISOString()
    };
    await writeIdbKey('HubLocalDB', 'kv', idbKey, payload);
    if (cleanPhotos.length === 0) {
      safeSetLs(lsKey, JSON.stringify(payload));
    } else {
      try { localStorage.removeItem(lsKey); } catch (ignore) {}
    }
  }

  function resizeImageFileToDataUrl(file, maxDim = 1080) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onerror = () => reject(new Error('画像読み込み失敗'));
      reader.onload = () => {
        const img = new Image();
        img.onerror = () => reject(new Error('画像デコード失敗'));
        img.onload = () => {
          let w = img.naturalWidth || img.width;
          let h = img.naturalHeight || img.height;
          if (w > maxDim || h > maxDim) {
            const scale = maxDim / Math.max(w, h);
            w = Math.round(w * scale);
            h = Math.round(h * scale);
          }
          const canvas = document.createElement('canvas');
          canvas.width = w;
          canvas.height = h;
          const ctx = canvas.getContext('2d');
          ctx.drawImage(img, 0, 0, w, h);
          try {
            resolve(canvas.toDataURL('image/jpeg', 0.82));
          } catch (err) {
            reject(err);
          }
        };
        img.src = reader.result;
      };
      reader.readAsDataURL(file);
    });
  }

  function renderSplashPhotoGrid() {
    const grid = document.getElementById('hubSplashPhotoGrid');
    if (!grid) return;
    if (!editingSplashPhotos || editingSplashPhotos.length === 0) {
      grid.innerHTML = '<div class="hub-photo-empty">写真は未登録です（背景グラデーションで表示）</div>';
      return;
    }
    grid.innerHTML = editingSplashPhotos.map((src, idx) => `
      <div class="hub-photo-thumb">
        <img src="${src}" alt="起動時写真 ${idx + 1}" />
        <button type="button" class="hub-photo-del" data-photo-idx="${idx}" aria-label="写真を削除">✕</button>
      </div>
    `).join('');
  }

  async function maybeShowWelcomeSplash(forcePreview = false, overrideMedia = null) {
    const cfg = loadHubConfig();
    const sp = getSplashPrefsForOwner(cfg, cfg.owner);
    if (!forcePreview && !sp.splashEnabled) return;

    const media = overrideMedia || await loadEffectiveSplashMedia(cfg.owner);
    const photos = media.photos || [];
    const photoUrl = photos.length > 0 ? photos[Math.floor(Math.random() * photos.length)] : '';
    const msgText = (media.message && media.message.trim()) || sp.splashMessage || DEFAULT_SPLASH_MSG;

    const pStore = await loadPaircalStore();
    const myPid = getActivePartnerId(cfg);
    const todayData = extractTodayScheduleData(pStore, myPid);
    const hasTodayItems = todayData.shifts.length > 0 || todayData.events.length > 0;

    if (!forcePreview && !photoUrl && !(sp.splashShowToday && hasTodayItems)) return;

    const splash = document.getElementById('hubSplash');
    const img = document.getElementById('hubSplashImg');
    const dateEl = document.getElementById('hubSplashDate');
    const msgEl = document.getElementById('hubSplashMsg');
    const todayBox = document.getElementById('hubSplashTodayBox');
    const todayList = document.getElementById('hubSplashTodayList');
    const splashBadge = document.getElementById('hubSplashBadge');
    if (!splash) return;

    if (img) {
      if (photoUrl) {
        img.src = photoUrl;
        img.hidden = false;
      } else {
        img.hidden = true;
      }
    }
    if (dateEl) dateEl.textContent = formatJapaneseToday();
    if (msgEl) msgEl.textContent = msgText;

    if (todayBox && todayList) {
      if (sp.splashShowToday) {
        const lines = [];
        todayData.shifts.forEach((s) => lines.push(`<div class="hub-splash-item">🗓️ ${escapeHtml(s.text)}</div>`));
        todayData.events.slice(0, 3).forEach((ev) => {
          const t = ev.startTime ? `${ev.startTime} ` : '';
          lines.push(`<div class="hub-splash-item">📌 ${escapeHtml(t + (ev.title || '予定'))}</div>`);
        });
        if (lines.length === 0) {
          lines.push('<div class="hub-splash-item">今日のシフト・予定は未登録です✨</div>');
        }
        todayList.innerHTML = lines.join('');
        if (splashBadge) {
          if (todayData.myOpenTasks.length > 0) {
            splashBadge.textContent = `自分のタスク ${todayData.myOpenTasks.length}件`;
            splashBadge.hidden = false;
          } else {
            splashBadge.hidden = true;
          }
        }
        todayBox.hidden = false;
      } else {
        todayBox.hidden = true;
      }
    }

    clearTimeout(splashTimer);
    splash.classList.remove('fade-out');
    splash.hidden = false;

    let dismissed = false;
    const dismiss = () => {
      if (dismissed) return;
      dismissed = true;
      clearTimeout(splashTimer);
      splash.classList.add('fade-out');
      setTimeout(() => { splash.hidden = true; }, 430);
    };
    splash.onclick = dismiss;

    const dur = Number(sp.splashDurationMs);
    if (!forcePreview && dur > 0) {
      splashTimer = setTimeout(dismiss, dur);
    }
  }

  // =========================================================
  // ホーム：未確認レシートバッジ
  // =========================================================
  function updatePendingReceiptBadge(count) {
    pendingReceiptCount = Number(count || 0);
    const badge = document.getElementById('navReceiptBadge');
    const card = document.getElementById('dashReceiptCard');
    const text = document.getElementById('dashReceiptCountText');
    if (badge) {
      const showOnFab = (currentTab === 'home' || currentTab === 'receipt') && pendingReceiptCount > 0;
      badge.hidden = !showOnFab;
      badge.textContent = pendingReceiptCount > 9 ? '9+' : String(pendingReceiptCount);
    }
    if (card) card.hidden = pendingReceiptCount <= 0;
    if (text) text.textContent = `${pendingReceiptCount}件あります`;
  }

  // =========================================================
  // ホーム：今日の予定・自分のタスク・ペアカレ共有買い物リスト描画
  // =========================================================
  function renderShoppingUI(todayData) {
    const active = todayData.shoppingActive || [];
    const completed = todayData.shoppingDone || [];
    const shopBadge = document.getElementById('homeShopCountBadge');
    const shopMeta = document.getElementById('dashShopMeta');
    const shopPreview = document.getElementById('dashTodayShopping');
    const activeList = document.getElementById('homeShopActiveList');
    const doneList = document.getElementById('homeShopDoneList');
    const doneSummary = document.getElementById('homeShopDoneSummary');

    if (shopBadge) {
      shopBadge.hidden = active.length <= 0;
      shopBadge.textContent = active.length > 99 ? '99+' : String(active.length);
    }
    if (shopMeta) {
      shopMeta.textContent = active.length > 0 ? `未購入 ${active.length}件` : 'すべて購入済み';
    }
    const todayBuyPreview = document.getElementById('dashTodayBuyPreview');
    if (todayBuyPreview) {
      const today = todayYmd();
      const todayBuy = active.filter((it) => it.date && it.date <= today);
      if (todayBuy.length > 0) {
        const names = todayBuy.slice(0, 4).map((x) => x.title).join('・');
        const extra = todayBuy.length > 4 ? ` 他${todayBuy.length - 4}件` : '';
        todayBuyPreview.innerHTML = `<span>🛒 今日買う予定：${escapeHtml(names + extra)}</span><span style="flex:0 0 auto;color:#EA580C;font-weight:900;">買い物 ›</span>`;
        todayBuyPreview.hidden = false;
        todayBuyPreview.onclick = () => switchHomeSubTab('shopping');
      } else {
        todayBuyPreview.hidden = true;
        todayBuyPreview.onclick = null;
      }
    }

    if (shopPreview) {
      if (active.length > 0) {
        const names = active.slice(0, 5).map((x) => x.title);
        const suffix = active.length > 5 ? ` 他${active.length - 5}件` : '';
        shopPreview.textContent = `${names.join('・')}${suffix}`;
      } else {
        shopPreview.textContent = '買うものは登録されていません（タップして追加）';
      }
    }

    if (activeList) {
      if (active.length === 0) {
        activeList.innerHTML = '<div class="dash-muted" style="padding:8px 2px;">未購入のアイテムはありません ✨</div>';
      } else {
        activeList.innerHTML = active
          .slice()
          .sort((a, b) => String(a.date || '9999-99-99').localeCompare(String(b.date || '9999-99-99')))
          .map((it) => {
          const metaParts = [];
          if (it.date) metaParts.push(`📅 ${Number(it.date.slice(5, 7))}/${Number(it.date.slice(8, 10))}買う`);
          if (it.place) metaParts.push(`📍 ${it.place}`);
          if (it.memo) metaParts.push(`📝 ${it.memo}`);
          const priceHint = typeof findPriceHintForTitle === 'function' ? findPriceHintForTitle(it.title) : '';
          return `
            <div class="hub-check-row" data-shop-id="${escapeHtml(it.id)}">
              <button type="button" class="hub-check-box" data-shop-toggle="1" aria-label="購入済みにする"></button>
              <div class="hub-check-body" data-shop-edit="1" style="cursor:pointer;" title="タップで日時・場所を編集">
                <div class="hub-check-title">${escapeHtml(it.title)}</div>
                ${metaParts.length > 0 ? `<div class="hub-check-meta">${escapeHtml(metaParts.join(' ／ '))}</div>` : '<div class="hub-check-meta hub-check-meta-hint">タップで日時・場所を設定</div>'}
                ${priceHint ? `<div class="shop-price-hint">🏷️ ${escapeHtml(priceHint)}</div>` : ''}
              </div>
              <button type="button" class="hub-check-edit" data-shop-edit="1" title="日時・場所を編集" aria-label="日時・場所を編集">✏️</button>
              <button type="button" class="hub-check-del" data-shop-del="1" title="削除" aria-label="削除">✕</button>
            </div>
          `;
        }).join('');
      }
    }

    if (doneSummary) doneSummary.textContent = `購入済み（${completed.length}件）`;
    const clearDoneBtn = document.getElementById('homeShopClearDoneBtn');
    if (clearDoneBtn) clearDoneBtn.hidden = completed.length === 0;
    if (doneList) {
      if (completed.length === 0) {
        doneList.innerHTML = '<div class="dash-muted" style="padding:6px 2px;">購入済みアイテムはまだありません</div>';
      } else {
        doneList.innerHTML = completed.slice(0, 30).map((it) => `
          <div class="hub-check-row" data-shop-id="${escapeHtml(it.id)}">
            <button type="button" class="hub-check-box checked" data-shop-toggle="0" aria-label="未購入に戻す">✓</button>
            <div class="hub-check-body">
              <div class="hub-check-title">${escapeHtml(it.title)}</div>
            </div>
            <button type="button" class="hub-check-del" data-shop-del="1" title="削除" aria-label="削除">✕</button>
          </div>
        `).join('');
      }
    }
  }

  function renderHomeTasksUI(todayData) {
    const badge = document.getElementById('homeTasksCountBadge');
    const preview = document.getElementById('dashTodayTasksPreview');
    const activeEl = document.getElementById('homeTaskActiveList');
    const doneEl = document.getElementById('homeTaskDoneList');
    const doneSummary = document.getElementById('homeTaskDoneSummary');

    const active = todayData.myOpenTasks || [];
    const done = todayData.myDoneTasks || [];

    if (badge) {
      badge.hidden = active.length <= 0;
      badge.textContent = active.length > 99 ? '99+' : String(active.length);
    }

    if (preview) {
      if (active.length > 0) {
        const names = active.slice(0, 2).map((t) => t.title || 'タスク').join('・');
        const extra = active.length > 2 ? ` 他${active.length - 2}件` : '';
        preview.innerHTML = `<span>✅ 自分の未完了タスク：${escapeHtml(names + extra)}</span><button type="button" class="dash-link-btn" id="dashJumpTasksBtn">見る ›</button>`;
        preview.hidden = false;
        const jumpBtn = document.getElementById('dashJumpTasksBtn');
        if (jumpBtn) jumpBtn.addEventListener('click', () => switchHomeSubTab('tasks'));
      } else {
        preview.hidden = true;
      }
    }

    if (activeEl) {
      if (active.length === 0) {
        activeEl.innerHTML = '<div class="dash-muted" style="padding:8px 2px;">自分の未完了タスクはありません ✨</div>';
      } else {
        activeEl.innerHTML = active.map((t) => {
          const dateLbl = t.date ? `📅 ${t.date.slice(5).replace('-', '/')}` : '期限なし';
          return `
            <div class="hub-check-row" data-task-id="${escapeHtml(t.id)}">
              <button type="button" class="hub-check-box" data-task-toggle="1" aria-label="完了にする"></button>
              <div class="hub-check-body">
                <div class="hub-check-title">${escapeHtml(t.title || 'タスク')}</div>
                <div class="hub-check-meta">${escapeHtml(dateLbl)} ／ 自分のみ表示</div>
              </div>
              <button type="button" class="hub-check-del" data-task-del="1" title="削除" aria-label="削除">✕</button>
            </div>
          `;
        }).join('');
      }
    }

    if (doneSummary) doneSummary.textContent = `完了済み（${done.length}件）`;
    const clearDoneTaskBtn = document.getElementById('homeTaskClearDoneBtn');
    if (clearDoneTaskBtn) clearDoneTaskBtn.hidden = done.length === 0;
    if (doneEl) {
      if (done.length === 0) {
        doneEl.innerHTML = '<div class="dash-muted" style="padding:6px 2px;">完了済みのタスクはありません</div>';
      } else {
        doneEl.innerHTML = done.slice(0, 30).map((t) => `
          <div class="hub-check-row" data-task-id="${escapeHtml(t.id)}">
            <button type="button" class="hub-check-box checked" data-task-toggle="0" aria-label="未完了に戻す">✓</button>
            <div class="hub-check-body">
              <div class="hub-check-title">${escapeHtml(t.title || 'タスク')}</div>
            </div>
            <button type="button" class="hub-check-del" data-task-del="1" title="削除" aria-label="削除">✕</button>
          </div>
        `).join('');
      }
    }
  }

  async function refreshCalendarCard(force = false) {
    const dateLabel = document.getElementById('dashTodayDateLabel');
    const shiftsEl = document.getElementById('dashTodayShifts');
    if (dateLabel) dateLabel.textContent = formatJapaneseToday();

    const cfg = loadHubConfig();
    const myPid = getActivePartnerId(cfg);
    const pStore = await loadPaircalStore(force);
    const td = extractTodayScheduleData(pStore, myPid);

    renderHomeTasksUI(td);
    renderShoppingFromCache();

    if (!pStore) {
      if (shiftsEl) shiftsEl.innerHTML = '<span class="dash-muted">カレンダーを読み込み中です...</span>';
      return;
    }

    const pills = [];
    td.shifts.forEach((s) => {
      const cls = s.pid === 'partnerA' ? 'shift-pill-a' : 'shift-pill-b';
      pills.push(`<span class="shift-pill ${cls}">${escapeHtml(s.text)}</span>`);
    });
    const superCatsById = {};
    (pStore.categories || []).forEach((c) => {
      if (c && c.isSupermarket) superCatsById[c.id] = c;
    });
    if (!superCatsById.cat_super_halows) {
      superCatsById.cat_super_halows = { id: 'cat_super_halows', shortLabel: 'ハローズ', icon: '🛒' };
    }
    const isSuperEv = (ev) => Boolean(superCatsById[ev.categoryId] || String(ev.categoryId || '').startsWith('cat_super_'));
    const normalTodayEvs = td.events.filter((ev) => !isSuperEv(ev));
    const saleTodayEvs = td.events.filter((ev) => isSuperEv(ev));
    normalTodayEvs.slice(0, 4).forEach((ev) => {
      const t = ev.startTime ? `${ev.startTime} ` : '';
      pills.push(`<span class="shift-pill shift-pill-shared">📌 ${escapeHtml(t + (ev.title || '予定'))}</span>`);
    });
    saleTodayEvs.slice(0, 2).forEach((ev) => {
      const sc = superCatsById[ev.categoryId] || { shortLabel: '特売', icon: '🛒' };
      pills.push(`<span class="shift-pill shift-pill-sale">${escapeHtml((sc.icon || '🛒') + ' ' + (sc.shortLabel || '特売'))}：${escapeHtml(ev.title || '特売')}</span>`);
    });

    if (shiftsEl) {
      shiftsEl.innerHTML = pills.length > 0
        ? pills.join('')
        : '<span class="dash-muted">今日のシフト・予定は登録されていません</span>';
    }
  }

  let homeBudgetScope = 'variable'; // 'variable' | 'all'

  const FALLBACK_CHART_COLORS = [
    '#FF7717', '#10B981', '#3B82F6', '#F59E0B', '#EC4899',
    '#8B5CF6', '#14B8A6', '#EF4444', '#6366F1', '#64748B'
  ];

  function isKakeiReserveAllocTx(t, accounts) {
    if (!t) return false;
    if (t.reserveAllocation === true) return true;
    if (t.reserveAllocation === false) return false;
    if (!t.toAccountId || !Array.isArray(accounts)) return false;
    const toAcc = accounts.find((a) => a && a.id === t.toAccountId);
    if (!toAcc || toAcc.type !== 'reserve') return false;
    if (toAcc.id === 'acc-res-nisa' || toAcc.id === 'acc-res-ideco') return false;
    return toAcc.deductBankOnDeposit !== true;
  }

  function isKakeiFixedTx(t) {
    return Boolean(t && (t.source === 'recurring' || t.recurringRuleId));
  }

  const HUB_BALANCE_MASK_KEY = 'ashiato_balance_mask_v1';

  function isHubBalanceMasked() {
    try {
      return localStorage.getItem(HUB_BALANCE_MASK_KEY) === '1';
    } catch (ignore) {
      return false;
    }
  }

  function updateHomeBudgetEyeBtnUi(masked) {
    const btn = document.getElementById('dashBudgetEyeBtn');
    if (!btn) return;
    btn.classList.toggle('is-masked', masked);
    btn.setAttribute('aria-label', masked ? '金額を表示' : '金額を目隠し');
    btn.setAttribute('title', masked ? '金額を表示する' : '金額を目隠しする');
    btn.innerHTML = masked
      ? '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M17.94 17.94A10.07 10.07 0 0 1 12 20c-7 0-11-8-11-8a18.45 18.45 0 0 1 5.06-5.94"/><path d="M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19"/><path d="M14.12 14.12a3 3 0 1 1-4.24-4.24"/><line x1="1" y1="1" x2="23" y2="23"/></svg>'
      : '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"/><circle cx="12" cy="12" r="3"/></svg>';
  }

  function buildExpenseDonutHtml(slices, totalAmount, centerLabel, masked = false) {
    const r = 42;
    const cx = 60;
    const cy = 60;
    const circ = 2 * Math.PI * r;

    if (!slices.length || totalAmount <= 0) {
      return `
        <svg class="dash-donut-svg" viewBox="0 0 120 120" aria-hidden="true">
          <circle cx="${cx}" cy="${cy}" r="${r}" fill="none" stroke="#E2E8F0" stroke-width="18"></circle>
        </svg>
        <div class="dash-donut-center">
          <span class="dash-donut-center-lbl">${escapeHtml(centerLabel)}</span>
          <span class="dash-donut-center-val">${masked ? '¥••••' : '¥0'}</span>
        </div>
      `;
    }

    let offset = 0;
    const segs = slices.map((s) => {
      const len = (s.amount / totalAmount) * circ;
      const dashLen = Math.max(0.5, len - (slices.length > 1 ? 1.2 : 0));
      const seg = `<circle cx="${cx}" cy="${cy}" r="${r}" fill="none" stroke="${escapeHtml(s.color)}" stroke-width="18" stroke-dasharray="${dashLen.toFixed(2)} ${(circ - dashLen).toFixed(2)}" stroke-dashoffset="${(-offset).toFixed(2)}" transform="rotate(-90 ${cx} ${cy})"></circle>`;
      offset += len;
      return seg;
    }).join('');

    return `
      <svg class="dash-donut-svg" viewBox="0 0 120 120" aria-hidden="true">
        <circle cx="${cx}" cy="${cy}" r="${r}" fill="none" stroke="#F1F5F9" stroke-width="18"></circle>
        ${segs}
      </svg>
      <div class="dash-donut-center">
        <span class="dash-donut-center-lbl">${escapeHtml(centerLabel)}</span>
        <span class="dash-donut-center-val">${masked ? '¥••••' : `¥${Math.round(totalAmount).toLocaleString()}`}</span>
      </div>
    `;
  }

  /**
   * #8：今月未計上かつ計上日を迎えた固定費だけを超軽量チェック（計上済みなら < 0.05ms で即スキップ・保存ゼロ）
   */
  async function applyDueRecurringRulesIfNeeded(kStore, owner) {
    if (!kStore || !Array.isArray(kStore.recurringRules) || kStore.recurringRules.length === 0) return kStore;
    const today = todayYmd();
    const curMonth = today.slice(0, 7);
    const todayDay = Number(today.slice(8, 10)) || 1;
    const startDate = kStore.aggregationStartDate ? String(kStore.aggregationStartDate).slice(0, 10) : '';

    // 事前高速チェック：未実行の計上日到来ルールが1つもなければ即返却（0.05ms未満・書き込みゼロ）
    const hasDue = kStore.recurringRules.some((r) => {
      if (!r || !r.isActive) return false;
      if (r.lastExecutedMonth && r.lastExecutedMonth >= curMonth) return false;
      const runDay = Math.min(28, Math.max(1, Number(r.dayOfMonth) || 1));
      if (todayDay < runDay) return false;
      const sched = `${curMonth}-${String(runDay).padStart(2, '0')}`;
      if (startDate && sched < startDate) return false;
      return true;
    });
    if (!hasDue) return kStore;

    const accounts = (kStore.accounts || []).map((a) => Object.assign({}, a));
    const transactions = (kStore.transactions || []).slice();
    let executedCount = 0;

    const nextRules = kStore.recurringRules.map((rule) => {
      if (!rule || !rule.isActive) return rule;
      if (rule.lastExecutedMonth && rule.lastExecutedMonth >= curMonth) return rule;
      const runDay = Math.min(28, Math.max(1, Number(rule.dayOfMonth) || 1));
      if (todayDay < runDay) return rule;
      const sched = `${curMonth}-${String(runDay).padStart(2, '0')}`;
      if (startDate && sched < startDate) return rule;

      const exists = transactions.some((t) => t && t.recurringRuleId === rule.id && String(t.date || '').startsWith(curMonth));
      if (exists) return Object.assign({}, rule, { lastExecutedMonth: curMonth });

      const targetRes = rule.toReserveAccountId ? accounts.find((a) => a.id === rule.toReserveAccountId) : null;
      const isExtInv = targetRes && (targetRes.id === 'acc-res-nisa' || targetRes.id === 'acc-res-ideco');
      const isReserveAlloc = Boolean(targetRes && targetRes.type === 'reserve' && !isExtInv && targetRes.deductBankOnDeposit !== true);
      const amt = Number(rule.amount) || 0;

      const tx = {
        id: `tx-fixed-${curMonth}-${rule.id}-${Date.now()}-${executedCount}`,
        type: 'expense',
        date: sched,
        amount: amt,
        fromAccountId: rule.fromAccountId,
        toAccountId: rule.toReserveAccountId || undefined,
        reserveAllocation: isReserveAlloc,
        appliedToAccounts: true,
        category: rule.category || 'その他',
        subCategory: rule.subCategory || '',
        minorCategory: rule.minorCategory || '',
        description: rule.name,
        recurringRuleId: rule.id,
        source: 'recurring',
        createdAt: new Date().toISOString()
      };

      accounts.forEach((acc) => {
        if (!isReserveAlloc && acc.id === rule.fromAccountId) {
          const bal = Number(acc.balance) || 0;
          acc.balance = acc.type === 'credit_card' ? bal + amt : bal - amt;
        }
        if (rule.toReserveAccountId && acc.id === rule.toReserveAccountId) {
          acc.balance = (Number(acc.balance) || 0) + amt;
        }
      });

      transactions.unshift(tx);
      executedCount++;
      return Object.assign({}, rule, { lastExecutedMonth: curMonth });
    });

    if (executedCount > 0) {
      const nextStore = Object.assign({}, kStore, { accounts, transactions, recurringRules: nextRules });
      await writeKakeiStoreSafely(owner, nextStore);
      // 裏で開いている家計簿iframeが古いメモリ状態のまま上書きしないよう即時再同期
      reloadFrame('kakeibo');
      return nextStore;
    }
    return kStore;
  }

  async function refreshBudgetCard() {
    const monthLabel = document.getElementById('dashBudgetMonthLabel');
    const remainLabelEl = document.getElementById('dashRemainLabel');
    const remainPillEl = document.getElementById('dashRemainStatusPill');
    const remainNumEl = document.getElementById('dashBudgetRemainNum');
    const fillEl = document.getElementById('dashBudgetBarFill');
    const pctEl = document.getElementById('dashBudgetPctText');
    const subEl = document.getElementById('dashMonthExpenseSub');
    const donutWrap = document.getElementById('dashExpenseDonutWrap');
    const legendEl = document.getElementById('dashExpenseLegend');

    document.querySelectorAll('[data-budget-scope]').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.budgetScope === homeBudgetScope);
    });

    const now = new Date();
    const ym = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
    if (monthLabel) monthLabel.textContent = `${now.getMonth() + 1}月`;

    const owner = getActiveOwnerKey();
    let kStore = await readLatestKakeiStoreForOwner(owner);
    if (!kStore) {
      try {
        const kFrame = document.getElementById('frame-kakeibo');
        if (kFrame && kFrame.contentWindow && kFrame.contentWindow.__ASHIATO_KAKEI_STORE__ && kFrame.contentWindow.__ASHIATO_KAKEI_OWNER__ === owner) {
          kStore = kFrame.contentWindow.__ASHIATO_KAKEI_STORE__;
        }
      } catch (ignore) {}
    }

    if (kStore && Array.isArray(kStore.accounts)) {
      kStore = await applyDueRecurringRulesIfNeeded(kStore, owner);
    }

    const kSet = loadKakeiSettingsObj(owner);
    const budget = (kSet && typeof kSet.monthlyBudget === 'number')
      ? Math.max(0, Math.round(kSet.monthlyBudget))
      : ((kSet && kSet.monthlyBudget !== undefined && kSet.monthlyBudget !== '')
        ? Math.max(0, Math.round(Number(kSet.monthlyBudget) || 0))
        : 100000);

    const masked = isHubBalanceMasked();
    updateHomeBudgetEyeBtnUi(masked);

    if (!kStore || !Array.isArray(kStore.accounts)) {
      if (remainLabelEl) remainLabelEl.textContent = budget > 0 ? '今月の予算残り' : '今月の予算';
      if (remainNumEl) {
        remainNumEl.textContent = budget > 0 ? (masked ? '¥••••••' : `¥${budget.toLocaleString()}`) : '未設定';
        remainNumEl.className = 'dash-balance-num';
      }
      if (remainPillEl) remainPillEl.hidden = true;
      if (fillEl) {
        fillEl.style.width = '0%';
        fillEl.className = 'dash-bar-fill';
      }
      if (pctEl) pctEl.textContent = '0%';
      if (subEl) subEl.textContent = budget > 0 ? (masked ? '支出：¥•••• ／ 予算 ¥••••' : `支出：¥0 ／ 予算 ¥${budget.toLocaleString()}`) : '右上の「予算設定」から今月の予算を指定できます';
      if (donutWrap) donutWrap.innerHTML = buildExpenseDonutHtml([], 0, '支出', masked);
      if (legendEl) legendEl.innerHTML = '<span class="dash-muted">支出データはまだありません</span>';
      return;
    }

    const startDate = kStore.aggregationStartDate ? String(kStore.aggregationStartDate).slice(0, 10) : '';
    const catColorMap = new Map();
    (kStore.categoryGroups || []).forEach((cg) => {
      if (cg && cg.name && cg.color) catColorMap.set(cg.name, cg.color);
    });

    let variableExpense = 0;
    let fixedExpense = 0;
    const byCatVariable = {};
    const byCatAll = {};

    (kStore.transactions || []).forEach((t) => {
      if (!t || t.type !== 'expense' || t.excludeFromBudget || t.reserveAllocation === true) return;
      const d = String(t.date || '').slice(0, 10);
      if (d.slice(0, 7) !== ym) return;
      if (startDate && d < startDate) return;
      if (isKakeiReserveAllocTx(t, kStore.accounts)) return;

      const amt = Number(t.amount) || 0;
      if (amt === 0) return;
      const cat = t.category || 'その他';
      byCatAll[cat] = (byCatAll[cat] || 0) + amt;

      if (isKakeiFixedTx(t)) {
        fixedExpense += amt;
      } else {
        variableExpense += amt;
        byCatVariable[cat] = (byCatVariable[cat] || 0) + amt;
      }
    });

    const totalAllExpense = variableExpense + fixedExpense;
    const isAllScope = homeBudgetScope === 'all';
    const shownExpense = isAllScope ? totalAllExpense : variableExpense;
    const shownByCat = isAllScope ? byCatAll : byCatVariable;

    // 予算残額（指定した変動費予算からの残額。全支出表示時も変動費予算残額＋内訳が分かるように表示）
    const remain = budget - variableExpense;
    const ratio = budget > 0 ? Math.round((variableExpense / budget) * 100) : 0;
    const clampedBar = budget > 0 ? Math.min(100, Math.max(0, ratio)) : 0;

    if (remainLabelEl) {
      remainLabelEl.textContent = budget > 0
        ? (isAllScope ? '変動費予算の残り' : '今月の予算残り')
        : '今月の支出（予算未設定）';
    }

    if (remainNumEl) {
      if (budget > 0) {
        const sign = remain < 0 ? '-' : '';
        remainNumEl.textContent = masked ? '¥••••••' : `${sign}¥${Math.abs(Math.round(remain)).toLocaleString()}`;
        remainNumEl.className = 'dash-balance-num' + (remain < 0 ? ' is-over' : ratio >= 80 ? ' is-warn' : '');
      } else {
        remainNumEl.textContent = masked ? '¥••••••' : `¥${Math.round(shownExpense).toLocaleString()}`;
        remainNumEl.className = 'dash-balance-num';
      }
    }

    if (remainPillEl) {
      if (budget > 0 && remain < 0) {
        remainPillEl.hidden = false;
        remainPillEl.className = 'dash-remain-pill';
        remainPillEl.textContent = masked ? '予算超過' : `予算超過 +¥${Math.abs(Math.round(remain)).toLocaleString()}`;
      } else if (budget > 0 && ratio >= 80) {
        remainPillEl.hidden = false;
        remainPillEl.className = 'dash-remain-pill warn';
        remainPillEl.textContent = `残り ${Math.max(0, 100 - ratio)}%`;
      } else {
        remainPillEl.hidden = true;
      }
    }

    if (fillEl) {
      fillEl.style.width = `${clampedBar}%`;
      fillEl.className = 'dash-bar-fill' + (budget > 0 && remain < 0 ? ' is-over' : ratio >= 80 ? ' is-warn' : '');
    }
    if (pctEl) pctEl.textContent = budget > 0 ? `${ratio}%` : '--%';

    if (subEl) {
      if (budget > 0) {
        subEl.textContent = masked
          ? (isAllScope ? '変動費 ¥•••• ＋ 固定費 ¥•••• ／ 予算 ¥••••' : '変動費支出 ¥•••• ／ 予算 ¥••••')
          : (isAllScope
              ? `変動費 ¥${Math.round(variableExpense).toLocaleString()} ＋ 固定費 ¥${Math.round(fixedExpense).toLocaleString()} ／ 予算 ¥${budget.toLocaleString()}`
              : `変動費支出 ¥${Math.round(variableExpense).toLocaleString()} ／ 予算 ¥${budget.toLocaleString()}`);
      } else {
        subEl.textContent = masked
          ? (isAllScope ? '変動費 ¥•••• ＋ 固定費 ¥••••（右上の予算設定から指定可）' : '右上の「予算設定」から今月の予算を指定できます')
          : (isAllScope
              ? `変動費 ¥${Math.round(variableExpense).toLocaleString()} ＋ 固定費 ¥${Math.round(fixedExpense).toLocaleString()}（右上の予算設定から指定可）`
              : '右上の「予算設定」から今月の予算を指定できます');
      }
    }

    // カテゴリ別円グラフ用データ（上位5件＋その他）
    const sortedEntries = Object.entries(shownByCat)
      .filter(([, v]) => v > 0)
      .sort((a, b) => b[1] - a[1]);

    const slices = [];
    let otherSum = 0;
    sortedEntries.forEach(([name, amount], idx) => {
      if (idx < 5) {
        const color = catColorMap.get(name) || FALLBACK_CHART_COLORS[idx % FALLBACK_CHART_COLORS.length];
        slices.push({ name, amount, color });
      } else {
        otherSum += amount;
      }
    });
    if (otherSum > 0) {
      slices.push({ name: 'その他', amount: otherSum, color: '#94A3B8' });
    }

    if (donutWrap) {
      donutWrap.innerHTML = buildExpenseDonutHtml(slices, shownExpense, isAllScope ? '全支出' : '変動費', masked);
    }

    if (legendEl) {
      if (slices.length === 0) {
        legendEl.innerHTML = `<span class="dash-muted">${isAllScope ? '今月の支出はまだありません' : '今月の変動費支出はまだありません'}</span>`;
      } else {
        legendEl.innerHTML = slices.map((s) => {
          const p = shownExpense > 0 ? Math.round((s.amount / shownExpense) * 100) : 0;
          return `
            <div class="dash-legend-row">
              <div class="dash-legend-left">
                <span class="dash-legend-dot" style="background:${escapeHtml(s.color)};"></span>
                <span class="dash-legend-name">${escapeHtml(s.name)}</span>
              </div>
              <div class="dash-legend-right">
                ${masked ? '¥••••' : `¥${Math.round(s.amount).toLocaleString()}`}<span class="dash-legend-pct">${p}%</span>
              </div>
            </div>
          `;
        }).join('');
      }
    }
  }

  const HUB_FRIDGE_INV_CACHE_KEY = 'ashiato_fridge_inv_cache_v1';
  let cachedFridgeInventory = null;
  let cachedFridgeInventoryAt = 0;

  function readBestCachedFridgeInventory() {
    let bestItems = Array.isArray(cachedFridgeInventory) && cachedFridgeInventory.length > 0 ? cachedFridgeInventory : null;
    let bestAt = bestItems ? cachedFridgeInventoryAt : 0;

    try {
      const rawHub = localStorage.getItem(HUB_FRIDGE_INV_CACHE_KEY);
      if (rawHub) {
        const p = JSON.parse(rawHub);
        const items = p && Array.isArray(p.inventory) ? p.inventory : null;
        const ts = Number((p && p.updatedAt) || 0);
        if (items && items.length > 0 && (!bestItems || ts > bestAt)) {
          bestItems = items;
          bestAt = ts;
        }
      }
    } catch (ignore) {}

    try {
      const rawRec = localStorage.getItem('oishikattaFridge.cache.v1');
      if (rawRec) {
        const p = JSON.parse(rawRec);
        const items = p && Array.isArray(p.inventory) ? p.inventory : null;
        const ts = Date.parse((p && (p.lastSyncedAt || p.savedAt || p.updatedAt)) || '') || 0;
        if (items && items.length > 0 && (!bestItems || ts >= bestAt)) {
          bestItems = items;
          bestAt = ts;
        }
      }
    } catch (ignore) {}

    return bestItems;
  }

  async function copyHubClipboardText(text) {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      try {
        await navigator.clipboard.writeText(text);
        return true;
      } catch (ignore) {}
    }
    try {
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.setAttribute('readonly', '');
      ta.style.position = 'fixed';
      ta.style.left = '-9999px';
      ta.style.top = '0';
      document.body.appendChild(ta);
      ta.focus();
      ta.select();
      const ok = document.execCommand('copy');
      document.body.removeChild(ta);
      return ok;
    } catch (ignore) {
      return false;
    }
  }

  function buildTodayRecipeGeminiPrompt(inventory) {
    const list = Array.isArray(inventory) ? inventory : [];
    const SEASONING_CATS = new Set(['調味料', '調味料・その他']);
    const CAT_ORDER = ['肉', '魚', '卵', '野菜', '乳製品', '豆・きのこ', '乾物', '加工品', '主食', '飲み物', 'その他'];
    const foodsByCat = new Map();
    const seasonings = [];
    const seenFood = new Set();
    const seenSeasoning = new Set();

    list.forEach((it) => {
      if (!it) return;
      const inStock = it.inStock === true || it.status === 'あり';
      if (!inStock) return;
      const name = String(it.name || '').trim();
      if (!name) return;
      const cat = String(it.category || 'その他').trim() || 'その他';
      if (SEASONING_CATS.has(cat)) {
        if (!seenSeasoning.has(name)) {
          seenSeasoning.add(name);
          seasonings.push(name);
        }
      } else {
        if (!seenFood.has(name)) {
          seenFood.add(name);
          if (!foodsByCat.has(cat)) foodsByCat.set(cat, []);
          foodsByCat.get(cat).push(name);
        }
      }
    });

    const foodLines = [];
    const orderedCats = [
      ...CAT_ORDER.filter((c) => foodsByCat.has(c)),
      ...Array.from(foodsByCat.keys()).filter((c) => !CAT_ORDER.includes(c))
    ];
    orderedCats.forEach((cat) => {
      const names = foodsByCat.get(cat) || [];
      if (names.length > 0) {
        foodLines.push(`・${cat}：${names.join('、')}`);
      }
    });

    const foodBlock = foodLines.length > 0
      ? foodLines.join('\n')
      : '・（在庫データ未登録のため、一般的な家庭の食材を前提に相談してください）';
    const seasoningBlock = seasonings.length > 0
      ? seasonings.join('、')
      : '（登録なし・一般的な基本調味料を想定してください）';

    const prompt = [
      'いま冷蔵庫にある食材と手持ちの調味料を使って、今日のレシピを一緒に考えてください！',
      '',
      '【冷蔵庫の中身（食材）】',
      foodBlock,
      '',
      '【手持ちの調味料】',
      seasoningBlock,
      '',
      '【進め方（2ステップでお願いします）】',
      '■ ステップ1：今日の気分確認 ＆ 時間別のレシピ提案',
      '1. まず最初に「今日の気分（がっつり・さっぱり・あったか・おつまみ等）や、特に使いたい食材はありますか？」と一言きいてください。',
      '2. そのうえで、上記の冷蔵庫の中身と調味料だけで作れるレシピ（買い足し不要・2人分目安）を、調理時間別に分けて提案してください：',
      '   - ⚡ 短時間（〜15分）：1〜2案',
      '   - 🍳 普通くらい（15〜30分）：1〜2案',
      '   - 🍲 じっくり（30分〜）：1〜2案',
      '3. 各案は「料理名・調理時間・使う食材・一言ポイント」をスマホで見やすく提示し、最後に「気になる案や気分の希望があれば教えてください！決まったら『OK』『これにする』と教えてください」と添えてください。',
      '※この段階ではまだ画像・レシピ全体・登録用コードブロックは生成せず、ユーザーからのOK（決定）を待ってください。',
      '',
      '■ ステップ2：ユーザーからOKが出たら「①画像」「②レシピ全体」「③登録用コードブロック」をこの順番で出力',
      'ユーザーからOK（「これでOK」「それにする」「決定」「登録して」など）が出たら、必ず次の3つをこの順番でまとめて出力してください：',
      '1. 【画像】その料理の美味しそうな完成イメージ画像を1枚生成する（料理写真風）',
      '2. 【レシピ全体】スマホで見やすい通常形式で、料理名・調理時間・人数・材料（合わせ調味料は【A】【B】でグループ化）・詳しい作り方・美味しく作るコツを分かりやすく書く',
      '3. 【登録用コードブロック】アプリ（あしあと／レシピ帳）の「📋 コピーから即登録」へそのまま貼り付けて登録できるよう、最後に下記の ```text コードブロック1つだけを厳守して出力する：',
      '',
      '```text',
      '# [レシピ帳] （料理名）',
      'カテゴリ: （主菜 / 副菜 / 汁物 / ご飯・麺 / スイーツ）',
      '調理時間: （例: 15分）',
      '人数: （例: 2人分）',
      '絵文字: （料理に合う絵文字1つ 例: 🍳）',
      '評価: 5',
      'タグ: （カンマ区切りで3〜5個 例: 時短, 冷蔵庫アレンジ）',
      '出典: Gemini',
      'メモ: （ポイントやアレンジメモを1行で）',
      '',
      '[材料]',
      '- （食材名） | （分量）',
      '- [A] （合わせ調味料1） | （分量）',
      '- [A] （合わせ調味料2） | （分量）',
      '',
      '[作り方]',
      '1. （手順1）',
      '2. 混ぜ合わせた【A】を加えて絡める。',
      '```'
    ].join('\n');

    return {
      prompt,
      foodCount: seenFood.size,
      seasoningCount: seenSeasoning.size
    };
  }

  async function handleAskTodayRecipeInGemini() {
    const btn = document.getElementById('dashAskGeminiRecipeBtn');
    const cfg = loadHubConfig();
    let inv = readBestCachedFridgeInventory();

    // キャッシュがあればネットワーク待ちゼロで即コピー＆Gemini起動（iOSのポップアップ制限回避）
    if (!inv && cfg.gasUrl) {
      if (btn) btn.disabled = true;
      try {
        const qsInv = new URLSearchParams({ action: 'inventory', passcode: cfg.passcode });
        const res = await fetchWithTimeout(cfg.gasUrl + '?' + qsInv.toString(), { method: 'GET' }, 20000);
        const data = await res.json();
        if (data && data.status === 'ok' && Array.isArray(data.inventory)) {
          inv = data.inventory;
          cachedFridgeInventory = inv;
          cachedFridgeInventoryAt = Date.now();
          safeSetLs(HUB_FRIDGE_INV_CACHE_KEY, JSON.stringify({ inventory: inv, updatedAt: cachedFridgeInventoryAt }));
        }
      } catch (ignore) {
      } finally {
        if (btn) btn.disabled = false;
      }
    }

    const built = buildTodayRecipeGeminiPrompt(inv || []);
    const copied = await copyHubClipboardText(built.prompt);
    const geminiUrl = 'https://gemini.google.com/app';
    let opened = null;
    try {
      opened = window.open(geminiUrl, '_blank', 'noopener');
    } catch (ignore) {}

    if (copied) {
      const detail = (built.foodCount > 0 || built.seasoningCount > 0)
        ? `食材${built.foodCount}品・調味料${built.seasoningCount}品をコピーしました！`
        : 'プロンプトをコピーしました！';
      if (opened) {
        showToast(`✨ ${detail}Geminiに貼り付けて送信してください`);
      } else {
        showToast(`✨ ${detail}Geminiを開いて貼り付けてください`);
        try { window.location.href = geminiUrl; } catch (ignore) {}
      }
    } else {
      showToast('⚠️ コピーに失敗しました。もう一度タップしてください');
    }
  }

  const HUB_MEAL_LOGS_CACHE_KEY = 'ashiato_meal_logs_cache_v1';
  let cachedMealLogs = null;
  let cachedRecipesList = null;
  const hubMealPhotoCache = {};
  let recipePhotoDbPromise = null;

  function openRecipePhotoDb() {
    if (recipePhotoDbPromise) return recipePhotoDbPromise;
    recipePhotoDbPromise = new Promise((resolve) => {
      if (typeof indexedDB === 'undefined') { resolve(null); return; }
      try {
        const req = indexedDB.open('FridgeSyncPhotoDB', 2);
        req.onupgradeneeded = () => {
          const db = req.result;
          if (!db.objectStoreNames.contains('photos')) db.createObjectStore('photos');
          if (!db.objectStoreNames.contains('state')) db.createObjectStore('state');
        };
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => resolve(null);
      } catch (ignore) {
        resolve(null);
      }
    });
    return recipePhotoDbPromise;
  }

  async function readRecipeAppStateCache() {
    let idbState = null;
    try {
      const db = await openRecipePhotoDb();
      if (db && db.objectStoreNames.contains('state')) {
        idbState = await new Promise((resolve) => {
          try {
            const tx = db.transaction('state', 'readonly');
            const req = tx.objectStore('state').get('app_state_v1');
            req.onsuccess = () => resolve(req.result || null);
            req.onerror = () => resolve(null);
          } catch (ignore) {
            resolve(null);
          }
        });
      }
    } catch (ignore) {}

    let lsState = null;
    try {
      const raw = localStorage.getItem('oishikattaFridge.cache.v1');
      if (raw) lsState = JSON.parse(raw);
    } catch (ignore) {}

    let hubMealState = null;
    try {
      const rawM = localStorage.getItem(HUB_MEAL_LOGS_CACHE_KEY);
      if (rawM) hubMealState = JSON.parse(rawM);
    } catch (ignore) {}

    const recipes = (Array.isArray(cachedRecipesList) && cachedRecipesList.length > 0)
      ? cachedRecipesList
      : (idbState && Array.isArray(idbState.recipes) && idbState.recipes.length > 0)
        ? idbState.recipes
        : (lsState && Array.isArray(lsState.recipes) ? lsState.recipes : []);

    let mealLogs = Array.isArray(cachedMealLogs) ? cachedMealLogs : null;
    if (!mealLogs) {
      const candidates = [
        { items: hubMealState && Array.isArray(hubMealState.mealLogs) ? hubMealState.mealLogs : null, ts: Number((hubMealState && hubMealState.updatedAt) || 0) },
        { items: idbState && Array.isArray(idbState.mealLogs) ? idbState.mealLogs : null, ts: Date.parse((idbState && (idbState.lastSyncedAt || idbState.savedAt)) || '') || 0 },
        { items: lsState && Array.isArray(lsState.mealLogs) ? lsState.mealLogs : null, ts: Date.parse((lsState && (lsState.lastSyncedAt || lsState.savedAt)) || '') || 0 }
      ].filter((c) => Array.isArray(c.items));
      candidates.sort((a, b) => b.ts - a.ts);
      mealLogs = candidates.length > 0 ? candidates[0].items : [];
    }
    return { mealLogs, recipes };
  }

  async function readRecipePhotoFromIdb(fid) {
    if (!fid) return '';
    if (hubMealPhotoCache[fid]) return hubMealPhotoCache[fid];
    try {
      const db = await openRecipePhotoDb();
      if (!db || !db.objectStoreNames.contains('photos')) return '';
      const val = await new Promise((resolve) => {
        try {
          const tx = db.transaction('photos', 'readonly');
          const req = tx.objectStore('photos').get(fid);
          req.onsuccess = () => resolve(typeof req.result === 'string' ? req.result : '');
          req.onerror = () => resolve('');
        } catch (ignore) {
          resolve('');
        }
      });
      if (val) hubMealPhotoCache[fid] = val;
      return val;
    } catch (ignore) {
      return '';
    }
  }

  async function saveRecipePhotoToIdb(fid, dataUrl) {
    if (!fid || !dataUrl) return;
    hubMealPhotoCache[fid] = dataUrl;
    try {
      const db = await openRecipePhotoDb();
      if (!db || !db.objectStoreNames.contains('photos')) return;
      const tx = db.transaction('photos', 'readwrite');
      tx.objectStore('photos').put(dataUrl, fid);
    } catch (ignore) {}
  }

  function findLinkedRecipeForMeal(meal, recipes) {
    if (!meal || !Array.isArray(recipes) || recipes.length === 0) return null;
    const rid = String(meal.recipeId || '').trim();
    if (rid) {
      const byId = recipes.find((r) => r && String(r.id || '').trim() === rid);
      if (byId) return byId;
    }
    const titleKey = normalizeItemKey(meal.title || '');
    if (titleKey) {
      return recipes.find((r) => r && normalizeItemKey(r.title || '') === titleKey) || null;
    }
    return null;
  }

  function extractRecipePhotoMeta(recipe) {
    if (!recipe) return { src: '', gasFileId: '' };
    const url = String(recipe.photoUrl || '').trim();
    const fid = String(recipe.photoFileId || '').trim();
    if (url && (url.startsWith('data:image/') || url.startsWith('https://') || url.startsWith('http://'))) {
      return { src: url, gasFileId: '' };
    }
    const id = fid || (url.startsWith('gas-photo://') ? url.replace('gas-photo://', '').trim() : '');
    if (id) {
      return { src: hubMealPhotoCache[id] || '', gasFileId: id };
    }
    return { src: '', gasFileId: '' };
  }

  function formatMealSlotLabel(slot) {
    const s = String(slot || '').trim();
    if (s === '朝') return '🌅 朝';
    if (s === '昼') return '☀️ 昼';
    if (s === '夜') return '🌙 夜';
    if (s === 'おやつ') return '🍰 おやつ';
    if (s === '弁当') return '🍱 弁当';
    return s ? `🍽️ ${s}` : '📅 今日';
  }

  async function renderTodayPlannedMealsCard(mealLogsOverride, recipesOverride) {
    const bodyEl = document.getElementById('dashTodayMealsBody');
    const metaEl = document.getElementById('dashTodayMealsMeta');
    if (!bodyEl) return;

    const cached = await readRecipeAppStateCache();
    const mealLogs = Array.isArray(mealLogsOverride) ? mealLogsOverride : cached.mealLogs;
    let recipes = Array.isArray(recipesOverride) && recipesOverride.length > 0 ? recipesOverride : cached.recipes;

    const today = todayYmd();
    const slotOrder = { '朝': 0, '昼': 1, '弁当': 2, 'おやつ': 3, '夜': 4 };
    const todayPlanned = (Array.isArray(mealLogs) ? mealLogs : [])
      .filter((m) => m && m.status === 'planned' && String(m.date || '').slice(0, 10) === today)
      .sort((a, b) => {
        const sa = Object.prototype.hasOwnProperty.call(slotOrder, a.mealSlot) ? slotOrder[a.mealSlot] : 9;
        const sb = Object.prototype.hasOwnProperty.call(slotOrder, b.mealSlot) ? slotOrder[b.mealSlot] : 9;
        if (sa !== sb) return sa - sb;
        return String(a.updatedAt || '').localeCompare(String(b.updatedAt || ''));
      });

    if (metaEl) {
      metaEl.textContent = todayPlanned.length > 0 ? `${todayPlanned.length}品` : '未登録';
    }

    if (todayPlanned.length === 0) {
      bodyEl.innerHTML = `
        <button type="button" class="dash-meals-empty" data-open-meals="1">
          <span>今日作る予定はまだありません（タップして登録）</span>
          <span style="flex:0 0 auto;color:#EA580C;font-weight:900;">登録 ›</span>
        </button>
      `;
      return;
    }

    // レシピ一覧が未取得なら裏で1回だけ取得して写真紐付けできるようにする
    if (recipes.length === 0) {
      const cfg = loadHubConfig();
      if (cfg.gasUrl) {
        try {
          const qsRec = new URLSearchParams({ action: 'recipes', passcode: cfg.passcode });
          const rRes = await fetchWithTimeout(cfg.gasUrl + '?' + qsRec.toString(), { method: 'GET' }, 25000);
          const rData = await rRes.json();
          if (rData && rData.status === 'ok' && Array.isArray(rData.recipes)) {
            recipes = rData.recipes;
            cachedRecipesList = recipes;
          }
        } catch (ignore) {}
      }
    }

    // まずローカルIDBキャッシュから該当写真を読み込み
    const tiles = await Promise.all(todayPlanned.map(async (m) => {
      const rec = findLinkedRecipeForMeal(m, recipes);
      const photoMeta = extractRecipePhotoMeta(rec);
      let src = photoMeta.src;
      if (!src && photoMeta.gasFileId) {
        src = await readRecipePhotoFromIdb(photoMeta.gasFileId);
      }
      return {
        meal: m,
        recipe: rec,
        src,
        gasFileId: photoMeta.gasFileId,
        emoji: (rec && rec.emoji) || '🍽️'
      };
    }));

    const stripCls = tiles.length === 1 ? 'count-1' : (tiles.length === 2 ? 'count-2' : '');
    bodyEl.innerHTML = `<div class="dash-meals-strip ${stripCls}">${tiles.map((t) => {
      const title = String(t.meal.title || (t.recipe && t.recipe.title) || '料理').trim();
      const slotLbl = formatMealSlotLabel(t.meal.mealSlot);
      const rid = (t.recipe && t.recipe.id) || t.meal.recipeId || '';
      const hasPhoto = Boolean(t.src);
      const imgHtml = hasPhoto
        ? `<img src="${escapeHtml(t.src)}" alt="${escapeHtml(title)}" loading="lazy" />`
        : (t.gasFileId
          ? `<img data-hub-meal-photo-id="${escapeHtml(t.gasFileId)}" alt="${escapeHtml(title)}" style="display:none;" /><span class="dash-meal-tile-fallback"><span class="dash-meal-tile-emoji">${escapeHtml(t.emoji)}</span></span>`
          : `<span class="dash-meal-tile-fallback"><span class="dash-meal-tile-emoji">${escapeHtml(t.emoji)}</span></span>`);
      return `
        <button type="button" class="dash-meal-tile ${hasPhoto ? '' : 'no-photo'}" data-meal-recipe-id="${escapeHtml(rid)}" data-meal-title="${escapeHtml(title)}" title="${escapeHtml(title)}">
          ${imgHtml}
          <span class="dash-meal-tile-slot">${escapeHtml(slotLbl)}</span>
          <span class="dash-meal-tile-caption">${escapeHtml(title)}</span>
        </button>
      `;
    }).join('')}</div>`;

    // ローカルIDBに未キャッシュのGAS写真があれば、一括取得して即座に表示＆IDB保存
    const missingIds = Array.from(new Set(tiles.filter((t) => !t.src && t.gasFileId).map((t) => t.gasFileId)));
    if (missingIds.length > 0) {
      const cfg = loadHubConfig();
      if (cfg.gasUrl) {
        try {
          const qsPh = new URLSearchParams({ action: 'photos', passcode: cfg.passcode, ids: missingIds.join(',') });
          const pRes = await fetchWithTimeout(cfg.gasUrl + '?' + qsPh.toString(), { method: 'GET' }, 25000);
          const pData = await pRes.json();
          const photoMap = (pData && pData.status === 'ok' && pData.photos) ? pData.photos : {};
          Object.entries(photoMap).forEach(([fid, dataUrl]) => {
            if (!dataUrl || typeof dataUrl !== 'string') return;
            void saveRecipePhotoToIdb(fid, dataUrl);
            bodyEl.querySelectorAll(`img[data-hub-meal-photo-id="${CSS.escape(fid)}"]`).forEach((imgEl) => {
              imgEl.src = dataUrl;
              imgEl.style.display = 'block';
              const tileEl = imgEl.closest('.dash-meal-tile');
              if (tileEl) {
                tileEl.classList.remove('no-photo');
                const fb = tileEl.querySelector('.dash-meal-tile-fallback');
                if (fb) fb.style.display = 'none';
              }
            });
          });
        } catch (ignore) {}
      }
    }
  }

  function renderFridgeCountFromCache() {
    const statusPill = document.getElementById('dashFridgeStatusPill');
    const countText = document.getElementById('dashFridgeCountText');
    try {
      const inv = readBestCachedFridgeInventory();
      if (inv && inv.length > 0) {
        const inStock = inv.filter((it) => it && (it.inStock || it.status === 'あり')).length;
        if (countText) countText.textContent = `在庫あり ${inStock}品（登録マスタ ${inv.length}品）`;
        if (statusPill) statusPill.textContent = 'キャッシュ';
      }
    } catch (ignore) {}
  }

  async function refreshGasSummaryCards(cfg, force = false) {
    const statusPill = document.getElementById('dashFridgeStatusPill');
    const countText = document.getElementById('dashFridgeCountText');

    // 速-1：ローカルキャッシュから0.01秒で在庫数＆今日作る予定＆御朱印件数を先出し表示
    renderFridgeCountFromCache();
    void renderTodayPlannedMealsCard();
    void renderHomeGoshuinCardStats();

    // 速-2：30秒クールダウンでタブ往復ごとのムダなGAS再通信をカット
    const now = Date.now();
    if (!force && lastGasRefreshAt && (now - lastGasRefreshAt) < GAS_REFRESH_COOLDOWN_MS) {
      return;
    }
    lastGasRefreshAt = now;

    const qsBatches = new URLSearchParams({
      action: 'receiptBatches',
      passcode: cfg.passcode,
      owner: cfg.owner
    });
    const qsInv = new URLSearchParams({
      action: 'inventory',
      passcode: cfg.passcode
    });
    const qsMeals = new URLSearchParams({
      action: 'mealLogs',
      passcode: cfg.passcode
    });

    // 速-1：並列取得（レシート・冷蔵庫在庫・今日作る予定）！
    const [batchRes, invRes, mealRes] = await Promise.allSettled([
      fetchWithTimeout(cfg.gasUrl + '?' + qsBatches.toString(), { method: 'GET' }, 20000).then((r) => r.json()),
      fetchWithTimeout(cfg.gasUrl + '?' + qsInv.toString(), { method: 'GET' }, 20000).then((r) => r.json()),
      fetchWithTimeout(cfg.gasUrl + '?' + qsMeals.toString(), { method: 'GET' }, 20000).then((r) => r.json())
    ]);

    if (batchRes.status === 'fulfilled' && batchRes.value && batchRes.value.status === 'ok') {
      updatePendingReceiptBadge((batchRes.value.batches || []).length);
    }

    if (mealRes.status === 'fulfilled' && mealRes.value && mealRes.value.status === 'ok') {
      const meals = Array.isArray(mealRes.value.mealLogs) ? mealRes.value.mealLogs : [];
      cachedMealLogs = meals;
      safeSetLs(HUB_MEAL_LOGS_CACHE_KEY, JSON.stringify({ mealLogs: meals, updatedAt: Date.now() }));
      void renderTodayPlannedMealsCard(meals);
    }

    if (invRes.status === 'fulfilled' && invRes.value && invRes.value.status === 'ok') {
      const inv = Array.isArray(invRes.value.inventory) ? invRes.value.inventory : [];
      if (inv.length > 0) {
        cachedFridgeInventory = inv;
        cachedFridgeInventoryAt = Date.now();
        safeSetLs(HUB_FRIDGE_INV_CACHE_KEY, JSON.stringify({ inventory: inv, updatedAt: cachedFridgeInventoryAt }));
        const inStock = inv.filter((it) => it && it.status === 'あり').length;
        if (countText) countText.textContent = `在庫あり ${inStock}品（登録マスタ ${inv.length}品）`;
        if (statusPill) statusPill.textContent = '最新';
      } else {
        if (countText) countText.textContent = 'タップして冷蔵庫を確認';
        if (statusPill) statusPill.textContent = '同期済';
      }
      // 初回接続時のみ：本番スプレッドシートの旧結合カテゴリを9単一カテゴリへ自動正規化（冪等・安全）
      if (!localStorage.getItem(CAT_MIGRATED_FLAG)) {
        safeSetLs(CAT_MIGRATED_FLAG, '1');
        fetchWithTimeout(cfg.gasUrl, {
          method: 'POST',
          headers: { 'Content-Type': 'text/plain;charset=utf-8' },
          body: JSON.stringify({ action: 'migrateLegacyCategories', passcode: cfg.passcode })
        }, 25000).catch(() => { try { localStorage.removeItem(CAT_MIGRATED_FLAG); } catch (e) {} });
      }
    } else if (statusPill && statusPill.textContent === '同期中...') {
      if (countText) countText.textContent = 'タップして冷蔵庫を確認';
      statusPill.textContent = 'オフライン';
    }
  }

  async function refreshHomeDashboard(withNetwork = true, forceNetwork = false) {
    const cfg = loadHubConfig();
    updateGreeting(cfg);
    renderHomePriceMemoCard();
    await Promise.all([refreshCalendarCard(forceNetwork), refreshBudgetCard()]);
    if (withNetwork) {
      refreshGasSummaryCards(cfg, forceNetwork);
      void fetchShoppingListFromGas({ forceDrain: forceNetwork });
      void fetchPriceMemosFromGas(forceNetwork);
    }
  }

  // =========================================================
  // ホームから直接：個人タスク操作 ＆ ペアカレ買い物リスト操作
  // =========================================================
  async function ensurePaircalStore() {
    let pStore = await loadPaircalStore(true);
    if (!pStore) {
      pStore = {
        version: 1,
        metadata: { partners: { partnerA: { name: 'ゆうと', avatar: '🐻' }, partnerB: { name: 'さや', avatar: '🐰' } } },
        shifts: {},
        events: {},
        stamps: []
      };
    }
    if (!pStore.events || typeof pStore.events !== 'object') pStore.events = {};
    return pStore;
  }

  async function handleHomeAddTask(title) {
    const clean = String(title || '').trim();
    if (!clean) return;
    const cfg = loadHubConfig();
    const myPid = getActivePartnerId(cfg);
    const pStore = await ensurePaircalStore();
    const id = 'hub_task_' + Date.now() + '_' + Math.random().toString(36).slice(2, 7);
    const nowIso = new Date().toISOString();
    // ペアカレ準拠：個人タスクは必ず privateFor / categoryId に自分のpartnerIdを設定
    pStore.events[id] = {
      id,
      title: clean,
      date: todayYmd(),
      isAllDay: true,
      isTask: true,
      isShoppingItem: false,
      isCompleted: false,
      categoryId: myPid,
      privateFor: myPid,
      createdBy: myPid,
      createdAt: nowIso,
      updatedAt: nowIso
    };
    await savePaircalStore(pStore);
    await refreshCalendarCard(false);
    notifyPaircalStoreChanged(true);
    showToast(`✅ 自分のタスク「${clean}」を追加しました`);
  }

  async function handleHomeToggleTask(taskId, completed) {
    const pStore = await loadPaircalStore(true);
    if (!pStore || !pStore.events || !pStore.events[taskId]) return;
    pStore.events[taskId].isCompleted = !!completed;
    pStore.events[taskId].googleTaskSynced = false;
    pStore.events[taskId].googleTaskSyncedBy = undefined;
    pStore.events[taskId].updatedAt = new Date().toISOString();
    await savePaircalStore(pStore);
    await refreshCalendarCard(false);
    notifyPaircalStoreChanged(true);
  }

  async function handleHomeDeleteTask(taskId) {
    const pStore = await loadPaircalStore(true);
    if (!pStore || !pStore.events || !pStore.events[taskId]) return;
    const title = String(pStore.events[taskId].title || 'このタスク').trim();
    const ok = await showHubConfirm(`タスク「${title}」を消しますか？`, '消す');
    if (!ok) return;
    const nowIso = new Date().toISOString();
    pStore.events[taskId].deletedAt = nowIso;
    pStore.events[taskId].googleTaskSynced = false;
    pStore.events[taskId].googleTaskSyncedBy = undefined;
    pStore.events[taskId].updatedAt = nowIso;
    await savePaircalStore(pStore);
    await refreshCalendarCard(false);
    notifyPaircalStoreChanged(true);
    showToast('タスクを削除しました');
  }

  async function handleHomeClearAllDoneTasks() {
    const cfg = loadHubConfig();
    const myPid = getActivePartnerId(cfg);
    const pStore = await loadPaircalStore(true);
    if (!pStore || !pStore.events) return;
    const targets = Object.values(pStore.events).filter((ev) => (
      ev && !ev.deletedAt && ev.isTask && !isShoppingEvent(ev) && !!ev.isCompleted && isEventVisibleToPartner(ev, myPid)
    ));
    if (targets.length === 0) {
      showToast('完了済みのタスクはありません');
      return;
    }
    const ok = await showHubConfirm(`完了済みの自分のタスク ${targets.length} 件をすべて削除しますか？`, 'すべて削除');
    if (!ok) return;
    const nowIso = new Date().toISOString();
    targets.forEach((ev) => {
      ev.deletedAt = nowIso;
      ev.googleTaskSynced = false;
      ev.googleTaskSyncedBy = undefined;
      ev.updatedAt = nowIso;
    });
    await savePaircalStore(pStore);
    await refreshCalendarCard(false);
    notifyPaircalStoreChanged(true);
    showToast(`🗑️ 完了済みのタスク ${targets.length} 件を削除しました`);
  }

  // =========================================================
  // 🛒 共有買い物リスト 正本クライアント（01_あしあと / 03_買い物リスト）
  // ・追加/完了/戻す/編集/削除/一括削除はすべてスプレッドシート1本へ直接反映
  // ・Google ToDoはGemini入口専用（ゆうと側GAS自動吸い上げ＋さや側GAS自動吸い上げ）
  // =========================================================
  const HUB_SHOPPING_CACHE_KEY = 'ashiato_shopping_cache_v1';
  const HUB_SHOPPING_MIGRATED_KEY = 'ashiato_shopping_migrated_v1';
  let cachedShoppingItems = (() => {
    try {
      const raw = localStorage.getItem(HUB_SHOPPING_CACHE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) return parsed;
        if (parsed && Array.isArray(parsed.items)) return parsed.items;
      }
    } catch (ignore) {}
    return [];
  })();
  let shoppingMutationInFlight = 0;
  let shoppingFetchInFlight = null;
  let sayaDrainInFlight = false;
  let lastSayaDrainAt = 0;

  function getMyShoppingActorName() {
    const cfg = loadHubConfig();
    return cfg && cfg.owner === 'saya' ? 'さや' : 'ゆうと';
  }

  function cleanShoppingTitleClient(raw) {
    return String(raw || '')
      .trim()
      .replace(/^(?:🛒|🛍️?|✅|⬜)\s*/g, '')
      .replace(/^[【\[]?(?:買い物|買うもの)[】\]]?\s*/g, '')
      .replace(/\s*(?:を買う|買ってくる|買ってきて|買う|購入する|購入)$/, '')
      .trim();
  }

  function parseShoppingTodoEntryClient(rawTitle, rawMemo) {
    let title = String(rawTitle || '').trim();
    let place = '';
    let memo = String(rawMemo || '')
      .replace(/\n?\[PAIRCAL_ID:[^\]]*\]/g, '')
      .replace(/\n?\[PAIRCAL_SHOPPING:[^\]]*\]/g, '')
      .trim();
    const pipeIdx = title.indexOf('|');
    if (pipeIdx > 0) {
      const pPart = title.slice(pipeIdx + 1).trim();
      title = title.slice(0, pipeIdx).trim();
      if (pPart) place = pPart;
    }
    const placeMatch = memo.match(/📍\s*([^\n]+)/);
    if (placeMatch && placeMatch[1]) {
      if (!place) place = placeMatch[1].trim();
      memo = memo.replace(/\n?📍\s*[^\n]+/g, '').trim();
    }
    return {
      title: cleanShoppingTitleClient(title),
      place,
      memo
    };
  }

  function saveShoppingCache(items) {
    cachedShoppingItems = Array.isArray(items) ? items : [];
    safeSetLs(HUB_SHOPPING_CACHE_KEY, JSON.stringify({ items: cachedShoppingItems, updatedAt: Date.now() }));
    renderShoppingFromCache();
  }

  function renderShoppingFromCache() {
    const active = [];
    const done = [];
    (cachedShoppingItems || []).forEach((it) => {
      if (!it || !it.title) return;
      const entry = {
        id: String(it.id || ''),
        title: String(it.title || '').trim(),
        completed: Boolean(it.isCompleted || it.status === 'done'),
        createdBy: String(it.addedBy || ''),
        date: String(it.date || '').trim(),
        place: String(it.place || '').trim(),
        memo: String(it.memo || '').trim()
      };
      if (entry.completed) done.push(entry);
      else active.push(entry);
    });
    renderShoppingUI({ shoppingActive: active, shoppingDone: done });
  }

  async function postShoppingGas(action, payload = {}, timeoutMs = 20000) {
    const cfg = loadHubConfig();
    if (!cfg.gasUrl) throw new Error('GAS URLが設定されていません');
    const res = await fetchWithTimeout(cfg.gasUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify(Object.assign({ action, passcode: cfg.passcode }, payload || {}))
    }, timeoutMs);
    const data = await res.json();
    if (!data || data.status !== 'ok') {
      throw new Error((data && data.message) || '買い物リストの更新に失敗しました');
    }
    return data;
  }

  async function migrateLegacyPaircalShoppingOnce() {
    if (localStorage.getItem(HUB_SHOPPING_MIGRATED_KEY)) return null;
    try {
      const pStore = await loadPaircalStore(true);
      const legacyOpen = Object.values((pStore && pStore.events) || {}).filter((ev) => (
        ev && !ev.deletedAt && !ev.isCompleted && isShoppingEvent(ev)
      ));
      if (legacyOpen.length === 0) {
        safeSetLs(HUB_SHOPPING_MIGRATED_KEY, '1');
        return null;
      }
      const batch = legacyOpen.map((ev) => {
        const parsed = parseShoppingTodoEntryClient(ev.title, ev.memo);
        return {
          title: parsed.title,
          place: String(ev.shoppingPlace || parsed.place || '').trim(),
          date: (ev.shoppingHasDate && ev.date) ? String(ev.date).slice(0, 10) : '',
          memo: parsed.memo,
          addedBy: ev.createdBy === 'partnerB' ? 'さや' : 'ゆうと',
          sourceId: 'migrate:' + String(ev.id || '')
        };
      }).filter((x) => x.title);
      if (batch.length === 0) {
        safeSetLs(HUB_SHOPPING_MIGRATED_KEY, '1');
        return null;
      }
      const res = await postShoppingGas('shoppingAdd', { items: batch, addedBy: 'migration' }, 25000);
      safeSetLs(HUB_SHOPPING_MIGRATED_KEY, '1');
      return Array.isArray(res.items) ? res.items : null;
    } catch (err) {
      console.warn('[ShoppingStore] legacy migration skipped:', err && err.message);
      return null;
    }
  }

  async function drainSayaGoogleTodoIfConfigured(forceDrain = false) {
    const now = Date.now();
    if (sayaDrainInFlight) return 0;
    if (!forceDrain && lastSayaDrainAt && (now - lastSayaDrainAt) < 55000) return 0;
    sayaDrainInFlight = true;
    lastSayaDrainAt = now;
    try {
      const { urlB } = await readPaircalGcalGasUrls();
      if (!urlB || !urlB.startsWith('http')) return 0;
      const pullRes = await fetchWithTimeout(urlB, {
        method: 'POST',
        headers: { 'Content-Type': 'text/plain;charset=utf-8' },
        body: JSON.stringify({ action: 'sync', tasksOnly: true, syncTasks: true })
      }, 15000);
      const pullData = await pullRes.json().catch(() => null);
      const remoteTasks = (pullData && Array.isArray(pullData.remoteTasks)) ? pullData.remoteTasks : [];
      const openShopTasks = remoteTasks.filter((t) => {
        if (!t || !t.googleTaskId || t.isCompleted) return false;
        const listTitle = String(t.googleTaskListTitle || '').trim();
        const rawTitle = String(t.title || '').trim();
        const rawMemo = String(t.memo || '').trim();
        return /買い物|買う|ショッピング/i.test(listTitle)
          || /^(?:🛒|🛍️)/.test(rawTitle)
          || rawMemo.includes('[PAIRCAL_SHOPPING:');
      });
      if (openShopTasks.length === 0) return 0;

      const toAdd = openShopTasks.map((t) => {
        const parsed = parseShoppingTodoEntryClient(t.title, t.memo);
        return {
          title: parsed.title,
          place: parsed.place,
          date: t.date ? String(t.date).slice(0, 10) : '',
          memo: parsed.memo,
          addedBy: 'さや(Gemini)',
          sourceId: 'saya:' + String(t.googleTaskId)
        };
      }).filter((x) => x.title);
      if (toAdd.length === 0) return 0;

      const addRes = await postShoppingGas('shoppingAdd', { items: toAdd, addedBy: 'さや(Gemini)' }, 20000);
      if (Array.isArray(addRes.items) && shoppingMutationInFlight === 0) {
        saveShoppingCache(addRes.items);
      }

      // 03_買い物リストへ吸い上げ成功後、さやのGoogle ToDo側を即「完了」にして二度と衝突・復活させない
      const nowIso = new Date().toISOString();
      const taskUpserts = openShopTasks.map((t) => ({
        id: String(t.id || ('saya_drain_' + t.googleTaskId)),
        googleTaskId: String(t.googleTaskId),
        googleTaskListId: String(t.googleTaskListId || '@default'),
        title: String(t.title || ''),
        memo: String(t.memo || ''),
        isCompleted: true,
        updatedAt: nowIso
      }));
      await fetchWithTimeout(urlB, {
        method: 'POST',
        headers: { 'Content-Type': 'text/plain;charset=utf-8' },
        body: JSON.stringify({
          action: 'sync',
          tasksOnly: true,
          syncTasks: true,
          taskUpserts
        })
      }, 15000).catch(() => {});

      return addRes.addedCount || 0;
    } catch (err) {
      console.warn('[ShoppingStore] Saya ToDo drain skip:', err && err.message);
      return 0;
    } finally {
      sayaDrainInFlight = false;
    }
  }

  async function fetchShoppingListFromGas({ forceDrain = false, silent = true } = {}) {
    const cfg = loadHubConfig();
    if (!cfg.gasUrl) return null;
    if (shoppingFetchInFlight) return shoppingFetchInFlight;

    shoppingFetchInFlight = (async () => {
      try {
        const qs = new URLSearchParams({ action: 'shoppingList', passcode: cfg.passcode });
        if (forceDrain) qs.set('forceDrain', '1');
        const res = await fetchWithTimeout(cfg.gasUrl + '?' + qs.toString(), { method: 'GET' }, 20000);
        const data = await res.json();
        if (data && data.status === 'ok' && Array.isArray(data.items)) {
          let finalItems = data.items;
          if (finalItems.length === 0 && !localStorage.getItem(HUB_SHOPPING_MIGRATED_KEY)) {
            const migrated = await migrateLegacyPaircalShoppingOnce();
            if (Array.isArray(migrated) && migrated.length > 0) finalItems = migrated;
          } else if (finalItems.length > 0 && !localStorage.getItem(HUB_SHOPPING_MIGRATED_KEY)) {
            safeSetLs(HUB_SHOPPING_MIGRATED_KEY, '1');
          }
          if (shoppingMutationInFlight === 0) {
            saveShoppingCache(finalItems);
          }
        }
        // さやのGemini（Google ToDo）も裏で吸い上げ
        void drainSayaGoogleTodoIfConfigured(forceDrain);
        return data;
      } catch (err) {
        if (!silent) showToast('買い物リストの取得に失敗しました: ' + (err && err.message ? err.message : '通信エラー'));
        return null;
      } finally {
        shoppingFetchInFlight = null;
        setShoppingSyncBusy(false);
      }
    })();

    return shoppingFetchInFlight;
  }

  async function addShoppingItemsBatch(rawItems, opts = {}) {
    const list = (Array.isArray(rawItems) ? rawItems : []).map((sd) => ({
      title: cleanShoppingTitleClient(typeof sd === 'string' ? sd : (sd && sd.title)),
      date: (sd && sd.date && /^\d{4}-\d{2}-\d{2}$/.test(String(sd.date))) ? String(sd.date) : '',
      place: String((sd && sd.place) || '').trim(),
      memo: String((sd && sd.memo) || '').trim(),
      addedBy: (sd && sd.addedBy) || getMyShoppingActorName()
    })).filter((x) => x.title);
    if (list.length === 0) return { addedCount: 0 };

    const prevSnapshot = cachedShoppingItems.slice();
    const nowIso = new Date().toISOString();
    const existingOpenKeys = new Set(
      cachedShoppingItems.filter((it) => it && !it.isCompleted).map((it) => normalizeItemKey(it.title))
    );
    const optimistic = cachedShoppingItems.slice();
    list.forEach((it, idx) => {
      const k = normalizeItemKey(it.title);
      if (k && existingOpenKeys.has(k)) return;
      if (k) existingOpenKeys.add(k);
      optimistic.unshift({
        id: 'tmp_shop_' + Date.now() + '_' + idx,
        title: it.title,
        status: 'open',
        isCompleted: false,
        place: it.place,
        date: it.date,
        hasDate: Boolean(it.date),
        memo: it.memo,
        addedBy: it.addedBy,
        createdAt: nowIso,
        updatedAt: nowIso,
        completedAt: ''
      });
    });
    saveShoppingCache(optimistic);

    shoppingMutationInFlight++;
    try {
      const res = await postShoppingGas('shoppingAdd', { items: list, addedBy: getMyShoppingActorName() });
      if (Array.isArray(res.items)) saveShoppingCache(res.items);
      return res;
    } catch (err) {
      saveShoppingCache(prevSnapshot);
      if (!opts.silent) showToast('買い物リストへの追加に失敗しました');
      throw err;
    } finally {
      shoppingMutationInFlight = Math.max(0, shoppingMutationInFlight - 1);
    }
  }

  async function handleHomeAddShopping(title, opts = {}) {
    const clean = cleanShoppingTitleClient(title);
    if (!clean) return;
    if (opts.skipGas) {
      void fetchShoppingListFromGas({ forceDrain: false });
      return;
    }
    const buyDate = (opts.date && /^\d{4}-\d{2}-\d{2}$/.test(String(opts.date))) ? String(opts.date) : '';
    const hasBuyDate = Boolean((opts.hasDate !== false) && buyDate);
    const placeStr = String(opts.place || '').trim();
    const memoStr = String(opts.memo || '').trim();

    const targetKey = normalizeItemKey(clean);
    const dup = cachedShoppingItems.find((it) => it && !it.isCompleted && normalizeItemKey(it.title) === targetKey);
    if (dup && !hasBuyDate && !placeStr && !memoStr) {
      if (!opts.silentDup) showToast(`🛒 「${clean}」はすでに買い物リストにあります`);
      return;
    }

    const prevSnapshot = cachedShoppingItems.slice();
    const nowIso = new Date().toISOString();
    const nextList = cachedShoppingItems.slice();
    if (dup) {
      const idx = nextList.findIndex((x) => x.id === dup.id);
      if (idx >= 0) {
        nextList[idx] = Object.assign({}, dup, {
          date: hasBuyDate ? buyDate : dup.date,
          place: placeStr || dup.place,
          memo: memoStr || dup.memo,
          updatedAt: nowIso
        });
      }
    } else {
      nextList.unshift({
        id: 'tmp_shop_' + Date.now() + '_' + Math.random().toString(36).slice(2, 6),
        title: clean,
        status: 'open',
        isCompleted: false,
        place: placeStr,
        date: hasBuyDate ? buyDate : '',
        hasDate: hasBuyDate,
        memo: memoStr,
        addedBy: getMyShoppingActorName(),
        createdAt: nowIso,
        updatedAt: nowIso,
        completedAt: ''
      });
    }
    saveShoppingCache(nextList);
    if (!opts.silent) {
      showToast(dup ? `🛒 「${clean}」を更新しました` : `🛒 「${clean}」を共有買い物リストに追加しました`);
    }

    shoppingMutationInFlight++;
    try {
      const res = await postShoppingGas('shoppingAdd', {
        title: clean,
        date: hasBuyDate ? buyDate : '',
        place: placeStr,
        memo: memoStr,
        addedBy: getMyShoppingActorName()
      });
      if (Array.isArray(res.items)) saveShoppingCache(res.items);
    } catch (err) {
      saveShoppingCache(prevSnapshot);
      showToast('追加の保存に失敗しました。通信を確認してもう一度お試しください');
    } finally {
      shoppingMutationInFlight = Math.max(0, shoppingMutationInFlight - 1);
    }
  }

  async function handleHomeToggleShopping(id, completed) {
    const target = cachedShoppingItems.find((it) => it && it.id === id);
    if (!target) return;
    if (String(id).startsWith('tmp_shop_')) {
      showToast('登録を保存中です。少し待ってからもう一度押してください');
      return;
    }
    const title = String(target.title || '').trim();
    const prevSnapshot = cachedShoppingItems.slice();
    const nowIso = new Date().toISOString();
    const wantDone = Boolean(completed);
    const nextList = cachedShoppingItems.map((it) => (
      it && it.id === id
        ? Object.assign({}, it, {
            isCompleted: wantDone,
            status: wantDone ? 'done' : 'open',
            updatedAt: nowIso,
            completedAt: wantDone ? nowIso : ''
          })
        : it
    ));
    saveShoppingCache(nextList);
    showToast(wantDone ? `✓ 「${title}」を購入済みにしました` : `「${title}」を未購入に戻しました`);

    shoppingMutationInFlight++;
    try {
      const res = await postShoppingGas('shoppingToggle', {
        id,
        completed: wantDone,
        updatedBy: getMyShoppingActorName()
      });
      if (Array.isArray(res.items)) saveShoppingCache(res.items);
      if (wantDone) {
        const cfg = loadHubConfig();
        refreshGasSummaryCards(cfg, true);
        if (frameReady.recipe) reloadFrame('recipe');
      }
    } catch (err) {
      saveShoppingCache(prevSnapshot);
      showToast('更新に失敗しました。通信を確認してもう一度お試しください');
    } finally {
      shoppingMutationInFlight = Math.max(0, shoppingMutationInFlight - 1);
    }
  }

  async function handleHomeUpdateShopping(id, { title, date, place, memo }) {
    const target = cachedShoppingItems.find((it) => it && it.id === id);
    if (!target) return false;
    const prevSnapshot = cachedShoppingItems.slice();
    const nowIso = new Date().toISOString();
    const clean = cleanShoppingTitleClient(title) || target.title;
    const nextList = cachedShoppingItems.map((it) => (
      it && it.id === id
        ? Object.assign({}, it, {
            title: clean,
            date: String(date || '').trim(),
            hasDate: Boolean(date),
            place: String(place || '').trim(),
            memo: String(memo || '').trim(),
            updatedAt: nowIso
          })
        : it
    ));
    saveShoppingCache(nextList);
    showToast(`✏️ 「${clean}」を更新しました`);

    shoppingMutationInFlight++;
    try {
      const res = await postShoppingGas('shoppingUpdate', {
        id,
        title: clean,
        date: String(date || '').trim(),
        place: String(place || '').trim(),
        memo: String(memo || '').trim()
      });
      if (Array.isArray(res.items)) saveShoppingCache(res.items);
      return true;
    } catch (err) {
      saveShoppingCache(prevSnapshot);
      showToast('編集の保存に失敗しました');
      return false;
    } finally {
      shoppingMutationInFlight = Math.max(0, shoppingMutationInFlight - 1);
    }
  }

  async function handleHomeRemoveShoppingByTitle(rawTitle) {
    const targetKey = normalizeItemKey(rawTitle);
    if (!targetKey) return;
    const prevSnapshot = cachedShoppingItems.slice();
    const nextList = cachedShoppingItems.filter((it) => !(it && !it.isCompleted && normalizeItemKey(it.title) === targetKey));
    if (nextList.length !== prevSnapshot.length) saveShoppingCache(nextList);
    shoppingMutationInFlight++;
    try {
      const res = await postShoppingGas('shoppingDelete', { title: rawTitle });
      if (Array.isArray(res.items)) saveShoppingCache(res.items);
    } catch (err) {
      saveShoppingCache(prevSnapshot);
    } finally {
      shoppingMutationInFlight = Math.max(0, shoppingMutationInFlight - 1);
    }
  }

  async function handleHomeClearAllDoneShopping() {
    const targets = cachedShoppingItems.filter((it) => it && it.isCompleted);
    if (targets.length === 0) {
      showToast('購入済みの買い物アイテムはありません');
      return;
    }
    const ok = await showHubConfirm(`購入済みの買い物アイテム ${targets.length} 件をすべて削除しますか？\n（ゆうと・さや両方から消えます）`, 'すべて削除');
    if (!ok) return;
    const prevSnapshot = cachedShoppingItems.slice();
    saveShoppingCache(cachedShoppingItems.filter((it) => it && !it.isCompleted));
    showToast(`🗑️ 購入済みの買い物 ${targets.length} 件を削除しました`);

    shoppingMutationInFlight++;
    try {
      const res = await postShoppingGas('shoppingClearDone', {});
      if (Array.isArray(res.items)) saveShoppingCache(res.items);
    } catch (err) {
      saveShoppingCache(prevSnapshot);
      showToast('一括削除に失敗しました');
    } finally {
      shoppingMutationInFlight = Math.max(0, shoppingMutationInFlight - 1);
    }
  }

  async function handleHomeClearAllUnboughtShopping() {
    const targets = cachedShoppingItems.filter((it) => it && !it.isCompleted);
    if (targets.length === 0) {
      showToast('未購入の買い物アイテムはありません');
      return;
    }
    const ok = await showHubConfirm(`未購入の買い物アイテム ${targets.length} 件をすべて消しますか？\n（ゆうと・さや両方から消えます）`, 'すべて消す');
    if (!ok) return;
    const prevSnapshot = cachedShoppingItems.slice();
    saveShoppingCache(cachedShoppingItems.filter((it) => it && it.isCompleted));
    showToast(`🗑️ 未購入の買い物 ${targets.length} 件を消去しました`);

    shoppingMutationInFlight++;
    try {
      const res = await postShoppingGas('shoppingClearOpen', {});
      if (Array.isArray(res.items)) saveShoppingCache(res.items);
    } catch (err) {
      saveShoppingCache(prevSnapshot);
      showToast('一括消去に失敗しました');
    } finally {
      shoppingMutationInFlight = Math.max(0, shoppingMutationInFlight - 1);
    }
  }

  async function repairExistingFlyerAndShoppingDataOnce() {
    return;
  }

  async function handleHomeDeleteShopping(id) {
    const target = cachedShoppingItems.find((it) => it && it.id === id);
    if (!target) return;
    const title = String(target.title || 'この項目').trim();
    const ok = await showHubConfirm(`買い物リストから「${title}」を消しますか？`, '消す');
    if (!ok) return;
    const prevSnapshot = cachedShoppingItems.slice();
    saveShoppingCache(cachedShoppingItems.filter((it) => it && it.id !== id));
    showToast('買い物アイテムを削除しました');

    shoppingMutationInFlight++;
    try {
      const res = await postShoppingGas('shoppingDelete', { id });
      if (Array.isArray(res.items)) saveShoppingCache(res.items);
    } catch (err) {
      saveShoppingCache(prevSnapshot);
      showToast('削除の保存に失敗しました');
    } finally {
      shoppingMutationInFlight = Math.max(0, shoppingMutationInFlight - 1);
    }
  }

  const SHOPPING_FAST_POLL_MS = 60000;
  const SHOPPING_FAST_SYNC_COOLDOWN_MS = 15000;
  let shoppingFastPollTimer = null;
  let lastFastShoppingSyncAt = 0;
  let shoppingSyncBusyTimer = null;

  function setShoppingSyncBusy(isBusy) {
    clearTimeout(shoppingSyncBusyTimer);
    const pill = document.getElementById('homeShopQuickSyncBtn');
    const bottomBtn = document.getElementById('homeShopSyncBtn');
    if (pill) {
      pill.classList.toggle('syncing', !!isBusy);
      pill.textContent = isBusy ? '⏳ 同期中' : '🔄 更新';
    }
    if (bottomBtn) {
      bottomBtn.textContent = isBusy ? '⏳ 同期中...' : '🔄 最新化';
    }
    if (isBusy) {
      shoppingSyncBusyTimer = setTimeout(() => {
        setShoppingSyncBusy(false);
      }, 6500);
    }
  }

  function triggerFastShoppingSync(force = false) {
    const now = Date.now();
    if (!force && lastFastShoppingSyncAt && (now - lastFastShoppingSyncAt) < SHOPPING_FAST_SYNC_COOLDOWN_MS) {
      return false;
    }
    lastFastShoppingSyncAt = now;
    setShoppingSyncBusy(true);
    void fetchShoppingListFromGas({ forceDrain: force, silent: !force });
    return true;
  }

  function updateShoppingFastPollTimer() {
    const shouldPoll = (
      currentTab === 'home' &&
      currentHomeSub === 'shopping' &&
      typeof document !== 'undefined' &&
      document.visibilityState === 'visible'
    );
    if (!shouldPoll) {
      if (shoppingFastPollTimer) {
        clearInterval(shoppingFastPollTimer);
        shoppingFastPollTimer = null;
      }
      return;
    }
    if (!shoppingFastPollTimer) {
      shoppingFastPollTimer = setInterval(() => {
        if (currentTab !== 'home' || currentHomeSub !== 'shopping' || document.visibilityState !== 'visible') {
          updateShoppingFastPollTimer();
          return;
        }
        triggerFastShoppingSync(false);
      }, SHOPPING_FAST_POLL_MS);
    }
  }

  // =========================================================
  // 🏷️ 底値・価格推移メモ（レシート自動連動＋単価換算＋過去推移グラフ）
  // =========================================================
  const HUB_PRICE_MEMO_CACHE_KEY = 'ashiato_price_memo_cache_v1';
  let cachedPriceMemos = (() => {
    try {
      const raw = localStorage.getItem(HUB_PRICE_MEMO_CACHE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) return parsed;
        if (parsed && Array.isArray(parsed.items)) return parsed.items;
      }
    } catch (ignore) {}
    return [];
  })();
  let lastPriceMemoFetchAt = 0;
  let priceMemoFetchInFlight = null;
  let homePriceShowAll = false;
  let activePriceDetailKey = '';
  let activePriceDetailMode = 'unit'; // 'unit' | 'total'
  let editingPriceMemoId = '';

  const PRICE_SYNONYM_MAP = {
    'たまご': '卵',
    '玉子': '卵',
    'ぎゅうにゅう': '牛乳',
    'ぶたこま': '豚こま肉',
    'ぶたこまぎれ': '豚こま肉',
    '豚こま': '豚こま肉',
    '豚こま切れ': '豚こま肉',
    '豚小間': '豚こま肉',
    'とりもも': '鶏もも肉',
    '鶏もも': '鶏もも肉',
    'とりむね': '鶏むね肉',
    '鶏むね': '鶏むね肉',
    'とうふ': '豆腐',
    'なっとう': '納豆',
    'しょくぱん': '食パン',
    'といれっとぺーぱー': 'トイレットペーパー',
    'てぃっしゅ': 'ティッシュ'
  };

  function kataToHiraClient(str) {
    return String(str || '').replace(/[\u30a1-\u30f6]/g, (ch) => String.fromCharCode(ch.charCodeAt(0) - 0x60));
  }

  function normalizePriceSearchText(raw) {
    let s = String(raw || '').normalize('NFKC').toLowerCase().trim();
    s = kataToHiraClient(s);
    s = s.replace(/[\s\u3000・\-ー_\/（）()【】\[\]「」]/g, '');
    return s;
  }

  function normalizePriceItemKey(raw) {
    let s = String(raw || '').normalize('NFKC').trim();
    s = s.replace(/^(?:🛒|🛍️?|🏷️)\s*/g, '').trim();
    // 末尾の容量表記（300g, 1000ml, 1L, 10個, 12R 等）を落として同一品目を束ねる
    s = s.replace(/\s*\d+(?:\.\d+)?\s*(?:kg|g|ml|l|cc|個|コ|玉|本|ロール|r|枚|袋|パック|入|p)\s*$/i, '').trim();
    const hira = normalizePriceSearchText(s);
    if (PRICE_SYNONYM_MAP[s]) return normalizePriceSearchText(PRICE_SYNONYM_MAP[s]);
    if (PRICE_SYNONYM_MAP[hira]) return normalizePriceSearchText(PRICE_SYNONYM_MAP[hira]);
    return hira;
  }

  function fmtPriceNum(val) {
    const n = Number(val);
    if (!isFinite(n)) return '0';
    if (n >= 100 || Math.abs(n - Math.round(n)) < 0.05) {
      return Math.round(n).toLocaleString('ja-JP');
    }
    return (Math.round(n * 10) / 10).toLocaleString('ja-JP');
  }

  function computePriceUnitInfo(price, rawUnitAmount, rawUnitType) {
    const p = Number(price || 0);
    let amt = Number(rawUnitAmount || 0);
    let ut = String(rawUnitType || '').trim();
    const utLow = ut.toLowerCase();
    if (utLow === 'kg') {
      amt = Math.round(amt * 1000 * 10) / 10;
      ut = 'g';
    } else if (utLow === 'l') {
      amt = Math.round(amt * 1000 * 10) / 10;
      ut = 'ml';
    }
    if (!isFinite(p) || p <= 0 || !isFinite(amt) || amt <= 0 || !ut) {
      return { hasUnit: false, unitType: '', unitAmount: 0, unitPrice: null, baseLabel: '', formattedUnit: '', amountLabel: '' };
    }
    let unitPrice = 0;
    let baseLabel = '';
    if (ut === 'g') {
      unitPrice = Math.round((p / amt) * 100 * 10) / 10;
      baseLabel = '100g';
    } else if (ut === 'ml') {
      unitPrice = Math.round((p / amt) * 100 * 10) / 10;
      baseLabel = '100ml';
    } else {
      unitPrice = Math.round((p / amt) * 10) / 10;
      baseLabel = '1' + ut;
    }
    const amtLabel = (ut === 'g' && amt >= 1000 && amt % 1000 === 0)
      ? `${amt / 1000}kg`
      : (ut === 'ml' && amt >= 1000 && amt % 100 === 0)
        ? `${amt / 1000}L`
        : `${amt}${ut}`;
    return {
      hasUnit: true,
      unitType: ut,
      unitAmount: amt,
      unitPrice,
      baseLabel,
      formattedUnit: `¥${fmtPriceNum(unitPrice)}/${baseLabel}`,
      amountLabel: amtLabel
    };
  }

  function formatShortDateMd(ymd) {
    const m = String(ymd || '').match(/^\d{4}-(\d{1,2})-(\d{1,2})/);
    if (!m) return String(ymd || '');
    return `${Number(m[1])}/${Number(m[2])}`;
  }

  function groupPriceMemos(items) {
    const map = new Map();
    (items || []).forEach((it) => {
      if (!it || !it.name || Number(it.price || 0) <= 0) return;
      const key = normalizePriceItemKey(it.name);
      if (!key) return;
      const uInfo = computePriceUnitInfo(it.price, it.unitAmount, it.unitType);
      const enriched = Object.assign({}, it, { _key: key, _unit: uInfo });
      if (!map.has(key)) {
        map.set(key, {
          key,
          displayName: it.name,
          entries: []
        });
      }
      map.get(key).entries.push(enriched);
    });

    const groups = [];
    map.forEach((g) => {
      g.entries.sort((a, b) => {
        if (a.date !== b.date) return String(b.date || '').localeCompare(String(a.date || ''));
        return String(b.updatedAt || '').localeCompare(String(a.updatedAt || ''));
      });
      // 代表名は最新の統一品名を使用
      g.displayName = g.entries[0].name;
      g.latest = g.entries[0];

      // 最も多く使われている単位を主比較単位とする
      const unitCounts = {};
      g.entries.forEach((e) => {
        if (e._unit.hasUnit) {
          unitCounts[e._unit.unitType] = (unitCounts[e._unit.unitType] || 0) + 1;
        }
      });
      let dominantUnitType = '';
      let maxCnt = 0;
      Object.keys(unitCounts).forEach((ut) => {
        if (unitCounts[ut] > maxCnt) {
          maxCnt = unitCounts[ut];
          dominantUnitType = ut;
        }
      });
      g.dominantUnitType = dominantUnitType;
      g.unitEntries = dominantUnitType
        ? g.entries.filter((e) => e._unit.hasUnit && e._unit.unitType === dominantUnitType)
        : [];
      g.hasUnitComparable = g.unitEntries.length > 0;

      // 底値（単価比較可能なら単価ベース、なければ支払額ベース）
      if (g.hasUnitComparable) {
        g.bestUnit = g.unitEntries.reduce((min, e) => (e._unit.unitPrice < min._unit.unitPrice ? e : min), g.unitEntries[0]);
        g.avgUnit = Math.round((g.unitEntries.reduce((s, e) => s + e._unit.unitPrice, 0) / g.unitEntries.length) * 10) / 10;
      } else {
        g.bestUnit = null;
        g.avgUnit = null;
      }
      g.bestTotal = g.entries.reduce((min, e) => (e.price < min.price ? e : min), g.entries[0]);
      g.avgTotal = Math.round(g.entries.reduce((s, e) => s + e.price, 0) / g.entries.length);
      g.bestPrimary = g.bestUnit || g.bestTotal;
      groups.push(g);
    });

    groups.sort((a, b) => String(b.latest.date || '').localeCompare(String(a.latest.date || '')));
    return groups;
  }

  function findPriceHintForTitle(rawTitle) {
    if (!cachedPriceMemos || cachedPriceMemos.length === 0) return '';
    const key = normalizePriceItemKey(rawTitle);
    if (!key) return '';
    const groups = groupPriceMemos(cachedPriceMemos);
    const hit = groups.find((g) => g.key === key);
    if (!hit) return '';
    const b = hit.bestPrimary;
    const priceStr = (hit.hasUnitComparable && b._unit.hasUnit)
      ? `${b._unit.formattedUnit}（${b._unit.amountLabel} ¥${b.price.toLocaleString('ja-JP')}）`
      : `¥${b.price.toLocaleString('ja-JP')}`;
    return `底値 ${priceStr}・${b.storeName || ''}`;
  }

  function savePriceMemoCache(items) {
    cachedPriceMemos = Array.isArray(items) ? items : [];
    safeSetLs(HUB_PRICE_MEMO_CACHE_KEY, JSON.stringify({ items: cachedPriceMemos, updatedAt: Date.now() }));
    renderHomePriceMemoCard();
    renderShoppingFromCache();
    if (activePriceDetailKey) {
      const modal = document.getElementById('hubPriceDetailModal');
      if (modal && !modal.hidden) renderPriceDetailModal();
    }
  }

  async function fetchPriceMemosFromGas(force = false) {
    const cfg = loadHubConfig();
    if (!cfg.gasUrl) return null;
    const now = Date.now();
    if (!force && lastPriceMemoFetchAt && (now - lastPriceMemoFetchAt) < 60000) return null;
    if (priceMemoFetchInFlight) return priceMemoFetchInFlight;
    lastPriceMemoFetchAt = now;

    priceMemoFetchInFlight = (async () => {
      try {
        const qs = new URLSearchParams({ action: 'priceMemos', passcode: cfg.passcode });
        const res = await fetchWithTimeout(cfg.gasUrl + '?' + qs.toString(), { method: 'GET' }, 20000);
        const data = await res.json();
        if (data && data.status === 'ok' && Array.isArray(data.items)) {
          savePriceMemoCache(data.items);
        }
        return data;
      } catch (ignore) {
        return null;
      } finally {
        priceMemoFetchInFlight = null;
      }
    })();
    return priceMemoFetchInFlight;
  }

  let activePriceCategory = '';
  const PRICE_MEMO_CAT_ORDER = [
    { id: 'meat', label: '🥩 肉' },
    { id: 'fish', label: '🐟 魚介' },
    { id: 'veg', label: '🥬 野菜・果物' },
    { id: 'dairy', label: '🥛 卵・乳・大豆' },
    { id: 'staple', label: '🍚 主食・パン・麺' },
    { id: 'seasoning', label: '🧂 調味料・油' },
    { id: 'drink', label: '🥤 飲料・お菓子' },
    { id: 'daily', label: '🧻 日用品' },
    { id: 'other', label: '📦 その他' }
  ];

  function mapFridgeCategoryToPriceCat(rawCat) {
    const c = String(rawCat || '').trim();
    if (!c) return '';
    if (c.includes('肉')) return 'meat';
    if (c.includes('魚')) return 'fish';
    if (c.includes('野菜') || c.includes('きのこ') || c.includes('果物')) return 'veg';
    if (c.includes('卵') || c.includes('乳') || c.includes('大豆')) return 'dairy';
    if (c.includes('主食') || c.includes('パン') || c.includes('麺')) return 'staple';
    if (c.includes('調味') || c.includes('油')) return 'seasoning';
    return '';
  }

  function inferPriceMemoCategory(group, fridgeCatMap) {
    if (fridgeCatMap && fridgeCatMap.has(group.key)) {
      const mapped = fridgeCatMap.get(group.key);
      if (mapped) return mapped;
    }
    const sample = [group.displayName].concat(
      (group.entries || []).slice(0, 2).map((e) => `${e.name || ''} ${e.receiptText || ''}`)
    ).join(' ');
    const norm = normalizePriceSearchText(sample);
    if (/(豚|鶏|鳥|牛|ひき肉|挽肉|ﾐﾝﾁ|みんち|ﾍﾞｰｺﾝ|べーこん|ｳｲﾝﾅｰ|ういんなー|ﾊﾑ|はむ|ｿｰｾｰｼﾞ|そーせーじ|もも肉|むね肉|ささみ|豚ﾊﾞﾗ|豚こま|豚ろーす)/.test(norm)) return 'meat';
    if (/(鮭|さけ|しゃけ|さば|鯖|あじ|ぶり|まぐろ|えび|海老|いか|たこ|しらす|ちくわ|かまぼこ|つな|ﾂﾅ|魚|刺身|干物|かにかま)/.test(norm)) return 'fish';
    if (/(卵|たまご|牛乳|みるく|よーぐると|ちーず|ばたー|豆腐|とうふ|納豆|なっとう|油揚げ|厚揚げ|豆乳|生くりーむ|まーがりん|ちーず)/.test(norm)) return 'dairy';
    if (/(玉ねぎ|たまねぎ|きゃべつ|にんじん|人参|じゃがいも|もやし|とまと|きゅうり|ほうれん草|小松菜|ねぎ|白菜|大根|れたす|ぶろっこりー|ぴーまん|なす|かぼちゃ|ごぼう|れんこん|きのこ|しめじ|えのき|まいたけ|しいたけ|りんご|ばなな|みかん|いちご|ぶどう|きうい|なし|もも|野菜|さらだ)/.test(norm)) return 'veg';
    if (/(米|こめ|ぱん|食ぱん|うどん|そば|ぱすた|すぱげってぃ|らーめん|焼きそば|餅|もち|おーとみーる|小麦粉|薄力粉|強力粉|しりある|ぐらのーら|中華麺)/.test(norm)) return 'staple';
    if (/(醤油|しょうゆ|みそ|味噌|砂糖|塩|酢|みりん|料理酒|めんつゆ|まよねーず|けちゃっぷ|そーす|どれっしんぐ|油|おりーぶおいる|ごま油|だし|こんそめ|かれーるー|しちゅー|わさび|からし|しょうが|にんにく|こしょう|ぽん酢|焼肉のたれ|つゆ)/.test(norm)) return 'seasoning';
    if (/(お茶|緑茶|麦茶|こーひー|紅茶|水|炭酸|じゅーす|びーる|ちゅーはい|ちょこ|くっきー|ぽてとちっぷす|あいす|菓子|すなっく|せんべい|ぐみ|きゃんでぃ|けーき|ぷりん|ぜりー|飲料)/.test(norm)) return 'drink';
    if (/(といれっとぺーぱー|てぃっしゅ|洗剤|柔軟剤|しゃんぷー|りんす|こんでぃしょなー|ぼでぃそーぷ|歯磨き|歯ぶらし|らっぷ|あるみほいる|ごみ袋|ゴミ袋|すぽんじ|きっちんぺーぱー|電池|ますく|うぇっとてぃっしゅ|漂白剤|おむつ|石鹸|せっけん|はんどそーぷ|消臭|除菌|入浴剤|日用品)/.test(norm)) return 'daily';
    return 'other';
  }

  function renderHomePriceMemoCard() {
    const listEl = document.getElementById('homePriceList');
    const moreBtn = document.getElementById('homePriceShowMoreBtn');
    const searchEl = document.getElementById('homePriceSearchInput');
    const catBarEl = document.getElementById('homePriceCatBar');
    const countBadgeEl = document.getElementById('homePriceCountBadge');
    if (!listEl) return;

    const rawQ = String((searchEl && searchEl.value) || '').trim();
    const normQ = normalizePriceSearchText(rawQ);
    const allGroups = groupPriceMemos(cachedPriceMemos);

    if (countBadgeEl) {
      if (allGroups.length > 0) {
        countBadgeEl.hidden = false;
        countBadgeEl.textContent = `${allGroups.length}品`;
      } else {
        countBadgeEl.hidden = true;
      }
    }

    if (allGroups.length === 0) {
      if (catBarEl) {
        catBarEl.hidden = true;
        catBarEl.innerHTML = '';
      }
      listEl.innerHTML = '<div class="dash-muted" style="padding:4px 2px;">レシートを読み込むか「＋ 記録」で底値・価格推移が自動で貯まります</div>';
      if (moreBtn) moreBtn.hidden = true;
      return;
    }

    // 冷蔵庫マスタからカテゴリ照合マップを構築
    const fridgeCatMap = new Map();
    try {
      const inv = readBestCachedFridgeInventory();
      if (Array.isArray(inv)) {
        inv.forEach((it) => {
          if (!it || !it.name) return;
          const mapped = mapFridgeCategoryToPriceCat(it.category);
          if (mapped) fridgeCatMap.set(normalizePriceItemKey(it.name), mapped);
        });
      }
    } catch (ignore) {}

    const catCounts = {};
    allGroups.forEach((g) => {
      g._catId = inferPriceMemoCategory(g, fridgeCatMap);
      catCounts[g._catId] = (catCounts[g._catId] || 0) + 1;
    });

    if (activePriceCategory && !catCounts[activePriceCategory]) {
      activePriceCategory = '';
    }

    if (catBarEl) {
      const chips = PRICE_MEMO_CAT_ORDER
        .filter((c) => catCounts[c.id] > 0)
        .map((c) => {
          const isAct = !normQ && activePriceCategory === c.id;
          return `<button type="button" class="home-price-cat-chip${isAct ? ' active' : ''}" data-price-cat="${c.id}"><span>${c.label}</span><span class="home-price-cat-cnt">${catCounts[c.id]}</span></button>`;
        });
      catBarEl.innerHTML = chips.join('');
      catBarEl.hidden = chips.length === 0;
    }

    // 普段（未検索 ＆ カテゴリ未選択）は一覧を出さず超スッキリ省スペース表示
    if (!normQ && !activePriceCategory) {
      listEl.innerHTML = '<div class="home-price-idle-hint">検索するか上のカテゴリをタップすると底値・価格推移を表示します</div>';
      if (moreBtn) moreBtn.hidden = true;
      return;
    }

    const filtered = normQ
      ? allGroups.filter((g) => {
          if (normalizePriceSearchText(g.displayName).includes(normQ)) return true;
          if (g.key.includes(normQ)) return true;
          return g.entries.some((e) => (
            normalizePriceSearchText(e.storeName).includes(normQ) ||
            normalizePriceSearchText(e.receiptText).includes(normQ) ||
            normalizePriceSearchText(e.name).includes(normQ)
          ));
        })
      : allGroups.filter((g) => g._catId === activePriceCategory);

    if (filtered.length === 0) {
      listEl.innerHTML = `<div class="dash-muted" style="padding:4px 2px;">「${escapeHtml(rawQ)}」の価格履歴はまだありません</div>`;
      if (moreBtn) moreBtn.hidden = true;
      return;
    }

    listEl.innerHTML = filtered.map((g) => {
      const b = g.bestPrimary;
      const latest = g.latest;
      const bestMain = (g.hasUnitComparable && b._unit.hasUnit)
        ? `🏆 ${b._unit.formattedUnit}`
        : `🏆 ¥${b.price.toLocaleString('ja-JP')}`;
      const bestSub = (g.hasUnitComparable && b._unit.hasUnit)
        ? `${b.storeName}（${b._unit.amountLabel} ¥${b.price.toLocaleString('ja-JP')}）`
        : `${b.storeName}（${formatShortDateMd(b.date)}）`;
      const prevStr = latest._unit.hasUnit
        ? `前回 ${latest._unit.formattedUnit}（${latest.storeName}・${formatShortDateMd(latest.date)}）`
        : `前回 ¥${latest.price.toLocaleString('ja-JP')}（${latest.storeName}・${formatShortDateMd(latest.date)}）`;
      return `
        <button type="button" class="home-price-row" data-price-group="${escapeHtml(g.key)}">
          <div class="home-price-row-left">
            <div class="home-price-row-title">
              <span>${escapeHtml(g.displayName)}</span>
              <span class="home-price-row-cnt">${g.entries.length}件</span>
            </div>
            <div class="home-price-row-sub">${escapeHtml(prevStr)}</div>
          </div>
          <div class="home-price-row-right">
            <div class="home-price-best-badge">${escapeHtml(bestMain)}</div>
            <div class="home-price-best-store">${escapeHtml(bestSub)}</div>
          </div>
        </button>
      `;
    }).join('');

    if (moreBtn) {
      if (!normQ && activePriceCategory) {
        moreBtn.hidden = false;
        moreBtn.textContent = 'リストを閉じる ▲';
      } else {
        moreBtn.hidden = true;
      }
    }
  }

  function buildPriceTrendSvg(entriesChrono, isUnitMode, baseLabel) {
    const pts = entriesChrono
      .map((e) => ({
        date: e.date,
        store: e.storeName,
        val: isUnitMode ? (e._unit.hasUnit ? e._unit.unitPrice : null) : e.price
      }))
      .filter((p) => p.val !== null && isFinite(p.val) && p.val > 0)
      .slice(-12);

    if (pts.length === 0) {
      return '<div class="dash-muted" style="text-align:center;padding:18px 8px;font-size:12px;">内容量が入った履歴がないため単価グラフは未表示です。<br>下の履歴の ✏️ からグラム数・個数を入れると自動でグラフ化されます！</div>';
    }

    const W = 360;
    const H = 155;
    const padL = 18;
    const padR = 18;
    const padT = 26;
    const padB = 26;
    const plotW = W - padL - padR;
    const plotH = H - padT - padB;

    const vals = pts.map((p) => p.val);
    const minV = Math.min(...vals);
    const maxV = Math.max(...vals);
    const span = maxV - minV || Math.max(1, minV * 0.2);
    const lo = Math.max(0, minV - span * 0.2);
    const hi = maxV + span * 0.2;
    const range = hi - lo || 1;

    const coords = pts.map((p, i) => {
      const x = pts.length === 1 ? (padL + plotW / 2) : (padL + (plotW * i) / (pts.length - 1));
      const y = padT + plotH - ((p.val - lo) / range) * plotH;
      return Object.assign({}, p, { x, y, isMin: p.val === minV });
    });

    const linePath = coords.map((c, i) => `${i === 0 ? 'M' : 'L'}${c.x.toFixed(1)},${c.y.toFixed(1)}`).join(' ');
    const areaPath = coords.length > 1
      ? `${linePath} L${coords[coords.length - 1].x.toFixed(1)},${(padT + plotH).toFixed(1)} L${coords[0].x.toFixed(1)},${(padT + plotH).toFixed(1)} Z`
      : '';

    const dotsAndLabels = coords.map((c, idx) => {
      const showLbl = coords.length <= 6 || idx === 0 || idx === coords.length - 1 || c.isMin;
      const valTxt = `¥${fmtPriceNum(c.val)}`;
      const dateTxt = formatShortDateMd(c.date);
      return `
        <circle cx="${c.x.toFixed(1)}" cy="${c.y.toFixed(1)}" r="${c.isMin ? '5' : '3.8'}" fill="${c.isMin ? '#0F766E' : '#FFFFFF'}" stroke="#0F766E" stroke-width="2.2" />
        ${showLbl ? `<text x="${c.x.toFixed(1)}" y="${(c.y - 9).toFixed(1)}" text-anchor="middle" font-size="10" font-weight="800" fill="${c.isMin ? '#0F766E' : '#334155'}">${escapeHtml(valTxt)}</text>` : ''}
        ${showLbl ? `<text x="${c.x.toFixed(1)}" y="${(H - 7).toFixed(1)}" text-anchor="middle" font-size="9.5" font-weight="700" fill="#64748B">${escapeHtml(dateTxt)}</text>` : ''}
      `;
    }).join('');

    const unitCaption = isUnitMode ? `単価推移（¥/${baseLabel}）` : '支払額推移（¥）';
    return `
      <div style="font-size:11px;font-weight:800;color:#64748B;margin-bottom:2px;padding-left:4px;">📈 ${escapeHtml(unitCaption)}（直近${pts.length}回）</div>
      <svg class="price-chart-svg" viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" aria-label="価格推移グラフ">
        <line x1="${padL}" y1="${padT + plotH}" x2="${W - padR}" y2="${padT + plotH}" stroke="#E2E8F0" stroke-width="1" />
        <line x1="${padL}" y1="${padT + plotH / 2}" x2="${W - padR}" y2="${padT + plotH / 2}" stroke="#F1F5F9" stroke-width="1" stroke-dasharray="3 3" />
        ${areaPath ? `<path d="${areaPath}" fill="rgba(13, 148, 136, 0.10)" />` : ''}
        ${coords.length > 1 ? `<path d="${linePath}" fill="none" stroke="#0D9488" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" />` : ''}
        ${dotsAndLabels}
      </svg>
    `;
  }

  function renderPriceDetailModal() {
    const groups = groupPriceMemos(cachedPriceMemos);
    const g = groups.find((x) => x.key === activePriceDetailKey);
    const modal = document.getElementById('hubPriceDetailModal');
    if (!g || !modal) {
      if (modal) modal.hidden = true;
      return;
    }

    const titleEl = document.getElementById('hubPriceDetailTitle');
    const modeSeg = document.getElementById('hubPriceModeSeg');
    const sumGrid = document.getElementById('hubPriceSummaryGrid');
    const chartWrap = document.getElementById('hubPriceChartWrap');
    const histList = document.getElementById('hubPriceHistoryList');

    if (titleEl) titleEl.textContent = `📈 ${g.displayName} の価格推移`;

    if (!g.hasUnitComparable) activePriceDetailMode = 'total';
    const isUnit = activePriceDetailMode === 'unit' && g.hasUnitComparable;
    const baseLabel = g.hasUnitComparable ? g.bestUnit._unit.baseLabel : '';

    if (modeSeg) {
      modeSeg.hidden = !g.hasUnitComparable;
      modeSeg.querySelectorAll('[data-price-mode]').forEach((b) => {
        b.classList.toggle('active', b.dataset.priceMode === (isUnit ? 'unit' : 'total'));
        if (b.dataset.priceMode === 'unit' && baseLabel) {
          b.textContent = `⚖️ 単価（/${baseLabel}）`;
        }
      });
    }

    if (sumGrid) {
      const bestObj = isUnit ? g.bestUnit : g.bestTotal;
      const latestObj = isUnit ? (g.unitEntries[0] || g.latest) : g.latest;
      const bestVal = isUnit ? bestObj._unit.formattedUnit : `¥${bestObj.price.toLocaleString('ja-JP')}`;
      const latestVal = (isUnit && latestObj._unit.hasUnit) ? latestObj._unit.formattedUnit : `¥${latestObj.price.toLocaleString('ja-JP')}`;
      const avgVal = isUnit ? `¥${fmtPriceNum(g.avgUnit)}/${baseLabel}` : `¥${g.avgTotal.toLocaleString('ja-JP')}`;
      sumGrid.innerHTML = `
        <div class="price-sum-box is-best">
          <div class="price-sum-lbl">🏆 底値（最安）</div>
          <div class="price-sum-val">${escapeHtml(bestVal)}</div>
          <div class="price-sum-sub">${escapeHtml(bestObj.storeName || '')} ${escapeHtml(formatShortDateMd(bestObj.date))}</div>
        </div>
        <div class="price-sum-box">
          <div class="price-sum-lbl">前回</div>
          <div class="price-sum-val">${escapeHtml(latestVal)}</div>
          <div class="price-sum-sub">${escapeHtml(latestObj.storeName || '')} ${escapeHtml(formatShortDateMd(latestObj.date))}</div>
        </div>
        <div class="price-sum-box">
          <div class="price-sum-lbl">平均</div>
          <div class="price-sum-val">${escapeHtml(avgVal)}</div>
          <div class="price-sum-sub">${isUnit ? g.unitEntries.length : g.entries.length}件の平均</div>
        </div>
      `;
    }

    if (chartWrap) {
      const chrono = (isUnit ? g.unitEntries : g.entries).slice().reverse();
      chartWrap.innerHTML = buildPriceTrendSvg(chrono, isUnit, baseLabel);
    }

    if (histList) {
      const bestId = (isUnit ? g.bestUnit : g.bestTotal)?.id || '';
      histList.innerHTML = g.entries.map((e) => {
        const isBest = e.id === bestId;
        const unitMeta = e._unit.hasUnit
          ? `${e._unit.amountLabel}・${e._unit.formattedUnit}`
          : '容量なし（✏️から追記可）';
        const rawSub = (e.receiptText && e.receiptText !== e.name) ? ` ／ ${e.receiptText}` : '';
        return `
          <div class="price-hist-row ${isBest ? 'is-best' : ''}" data-pm-id="${escapeHtml(e.id)}">
            <div class="price-hist-left">
              <div class="price-hist-top">${isBest ? '🏆 ' : ''}${escapeHtml(e.storeName || '不明な店舗')} <span style="font-size:11px;font-weight:700;color:#64748B;">${escapeHtml(e.date || '')}</span></div>
              <div class="price-hist-sub">${escapeHtml(unitMeta + rawSub)}</div>
            </div>
            <div class="price-hist-right">
              <div class="price-hist-val-wrap">
                <div class="price-hist-price">¥${e.price.toLocaleString('ja-JP')}</div>
                ${e._unit.hasUnit ? `<div class="price-hist-unit">${escapeHtml(e._unit.formattedUnit)}</div>` : ''}
              </div>
              <button type="button" class="hub-check-edit" data-pm-edit="1" title="金額・内容量を編集" aria-label="編集">✏️</button>
              <button type="button" class="hub-check-del" data-pm-del="1" title="削除" aria-label="削除">✕</button>
            </div>
          </div>
        `;
      }).join('');
    }
  }

  function openPriceDetailModal(groupKey) {
    const groups = groupPriceMemos(cachedPriceMemos);
    const g = groups.find((x) => x.key === groupKey);
    if (!g) return;
    activePriceDetailKey = groupKey;
    activePriceDetailMode = g.hasUnitComparable ? 'unit' : 'total';
    renderPriceDetailModal();
    const modal = document.getElementById('hubPriceDetailModal');
    if (modal) modal.hidden = false;
  }

  function updatePriceEditUnitPreview() {
    const preview = document.getElementById('hubPriceUnitPreview');
    if (!preview) return;
    const price = Number(document.getElementById('hubPriceEditPrice')?.value || 0);
    const uAmt = Number(document.getElementById('hubPriceEditUnitAmount')?.value || 0);
    const uType = String(document.getElementById('hubPriceEditUnitType')?.value || '').trim();
    const info = computePriceUnitInfo(price, uAmt, uType);
    if (info.hasUnit) {
      preview.textContent = `⚖️ 自動換算：${info.formattedUnit}（${info.amountLabel} で ¥${Math.round(price).toLocaleString('ja-JP')}）`;
    } else if (uAmt > 0 && !uType) {
      preview.textContent = '右側の単位（g / ml / 個 など）を選ぶと単価を自動計算します';
    } else {
      preview.textContent = '内容量を入れると「¥/100g」や「¥/個」を自動計算します（空欄なら1点価格）';
    }
  }

  function openPriceEditModal(entryOrPreset = null) {
    const modal = document.getElementById('hubPriceEditModal');
    if (!modal) return;
    const isEdit = Boolean(entryOrPreset && entryOrPreset.id);
    editingPriceMemoId = isEdit ? String(entryOrPreset.id) : '';
    const titleEl = document.getElementById('hubPriceEditTitle');
    if (titleEl) titleEl.textContent = isEdit ? '✏️ 価格・内容量を編集' : '🏷️ 価格を記録';

    const nameEl = document.getElementById('hubPriceEditName');
    const rawEl = document.getElementById('hubPriceEditReceiptText');
    const priceEl = document.getElementById('hubPriceEditPrice');
    const dateEl = document.getElementById('hubPriceEditDate');
    const uAmtEl = document.getElementById('hubPriceEditUnitAmount');
    const uTypeEl = document.getElementById('hubPriceEditUnitType');
    const storeEl = document.getElementById('hubPriceEditStore');
    const chipsEl = document.getElementById('hubPriceEditStoreChips');

    if (nameEl) nameEl.value = (entryOrPreset && entryOrPreset.name) || '';
    if (rawEl) rawEl.value = (entryOrPreset && entryOrPreset.receiptText && entryOrPreset.receiptText !== entryOrPreset.name) ? entryOrPreset.receiptText : '';
    if (priceEl) priceEl.value = (entryOrPreset && entryOrPreset.price) ? String(entryOrPreset.price) : '';
    if (dateEl) dateEl.value = (entryOrPreset && entryOrPreset.date) || todayYmd();
    if (uAmtEl) uAmtEl.value = (entryOrPreset && Number(entryOrPreset.unitAmount) > 0) ? String(entryOrPreset.unitAmount) : '';
    if (uTypeEl) uTypeEl.value = (entryOrPreset && entryOrPreset.unitType) || '';
    if (storeEl) storeEl.value = (entryOrPreset && entryOrPreset.storeName) || '';

    if (chipsEl) {
      const fromHistory = [...new Set(cachedPriceMemos.map((x) => x && x.storeName).filter(Boolean))];
      const defaults = ['ハローズ', 'トライアル', 'イオン', 'コスモス', 'ダイソー', '業務スーパー', 'ドラッグストア'];
      const uniq = [...new Set([...fromHistory, ...defaults])].slice(0, 8);
      chipsEl.innerHTML = uniq.map((st) => `<button type="button" class="hub-chip-btn" data-pm-store-chip="${escapeHtml(st)}">📍 ${escapeHtml(st)}</button>`).join('');
    }
    updatePriceEditUnitPreview();
    modal.hidden = false;
  }

  async function savePriceMemoFromModal() {
    const name = String(document.getElementById('hubPriceEditName')?.value || '').trim();
    const receiptText = String(document.getElementById('hubPriceEditReceiptText')?.value || '').trim();
    const price = Math.round(Number(document.getElementById('hubPriceEditPrice')?.value || 0));
    const date = String(document.getElementById('hubPriceEditDate')?.value || '').trim() || todayYmd();
    const unitAmount = Number(document.getElementById('hubPriceEditUnitAmount')?.value || 0) || 0;
    const unitType = unitAmount > 0 ? String(document.getElementById('hubPriceEditUnitType')?.value || '').trim() : '';
    const storeName = String(document.getElementById('hubPriceEditStore')?.value || '').trim() || '不明な店舗';

    if (!name) {
      showToast('統一品名を入力してください');
      return;
    }
    if (price <= 0) {
      showToast('金額（1円以上）を入力してください');
      return;
    }

    const targetId = editingPriceMemoId;
    const editModal = document.getElementById('hubPriceEditModal');
    if (editModal) editModal.hidden = true;
    editingPriceMemoId = '';

    const unitInfo = computePriceUnitInfo(price, unitAmount, unitType);
    const toastNote = unitInfo.hasUnit ? `（${unitInfo.formattedUnit}）` : '';
    showToast(`🏷️ 「${name}」¥${price.toLocaleString('ja-JP')}${toastNote} を保存中...`);

    try {
      const res = await postShoppingGas('priceMemoUpsert', {
        id: targetId,
        name,
        receiptText: receiptText || name,
        price,
        date,
        unitAmount,
        unitType,
        storeName,
        addedBy: getMyShoppingActorName()
      });
      if (Array.isArray(res.items)) {
        savePriceMemoCache(res.items);
        if (activePriceDetailKey) {
          const newKey = normalizePriceItemKey((res.item && res.item.name) || name);
          if (newKey) activePriceDetailKey = newKey;
          const detailModal = document.getElementById('hubPriceDetailModal');
          if (detailModal && !detailModal.hidden) renderPriceDetailModal();
        }
      }
      showToast(`✅ 「${name}」の価格を保存しました${toastNote}`);
    } catch (err) {
      showToast('価格メモの保存に失敗しました: ' + (err && err.message ? err.message : '通信エラー'));
    }
  }

  async function deletePriceMemoById(id) {
    const target = cachedPriceMemos.find((x) => x && x.id === id);
    if (!target) return;
    const ok = await showHubConfirm(`「${target.name}（${target.storeName} ¥${target.price.toLocaleString('ja-JP')}）」の価格履歴を削除しますか？`, '削除する');
    if (!ok) return;
    const prev = cachedPriceMemos.slice();
    savePriceMemoCache(cachedPriceMemos.filter((x) => x && x.id !== id));
    showToast('価格履歴を削除しました');
    try {
      const res = await postShoppingGas('priceMemoDelete', { id });
      if (Array.isArray(res.items)) savePriceMemoCache(res.items);
    } catch (err) {
      savePriceMemoCache(prev);
      showToast('削除に失敗しました');
    }
  }

  // =========================================================
  // ホームサブタブ切替（今日 / タスク / 買い物）
  // =========================================================
  function switchHomeSubTab(subKey) {
    currentHomeSub = subKey;
    document.querySelectorAll('.home-seg-btn').forEach((btn) => {
      const isAct = btn.dataset.homeSub === subKey;
      btn.classList.toggle('active', isAct);
      btn.setAttribute('aria-selected', isAct ? 'true' : 'false');
    });
    const map = { today: 'homeSubToday', tasks: 'homeSubTasks', shopping: 'homeSubShopping' };
    Object.keys(map).forEach((k) => {
      const el = document.getElementById(map[k]);
      if (el) el.hidden = k !== subKey;
    });
    const dash = document.getElementById('homeDashboard');
    if (dash) dash.scrollTop = 0;
    updateShoppingFastPollTimer();
    if (subKey === 'shopping') {
      renderShoppingFromCache();
      triggerFastShoppingSync(false);
    } else if (subKey === 'tasks') {
      warmStartPaircalInBackground();
      sendToFrame('paircal', { type: 'hub:paircal-action', action: 'sync-tasks-now' }, false);
    }
  }

  // =========================================================
  // 中央FABコンテキスト更新（タブごとに自動連動）
  // =========================================================
  function updateCenterFab(tabKey) {
    const btn = document.getElementById('hubCenterFabBtn');
    const iconEl = document.getElementById('hubCenterFabIcon');
    const labelEl = document.getElementById('hubCenterFabLabel');
    const badge = document.getElementById('navReceiptBadge');
    if (!btn || !iconEl || !labelEl) return;

    btn.classList.toggle('active', tabKey === 'receipt');

    if (tabKey === 'paircal') {
      iconEl.innerHTML = FAB_ICONS.calPlus;
      labelEl.textContent = '予定追加';
      btn.setAttribute('aria-label', '選択日に予定を追加（長押しでクイックメニュー）');
    } else if (tabKey === 'kakeibo') {
      iconEl.innerHTML = FAB_ICONS.plus;
      labelEl.textContent = '記帳';
      btn.setAttribute('aria-label', '家計簿に記帳（長押しでクイックメニュー）');
    } else if (tabKey === 'recipe') {
      iconEl.innerHTML = FAB_ICONS.plus;
      labelEl.textContent = '登録';
      btn.setAttribute('aria-label', 'レシピ・食材を登録（長押しでクイックメニュー）');
    } else {
      iconEl.innerHTML = FAB_ICONS.camera;
      labelEl.textContent = 'レシート';
      btn.setAttribute('aria-label', 'レシート読取（長押しでクイックメニュー）');
    }

    if (badge) {
      const showBadge = (tabKey === 'home' || tabKey === 'receipt') && pendingReceiptCount > 0;
      badge.hidden = !showBadge;
    }
  }

  function handleCenterFabShortClick() {
    if (currentTab === 'paircal') {
      sendToFrame('paircal', { type: 'hub:paircal-action', action: 'add-event' }, true);
    } else if (currentTab === 'kakeibo') {
      sendToFrame('kakeibo', { type: 'hub:kakeibo-action', action: 'open-input' }, true);
    } else if (currentTab === 'recipe') {
      sendToFrame('recipe', { type: 'hub:recipe-action', action: 'open-register' }, true);
    } else if (currentTab === 'receipt') {
      switchTab('home');
    } else {
      switchTab('receipt');
    }
  }

  // =========================================================
  // タブ切替 & 確実なiframeメッセージ配送
  // =========================================================
  function flushPendingMessages(tabKey) {
    const fr = document.getElementById('frame-' + tabKey);
    if (!fr || !fr.contentWindow) return;
    const queue = pendingFrameMessages[tabKey];
    if (!queue || queue.length === 0) return;
    while (queue.length > 0) {
      const msg = queue.shift();
      try {
        fr.contentWindow.postMessage(msg, '*');
      } catch (ignore) {}
    }
  }

  function sendToFrame(tabKey, message, switchToIt = false) {
    if (switchToIt) {
      switchTab(tabKey);
    }
    const fr = document.getElementById('frame-' + tabKey);
    if (!fr) return;
    if (!fr.getAttribute('src') && fr.dataset.src) {
      pendingFrameMessages[tabKey].push(message);
      fr.setAttribute('src', buildFrameUrl(tabKey, fr.dataset.src));
      return;
    }
    if (frameReady[tabKey]) {
      try {
        fr.contentWindow.postMessage(message, '*');
      } catch (ignore) {}
    } else {
      pendingFrameMessages[tabKey].push(message);
    }
  }

  function buildFrameUrl(tabKey, baseSrc) {
    if (!baseSrc) return '';
    const params = [`os=${encodeURIComponent(resolveEffectiveOs())}`];
    if (tabKey === 'kakeibo' || tabKey === 'receipt') {
      params.push(`owner=${encodeURIComponent(getActiveOwnerKey())}`);
    }
    const sep = baseSrc.includes('?') ? '&' : '?';
    return `${baseSrc}${sep}${params.join('&')}`;
  }

  function switchTab(tabKey, opts = {}) {
    currentTab = tabKey;
    document.querySelectorAll('.nav-tab[data-tab]').forEach((btn) => {
      if (btn.dataset.tab === 'center-action') return;
      btn.classList.toggle('active', btn.dataset.tab === tabKey);
    });
    updateCenterFab(tabKey);

    const dash = document.getElementById('homeDashboard');
    if (dash) dash.classList.toggle('active', tabKey === 'home');

    document.querySelectorAll('.app-frame').forEach((fr) => {
      const isTarget = fr.id === 'frame-' + tabKey;
      if (isTarget) {
        if (!fr.getAttribute('src') && fr.dataset.src) {
          fr.setAttribute('src', buildFrameUrl(tabKey, fr.dataset.src));
        }
      }
      fr.classList.toggle('active', isTarget);
    });

    if (tabKey === 'receipt' && opts.openLatestPending) {
      sendToFrame('receipt', { type: 'life-hub:open-latest-pending' }, false);
    }

    if (tabKey === 'home') {
      if (opts.homeSub) switchHomeSubTab(opts.homeSub);
      refreshCalendarCard(true);
      refreshBudgetCard();
      refreshGasSummaryCards(loadHubConfig(), false);
      updateShoppingFastPollTimer();
      if (!opts.homeSub && (currentHomeSub === 'shopping' || currentHomeSub === 'tasks')) {
        triggerFastShoppingSync(false);
      }
    } else {
      updateShoppingFastPollTimer();
    }
  }

  function reloadFrame(tabKey) {
    const fr = document.getElementById('frame-' + tabKey);
    if (fr && fr.getAttribute('src')) {
      frameReady[tabKey] = false;
      const targetUrl = buildFrameUrl(tabKey, fr.dataset.src || fr.getAttribute('src'));
      if (fr.getAttribute('src') !== targetUrl) {
        fr.setAttribute('src', targetUrl);
      } else {
        try { fr.contentWindow.location.reload(); } catch (ignore) {
          fr.setAttribute('src', targetUrl);
        }
      }
    }
  }

  // ペアカレ・レシピを裏で先読み起動し、タブ切替時の待ち時間・再読込感をゼロに近づける
  function warmStartPaircalInBackground() {
    const fr = document.getElementById('frame-paircal');
    if (fr && !fr.getAttribute('src') && fr.dataset.src) {
      fr.setAttribute('src', buildFrameUrl('paircal', fr.dataset.src));
    }
  }

  function warmStartRecipeInBackground() {
    const fr = document.getElementById('frame-recipe');
    if (fr && !fr.getAttribute('src') && fr.dataset.src) {
      fr.setAttribute('src', buildFrameUrl('recipe', fr.dataset.src));
    }
  }

  function notifyPaircalStoreChanged(tasksOnly = false) {
    warmStartPaircalInBackground();
    sendToFrame('paircal', { type: 'hub:paircal-action', action: 'reload-store', tasksOnly }, false);
  }

  // 速-4：ホームでの連続操作時に裏のiframe再読込を600msまとめて1回だけ実行
  function scheduleReloadFrame(tabKey, delayMs = 600) {
    const fr = document.getElementById('frame-' + tabKey);
    if (!fr || !fr.getAttribute('src')) return;
    clearTimeout(debouncedReloadTimers[tabKey]);
    debouncedReloadTimers[tabKey] = setTimeout(() => {
      delete debouncedReloadTimers[tabKey];
      reloadFrame(tabKey);
    }, delayMs);
  }

  function reloadLoadedFrames() {
    ['paircal', 'receipt', 'kakeibo', 'recipe'].forEach(reloadFrame);
  }

  /**
   * #4：レシート確定時に正本スプレッドシート（03_買い物リスト）の最新状態を再取得してホームへ即時反映
   */
  async function markPaircalShoppingCompletedByReceipt(completedTasks) {
    void fetchShoppingListFromGas({ forceDrain: false });
  }

  function closeAllOverlays() {
    const confirmBg = document.getElementById('hubConfirmModal');
    if (confirmBg && !confirmBg.hidden) {
      confirmBg.hidden = true;
      if (confirmResolveFn) {
        const fn = confirmResolveFn;
        confirmResolveFn = null;
        try { fn(false); } catch (ignore) {}
      }
      return true;
    }
    const ids = ['hubPriceEditModal', 'hubPriceDetailModal', 'hubShopEditModal', 'hubFlyerModal', 'hubManualModal', 'hubQuickSheet', 'hubSettingsModal'];
    for (const id of ids) {
      const el = document.getElementById(id);
      if (el && !el.hidden) {
        el.hidden = true;
        return true;
      }
    }
    return false;
  }

  function setupBackGuard() {
    try {
      history.replaceState({ hubGuard: 'root' }, '');
      history.pushState({ hubGuard: 'stay' }, '');
    } catch (ignore) {}
    window.addEventListener('popstate', () => {
      if (closeAllOverlays()) {
        history.pushState({ hubGuard: 'stay' }, '');
        return;
      }
      if (currentTab !== 'home') {
        switchTab('home');
        history.pushState({ hubGuard: 'stay' }, '');
        return;
      }
      if (currentHomeSub !== 'today') {
        switchHomeSubTab('today');
        history.pushState({ hubGuard: 'stay' }, '');
        return;
      }
      history.pushState({ hubGuard: 'stay' }, '');
      showToast('誤終了防止のため戻るボタンを無効にしています');
    });
  }

  // =========================================================
  // 子iframeからの連携イベント受信
  // =========================================================
  window.addEventListener('message', (ev) => {
    if (ev.origin && ev.origin !== window.location.origin) return;
    const msg = ev && ev.data;
    if (!msg || typeof msg !== 'object') return;

    if (msg.type === 'life-hub:receipt-batches-updated') {
      updatePendingReceiptBadge(msg.count || 0);
    } else if (msg.type === 'life-hub:receipt-committed') {
      updatePendingReceiptBadge(msg.remainingCount || 0);
      reloadFrame('kakeibo');
      reloadFrame('recipe');
      markPaircalShoppingCompletedByReceipt(msg.completedTasks || []).then(() => {
        refreshHomeDashboard(true, true);
      });
      schedulePersonalDriveBackup(3500);
      if (msg.summary) showToast(msg.summary);
    } else if (msg.type === 'life-hub:receipt-saved-later') {
      updatePendingReceiptBadge(msg.count || 1);
      switchTab('home');
      showToast('📥 一時保存しました。ホームの通知からいつでも確認できます');
    } else if (msg.type === 'life-hub:receipt-ready') {
      frameReady.receipt = true;
      flushPendingMessages('receipt');
    } else if (msg.type === 'life-hub:shopping-task-completed') {
      void syncCompletedShoppingItemToFridge(msg.title || '', msg.taskId || '', msg.listId || '');
    } else if (msg.type === 'life-hub:shopping-list-changed') {
      void fetchShoppingListFromGas({ forceDrain: false });
    } else if (msg.type === 'life-hub:add-shopping-items' && Array.isArray(msg.items)) {
      void addShoppingItemsBatch(msg.items, { silent: true });
    } else if (msg.type === 'life-hub:paircal-ready') {
      frameReady.paircal = true;
      flushPendingMessages('paircal');
    } else if (msg.type === 'life-hub:kakeibo-ready') {
      frameReady.kakeibo = true;
      flushPendingMessages('kakeibo');
    } else if (msg.type === 'life-hub:recipe-ready') {
      frameReady.recipe = true;
      flushPendingMessages('recipe');
    } else if (msg.type === 'life-hub:goshuin-data-changed') {
      void renderHomeGoshuinCardStats();
    } else if (msg.type === 'life-hub:open-receipt') {
      switchTab('receipt');
    } else if (msg.type === 'life-hub:open-home') {
      switchTab('home', { homeSub: msg.homeSub || 'today' });
    } else if (msg.type === 'life-hub:open-settings') {
      openSettingsModal();
    } else if (msg.type === 'life-hub:open-manual') {
      const m = document.getElementById('hubManualModal');
      if (m) m.hidden = false;
    } else if (msg.type === 'life-hub:add-paircal-shopping' && msg.title) {
      handleHomeAddShopping(msg.title, {
        silent: true,
        silentDup: true,
        skipGas: !!msg.skipGas,
        date: msg.date || '',
        hasDate: Boolean(msg.hasDate && msg.date),
        place: msg.place || ''
      });
    } else if (msg.type === 'life-hub:remove-paircal-shopping' && msg.title) {
      handleHomeRemoveShoppingByTitle(msg.title);
    } else if (msg.type === 'life-hub:update-passcode') {
      const cur = loadHubConfig();
      const next = Object.assign({}, cur, {
        gasUrl: (msg.apiUrl && String(msg.apiUrl).trim()) || cur.gasUrl,
        passcode: (msg.passcode && String(msg.passcode).trim()) || cur.passcode
      });
      syncConfigToAllProdApps(next);
      refreshGasSummaryCards(next, true);
    } else if (msg.type === 'life-hub:paircal-updated') {
      paircalStoreCacheAt = 0;
      setShoppingSyncBusy(false);
      if (currentTab === 'home') refreshCalendarCard(true);
    } else if (msg.type === 'life-hub:kakeibo-updated') {
      const receiptWin = document.getElementById('frame-receipt')?.contentWindow;
      if (ev.source && receiptWin && ev.source === receiptWin) {
        reloadFrame('kakeibo');
      }
      if (currentTab === 'home') refreshBudgetCard();
      schedulePersonalDriveBackup(4000);
    } else if (msg.type === 'life-hub:recipe-updated') {
      if (typeof msg.inStockCount === 'number') {
        const countText = document.getElementById('dashFridgeCountText');
        const statusPill = document.getElementById('dashFridgeStatusPill');
        if (countText) countText.textContent = `在庫あり ${msg.inStockCount}品（登録マスタ ${msg.totalCount || msg.inStockCount}品）`;
        if (statusPill) statusPill.textContent = '最新';
      }
      if (Array.isArray(msg.mealLogs)) {
        cachedMealLogs = msg.mealLogs;
        safeSetLs(HUB_MEAL_LOGS_CACHE_KEY, JSON.stringify({ mealLogs: msg.mealLogs, updatedAt: Date.now() }));
        if (currentTab === 'home') void renderTodayPlannedMealsCard(msg.mealLogs);
      }
    } else if (msg.type === 'life-hub:add-goshuin-calendar-event' && msg.name) {
      void handleGoshuinAddCalendarEvent(msg);
    } else if (msg.type === 'life-hub:open-goshuin') {
      const gBtn = document.getElementById('hubGoshuinBtn');
      if (gBtn) gBtn.click();
    } else if (msg.type === 'life-hub:goshuin-updated') {
      void renderHomeGoshuinCardStats();
      sendToFrame('paircal', { type: 'hub:paircal-action', action: 'refresh-goshuin-badges' }, false);
      schedulePersonalDriveBackup(5000);
    }
  });

  async function handleGoshuinAddCalendarEvent(payload) {
    const cleanName = String(payload && payload.name || '').trim();
    if (!cleanName) return;
    const rawDate = String(payload && payload.date || '').trim();
    const dateStr = /^\d{4}-\d{2}-\d{2}$/.test(rawDate) ? rawDate : todayYmd();
    const title = `⛩️ ${cleanName} 参拝`;
    const memoParts = [];
    if (payload && payload.address) memoParts.push(String(payload.address).trim());
    if (payload && payload.memo) memoParts.push(String(payload.memo).trim());
    const memo = memoParts.filter(Boolean).join('\n');

    const cfg = loadHubConfig();
    const myPid = getActivePartnerId(cfg);
    const pStore = await ensurePaircalStore();
    const exists = Object.values(pStore.events || {}).some((ev) =>
      ev && !ev.deletedAt && !ev.isTask && ev.date === dateStr && String(ev.title || '').trim() === title
    );
    if (exists) {
      showToast(`📅 ${dateStr} の「${title}」はすでにカレンダーにあります`);
      return;
    }

    const id = 'hub_goshuin_' + Date.now() + '_' + Math.random().toString(36).slice(2, 7);
    const nowIso = new Date().toISOString();
    pStore.events[id] = {
      id,
      date: dateStr,
      title,
      categoryId: 'shared',
      isAllDay: true,
      memo: memo || undefined,
      isTask: false,
      isShoppingItem: false,
      isCompleted: false,
      notifyTarget: 'both',
      googleCalSynced: false,
      createdBy: myPid,
      createdAt: nowIso,
      updatedAt: nowIso
    };
    await savePaircalStore(pStore);
    await refreshCalendarCard(false);
    notifyPaircalStoreChanged(true);
    showToast(`📅 ${dateStr} のカレンダーに「${title}」を追加しました`);
  }

  async function loadSplashFieldsIntoSettings(ownerKey) {
    const cur = loadHubConfig();
    const who = ownerKey === 'saya' ? 'saya' : 'yuto';
    const sp = getSplashPrefsForOwner(cur, who);
    const media = await loadEffectiveSplashMedia(who);
    const boxTitle = document.getElementById('hubSplashBoxTitle');
    if (boxTitle) {
      boxTitle.textContent = `🌅 起動時表示の設定（この端末・${who === 'saya' ? 'さや' : 'ゆうと'}専用／完全別個）`;
    }
    document.getElementById('hubSplashEnabledToggle').checked = sp.splashEnabled;
    document.getElementById('hubSplashTodayToggle').checked = sp.splashShowToday;
    document.getElementById('hubSplashDurationSelect').value = String(sp.splashDurationMs);
    document.getElementById('hubSplashMsgInput').value = (media.message && media.message.trim()) || sp.splashMessage || DEFAULT_SPLASH_MSG;
    editingSplashPhotos = (media.photos || []).slice();
    splashPhotosTouched = false;
    renderSplashPhotoGrid();
  }

  const DEFAULT_PAIRCAL_GAS_A_URL = 'https://script.google.com/macros/s/AKfycbwx2LGNbsmqB1vJrCfvWXTj8CC4DAkioE4w9G19ccib7Xz9ss6QaSlCIt5gjJXX1Ohl/exec';
  const DEFAULT_PAIRCAL_GAS_B_URL = 'https://script.google.com/macros/s/AKfycbwNM_QYaOmOyQsvCRbWhI_UnFfE1-aeGhifAkRXAj7y4hI4LNJdqByxfR2hB-ldjzN60A/exec';

  function updateGasBadgeEl(id, val) {
    const el = document.getElementById(id);
    if (!el) return;
    const ok = Boolean(String(val || '').trim().startsWith('http'));
    el.textContent = ok ? '✓ 設定済' : '未設定';
    el.style.color = ok ? '#047857' : '#D97706';
  }

  async function readPaircalGcalGasUrls() {
    let gcal = null;
    try {
      const pStore = await loadPaircalStore(true);
      if (pStore && pStore.metadata && pStore.metadata.googleCalendarSyncConfig) {
        gcal = pStore.metadata.googleCalendarSyncConfig;
      }
    } catch (ignore) {}
    if (!gcal) {
      try {
        const raw = localStorage.getItem('futarical_gcal_sync_config_v1');
        if (raw) gcal = JSON.parse(raw);
      } catch (ignore) {}
    }
    const urlA = String((gcal && gcal.partnerAGasUrl) || DEFAULT_PAIRCAL_GAS_A_URL).trim();
    const rawB = String((gcal && gcal.partnerBGasUrl) || DEFAULT_PAIRCAL_GAS_B_URL).trim();
    const urlB = rawB.startsWith('http') ? rawB : DEFAULT_PAIRCAL_GAS_B_URL;
    return { urlA, urlB, rawConfig: gcal || {} };
  }

  async function savePaircalGcalGasUrls(urlA, urlB) {
    const cleanA = String(urlA || '').trim() || DEFAULT_PAIRCAL_GAS_A_URL;
    const cleanB = String(urlB || '').trim();
    const nowIso = new Date().toISOString();
    let lsCfg = {};
    try {
      const raw = localStorage.getItem('futarical_gcal_sync_config_v1');
      if (raw) lsCfg = JSON.parse(raw) || {};
    } catch (ignore) {}
    const pStore = await ensurePaircalStore();
    const existingMetaCfg = (pStore.metadata && pStore.metadata.googleCalendarSyncConfig) || {};
    const mergedCfg = Object.assign(
      {
        enabled: true,
        autoSync: true,
        partnerACalendarId: 'primary',
        partnerBCalendarId: 'kobayansaya1229@gmail.com',
        syncShifts: true
      },
      lsCfg,
      existingMetaCfg,
      {
        partnerAGasUrl: cleanA,
        partnerBGasUrl: cleanB.startsWith('http') ? cleanB : '',
        updatedAt: nowIso
      }
    );
    safeSetLs('futarical_gcal_sync_config_v1', JSON.stringify(mergedCfg));
    pStore.metadata = Object.assign({}, pStore.metadata || {}, {
      googleCalendarSyncConfig: mergedCfg
    });
    await savePaircalStore(pStore);
    notifyPaircalStoreChanged(false);
  }

  async function openSettingsModal() {
    const modal = document.getElementById('hubSettingsModal');
    if (!modal) return;
    const cur = loadHubConfig();
    const kSet = loadKakeiSettingsObj();
    const paircalGas = await readPaircalGcalGasUrls();

    document.getElementById('hubOwnerSelect').value = cur.owner;
    const osSel = document.getElementById('hubDeviceOsSelect');
    if (osSel) osSel.value = getDeviceOsPref();
    document.getElementById('hubThemeSelect').value = cur.theme;
    document.getElementById('hubGasUrlInput').value = cur.gasUrl;
    document.getElementById('hubPasscodeInput').value = cur.passcode;
    const gasAEl = document.getElementById('hubPaircalGasAInput');
    const gasBEl = document.getElementById('hubPaircalGasBInput');
    if (gasAEl) gasAEl.value = paircalGas.urlA;
    if (gasBEl) gasBEl.value = paircalGas.urlB;
    updateGasBadgeEl('hubMainGasBadge', cur.gasUrl);
    updateGasBadgeEl('hubGasABadge', paircalGas.urlA);
    updateGasBadgeEl('hubGasBBadge', paircalGas.urlB);
    document.getElementById('hubMonthlyBudgetInput').value = kSet.monthlyBudget || '';

    await loadSplashFieldsIntoSettings(cur.owner);
    await loadPersonalDriveFieldsIntoSettings(cur.owner);
    modal.hidden = false;
  }

  function setupCenterFabInteractions() {
    const fab = document.getElementById('hubCenterFabBtn');
    const quickSheet = document.getElementById('hubQuickSheet');
    if (!fab) return;

    let lpTimer = null;
    let longPressed = false;
    let startX = 0;
    let startY = 0;

    fab.addEventListener('pointerdown', (e) => {
      longPressed = false;
      startX = e.clientX;
      startY = e.clientY;
      clearTimeout(lpTimer);
      lpTimer = setTimeout(() => {
        longPressed = true;
        if (quickSheet) quickSheet.hidden = false;
      }, 450);
    });

    fab.addEventListener('pointermove', (e) => {
      if (Math.abs(e.clientX - startX) > 12 || Math.abs(e.clientY - startY) > 12) {
        clearTimeout(lpTimer);
      }
    });

    const cancelLp = () => clearTimeout(lpTimer);
    fab.addEventListener('pointerup', cancelLp);
    fab.addEventListener('pointercancel', cancelLp);
    fab.addEventListener('contextmenu', (e) => e.preventDefault());

    fab.addEventListener('click', () => {
      if (longPressed) {
        longPressed = false;
        return;
      }
      handleCenterFabShortClick();
    });
  }

  function bindQuickSheetActions() {
    const quickSheet = document.getElementById('hubQuickSheet');
    const closeBtn = document.getElementById('hubCloseQuickSheetBtn');
    if (closeBtn && quickSheet) closeBtn.addEventListener('click', () => { quickSheet.hidden = true; });
    if (quickSheet) {
      quickSheet.addEventListener('click', (e) => {
        if (e.target === quickSheet) quickSheet.hidden = true;
      });
    }

    document.querySelectorAll('.hub-quick-tile[data-quick]').forEach((btn) => {
      btn.addEventListener('click', () => {
        if (quickSheet) quickSheet.hidden = true;
        const act = btn.dataset.quick;
        if (act === 'receipt') {
          switchTab('receipt');
        } else if (act === 'flyer-sale') {
          openFlyerModal();
        } else if (act === 'add-event') {
          sendToFrame('paircal', { type: 'hub:paircal-action', action: 'add-event' }, true);
        } else if (act === 'shift-mode') {
          sendToFrame('paircal', { type: 'hub:paircal-action', action: 'open-shift' }, true);
        } else if (act === 'kakei-input') {
          sendToFrame('kakeibo', { type: 'hub:kakeibo-action', action: 'open-input' }, true);
        } else if (act === 'add-task') {
          switchTab('home', { homeSub: 'tasks' });
          setTimeout(() => { const el = document.getElementById('homeTaskInput'); if (el) el.focus(); }, 80);
        } else if (act === 'add-shopping') {
          switchTab('home', { homeSub: 'shopping' });
          setTimeout(() => { const el = document.getElementById('homeShopInput'); if (el) el.focus(); }, 80);
        } else if (act === 'add-recipe') {
          sendToFrame('recipe', { type: 'hub:recipe-action', action: 'open-register' }, true);
        } else if (act === 'open-goshuin') {
          openGoshuinOverlay();
        } else if (act === 'open-settings') {
          openSettingsModal();
        }
      });
    });

    const goshuinOverlay = document.getElementById('hubGoshuinOverlay');
    const goshuinFrame = document.getElementById('hubGoshuinFrame');
    const goshuinBtn = document.getElementById('hubGoshuinBtn');
    const goshuinBackBtn = document.getElementById('hubGoshuinBackBtn');

    function openGoshuinOverlay(opts = {}) {
      if (!goshuinOverlay) return;
      const wantImport = Boolean(opts && opts.openImport);
      if (goshuinFrame) {
        const curSrc = goshuinFrame.getAttribute('src');
        if (!curSrc) {
          const base = goshuinFrame.getAttribute('data-src') || './apps/goshuin/index.html?v=9.0.9';
          const target = wantImport
            ? (base.includes('?') ? `${base}&openImport=1` : `${base}?openImport=1`)
            : base;
          goshuinFrame.setAttribute('src', target);
        } else if (wantImport) {
          try {
            if (goshuinFrame.contentWindow) {
              goshuinFrame.contentWindow.postMessage(
                { type: 'ashiato:open-goshuin-import' },
                window.location.origin
              );
            }
          } catch (ignore) {}
        }
      }
      goshuinOverlay.hidden = false;
      try {
        history.pushState({ hubGoshuinOpen: true }, '');
      } catch (ignore) {}
    }

    function closeGoshuinOverlay(fromPopState) {
      if (!goshuinOverlay || goshuinOverlay.hidden) return;
      goshuinOverlay.hidden = true;
      void renderHomeGoshuinCardStats();
      sendToFrame('paircal', { type: 'hub:paircal-action', action: 'refresh-goshuin-badges' }, false);
      if (!fromPopState && history.state && history.state.hubGoshuinOpen) {
        try { history.back(); } catch (ignore) {}
      }
    }

    if (goshuinBtn) {
      goshuinBtn.addEventListener('click', () => openGoshuinOverlay());
    }
    if (goshuinBackBtn) {
      goshuinBackBtn.addEventListener('click', () => closeGoshuinOverlay(false));
    }
    const dashOpenGoshuinLink = document.getElementById('dashOpenGoshuinLink');
    if (dashOpenGoshuinLink) {
      dashOpenGoshuinLink.addEventListener('click', () => openGoshuinOverlay());
    }
    const homeGoshuinAskBtn = document.getElementById('homeGoshuinAskGeminiBtn');
    if (homeGoshuinAskBtn) {
      homeGoshuinAskBtn.addEventListener('click', () => { void handleHomeGoshuinAskGemini(); });
    }
    const homeGoshuinCondInput = document.getElementById('homeGoshuinConditionInput');
    if (homeGoshuinCondInput) {
      homeGoshuinCondInput.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' && !e.isComposing) {
          e.preventDefault();
          void handleHomeGoshuinAskGemini();
        }
      });
    }
    const homeGoshuinImportBtn = document.getElementById('homeGoshuinImportBtn');
    if (homeGoshuinImportBtn) {
      homeGoshuinImportBtn.addEventListener('click', () => openGoshuinOverlay({ openImport: true }));
    }
    window.addEventListener('popstate', () => {
      if (goshuinOverlay && !goshuinOverlay.hidden) {
        closeGoshuinOverlay(true);
      }
    });
  }

  // =========================================================
  // ⛩️ ホーム：御朱印めぐり（件数サマリー ＋ Geminiで調べて即登録）
  // =========================================================
  let cachedHomeVisitedSpots = [];

  const HOME_GOSHUIN_PREFS = [
    '北海道', '青森県', '岩手県', '宮城県', '秋田県', '山形県', '福島県',
    '茨城県', '栃木県', '群馬県', '埼玉県', '千葉県', '東京都', '神奈川県',
    '新潟県', '富山県', '石川県', '福井県', '山梨県', '長野県', '岐阜県', '静岡県', '愛知県',
    '三重県', '滋賀県', '京都府', '大阪府', '兵庫県', '奈良県', '和歌山県',
    '鳥取県', '島根県', '岡山県', '広島県', '山口県',
    '徳島県', '香川県', '愛媛県', '高知県',
    '福岡県', '佐賀県', '長崎県', '熊本県', '大分県', '宮崎県', '鹿児島県', '沖縄県'
  ];

  function extractHomeGoshuinPref(rec) {
    if (!rec) return '';
    const rawPref = String(rec.prefecture || '').trim();
    if (rawPref && HOME_GOSHUIN_PREFS.includes(rawPref)) return rawPref;
    const addr = String(rec.address || '').replace(/^〒\s*\d{3}-?\d{4}\s*/, '').trim();
    if (addr) {
      let earliest = '';
      let earliestIdx = Infinity;
      for (const p of HOME_GOSHUIN_PREFS) {
        const idx = addr.indexOf(p);
        if (idx !== -1 && idx < earliestIdx) {
          earliestIdx = idx;
          earliest = p;
        }
      }
      if (earliest) return earliest;
    }
    return '';
  }

  function formatHomeVisitedSpotsForPrompt(visits = []) {
    if (!Array.isArray(visits) || visits.length === 0) return [];
    const seen = new Set();
    const list = [];
    for (const v of visits) {
      if (!v || !v.visited) continue;
      const name = String(v.name || '').trim();
      if (!name) continue;
      const pref = extractHomeGoshuinPref(v);
      const normKey = `${pref}::${name.replace(/[\s\u3000]+/g, '')}`;
      if (seen.has(normKey)) continue;
      seen.add(normKey);
      const shortPref = pref ? (pref === '北海道' ? '北海道' : pref.replace(/[都府県]$/, '')) : '';
      list.push(shortPref ? `${name}(${shortPref})` : name);
    }
    return list;
  }

  async function renderHomeGoshuinCardStats() {
    const statEl = document.getElementById('dashGoshuinStatText');
    if (!statEl || typeof indexedDB === 'undefined') return;
    try {
      const db = await openGoshuinDbForWrite();
      if (!db) return;
      try {
        const readAll = (storeName) => new Promise((resolve) => {
          if (!db.objectStoreNames.contains(storeName)) { resolve([]); return; }
          try {
            const tx = db.transaction(storeName, 'readonly');
            const req = tx.objectStore(storeName).getAll();
            req.onsuccess = () => resolve(Array.isArray(req.result) ? req.result : []);
            req.onerror = () => resolve([]);
          } catch (ignore) {
            resolve([]);
          }
        });
        const [visits, favorites] = await Promise.all([readAll('visits'), readAll('favorites')]);
        cachedHomeVisitedSpots = formatHomeVisitedSpotsForPrompt(visits);
        const visitedCount = visits.filter((v) => v && v.visited).length;
        const favCount = favorites.length;
        statEl.textContent = `⛩️ 参拝済 ${visitedCount}社寺 ・ ★行きたい ${favCount}件`;
      } finally {
        try { db.close(); } catch (ignore) {}
      }
    } catch (ignore) {}
  }

  function buildHomeGoshuinGeminiPrompt(conditionText = '', visitedEntries = cachedHomeVisitedSpots) {
    const cond = String(conditionText || '').trim();
    const condBlock = cond ? `【調べる条件】\n${cond}` : '【調べる条件】\n';
    const safeVisited = Array.isArray(visitedEntries) ? visitedEntries : [];
    const excludeRuleLine =
      safeVisited.length > 0
        ? '・Googleドライブ（@Google ドライブ）の「02_御朱印バックアップ」フォルダ内（goshuin_latest.json および 御朱印写真 フォルダ）と、下の【参考：アプリ記録済みの参拝済み社寺一覧】を確認し、そこに入っている社寺はすべて除外して、未参拝の社寺のみを候補に出してください。'
        : '・Googleドライブ（@Google ドライブ）の「02_御朱印バックアップ」フォルダ内（goshuin_latest.json および 御朱印写真 フォルダ）を確認し、そこに入っている社寺はすべて除外して、未参拝の社寺のみを候補に出してください。';
    const lines = [
      '行きたい神社・お寺を調べて、「御朱印めぐりアプリ」へ1タップで取り込める形式で出力してください。',
      '',
      '【最重要：最初に必ず確認するルール】',
      '・社寺の候補を出す前に、必ず最初に次の1点を確認してください（長い前置きは不要）。',
      '  「これまで行ったことがある神社・お寺（Googleドライブ記録済み）は除外しますか？それとも含めますか？」',
      '・下の【調べる条件】が空欄のときは、「どのエリア・条件で探しますか？（例：〇〇市周辺で5件、駐車場あり、切り絵御朱印など）」とあわせて2行以内で短く聞いてください。',
      '・すでに【調べる条件】の中に「行ったことないところ」「未参拝のみ」「参拝済みも含める」など明確な指定がある場合は、聞き返さずそのまま調査に進んでください。',
      '',
      '【「参拝済みを除外する（行ったことのない所のみ）」が選ばれた場合のルール】',
      excludeRuleLine,
      '・社寺名の表記ゆれ（例：神社／大社／神宮、旧字体・新字体など）も同じ社寺とみなして除外してください。',
      '',
      '【出力ルール】',
      '・ゴール・成功の判定方法・理由・代替案・失敗しやすい点などの形式的なテンプレ見出しや長い前置きは一切書かず、スマホで読みやすく簡潔に案内してください。',
      '・候補を出力するときは、各社寺の特徴を簡潔に案内したあと、末尾に必ず以下の ```text コードブロックを1つだけ出力してください（枠内に太字や余計な説明は混ぜないこと）。',
      '・各行は「- 正式名称 | 神社 または お寺 | 都道府県からの正確な住所 | 緯度,経度 | 行く前メモ（受付時間・駐車場・限定御朱印など）」の形式にしてください（緯度経度が不確かな場合は空欄 `| |` でOK）。',
      '',
      '```text',
      '# [御朱印マップ]',
      '- 出雲大社 | 神社 | 島根県出雲市大社町杵築東195 | 35.4019,132.6855 | 受付8:30-16:30 / 無料駐車場あり',
      '```'
    ];
    if (safeVisited.length > 0) {
      lines.push('');
      lines.push(`【参考：アプリ記録済みの参拝済み社寺一覧（${safeVisited.length}社寺）】`);
      lines.push(safeVisited.join('、'));
    }
    lines.push('');
    lines.push(condBlock);
    return lines.join('\n');
  }

  async function handleHomeGoshuinAskGemini() {
    const input = document.getElementById('homeGoshuinConditionInput');
    const cond = String(input ? input.value : '').trim();
    const promptText = buildHomeGoshuinGeminiPrompt(cond, cachedHomeVisitedSpots);
    const copied = await copyHubClipboardText(promptText);
    const geminiUrl = 'https://gemini.google.com/app';
    let opened = null;
    try {
      opened = window.open(geminiUrl, '_blank', 'noopener');
    } catch (ignore) {}

    if (copied) {
      const msg = cond
        ? '✨ 条件入り御朱印プロンプトをコピーしました！Geminiに貼ってそのまま送信してください'
        : '✨ 御朱印プロンプトをコピーしました！条件を書き足して送信してください';
      showToast(msg);
      if (!opened) {
        try { window.location.href = geminiUrl; } catch (ignore) {}
      }
    } else {
      showToast('⚠️ コピーに失敗しました。もう一度タップしてください');
    }
  }

  // =========================================================
  // 🏷️ Geminiコードブロック → タップ選択式スーパー特売登録（API料金0円）
  // =========================================================
  let flyerState = {
    storeName: 'ハローズ',
    items: [] // { id, date, endDate, name, priceNote, selected }
  };

  function inferFlyerYear(m) {
    const now = new Date();
    const curY = now.getFullYear();
    const curM = now.getMonth() + 1;
    if (curM === 12 && m <= 2) return curY + 1;
    if (curM === 1 && m === 12) return curY - 1;
    return curY;
  }

  function pad2(n) {
    return String(n).padStart(2, '0');
  }

  function parseSingleDateToken(raw) {
    const s = String(raw || '').trim();
    const mFull = s.match(/(\d{4})[\/\-\.年](\d{1,2})[\/\-\.月](\d{1,2})/);
    if (mFull) {
      return `${mFull[1]}-${pad2(Number(mFull[2]))}-${pad2(Number(mFull[3]))}`;
    }
    const mShort = s.match(/(\d{1,2})[\/月](\d{1,2})/);
    if (mShort) {
      const mm = Number(mShort[1]);
      const dd = Number(mShort[2]);
      if (mm >= 1 && mm <= 12 && dd >= 1 && dd <= 31) {
        return `${inferFlyerYear(mm)}-${pad2(mm)}-${pad2(dd)}`;
      }
    }
    return '';
  }

  function isFlyerPromoEvent(text) {
    return /ポイント\d*倍|デー$|セール$|割引|％OFF|%OFF|％引|%引|全品|キャンペーン|会員|カード|市$|特価デー|感謝デー|チャージ|抽選/i.test(String(text || '').trim());
  }

  function parseFlyerCodeBlock(rawText) {
    const cleanedText = String(rawText || '')
      .replace(/^```[a-zA-Z]*\s*/gm, '')
      .replace(/^```\s*$/gm, '')
      .trim();
    const lines = cleanedText.split(/\r?\n/);

    let storeName = 'ハローズ';
    const today = todayYmd();
    let currentDate = today;
    let currentRangeNote = ''; // 期間特売・月間セール等はカレンダーに毎日帯登録せず、登録日（今日）のみ＋メモ保持
    const items = [];

    for (let i = 0; i < lines.length; i++) {
      const line = lines[i].trim();
      if (!line) continue;

      // 1. 日付・期間・月間セールヘッダーを最優先で判定（[2026-12-26] / ### 12/27(日) / **12月27日〜28日** / 📅 12月29日 / [月間セール] 等すべて対応）
      const isBulletItem = /^(?:[-・*•]|\d+[.)．、])\s+/.test(line);
      const strippedHdr = line
        .replace(/^#+\s*/, '')
        .replace(/^\*+|\*+$/g, '')
        .replace(/^(?:[\[\【\s]|📅|📆|🗓️)+|[\]\】\s]+$/g, '')
        .trim();
      const looksLikeDateHeader = !isBulletItem && !line.includes('|') && !line.includes('｜') && (
        (/^[\[\【]/.test(line) && /[\]\】]$/.test(line)) ||
        /^(?:\d{4}[\/\-\.年])?\d{1,2}[\/月]\d{1,2}/.test(strippedHdr) ||
        /^(?:月間セール|期間特売|通年|指定なし|日付指定なし|今月の特売|お買い得期間)/.test(strippedHdr)
      );
      if (looksLikeDateHeader) {
        const rangeParts = strippedHdr.split(/[〜~～]|\s+[-ー－]\s+/);
        const startTok = rangeParts.length >= 2 ? parseSingleDateToken(rangeParts[0]) : '';
        let endTok = rangeParts.length >= 2 ? parseSingleDateToken(rangeParts[1]) : '';
        if (startTok && !endTok && rangeParts.length >= 2) {
          // 「12月27日〜28日」のように終了側が日のみの場合にも対応
          const mDayOnly = String(rangeParts[1] || '').match(/(\d{1,2})\s*日?/);
          if (mDayOnly) {
            const endD = Number(mDayOnly[1]);
            if (endD >= 1 && endD <= 31) endTok = `${startTok.slice(0, 8)}${pad2(endD)}`;
          }
        }
        if (startTok && endTok && endTok > startTok) {
          currentDate = startTok >= today ? startTok : today;
          currentRangeNote = `期間: ${startTok.slice(5).replace('-', '/')}〜${endTok.slice(5).replace('-', '/')}`;
          continue;
        }
        const single = parseSingleDateToken(strippedHdr);
        if (single) {
          currentDate = single;
          currentRangeNote = '';
          continue;
        }
        if (/月間|期間|通年|いつでも|随時|指定なし|お買い得|特売|セール|今月/.test(strippedHdr)) {
          currentDate = today;
          currentRangeNote = strippedHdr;
          continue;
        }
      }

      // 2. スーパー名ヘッダー: # [特売チラシ] ハローズ / 🛒 ハローズ チラシ...
      const mHeader = line.match(/^#+\s*(?:\[[^\]]*\]|【[^】]*】)?\s*(.+)$/);
      if (mHeader) {
        const cand = mHeader[1]
          .replace(/^(?:🛒|🏷️|🏪)\s*/, '')
          .replace(/(?:特売)?(?:チラシ|セール|候補|読み取り結果).*$/i, '')
          .trim();
        if (cand && cand.length <= 20 && !parseSingleDateToken(cand)) storeName = cand;
        continue;
      }
      if (/^(?:🛒|🏷️)\s*\S+/.test(line) && !/^[-・*•\d]/.test(line) && !parseSingleDateToken(line)) {
        const cand = line
          .replace(/^(?:🛒|🏷️)\s*/, '')
          .replace(/(?:の)?(?:特売)?(?:チラシ|セール|候補|読み取り結果).*$/i, '')
          .trim();
        if (cand && cand.length <= 20) storeName = cand;
        continue;
      }

      // 3. 品目行: - 卵 1パック | 100円 / 1. 卵 100円 / ・卵 100円
      const mItem = line.match(/^(?:[-・*•]|\d+[.)．、])\s*(.+)$/);
      if (mItem) {
        let body = mItem[1].trim();
        if (!body) continue;
        let name = body;
        let priceNote = '';
        if (body.includes('|') || body.includes('｜')) {
          const parts = body.split(/[|｜]/);
          name = String(parts[0] || '').trim();
          priceNote = parts.slice(1).join(' / ').trim();
        }
        if (storeName) {
          const escStore = storeName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
          name = name.replace(new RegExp(`^(?:【${escStore}】|${escStore})[\\s　・:：\\-]*`, 'i'), '').trim() || name;
        }
        items.push({
          id: 'fl_' + i + '_' + Math.random().toString(36).slice(2, 6),
          date: currentDate,
          rangeNote: currentRangeNote,
          name,
          priceNote,
          addCal: false,
          addShop: false
        });
      }
    }

    return { storeName: storeName || 'ハローズ', items };
  }

  function formatFlyerDateLabel(ymd, rangeNote) {
    const fmt = (s) => {
      const m = String(s || '').match(/^(\d{4})-(\d{2})-(\d{2})$/);
      if (!m) return s;
      const dt = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
      const w = ['日', '月', '火', '水', '木', '金', '土'][dt.getDay()];
      return `${Number(m[2])}/${Number(m[3])}(${w})`;
    };
    return rangeNote ? `${fmt(ymd)} 登録（${rangeNote}）` : fmt(ymd);
  }

  async function populateFlyerStoreSelect(detectedName) {
    const sel = document.getElementById('hubFlyerStoreSelect');
    if (!sel) return;
    const pStore = await loadPaircalStore();
    const cats = (pStore && Array.isArray(pStore.categories)) ? pStore.categories : [];
    const superCats = cats.filter((c) => c && c.isSupermarket);
    if (!superCats.some((c) => c.id === 'cat_super_halows')) {
      superCats.unshift({
        id: 'cat_super_halows',
        label: 'ハローズ特売',
        shortLabel: 'ハローズ',
        icon: '🛒',
        supermarketName: 'ハローズ'
      });
    }

    const normDet = String(detectedName || '').trim().toLowerCase();
    let matchedId = '';
    const options = superCats.map((c) => {
      const sName = c.supermarketName || c.shortLabel || c.label;
      if (!matchedId && normDet && (String(sName).toLowerCase().includes(normDet) || normDet.includes(String(sName).toLowerCase()))) {
        matchedId = c.id;
      }
      return `<option value="${escapeHtml(c.id)}">${escapeHtml((c.icon || '🛒') + ' ' + (c.label || sName))}</option>`;
    });

    if (!matchedId && detectedName && detectedName !== 'ハローズ') {
      const newVal = '__new__:' + detectedName;
      options.unshift(`<option value="${escapeHtml(newVal)}">＋ 🛒 ${escapeHtml(detectedName)}特売（自動作成）</option>`);
      matchedId = newVal;
    }

    sel.innerHTML = options.join('');
    sel.value = matchedId || superCats[0].id;
  }

  function renderFlyerSelectList() {
    const listEl = document.getElementById('hubFlyerItemList');
    const cntEl = document.getElementById('hubFlyerSelectedCount');
    const commitBtn = document.getElementById('hubFlyerCommitBtn');
    if (!listEl) return;

    const calCount = flyerState.items.filter((it) => it.addCal).length;
    const shopCount = flyerState.items.filter((it) => it.addShop).length;
    const anyCount = calCount + shopCount;
    if (cntEl) cntEl.textContent = `📅 ${calCount}件 ／ 🛒 ${shopCount}品`;
    if (commitBtn) {
      commitBtn.disabled = anyCount === 0;
      if (calCount > 0 && shopCount > 0) {
        commitBtn.textContent = `📝 登録内容を確認・編集（予定${calCount}件・買物${shopCount}品） ›`;
      } else if (calCount > 0) {
        commitBtn.textContent = `📝 登録内容を確認・編集（予定${calCount}件） ›`;
      } else if (shopCount > 0) {
        commitBtn.textContent = `📝 登録内容を確認・編集（買物${shopCount}品） ›`;
      } else {
        commitBtn.textContent = '📝 登録したい内容をタップして選んでください';
      }
    }

    const groups = new Map();
    flyerState.items.forEach((it) => {
      const gk = `${it.date}|${it.rangeNote || ''}`;
      if (!groups.has(gk)) groups.set(gk, { date: it.date, rangeNote: it.rangeNote || '', items: [] });
      groups.get(gk).items.push(it);
    });

    listEl.innerHTML = Array.from(groups.values()).map((grp) => `
      <div class="flyer-date-group">
        <div class="flyer-date-head">📅 ${escapeHtml(formatFlyerDateLabel(grp.date, grp.rangeNote))}</div>
        ${grp.items.map((it) => {
          const buyDateLbl = it.date ? `${Number(it.date.slice(5, 7))}/${Number(it.date.slice(8, 10))}買う` : '買う';
          return `
          <div class="flyer-pick-card ${it.addCal ? 'selected' : (it.addShop ? 'shop-only' : '')}">
            <button type="button" class="flyer-pick-main" data-flyer-cal-id="${escapeHtml(it.id)}">
              <span class="flyer-pick-chk">${it.addCal ? '✓' : ''}</span>
              <div class="flyer-pick-body">
                <div class="flyer-pick-name">${escapeHtml(it.name)}</div>
                ${it.priceNote ? `<div class="flyer-pick-price">${escapeHtml(it.priceNote)}</div>` : ''}
                ${it.addShop ? `<div class="flyer-buy-tag">✓ 🛒 ${escapeHtml(buyDateLbl)}（ToDoに追加）</div>` : ''}
              </div>
            </button>
            <button type="button" class="flyer-shop-pill ${it.addShop ? 'on' : ''}" data-flyer-shop-id="${escapeHtml(it.id)}" title="${it.addShop ? '買い物リスト追加を取り消す' : '買い物リスト（ToDo）に追加する'}">
              ${it.addShop ? '<span>✕</span><span>取り消す</span>' : '<span>🛒</span><span>買う</span>'}
            </button>
          </div>
        `;
        }).join('')}
      </div>
    `).join('');
  }

  let flyerDraft = {
    selVal: 'cat_super_halows',
    storePlaceName: 'ハローズ',
    calDrafts: [],
    shopDrafts: []
  };

  function openFlyerModal() {
    const modal = document.getElementById('hubFlyerModal');
    if (!modal) return;
    flyerState = { storeName: 'ハローズ', items: [] };
    flyerDraft = { selVal: 'cat_super_halows', storePlaceName: 'ハローズ', calDrafts: [], shopDrafts: [] };
    document.getElementById('hubFlyerPasteStep').hidden = false;
    document.getElementById('hubFlyerSelectStep').hidden = true;
    const revStep = document.getElementById('hubFlyerReviewStep');
    if (revStep) revStep.hidden = true;
    document.getElementById('hubFlyerTextarea').value = '';
    modal.hidden = false;
  }

  async function processFlyerText(rawText) {
    const parsed = parseFlyerCodeBlock(rawText);
    if (!parsed.items || parsed.items.length === 0) {
      showToast('⚠️ 特売品目が見つかりませんでした（Geminiのコードブロックをそのまま貼ってください）');
      return;
    }
    flyerState = parsed;
    await populateFlyerStoreSelect(parsed.storeName);
    document.getElementById('hubFlyerPasteStep').hidden = true;
    document.getElementById('hubFlyerSelectStep').hidden = false;
    const revStep = document.getElementById('hubFlyerReviewStep');
    if (revStep) revStep.hidden = true;
    renderFlyerSelectList();
    showToast(`🏷️ ${parsed.items.length}件の候補を展開しました！登録したい内容をタップしてください`);
  }

  function renderFlyerReviewList() {
    const listEl = document.getElementById('hubFlyerReviewList');
    const sumEl = document.getElementById('hubFlyerReviewSummary');
    const finalBtn = document.getElementById('hubFlyerFinalCommitBtn');
    if (!listEl) return;

    const cLen = flyerDraft.calDrafts.length;
    const sLen = flyerDraft.shopDrafts.length;
    if (sumEl) sumEl.textContent = `📝 予定 ${cLen}件 ／ 🛒 買物 ${sLen}品`;
    if (finalBtn) {
      finalBtn.disabled = cLen + sLen === 0;
      if (cLen > 0 && sLen > 0) {
        finalBtn.textContent = `✅ 確定して登録（予定${cLen}件・買物${sLen}品）`;
      } else if (cLen > 0) {
        finalBtn.textContent = `✅ 確定してカレンダーへ ${cLen}件登録`;
      } else if (sLen > 0) {
        finalBtn.textContent = `✅ 確定して買い物リストへ ${sLen}品登録`;
      } else {
        finalBtn.textContent = '登録する項目がありません';
      }
    }

    const blocks = [];
    if (cLen > 0) {
      blocks.push(`<div class="flyer-review-sec-title">📅 カレンダー予定（${cLen}件・${escapeHtml(flyerDraft.storePlaceName)}特売）</div>`);
      flyerDraft.calDrafts.forEach((cd, idx) => {
        blocks.push(`
          <div class="flyer-review-card" data-rev-cal-idx="${idx}">
            <div class="flyer-review-top">
              <div style="flex:1;min-width:0;">
                <label class="flyer-review-lbl">登録日</label>
                <input type="date" class="flyer-review-input" data-rev-cal-field="date" value="${escapeHtml(cd.date)}" />
              </div>
              <button type="button" class="flyer-review-del" data-rev-cal-del="${idx}" title="この予定を外す" aria-label="外す">✕</button>
            </div>
            <div>
              <label class="flyer-review-lbl">予定タイトル</label>
              <input type="text" class="flyer-review-input" data-rev-cal-field="title" value="${escapeHtml(cd.title)}" placeholder="特売タイトル" />
            </div>
            <div>
              <label class="flyer-review-lbl">メモ（価格・期間など）</label>
              <textarea class="flyer-review-ta" data-rev-cal-field="memo" rows="2">${escapeHtml(cd.memo)}</textarea>
            </div>
          </div>
        `);
      });
    }

    if (sLen > 0) {
      blocks.push(`<div class="flyer-review-sec-title">🛒 共有買い物リスト（${sLen}品）</div>`);
      flyerDraft.shopDrafts.forEach((sd, idx) => {
        blocks.push(`
          <div class="flyer-review-card is-shop" data-rev-shop-idx="${idx}">
            <div class="flyer-review-top">
              <div style="flex:1;min-width:0;">
                <label class="flyer-review-lbl">買う品名</label>
                <input type="text" class="flyer-review-input" data-rev-shop-field="title" value="${escapeHtml(sd.title)}" placeholder="例: じゃがいも" />
              </div>
              <button type="button" class="flyer-review-del" data-rev-shop-del="${idx}" title="この品を外す" aria-label="外す">✕</button>
            </div>
            <div class="flyer-review-grid2">
              <div>
                <label class="flyer-review-lbl">買う日（空欄＝日付なし）</label>
                <input type="date" class="flyer-review-input" data-rev-shop-field="date" value="${escapeHtml(sd.date)}" />
              </div>
              <div>
                <label class="flyer-review-lbl">買う場所</label>
                <input type="text" class="flyer-review-input" data-rev-shop-field="place" value="${escapeHtml(sd.place)}" placeholder="例: ハローズ" />
              </div>
            </div>
          </div>
        `);
      });
    }

    if (blocks.length === 0) {
      blocks.push('<div class="dash-muted" style="padding:18px 8px;text-align:center;">登録対象がすべて外されました。「← 戻る」から選び直せます。</div>');
    }

    listEl.innerHTML = blocks.join('');
  }

  async function openFlyerReviewStep() {
    const calPicked = flyerState.items.filter((it) => it.addCal);
    const shopPicked = flyerState.items.filter((it) => it.addShop);
    if (calPicked.length === 0 && shopPicked.length === 0) return;

    const selVal = document.getElementById('hubFlyerStoreSelect').value || 'cat_super_halows';
    const groupByDate = document.getElementById('hubFlyerGroupByDateChk').checked;
    const pStore = await ensurePaircalStore();
    let storePlaceName = flyerState.storeName || 'ハローズ';
    if (selVal.startsWith('__new__:')) {
      storePlaceName = selVal.slice('__new__:'.length).trim() || 'スーパー';
    } else {
      const matchedCat = (pStore.categories || []).find((c) => c && c.id === selVal);
      if (matchedCat) {
        storePlaceName = String(
          matchedCat.supermarketName ||
          matchedCat.shortLabel ||
          String(matchedCat.label || '').replace(/特売$/, '') ||
          storePlaceName
        ).trim();
      }
    }

    const calDrafts = [];
    if (calPicked.length > 0) {
      if (groupByDate) {
        const byDay = new Map();
        calPicked.forEach((it) => {
          const k = it.date;
          if (!byDay.has(k)) byDay.set(k, { date: it.date, items: [] });
          byDay.get(k).items.push(it);
        });
        Array.from(byDay.values())
          .sort((a, b) => String(a.date).localeCompare(String(b.date)))
          .forEach((grp) => {
            const titleParts = grp.items.map((x) => {
              const shortPrice = x.priceNote ? x.priceNote.replace(/[（(][^）)]*[）)]/g, '').trim() : '';
              return shortPrice && shortPrice.length <= 10 ? `${x.name}(${shortPrice})` : x.name;
            });
            const memo = grp.items.map((x) => {
              const extra = [x.priceNote, x.rangeNote].filter(Boolean).join(' / ');
              return `・${x.name}${extra ? '：' + extra : ''}`;
            }).join('\n');
            calDrafts.push({
              date: grp.date,
              title: titleParts.join('・'),
              memo
            });
          });
      } else {
        calPicked
          .slice()
          .sort((a, b) => String(a.date).localeCompare(String(b.date)))
          .forEach((it) => {
            const shortPrice = it.priceNote ? it.priceNote.replace(/[（(][^）)]*[）)]/g, '').trim() : '';
            calDrafts.push({
              date: it.date,
              title: shortPrice && shortPrice.length <= 12 ? `${it.name} ${shortPrice}` : it.name,
              memo: [it.priceNote, it.rangeNote].filter(Boolean).join(' / ')
            });
          });
      }
    }

    const shopDrafts = shopPicked
      .slice()
      .sort((a, b) => String(a.date).localeCompare(String(b.date)))
      .map((it) => ({
        title: it.name,
        date: it.date,
        place: storePlaceName
      }));

    flyerDraft = { selVal, storePlaceName, calDrafts, shopDrafts };
    document.getElementById('hubFlyerSelectStep').hidden = true;
    document.getElementById('hubFlyerReviewStep').hidden = false;
    renderFlyerReviewList();
  }

  let flyerCommitInFlight = false;

  async function commitSelectedFlyerItems() {
    if (flyerCommitInFlight) return;
    const calDrafts = (flyerDraft.calDrafts || []).filter((c) => String(c.title || '').trim());
    const shopDrafts = (flyerDraft.shopDrafts || []).filter((s) => String(s.title || '').trim());
    if (calDrafts.length === 0 && shopDrafts.length === 0) return;

    flyerCommitInFlight = true;
    const commitBtn = document.getElementById('hubFlyerConfirmCommitBtn');
    if (commitBtn) commitBtn.disabled = true;
    try {

    const selVal = flyerDraft.selVal || 'cat_super_halows';
    const cfg = loadHubConfig();
    const myPid = getActivePartnerId(cfg);
    let createdCount = 0;
    let storePlaceName = flyerDraft.storePlaceName || 'ハローズ';

    const pStore = await ensurePaircalStore();
    if (!Array.isArray(pStore.categories) || pStore.categories.length === 0) {
      pStore.categories = [
        { id: 'shared', label: '二人予定', shortLabel: '二人予定', icon: '💕', accentColor: '#FF8FAB', bgColor: '#FFE5EC', textColor: '#9E2A47', borderColor: '#FFC2D1', order: 1 },
        { id: 'partnerA', label: 'ゆうと予定', shortLabel: 'ゆうと予定', icon: '🐻', accentColor: '#56CFE1', bgColor: '#E2F9FC', textColor: '#136370', borderColor: '#A9E9F2', order: 2 },
        { id: 'partnerB', label: 'さや予定', shortLabel: 'さや予定', icon: '🐰', accentColor: '#B388EB', bgColor: '#F3EAFF', textColor: '#59318F', borderColor: '#DEC9FC', order: 3 }
      ];
    }

    let targetCat = null;
    if (selVal.startsWith('__new__:')) {
      const newStoreName = selVal.slice('__new__:'.length).trim() || storePlaceName || 'スーパー';
      targetCat = {
        id: 'cat_super_' + Date.now() + '_' + Math.random().toString(36).slice(2, 5),
        label: newStoreName + '特売',
        shortLabel: newStoreName.slice(0, 6),
        icon: '🛒',
        accentColor: '#F97316',
        bgColor: '#FFF7ED',
        textColor: '#9A3412',
        borderColor: '#FDBA74',
        order: pStore.categories.length + 1,
        isSupermarket: true,
        supermarketName: newStoreName,
        supermarketAliases: []
      };
      if (calDrafts.length > 0) {
        pStore.categories.push(targetCat);
        pStore.categoriesUpdatedAt = new Date().toISOString();
      }
    } else {
      targetCat = pStore.categories.find((c) => c && c.id === selVal);
      if (!targetCat) {
        targetCat = {
          id: 'cat_super_halows',
          label: 'ハローズ特売',
          shortLabel: 'ハローズ',
          icon: '🛒',
          accentColor: '#F97316',
          bgColor: '#FFF7ED',
          textColor: '#9A3412',
          borderColor: '#FDBA74',
          order: pStore.categories.length + 1,
          isSupermarket: true,
          supermarketName: 'ハローズ',
          supermarketAliases: ['はろーず', 'HALOWS', 'ハローズ特売']
        };
        if (calDrafts.length > 0) {
          pStore.categories.push(targetCat);
          pStore.categoriesUpdatedAt = new Date().toISOString();
        }
      }
    }
    const targetCatLabel = (targetCat && targetCat.label) || (storePlaceName + '特売');

    if (calDrafts.length > 0) {
      const nowIso = new Date().toISOString();
      calDrafts.forEach((cd) => {
        const evId = 'flyer_' + Date.now() + '_' + Math.random().toString(36).slice(2, 7);
        pStore.events[evId] = {
          id: evId,
          date: cd.date || todayYmd(),
          title: String(cd.title || '').trim(),
          categoryId: targetCat.id,
          color: targetCat.accentColor || '#F97316',
          isAllDay: true,
          memo: String(cd.memo || '').trim(),
          isTask: false,
          isShoppingItem: false,
          notifyTarget: 'both',
          googleCalSynced: false,
          createdBy: myPid,
          createdAt: nowIso,
          updatedAt: nowIso
        };
        createdCount++;
      });
      await savePaircalStore(pStore);
    }

    let addedShopCount = 0;
    if (shopDrafts.length > 0) {
      await addShoppingItemsBatch(
        shopDrafts.map((sd) => ({
          title: String(sd.title || '').trim(),
          date: String(sd.date || '').trim(),
          place: String(sd.place || '').trim()
        })),
        { silent: true }
      );
      addedShopCount = shopDrafts.length;
    }

    document.getElementById('hubFlyerModal').hidden = true;
    await refreshCalendarCard(false);
    if (createdCount > 0) notifyPaircalStoreChanged(false);
    const parts = [];
    if (createdCount > 0) parts.push(`「${targetCatLabel}」へ ${createdCount}件`);
    if (addedShopCount > 0) parts.push(`買い物リストへ ${addedShopCount}品`);
    showToast(`✅ ${parts.join('・')} 登録しました！`);
    } finally {
      flyerCommitInFlight = false;
      if (commitBtn) commitBtn.disabled = false;
    }
  }

  async function init() {
    applyPlatformClasses();
    setupBackGuard();
    if ('serviceWorker' in navigator) {
      // 別アプリから戻った瞬間に強制リロードされないよう、自動reloadは廃止。
      // 新版が検知されたら右上のバージョン表示だけハイライトし、ユーザーのタイミングでタップ更新できるようにする。
      navigator.serviceWorker.addEventListener('controllerchange', () => {
        const vp = document.querySelector('.ver-pill');
        if (vp && !vp.classList.contains('has-update')) {
          vp.classList.add('has-update');
          vp.title = '新しいバージョンがあります（タップで更新）';
        }
      });
      navigator.serviceWorker.register('./sw.js', { updateViaCache: 'none' }).catch(() => {});
    }

    // 別アプリから戻った時はリロードせず、現在の画面のままデータだけを静かに最新化
    document.addEventListener('visibilitychange', () => {
      updateShoppingFastPollTimer();
      if (document.visibilityState === 'visible' && currentTab === 'home') {
        void refreshHomeDashboard(true, false);
        triggerFastShoppingSync(false);
      }
    });

    // バージョンバッジ（右上）タップで、まず更新前バックアップをGoogleドライブへ保存してから最新版へ強制更新
    const verPill = document.querySelector('.ver-pill');
    if (verPill) {
      verPill.style.cursor = 'pointer';
      verPill.title = 'タップでバックアップ後に最新バージョンへ更新';
      let verUpdating = false;
      verPill.addEventListener('click', async () => {
        if (verUpdating) return;
        verUpdating = true;
        showToast('☁️ 更新前バックアップを保存中...');
        try {
          const who = getActiveOwnerKey();
          await Promise.race([
            runPersonalDriveBackupNow(who, { force: true, silent: true }),
            new Promise((resolve) => setTimeout(resolve, 12000))
          ]);
        } catch (ignore) {}
        showToast('🔄 最新バージョンを確認・更新中...');
        try {
          if ('caches' in window) {
            const ks = await caches.keys();
            await Promise.all(ks.map((k) => caches.delete(k)));
          }
          if ('serviceWorker' in navigator) {
            const regs = await navigator.serviceWorker.getRegistrations();
            await Promise.all(regs.map((r) => r.update().catch(() => {})));
          }
        } catch (ignore) {}
        const u = new URL(window.location.href);
        u.searchParams.set('_u', String(Date.now()));
        window.location.replace(u.toString());
      });
    }

    ['paircal', 'receipt', 'kakeibo', 'recipe'].forEach((key) => {
      const fr = document.getElementById('frame-' + key);
      if (fr) {
        fr.addEventListener('load', () => {
          // 正常時は子アプリからの life-hub:*-ready で即フラッシュ。万一readyが届かない場合のみ2.5秒後に安全フォールバック
          setTimeout(() => {
            if (!frameReady[key]) {
              frameReady[key] = true;
              flushPendingMessages(key);
            }
          }, 2500);
        });
      }
    });

    const hasSavedCfg = await hydrateHubConfigFromIdb();
    const cfg = loadHubConfig();
    const isFirstLaunch = !hasSavedCfg;

    if (isFirstLaunch) {
      applyHubTheme(cfg.theme);
      updateCenterFab('home');
      const onboardModal = document.getElementById('hubOnboardingModal');
      if (onboardModal) {
        const onboardPassEl = document.getElementById('hubOnboardPassInput');
        if (onboardPassEl) {
          onboardPassEl.value = cfg.passcode && cfg.passcode !== DEFAULT_PROD_PASS ? cfg.passcode : '';
        }
        onboardModal.hidden = false;
        onboardModal.querySelectorAll('[data-onboard-owner]').forEach((btn) => {
          btn.addEventListener('click', async () => {
            const chosen = btn.dataset.onboardOwner === 'saya' ? 'saya' : 'yuto';
            const enteredPass = onboardPassEl ? onboardPassEl.value.trim() : '';
            const baseCfg = loadHubConfig();
            const initCfg = Object.assign({}, baseCfg, {
              owner: chosen,
              passcode: enteredPass || baseCfg.passcode
            });
            await migrateLegacyProdKakeiboForOwner(chosen, false);
            syncConfigToAllProdApps(initCfg);
            onboardModal.hidden = true;
            updateGreeting(initCfg);
            maybeShowWelcomeSplash(false);
            refreshHomeDashboard(true, true);
            setTimeout(() => {
              warmStartPaircalInBackground();
              setTimeout(warmStartRecipeInBackground, 250);
            }, 150);
            showToast(`🐾 ${chosen === 'saya' ? 'さや' : 'ゆうと'}として「あしあと」を開始しました！`);
          });
        });
      }
    } else {
      syncConfigToAllProdApps(cfg);
      updateGreeting(cfg);
      updateCenterFab('home');
      maybeShowWelcomeSplash(false);
      refreshHomeDashboard(true, true);
      setTimeout(() => {
        warmStartPaircalInBackground();
        setTimeout(warmStartRecipeInBackground, 250);
        void repairExistingFlyerAndShoppingDataOnce();
        setTimeout(() => {
          void maybeAutoRecoverOrPeriodicBackup(cfg.owner);
        }, 2500);
      }, 150);
    }

    // ボトムナビ（中央ボタン以外）
    document.querySelectorAll('.nav-tab[data-tab]').forEach((btn) => {
      if (btn.dataset.tab === 'center-action') return;
      btn.addEventListener('click', () => switchTab(btn.dataset.tab));
    });
    setupCenterFabInteractions();
    bindQuickSheetActions();

    // ホーム内サブタブ切替
    document.querySelectorAll('.home-seg-btn').forEach((btn) => {
      btn.addEventListener('click', () => switchHomeSubTab(btn.dataset.homeSub));
    });

    // ホームカードのショートカット導線
    const openRcptBtn = document.getElementById('dashOpenReceiptBtn');
    if (openRcptBtn) openRcptBtn.addEventListener('click', () => switchTab('receipt', { openLatestPending: true }));

    const dashAddEventBtn = document.getElementById('dashAddEventBtn');
    if (dashAddEventBtn) dashAddEventBtn.addEventListener('click', () => sendToFrame('paircal', { type: 'hub:paircal-action', action: 'add-event' }, true));
    const dashOpenFlyerBtn = document.getElementById('dashOpenFlyerBtn');
    if (dashOpenFlyerBtn) dashOpenFlyerBtn.addEventListener('click', openFlyerModal);
    const dashOpenShiftBtn = document.getElementById('dashOpenShiftBtn');
    if (dashOpenShiftBtn) dashOpenShiftBtn.addEventListener('click', () => sendToFrame('paircal', { type: 'hub:paircal-action', action: 'open-shift' }, true));
    const dashOpenCalBtn = document.getElementById('dashOpenCalBtn');
    if (dashOpenCalBtn) dashOpenCalBtn.addEventListener('click', () => switchTab('paircal'));

    // 🏷️ チラシ特売モーダル操作
    const flyerModal = document.getElementById('hubFlyerModal');
    const closeFlyerBtn = document.getElementById('hubCloseFlyerBtn');
    if (closeFlyerBtn) closeFlyerBtn.addEventListener('click', () => { flyerModal.hidden = true; });
    if (flyerModal) flyerModal.addEventListener('click', (e) => { if (e.target === flyerModal) flyerModal.hidden = true; });

    const flyerClipboardBtn = document.getElementById('hubFlyerPasteClipboardBtn');
    if (flyerClipboardBtn) {
      flyerClipboardBtn.addEventListener('click', async () => {
        try {
          const text = await navigator.clipboard.readText();
          if (!text || !text.trim()) {
            showToast('クリップボードが空です。下の欄へ直接貼り付けてください');
            return;
          }
          document.getElementById('hubFlyerTextarea').value = text;
          await processFlyerText(text);
        } catch (err) {
          showToast('自動貼り付けが許可されていないため、下の枠に長押し貼り付けしてください');
          const ta = document.getElementById('hubFlyerTextarea');
          if (ta) ta.focus();
        }
      });
    }
    const flyerParseBtn = document.getElementById('hubFlyerParseBtn');
    if (flyerParseBtn) {
      flyerParseBtn.addEventListener('click', () => {
        processFlyerText(document.getElementById('hubFlyerTextarea').value);
      });
    }
    const flyerItemList = document.getElementById('hubFlyerItemList');
    if (flyerItemList) {
      flyerItemList.addEventListener('click', (e) => {
        const shopBtn = e.target.closest('[data-flyer-shop-id]');
        if (shopBtn) {
          const target = flyerState.items.find((it) => it.id === shopBtn.dataset.flyerShopId);
          if (target) {
            target.addShop = !target.addShop;
            renderFlyerSelectList();
          }
          return;
        }
        const calBtn = e.target.closest('[data-flyer-cal-id]');
        if (calBtn) {
          const target = flyerState.items.find((it) => it.id === calBtn.dataset.flyerCalId);
          if (target) {
            // 特売予定を選んだだけでは買い物リストに自動追加しない（右の🛒ボタンで明示ONにした場合のみ追加）
            target.addCal = !target.addCal;
            renderFlyerSelectList();
          }
        }
      });
    }
    const flyerSelectAllBtn = document.getElementById('hubFlyerSelectAllBtn');
    if (flyerSelectAllBtn) {
      flyerSelectAllBtn.addEventListener('click', () => {
        flyerState.items.forEach((it) => {
          it.addCal = true;
        });
        renderFlyerSelectList();
      });
    }
    const flyerClearAllBtn = document.getElementById('hubFlyerClearAllBtn');
    if (flyerClearAllBtn) {
      flyerClearAllBtn.addEventListener('click', () => {
        flyerState.items.forEach((it) => {
          it.addCal = false;
          it.addShop = false;
        });
        renderFlyerSelectList();
      });
    }
    const flyerRepasteBtn = document.getElementById('hubFlyerRepasteBtn');
    if (flyerRepasteBtn) {
      flyerRepasteBtn.addEventListener('click', () => {
        document.getElementById('hubFlyerPasteStep').hidden = false;
        document.getElementById('hubFlyerSelectStep').hidden = true;
        document.getElementById('hubFlyerReviewStep').hidden = true;
      });
    }
    const flyerCommitBtn = document.getElementById('hubFlyerCommitBtn');
    if (flyerCommitBtn) flyerCommitBtn.addEventListener('click', openFlyerReviewStep);

    const backToSelect = () => {
      document.getElementById('hubFlyerReviewStep').hidden = true;
      document.getElementById('hubFlyerSelectStep').hidden = false;
    };
    const flyerBackTopBtn = document.getElementById('hubFlyerBackTopBtn');
    if (flyerBackTopBtn) flyerBackTopBtn.addEventListener('click', backToSelect);
    const flyerBackToSelectBtn = document.getElementById('hubFlyerBackToSelectBtn');
    if (flyerBackToSelectBtn) flyerBackToSelectBtn.addEventListener('click', backToSelect);

    const flyerReviewList = document.getElementById('hubFlyerReviewList');
    if (flyerReviewList) {
      flyerReviewList.addEventListener('input', (e) => {
        const el = e.target;
        const calCard = el.closest('[data-rev-cal-idx]');
        if (calCard && el.dataset.revCalField) {
          const idx = Number(calCard.dataset.revCalIdx);
          if (flyerDraft.calDrafts[idx]) {
            flyerDraft.calDrafts[idx][el.dataset.revCalField] = el.value;
          }
          return;
        }
        const shopCard = el.closest('[data-rev-shop-idx]');
        if (shopCard && el.dataset.revShopField) {
          const idx = Number(shopCard.dataset.revShopIdx);
          if (flyerDraft.shopDrafts[idx]) {
            flyerDraft.shopDrafts[idx][el.dataset.revShopField] = el.value;
          }
        }
      });
      flyerReviewList.addEventListener('click', (e) => {
        const calDel = e.target.closest('[data-rev-cal-del]');
        if (calDel) {
          const idx = Number(calDel.dataset.revCalDel);
          if (!Number.isNaN(idx)) {
            flyerDraft.calDrafts.splice(idx, 1);
            renderFlyerReviewList();
          }
          return;
        }
        const shopDel = e.target.closest('[data-rev-shop-del]');
        if (shopDel) {
          const idx = Number(shopDel.dataset.revShopDel);
          if (!Number.isNaN(idx)) {
            flyerDraft.shopDrafts.splice(idx, 1);
            renderFlyerReviewList();
          }
        }
      });
    }
    const flyerFinalCommitBtn = document.getElementById('hubFlyerFinalCommitBtn');
    if (flyerFinalCommitBtn) flyerFinalCommitBtn.addEventListener('click', commitSelectedFlyerItems);

    const dashShoppingCard = document.getElementById('dashShoppingCard');
    if (dashShoppingCard) dashShoppingCard.addEventListener('click', () => switchHomeSubTab('shopping'));

    const dashOpenMealsBtn = document.getElementById('dashOpenMealsBtn');
    if (dashOpenMealsBtn) {
      dashOpenMealsBtn.addEventListener('click', () => {
        sendToFrame('recipe', { type: 'hub:recipe-action', action: 'switch-tab', tab: 'meals' }, true);
      });
    }
    const dashTodayMealsBody = document.getElementById('dashTodayMealsBody');
    if (dashTodayMealsBody) {
      dashTodayMealsBody.addEventListener('click', (e) => {
        const tile = e.target.closest('.dash-meal-tile');
        if (tile) {
          const rid = tile.dataset.mealRecipeId || '';
          const title = tile.dataset.mealTitle || '';
          if (rid || title) {
            sendToFrame('recipe', { type: 'hub:recipe-action', action: 'open-recipe', recipeId: rid, title }, true);
            return;
          }
        }
        if (e.target.closest('[data-open-meals]') || tile) {
          sendToFrame('recipe', { type: 'hub:recipe-action', action: 'switch-tab', tab: 'meals' }, true);
        }
      });
    }

    const dashBudgetTapArea = document.getElementById('dashBudgetTapArea');
    if (dashBudgetTapArea) dashBudgetTapArea.addEventListener('click', () => switchTab('kakeibo'));
    document.querySelectorAll('[data-budget-scope]').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        homeBudgetScope = btn.dataset.budgetScope === 'all' ? 'all' : 'variable';
        refreshBudgetCard();
      });
    });
    const dashBudgetEyeBtn = document.getElementById('dashBudgetEyeBtn');
    if (dashBudgetEyeBtn) {
      dashBudgetEyeBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        const next = !isHubBalanceMasked();
        safeSetLs(HUB_BALANCE_MASK_KEY, next ? '1' : '0');
        refreshBudgetCard();
        try {
          const kWin = document.getElementById('frame-kakeibo')?.contentWindow;
          if (kWin) kWin.postMessage({ type: 'hub:balance-mask-changed', masked: next }, window.location.origin);
        } catch (ignore) {}
        showToast(next ? '🙈 金額を目隠ししました' : '👁️ 金額を表示しました');
      });
    }
    const dashEditBudgetBtn = document.getElementById('dashEditBudgetBtn');
    if (dashEditBudgetBtn) {
      dashEditBudgetBtn.addEventListener('click', async (e) => {
        e.stopPropagation();
        await openSettingsModal();
        const acc = document.getElementById('hubSettingsKakeiboAcc');
        if (acc) {
          acc.open = true;
          acc.scrollIntoView({ behavior: 'smooth', block: 'center' });
        }
        const inp = document.getElementById('hubMonthlyBudgetInput');
        if (inp) setTimeout(() => inp.focus(), 180);
      });
    }
    const homeTopQuickInputBtn = document.getElementById('homeTopQuickInputBtn');
    if (homeTopQuickInputBtn) homeTopQuickInputBtn.addEventListener('click', () => sendToFrame('kakeibo', { type: 'hub:kakeibo-action', action: 'open-input' }, true));
    const homeTopQuickReceiptBtn = document.getElementById('homeTopQuickReceiptBtn');
    if (homeTopQuickReceiptBtn) homeTopQuickReceiptBtn.addEventListener('click', () => switchTab('receipt'));
    const dashQuickInputBtn = document.getElementById('dashQuickInputBtn');
    if (dashQuickInputBtn) dashQuickInputBtn.addEventListener('click', () => sendToFrame('kakeibo', { type: 'hub:kakeibo-action', action: 'open-input' }, true));
    const dashQuickReceiptBtn = document.getElementById('dashQuickReceiptBtn');
    if (dashQuickReceiptBtn) dashQuickReceiptBtn.addEventListener('click', () => switchTab('receipt'));
    const dashOpenKakeiboBtn = document.getElementById('dashOpenKakeiboBtn');
    if (dashOpenKakeiboBtn) dashOpenKakeiboBtn.addEventListener('click', () => switchTab('kakeibo'));

    const dashGoFridgeBtn = document.getElementById('dashGoFridgeBtn');
    if (dashGoFridgeBtn) dashGoFridgeBtn.addEventListener('click', () => sendToFrame('recipe', { type: 'hub:recipe-action', action: 'switch-tab', tab: 'fridge' }, true));
    const dashGoReadyBtn = document.getElementById('dashGoReadyBtn');
    if (dashGoReadyBtn) dashGoReadyBtn.addEventListener('click', () => sendToFrame('recipe', { type: 'hub:recipe-action', action: 'switch-tab', tab: 'recipes' }, true));
    const dashGoRecipeBtn = document.getElementById('dashGoRecipeBtn');
    if (dashGoRecipeBtn) dashGoRecipeBtn.addEventListener('click', () => sendToFrame('recipe', { type: 'hub:recipe-action', action: 'switch-tab', tab: 'catalog' }, true));
    const dashAskGeminiRecipeBtn = document.getElementById('dashAskGeminiRecipeBtn');
    if (dashAskGeminiRecipeBtn) dashAskGeminiRecipeBtn.addEventListener('click', () => { void handleAskTodayRecipeInGemini(); });

    // ホーム：自分のタスク操作
    const openPaircalTaskCalBtn = document.getElementById('openPaircalTaskCalBtn');
    if (openPaircalTaskCalBtn) openPaircalTaskCalBtn.addEventListener('click', () => sendToFrame('paircal', { type: 'hub:paircal-action', action: 'open-tasks' }, true));

    const taskForm = document.getElementById('homeTaskAddForm');
    if (taskForm) {
      taskForm.addEventListener('submit', async (e) => {
        e.preventDefault();
        const input = document.getElementById('homeTaskInput');
        const val = input.value.trim();
        if (!val) return;
        input.value = '';
        await handleHomeAddTask(val);
      });
    }

    ['homeTaskActiveList', 'homeTaskDoneList'].forEach((listId) => {
      const listEl = document.getElementById(listId);
      if (!listEl) return;
      listEl.addEventListener('click', (e) => {
        const row = e.target.closest('[data-task-id]');
        if (!row) return;
        const id = row.dataset.taskId;
        if (e.target.closest('[data-task-toggle]')) {
          const nextDone = e.target.closest('[data-task-toggle]').dataset.taskToggle === '1';
          handleHomeToggleTask(id, nextDone);
        } else if (e.target.closest('[data-task-del]')) {
          handleHomeDeleteTask(id);
        }
      });
    });

    const homeTaskClearDoneBtn = document.getElementById('homeTaskClearDoneBtn');
    if (homeTaskClearDoneBtn) {
      homeTaskClearDoneBtn.addEventListener('click', () => {
        void handleHomeClearAllDoneTasks();
      });
    }

    // ホーム：ペアカレ共有買い物リスト操作
    const homeShopOpenPaircalBtn = document.getElementById('homeShopOpenPaircalBtn');
    if (homeShopOpenPaircalBtn) homeShopOpenPaircalBtn.addEventListener('click', () => sendToFrame('paircal', { type: 'hub:paircal-action', action: 'open-shopping' }, true));
    const homeShopReceiptBtn = document.getElementById('homeShopReceiptBtn');
    if (homeShopReceiptBtn) homeShopReceiptBtn.addEventListener('click', () => switchTab('receipt'));
    const runManualShoppingFastSync = async () => {
      setShoppingSyncBusy(true);
      showToast('⚡ 買い物リストを最新化中...');
      await fetchShoppingListFromGas({ forceDrain: true, silent: false });
    };

    const homeShopQuickSyncBtn = document.getElementById('homeShopQuickSyncBtn');
    if (homeShopQuickSyncBtn) {
      homeShopQuickSyncBtn.addEventListener('click', () => {
        void runManualShoppingFastSync();
      });
    }

    const homeShopSyncBtn = document.getElementById('homeShopSyncBtn');
    if (homeShopSyncBtn) {
      homeShopSyncBtn.addEventListener('click', () => {
        void runManualShoppingFastSync();
      });
    }

    const homeShopClearDoneBtn = document.getElementById('homeShopClearDoneBtn');
    if (homeShopClearDoneBtn) {
      homeShopClearDoneBtn.addEventListener('click', () => {
        void handleHomeClearAllDoneShopping();
      });
    }

    const homeShopClearAllBtn = document.getElementById('homeShopClearAllBtn');
    if (homeShopClearAllBtn) {
      homeShopClearAllBtn.addEventListener('click', () => {
        void handleHomeClearAllUnboughtShopping();
      });
    }

    const shopForm = document.getElementById('homeShopAddForm');
    if (shopForm) {
      shopForm.addEventListener('submit', async (e) => {
        e.preventDefault();
        const input = document.getElementById('homeShopInput');
        const dateEl = document.getElementById('homeShopDateInput');
        const placeEl = document.getElementById('homeShopPlaceInput');
        const val = input.value.trim();
        if (!val) return;
        const dateVal = dateEl ? String(dateEl.value || '').trim() : '';
        const placeVal = placeEl ? String(placeEl.value || '').trim() : '';
        input.value = '';
        if (dateEl) dateEl.value = '';
        if (placeEl) placeEl.value = '';
        await handleHomeAddShopping(val, {
          date: dateVal,
          hasDate: Boolean(dateVal),
          place: placeVal
        });
      });
    }

    // ホーム買い物アイテム編集モーダル
    let editingShopItemId = '';
    const shopEditModal = document.getElementById('hubShopEditModal');
    const closeShopEditModal = () => {
      editingShopItemId = '';
      if (shopEditModal) shopEditModal.hidden = true;
    };

    async function openHomeShopEditModal(itemId) {
      if (!shopEditModal || !itemId) return;
      const item = cachedShoppingItems.find((it) => it && it.id === itemId);
      if (!item) return;
      if (String(itemId).startsWith('tmp_shop_')) {
        showToast('登録を保存中です。少し待ってから編集してください');
        return;
      }
      editingShopItemId = itemId;

      const titleInp = document.getElementById('hubShopEditTitle');
      const dateInp = document.getElementById('hubShopEditDate');
      const placeInp = document.getElementById('hubShopEditPlace');
      const memoInp = document.getElementById('hubShopEditMemo');
      const chipsWrap = document.getElementById('hubShopEditPlaceChips');

      if (titleInp) titleInp.value = String(item.title || '').trim();
      if (dateInp) dateInp.value = item.date ? String(item.date).slice(0, 10) : '';
      if (placeInp) placeInp.value = String(item.place || '').trim();
      if (memoInp) memoInp.value = String(item.memo || '').trim();

      if (chipsWrap) {
        let superNames = [];
        try {
          const pStore = await loadPaircalStore(false);
          superNames = (Array.isArray(pStore && pStore.categories) ? pStore.categories : [])
            .filter((c) => c && c.isSupermarket && (c.supermarketName || c.label))
            .map((c) => String(c.supermarketName || c.label).replace(/特売$/, '').trim());
        } catch (ignore) {}
        const defaults = ['ハローズ', 'イオン', 'ダイソー', '業務スーパー', 'ドラッグストア'];
        const uniq = [...new Set([...superNames, ...defaults].filter(Boolean))].slice(0, 8);
        chipsWrap.innerHTML = uniq.map((st) => `<button type="button" class="hub-chip-btn" data-shop-place-chip="${escapeHtml(st)}">📍 ${escapeHtml(st)}</button>`).join('') +
          '<button type="button" class="hub-chip-btn" data-shop-place-chip="">クリア</button>';
      }

      shopEditModal.hidden = false;
    }

    if (shopEditModal) {
      document.getElementById('hubCloseShopEditBtn')?.addEventListener('click', closeShopEditModal);
      document.getElementById('hubCancelShopEditBtn')?.addEventListener('click', closeShopEditModal);
      shopEditModal.addEventListener('click', (e) => { if (e.target === shopEditModal) closeShopEditModal(); });
      document.getElementById('hubShopEditDateClearBtn')?.addEventListener('click', () => {
        const d = document.getElementById('hubShopEditDate');
        if (d) d.value = '';
      });
      shopEditModal.addEventListener('click', (e) => {
        const dateBtn = e.target.closest('[data-shop-date-preset]');
        if (dateBtn) {
          const mode = dateBtn.dataset.shopDatePreset;
          const dInp = document.getElementById('hubShopEditDate');
          if (!dInp) return;
          if (mode === 'none') {
            dInp.value = '';
          } else {
            const dt = new Date();
            if (mode === 'tomorrow') dt.setDate(dt.getDate() + 1);
            dInp.value = `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}-${String(dt.getDate()).padStart(2, '0')}`;
          }
          return;
        }
        const placeBtn = e.target.closest('[data-shop-place-chip]');
        if (placeBtn) {
          const pInp = document.getElementById('hubShopEditPlace');
          if (pInp) pInp.value = placeBtn.dataset.shopPlaceChip || '';
        }
      });

      document.getElementById('hubSaveShopEditBtn')?.addEventListener('click', async () => {
        if (!editingShopItemId) return;
        const targetId = editingShopItemId;
        const titleVal = String(document.getElementById('hubShopEditTitle')?.value || '').trim();
        if (!titleVal) {
          showToast('商品名を入力してください');
          return;
        }
        const dateVal = String(document.getElementById('hubShopEditDate')?.value || '').trim();
        const placeVal = String(document.getElementById('hubShopEditPlace')?.value || '').trim();
        const memoVal = String(document.getElementById('hubShopEditMemo')?.value || '').trim();
        closeShopEditModal();
        await handleHomeUpdateShopping(targetId, {
          title: titleVal,
          date: dateVal,
          place: placeVal,
          memo: memoVal
        });
      });
    }

    ['homeShopActiveList', 'homeShopDoneList'].forEach((listId) => {
      const listEl = document.getElementById(listId);
      if (!listEl) return;
      listEl.addEventListener('click', (e) => {
        const row = e.target.closest('[data-shop-id]');
        if (!row) return;
        const id = row.dataset.shopId;
        if (e.target.closest('[data-shop-toggle]')) {
          const nextDone = e.target.closest('[data-shop-toggle]').dataset.shopToggle === '1';
          handleHomeToggleShopping(id, nextDone);
        } else if (e.target.closest('[data-shop-del]')) {
          handleHomeDeleteShopping(id);
        } else if (e.target.closest('[data-shop-edit]')) {
          void openHomeShopEditModal(id);
        }
      });
    });

    // 🏷️ ホーム：底値・価格推移メモカード＆モーダル操作
    const homePriceAddBtn = document.getElementById('homePriceAddBtn');
    if (homePriceAddBtn) {
      homePriceAddBtn.addEventListener('click', () => openPriceEditModal(null));
    }
    const homePriceSearchInput = document.getElementById('homePriceSearchInput');
    if (homePriceSearchInput) {
      homePriceSearchInput.addEventListener('input', () => {
        if (homePriceSearchInput.value.trim()) activePriceCategory = '';
        renderHomePriceMemoCard();
      });
    }
    const homePriceCatBar = document.getElementById('homePriceCatBar');
    if (homePriceCatBar) {
      homePriceCatBar.addEventListener('click', (e) => {
        const chip = e.target.closest('[data-price-cat]');
        if (!chip) return;
        const catId = chip.dataset.priceCat || '';
        if (homePriceSearchInput && homePriceSearchInput.value) {
          homePriceSearchInput.value = '';
        }
        activePriceCategory = (activePriceCategory === catId) ? '' : catId;
        renderHomePriceMemoCard();
      });
    }
    const homePriceShowMoreBtn = document.getElementById('homePriceShowMoreBtn');
    if (homePriceShowMoreBtn) {
      homePriceShowMoreBtn.addEventListener('click', () => {
        activePriceCategory = '';
        renderHomePriceMemoCard();
      });
    }
    const homePriceList = document.getElementById('homePriceList');
    if (homePriceList) {
      homePriceList.addEventListener('click', (e) => {
        const btn = e.target.closest('[data-price-group]');
        if (!btn) return;
        openPriceDetailModal(btn.dataset.priceGroup || '');
      });
    }

    const priceDetailModal = document.getElementById('hubPriceDetailModal');
    const closePriceDetailModal = () => { if (priceDetailModal) priceDetailModal.hidden = true; };
    const closePriceDetailBtn = document.getElementById('hubClosePriceDetailBtn');
    if (closePriceDetailBtn) closePriceDetailBtn.addEventListener('click', closePriceDetailModal);
    if (priceDetailModal) {
      priceDetailModal.addEventListener('click', (e) => { if (e.target === priceDetailModal) closePriceDetailModal(); });
    }
    const priceModeSeg = document.getElementById('hubPriceModeSeg');
    if (priceModeSeg) {
      priceModeSeg.addEventListener('click', (e) => {
        const btn = e.target.closest('[data-price-mode]');
        if (!btn) return;
        activePriceDetailMode = btn.dataset.priceMode === 'total' ? 'total' : 'unit';
        renderPriceDetailModal();
      });
    }
    const priceDetailAddBtn = document.getElementById('hubPriceDetailAddBtn');
    if (priceDetailAddBtn) {
      priceDetailAddBtn.addEventListener('click', () => {
        const g = groupPriceMemos(cachedPriceMemos).find((x) => x.key === activePriceDetailKey);
        const latest = g && g.latest;
        openPriceEditModal({
          name: (g && g.displayName) || '',
          unitType: (latest && latest.unitType) || ''
        });
      });
    }
    const priceHistoryList = document.getElementById('hubPriceHistoryList');
    if (priceHistoryList) {
      priceHistoryList.addEventListener('click', (e) => {
        const editBtn = e.target.closest('[data-pm-edit]');
        if (editBtn) {
          const entry = cachedPriceMemos.find((x) => x && x.id === editBtn.dataset.pmEdit);
          if (entry) openPriceEditModal(entry);
          return;
        }
        const delBtn = e.target.closest('[data-pm-del]');
        if (delBtn) {
          void deletePriceMemoById(delBtn.dataset.pmDel || '');
        }
      });
    }

    const priceEditModal = document.getElementById('hubPriceEditModal');
    const closePriceEditModal = () => {
      if (priceEditModal) priceEditModal.hidden = true;
      editingPriceMemoId = '';
    };
    const closePriceEditBtn = document.getElementById('hubClosePriceEditBtn');
    const cancelPriceEditBtn = document.getElementById('hubCancelPriceEditBtn');
    if (closePriceEditBtn) closePriceEditBtn.addEventListener('click', closePriceEditModal);
    if (cancelPriceEditBtn) cancelPriceEditBtn.addEventListener('click', closePriceEditModal);
    if (priceEditModal) {
      priceEditModal.addEventListener('click', (e) => { if (e.target === priceEditModal) closePriceEditModal(); });
    }
    const priceEditPrice = document.getElementById('hubPriceEditPrice');
    const priceEditUnitAmount = document.getElementById('hubPriceEditUnitAmount');
    const priceEditUnitType = document.getElementById('hubPriceEditUnitType');
    if (priceEditPrice) priceEditPrice.addEventListener('input', updatePriceEditUnitPreview);
    if (priceEditUnitAmount) priceEditUnitAmount.addEventListener('input', updatePriceEditUnitPreview);
    if (priceEditUnitType) priceEditUnitType.addEventListener('change', updatePriceEditUnitPreview);
    const priceEditStoreChips = document.getElementById('hubPriceEditStoreChips');
    if (priceEditStoreChips) {
      priceEditStoreChips.addEventListener('click', (e) => {
        const chip = e.target.closest('[data-pm-store-chip]');
        if (!chip) return;
        const inp = document.getElementById('hubPriceEditStore');
        if (inp) inp.value = chip.dataset.pmStoreChip || '';
      });
    }
    const savePriceEditBtn = document.getElementById('hubSavePriceEditBtn');
    if (savePriceEditBtn) {
      savePriceEditBtn.addEventListener('click', () => { void savePriceMemoFromModal(); });
    }

    // ヘッダーアクション
    const refreshDashBtn = document.getElementById('hubRefreshDashBtn');
    if (refreshDashBtn) {
      refreshDashBtn.addEventListener('click', async () => {
        paircalStoreCacheAt = 0;
        warmStartPaircalInBackground();
        sendToFrame('paircal', { type: 'hub:paircal-action', action: 'sync-now' }, false);
        await refreshHomeDashboard(true, true);
        showToast('🔄 カレンダー・タスク・在庫を最新化しました');
      });
    }

    const manualModal = document.getElementById('hubManualModal');
    const openManual = () => { if (manualModal) manualModal.hidden = false; };
    document.getElementById('hubManualBtn').addEventListener('click', openManual);
    document.getElementById('hubCloseManualBtn').addEventListener('click', () => { manualModal.hidden = true; });
    manualModal.addEventListener('click', (e) => { if (e.target === manualModal) manualModal.hidden = true; });

    // 統合設定モーダル
    const modal = document.getElementById('hubSettingsModal');
    document.getElementById('hubSettingsBtn').addEventListener('click', openSettingsModal);
    document.getElementById('hubCloseModalBtn').addEventListener('click', () => { modal.hidden = true; });
    modal.addEventListener('click', (e) => { if (e.target === modal) modal.hidden = true; });

    document.getElementById('hubOpenManualFromSettingsBtn').addEventListener('click', () => {
      modal.hidden = true;
      openManual();
    });

    // 起動時写真の追加・個別削除・全削除・プレビュー
    const photoInput = document.getElementById('hubSplashPhotoInput');
    document.getElementById('hubAddSplashPhotoBtn').addEventListener('click', () => {
      if (photoInput) photoInput.click();
    });
    if (photoInput) {
      photoInput.addEventListener('change', async (e) => {
        const files = Array.from(e.target.files || []);
        e.target.value = '';
        if (files.length === 0) return;
        let added = 0;
        for (const f of files.slice(0, 12)) {
          try {
            const dataUrl = await resizeImageFileToDataUrl(f, 1080);
            editingSplashPhotos.push(dataUrl);
            added++;
          } catch (ignore) {}
        }
        editingSplashPhotos = editingSplashPhotos.slice(0, 12);
        splashPhotosTouched = true;
        renderSplashPhotoGrid();
        if (added > 0) showToast(`📷 ${added}枚の写真を追加しました（「保存」で確定）`);
      });
    }
    const photoGrid = document.getElementById('hubSplashPhotoGrid');
    if (photoGrid) {
      photoGrid.addEventListener('click', async (e) => {
        const delBtn = e.target.closest('[data-photo-idx]');
        if (!delBtn) return;
        const idx = Number(delBtn.dataset.photoIdx);
        if (!Number.isNaN(idx)) {
          const ok = await showHubConfirm('この起動時写真を削除しますか？', '削除する');
          if (!ok) return;
          editingSplashPhotos.splice(idx, 1);
          splashPhotosTouched = true;
          renderSplashPhotoGrid();
        }
      });
    }
    document.getElementById('hubClearSplashPhotosBtn').addEventListener('click', async () => {
      if (editingSplashPhotos.length === 0) return;
      const ok = await showHubConfirm('登録済みの起動時写真をすべて削除しますか？', '全削除する');
      if (!ok) return;
      editingSplashPhotos = [];
      splashPhotosTouched = true;
      renderSplashPhotoGrid();
      showToast('写真をクリアしました（「保存」で確定）');
    });

    document.getElementById('hubPreviewSplashBtn').addEventListener('click', () => {
      modal.hidden = true;
      const draftMsg = document.getElementById('hubSplashMsgInput').value.trim() || DEFAULT_SPLASH_MSG;
      maybeShowWelcomeSplash(true, { photos: editingSplashPhotos.slice(), message: draftMsg });
    });

    document.getElementById('hubOwnerSelect').addEventListener('change', async (e) => {
      const who = e.target.value === 'saya' ? 'saya' : 'yuto';
      const cur = loadHubConfig();
      const sp = getSplashPrefsForOwner(cur, who);
      const nextCfg = Object.assign({}, cur, {
        owner: who,
        splashEnabled: sp.splashEnabled,
        splashShowToday: sp.splashShowToday,
        splashDurationMs: sp.splashDurationMs,
        splashMessage: sp.splashMessage
      });
      syncConfigToAllProdApps(nextCfg);
      await loadSplashFieldsIntoSettings(who);
      await loadPersonalDriveFieldsIntoSettings(who);
      const kSet = loadKakeiSettingsObj(who);
      const budgetInp = document.getElementById('hubMonthlyBudgetInput');
      if (budgetInp) budgetInp.value = kSet.monthlyBudget || '';
      reloadLoadedFrames();
      await refreshHomeDashboard(true, true);
      showToast(`👤 利用者を「${who === 'saya' ? 'さや' : 'ゆうと'}」に切り替えました`);
    });

    const osSelEl = document.getElementById('hubDeviceOsSelect');
    if (osSelEl) {
      osSelEl.addEventListener('change', (e) => {
        const val = ['auto', 'ios', 'android'].includes(e.target.value) ? e.target.value : 'auto';
        safeSetLs(DEVICE_OS_KEY, val);
        applyPlatformClasses(val);
        reloadLoadedFrames();
        schedulePersonalDriveBackup(3000);
        const label = val === 'ios' ? '🍎 iPhone最適化' : val === 'android' ? '🤖 Android最適化' : '✨ 自動判定';
        showToast(`📱 端末UIを「${label}」に切り替えました`);
      });
    }

    document.getElementById('hubThemeSelect').addEventListener('change', (e) => {
      applyHubTheme(e.target.value);
    });

    // 家計簿予算のインライン保存（利用者別に完全分離 #6）
    document.getElementById('hubSaveBudgetBtn').addEventListener('click', () => {
      const targetOwner = document.getElementById('hubOwnerSelect').value === 'saya' ? 'saya' : 'yuto';
      const val = Math.max(0, Math.round(Number(document.getElementById('hubMonthlyBudgetInput').value) || 0));
      const kSet = loadKakeiSettingsObj(targetOwner);
      kSet.monthlyBudget = val;
      saveKakeiSettingsObj(kSet, targetOwner);
      if (targetOwner === getActiveOwnerKey()) {
        sendToFrame('kakeibo', { type: 'hub:kakeibo-action', action: 'sync-budget', monthlyBudget: val }, false);
        refreshBudgetCard();
      }
      schedulePersonalDriveBackup(3000);
      showToast(`💰 ${targetOwner === 'saya' ? 'さや' : 'ゆうと'}の月間予算を ¥${val.toLocaleString()} に更新しました`);
    });

    // 🔑 GAS接続＆パスワード確認テスト（その場で一致確認できる）
    const testGasPassBtn = document.getElementById('hubTestGasPassBtn');
    const passTestStatusEl = document.getElementById('hubPassTestStatus');
    if (testGasPassBtn && passTestStatusEl) {
      testGasPassBtn.addEventListener('click', async () => {
        const gasUrl = (document.getElementById('hubGasUrlInput')?.value || '').trim() || DEFAULT_PROD_GAS_URL;
        const pass = (document.getElementById('hubPasscodeInput')?.value || '').trim() || DEFAULT_PROD_PASS;
        testGasPassBtn.disabled = true;
        passTestStatusEl.hidden = false;
        passTestStatusEl.style.color = '#475569';
        passTestStatusEl.textContent = '⏳ GASへ接続確認中...';
        try {
          const qs = new URLSearchParams({ action: 'inventory', passcode: pass });
          const res = await fetch(gasUrl + '?' + qs.toString(), { method: 'GET' });
          const data = await res.json();
          if (data && data.status === 'ok') {
            const cnt = Array.isArray(data.inventory) ? data.inventory.length : 0;
            passTestStatusEl.style.color = '#047857';
            passTestStatusEl.textContent = `✅ GAS接続OK！（冷蔵庫マスタ ${cnt}件）このまま使えます`;
          } else {
            passTestStatusEl.style.color = '#DC2626';
            passTestStatusEl.textContent = `❌ 不一致：${(data && data.message) || 'パスワードが違います'}（GASのスクリプトプロパティ「APP_PASSCODE」の値と揃えてください）`;
          }
        } catch (err) {
          passTestStatusEl.style.color = '#DC2626';
          passTestStatusEl.textContent = '❌ 通信エラー：GAS URLまたはネット接続を確認してください';
        } finally {
          testGasPassBtn.disabled = false;
        }
      });
    }

    // 初期設定・連携URL・共通・起動時設定をまとめて保存
    async function saveAllHubSettingsAndClose(toastText) {
      const prev = loadHubConfig();
      const ownerVal = document.getElementById('hubOwnerSelect').value === 'saya' ? 'saya' : 'yuto';
      const msgVal = document.getElementById('hubSplashMsgInput').value.trim() || DEFAULT_SPLASH_MSG;
      const mySplashPrefs = {
        splashEnabled: document.getElementById('hubSplashEnabledToggle').checked,
        splashShowToday: document.getElementById('hubSplashTodayToggle').checked,
        splashDurationMs: Number(document.getElementById('hubSplashDurationSelect').value),
        splashMessage: msgVal
      };
      const nextProfiles = Object.assign({}, prev.splashProfiles || { yuto: defaultSplashPrefs(), saya: defaultSplashPrefs() });
      nextProfiles[ownerVal] = mySplashPrefs;
      const nextGasUrl = document.getElementById('hubGasUrlInput').value.trim() || DEFAULT_PROD_GAS_URL;
      const nextPass = document.getElementById('hubPasscodeInput').value.trim() || DEFAULT_PROD_PASS;
      const next = {
        owner: ownerVal,
        theme: document.getElementById('hubThemeSelect').value || 'emerald',
        splashEnabled: mySplashPrefs.splashEnabled,
        splashShowToday: mySplashPrefs.splashShowToday,
        splashDurationMs: mySplashPrefs.splashDurationMs,
        splashMessage: mySplashPrefs.splashMessage,
        splashProfiles: nextProfiles,
        gasUrl: nextGasUrl,
        passcode: nextPass
      };
      syncConfigToAllProdApps(next);
      const gasAVal = document.getElementById('hubPaircalGasAInput')?.value.trim() || DEFAULT_PAIRCAL_GAS_A_URL;
      const gasBVal = document.getElementById('hubPaircalGasBInput')?.value.trim() || DEFAULT_PAIRCAL_GAS_B_URL;
      await savePaircalGcalGasUrls(gasAVal, gasBVal);
      if (splashPhotosTouched || editingSplashPhotos.length > 0 || msgVal !== DEFAULT_SPLASH_MSG) {
        await saveSplashMedia(ownerVal, editingSplashPhotos, msgVal);
      }
      modal.hidden = true;
      reloadLoadedFrames();
      await refreshHomeDashboard(true, true);
      schedulePersonalDriveBackup(2500);
      showToast(toastText || `✅ ${ownerVal === 'saya' ? 'さや' : 'ゆうと'}の設定・連携URLを保存しました`);
    }

    // ☁️ 個人Googleドライブ自動バックアップ（保存＆接続テスト／今すぐ保存／履歴取得／復元）
    function populatePersonalDriveSnapshotSelect(files) {
      const sel = document.getElementById('hubPersonalDriveSnapshotSelect');
      if (!sel) return;
      sel.innerHTML = '';
      if (!Array.isArray(files) || files.length === 0) {
        const opt = document.createElement('option');
        opt.value = '';
        opt.textContent = '保存済みバックアップはまだありません';
        sel.appendChild(opt);
        return;
      }
      files.forEach((f) => {
        const opt = document.createElement('option');
        opt.value = f.fileId || '';
        const dtStr = formatShortJstDateTime(f.updatedAt);
        const kb = f.sizeBytes ? `${Math.max(1, Math.round(f.sizeBytes / 1024))}KB` : '';
        if (f.isLatest) {
          opt.textContent = `★ 最新（${dtStr}${kb ? ' / ' + kb : ''}）`;
        } else {
          opt.textContent = `📅 ${f.snapshotDate || f.name}（${dtStr}${kb ? ' / ' + kb : ''}）`;
        }
        sel.appendChild(opt);
      });
    }

    const savePersonalDriveBtn = document.getElementById('hubSavePersonalDriveBtn');
    if (savePersonalDriveBtn) {
      savePersonalDriveBtn.addEventListener('click', async () => {
        const who = document.getElementById('hubOwnerSelect').value === 'saya' ? 'saya' : 'yuto';
        const urlVal = String(document.getElementById('hubPersonalDriveGasInput')?.value || '').trim();
        const folderVal = String(document.getElementById('hubPersonalDriveFolderInput')?.value || '').trim() || 'あしあと_個人バックアップ';
        const autoVal = Boolean(document.getElementById('hubPersonalDriveAutoToggle')?.checked);
        const statusEl = document.getElementById('hubPersonalDriveStatus');
        const effectiveFolder = normalizeFolderTargetForOwner(folderVal, who);

        savePersonalDriveConfig(who, {
          gasUrl: urlVal,
          folderTarget: effectiveFolder,
          autoEnabled: autoVal,
          lastError: ''
        });
        renderPersonalDriveStatusUi(who);

        if (urlVal && !urlVal.startsWith('http')) {
          if (statusEl) {
            statusEl.style.color = '#DC2626';
            statusEl.textContent = '⚠️ https://script.google.com/macros/s/.../exec 形式のURLを入力してください（空欄で標準の統合GASを使用）';
          }
          return;
        }

        savePersonalDriveBtn.disabled = true;
        if (statusEl) {
          statusEl.style.color = '#475569';
          statusEl.textContent = '⏳ Googleドライブへ接続テスト中...';
        }
        try {
          const pingRes = await postPersonalDriveGas(urlVal, {
            action: 'ping',
            owner: who,
            folderTarget: effectiveFolder
          });
          populatePersonalDriveSnapshotSelect(pingRes.files || []);
          savePersonalDriveConfig(who, {
            lastFolderName: pingRes.folderName || defaultDriveFolderLabelForOwner(who),
            lastFolderUrl: pingRes.folderUrl || '',
            lastError: ''
          });
          const localK = await readLatestKakeiStoreForOwner(who);
          const localTx = (localK && Array.isArray(localK.transactions)) ? localK.transactions.length : 0;
          if (localTx > 0) {
            if (statusEl) statusEl.textContent = '⏳ 接続OK！初回バックアップ＆レポートを保存中...';
            const bk = await runPersonalDriveBackupNow(who, { force: true });
            if (bk && bk.ok) {
              const listRes = await postPersonalDriveGas(urlVal, { action: 'listBackups', owner: who, folderTarget: effectiveFolder }).catch(() => null);
              if (listRes && listRes.files) populatePersonalDriveSnapshotSelect(listRes.files);
              showToast(`☁️ 接続OK＆保存完了（${pingRes.folderName} ＋ 03_アプリ全体のデータ保存）`);
            } else {
              showToast('⚠️ 接続はできましたが保存に失敗しました');
            }
          } else {
            renderPersonalDriveStatusUi(who);
            if (statusEl) {
              statusEl.style.color = '#047857';
              statusEl.textContent = `✅ 接続OK！（フォルダ：${pingRes.folderName} / 履歴 ${(pingRes.files || []).length}件）`;
            }
            showToast(`✅ ドライブ接続OK（${pingRes.folderName}）`);
          }
        } catch (err) {
          const msg = (err && err.name === 'AbortError') ? 'タイムアウトしました' : (err && err.message ? err.message : String(err));
          savePersonalDriveConfig(who, { lastError: msg });
          renderPersonalDriveStatusUi(who);
          showToast('接続エラー: ' + msg);
        } finally {
          savePersonalDriveBtn.disabled = false;
        }
      });
    }

    const runPersonalDriveBackupBtn = document.getElementById('hubRunPersonalDriveBackupBtn');
    if (runPersonalDriveBackupBtn) {
      runPersonalDriveBackupBtn.addEventListener('click', async () => {
        const who = document.getElementById('hubOwnerSelect').value === 'saya' ? 'saya' : 'yuto';
        const urlVal = String(document.getElementById('hubPersonalDriveGasInput')?.value || '').trim();
        const folderVal = normalizeFolderTargetForOwner(document.getElementById('hubPersonalDriveFolderInput')?.value, who);
        const autoVal = Boolean(document.getElementById('hubPersonalDriveAutoToggle')?.checked);
        savePersonalDriveConfig(who, { gasUrl: urlVal, folderTarget: folderVal, autoEnabled: autoVal });
        runPersonalDriveBackupBtn.disabled = true;
        const origTxt = runPersonalDriveBackupBtn.textContent;
        runPersonalDriveBackupBtn.textContent = '⏳ 保存中...';
        try {
          const res = await runPersonalDriveBackupNow(who, { force: true });
          if (res && res.ok) {
            if (res.skippedEmptyOverwrite) {
              showToast('⚠️ 既存バックアップ保護のため、0件での上書きをスキップしました');
            } else {
              showToast(`☁️ ドライブへ保存完了（${res.data.folderName || defaultDriveFolderLabelForOwner(who)} ＋ 03_アプリ全体のデータ保存 / 明細${res.data.txCount || 0}件）`);
              const listRes = await postPersonalDriveGas(urlVal, { action: 'listBackups', owner: who, folderTarget: folderVal }).catch(() => null);
              if (listRes && listRes.files) populatePersonalDriveSnapshotSelect(listRes.files);
            }
          } else {
            showToast('保存エラー: ' + (res && res.error ? res.error : '失敗しました'));
          }
        } finally {
          runPersonalDriveBackupBtn.disabled = false;
          runPersonalDriveBackupBtn.textContent = origTxt;
        }
      });
    }

    const refreshPersonalDriveListBtn = document.getElementById('hubRefreshPersonalDriveListBtn');
    if (refreshPersonalDriveListBtn) {
      refreshPersonalDriveListBtn.addEventListener('click', async () => {
        const who = document.getElementById('hubOwnerSelect').value === 'saya' ? 'saya' : 'yuto';
        const urlVal = String(document.getElementById('hubPersonalDriveGasInput')?.value || '').trim();
        const folderVal = normalizeFolderTargetForOwner(document.getElementById('hubPersonalDriveFolderInput')?.value, who);
        refreshPersonalDriveListBtn.disabled = true;
        try {
          const res = await postPersonalDriveGas(urlVal, { action: 'listBackups', owner: who, folderTarget: folderVal });
          populatePersonalDriveSnapshotSelect(res.files || []);
          savePersonalDriveConfig(who, { lastFolderName: res.folderName || defaultDriveFolderLabelForOwner(who), lastError: '' });
          renderPersonalDriveStatusUi(who);
          showToast(`🔄 バックアップ履歴を ${(res.files || []).length}件 取得しました`);
        } catch (err) {
          showToast('履歴取得エラー: ' + (err && err.message ? err.message : String(err)));
        } finally {
          refreshPersonalDriveListBtn.disabled = false;
        }
      });
    }

    const restorePersonalDriveBtn = document.getElementById('hubRestorePersonalDriveBtn');
    if (restorePersonalDriveBtn) {
      restorePersonalDriveBtn.addEventListener('click', async () => {
        const who = document.getElementById('hubOwnerSelect').value === 'saya' ? 'saya' : 'yuto';
        const whoLabel = who === 'saya' ? 'さや' : 'ゆうと';
        const urlVal = String(document.getElementById('hubPersonalDriveGasInput')?.value || '').trim();
        const folderVal = normalizeFolderTargetForOwner(document.getElementById('hubPersonalDriveFolderInput')?.value, who);
        const fileId = String(document.getElementById('hubPersonalDriveSnapshotSelect')?.value || '').trim();
        const ok = await showHubConfirm(
          `Googleドライブ（${defaultDriveFolderLabelForOwner(who)}）のバックアップから「${whoLabel}」の家計簿と個人設定をこのスマホへ復元しますか？`,
          '復元する'
        );
        if (!ok) return;
        restorePersonalDriveBtn.disabled = true;
        const origTxt = restorePersonalDriveBtn.textContent;
        restorePersonalDriveBtn.textContent = '⏳ 復元中...';
        try {
          const res = await postPersonalDriveGas(urlVal, {
            action: 'loadBackup',
            owner: who,
            folderTarget: folderVal,
            fileId: fileId || ''
          });
          if (!res.found || !res.payload) {
            showToast('⚠️ 復元できるバックアップファイルがドライブに見つかりませんでした');
            return;
          }
          const applied = await applyPersonalDriveBackupPayload(res.payload, who);
          if (applied.restoredParts.length > 0) {
            modal.hidden = true;
            reloadLoadedFrames();
            await refreshHomeDashboard(true, true);
            showToast(`✅ ドライブから復元完了：${applied.restoredParts.join('・')}`);
          } else {
            showToast('⚠️ バックアップ内に復元対象データがありませんでした');
          }
        } catch (err) {
          showToast('復元エラー: ' + (err && err.message ? err.message : String(err)));
        } finally {
          restorePersonalDriveBtn.disabled = false;
          restorePersonalDriveBtn.textContent = origTxt;
        }
      });
    }

    const saveConnBtn = document.getElementById('hubSaveConnBtn');
    if (saveConnBtn) {
      saveConnBtn.addEventListener('click', () => {
        void saveAllHubSettingsAndClose('✅ 初期設定・パスワード・連携URLを保存しました');
      });
    }

    document.getElementById('hubSaveSettingsBtn').addEventListener('click', () => {
      void saveAllHubSettingsAndClose();
    });

    // 統合設定 → 各機能の設定画面へダイレクトジャンプ
    document.querySelectorAll('.hub-setting-row[data-sub-target]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const target = btn.dataset.subTarget;
        const action = btn.dataset.subAction;
        const param = btn.dataset.subParam || '';
        modal.hidden = true;
        if (target === 'paircal') {
          sendToFrame('paircal', { type: 'hub:paircal-action', action }, true);
        } else if (target === 'kakeibo') {
          sendToFrame('kakeibo', { type: 'hub:kakeibo-action', action, modal: param }, true);
        } else if (target === 'recipe') {
          sendToFrame('recipe', { type: 'hub:recipe-action', action }, true);
        }
      });
    });

    const reloadAllBtn = document.getElementById('hubReloadAllBtn');
    if (reloadAllBtn) {
      reloadAllBtn.addEventListener('click', () => {
        reloadLoadedFrames();
        refreshHomeDashboard(true, true);
        modal.hidden = true;
        showToast('全タブを再読み込みしました');
      });
    }

    // 📤 全データ一括バックアップ（JSON書き出し）
    function downloadTextFile(filename, text, mimeType = 'text/plain;charset=utf-8') {
      const blob = new Blob([text], { type: mimeType });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      setTimeout(() => {
        try { document.body.removeChild(a); } catch (ignore) {}
        try { URL.revokeObjectURL(url); } catch (ignore) {}
      }, 1500);
    }

    async function copyTextWithFallback(text) {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        try {
          await navigator.clipboard.writeText(text);
          return true;
        } catch (ignore) {}
      }
      try {
        const ta = document.createElement('textarea');
        ta.value = text;
        ta.setAttribute('readonly', '');
        ta.style.position = 'fixed';
        ta.style.left = '-9999px';
        ta.style.top = '0';
        document.body.appendChild(ta);
        ta.focus();
        ta.select();
        const ok = document.execCommand('copy');
        document.body.removeChild(ta);
        return ok;
      } catch (ignore) {
        return false;
      }
    }

    const exportFullBtn = document.getElementById('hubExportFullBackupBtn');
    if (exportFullBtn) {
      exportFullBtn.addEventListener('click', async () => {
        exportFullBtn.disabled = true;
        const origLabel = exportFullBtn.textContent;
        exportFullBtn.textContent = '⏳ ゆうと・さや両方を統合して保存中...';
        try {
          const who = getActiveOwnerKey();
          const includePhotos = Boolean(document.getElementById('hubBackupIncludePhotosChk')?.checked);
          const localPayload = await buildFullAppBackupPayload(who, includePhotos);
          const localJsonText = JSON.stringify(localPayload, null, 2);

          // GASで「01_ゆうと用」「02_さや用」の最新家計簿も自動合体し、2人分完全版JSONを「03_アプリ全体のデータ保存」に保存＆端末へも同じ完全版をダウンロード！
          let finalDownloadObj = localPayload;
          let finalFilename = `ashiato_backup_all_${todayYmd()}.json`;
          let driveSaved = false;
          let driveNote = '';
          let bothNote = '';
          try {
            const pCfg = loadPersonalDriveConfig(who);
            const drivePayload = (localJsonText.length > 4500000 && includePhotos)
              ? Object.assign({}, localPayload, { splashMedia: null })
              : localPayload;
            if (localJsonText.length > 4500000 && includePhotos) {
              driveNote = '（ドライブ側は写真抜き）';
            }
            const res = await postPersonalDriveGas(pCfg.gasUrl, {
              action: 'saveFullAppBackup',
              owner: who,
              fullAppFolderTarget: DEFAULT_DRIVE_FOLDER_FULL_APP,
              returnCombined: true,
              payload: drivePayload
            }, 45000);
            driveSaved = true;
            syncGoshuinBackupToDrive(pCfg.gasUrl).catch(() => {});
            if (res && res.combinedPayload) {
              finalDownloadObj = includePhotos && localPayload.splashMedia
                ? Object.assign({}, res.combinedPayload, { splashMedia: localPayload.splashMedia })
                : res.combinedPayload;
              const sum = res.combinedPayload.summary || {};
              bothNote = `（ゆうと${sum.yutoTxCount || 0}件＋さや${sum.sayaTxCount || 0}件）`;
            }
          } catch (driveErr) {
            finalFilename = `ashiato_backup_${who}_${todayYmd()}.json`;
            driveNote = '（ドライブ連携失敗のため端末分のみ保存）';
          }

          downloadTextFile(finalFilename, JSON.stringify(finalDownloadObj, null, 2), 'application/json;charset=utf-8');
          showToast(
            driveSaved
              ? `📤 端末＋ドライブ（03_全体保存）へ2人分保存完了${bothNote}${driveNote}`
              : `📤 端末へ保存完了（${finalFilename}）${driveNote}`
          );
        } catch (err) {
          showToast('バックアップ作成エラー: ' + err.message);
        } finally {
          exportFullBtn.disabled = false;
          exportFullBtn.textContent = origLabel;
        }
      });
    }

    // ☁️ Googleドライブ（03_アプリ全体のデータ保存）から 2人分＋ペアカレをワンタップ自動復元
    const restoreFullDriveBtn = document.getElementById('hubRestoreFullDriveBtn');
    if (restoreFullDriveBtn) {
      restoreFullDriveBtn.addEventListener('click', async () => {
        const who = getActiveOwnerKey();
        const ok = await showHubConfirm(
          'Googleドライブ（03_アプリ全体のデータ保存）の最新バックアップから、ゆうと・さやの家計簿とペアカレをまとめて復元しますか？',
          '復元する'
        );
        if (!ok) return;
        restoreFullDriveBtn.disabled = true;
        const origTxt = restoreFullDriveBtn.textContent;
        restoreFullDriveBtn.textContent = '⏳ ドライブから復元中...';
        try {
          const pCfg = loadPersonalDriveConfig(who);
          const res = await postPersonalDriveGas(pCfg.gasUrl, {
            action: 'loadFullBackup',
            owner: who,
            fullAppFolderTarget: DEFAULT_DRIVE_FOLDER_FULL_APP
          }, 30000);
          if (!res || !res.found || !res.payload) {
            showToast('⚠️ 03_アプリ全体のデータ保存にバックアップが見つかりませんでした');
            return;
          }
          const restoredParts = await applyFullAppBackupPayload(res.payload, who);
          // 同じ「復元」ボタンで御朱印データ＋写真（02_御朱印バックアップ）もまとめて復元！
          try {
            const gRes = await postPersonalDriveGas(pCfg.gasUrl, { action: 'loadGoshuinBackup' }, 25000).catch(() => null);
            if (gRes && gRes.found && gRes.payload) {
              const gRestored = await restoreGoshuinBackupFromData(gRes.payload, pCfg.gasUrl);
              if (gRestored.visitCount > 0) {
                restoredParts.push(`御朱印(${gRestored.visitCount}件・写真${gRestored.photoCount}枚)`);
              }
            }
          } catch (ignore) {}
          if (restoredParts.length > 0) {
            modal.hidden = true;
            paircalStoreCacheAt = 0;
            reloadLoadedFrames();
            await refreshHomeDashboard(true, true);
            showToast(`✅ ドライブから復元完了：${restoredParts.join('・')}`);
          } else {
            showToast('⚠️ 復元できるデータが見つかりませんでした');
          }
        } catch (err) {
          showToast('復元エラー: ' + (err && err.message ? err.message : String(err)));
        } finally {
          restoreFullDriveBtn.disabled = false;
          restoreFullDriveBtn.textContent = origTxt;
        }
      });
    }

    // 📥 バックアップファイルから復元・機種変更引継ぎ（あしあとv2 2人分／v1／旧KakeiFlow／旧ペアカレ自動判別）
    const importFullBtn = document.getElementById('hubImportFullBackupBtn');
    const importFileInput = document.getElementById('hubImportBackupFileInput');
    if (importFullBtn && importFileInput) {
      importFullBtn.addEventListener('click', () => {
        importFileInput.value = '';
        importFileInput.click();
      });

      importFileInput.addEventListener('change', async (e) => {
        const file = e.target.files && e.target.files[0];
        if (!file) return;
        try {
          const text = await file.text();
          const parsed = JSON.parse(text);
          if (!parsed || typeof parsed !== 'object') {
            showToast('⚠️ 有効なJSONバックアップファイルではありません');
            return;
          }
          const ok = await showHubConfirm(
            `「${file.name}」からバックアップを復元しますか？`,
            '復元する'
          );
          if (!ok) return;

          const restoredParts = await applyFullAppBackupPayload(parsed, getActiveOwnerKey());

          if (restoredParts.length > 0) {
            modal.hidden = true;
            paircalStoreCacheAt = 0;
            reloadLoadedFrames();
            await refreshHomeDashboard(true, true);
            showToast(`✅ 復元完了：${restoredParts.join('・')}`);
          } else {
            showToast('⚠️ 対応していないバックアップ形式またはデータ空です');
          }
        } catch (err) {
          showToast('復元エラー: ' + err.message);
        }
      });
    }

    const importLegacyBtn = document.getElementById('hubImportLegacyKakeiboBtn');
    if (importLegacyBtn) {
      importLegacyBtn.addEventListener('click', async () => {
        const who = getActiveOwnerKey();
        importLegacyBtn.disabled = true;
        try {
          const res = await migrateLegacyProdKakeiboForOwner(who, true);
          const legacyCreds = readLegacyRecipeCredentials();
          let migratedGas = false;
          if (legacyCreds.gasUrl || legacyCreds.passcode) {
            const cur = loadHubConfig();
            const next = Object.assign({}, cur, {
              gasUrl: legacyCreds.gasUrl || cur.gasUrl,
              passcode: legacyCreds.passcode || cur.passcode
            });
            syncConfigToAllProdApps(next);
            migratedGas = true;
          }
          modal.hidden = true;
          reloadLoadedFrames();
          await refreshHomeDashboard(true, true);
          const items = [];
          if (res.migratedStore) items.push('家計簿');
          if (res.migratedSettings) items.push('予算設定');
          if (migratedGas) items.push('GAS設定');
          showToast(
            items.length > 0
              ? `✅ 旧単独アプリから「${who === 'saya' ? 'さや' : 'ゆうと'}」へ引継ぎ完了：${items.join('・')}`
              : '⚠️ この端末に旧単独アプリのデータが見つかりませんでした'
          );
        } catch (err) {
          showToast('取込エラー: ' + err.message);
        } finally {
          importLegacyBtn.disabled = false;
        }
      });
    }

    // 📜 GASコード・Geminiスキルのコピー・ダウンロード（アコーディオン展開時に遅延先読み→iPhoneでも確実にワンタップコピー）
    const GAS_SOURCES = {
      main: {
        url: './gas/ashiato_main_gas.gs?v=9.0.9',
        filename: 'ashiato_main_gas.gs',
        label: 'あしあと統合GAS'
      },
      paircal: {
        url: './gas/paircal_sync_gas.gs?v=9.0.9',
        filename: 'paircal_sync_gas.gs',
        label: 'ペアカレ同期GAS'
      },
      skill: {
        url: './gas/paircal_gemini_unified_skill.md?v=9.0.9',
        filename: 'paircal_gemini_unified_skill.md',
        label: 'Gemini統合スキル'
      },
      personalBackup: {
        url: './gas/ashiato_personal_backup_gas.gs?v=9.0.9',
        filename: 'ashiato_personal_backup_gas.gs',
        label: '個人ドライブ自動バックアップGAS'
      }
    };
    const gasCodeCache = { main: '', paircal: '', skill: '', personalBackup: '' };

    async function fetchGasCode(kind) {
      const info = GAS_SOURCES[kind];
      if (!info) return '';
      if (gasCodeCache[kind]) return gasCodeCache[kind];
      const res = await fetch(info.url, { method: 'GET' });
      if (!res.ok) throw new Error('コードの取得に失敗しました');
      const txt = await res.text();
      gasCodeCache[kind] = txt;
      return txt;
    }

    const personalDriveAcc = document.getElementById('hubPersonalDriveAcc');
    if (personalDriveAcc) {
      personalDriveAcc.addEventListener('toggle', () => {
        if (personalDriveAcc.open) {
          fetchGasCode('personalBackup').catch(() => {});
        }
      });
    }

    const gasCodeAcc = document.getElementById('hubGasCodeAcc');
    if (gasCodeAcc) {
      gasCodeAcc.addEventListener('toggle', () => {
        if (gasCodeAcc.open) {
          fetchGasCode('main').catch(() => {});
          fetchGasCode('paircal').catch(() => {});
          fetchGasCode('skill').catch(() => {});
          fetchGasCode('personalBackup').catch(() => {});
        }
      });
    }

    document.querySelectorAll('[data-gas-action]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const action = btn.dataset.gasAction;
        const kind = btn.dataset.gasKind;
        const info = GAS_SOURCES[kind];
        if (!info) return;
        const origLabel = btn.textContent;
        btn.disabled = true;
        try {
          const code = gasCodeCache[kind] || await fetchGasCode(kind);
          if (action === 'copy') {
            const ok = await copyTextWithFallback(code);
            showToast(ok
              ? `📋 ${info.label}（${code.length.toLocaleString()}文字）をコピーしました！`
              : '⚠️ コピーできませんでした。「⬇️ .gs保存」をお試しください');
          } else if (action === 'download') {
            downloadTextFile(info.filename, code, 'text/plain;charset=utf-8');
            showToast(`⬇️ ${info.filename} をダウンロードしました！`);
          }
        } catch (err) {
          showToast('GAS取得エラー: ' + err.message);
        } finally {
          btn.disabled = false;
          btn.textContent = origLabel;
        }
      });
    });
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
