(function () {
  'use strict';
  if (window.self === window.top) return;

  // アプリ全体のパスワード1本化：あしあと経由時はペアカレの別合言葉モーダルを出さず自動認証
  try {
    if (!localStorage.getItem('futarical_shared_keyword_v1')) {
      localStorage.setItem('futarical_shared_keyword_v1', 'yutosaya');
    }
    localStorage.removeItem('futarical_pass_hash_v1');
  } catch (ignore) {}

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

    /* 2. 余白の最適化（親シェルが上部セーフエリア確保済みなのでiframe内の二重余白を除去・iPhone縦最適化） */
    header.pc-header-glass {
      padding-top: 3px !important;
      padding-left: 6px !important;
      padding-right: 6px !important;
    }
    header.pc-header-glass > div {
      padding-top: 2px !important;
      padding-bottom: 4px !important;
      padding-left: 4px !important;
      padding-right: 4px !important;
    }
    main > div {
      padding-left: 5px !important;
      padding-right: 5px !important;
      padding-top: 4px !important;
    }
    main .pb-20 {
      padding-bottom: 18px !important;
    }
    div.fixed.bottom-0.z-40.pc-dock-pill {
      padding-bottom: calc(20px + env(safe-area-inset-bottom, 0px)) !important;
    }

    /* iPhone・コンパクト縦画面：6週分カレンダーが1画面に綺麗に収まるよう縦幅を最適化 */
    html.is-ios header.pc-header-glass {
      padding-top: 2px !important;
    }
    html.is-ios header.pc-header-glass > div {
      padding-top: 1px !important;
      padding-bottom: 3px !important;
    }
    html.is-ios main > div {
      padding-top: 2px !important;
    }
    html.is-ios main .pb-20 {
      padding-bottom: 8px !important;
    }
    html.is-ios main [class*="min-h-[82px]"] {
      min-height: 58px !important;
    }
    html.is-ios main [class*="min-h-[105px]"] {
      min-height: 74px !important;
    }
    @media (max-height: 730px) {
      main [class*="min-h-[82px]"] {
        min-height: 58px !important;
      }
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

    /* 4. ヘッダー1段目右の3アイコン（🔍・☰・⋯）＋2段目のスリム3ボタンバー（絶対に右端はみ出しさせない） */
    header.pc-header-glass > div > div:first-child {
      min-width: 0 !important;
      gap: 4px !important;
      width: 100%;
    }
    #hubPcTopIcons {
      display: inline-flex;
      align-items: center;
      gap: 3px;
      flex-shrink: 0;
    }
    #hubPcQuickStrip {
      display: grid;
      grid-template-columns: repeat(3, minmax(0, 1fr));
      gap: 5px;
      width: 100%;
      margin-top: 4px !important;
    }
    html.is-ios #hubPcQuickStrip {
      margin-top: 3px !important;
      gap: 4px;
    }
    .hub-pc-pill-btn {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      gap: 3px;
      height: 26px;
      width: 100%;
      padding: 0 6px;
      border-radius: 999px;
      border: 1px solid #C7D2FE;
      background: #EEF2FF;
      color: #3730A3;
      font-size: 11px;
      font-weight: 800;
      cursor: pointer;
      white-space: nowrap;
      transition: transform 0.12s ease, background 0.15s ease;
    }
    html.is-ios .hub-pc-pill-btn {
      height: 24px;
      font-size: 10.5px;
    }
    .hub-pc-pill-btn.hub-pc-task-btn {
      border-color: #A7F3D0;
      background: #ECFDF5;
      color: #047857;
    }
    .hub-pc-pill-btn.hub-pc-shop-btn {
      border-color: #FED7AA;
      background: #FFF7ED;
      color: #C2410C;
    }
    .hub-pc-pill-btn:active {
      transform: scale(0.95);
    }
    .hub-pc-pill-btn.active {
      background: #4F46E5;
      border-color: #4F46E5;
      color: #FFFFFF;
    }
    .hub-pc-ico-btn {
      width: 26px;
      height: 26px;
      border-radius: 8px;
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
    html.is-ios .hub-pc-ico-btn {
      width: 25px;
      height: 25px;
    }
    .hub-pc-ico-btn:active {
      transform: scale(0.92);
    }
    .hub-pc-ico-btn svg {
      width: 14px;
      height: 14px;
    }
    @keyframes hubPcSpin {
      from { transform: rotate(0deg); }
      to { transform: rotate(360deg); }
    }
    .hub-pc-ico-btn.spinning svg {
      animation: hubPcSpin 0.65s linear;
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

    /* 6. ⛩️ 御朱印・参拝済みコンパクト表示（予定カードを圧迫しない1行スリム表示） */
    #hubPcGoshuinDayStrip {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 6px;
      width: 100%;
      margin: 0 0 6px;
      padding: 5px 9px;
      border-radius: 10px;
      border: 1px solid #FDE68A;
      background: #FFFBEB;
      color: #92400E;
      font-size: 11px;
      font-weight: 800;
      line-height: 1.3;
      cursor: pointer;
      text-align: left;
      transition: transform 0.12s ease, background 0.15s ease;
    }
    #hubPcGoshuinDayStrip:active {
      transform: scale(0.99);
      background: #FEF3C7;
    }
    .hub-pc-goshuin-strip-txt {
      min-width: 0;
      flex: 1 1 auto;
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }
    .hub-pc-goshuin-strip-chev {
      flex-shrink: 0;
      opacity: 0.7;
      font-size: 12px;
    }
    .hub-pc-goshuin-cell-dot {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      font-size: 9px;
      line-height: 1;
      flex-shrink: 0;
      margin-left: 1px;
      opacity: 0.9;
    }
  `;
  document.head.appendChild(style);

  function findBtnByTitleIncludes(substr) {
    const btns = document.querySelectorAll('button[title]');
    for (const b of btns) {
      if (b.closest('#hubPcTopIcons, #hubPcQuickStrip, #hubPcMoreMenu')) continue;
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
    addItem('🛒 買い物リスト（ふたり共有）', '', () => {
      window.parent.postMessage({ type: 'life-hub:open-home', homeSub: 'shopping' }, '*');
    });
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
      if (rightGroup && rightGroup.id !== 'hubPcTopIcons') {
        rightGroup.setAttribute('data-hub-hide', '1');
      }

      // 1段目右側：4つのスリムアイコン（🔄・🔍・☰・⋯、合計約112px → 320px端末でも見切れゼロ）
      let topIcons = document.getElementById('hubPcTopIcons');
      if (!topIcons) {
        topIcons = document.createElement('div');
        topIcons.id = 'hubPcTopIcons';

        // 今すぐ同期ボタン（自動更新に加えてワンタップ手動更新も可能）
        const syncQuickBtn = document.createElement('button');
        syncQuickBtn.type = 'button';
        syncQuickBtn.id = 'hubPcSyncBtn';
        syncQuickBtn.className = 'hub-pc-ico-btn';
        syncQuickBtn.title = '今すぐ同期（自動更新も有効）';
        syncQuickBtn.setAttribute('aria-label', '今すぐ同期');
        syncQuickBtn.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 12a9 9 0 1 1-2.64-6.36"/><polyline points="21 3 21 9 15 9"/></svg>';
        syncQuickBtn.addEventListener('click', () => {
          syncQuickBtn.classList.remove('spinning');
          void syncQuickBtn.offsetWidth;
          syncQuickBtn.classList.add('spinning');
          setTimeout(() => syncQuickBtn.classList.remove('spinning'), 700);
          const nativeSync = findBtnByTitleIncludes('クラウド同期');
          if (nativeSync) nativeSync.click();
          else window.postMessage({ type: 'hub:paircal-action', action: 'sync-now' }, '*');
        });

        // 検索ボタン
        const searchBtn = document.createElement('button');
        searchBtn.type = 'button';
        searchBtn.id = 'hubPcSearchBtn';
        searchBtn.className = 'hub-pc-ico-btn';
        searchBtn.title = '検索';
        searchBtn.setAttribute('aria-label', '予定を検索');
        searchBtn.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><circle cx="11" cy="11" r="8"/><line x1="21" y1="21" x2="16.65" y2="16.65"/></svg>';
        searchBtn.addEventListener('click', () => {
          const nativeSearch =
            findBtnByTitleIncludes('キーワード検索') ||
            document.querySelector('[data-hub-collapse-row="1"] button[aria-label="検索"]');
          if (nativeSearch && nativeSearch !== searchBtn) nativeSearch.click();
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

        topIcons.appendChild(syncQuickBtn);
        topIcons.appendChild(searchBtn);
        topIcons.appendChild(viewBtn);
        topIcons.appendChild(moreBtn);
        row1.appendChild(topIcons);
      }

      // 2段目スリムバー：🗓️シフト・✅タスク・🛒買い物を均等3列で配置（iPhone/Android両方で押しやすく見切れゼロ）
      let quickStrip = document.getElementById('hubPcQuickStrip');
      if (!quickStrip) {
        quickStrip = document.createElement('div');
        quickStrip.id = 'hubPcQuickStrip';

        const shiftBtn = document.createElement('button');
        shiftBtn.type = 'button';
        shiftBtn.id = 'hubPcShiftBtn';
        shiftBtn.className = 'hub-pc-pill-btn';
        shiftBtn.innerHTML = '<span>🗓️</span><span>シフト</span>';
        shiftBtn.addEventListener('click', () => {
          const nativeShift = findBtnByTitleIncludes('シフトスタンプ') || findDockButtons()[0];
          if (nativeShift) nativeShift.click();
          else {
            const closeShift = document.querySelector('.z-40.pc-dock-pill button[title*="閉じ"], .z-40.pc-dock-pill button');
            if (closeShift) closeShift.click();
          }
        });

        const taskQuickBtn = document.createElement('button');
        taskQuickBtn.type = 'button';
        taskQuickBtn.id = 'hubPcTaskBtn';
        taskQuickBtn.className = 'hub-pc-pill-btn hub-pc-task-btn';
        taskQuickBtn.title = 'タスク専用カレンダーを開く';
        taskQuickBtn.innerHTML = '<span>✅</span><span>タスク</span>';
        taskQuickBtn.addEventListener('click', () => {
          window.postMessage({ type: 'hub:paircal-action', action: 'open-tasks' }, '*');
        });

        const shopQuickBtn = document.createElement('button');
        shopQuickBtn.type = 'button';
        shopQuickBtn.id = 'hubPcShopBtn';
        shopQuickBtn.className = 'hub-pc-pill-btn hub-pc-shop-btn';
        shopQuickBtn.title = '買い物リストを開く';
        shopQuickBtn.innerHTML = '<span>🛒</span><span>買い物</span>';
        shopQuickBtn.addEventListener('click', () => {
          window.parent.postMessage({ type: 'life-hub:open-home', homeSub: 'shopping' }, '*');
        });

        quickStrip.appendChild(shiftBtn);
        quickStrip.appendChild(taskQuickBtn);
        quickStrip.appendChild(shopQuickBtn);
        row1.insertAdjacentElement('afterend', quickStrip);
      }
    }

    // Row 2（残業・休一致・💌予定・検索の行）を折りたたむ（ポップオーバー自体は表示可能に維持）
    const nativeRow2 = Array.from(inner.children).find((el) => el !== row1 && el.id !== 'hubPcQuickStrip' && el.classList && el.classList.contains('relative'));
    if (nativeRow2) {
      nativeRow2.setAttribute('data-hub-collapse-row', '1');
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
    if (shiftBtn) {
      const wasActive = shiftBtn.classList.contains('active');
      if (wasActive !== shiftPanelOpen) shiftBtn.classList.toggle('active', shiftPanelOpen);
    }

    const viewBtn = document.getElementById('hubPcViewBtn');
    if (viewBtn) {
      const isList = isListViewActive();
      const nextMode = isList ? 'list' : 'grid';
      // 状態が変わった時だけDOM更新（毎回innerHTMLを書き換えるとMutationObserver→rAFの60fps無限ループになるため）
      if (viewBtn.dataset.viewMode !== nextMode) {
        viewBtn.dataset.viewMode = nextMode;
        viewBtn.innerHTML = isList
          ? '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="3" width="7" height="7"/><rect x="14" y="3" width="7" height="7"/><rect x="14" y="14" width="7" height="7"/><rect x="3" y="14" width="7" height="7"/></svg>'
          : '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><line x1="8" y1="6" x2="21" y2="6"/><line x1="8" y1="12" x2="21" y2="12"/><line x1="8" y1="18" x2="21" y2="18"/><line x1="3" y1="6" x2="3.01" y2="6"/><line x1="3" y1="12" x2="3.01" y2="12"/><line x1="3" y1="18" x2="3.01" y2="18"/></svg>';
      }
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
      window.parent.postMessage({ type: 'life-hub:open-home', homeSub: 'shopping' }, '*');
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
    } else if (action === 'refresh-goshuin-badges') {
      void loadGoshuinVisitsByDate().then(() => syncGoshuinIndicators());
    }
  }

  // =========================================================
  // ⛩️ 御朱印DB（GoshuinAlbumDatabase）→ カレンダーへのコンパクト参拝表示
  // =========================================================
  let goshuinVisitsByDate = new Map();

  function normalizeJapaneseDigits(str) {
    return String(str || '').replace(/[０-９]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xFEE0));
  }

  function parseGoshuinDateYmd(rec) {
    const raw = normalizeJapaneseDigits((rec && rec.visitedDate) || '').trim();
    if (raw) {
      let m = raw.match(/(\d{4})\s*[-/年.]\s*(\d{1,2})\s*[-/月.]\s*(\d{1,2})/);
      if (m) {
        return `${m[1]}-${String(Number(m[2])).padStart(2, '0')}-${String(Number(m[3])).padStart(2, '0')}`;
      }
      m = raw.match(/令和\s*(元|\d{1,2})\s*年\s*(\d{1,2})\s*月\s*(\d{1,2})/);
      if (m) {
        const y = 2018 + (m[1] === '元' ? 1 : Number(m[1]));
        return `${y}-${String(Number(m[2])).padStart(2, '0')}-${String(Number(m[3])).padStart(2, '0')}`;
      }
      m = raw.match(/平成\s*(元|\d{1,2})\s*年\s*(\d{1,2})\s*月\s*(\d{1,2})/);
      if (m) {
        const y = 1988 + (m[1] === '元' ? 1 : Number(m[1]));
        return `${y}-${String(Number(m[2])).padStart(2, '0')}-${String(Number(m[3])).padStart(2, '0')}`;
      }
    }
    const iso = String((rec && rec.visitedAt) || '').trim();
    if (/^\d{4}-\d{2}-\d{2}/.test(iso)) return iso.slice(0, 10);
    return '';
  }

  async function loadGoshuinVisitsByDate() {
    if (typeof indexedDB === 'undefined') return goshuinVisitsByDate;
    try {
      if (typeof indexedDB.databases === 'function') {
        const dbs = await indexedDB.databases();
        if (Array.isArray(dbs) && !dbs.some((d) => d && d.name === 'GoshuinAlbumDatabase')) {
          goshuinVisitsByDate = new Map();
          return goshuinVisitsByDate;
        }
      }
      const db = await new Promise((resolve) => {
        try {
          const req = indexedDB.open('GoshuinAlbumDatabase');
          req.onerror = () => resolve(null);
          req.onsuccess = () => resolve(req.result);
        } catch (ignore) {
          resolve(null);
        }
      });
      if (!db) return goshuinVisitsByDate;
      try {
        if (!db.objectStoreNames.contains('visits')) return goshuinVisitsByDate;
        const visits = await new Promise((resolve) => {
          try {
            const tx = db.transaction('visits', 'readonly');
            const req = tx.objectStore('visits').getAll();
            req.onsuccess = () => resolve(Array.isArray(req.result) ? req.result : []);
            req.onerror = () => resolve([]);
          } catch (ignore) {
            resolve([]);
          }
        });
        const map = new Map();
        visits.forEach((v) => {
          if (!v || !v.visited) return;
          const ymd = parseGoshuinDateYmd(v);
          if (!ymd) return;
          const name = String(v.name || '').trim() || '社寺';
          if (!map.has(ymd)) map.set(ymd, []);
          const arr = map.get(ymd);
          if (!arr.includes(name)) arr.push(name);
        });
        goshuinVisitsByDate = map;
      } finally {
        try { db.close(); } catch (ignore) {}
      }
    } catch (ignore) {}
    return goshuinVisitsByDate;
  }

  function readHeaderYearMonth() {
    const header = document.querySelector('header.pc-header-glass');
    if (!header) return null;
    const text = header.textContent || '';
    const m = text.match(/(20\d{2})\s*年\s*(\d{1,2})\s*月/);
    if (!m) return null;
    return { year: Number(m[1]), month: Number(m[2]) };
  }

  function syncGoshuinIndicators() {
    const ym = readHeaderYearMonth();
    if (!ym) return;

    // 1. 月間マス目の日付横に小さな「⛩️」マークをさりげなく表示
    const cells = document.querySelectorAll('main div.group.relative.flex.flex-col');
    cells.forEach((cell) => {
      const isOtherMonth = cell.classList.contains('opacity-40');
      const topRow = cell.firstElementChild;
      if (!topRow) return;
      const dayWrap = topRow.firstElementChild;
      const dayNumEl = dayWrap && dayWrap.firstElementChild;
      const dayNum = dayNumEl ? parseInt((dayNumEl.textContent || '').trim(), 10) : NaN;
      const ymd = (!isOtherMonth && dayNum >= 1 && dayNum <= 31)
        ? `${ym.year}-${String(ym.month).padStart(2, '0')}-${String(dayNum).padStart(2, '0')}`
        : '';
      const visitedNames = ymd ? goshuinVisitsByDate.get(ymd) : null;
      const hasVisit = Boolean(visitedNames && visitedNames.length > 0);
      const existingDot = topRow.querySelector('.hub-pc-goshuin-cell-dot');
      if (hasVisit) {
        const titleTxt = `参拝済：${visitedNames.join('・')}`;
        if (!existingDot) {
          const dot = document.createElement('span');
          dot.className = 'hub-pc-goshuin-cell-dot';
          dot.textContent = '⛩️';
          dot.title = titleTxt;
          if (dayWrap) dayWrap.appendChild(dot);
        } else if (existingDot.title !== titleTxt) {
          existingDot.title = titleTxt;
        }
      } else if (existingDot) {
        existingDot.remove();
      }
    });

    // 2. 選択中の日のシフト行直下に「1行コンパクトな参拝済チップ」を表示（参拝がない日は非表示）
    let selBadge = null;
    const spans = document.querySelectorAll('main span');
    for (const sp of spans) {
      if ((sp.textContent || '').trim() === '選択中') {
        selBadge = sp;
        break;
      }
    }
    const existingStrip = document.getElementById('hubPcGoshuinDayStrip');
    if (!selBadge || !selBadge.parentElement) {
      if (existingStrip) existingStrip.remove();
      return;
    }

    const headerRow = selBadge.parentElement.parentElement;
    const dateSpan = selBadge.nextElementSibling;
    const dateMatch = dateSpan ? (dateSpan.textContent || '').match(/(\d{1,2})\s*月\s*(\d{1,2})\s*日/) : null;
    if (!headerRow || !dateMatch) {
      if (existingStrip) existingStrip.remove();
      return;
    }

    const selMonth = Number(dateMatch[1]);
    const selDay = Number(dateMatch[2]);
    let selYear = ym.year;
    if (ym.month === 1 && selMonth === 12) selYear -= 1;
    else if (ym.month === 12 && selMonth === 1) selYear += 1;
    const selYmd = `${selYear}-${String(selMonth).padStart(2, '0')}-${String(selDay).padStart(2, '0')}`;
    const names = goshuinVisitsByDate.get(selYmd);

    if (!names || names.length === 0) {
      if (existingStrip) existingStrip.remove();
      return;
    }

    const labelText = names.length > 1
      ? `⛩️ 参拝済（${names.length}社寺）：${names.join('・')}`
      : `⛩️ 参拝済：${names[0]}`;

    const shiftRow = headerRow.nextElementSibling;
    const anchor = (shiftRow && shiftRow.id !== 'hubPcGoshuinDayStrip' && shiftRow.className && String(shiftRow.className).includes('grid-cols-2'))
      ? shiftRow
      : headerRow;

    if (existingStrip && existingStrip.dataset.goshuinSig === `${selYmd}|${labelText}` && anchor.nextElementSibling === existingStrip) {
      return;
    }

    const strip = existingStrip || document.createElement('button');
    strip.type = 'button';
    strip.id = 'hubPcGoshuinDayStrip';
    strip.dataset.goshuinSig = `${selYmd}|${labelText}`;
    strip.innerHTML = '';
    const txtSpan = document.createElement('span');
    txtSpan.className = 'hub-pc-goshuin-strip-txt';
    txtSpan.textContent = labelText;
    const chevSpan = document.createElement('span');
    chevSpan.className = 'hub-pc-goshuin-strip-chev';
    chevSpan.textContent = '›';
    strip.appendChild(txtSpan);
    strip.appendChild(chevSpan);
    if (!strip.dataset.boundClick) {
      strip.dataset.boundClick = '1';
      strip.addEventListener('click', (ev) => {
        ev.stopPropagation();
        window.parent.postMessage({ type: 'life-hub:open-goshuin' }, window.location.origin);
      });
    }
    anchor.insertAdjacentElement('afterend', strip);
  }

  window.addEventListener('message', (ev) => {
    if (ev.origin && ev.origin !== window.location.origin) return;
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
      observer.disconnect();
      try {
        const ok = applyCompactHeader();
        syncGoshuinIndicators();
        if (ok && !readySent) {
          readySent = true;
          window.parent.postMessage({ type: 'life-hub:paircal-ready' }, '*');
        }
      } finally {
        const root = document.getElementById('root') || document.body;
        if (root) observer.observe(root, { childList: true, subtree: true });
      }
    });
  });

  function startBridge() {
    const root = document.getElementById('root') || document.body;
    observer.observe(root, { childList: true, subtree: true });
    void loadGoshuinVisitsByDate().then(() => {
      observer.disconnect();
      try { syncGoshuinIndicators(); } finally {
        if (root) observer.observe(root, { childList: true, subtree: true });
      }
    });
    if (applyCompactHeader() && !readySent) {
      readySent = true;
      window.parent.postMessage({ type: 'life-hub:paircal-ready' }, '*');
    }
    // データ変更の可能性がある操作（ボタン・チェックボックス・フォーム送信）時のみデバウンス通知
    document.addEventListener('click', (ev) => {
      const t = ev && ev.target;
      if (!t || !t.closest || !t.closest('button, input, [role="checkbox"], [role="switch"]')) return;
      clearTimeout(notifyTimer);
      notifyTimer = setTimeout(() => {
        window.parent.postMessage({ type: 'life-hub:paircal-updated' }, '*');
      }, 350);
    }, true);
    document.addEventListener('submit', () => {
      clearTimeout(notifyTimer);
      notifyTimer = setTimeout(() => {
        window.parent.postMessage({ type: 'life-hub:paircal-updated' }, '*');
      }, 350);
    }, true);
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', startBridge);
  } else {
    startBridge();
  }
})();
