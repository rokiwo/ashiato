(function () {
  'use strict';
  if (window.self === window.top) return;

  // 親ハブから指定された端末モード（auto / ios / android）を反映
  (function applyEmbedOsClass() {
    try {
      const qOs = new URLSearchParams(window.location.search).get('os');
      const lsOs = localStorage.getItem('ashiato_device_os_pref_v1') || 'auto';
      const pref = (qOs === 'ios' || qOs === 'android') ? qOs : lsOs;
      const ua = navigator.userAgent || '';
      const autoIos = /iPhone|iPad|iPod/i.test(ua) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
      const isIos = pref === 'ios' ? true : pref === 'android' ? false : autoIos;
      document.documentElement.classList.toggle('is-ios', isIos);
      document.documentElement.classList.toggle('is-android', !isIos);
    } catch (ignore) {}
  })();

  // Hub統合スタイルを注入（二重ボトムバー解消・横スクロール完全防止・ヘッダー2段化・6週目フル表示）
  const style = document.createElement('style');
  style.id = 'hub-paircal-embed-style';
  style.textContent = `
    /* 0. 横空白・横スクロールを100%封鎖 */
    html, body, #root, header.pc-header-glass, main {
      max-width: 100% !important;
      overflow-x: clip !important;
      overscroll-behavior-x: none !important;
    }

    /* 1. ペアカレ下部の4ボタン浮遊ドックを画面外へ隠す（クリックAPIは維持） */
    nav.fixed.z-30 {
      position: fixed !important;
      left: -9999px !important;
      top: -9999px !important;
      width: 1px !important;
      height: 1px !important;
      opacity: 0 !important;
      pointer-events: none !important;
      overflow: hidden !important;
    }

    /* 2. 余白の最適化（きわきわ感の解消＆6週目フル表示＆シフト展開時のFAB干渉防止） */
    header.pc-header-glass {
      padding-top: 8px !important;
      padding-left: 6px !important;
      padding-right: 6px !important;
    }
    main > div {
      padding-left: 6px !important;
      padding-right: 6px !important;
      padding-top: 6px !important;
    }
    main .pb-20 {
      padding-bottom: 26px !important;
    }
    div.fixed.bottom-0.z-40.pc-dock-pill {
      padding-bottom: calc(28px + env(safe-area-inset-bottom, 0px)) !important;
    }

    /* 3. 非表示化した単独アプリ系ボタン・2段目・凡例行 */
    [data-hub-hide="1"] {
      display: none !important;
    }
    [data-hub-collapse-row="1"] {
      margin: 0 !important;
      padding: 0 !important;
      height: 0 !important;
      overflow: visible !important;
    }
    [data-hub-collapse-row="1"] > div:first-child {
      display: none !important;
    }

    /* 4. ヘッダー右側の統合コンパクトツールバー（狭いスマホでも絶対に横はみ出しさせない） */
    header.pc-header-glass > div > div:first-child {
      min-width: 0 !important;
      gap: 4px !important;
    }
    #hubPcToolbar {
      display: inline-flex;
      align-items: center;
      gap: 4px;
      flex-shrink: 0;
      max-width: 100%;
    }
    .hub-pc-pill-btn {
      display: inline-flex;
      align-items: center;
      gap: 2px;
      height: 28px;
      padding: 0 7px;
      border-radius: 999px;
      border: 1px solid #C7D2FE;
      background: #EEF2FF;
      color: #3730A3;
      font-size: 10.5px;
      font-weight: 800;
      cursor: pointer;
      white-space: nowrap;
      transition: transform 0.12s ease, background 0.15s ease;
    }
    .hub-pc-pill-btn.hub-pc-task-btn {
      border-color: #A7F3D0;
      background: #ECFDF5;
      color: #047857;
    }
    .hub-pc-pill-btn:active {
      transform: scale(0.94);
    }
    .hub-pc-pill-btn.active {
      background: #4F46E5;
      border-color: #4F46E5;
      color: #FFFFFF;
    }
    .hub-pc-ico-btn {
      width: 28px;
      height: 28px;
      border-radius: 9px;
      border: 1px solid #E2E8F0;
      background: #FFFFFF;
      color: #334155;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      cursor: pointer;
      padding: 0;
      flex-shrink: 0;
      box-shadow: 0 1px 2px rgba(15, 23, 42, 0.04);
    }
    @media (max-width: 365px) {
      .hub-pc-pill-btn {
        padding: 0 6px;
        font-size: 10px;
      }
      .hub-pc-ico-btn {
        width: 26px;
        height: 26px;
      }
    }
    .hub-pc-ico-btn:active {
      transform: scale(0.92);
    }
    .hub-pc-ico-btn svg {
      width: 16px;
      height: 16px;
    }

    /* 5. ⋯ 補助メニューポップオーバー（#root外に配置） */
    #hubPcMoreBackdrop {
      position: fixed;
      inset: 0;
      z-index: 9998;
      background: rgba(15, 23, 42, 0.25);
    }
    #hubPcMoreMenu {
      position: fixed;
      top: calc(48px + env(safe-area-inset-top, 0px));
      right: 10px;
      z-index: 9999;
      width: 240px;
      max-width: calc(100vw - 20px);
      background: #FFFFFF;
      border: 1px solid #E2E8F0;
      border-radius: 18px;
      padding: 6px;
      box-shadow: 0 14px 36px rgba(15, 23, 42, 0.18);
      display: flex;
      flex-direction: column;
      gap: 2px;
      font-family: -apple-system, BlinkMacSystemFont, "Hiragino Sans", sans-serif;
    }
    .hub-pc-menu-item {
      width: 100%;
      border: none;
      background: transparent;
      color: #1E293B;
      font-size: 12.5px;
      font-weight: 800;
      padding: 9px 10px;
      border-radius: 11px;
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
      text-align: left;
      cursor: pointer;
    }
    .hub-pc-menu-item:active {
      background: #F1F5F9;
    }
    .hub-pc-menu-badge {
      font-size: 10.5px;
      font-weight: 900;
      padding: 2px 7px;
      border-radius: 999px;
      background: #F1F5F9;
      color: #475569;
    }
    .hub-pc-menu-sep {
      height: 1px;
      background: #F1F5F9;
      margin: 3px 6px;
    }
  `;
  document.head.appendChild(style);

  function findBtnByTitleIncludes(substr) {
    const btns = document.querySelectorAll('button[title]');
    for (const b of btns) {
      if ((b.getAttribute('title') || '').includes(substr)) return b;
    }
    return null;
  }

  function findDockButtons() {
    const nav = document.querySelector('nav.fixed.z-30');
    if (!nav) return [];
    return Array.from(nav.querySelectorAll('button'));
  }

  function findViewToggleButtons() {
    const btns = Array.from(document.querySelectorAll('main button'));
    let gridBtn = null;
    let listBtn = null;
    for (const b of btns) {
      const txt = (b.textContent || '').trim();
      if (txt.includes('マス目')) gridBtn = b;
      else if (txt.includes('リスト')) listBtn = b;
    }
    return { gridBtn, listBtn };
  }

  function isListViewActive() {
    const { listBtn } = findViewToggleButtons();
    return !!(listBtn && listBtn.className.includes('bg-white'));
  }

  function closeMoreMenu() {
    const bg = document.getElementById('hubPcMoreBackdrop');
    const menu = document.getElementById('hubPcMoreMenu');
    if (bg) bg.remove();
    if (menu) menu.remove();
  }

  function openMoreMenu() {
    closeMoreMenu();

    const otBtn = findBtnByTitleIncludes('今月の残業時間');
    const holBtn = findBtnByTitleIncludes('ふたり共通のお休み日');
    const partnerEvBtn = findBtnByTitleIncludes('が打った予定・シフトを確認');
    const photoBtn = findBtnByTitleIncludes('写真(画像)として保存');
    const syncBtn = findBtnByTitleIncludes('クラウド同期');
    const themeBtn = findBtnByTitleIncludes('テーマカラーを着せ替え');
    const settingsBtn = findBtnByTitleIncludes('設定・クラウド同期・iCal連携');
    const partnerBtns = Array.from(document.querySelectorAll('header button[title*="タップで選択"]'));
    const dockBtns = findDockButtons();
    const taskBtn = dockBtns[2] || findBtnByTitleIncludes('タスク専用カレンダー');
    const shopBtn = dockBtns[3] || null;

    const otLabel = otBtn ? (otBtn.textContent || '').replace(/\s+/g, ' ').trim() : '残業集計';
    const holLabel = holBtn ? (holBtn.textContent || '').replace(/\s+/g, ' ').trim() : '休一致';
    const pevLabel = partnerEvBtn ? (partnerEvBtn.textContent || '').replace(/\s+/g, ' ').trim() : '相手の予定';

    const bg = document.createElement('div');
    bg.id = 'hubPcMoreBackdrop';
    bg.addEventListener('click', closeMoreMenu);

    const menu = document.createElement('div');
    menu.id = 'hubPcMoreMenu';

    const addItem = (label, badge, onClick) => {
      const item = document.createElement('button');
      item.type = 'button';
      item.className = 'hub-pc-menu-item';
      item.innerHTML = `<span>${label}</span>${badge ? `<span class="hub-pc-menu-badge">${badge}</span>` : ''}`;
      item.addEventListener('click', () => {
        closeMoreMenu();
        onClick();
      });
      menu.appendChild(item);
    };
    const addSep = () => {
      const sep = document.createElement('div');
      sep.className = 'hub-pc-menu-sep';
      menu.appendChild(sep);
    };

    if (otBtn) addItem('⏱ ' + otLabel, '', () => otBtn.click());
    if (holBtn) addItem('✨ ' + holLabel, '', () => holBtn.click());
    if (partnerEvBtn) addItem(pevLabel, '', () => partnerEvBtn.click());
    if (partnerBtns.length >= 2) {
      const activeIdx = partnerBtns.findIndex((b) => !b.className.includes('opacity-60'));
      const nextBtn = partnerBtns[activeIdx === 0 ? 1 : 0];
      const nextTitle = (nextBtn.getAttribute('title') || '').replace('現在:', '').replace('（タップで選択）', '').trim();
      addItem('👤 入力者を切替', nextTitle || '切替', () => nextBtn.click());
    }
    addSep();
    if (photoBtn) addItem('📷 シフト表を画像保存', '', () => photoBtn.click());
    if (taskBtn) addItem('✅ タスク専用カレンダー', '', () => taskBtn.click());
    if (shopBtn) addItem('🛒 ペアカレ買い物リスト', '', () => shopBtn.click());
    addSep();
    if (syncBtn) addItem('🔄 今すぐ同期', '', () => syncBtn.click());
    if (themeBtn) addItem('🎨 カレンダー着せ替え', '', () => themeBtn.click());
    if (settingsBtn) addItem('⚙️ ペアカレ本体設定', '', () => settingsBtn.click());
    addItem('⚙️ アプリ統合設定を開く', '', () => {
      window.parent.postMessage({ type: 'life-hub:open-settings' }, '*');
    });

    document.body.appendChild(bg);
    document.body.appendChild(menu);
  }

  function applyCompactHeader() {
    const header = document.querySelector('header.pc-header-glass');
    if (!header) return false;
    const inner = header.firstElementChild;
    if (!inner || inner.children.length < 2) return false;

    const row1 = inner.children[0];
    const row2 = inner.children[1];

    // Row 1 右側の単独アプリ系ボタンを非表示化（クリックAPI用にDOMは残す）
    if (row1 && row1.children.length >= 2) {
      const rightGroup = row1.children[1];
      if (rightGroup && rightGroup.id !== 'hubPcToolbar') {
        rightGroup.setAttribute('data-hub-hide', '1');
      }

      // 統合コンパクトツールバーを注入
      let bar = document.getElementById('hubPcToolbar');
      if (!bar) {
        bar = document.createElement('div');
        bar.id = 'hubPcToolbar';

        // シフトボタン
        const shiftBtn = document.createElement('button');
        shiftBtn.type = 'button';
        shiftBtn.id = 'hubPcShiftBtn';
        shiftBtn.className = 'hub-pc-pill-btn';
        shiftBtn.innerHTML = '<span>🗓️</span><span>シフト</span>';
        shiftBtn.addEventListener('click', () => {
          const nativeShift = findBtnByTitleIncludes('シフトスタンプ') || findDockButtons()[0];
          if (nativeShift) nativeShift.click();
          else {
            // シフトパネルが開いている場合は閉じるボタンを探す
            const closeShift = document.querySelector('.z-40.pc-dock-pill button[title*="閉じ"], .z-40.pc-dock-pill button');
            if (closeShift) closeShift.click();
          }
        });

        // ✅ タスクカレンダー直通ボタン（ペアカレ上部から1タップでアクセス）
        const taskQuickBtn = document.createElement('button');
        taskQuickBtn.type = 'button';
        taskQuickBtn.id = 'hubPcTaskBtn';
        taskQuickBtn.className = 'hub-pc-pill-btn hub-pc-task-btn';
        taskQuickBtn.title = 'タスク専用カレンダーを開く';
        taskQuickBtn.innerHTML = '<span>✅</span><span>タスク</span>';
        taskQuickBtn.addEventListener('click', () => {
          window.postMessage({ type: 'hub:paircal-action', action: 'open-tasks' }, '*');
        });

        // 検索ボタン
        const searchBtn = document.createElement('button');
        searchBtn.type = 'button';
        searchBtn.className = 'hub-pc-ico-btn';
        searchBtn.title = '検索';
        searchBtn.setAttribute('aria-label', '検索');
        searchBtn.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><circle cx="11" cy="11" r="8"/><line x1="21" y1="21" x2="16.65" y2="16.65"/></svg>';
        searchBtn.addEventListener('click', () => {
          const nativeSearch = document.querySelector('button[aria-label="検索"]') || findBtnByTitleIncludes('キーワード検索');
          if (nativeSearch) nativeSearch.click();
        });

        // マス目/リスト切替ボタン
        const viewBtn = document.createElement('button');
        viewBtn.type = 'button';
        viewBtn.id = 'hubPcViewBtn';
        viewBtn.className = 'hub-pc-ico-btn';
        viewBtn.title = 'マス目 / リスト切替';
        viewBtn.setAttribute('aria-label', '表示切替');
        viewBtn.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><line x1="8" y1="6" x2="21" y2="6"/><line x1="8" y1="12" x2="21" y2="12"/><line x1="8" y1="18" x2="21" y2="18"/><line x1="3" y1="6" x2="3.01" y2="6"/><line x1="3" y1="12" x2="3.01" y2="12"/><line x1="3" y1="18" x2="3.01" y2="18"/></svg>';
        viewBtn.addEventListener('click', () => {
          const { gridBtn, listBtn } = findViewToggleButtons();
          if (isListViewActive()) {
            if (gridBtn) gridBtn.click();
          } else {
            if (listBtn) listBtn.click();
          }
          setTimeout(syncToolbarState, 60);
        });

        // ⋯ 補助メニューボタン
        const moreBtn = document.createElement('button');
        moreBtn.type = 'button';
        moreBtn.className = 'hub-pc-ico-btn';
        moreBtn.title = 'その他メニュー';
        moreBtn.setAttribute('aria-label', 'その他メニュー');
        moreBtn.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="1.2"/><circle cx="19" cy="12" r="1.2"/><circle cx="5" cy="12" r="1.2"/></svg>';
        moreBtn.addEventListener('click', (e) => {
          e.stopPropagation();
          if (document.getElementById('hubPcMoreMenu')) closeMoreMenu();
          else openMoreMenu();
        });

        bar.appendChild(shiftBtn);
        bar.appendChild(taskQuickBtn);
        bar.appendChild(searchBtn);
        bar.appendChild(viewBtn);
        bar.appendChild(moreBtn);
        row1.appendChild(bar);
      }
    }

    // Row 2（残業・休一致・💌予定・検索の行）を折りたたむ（ポップオーバー自体は表示可能に維持）
    if (row2 && row2.classList.contains('relative')) {
      row2.setAttribute('data-hub-collapse-row', '1');
    }

    // Main内の「左:ゆうと 右:さや | マス目 リスト」凡例行を非表示化
    const { gridBtn } = findViewToggleButtons();
    if (gridBtn) {
      const legendRow = gridBtn.parentElement && gridBtn.parentElement.parentElement;
      if (legendRow && legendRow.className.includes('justify-between')) {
        legendRow.setAttribute('data-hub-hide', '1');
      }
    }

    syncToolbarState();
    return true;
  }

  function syncToolbarState() {
    const shiftBtn = document.getElementById('hubPcShiftBtn');
    const shiftPanelOpen = !!document.querySelector('.z-40.pc-dock-pill');
    if (shiftBtn) shiftBtn.classList.toggle('active', shiftPanelOpen);

    const viewBtn = document.getElementById('hubPcViewBtn');
    if (viewBtn) {
      const isList = isListViewActive();
      viewBtn.innerHTML = isList
        ? '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="3" width="7" height="7"/><rect x="14" y="3" width="7" height="7"/><rect x="14" y="14" width="7" height="7"/><rect x="3" y="14" width="7" height="7"/></svg>'
        : '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><line x1="8" y1="6" x2="21" y2="6"/><line x1="8" y1="12" x2="21" y2="12"/><line x1="8" y1="18" x2="21" y2="18"/><line x1="3" y1="6" x2="3.01" y2="6"/><line x1="3" y1="12" x2="3.01" y2="12"/><line x1="3" y1="18" x2="3.01" y2="18"/></svg>';
    }
  }

  function executeHubAction(action) {
    closeMoreMenu();
    const dockBtns = findDockButtons();
    if (action === 'add-event') {
      const btn = dockBtns[1] || findBtnByTitleIncludes('の予定・詳細を開く');
      if (btn) btn.click();
    } else if (action === 'open-shift') {
      const btn = dockBtns[0] || findBtnByTitleIncludes('シフトスタンプ');
      if (btn) btn.click();
    } else if (action === 'open-tasks') {
      const btn = dockBtns[2] || findBtnByTitleIncludes('タスク専用カレンダー');
      if (btn) btn.click();
    } else if (action === 'reload-store' || action === 'sync-now') {
      // App.tsx 側の高速リスナーが直接処理するため何もしない
    } else if (action === 'open-shopping') {
      const btn = dockBtns[3];
      if (btn) btn.click();
    } else if (action === 'open-settings') {
      const btn = findBtnByTitleIncludes('設定・クラウド同期・iCal連携');
      if (btn) btn.click();
    } else if (action === 'open-theme') {
      const btn = findBtnByTitleIncludes('テーマカラーを着せ替え');
      if (btn) btn.click();
    } else if (action === 'open-photo') {
      const btn = findBtnByTitleIncludes('写真(画像)として保存');
      if (btn) btn.click();
    } else if (action === 'trigger-sync') {
      const btn = findBtnByTitleIncludes('クラウド同期');
      if (btn) btn.click();
    }
  }

  window.addEventListener('message', (ev) => {
    const msg = ev && ev.data;
    if (!msg || msg.type !== 'hub:paircal-action') return;
    executeHubAction(msg.action);
  });

  // Reactマウント監視＆親へready通知・更新通知
  let readySent = false;
  let rafQueued = false;
  let notifyTimer = null;

  const observer = new MutationObserver(() => {
    if (rafQueued) return;
    rafQueued = true;
    requestAnimationFrame(() => {
      rafQueued = false;
      const ok = applyCompactHeader();
      if (ok && !readySent) {
        readySent = true;
        window.parent.postMessage({ type: 'life-hub:paircal-ready' }, '*');
      }
    });
  });

  function startBridge() {
    const root = document.getElementById('root') || document.body;
    observer.observe(root, { childList: true, subtree: true });
    if (applyCompactHeader() && !readySent) {
      readySent = true;
      window.parent.postMessage({ type: 'life-hub:paircal-ready' }, '*');
    }
    // ユーザー操作後にホームの予定・タスクを再描画（250ms高速反映）
    document.addEventListener('click', () => {
      clearTimeout(notifyTimer);
      notifyTimer = setTimeout(() => {
        window.parent.postMessage({ type: 'life-hub:paircal-updated' }, '*');
      }, 250);
    }, true);
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', startBridge);
  } else {
    startBridge();
  }
})();
