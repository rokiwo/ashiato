(function () {
  'use strict';

  const STORAGE_KEY_CFG = 'receipt_hub_v1_config';
  const DEFAULT_API_URL = 'https://script.google.com/macros/s/AKfycbyY3xqAnhJdvk9gd8Tf1ZU36cp_764ChF9tW7ZGlg8jK5a6y8-9Ssi4EcfB5UfA_dfBCQ/exec';
  const DEFAULT_PASSCODE = 'yutosaya';
  const MAX_IMAGES = 5;

  const KAKEIBO_CATEGORIES = [
    '食費',
    '日用品・家族',
    '衣服・美容',
    '医療・保険',
    '趣味・娯楽・交際',
    '自動車',
    'その他・雑費'
  ];

  const FRIDGE_CATEGORIES = [
    '肉',
    '魚',
    '卵',
    '乳製品',
    '野菜',
    '加工品',
    '主食',
    '乾物',
    '調味料'
  ];

  const FALLBACK_PAYMENT_ACCOUNTS = [
    { id: 'acc-cash-wallet', label: '👛 現金' },
    { id: 'acc-emoney-paypay', label: '📱 PayPay' },
    { id: 'acc-card-main', label: '💳 クレジットカード' },
    { id: 'acc-emoney-halows', label: '🛒 ハローズカード' },
    { id: 'acc-emoney-trial', label: '🛒 トライアルカード' },
    { id: 'acc-bank-minato', label: '🏦 みなと銀行' },
    { id: 'acc-bank-ja', label: '🏦 JAバンク' },
    { id: 'acc-bank-smbc', label: '🏦 三井住友銀行' }
  ];

  const DEFAULT_SUBCATEGORY_BY_CAT = {
    '食費': 'スーパー・食料品',
    '日用品・家族': 'ドラッグストア・日用品',
    '衣服・美容': '衣服・美容',
    '医療・保険': '病院・薬',
    '趣味・娯楽・交際': '趣味・娯楽',
    '自動車': 'ガソリン・駐車場',
    'その他・雑費': 'その他'
  };

  const CUSTOM_FRIDGE_CATS_KEY = 'ashiato_custom_fridge_cats_v1';
  const ADD_KAKEI_CAT_OPT = '__ADD_NEW_KAKEI_CAT__';
  const ADD_FRIDGE_CAT_OPT = '__ADD_NEW_FRIDGE_CAT__';

  function loadCustomFridgeCategories() {
    try {
      const raw = localStorage.getItem(CUSTOM_FRIDGE_CATS_KEY);
      const arr = raw ? JSON.parse(raw) : [];
      return Array.isArray(arr) ? arr.map((s) => String(s || '').trim()).filter(Boolean) : [];
    } catch (ignore) {
      return [];
    }
  }

  function saveCustomFridgeCategory(name) {
    const clean = String(name || '').trim().slice(0, 20);
    if (!clean) return '';
    const existing = loadCustomFridgeCategories();
    if (!FRIDGE_CATEGORIES.includes(clean) && !existing.includes(clean)) {
      existing.push(clean);
      try { localStorage.setItem(CUSTOM_FRIDGE_CATS_KEY, JSON.stringify(existing)); } catch (ignore) {}
    }
    return clean;
  }

  function getAllFridgeCategories(extraCat) {
    const set = new Set(FRIDGE_CATEGORIES);
    loadCustomFridgeCategories().forEach((c) => set.add(c));
    if (extraCat && String(extraCat).trim()) set.add(String(extraCat).trim());
    return Array.from(set);
  }

  const state = {
    config: loadConfig(),
    selectedFiles: [],
    batches: [],
    openTasks: [],
    fridgeMasters: [],
    paymentAccounts: FALLBACK_PAYMENT_ACCOUNTS.slice(),
    kakeiboCategories: KAKEIBO_CATEGORIES.slice(),
    activeBatch: null,
    activeReceiptIdx: 0,
    justAnalyzedBatch: null,
    isCommitting: false,
    view: 'home' // 'home' | 'review'
  };

  function loadCachedFridgeMasters() {
    const keys = [
      'oishikattaFridge.cache.v1',
      'TEST_oishikattaFridge.cache.v1',
      'ashiato_fridge_inv_cache_v1'
    ];
    for (const k of keys) {
      try {
        const raw = localStorage.getItem(k);
        if (!raw) continue;
        const parsed = JSON.parse(raw);
        const arr = Array.isArray(parsed)
          ? parsed
          : (parsed && Array.isArray(parsed.inventory) ? parsed.inventory : []);
        const cleaned = arr
          .filter((m) => m && m.id && m.name && !String(m.id).startsWith('TMP_'))
          .map((m) => ({
            id: String(m.id).trim(),
            name: String(m.name).trim(),
            category: normalizeFridgeCategory(m.category, m.name)
          }));
        if (cleaned.length > 0) return cleaned;
      } catch (ignore) {}
    }
    return [];
  }

  function buildMasterSelectOptionsHtml(selectedExistingId, fallbackName, fallbackCat) {
    const selId = String(selectedExistingId || '').trim();
    const masters = Array.isArray(state.fridgeMasters) ? state.fridgeMasters : [];
    const grouped = new Map();
    let hasSelected = false;

    masters.forEach((m) => {
      if (!m || !m.id || !m.name) return;
      if (selId && m.id === selId) hasSelected = true;
      const cat = String(m.category || '野菜').trim() || '野菜';
      if (!grouped.has(cat)) grouped.set(cat, []);
      grouped.get(cat).push(m);
    });

    const catOrder = getAllFridgeCategories();
    const orderedCats = catOrder.filter((c) => grouped.has(c))
      .concat([...grouped.keys()].filter((c) => !catOrder.includes(c)));

    let html = `<option value="" ${!selId ? 'selected' : ''}>✨ ＋ 新規マスタとして登録</option>`;
    if (selId && !hasSelected) {
      const fbLabel = fallbackName
        ? `${fallbackName}${fallbackCat ? '（' + fallbackCat + '）' : ''}`
        : selId;
      html += `<optgroup label="AI一致（既存マスタ）"><option value="${escapeHtml(selId)}" selected>🔗 ${escapeHtml(fbLabel)}</option></optgroup>`;
    }
    orderedCats.forEach((cat) => {
      const list = grouped.get(cat) || [];
      if (list.length === 0) return;
      const opts = list.map((m) =>
        `<option value="${escapeHtml(m.id)}" ${selId === m.id ? 'selected' : ''}>${escapeHtml(m.name)}</option>`
      ).join('');
      html += `<optgroup label="${escapeHtml(cat)}">${opts}</optgroup>`;
    });
    return html;
  }

  // --- IndexedDB helpers (KakeiFlowBackupDB 直接読み書き) ---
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
            if (!db.objectStoreNames.contains(storeName)) { db.close(); resolve(null); return; }
            const tx = db.transaction(storeName, 'readonly');
            const getReq = tx.objectStore(storeName).get(key);
            getReq.onsuccess = () => { const v = getReq.result ?? null; try { db.close(); } catch (e) {} resolve(v); };
            getReq.onerror = () => { try { db.close(); } catch (e) {} resolve(null); };
          } catch (e) { try { db.close(); } catch (e2) {} resolve(null); }
        };
      } catch (e) { resolve(null); }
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
            tx.oncomplete = () => { try { db.close(); } catch (e) {} resolve(true); };
            tx.onerror = () => { try { db.close(); } catch (e) {} resolve(false); };
          } catch (e) { try { db.close(); } catch (e2) {} resolve(false); }
        };
      } catch (e) { resolve(false); }
    });
  }

  function getActiveOwnerKey() {
    state.config = loadConfig();
    return String(state.config.owner || 'yuto').trim().toLowerCase() === 'saya' ? 'saya' : 'yuto';
  }

  function inferFridgeCatByName(rawName) {
    const s = String(rawName || '').trim();
    if (!s) return '野菜';
    if (/たまご|玉子|卵|うずら/.test(s)) return '卵';
    if (/牛乳|ミルク|チーズ|ヨーグルト|バター|マーガリン|生クリーム|ホイップ|豆乳/.test(s)) return '乳製品';
    if (/鮭|さけ|サーモン|さば|鯖|あじ|鯵|いわし|さんま|ぶり|鰤|たら|たい|まぐろ|かつお|しらす|じゃこ|えび|いか|たこ|ほたて|あさり|しじみ|かき|魚|刺身|切り身|明太子|たらこ|ツナ|シーチキン/.test(s)) return '魚';
    if (/豆腐|とうふ|厚揚げ|油揚げ|納豆|こんにゃく|しらたき|ちくわ|かまぼこ|はんぺん|かにかま|さつま揚げ|ウインナー|ソーセージ|ハム|ベーコン|チャーシュー|サラダチキン|ミートボール|餃子|しゅうまい|キムチ|漬物|梅干し|もずく|めかぶ/.test(s)) return '加工品';
    if (/しょうゆ|醤油|みそ|味噌|塩|砂糖|酢|みりん|酒|料理酒|油|オイル|マヨネーズ|ケチャップ|ソース|だし|つゆ|めんつゆ|ポン酢|コンソメ|鶏ガラ|こしょう|胡椒|わさび|からし|チューブ|カレールー|シチュー|ドレッシング|たれ|タレ|焼肉|オイスター|豆板醤|コチュジャン|はちみつ|ジャム|ふりかけ/.test(s)) return '調味料';
    if (/海苔|のり|わかめ|ひじき|昆布|かつお節|ごま|胡麻|小麦粉|薄力粉|強力粉|片栗粉|パン粉|ホットケーキミックス|春雨|切り干し大根|高野豆腐|乾燥|きな粉|ナッツ/.test(s)) return '乾物';
    if (/米|ごはん|ご飯|食パン|パン|うどん|そば|蕎麦|パスタ|スパゲッティ|ラーメン|中華麺|焼きそば|そうめん|餅|もち|シリアル|オートミール|餃子の皮/.test(s)) return '主食';
    if (/豚|牛(?!乳)|鶏|とり|チキン|ポーク|ビーフ|ひき肉|挽肉|ミンチ|ロース|バラ|もも肉|むね肉|ささみ|手羽|カルビ|レバー|ホルモン|肉/.test(s)) return '肉';
    return '野菜';
  }

  function normalizeFridgeCategory(rawCat, itemName) {
    const c = String(rawCat || '').trim();
    if (c === '肉・魚') return inferFridgeCatByName(itemName) === '魚' ? '魚' : '肉';
    if (c === '乳製品・卵' || c === '卵・乳製品') return inferFridgeCatByName(itemName) === '卵' ? '卵' : '乳製品';
    if (c === '野菜・きのこ') return '野菜';
    if (c === '豆腐・加工品') return '加工品';
    if (c === '主食・乾物') return inferFridgeCatByName(itemName) === '乾物' ? '乾物' : '主食';
    if (FRIDGE_CATEGORIES.includes(c)) {
      if (c === '肉' && itemName) {
        const inf = inferFridgeCatByName(itemName);
        if (inf !== '肉' && (inf !== '野菜' || !/豚|牛(?!乳)|鶏|とり|チキン|ポーク|ビーフ|ひき肉|挽肉|ミンチ|ロース|バラ|もも|むね|ささみ|手羽|カルビ|レバー|ホルモン|肉/.test(String(itemName)))) {
          return inf;
        }
      }
      return c;
    }
    return inferFridgeCatByName(itemName);
  }

  function localTodayYmd() {
    const d = new Date();
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    return `${y}-${m}-${day}`;
  }

  function calcStoreFreshnessMs(st) {
    if (!st || typeof st !== 'object') return 0;
    let maxMs = Number(st._savedAt) || 0;
    if (Array.isArray(st.transactions)) {
      for (let i = 0; i < st.transactions.length; i++) {
        const t = st.transactions[i];
        const ms = Date.parse((t && (t.updatedAt || t.createdAt)) || '') || 0;
        if (ms > maxMs) maxMs = ms;
      }
    }
    return maxMs;
  }

  async function loadKakeiStoreLocal() {
    const owner = getActiveOwnerKey();
    const idbKey = 'latest_store_' + owner;
    const lsKey = 'kakeiflow_store_data_permanent_' + owner;
    let idbStore = null;
    let lsStore = null;
    try {
      idbStore = await readIdbKey('KakeiFlowBackupDB', 'kv', idbKey);
    } catch (ignore) {}
    try {
      const raw = localStorage.getItem(lsKey);
      if (raw) lsStore = JSON.parse(raw);
    } catch (ignore) {}
    const idbOk = Boolean(idbStore && Array.isArray(idbStore.accounts));
    const lsOk = Boolean(lsStore && Array.isArray(lsStore.accounts));
    if (idbOk && lsOk) {
      const idbMs = calcStoreFreshnessMs(idbStore);
      const lsMs = calcStoreFreshnessMs(lsStore);
      const idbTx = Array.isArray(idbStore.transactions) ? idbStore.transactions.length : 0;
      const lsTx = Array.isArray(lsStore.transactions) ? lsStore.transactions.length : 0;
      if (lsMs > idbMs) return lsStore;
      if (idbMs > lsMs) return idbStore;
      return lsTx > idbTx ? lsStore : idbStore;
    }
    if (idbOk) return idbStore;
    if (lsOk) return lsStore;
    return null;
  }

  async function refreshPaymentAccountsFromKakeiFlow() {
    const store = await loadKakeiStoreLocal();
    const mergedCats = new Set(KAKEIBO_CATEGORIES);
    if (store && Array.isArray(store.categoryGroups)) {
      store.categoryGroups.forEach((cg) => {
        if (cg && cg.name && cg.type !== 'income') {
          mergedCats.add(String(cg.name).trim());
        }
      });
    }
    state.kakeiboCategories = Array.from(mergedCats);

    if (store && Array.isArray(store.accounts) && store.accounts.length > 0) {
      const usable = store.accounts
        .filter((a) => a && a.id && a.type !== 'reserve')
        .map((a) => ({
          id: a.id,
          label: `${a.icon ? a.icon + ' ' : ''}${a.name}`
        }));
      if (usable.length > 0) {
        state.paymentAccounts = usable;
        return;
      }
    }
    state.paymentAccounts = FALLBACK_PAYMENT_ACCOUNTS.slice();
  }

  async function addNewKakeiboCategoryToStore(catName) {
    const clean = String(catName || '').trim().slice(0, 24);
    if (!clean) return '';
    if (!state.kakeiboCategories.includes(clean)) {
      state.kakeiboCategories.push(clean);
    }
    try {
      const store = await loadKakeiStoreLocal();
      if (store && Array.isArray(store.accounts)) {
        if (!Array.isArray(store.categoryGroups)) store.categoryGroups = [];
        const exists = store.categoryGroups.some((c) => c && String(c.name || '').trim() === clean);
        if (!exists) {
          const palette = ['#0EA5E9', '#10B981', '#F59E0B', '#EC4899', '#8B5CF6', '#14B8A6', '#F97316'];
          const color = palette[store.categoryGroups.length % palette.length];
          store.categoryGroups.push({
            id: 'cat-' + Date.now() + '-' + Math.floor(Math.random() * 1000),
            name: clean,
            icon: '🏷️',
            color,
            type: 'expense',
            subCategories: []
          });
          const owner = getActiveOwnerKey();
          const stamped = Object.assign({}, store, { _savedAt: Date.now() });
          await writeIdbKey('KakeiFlowBackupDB', 'kv', 'latest_store_' + owner, stamped);
          try {
            localStorage.setItem('kakeiflow_store_data_permanent_' + owner, JSON.stringify(stamped));
          } catch (ignore) {}
          notifyParent({ type: 'life-hub:kakeibo-updated' });
        }
      }
    } catch (ignore) {}
    return clean;
  }

  /**
   * 確定した家計簿明細をテスト版KakeiFlow（IndexedDB＋可能ならlocalStorage）へ即時自動反映
   */
  async function applyBatchDirectlyToLocalKakeiFlow(batchId, dataObj) {
    const store = await loadKakeiStoreLocal();
    if (!store || !Array.isArray(store.accounts)) return { applied: 0, txIds: [] };
    if (!Array.isArray(store.transactions)) store.transactions = [];

    const existingIds = new Set(store.transactions.map((t) => t && t.id));
    const accounts = store.accounts.map((a) => Object.assign({}, a));
    const fallbackAcc =
      accounts.find((a) => a.id === 'acc-cash-wallet') ||
      accounts.find((a) => a.type !== 'reserve') ||
      accounts[0];
    const fallbackId = fallbackAcc ? fallbackAcc.id : '';

    const addedTxs = [];
    const todayStr = localTodayYmd();
    const receipts = Array.isArray(dataObj && dataObj.receipts) ? dataObj.receipts : [];

    receipts.forEach((rcpt, rIdx) => {
      const storeName = String(rcpt.storeName || '').trim() || '不明な店舗';
      const dateStr = String(rcpt.date || '').trim() || todayStr;
      let fromId = String(rcpt.fromAccountId || fallbackId).trim();
      if (!accounts.some((a) => a.id === fromId)) fromId = fallbackId;

      (Array.isArray(rcpt.kakeiboEntries) ? rcpt.kakeiboEntries : []).forEach((ent, eIdx) => {
        if (ent.enabled === false) return;
        const amt = Math.round(Number(ent.amount || 0));
        if (amt === 0) return;
        const txId = `rh_${batchId}_${rIdx}_${eIdx}`;
        if (existingIds.has(txId)) return;

        const cat = String(ent.category || 'その他・雑費').trim();
        const sub = String(ent.subCategory || DEFAULT_SUBCATEGORY_BY_CAT[cat] || '').trim();
        const memo = String(ent.itemsSummary || '').trim()
          ? `${storeName}（${String(ent.itemsSummary).trim()}）`
          : storeName;

        const tx = {
          id: txId,
          type: 'expense',
          date: dateStr,
          amount: amt,
          fromAccountId: fromId,
          category: cat,
          subCategory: sub,
          minorCategory: '',
          description: memo,
          source: 'ai',
          createdAt: new Date().toISOString()
        };

        // 口座残高をKakeiFlowと同じルールで自動更新
        accounts.forEach((acc) => {
          if (acc.id !== fromId) return;
          const bal = Number(acc.balance) || 0;
          acc.balance = acc.type === 'credit_card' ? bal + amt : bal - amt;
        });

        addedTxs.push(tx);
        existingIds.add(txId);
      });
    });

    if (addedTxs.length > 0) {
      const owner = getActiveOwnerKey();
      store.accounts = accounts;
      store.transactions = addedTxs.concat(store.transactions);
      const stamped = Object.assign({}, store, { _savedAt: Date.now() });
      await writeIdbKey('KakeiFlowBackupDB', 'kv', 'latest_store_' + owner, stamped);
      try {
        localStorage.setItem('kakeiflow_store_data_permanent_' + owner, JSON.stringify(stamped));
      } catch (ignore) {
        // IDBへは保存済み。既存LSは削除せず維持
      }
    }

    return { applied: addedTxs.length, txIds: addedTxs.map((t) => t.id) };
  }

  function notifyParent(payload) {
    try {
      if (window.parent && window.parent !== window) {
        window.parent.postMessage(payload, '*');
      }
    } catch (ignore) {}
  }

  // --- Config ---
  function loadConfig() {
    let urlOwner = '';
    try {
      const q = new URLSearchParams(window.location.search).get('owner');
      if (q === 'saya' || q === 'yuto') urlOwner = q;
    } catch (ignore) {}
    try {
      const raw = localStorage.getItem(STORAGE_KEY_CFG);
      if (raw) {
        const parsed = JSON.parse(raw);
        return {
          apiUrl: String(parsed.apiUrl || DEFAULT_API_URL).trim(),
          passcode: String(parsed.passcode || DEFAULT_PASSCODE).trim(),
          owner: urlOwner || String(parsed.owner || 'yuto').trim()
        };
      }
    } catch (ignore) {}
    return { apiUrl: DEFAULT_API_URL, passcode: DEFAULT_PASSCODE, owner: urlOwner || 'yuto' };
  }

  function ownerDisplayName(owner) {
    if (owner === 'yuto') return 'ゆうと';
    if (owner === 'saya') return 'さや';
    return 'ゆうと';
  }

  // --- Toast & Loading ---
  let toastTimer = null;
  function showToast(msg) {
    const el = document.getElementById('toast');
    if (!el) return;
    el.textContent = msg;
    el.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { el.hidden = true; }, 3200);
  }

  function setLoading(show, text) {
    const ov = document.getElementById('loadingOverlay');
    const tx = document.getElementById('loadingText');
    if (tx && text) tx.textContent = text;
    if (ov) ov.hidden = !show;
  }

  // --- API通信（タイムアウト＆ステータス保護付き） ---
  async function fetchWithTimeout(url, options = {}, timeoutMs = 30000) {
    const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const timer = controller ? setTimeout(() => controller.abort(), timeoutMs) : null;
    try {
      const opts = controller ? Object.assign({}, options, { signal: controller.signal }) : options;
      const res = await fetch(url, opts);
      if (!res.ok) {
        throw new Error(`サーバー通信エラー (${res.status})`);
      }
      return res;
    } catch (err) {
      if (err && err.name === 'AbortError') {
        throw new Error(`通信がタイムアウトしました（${Math.round(timeoutMs / 1000)}秒）。電波を確認して再度お試しください`);
      }
      throw err;
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  async function apiGet(action, params = {}) {
    state.config = loadConfig();
    if (!state.config.apiUrl) throw new Error('GAS URLが未設定です');
    const qs = new URLSearchParams(Object.assign({
      action,
      passcode: state.config.passcode,
      owner: state.config.owner
    }, params));
    const sep = state.config.apiUrl.includes('?') ? '&' : '?';
    const res = await fetchWithTimeout(state.config.apiUrl + sep + qs.toString(), { method: 'GET' }, 25000);
    const data = await res.json();
    if (!data || data.status === 'error') {
      throw new Error((data && data.message) || '通信エラーが発生しました');
    }
    return data;
  }

  async function apiPost(action, body = {}) {
    state.config = loadConfig();
    if (!state.config.apiUrl) throw new Error('GAS URLが未設定です');
    const timeoutMs = (action === 'analyzeReceiptsBatch' || action === 'scanReceipt') ? 90000 : 30000;
    const res = await fetchWithTimeout(state.config.apiUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify(Object.assign({
        action,
        passcode: state.config.passcode,
        owner: state.config.owner
      }, body))
    }, timeoutMs);
    const data = await res.json();
    if (!data || data.status === 'error') {
      throw new Error((data && data.message) || 'サーバーエラーが発生しました');
    }
    return data;
  }

  // --- 画像圧縮（長辺1024px・JPEG 0.75） ---
  function compressImage(file, maxDim = 1024, quality = 0.75) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onerror = () => reject(new Error('画像の読み込みに失敗しました'));
      reader.onload = () => {
        const img = new Image();
        img.onerror = () => reject(new Error('画像形式を処理できませんでした'));
        img.onload = () => {
          const scale = Math.min(1, maxDim / Math.max(img.width, img.height));
          const canvas = document.createElement('canvas');
          canvas.width = Math.max(1, Math.round(img.width * scale));
          canvas.height = Math.max(1, Math.round(img.height * scale));
          const ctx = canvas.getContext('2d');
          ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
          const dataUrl = canvas.toDataURL('image/jpeg', quality);
          resolve({
            name: file.name || 'receipt.jpg',
            mimeType: 'image/jpeg',
            dataUrl,
            base64: dataUrl.split(',')[1]
          });
        };
        img.src = reader.result;
      };
      reader.readAsDataURL(file);
    });
  }

  // --- データ読込 ---
  async function loadBatches(silent = false) {
    state.config = loadConfig();
    await refreshPaymentAccountsFromKakeiFlow();
    if (!silent) document.getElementById('syncStatusText').textContent = '同期中...';
    try {
      const data = await apiGet('receiptBatches');
      state.batches = Array.isArray(data.batches) ? data.batches : [];
      state.openTasks = Array.isArray(data.openTasks) ? data.openTasks : [];
      if (Array.isArray(data.masters) && data.masters.length > 0) {
        state.fridgeMasters = data.masters
          .filter((m) => m && m.id && m.name)
          .map((m) => ({
            id: String(m.id).trim(),
            name: String(m.name).trim(),
            category: normalizeFridgeCategory(m.category, m.name)
          }));
      } else if (state.fridgeMasters.length === 0) {
        state.fridgeMasters = loadCachedFridgeMasters();
      }
      if (data.aiUsage) {
        document.getElementById('aiUsageBadge').textContent =
          `${data.aiUsage.used} / ${data.aiUsage.limit}回（残り ${data.aiUsage.remaining}回）`;
      }
      document.getElementById('modelNameBadge').textContent = data.model || '-';
      const who = ownerDisplayName(state.config.owner);
      document.getElementById('syncStatusText').textContent =
        state.batches.length > 0 ? `👤 ${who} / 確認待ち ${state.batches.length}件` : `👤 ${who} / 確認待ちなし`;
      renderHome();
      notifyParent({ type: 'life-hub:receipt-batches-updated', count: state.batches.length });
    } catch (err) {
      document.getElementById('syncStatusText').textContent = '接続エラー';
      showToast(err.message);
    }
  }

  // --- View切替 ---
  function showHomeView() {
    state.view = 'home';
    state.activeBatch = null;
    document.getElementById('homeView').hidden = false;
    document.getElementById('reviewView').hidden = true;
    document.getElementById('backToHomeBtn').hidden = true;
    renderHome();
  }

  async function openReviewView(batch) {
    await refreshPaymentAccountsFromKakeiFlow();
    if (state.fridgeMasters.length === 0) {
      state.fridgeMasters = loadCachedFridgeMasters();
    }
    state.view = 'review';
    state.activeBatch = JSON.parse(JSON.stringify(batch));
    state.activeReceiptIdx = 0;
    document.getElementById('homeView').hidden = true;
    document.getElementById('reviewView').hidden = false;
    document.getElementById('backToHomeBtn').hidden = false;
    renderReview();
    window.scrollTo(0, 0);
  }

  // --- ホーム描画 ---
  function renderHome() {
    const alertCard = document.getElementById('pendingAlertCard');
    const listEl = document.getElementById('pendingBatchList');
    const titleEl = document.getElementById('pendingAlertTitle');

    if (state.batches.length > 0) {
      alertCard.hidden = false;
      titleEl.textContent = `未確認のレシートが ${state.batches.length} 件あります`;
      listEl.innerHTML = '';
      state.batches.forEach((b) => {
        const rcpts = (b.data && Array.isArray(b.data.receipts)) ? b.data.receipts : [];
        const stores = rcpts.map((r) => r.storeName || '不明').join('・') || 'レシート';
        const total = rcpts.reduce((sum, r) => sum + Number(r.receiptTotal || 0), 0);
        const hasWarn = rcpts.some((r) => r.needsReview || r.isDuplicate) || b.status === 'partial';
        const item = document.createElement('div');
        item.className = 'batch-item';
        item.innerHTML = `
          <div style="min-width:0;">
            <div class="batch-item-title" style="word-break:break-word;">${escapeHtml(stores)} (${rcpts.length}枚 / ¥${total.toLocaleString()})</div>
            <div class="batch-item-sub">家計簿・冷蔵庫・ToDo 未反映${hasWarn ? ' ・ ⚠️要確認' : ''}</div>
          </div>
          <span class="pill" style="flex-shrink:0;">確認する</span>
        `;
        item.addEventListener('click', () => openReviewView(b));
        listEl.appendChild(item);
      });
    } else {
      alertCard.hidden = true;
    }

    renderSelectedPreviews();
  }

  function renderSelectedPreviews() {
    const wrap = document.getElementById('selectedPreviewWrap');
    const grid = document.getElementById('previewGrid');
    const label = document.getElementById('selectedCountLabel');
    if (state.selectedFiles.length === 0) {
      wrap.hidden = true;
      return;
    }
    wrap.hidden = false;
    label.textContent = `${state.selectedFiles.length} / ${MAX_IMAGES}枚 選択中`;
    grid.innerHTML = '';
    state.selectedFiles.forEach((f, idx) => {
      const div = document.createElement('div');
      div.className = 'preview-thumb';
      div.innerHTML = `<img src="${f.dataUrl}" alt="レシート${idx + 1}" /><button class="preview-remove" type="button" aria-label="削除">✕</button>`;
      div.querySelector('.preview-remove').addEventListener('click', () => {
        state.selectedFiles.splice(idx, 1);
        renderSelectedPreviews();
      });
      grid.appendChild(div);
    });
  }

  // --- 確認画面描画（1枚ずつ集中して編集できるUI） ---
  function renderReview() {
    const batch = state.activeBatch;
    if (!batch || !batch.data) return;
    const receipts = Array.isArray(batch.data.receipts) ? batch.data.receipts : [];
    if (state.activeReceiptIdx < 0 || state.activeReceiptIdx >= receipts.length) {
      state.activeReceiptIdx = 0;
    }

    const curRcpt = receipts[state.activeReceiptIdx] || receipts[0];
    const batchPos = Math.max(1, state.batches.findIndex((b) => b.batchId === batch.batchId) + 1);
    const metaEl = document.getElementById('reviewBatchMeta');
    if (receipts.length > 1) {
      metaEl.textContent = `📄 ${state.activeReceiptIdx + 1} / ${receipts.length} 枚目：${(curRcpt && curRcpt.storeName) || 'レシート'}`;
    } else if (state.batches.length > 1) {
      metaEl.textContent = `📄 確認中（全${state.batches.length}件中 ${batchPos}件目：${(curRcpt && curRcpt.storeName) || 'レシート'}）`;
    } else {
      metaEl.textContent = `📄 ${(curRcpt && curRcpt.storeName) || '確認待ちレシート'}`;
    }

    renderStepStatus(batch.stepState);

    const container = document.getElementById('receiptCardsContainer');
    container.innerHTML = '';

    // もし1バッチ内に複数枚のレシートが入っている場合も、1枚ずつ切替バーで集中編集できるようにする
    if (receipts.length > 1) {
      const pager = document.createElement('div');
      pager.className = 'card';
      pager.style.cssText = 'padding:10px 12px;margin-bottom:10px;background:#F8FAFC;border:1px solid #CBD5E1;';
      const pillsHtml = receipts.map((r, i) => {
        const isCur = i === state.activeReceiptIdx;
        const warn = r.needsReview || r.isDuplicate ? '⚠️' : '';
        return `<button type="button" data-rcpt-idx="${i}" style="padding:5px 10px;border-radius:999px;border:1.5px solid ${isCur ? '#059669' : '#CBD5E1'};background:${isCur ? '#ECFDF5' : '#FFFFFF'};color:${isCur ? '#047857' : '#475569'};font-size:12px;font-weight:800;cursor:pointer;white-space:nowrap;">${i + 1}. ${escapeHtml(r.storeName || 'レシート')}${warn}</button>`;
      }).join('');
      pager.innerHTML = `
        <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;margin-bottom:8px;">
          <button type="button" id="rcptPrevBtn" class="btn btn-outline btn-sm" ${state.activeReceiptIdx <= 0 ? 'disabled' : ''}>◀ 前へ</button>
          <strong style="font-size:13px;color:#0F172A;">${state.activeReceiptIdx + 1} / ${receipts.length} 枚目を編集中</strong>
          <button type="button" id="rcptNextBtn" class="btn btn-outline btn-sm" ${state.activeReceiptIdx >= receipts.length - 1 ? 'disabled' : ''}>次へ ▶</button>
        </div>
        <div style="display:flex;gap:6px;overflow-x:auto;padding-bottom:2px;">${pillsHtml}</div>
      `;
      pager.querySelector('#rcptPrevBtn').addEventListener('click', () => {
        if (state.activeReceiptIdx > 0) {
          state.activeReceiptIdx--;
          renderReview();
          window.scrollTo(0, 0);
        }
      });
      pager.querySelector('#rcptNextBtn').addEventListener('click', () => {
        if (state.activeReceiptIdx < receipts.length - 1) {
          state.activeReceiptIdx++;
          renderReview();
          window.scrollTo(0, 0);
        }
      });
      pager.querySelectorAll('[data-rcpt-idx]').forEach((btn) => {
        btn.addEventListener('click', () => {
          state.activeReceiptIdx = Number(btn.dataset.rcptIdx) || 0;
          renderReview();
          window.scrollTo(0, 0);
        });
      });
      container.appendChild(pager);
    }

    const defaultAccId = state.paymentAccounts[0] ? state.paymentAccounts[0].id : 'acc-cash-wallet';
    const visibleReceipts = curRcpt ? [curRcpt] : [];

    visibleReceipts.forEach((rcpt) => {
      const entries = Array.isArray(rcpt.kakeiboEntries) ? rcpt.kakeiboEntries : [];
      const fridgeItems = Array.isArray(rcpt.fridgeItems) ? rcpt.fridgeItems : [];
      const enabledSum = entries
        .filter((e) => e.enabled !== false)
        .reduce((acc, e) => acc + Math.round(Number(e.amount || 0)), 0);
      const diff = enabledSum - Math.round(Number(rcpt.receiptTotal || 0));
      const hasDiff = Number(rcpt.receiptTotal || 0) > 0 && diff !== 0;

      if (!state.paymentAccounts.some((a) => a.id === rcpt.fromAccountId)) {
        rcpt.fromAccountId = defaultAccId;
      }

      const card = document.createElement('div');
      card.className = 'card receipt-card' + ((rcpt.needsReview || hasDiff) ? ' needs-review' : '');

      let bannersHtml = '';
      if (rcpt.isDuplicate) {
        bannersHtml += `<div class="banner banner-dup">⚠️ 重複警告：同じ「購入日・店舗名・税込合計」の登録履歴がすでにあります。二重登録にご注意ください。</div>`;
      }
      if (rcpt.needsReview || hasDiff) {
        const msg = rcpt.reviewReason || `明細合計(¥${enabledSum.toLocaleString()})とレシート合計(¥${Number(rcpt.receiptTotal || 0).toLocaleString()})に差額(¥${diff > 0 ? '+' + diff : diff})があります`;
        bannersHtml += `<div class="banner banner-warn">🔴 要確認：${escapeHtml(msg)}</div>`;
      }

      const accountOptions = state.paymentAccounts.map((a) =>
        `<option value="${escapeHtml(a.id)}" ${rcpt.fromAccountId === a.id ? 'selected' : ''}>${escapeHtml(a.label)}</option>`
      ).join('');

      card.innerHTML = `
        ${bannersHtml}
        <div class="grid-2">
          <div class="field">
            <label>購入日</label>
            <input type="date" data-field="date" value="${escapeHtml(rcpt.date || '')}" />
          </div>
          <div class="field">
            <label>税込合計 (円)</label>
            <input type="number" inputmode="numeric" data-field="receiptTotal" value="${Number(rcpt.receiptTotal || 0)}" />
          </div>
        </div>
        <div class="grid-2">
          <div class="field">
            <label>店舗名</label>
            <input type="text" data-field="storeName" value="${escapeHtml(rcpt.storeName || '')}" />
          </div>
          <div class="field">
            <label>引き落とし先（支払元）</label>
            <select data-field="fromAccountId">${accountOptions}</select>
          </div>
        </div>

        <div class="sub-block">
          <div class="section-head">
            <h3 class="section-title">💰 家計簿（カテゴリ別 税込小計）</h3>
            <span class="diff-pill ${hasDiff ? 'diff-bad' : 'diff-ok'}">
              ${hasDiff ? `差額 ${diff > 0 ? '+' : ''}${diff}円` : '一致'}
            </span>
          </div>
          <div class="kakeibo-entries-wrap"></div>
          <div class="reconcile-box ${hasDiff ? 'bad' : 'ok'}">
            <div class="reconcile-nums">
              <span>カテゴリ税込合計: ¥${enabledSum.toLocaleString()}</span>
              <span>レシート税込合計: ¥${Number(rcpt.receiptTotal || 0).toLocaleString()}</span>
            </div>
            <div class="reconcile-note">
              ${hasDiff
                ? `⚠️ 差額 ${diff > 0 ? '+' : ''}${diff.toLocaleString()}円（外税換算や金額を確認・修正してください）`
                : '✅ カテゴリ合計とレシート税込合計が一致しています'}
            </div>
          </div>
          <button type="button" class="add-row-btn" data-add="kakeibo">＋ カテゴリ行を追加</button>
        </div>

        <div class="sub-block">
          <div class="section-head">
            <h3 class="section-title">🥬 冷蔵庫在庫へ追加（食品・調味料のみ）</h3>
            <div class="fridge-head-actions">
              ${fridgeItems.length > 0
                ? `<button type="button" class="fridge-bulk-btn" data-toggle-all-fridge>${fridgeItems.some((f) => f.enabled !== false) ? 'すべて入れない' : 'すべて入れる'}</button>`
                : ''}
              <span class="pill" data-fridge-count-pill>${fridgeItems.filter((f) => f.enabled !== false).length} / ${fridgeItems.length}品</span>
            </div>
          </div>
          <div class="fridge-items-wrap"></div>
          <button type="button" class="add-row-btn" data-add="fridge">＋ 食材を手動追加</button>
        </div>
      `;

      card.querySelector('[data-field="date"]').addEventListener('change', (e) => { rcpt.date = e.target.value; });
      card.querySelector('[data-field="storeName"]').addEventListener('input', (e) => { rcpt.storeName = e.target.value; });
      card.querySelector('[data-field="fromAccountId"]').addEventListener('change', (e) => { rcpt.fromAccountId = e.target.value; });
      card.querySelector('[data-field="receiptTotal"]').addEventListener('change', (e) => {
        rcpt.receiptTotal = Math.max(0, Math.round(Number(e.target.value || 0)));
        renderReview();
      });

      const bulkToggleBtn = card.querySelector('[data-toggle-all-fridge]');
      if (bulkToggleBtn) {
        bulkToggleBtn.addEventListener('click', () => {
          const anyEnabled = fridgeItems.some((f) => f.enabled !== false);
          fridgeItems.forEach((f) => { f.enabled = !anyEnabled; });
          renderReview();
        });
      }

      const kWrap = card.querySelector('.kakeibo-entries-wrap');
      entries.forEach((ent, eIdx) => {
        const row = document.createElement('div');
        row.className = 'entry-row' + (ent.needsReview ? ' flagged' : '') + (ent.enabled === false ? ' disabled' : '');
        const kCats = Array.from(new Set(state.kakeiboCategories.concat(ent.category ? [ent.category] : [])));
        const catOpts = kCats.map((c) =>
          `<option value="${escapeHtml(c)}" ${ent.category === c ? 'selected' : ''}>${escapeHtml(c)}</option>`
        ).join('') + `<option value="${ADD_KAKEI_CAT_OPT}">＋ 新しいカテゴリを追加...</option>`;
        row.innerHTML = `
          <input type="checkbox" ${ent.enabled !== false ? 'checked' : ''} aria-label="登録ON/OFF" />
          <select class="inline-select">${catOpts}</select>
          <button type="button" class="mini-del-btn" aria-label="削除">✕</button>
          <input class="inline-input" type="number" inputmode="numeric" value="${Number(ent.amount || 0)}" placeholder="税込金額(円)" />
          ${ent.itemsSummary ? `<div class="entry-sub-note">内訳: ${escapeHtml(ent.itemsSummary)}</div>` : ''}
        `;
        row.querySelector('input[type="checkbox"]').addEventListener('change', (e) => {
          ent.enabled = e.target.checked;
          renderReview();
        });
        row.querySelector('select').addEventListener('change', async (e) => {
          const val = e.target.value;
          if (val === ADD_KAKEI_CAT_OPT) {
            const addedRaw = window.prompt('新しく追加する家計簿カテゴリ名を入力してください（例：ペット費、カフェ・お菓子）', '');
            const clean = String(addedRaw || '').trim();
            if (clean) {
              const saved = await addNewKakeiboCategoryToStore(clean);
              ent.category = saved;
              ent.subCategory = '';
              showToast(`🏷️ 家計簿カテゴリ「${saved}」を追加しました`);
            }
            renderReview();
            return;
          }
          ent.category = val;
          ent.subCategory = '';
        });
        row.querySelector('input[type="number"]').addEventListener('change', (e) => {
          ent.amount = Math.round(Number(e.target.value || 0));
          renderReview();
        });
        row.querySelector('.mini-del-btn').addEventListener('click', () => {
          entries.splice(eIdx, 1);
          renderReview();
        });
        kWrap.appendChild(row);
      });

      card.querySelector('[data-add="kakeibo"]').addEventListener('click', () => {
        rcpt.kakeiboEntries.push({
          category: '食費',
          subCategory: '',
          amount: 0,
          itemsSummary: '',
          enabled: true,
          needsReview: false
        });
        renderReview();
      });

      const fWrap = card.querySelector('.fridge-items-wrap');
      if (fridgeItems.length === 0) {
        fWrap.innerHTML = '<div class="card-desc" style="margin-top:6px;">食品・調味料の抽出なし</div>';
      } else {
        fridgeItems.forEach((fi, fIdx) => {
          const customList = loadCustomFridgeCategories();
          if (!customList.includes(String(fi.category || '').trim())) {
            fi.category = normalizeFridgeCategory(fi.category, fi.name);
          }
          if (typeof fi.isNew !== 'boolean') {
            fi.isNew = !String(fi.existingId || '').trim();
          }
          const isLinked = !fi.isNew && Boolean(String(fi.existingId || '').trim());
          const linkedMaster = isLinked
            ? state.fridgeMasters.find((m) => m.id === String(fi.existingId || '').trim())
            : null;
          if (linkedMaster) {
            fi.name = linkedMaster.name;
            fi.category = linkedMaster.category;
          }

          const isEnabled = fi.enabled !== false;
          const row = document.createElement('div');
          row.className = 'fridge-row ' + (isLinked ? 'is-existing' : 'is-new') + (isEnabled ? '' : ' disabled');

          const masterSelectHtml = buildMasterSelectOptionsHtml(
            isLinked ? fi.existingId : '',
            fi.name,
            fi.category
          );
          const allFCats = getAllFridgeCategories(fi.category);
          const fCatOpts = allFCats.map((c) =>
            `<option value="${escapeHtml(c)}" ${fi.category === c ? 'selected' : ''}>${escapeHtml(c)}</option>`
          ).join('') + `<option value="${ADD_FRIDGE_CAT_OPT}">＋ 新しいカテゴリを追加...</option>`;

          const detailHtml = isLinked
            ? `<div class="fridge-linked-info">
                <div class="fridge-linked-text">📦 ${escapeHtml(fi.category || '野菜')}「${escapeHtml(fi.name || '')}」を在庫ありに更新</div>
                <input class="inline-input qty-input" type="text" value="${escapeHtml(fi.quantity || '1')}" placeholder="数量" />
              </div>`
            : `<input class="inline-input fridge-name-input" type="text" value="${escapeHtml(fi.name || '')}" placeholder="新しいマスタ名（例: 豚こま肉）" />
              <div class="fridge-sub-grid">
                <select class="inline-select fridge-cat-select">${fCatOpts}</select>
                <input class="inline-input qty-input" type="text" value="${escapeHtml(fi.quantity || '1')}" placeholder="数量（目安）" />
              </div>`;

          row.innerHTML = `
            <div class="fridge-row-top">
              <label class="fridge-toggle-label">
                <input type="checkbox" ${isEnabled ? 'checked' : ''} aria-label="冷蔵庫に登録する" />
                <span>${isEnabled ? '冷蔵庫に入れる' : '入れない'}</span>
              </label>
              <div class="fridge-top-right">
                <span class="fridge-mode-badge ${isLinked ? 'badge-existing' : 'badge-new'}">${isLinked ? '🔗 既存マスタ' : '✨ 新規マスタ'}</span>
                <button type="button" class="mini-del-btn" aria-label="削除">✕</button>
              </div>
            </div>
            ${fi.receiptText ? `<div class="fridge-receipt-note">🧾 レシート表記: ${escapeHtml(fi.receiptText)}</div>` : ''}
            <select class="inline-select fridge-master-select" aria-label="登録先マスタを選択">${masterSelectHtml}</select>
            ${detailHtml}
          `;

          row.querySelector('input[type="checkbox"]').addEventListener('change', (e) => {
            fi.enabled = e.target.checked;
            renderReview();
          });
          row.querySelector('.fridge-master-select').addEventListener('change', (e) => {
            const val = String(e.target.value || '').trim();
            if (!val) {
              fi.existingId = '';
              fi.isNew = true;
            } else {
              fi.existingId = val;
              fi.isNew = false;
              const picked = state.fridgeMasters.find((m) => m.id === val);
              if (picked) {
                fi.name = picked.name;
                fi.category = picked.category;
              }
            }
            renderReview();
          });
          const nameInput = row.querySelector('.fridge-name-input');
          if (nameInput) {
            nameInput.addEventListener('input', (e) => {
              fi.name = e.target.value;
              updateCommitSummary();
            });
          }
          const catSelect = row.querySelector('.fridge-cat-select');
          if (catSelect) {
            catSelect.addEventListener('change', (e) => {
              const val = e.target.value;
              if (val === ADD_FRIDGE_CAT_OPT) {
                const addedRaw = window.prompt('新しく追加する食材カテゴリ名を入力してください（例：果物、飲み物、冷凍食品、お菓子）', '');
                const saved = saveCustomFridgeCategory(addedRaw);
                if (saved) {
                  fi.category = saved;
                  showToast(`🏷️ 食材カテゴリ「${saved}」を追加しました`);
                }
                renderReview();
                return;
              }
              fi.category = val;
            });
          }
          const qtyInput = row.querySelector('.qty-input');
          if (qtyInput) {
            qtyInput.addEventListener('input', (e) => { fi.quantity = e.target.value; });
          }
          row.querySelector('.mini-del-btn').addEventListener('click', () => {
            fridgeItems.splice(fIdx, 1);
            renderReview();
          });
          fWrap.appendChild(row);
        });
      }

      card.querySelector('[data-add="fridge"]').addEventListener('click', () => {
        rcpt.fridgeItems.push({
          existingId: '',
          name: '',
          category: '野菜',
          quantity: '1',
          receiptText: '',
          isNew: true,
          enabled: true
        });
        renderReview();
      });

      container.appendChild(card);
    });

    renderTodoCandidates();
    updateCommitSummary();
  }

  function renderStepStatus(stepState) {
    const banner = document.getElementById('stepStatusBanner');
    const list = document.getElementById('stepStatusList');
    if (!stepState) { banner.hidden = true; return; }
    const steps = [
      { key: 'kakeibo', label: '① 家計簿明細' },
      { key: 'fridge', label: '② 冷蔵庫在庫' },
      { key: 'tasks', label: '③ Google ToDo完了' }
    ];
    const hasAnyProgress = steps.some((s) => stepState[s.key] && stepState[s.key].status !== 'pending');
    if (!hasAnyProgress) { banner.hidden = true; return; }
    banner.hidden = false;
    list.innerHTML = steps.map((s) => {
      const st = stepState[s.key] || { status: 'pending', count: 0, error: '' };
      if (st.status === 'done') return `<div>✅ ${s.label}：完了（${st.count}件・再実行時スキップ）</div>`;
      if (st.status === 'error') return `<div style="color:#DC2626;">❌ ${s.label}：失敗（${escapeHtml(st.error)}）</div>`;
      return `<div>⏳ ${s.label}：未実行</div>`;
    }).join('');
  }

  function renderTodoCandidates() {
    const batch = state.activeBatch;
    if (!batch || !batch.data) return;
    if (!Array.isArray(batch.data.matchedTasks)) batch.data.matchedTasks = [];
    const matched = batch.data.matchedTasks;
    const matchedIds = new Set(matched.map((m) => m.taskId));

    const listEl = document.getElementById('todoCandidatesList');
    listEl.innerHTML = '';
    if (matched.length === 0) {
      listEl.innerHTML = '<div class="card-desc">自動一致した未完了ToDoはありません</div>';
    } else {
      matched.forEach((mt) => {
        const label = document.createElement('label');
        label.className = 'todo-item';
        label.innerHTML = `
          <input type="checkbox" ${mt.checked !== false ? 'checked' : ''} />
          <div>
            <div class="todo-title">${escapeHtml(mt.title)}</div>
            ${mt.matchedReceiptItem ? `<div class="todo-match">レシート一致: ${escapeHtml(mt.matchedReceiptItem)}</div>` : ''}
          </div>
        `;
        label.querySelector('input').addEventListener('change', (e) => {
          mt.checked = e.target.checked;
          updateCommitSummary();
        });
        listEl.appendChild(label);
      });
    }

    const otherWrap = document.getElementById('otherOpenTasksList');
    const otherDetails = document.getElementById('otherOpenTasksDetails');
    const others = state.openTasks.filter((t) => !matchedIds.has(t.id));
    if (others.length === 0) {
      otherDetails.hidden = true;
    } else {
      otherDetails.hidden = false;
      otherWrap.innerHTML = '';
      others.forEach((ot) => {
        const label = document.createElement('label');
        label.className = 'todo-item';
        label.innerHTML = `
          <input type="checkbox" />
          <div class="todo-title">${escapeHtml(ot.title)}</div>
        `;
        label.querySelector('input').addEventListener('change', (e) => {
          if (e.target.checked) {
            batch.data.matchedTasks.push({
              taskId: ot.id,
              title: ot.title,
              matchedReceiptItem: '手動選択',
              checked: true
            });
            renderTodoCandidates();
            updateCommitSummary();
          }
        });
        otherWrap.appendChild(label);
      });
    }
  }

  function updateCommitSummary() {
    const batch = state.activeBatch;
    if (!batch || !batch.data) return;
    const receipts = Array.isArray(batch.data.receipts) ? batch.data.receipts : [];
    let kakeiboSum = 0;
    let fridgeCount = 0;
    receipts.forEach((r) => {
      (r.kakeiboEntries || []).forEach((e) => {
        if (e.enabled !== false) kakeiboSum += Math.round(Number(e.amount || 0));
      });
      (r.fridgeItems || []).forEach((f) => {
        if (f.enabled !== false && (String(f.name || '').trim() || (!f.isNew && String(f.existingId || '').trim()))) fridgeCount++;
      });
    });
    const todoCount = (batch.data.matchedTasks || []).filter((t) => t.checked !== false).length;
    document.getElementById('todoCheckedCount').textContent = `${todoCount}件選択`;
    document.getElementById('commitSummaryText').textContent =
      `家計簿 ¥${kakeiboSum.toLocaleString()} / 食材 ${fridgeCount}品 / ToDo完了 ${todoCount}件`;
  }

  // --- 解析後の選択モーダル（今すぐ確認 / あとで確認） ---
  function showPostAnalyzeChoice(batch) {
    const allBatches = (batch && Array.isArray(batch.batches) && batch.batches.length > 0) ? batch.batches : [batch];
    state.justAnalyzedBatch = allBatches[0] || batch;
    const allRcpts = [];
    let taskCnt = 0;
    allBatches.forEach((b) => {
      if (b && b.data && Array.isArray(b.data.receipts)) {
        b.data.receipts.forEach((r) => allRcpts.push(r));
      }
      if (b && b.data && Array.isArray(b.data.matchedTasks)) {
        taskCnt += b.data.matchedTasks.length;
      }
    });
    const total = allRcpts.reduce((s, r) => s + Math.round(Number(r.receiptTotal || 0)), 0);
    const fridgeCnt = allRcpts.reduce((s, r) => s + (Array.isArray(r.fridgeItems) ? r.fridgeItems.length : 0), 0);
    const stores = allRcpts.map((r) => r.storeName || '不明').join('・') || 'レシート';

    const reviewBtn = document.getElementById('choiceReviewNowBtn');
    const laterBtn = document.getElementById('choiceSaveLaterBtn');
    if (allBatches.length > 1) {
      if (reviewBtn) reviewBtn.textContent = `✅ 1枚目から順番に確認する（全${allBatches.length}枚）`;
      if (laterBtn) laterBtn.textContent = `📥 あとで確認する（${allBatches.length}枚を一時保存）`;
    } else {
      if (reviewBtn) reviewBtn.textContent = '✅ 今すぐ確認して自動反映する';
      if (laterBtn) laterBtn.textContent = '📥 あとで確認する（一時保存）';
    }

    document.getElementById('postAnalyzeSummary').innerHTML =
      `${escapeHtml(stores)}（${allRcpts.length}枚${allBatches.length > 1 ? '・1枚ずつ処理できます' : ''}）<br/>税込合計 <strong>¥${total.toLocaleString()}</strong> ／ 食材 <strong>${fridgeCnt}品</strong> ／ ToDo一致 <strong>${taskCnt}件</strong>`;
    document.getElementById('postAnalyzeModal').hidden = false;
  }

  // --- アクション ---
  async function handleFilesPicked(fileList) {
    const incoming = Array.from(fileList || []);
    if (incoming.length === 0) return;
    const remaining = MAX_IMAGES - state.selectedFiles.length;
    if (remaining <= 0) {
      showToast(`画像は最大${MAX_IMAGES}枚までです`);
      return;
    }
    const targetFiles = incoming.slice(0, remaining);
    setLoading(true, '画像を最適化しています...');
    try {
      for (const f of targetFiles) {
        const comp = await compressImage(f, 1024, 0.75);
        state.selectedFiles.push(comp);
      }
      renderSelectedPreviews();
      if (incoming.length > remaining) {
        showToast(`上限${MAX_IMAGES}枚のため先頭${remaining}枚を追加しました`);
      }
    } catch (err) {
      showToast(err.message);
    } finally {
      setLoading(false);
    }
  }

  async function handleAnalyze() {
    if (state.selectedFiles.length === 0) return;
    const btn = document.getElementById('analyzeBtn');
    btn.disabled = true;
    setLoading(true, `AIが${state.selectedFiles.length}枚のレシートを一括解析中...`);
    try {
      const resp = await apiPost('analyzeReceiptsBatch', {
        images: state.selectedFiles.map((f) => ({
          name: f.name,
          mimeType: f.mimeType,
          base64: f.base64
        }))
      });
      state.selectedFiles = [];
      renderSelectedPreviews();
      await loadBatches(true);
      if (resp.batch) {
        showPostAnalyzeChoice(resp.batch);
      }
    } catch (err) {
      showToast('解析エラー: ' + err.message);
    } finally {
      btn.disabled = false;
      setLoading(false);
    }
  }

  async function handleSaveDraftAndDefer() {
    if (!state.activeBatch) return;
    setLoading(true, '編集内容を一時保存中...');
    try {
      await apiPost('updateReceiptBatch', {
        batchId: state.activeBatch.batchId,
        data: state.activeBatch.data
      });
      await loadBatches(true);
      showHomeView();
      notifyParent({ type: 'life-hub:receipt-saved-later', count: state.batches.length });
    } catch (err) {
      showToast('保存失敗: ' + err.message);
    } finally {
      setLoading(false);
    }
  }

  let discardArmed = false;
  let discardArmTimer = null;

  async function handleDiscardBatch() {
    if (!state.activeBatch) return;
    const btn = document.getElementById('discardBatchBtn');
    if (!discardArmed) {
      discardArmed = true;
      if (btn) {
        btn.textContent = '⚠️ 本当に破棄？';
        btn.style.background = '#DC2626';
        btn.style.color = '#fff';
      }
      showToast('もう一度「本当に破棄？」を押すと削除されます');
      clearTimeout(discardArmTimer);
      discardArmTimer = setTimeout(() => {
        discardArmed = false;
        if (btn) {
          btn.textContent = '🗑️ 破棄';
          btn.style.background = '';
          btn.style.color = '';
        }
      }, 4000);
      return;
    }
    discardArmed = false;
    clearTimeout(discardArmTimer);
    if (btn) {
      btn.textContent = '🗑️ 破棄';
      btn.style.background = '';
      btn.style.color = '';
    }
    setLoading(true, '破棄しています...');
    try {
      await apiPost('deleteReceiptBatch', { batchId: state.activeBatch.batchId });
      showToast('確認待ちデータを破棄しました');
      showHomeView();
      await loadBatches(true);
    } catch (err) {
      showToast('破棄失敗: ' + err.message);
    } finally {
      setLoading(false);
    }
  }

  async function handleCommitBatch() {
    if (!state.activeBatch || state.isCommitting) return;
    state.isCommitting = true;
    const btn = document.getElementById('commitBatchBtn');
    btn.disabled = true;
    setLoading(true, '家計簿・冷蔵庫在庫・タスクへ一括反映中...');
    try {
      const batchId = state.activeBatch.batchId;
      const editedData = state.activeBatch.data;

      // 1. GASへ一括確定（家計簿台帳・冷蔵庫在庫・Google ToDo完了）
      const resp = await apiPost('commitReceiptBatch', {
        batchId,
        data: editedData
      });
      const result = resp.result || {};
      const st = result.stepState || {};

      // 2. テスト版家計簿（IndexedDB）へ即座に取引＆口座残高を自動反映＋GAS側も取込済にマーク
      if (!st.kakeibo || st.kakeibo.status === 'done') {
        const localRes = await applyBatchDirectlyToLocalKakeiFlow(batchId, editedData);
        if (localRes.txIds.length > 0) {
          await apiPost('markKakeiboImported', { txIds: localRes.txIds }).catch(() => {});
        }
      }

      if (result.allOk || result.status === 'done') {
        await loadBatches(true);
        const rawMatches = Array.isArray(editedData && editedData.matchedTasks)
          ? editedData.matchedTasks
          : (Array.isArray(editedData && editedData.taskMatches) ? editedData.taskMatches : []);
        const completedTasks = rawMatches
          .filter((tm) => tm && tm.checked !== false && tm.selected !== false)
          .map((tm) => ({
            taskId: String(tm.taskId || ''),
            title: String(tm.title || tm.taskTitle || '')
          }))
          .filter((tm) => tm.taskId || tm.title);

        const summaryMsg = state.batches.length > 0
          ? `✅ 反映完了！（家計簿${st.kakeibo?.count || 0}件・冷蔵庫${st.fridge?.count || 0}品）次のレシート（残り${state.batches.length}枚）を開きます`
          : `✅ すべて反映完了！家計簿${st.kakeibo?.count || 0}件・冷蔵庫${st.fridge?.count || 0}品・ToDo${st.tasks?.count || 0}件`;

        notifyParent({
          type: 'life-hub:receipt-committed',
          remainingCount: state.batches.length,
          summary: summaryMsg,
          completedTasks
        });

        if (state.batches.length > 0) {
          showToast(summaryMsg);
          await openReviewView(state.batches[0]);
        } else {
          showToast(summaryMsg);
          showHomeView();
        }
      } else {
        state.activeBatch.status = result.status || 'partial';
        state.activeBatch.stepState = result.stepState;
        renderStepStatus(result.stepState);
        showToast('一部処理が失敗しました。もう一度ボタンを押すと失敗分のみ再実行します');
      }
    } catch (err) {
      showToast('確定エラー: ' + err.message);
    } finally {
      state.isCommitting = false;
      btn.disabled = false;
      setLoading(false);
    }
  }

  function escapeHtml(s) {
    return String(s || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  // 親ハブからの「最新確認待ちをすぐ開く」メッセージ受信
  window.addEventListener('message', (ev) => {
    const msg = ev && ev.data;
    if (msg && msg.type === 'life-hub:open-latest-pending') {
      if (state.batches.length > 0) {
        openReviewView(state.batches[0]);
      } else {
        loadBatches(true).then(() => {
          if (state.batches.length > 0) openReviewView(state.batches[0]);
        });
      }
    }
  });

  // --- 初期化 ---
  async function init() {
    const fileInput = document.getElementById('receiptFileInput');
    const camInput = document.getElementById('receiptCameraInput');
    document.getElementById('pickPhotosBtn').addEventListener('click', () => {
      fileInput.value = '';
      fileInput.click();
    });
    document.getElementById('takePhotoBtn').addEventListener('click', () => {
      camInput.value = '';
      camInput.click();
    });
    fileInput.addEventListener('change', (e) => handleFilesPicked(e.target.files));
    camInput.addEventListener('change', (e) => handleFilesPicked(e.target.files));

    document.getElementById('clearSelectedBtn').addEventListener('click', () => {
      state.selectedFiles = [];
      renderSelectedPreviews();
    });
    document.getElementById('analyzeBtn').addEventListener('click', handleAnalyze);
    document.getElementById('refreshBtn').addEventListener('click', () => loadBatches(false));
    document.getElementById('backToHomeBtn').addEventListener('click', showHomeView);
    document.getElementById('openLatestPendingBtn').addEventListener('click', () => {
      if (state.batches[0]) openReviewView(state.batches[0]);
    });
    document.getElementById('saveDraftBtn').addEventListener('click', handleSaveDraftAndDefer);
    document.getElementById('discardBatchBtn').addEventListener('click', handleDiscardBatch);
    document.getElementById('commitBatchBtn').addEventListener('click', handleCommitBatch);

    // 解析直後の選択モーダルボタン
    document.getElementById('choiceReviewNowBtn').addEventListener('click', () => {
      document.getElementById('postAnalyzeModal').hidden = true;
      if (state.justAnalyzedBatch) {
        openReviewView(state.justAnalyzedBatch);
        state.justAnalyzedBatch = null;
      }
    });
    document.getElementById('choiceSaveLaterBtn').addEventListener('click', () => {
      document.getElementById('postAnalyzeModal').hidden = true;
      state.justAnalyzedBatch = null;
      notifyParent({ type: 'life-hub:receipt-saved-later', count: state.batches.length });
      showToast('一時保存しました。ホームまたはここからいつでも確認できます');
    });

    await loadBatches(false);
    notifyParent({ type: 'life-hub:receipt-ready' });
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
