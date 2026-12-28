(function () {
  'use strict';

  const SETTINGS_KEY = 'TEST_oishikattaFridge.settings.v1';
  const DEFAULT_API_URL = 'https://script.google.com/macros/s/AKfycbwHyGAjVy_1x85y_WChyaYBeE-HNHaqof8jp2tkBZX-py_EjySIpVw25eTEEutVn8ctSQ/exec';
  const DEFAULT_PASSCODE = 'fridge2026';
  const FRIDGE_CATEGORIES = ['肉', '魚', '卵', '乳製品', '野菜', '加工品', '主食', '乾物', '調味料'];

  function getSettings() {
    try {
      const raw = localStorage.getItem(SETTINGS_KEY);
      if (raw) {
        const p = JSON.parse(raw);
        return {
          apiUrl: String(p.apiUrl || DEFAULT_API_URL).trim(),
          passcode: String(p.passcode || DEFAULT_PASSCODE).trim()
        };
      }
    } catch (ignore) {}
    return { apiUrl: DEFAULT_API_URL, passcode: DEFAULT_PASSCODE };
  }

  function escapeHtml(s) {
    return String(s || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function injectStyles() {
    if (document.getElementById('rr-shared-styles')) return;
    const st = document.createElement('style');
    st.id = 'rr-shared-styles';
    st.textContent = `
      #rr-banner, #rr-modal, #rr-modal * { box-sizing: border-box; }
      #rr-banner {
        display: none;
        margin: 8px 12px 4px;
        padding: 10px 12px;
        border-radius: 14px;
        background: linear-gradient(135deg, #ECFDF5 0%, #D1FAE5 100%);
        border: 2px solid #34D399;
        color: #065F46;
        align-items: center;
        justify-content: space-between;
        gap: 8px;
        flex-wrap: wrap;
        cursor: pointer;
      }
      #rr-banner-text { font-size: 12px; font-weight: 800; word-break: break-word; }
      #rr-banner-btn {
        background: #059669; color: #fff; border: none; border-radius: 999px;
        padding: 6px 12px; font-size: 11px; font-weight: 800; cursor: pointer; flex-shrink: 0;
      }
      #rr-modal {
        display: none;
        position: fixed;
        inset: 0;
        z-index: 95;
        background: rgba(15, 23, 42, 0.65);
        backdrop-filter: blur(4px);
        padding: 10px;
        overflow-y: auto;
        overflow-x: hidden;
        align-items: flex-start;
        justify-content: center;
      }
      .rr-sheet {
        background: #F8FAFC;
        border-radius: 18px;
        width: 100%;
        max-width: 560px;
        padding: 14px;
        margin: 8px auto 24px;
        color: #0F172A;
        overflow-x: hidden;
      }
      .rr-head {
        display: flex; align-items: center; justify-content: space-between; gap: 8px;
        padding-bottom: 10px; border-bottom: 1px solid #E2E8F0;
      }
      .rr-head h3 { margin: 0; font-size: 15px; font-weight: 900; }
      .rr-sub { font-size: 11px; color: #64748B; font-weight: 600; margin-top: 2px; }
      .rr-close {
        width: 34px; height: 34px; border-radius: 999px; border: none;
        background: #E2E8F0; color: #475569; font-size: 16px; font-weight: 900; cursor: pointer; flex-shrink: 0;
      }
      .rr-card {
        background: #fff; border: 1px solid #E2E8F0; border-radius: 14px;
        padding: 12px; margin-top: 10px; max-width: 100%; overflow: hidden;
      }
      .rr-item-row {
        background: #F8FAFC; border: 1.5px solid #E2E8F0; border-radius: 10px;
        padding: 9px; margin-top: 6px; display: flex; flex-direction: column; gap: 6px;
        transition: opacity 0.15s;
      }
      .rr-item-row.is-existing { background: #F0FDF4; border-color: #BBF7D0; }
      .rr-item-row.is-new { background: #EFF6FF; border-color: #BFDBFE; }
      .rr-item-row.disabled { opacity: 0.48; background: #F1F5F9; border-color: #CBD5E1; }
      .rr-toggle-pill {
        display: inline-flex; align-items: center; gap: 5px; padding: 3px 9px 3px 6px;
        border-radius: 999px; font-size: 11px; font-weight: 800; cursor: pointer;
        background: #DCFCE7; color: #166534; border: 1px solid #86EFAC;
      }
      .rr-item-row.disabled .rr-toggle-pill {
        background: #E2E8F0; color: #475569; border-color: #CBD5E1;
      }
      .rr-mode-badge {
        display: inline-flex; align-items: center; padding: 2px 7px; border-radius: 999px;
        font-size: 10px; font-weight: 800; white-space: nowrap;
      }
      .rr-mode-badge.existing { background: #DCFCE7; color: #15803D; }
      .rr-mode-badge.new { background: #DBEAFE; color: #1D4ED8; }
      .rr-row-line { display: flex; align-items: center; gap: 6px; min-width: 0; }
      .rr-input, .rr-select {
        width: 100%; min-width: 0; max-width: 100%; padding: 7px 9px;
        border-radius: 8px; border: 1.5px solid #CBD5E1; font-size: 13px; font-weight: 700;
        background: #fff; color: #0F172A;
      }
      .rr-btn {
        border: none; border-radius: 10px; padding: 9px 12px;
        font-size: 12px; font-weight: 800; cursor: pointer; max-width: 100%;
      }
      .rr-btn:disabled { opacity: 0.5; cursor: not-allowed; }
      .rr-btn-success { background: #059669; color: #fff; }
      .rr-btn-soft { background: #E2E8F0; color: #334155; }
      .rr-btn-danger { background: #FEE2E2; color: #B91C1C; }
      .rr-todo-item {
        display: flex; align-items: center; gap: 8px; padding: 8px 10px;
        border-radius: 9px; background: #F8FAFC; border: 1px solid #E2E8F0; margin-top: 6px;
      }
      .rr-actions { display: flex; gap: 8px; margin-top: 10px; flex-wrap: wrap; }
    `;
    document.head.appendChild(st);
  }

  let batches = [];
  let openTasks = [];
  let masters = [];
  let isBusy = false;
  let discardConfirmBatchId = '';
  let discardConfirmTimer = null;
  let bannerEl = null;
  let modalEl = null;

  function loadCachedMasters() {
    const keys = ['oishikattaFridge.cache.v1', 'TEST_oishikattaFridge.cache.v1', 'ashiato_fridge_inv_cache_v1'];
    for (const k of keys) {
      try {
        const raw = localStorage.getItem(k);
        if (!raw) continue;
        const parsed = JSON.parse(raw);
        const arr = Array.isArray(parsed) ? parsed : (parsed && Array.isArray(parsed.inventory) ? parsed.inventory : []);
        const cleaned = arr
          .filter((m) => m && m.id && m.name && !String(m.id).startsWith('TMP_'))
          .map((m) => ({ id: String(m.id).trim(), name: String(m.name).trim(), category: String(m.category || '野菜').trim() || '野菜' }));
        if (cleaned.length > 0) return cleaned;
      } catch (ignore) {}
    }
    return [];
  }

  function buildMasterOptionsHtml(selectedId, fallbackName) {
    const sel = String(selectedId || '').trim();
    const list = masters.length > 0 ? masters : loadCachedMasters();
    const grouped = new Map();
    let hasSel = false;
    list.forEach((m) => {
      if (sel && m.id === sel) hasSel = true;
      const c = m.category || '野菜';
      if (!grouped.has(c)) grouped.set(c, []);
      grouped.get(c).push(m);
    });
    let html = '<option value=""' + (!sel ? ' selected' : '') + '>✨ ＋ 新規マスタとして登録</option>';
    if (sel && !hasSel) {
      html += '<optgroup label="AI一致（既存マスタ）"><option value="' + escapeHtml(sel) + '" selected>🔗 ' + escapeHtml(fallbackName || sel) + '</option></optgroup>';
    }
    const cats = FRIDGE_CATEGORIES.filter((c) => grouped.has(c)).concat([...grouped.keys()].filter((c) => !FRIDGE_CATEGORIES.includes(c)));
    cats.forEach((c) => {
      const opts = (grouped.get(c) || []).map((m) =>
        '<option value="' + escapeHtml(m.id) + '"' + (sel === m.id ? ' selected' : '') + '>' + escapeHtml(m.name) + '</option>'
      ).join('');
      html += '<optgroup label="' + escapeHtml(c) + '">' + opts + '</optgroup>';
    });
    return html;
  }

  async function fetchWithTimeout(url, options = {}, timeoutMs = 25000) {
    const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const timer = controller ? setTimeout(() => controller.abort(), timeoutMs) : null;
    try {
      const opts = controller ? Object.assign({}, options, { signal: controller.signal }) : options;
      const res = await fetch(url, opts);
      if (!res.ok) throw new Error('サーバー通信エラー (' + res.status + ')');
      return res;
    } catch (err) {
      if (err && err.name === 'AbortError') {
        throw new Error('通信がタイムアウトしました（' + Math.round(timeoutMs / 1000) + '秒）');
      }
      throw err;
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  async function fetchFridgeReviews() {
    const s = getSettings();
    if (!s.apiUrl || !s.passcode) return;
    try {
      const sep = s.apiUrl.includes('?') ? '&' : '?';
      const res = await fetchWithTimeout(
        s.apiUrl + sep + 'action=fridgeReviewBatches&passcode=' + encodeURIComponent(s.passcode),
        { method: 'GET' },
        20000
      );
      const data = await res.json();
      if (!data || data.status !== 'ok') return;
      batches = Array.isArray(data.batches) ? data.batches : [];
      openTasks = Array.isArray(data.openTasks) ? data.openTasks : [];
      if (Array.isArray(data.masters) && data.masters.length > 0) {
        masters = data.masters.filter((m) => m && m.id && m.name);
      } else if (masters.length === 0) {
        masters = loadCachedMasters();
      }
      updateBanner();
      if (modalEl && modalEl.style.display === 'flex') renderModal();
    } catch (ignore) {}
  }

  function updateBanner() {
    if (!bannerEl) return;
    if (batches.length > 0) {
      bannerEl.style.display = 'flex';
      const totalItems = batches.reduce((acc, b) => acc + (b.fridgeItems ? b.fridgeItems.length : 0), 0);
      bannerEl.querySelector('#rr-banner-text').textContent =
        '🧾 レシート確認待ち（夫婦共有）：' + batches.length + '件（食材 ' + totalItems + '品）';
    } else {
      bannerEl.style.display = 'none';
    }
  }

  async function handleCommit(bIdx) {
    const b = batches[bIdx];
    if (!b || isBusy) return;
    isBusy = true;
    renderModal();
    try {
      const s = getSettings();
      const res = await fetchWithTimeout(s.apiUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'text/plain;charset=utf-8' },
        body: JSON.stringify({
          action: 'commitFridgeReview',
          passcode: s.passcode,
          batchId: b.batchId,
          fridgeItems: b.fridgeItems || [],
          matchedTasks: b.matchedTasks || []
        })
      }, 30000);
      const data = await res.json();
      if (!data || data.status !== 'ok') {
        throw new Error((data && data.message) || '反映に失敗しました');
      }
      batches.splice(bIdx, 1);
      updateBanner();
      isBusy = false;
      if (batches.length === 0) {
        modalEl.style.display = 'none';
      } else {
        renderModal();
      }
      // レシピ帳本体の同期ボタンがあれば最新在庫・ToDoを再取得
      const syncBtn = document.getElementById('syncBtn') || document.getElementById('refreshBtn');
      if (syncBtn) syncBtn.click();
    } catch (err) {
      alert('在庫反映エラー: ' + err.message);
      isBusy = false;
      renderModal();
    }
  }

  async function handleDiscard(bIdx) {
    const b = batches[bIdx];
    if (!b || isBusy) return;
    if (discardConfirmBatchId !== b.batchId) {
      discardConfirmBatchId = b.batchId;
      clearTimeout(discardConfirmTimer);
      discardConfirmTimer = setTimeout(() => {
        discardConfirmBatchId = '';
        renderModal();
      }, 4000);
      renderModal();
      return;
    }
    discardConfirmBatchId = '';
    clearTimeout(discardConfirmTimer);
    isBusy = true;
    renderModal();
    try {
      const s = getSettings();
      const res = await fetchWithTimeout(s.apiUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'text/plain;charset=utf-8' },
        body: JSON.stringify({
          action: 'discardFridgeReview',
          passcode: s.passcode,
          batchId: b.batchId
        })
      }, 25000);
      const data = await res.json().catch(() => ({ status: 'ok' }));
      if (data && data.status === 'error') {
        throw new Error(data.message || '破棄に失敗しました');
      }
      batches.splice(bIdx, 1);
      updateBanner();
      isBusy = false;
      if (batches.length === 0) modalEl.style.display = 'none';
      else renderModal();
    } catch (err) {
      alert('破棄エラー: ' + err.message);
      isBusy = false;
      renderModal();
    }
  }

  function renderModal() {
    if (!modalEl) return;
    const sheet = document.createElement('div');
    sheet.className = 'rr-sheet';
    sheet.innerHTML =
      '<div class="rr-head">' +
        '<div>' +
          '<h3>🧾 レシート確認待ち（在庫＆ToDo・夫婦共有）</h3>' +
          '<div class="rr-sub">食品・調味料と買い物ToDoだけ表示（家計簿金額は非表示）</div>' +
        '</div>' +
        '<button id="rr-close-btn" class="rr-close" type="button">✕</button>' +
      '</div>' +
      '<div id="rr-batches-wrap"></div>';

    modalEl.innerHTML = '';
    modalEl.appendChild(sheet);
    sheet.querySelector('#rr-close-btn').onclick = () => { modalEl.style.display = 'none'; };

    const wrap = sheet.querySelector('#rr-batches-wrap');
    if (batches.length === 0) {
      const emp = document.createElement('div');
      emp.className = 'rr-card';
      emp.style.cssText = 'text-align:center;color:#64748B;font-size:12px;font-weight:700;padding:18px;';
      emp.textContent = '確認待ちのレシートはありません';
      wrap.appendChild(emp);
      return;
    }

    batches.forEach((b, bIdx) => {
      const card = document.createElement('div');
      card.className = 'rr-card';
      const titleLine = (b.date ? b.date + ' ' : '') + ((b.stores && b.stores.length) ? b.stores.join('・') : 'レシート') + (b.uploadedBy ? '（' + b.uploadedBy + '登録）' : '');
      card.innerHTML =
        '<div style="font-size:13px;font-weight:900;margin-bottom:8px;word-break:break-word;">' + escapeHtml(titleLine) + '</div>' +
        '<div style="font-size:12px;font-weight:800;color:#065F46;">🥬 冷蔵庫在庫に追加する食材・調味料</div>' +
        '<div class="rr-fridge-list"></div>' +
        '<button type="button" class="rr-btn rr-btn-soft" data-add="fridge" style="width:100%;margin-top:8px;">＋ 食材を手動追加</button>' +
        '<div style="font-size:12px;font-weight:800;color:#1E40AF;margin-top:12px;">🛒 完了にする買い物ToDo</div>' +
        '<div class="rr-todo-list"></div>' +
        '<div class="rr-actions">' +
          '<button type="button" data-action="commit-batch" class="rr-btn rr-btn-success" style="flex:2;" ' + (isBusy ? 'disabled' : '') + '>✅ 在庫＆ToDoに反映する</button>' +
          '<button type="button" data-action="discard-batch" class="rr-btn rr-btn-danger" style="flex:1;' + (discardConfirmBatchId === b.batchId ? 'background:#DC2626;color:#fff;' : '') + '" ' + (isBusy ? 'disabled' : '') + '>' + (discardConfirmBatchId === b.batchId ? '⚠️ 本当に破棄？' : '🗑️ 破棄') + '</button>' +
        '</div>';

      const fWrap = card.querySelector('.rr-fridge-list');
      const items = Array.isArray(b.fridgeItems) ? b.fridgeItems : [];
      if (items.length === 0) {
        fWrap.innerHTML = '<div style="font-size:11px;color:#64748B;margin-top:4px;">抽出された食材なし</div>';
      } else {
        items.forEach((fi, fIdx) => {
          if (typeof fi.isNew !== 'boolean') {
            fi.isNew = !String(fi.existingId || '').trim();
          }
          const isLinked = !fi.isNew && Boolean(String(fi.existingId || '').trim());
          const allMasters = masters.length > 0 ? masters : loadCachedMasters();
          const linkedMaster = isLinked ? allMasters.find((m) => m.id === String(fi.existingId || '').trim()) : null;
          if (linkedMaster) {
            fi.name = linkedMaster.name;
            fi.category = linkedMaster.category;
          }
          const isEnabled = fi.enabled !== false;
          const row = document.createElement('div');
          row.className = 'rr-item-row ' + (isLinked ? 'is-existing' : 'is-new') + (isEnabled ? '' : ' disabled');
          const catOpts = Array.from(new Set(FRIDGE_CATEGORIES.concat(fi.category ? [fi.category] : []))).map((c) =>
            '<option value="' + escapeHtml(c) + '"' + (fi.category === c ? ' selected' : '') + '>' + escapeHtml(c) + '</option>'
          ).join('');
          const masterOpts = buildMasterOptionsHtml(isLinked ? fi.existingId : '', fi.name);
          const detailLine = isLinked
            ? '<div class="rr-row-line">' +
                '<div style="flex:1;font-size:11.5px;font-weight:700;color:#166534;">📦 ' + escapeHtml(fi.category || '野菜') + '「' + escapeHtml(fi.name || '') + '」を在庫ありに更新</div>' +
                '<input class="rr-input rr-qty-input" type="text" value="' + escapeHtml(fi.quantity || '1') + '" placeholder="数量" style="width:82px;flex:0 0 82px;" />' +
              '</div>'
            : '<div class="rr-row-line">' +
                '<input class="rr-input rr-name-input" type="text" value="' + escapeHtml(fi.name || '') + '" placeholder="新しいマスタ名" style="flex:1;" />' +
              '</div>' +
              '<div class="rr-row-line">' +
                '<select class="rr-select rr-cat-select" style="flex:1;">' + catOpts + '</select>' +
                '<input class="rr-input rr-qty-input" type="text" value="' + escapeHtml(fi.quantity || '1') + '" placeholder="数量" style="width:82px;flex:0 0 82px;" />' +
              '</div>';
          row.innerHTML =
            '<div class="rr-row-line" style="justify-content:space-between;">' +
              '<label class="rr-toggle-pill">' +
                '<input type="checkbox" ' + (isEnabled ? 'checked' : '') + ' style="width:15px;height:15px;margin:0;accent-color:#059669;" />' +
                '<span>' + (isEnabled ? '冷蔵庫に入れる' : '入れない') + '</span>' +
              '</label>' +
              '<div style="display:flex;align-items:center;gap:5px;">' +
                '<span class="rr-mode-badge ' + (isLinked ? 'existing' : 'new') + '">' + (isLinked ? '🔗 既存' : '✨ 新規') + '</span>' +
                '<button type="button" class="rr-btn rr-btn-danger" style="padding:4px 8px;flex-shrink:0;">✕</button>' +
              '</div>' +
            '</div>' +
            (fi.receiptText ? '<div style="font-size:10.5px;color:#64748B;font-weight:700;">🧾 レシート表記: ' + escapeHtml(fi.receiptText) + '</div>' : '') +
            '<select class="rr-select rr-master-select">' + masterOpts + '</select>' +
            detailLine;

          row.querySelector('input[type="checkbox"]').onchange = (e) => { fi.enabled = e.target.checked; renderModal(); };
          row.querySelector('.rr-master-select').onchange = (e) => {
            const val = String(e.target.value || '').trim();
            if (!val) {
              fi.existingId = '';
              fi.isNew = true;
            } else {
              fi.existingId = val;
              fi.isNew = false;
              const picked = allMasters.find((m) => m.id === val);
              if (picked) {
                fi.name = picked.name;
                fi.category = picked.category;
              }
            }
            renderModal();
          };
          const nmInp = row.querySelector('.rr-name-input');
          if (nmInp) nmInp.oninput = (e) => { fi.name = e.target.value; };
          const catSel = row.querySelector('.rr-cat-select');
          if (catSel) catSel.onchange = (e) => { fi.category = e.target.value; };
          const qtyInp = row.querySelector('.rr-qty-input');
          if (qtyInp) qtyInp.oninput = (e) => { fi.quantity = e.target.value; };
          row.querySelector('.rr-btn-danger').onclick = () => { items.splice(fIdx, 1); renderModal(); };
          fWrap.appendChild(row);
        });
      }

      card.querySelector('[data-add="fridge"]').onclick = () => {
        b.fridgeItems.push({ existingId: '', isNew: true, name: '', category: '野菜', quantity: '1', receiptText: '', enabled: true });
        renderModal();
      };

      const tWrap = card.querySelector('.rr-todo-list');
      if (!Array.isArray(b.matchedTasks)) b.matchedTasks = [];
      const matched = b.matchedTasks;
      const matchedIds = new Set(matched.map((m) => m.taskId));
      if (matched.length === 0) {
        tWrap.innerHTML = '<div style="font-size:11px;color:#64748B;margin-top:4px;">自動一致した未完了ToDoはありません</div>';
      } else {
        matched.forEach((mt) => {
          const lb = document.createElement('label');
          lb.className = 'rr-todo-item';
          lb.innerHTML =
            '<input type="checkbox" ' + (mt.checked !== false ? 'checked' : '') + ' style="width:18px;height:18px;flex-shrink:0;" />' +
            '<div style="font-size:12px;font-weight:800;word-break:break-word;">' + escapeHtml(mt.title) +
              (mt.matchedReceiptItem ? '<div style="font-size:10px;color:#059669;">一致: ' + escapeHtml(mt.matchedReceiptItem) + '</div>' : '') +
            '</div>';
          lb.querySelector('input').onchange = (e) => { mt.checked = e.target.checked; };
          tWrap.appendChild(lb);
        });
      }

      const otherOpen = openTasks.filter((t) => !matchedIds.has(t.id));
      if (otherOpen.length > 0) {
        const det = document.createElement('details');
        det.style.cssText = 'margin-top:8px;font-size:11px;color:#475569;';
        det.innerHTML = '<summary style="cursor:pointer;font-weight:800;color:#2563EB;">＋ その他の未完了買い物タスクも選ぶ (' + otherOpen.length + '件)</summary>';
        otherOpen.forEach((ot) => {
          const lb = document.createElement('label');
          lb.className = 'rr-todo-item';
          lb.innerHTML =
            '<input type="checkbox" style="width:18px;height:18px;flex-shrink:0;" />' +
            '<div style="font-size:12px;font-weight:700;word-break:break-word;">' + escapeHtml(ot.title) + '</div>';
          lb.querySelector('input').onchange = (e) => {
            if (e.target.checked) {
              b.matchedTasks.push({ taskId: ot.id, title: ot.title, matchedReceiptItem: '手動選択', checked: true });
              renderModal();
            }
          };
          det.appendChild(lb);
        });
        tWrap.appendChild(det);
      }

      card.querySelector('[data-action="commit-batch"]').onclick = () => handleCommit(bIdx);
      card.querySelector('[data-action="discard-batch"]').onclick = () => handleDiscard(bIdx);
      wrap.appendChild(card);
    });
  }

  function init() {
    injectStyles();
    bannerEl = document.createElement('div');
    bannerEl.id = 'rr-banner';
    bannerEl.innerHTML = '<span id="rr-banner-text"></span><button id="rr-banner-btn" type="button">確認する →</button>';
    bannerEl.onclick = () => {
      modalEl.style.display = 'flex';
      renderModal();
    };

    const mainEl = document.querySelector('main') || document.body;
    mainEl.insertBefore(bannerEl, mainEl.firstChild);

    modalEl = document.createElement('div');
    modalEl.id = 'rr-modal';
    document.body.appendChild(modalEl);

    fetchFridgeReviews();
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible') fetchFridgeReviews();
    });
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
