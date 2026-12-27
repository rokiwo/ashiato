/**
 * 🐾 あしあと（Ashiato）個人Googleドライブ自動バックアップ ＆ 月別家計簿スプレッドシート GAS（v8.3.2）
 *
 * 【このGAS1つで自動作成される3つのファイル（自分のGoogleドライブ専用・相手からは非公開）】
 * 1. 🔁 引き継ぎ・完全復元用JSON（ashiato_personal_latest.json ＋ 過去14日分の巻き戻しポイント）
 *    → 機種変更やデータ消失時に、家計簿と個人設定をワンタップで完全復元できます。
 * 2. 📊 月別家計簿スプレッドシート（フォルダ「月別家計簿」内に 202612_あしあと家計簿 / 202701_あしあと家計簿 のように月別生成）
 *    → 1つのシートに溜め込まず月毎に分割するため、何年使っても重くなりません！
 *    → 変更があった月だけ自動更新（過去月は開かないため超高速）。
 *    → 各シートに「日別明細」「月間サマリー」を自動整理（クレカ引落やチャージの振替は「除外」表記で二重計上防止）。
 * 3. 📝 Gemini家計相談レポート（Googleドキュメント：あしあと_家計相談レポート）
 *    → スマホのGeminiアプリから @Google ドライブ でそのまま読み込み、API料金0円で家計アドバイスを受けられます！
 *
 * 【かんたんセットアップ手順（約1分・ゆうと／さや各自のGoogleアカウントで作成）】
 * 1. https://script.google.com/ を開き「新しいプロジェクト」を作成（名前例：あしあと個人バックアップ）
 * 2. このコードをすべて貼り付けて保存（Ctrl+S / ⌘+S）
 * 3. 上部の関数選択で「setupAndCheckAuth」を選び「▶ 実行」→ Drive / スプレッドシート / ドキュメントの権限を承認
 * 4. 右上の「デプロイ」＞「新しいデプロイ」（更新時は「デプロイを管理」＞✏️＞新バージョン）
 *    - 種類の選択（⚙️）：「ウェブアプリ」
 *    - 次のユーザーとして実行：「自分」
 *    - アクセスできるユーザー：「全員」
 * 5. 発行された「ウェブアプリURL（https://script.google.com/macros/s/.../exec）」をコピーし、
 *    あしあとの「⚙️ 設定 ＞ ☁️ 個人Googleドライブ自動バックアップ」のURL欄に貼り付けて保存！
 */

var DEFAULT_BACKUP_FOLDER_NAME = 'あしあと_個人バックアップ';
var DEFAULT_FOLDER_ID_YUTO = '1l1kov-KzHVYi4r7evDNh0a69HmktgWx3';
var DEFAULT_FOLDER_ID_SAYA = '1a-_MO0lcIpRZAF1TBmKK7N8PtR78xkfN';
var DEFAULT_FOLDER_ID_FULL_APP = '1UlyQ_Oi1fjs6-FzZ4Tfwh9i0JtkJnETY';
var MONTHLY_SHEETS_SUBFOLDER_NAME = '月別家計簿';
var LATEST_BACKUP_FILENAME = 'ashiato_personal_latest.json';
var GEMINI_REPORT_DOC_NAME = 'あしあと_家計相談レポート';
var DAILY_PREFIX = 'ashiato_personal_';
var MAX_DAILY_SNAPSHOTS = 14;
var MAX_MONTHLY_SHEETS_PER_RUN = 6;
var PROP_MONTH_HASHES_KEY = 'ASHIATO_SYNCED_MONTH_HASHES_V2';
var PROP_GEMINI_DOC_ID_KEY = 'ASHIATO_GEMINI_REPORT_DOC_ID_V1';

/**
 * 初回権限承認＆動作確認用（GASエディタ上部の「▶ 実行」はこの関数を実行してください）
 * DriveApp / SpreadsheetApp / DocumentApp の3つの権限をまとめて承認します。
 */
function setupAndCheckAuth() {
  var folder = resolveBackupFolder_(DEFAULT_BACKUP_FOLDER_NAME, '');
  var monthlyFolder = getOrCreateSubfolder_(folder, MONTHLY_SHEETS_SUBFOLDER_NAME);
  var reportDoc = getOrCreateGeminiReportDoc_(folder);
  // SpreadsheetApp権限もこのタイミングで確実に確認
  var _unusedSs = SpreadsheetApp;
  var files = listBackupFilesInFolder_(folder);
  Logger.log('Googleドライブ接続OK! フォルダ名: ' + folder.getName());
  Logger.log('フォルダURL: ' + folder.getUrl());
  Logger.log('月別家計簿フォルダURL: ' + monthlyFolder.getUrl());
  Logger.log('Gemini相談レポートURL: ' + reportDoc.getUrl());
  Logger.log('現在のバックアップ件数: ' + files.length);
  return {
    ok: true,
    version: 'v8.3.2',
    folderName: folder.getName(),
    folderId: folder.getId(),
    folderUrl: folder.getUrl(),
    monthlyFolderUrl: monthlyFolder.getUrl(),
    reportDocUrl: reportDoc.getUrl(),
    fileCount: files.length
  };
}

function doGet(e) {
  try {
    var params = (e && e.parameter) ? e.parameter : {};
    var folder = resolveBackupFolder_(params.folderName || '', params.folderId || '');
    var files = listBackupFilesInFolder_(folder);
    var latest = null;
    for (var i = 0; i < files.length; i++) {
      if (files[i].isLatest) {
        latest = files[i];
        break;
      }
    }
    return jsonResponse_({
      ok: true,
      app: 'Ashiato-Personal-Drive-Backup',
      version: 'v8.3.2',
      folderName: folder.getName(),
      folderId: folder.getId(),
      folderUrl: folder.getUrl(),
      latestUpdatedAt: latest ? latest.updatedAt : null,
      snapshotCount: files.length,
      message: 'あしあと個人Googleドライブ自動バックアップ＆月別家計簿GASが正常に稼働しています🐾'
    });
  } catch (err) {
    return jsonResponse_({
      ok: false,
      error: String(err && err.message ? err.message : err)
    });
  }
}

function doPost(e) {
  var lock = LockService.getScriptLock();
  var locked = false;
  try {
    var raw = (e && e.postData && e.postData.contents) ? e.postData.contents : '{}';
    var body = JSON.parse(raw);
    if (!body || typeof body !== 'object') body = {};
    var action = String(body.action || 'ping');
    var reqOwner = String(body.owner || (body.payload && body.payload.owner) || 'yuto').toLowerCase() === 'saya' ? 'saya' : 'yuto';
    var folderTarget = String(body.folderTarget || body.folderId || body.folderName || '').trim();
    var parsedFolder = parseFolderTarget_(folderTarget, reqOwner);

    if (action === 'ping' || action === 'listBackups') {
      var folderInfo = resolveBackupFolder_(parsedFolder.folderName, parsedFolder.folderId);
      var list = listBackupFilesInFolder_(folderInfo);
      return jsonResponse_({
        ok: true,
        action: action,
        version: 'v8.3.2',
        folderName: folderInfo.getName(),
        folderId: folderInfo.getId(),
        folderUrl: folderInfo.getUrl(),
        files: list
      });
    }

    if (action === 'loadBackup') {
      var loadFolder = resolveBackupFolder_(parsedFolder.folderName, parsedFolder.folderId);
      var allowedFiles = listBackupFilesInFolder_(loadFolder);
      var targetFileId = String(body.fileId || '').trim();
      var targetFile = null;
      if (targetFileId) {
        var foundAllowed = false;
        for (var ai = 0; ai < allowedFiles.length; ai++) {
          if (allowedFiles[ai].fileId === targetFileId) { foundAllowed = true; break; }
        }
        if (!foundAllowed) {
          return jsonResponse_({ ok: false, error: '指定されたファイルはバックアップフォルダ内に見つかりません。' });
        }
        targetFile = DriveApp.getFileById(targetFileId);
        if (targetFile && targetFile.isTrashed()) {
          targetFile = null;
        }
      } else {
        targetFile = findFileByExactName_(loadFolder, LATEST_BACKUP_FILENAME);
        if (!targetFile && allowedFiles.length > 0) {
          targetFile = DriveApp.getFileById(allowedFiles[0].fileId);
        }
      }
      if (!targetFile) {
        return jsonResponse_({
          ok: true,
          found: false,
          folderName: loadFolder.getName(),
          folderUrl: loadFolder.getUrl(),
          payload: null
        });
      }
      var contentStr = targetFile.getBlob().getDataAsString('UTF-8');
      var parsedPayload = JSON.parse(contentStr);
      return jsonResponse_({
        ok: true,
        found: true,
        fileId: targetFile.getId(),
        fileName: targetFile.getName(),
        updatedAt: targetFile.getLastUpdated().toISOString(),
        folderName: loadFolder.getName(),
        folderUrl: loadFolder.getUrl(),
        payload: parsedPayload
      });
    }

    if (action === 'saveFullAppBackup') {
      locked = lock.tryLock(15000);
      if (!locked) {
        return jsonResponse_({ ok: false, error: '別のバックアップ処理が実行中です。数秒後にお試しください。' });
      }
      var fullP = body.payload;
      if (!fullP || typeof fullP !== 'object') {
        return jsonResponse_({ ok: false, error: '全体バックアップJSONが空です。' });
      }
      var fullNow = new Date();
      var fullJst = Utilities.formatDate(fullNow, 'Asia/Tokyo', 'yyyy-MM-dd');
      var fullFolderSpec = parseFolderTarget_(String(body.fullAppFolderTarget || DEFAULT_FOLDER_ID_FULL_APP), reqOwner);
      var fullFolder = resolveBackupFolder_(fullFolderSpec.folderName, fullFolderSpec.folderId || DEFAULT_FOLDER_ID_FULL_APP);
      var fullJson = JSON.stringify(fullP, null, 2);
      var latestFullName = 'ashiato_full_latest_' + reqOwner + '.json';
      var dailyFullName = (body.filename && /^ashiato_backup_[a-z]+_\d{4}-\d{2}-\d{2}\.json$/.test(body.filename))
        ? body.filename
        : ('ashiato_backup_' + reqOwner + '_' + fullJst + '.json');
      upsertJsonFile_(fullFolder, latestFullName, fullJson);
      upsertJsonFile_(fullFolder, dailyFullName, fullJson);
      return jsonResponse_({
        ok: true,
        savedAt: fullNow.toISOString(),
        fullBackup: { folderName: fullFolder.getName(), folderId: fullFolder.getId(), folderUrl: fullFolder.getUrl(), latestName: latestFullName, dailyName: dailyFullName }
      });
    }

    if (action === 'saveBackup') {
      locked = lock.tryLock(15000);
      if (!locked) {
        return jsonResponse_({ ok: false, error: '別のバックアップ処理が実行中です。数秒後にお試しください。' });
      }
      var payload = body.payload;
      if (!payload || typeof payload !== 'object') {
        return jsonResponse_({ ok: false, error: 'バックアップデータが空です。' });
      }
      var saveFolder = resolveBackupFolder_(parsedFolder.folderName, parsedFolder.folderId);
      var incomingTxCount = countTransactions_(payload);
      var incomingAccCount = countAccounts_(payload);
      var forceOverwrite = Boolean(body.forceOverwrite);

      // 安全ガード：既存バックアップに明細があるのに、空データ（0件）で上書きしてしまう事故を完全防止
      var existingLatest = findFileByExactName_(saveFolder, LATEST_BACKUP_FILENAME);
      if (existingLatest && incomingTxCount === 0 && !forceOverwrite) {
        try {
          var prevObj = JSON.parse(existingLatest.getBlob().getDataAsString('UTF-8'));
          var prevTxCount = countTransactions_(prevObj);
          if (prevTxCount > 0) {
            return jsonResponse_({
              ok: true,
              skippedEmptyOverwrite: true,
              existingTxCount: prevTxCount,
              folderName: saveFolder.getName(),
              folderUrl: saveFolder.getUrl(),
              message: '既存のバックアップ（明細' + prevTxCount + '件）を保護するため、0件データでの上書きをスキップしました。'
            });
          }
        } catch (ignore) {}
      }

      var now = new Date();
      var savedAtIso = now.toISOString();
      var jstDateStr = Utilities.formatDate(now, 'Asia/Tokyo', 'yyyy-MM-dd');
      payload.savedAt = savedAtIso;
      payload.backupSummary = {
        owner: String(payload.owner || ''),
        txCount: incomingTxCount,
        accountCount: incomingAccCount,
        savedAt: savedAtIso
      };

      // ① 引き継ぎ・完全復元用 JSON（最新 ＋ 日付別スナップショット最大14日分）
      var jsonStr = JSON.stringify(payload);
      upsertJsonFile_(saveFolder, LATEST_BACKUP_FILENAME, jsonStr);

      var dailyFilename = DAILY_PREFIX + jstDateStr + '.json';
      upsertJsonFile_(saveFolder, dailyFilename, jsonStr);
      pruneOldDailySnapshots_(saveFolder, MAX_DAILY_SNAPSHOTS);

      // ② 月別家計簿スプレッドシート（202612_あしあと家計簿 等、変更があった月だけ超高速更新！）
      // ③ Gemini家計相談レポート（Googleドキュメント：あしあと_家計相談レポート）
      var updatedMonths = [];
      var reportUpdated = false;
      var exportWarning = '';
      if (payload.kakeiboStore && typeof payload.kakeiboStore === 'object') {
        try {
          updatedMonths = syncMonthlySpreadsheets_(saveFolder, payload, jstDateStr);
        } catch (sheetErr) {
          exportWarning = '月別スプシ更新スキップ: ' + String(sheetErr && sheetErr.message ? sheetErr.message : sheetErr);
        }
        try {
          updateGeminiFinanceReportDoc_(saveFolder, payload, jstDateStr);
          reportUpdated = true;
        } catch (docErr) {
          var dMsg = 'Geminiレポート更新スキップ: ' + String(docErr && docErr.message ? docErr.message : docErr);
          exportWarning = exportWarning ? (exportWarning + ' / ' + dMsg) : dMsg;
        }
      }

      var fullBackupInfo = null;
      if (body.fullAppPayload && typeof body.fullAppPayload === 'object') {
        try {
          var fSpec = parseFolderTarget_(String(body.fullAppFolderTarget || DEFAULT_FOLDER_ID_FULL_APP), reqOwner);
          var fDir = resolveBackupFolder_(fSpec.folderName, fSpec.folderId || DEFAULT_FOLDER_ID_FULL_APP);
          var fStr = JSON.stringify(body.fullAppPayload, null, 2);
          upsertJsonFile_(fDir, 'ashiato_full_latest_' + reqOwner + '.json', fStr);
          upsertJsonFile_(fDir, 'ashiato_backup_' + reqOwner + '_' + jstDateStr + '.json', fStr);
          fullBackupInfo = { folderName: fDir.getName(), folderId: fDir.getId(), folderUrl: fDir.getUrl() };
        } catch (fErr) {
          var fm = '全体JSON保存スキップ: ' + String(fErr && fErr.message ? fErr.message : fErr);
          exportWarning = exportWarning ? (exportWarning + ' / ' + fm) : fm;
        }
      }

      var afterList = listBackupFilesInFolder_(saveFolder);
      return jsonResponse_({
        ok: true,
        version: 'v8.4.4',
        savedAt: savedAtIso,
        snapshotDate: jstDateStr,
        txCount: incomingTxCount,
        accountCount: incomingAccCount,
        updatedMonths: updatedMonths,
        reportUpdated: reportUpdated,
        exportWarning: exportWarning || null,
        fullBackup: fullBackupInfo,
        folderName: saveFolder.getName(),
        folderId: saveFolder.getId(),
        folderUrl: saveFolder.getUrl(),
        snapshotCount: afterList.length
      });
    }

    return jsonResponse_({ ok: false, error: '未対応のアクションです: ' + action });
  } catch (err) {
    return jsonResponse_({
      ok: false,
      error: String(err && err.message ? err.message : err)
    });
  } finally {
    if (locked) {
      try { lock.releaseLock(); } catch (ignore) {}
    }
  }
}

// =========================================================================
// ② 月別家計簿スプレッドシート自動分割（例：202701_あしあと家計簿）
//    - 変更があった月だけを更新し、過去月のスプレッドシートは開かないため何年使っても高速！
// =========================================================================

function syncMonthlySpreadsheets_(rootFolder, payload, jstDateStr) {
  var kStore = payload.kakeiboStore || {};
  var kSettings = payload.kakeiboSettings || {};
  var txs = Array.isArray(kStore.transactions) ? kStore.transactions : [];
  var accounts = Array.isArray(kStore.accounts) ? kStore.accounts : [];
  var fixedCosts = Array.isArray(kStore.recurringRules)
    ? kStore.recurringRules.filter(function (r) { return r && r.isActive !== false; })
    : (Array.isArray(kStore.fixedCosts) ? kStore.fixedCosts : []);
  var accMap = buildAccountMap_(accounts);

  // 月（YYYYMM）ごとに明細をグルーピング
  var byMonth = {};
  var currentYm = String(jstDateStr || '').slice(0, 7).replace('-', '');
  if (/^\d{6}$/.test(currentYm)) {
    byMonth[currentYm] = [];
  }
  for (var i = 0; i < txs.length; i++) {
    var tx = txs[i];
    if (!tx || !tx.date) continue;
    var ym = String(tx.date).slice(0, 7).replace('-', '');
    if (!/^\d{6}$/.test(ym)) continue;
    if (!byMonth[ym]) byMonth[ym] = [];
    byMonth[ym].push(tx);
  }

  var monthKeys = Object.keys(byMonth).sort().reverse(); // 新しい月から優先処理
  if (monthKeys.length === 0) return [];

  var props = PropertiesService.getScriptProperties();
  var propKey = PROP_MONTH_HASHES_KEY + '_' + rootFolder.getId();
  var prevHashes = {};
  try {
    var rawH = props.getProperty(propKey);
    if (rawH) prevHashes = JSON.parse(rawH) || {};
  } catch (ignore) {}

  var monthlyFolder = getOrCreateSubfolder_(rootFolder, MONTHLY_SHEETS_SUBFOLDER_NAME);
  var updatedMonths = [];
  var budgetVal = Number(kSettings.monthlyBudget) || 0;

  for (var m = 0; m < monthKeys.length; m++) {
    if (updatedMonths.length >= MAX_MONTHLY_SHEETS_PER_RUN) break;
    var ymKey = monthKeys[m];
    var list = byMonth[ymKey];
    var mHash = computeMonthHash_(list, ymKey === currentYm ? budgetVal : 0, ymKey === currentYm ? accounts : []);
    if (prevHashes[ymKey] === mHash) {
      continue; // 変更なし → 過去スプレッドシートを開かず即スキップ！
    }

    var sheetTitle = ymKey + '_あしあと家計簿';
    var ss = getOrCreateMonthlySpreadsheet_(monthlyFolder, sheetTitle);
    writeMonthlySpreadsheetContent_(ss, ymKey, list, accMap, accounts, fixedCosts, budgetVal, kStore.aggregationStartDate || '');

    prevHashes[ymKey] = mHash;
    updatedMonths.push(ymKey);
  }

  if (updatedMonths.length > 0) {
    try {
      props.setProperty(propKey, JSON.stringify(prevHashes));
    } catch (ignore) {}
  }
  return updatedMonths;
}

function computeMonthHash_(txList, budgetVal, accounts) {
  var totalAmt = 0;
  var latestStamp = '';
  var sumLen = 0;
  for (var i = 0; i < txList.length; i++) {
    var t = txList[i];
    totalAmt += Number(t.amount) || 0;
    var st = String(t.updatedAt || t.createdAt || t.date || '') + '|' + String(t.category || '') + '|' + String(t.description || '');
    sumLen += st.length;
    if (st > latestStamp) latestStamp = st;
  }
  var accSig = '';
  for (var j = 0; j < accounts.length; j++) {
    accSig += String(accounts[j].name || '') + ':' + (Number(accounts[j].balance) || 0) + ',';
  }
  return txList.length + '|' + totalAmt + '|' + sumLen + '|' + latestStamp + '|' + budgetVal + '|' + accSig;
}

function getOrCreateMonthlySpreadsheet_(monthlyFolder, title) {
  var it = monthlyFolder.getFilesByName(title);
  while (it.hasNext()) {
    var f = it.next();
    if (!f.isTrashed() && f.getMimeType() === MimeType.GOOGLE_SHEETS) {
      return SpreadsheetApp.openById(f.getId());
    }
  }
  var ss = SpreadsheetApp.create(title);
  var file = DriveApp.getFileById(ss.getId());
  file.moveTo(monthlyFolder);
  return ss;
}

function writeMonthlySpreadsheetContent_(ss, ymKey, txList, accMap, accounts, fixedCosts, budgetVal, aggregationStartDate) {
  var startDateStr = String(aggregationStartDate || '').slice(0, 10);
  var sorted = txList.slice().sort(function (a, b) {
    var da = String(a.date || '');
    var db = String(b.date || '');
    if (da !== db) return da < db ? -1 : 1;
    var ca = String(a.createdAt || '');
    var cb = String(b.createdAt || '');
    return ca < cb ? -1 : (ca > cb ? 1 : 0);
  });

  // --- シート1: 日別明細 ---
  var detailSheet = ss.getSheetByName('日別明細');
  if (!detailSheet) {
    detailSheet = ss.getSheets()[0];
    detailSheet.setName('日別明細');
  }
  detailSheet.clearContents();

  var detailRows = [[
    '日付', '曜日', '区分', '大項目', '小項目', '金額(円)', '支払元・口座', '移動先口座', 'メモ・内容', '集計対象'
  ]];

  var totalIncome = 0;
  var totalExpense = 0;
  var variableExpense = 0;
  var fixedExpense = 0;
  var catTotals = {};
  var accSpendTotals = {};

  for (var i = 0; i < sorted.length; i++) {
    var t = sorted[i];
    var amt = Number(t.amount) || 0;
    var typeLabel = t.type === 'income' ? '収入' : (t.type === 'transfer' ? '振替・引落' : '支出');
    var isPreStart = Boolean(startDateStr && String(t.date || '').slice(0, 10) < startDateStr);
    var isExcluded = (t.type === 'transfer' || t.reserveAllocation === true || t.excludeFromBudget === true || isPreStart);
    var countFlag = t.type === 'transfer'
      ? '除外(振替/引落)'
      : (t.reserveAllocation === true
        ? '除外(積立枠)'
        : (t.excludeFromBudget === true
          ? '除外(集計外)'
          : (isPreStart ? '除外(開始前)' : '集計対象')));
    var fromName = accMap[t.fromAccountId] || (t.fromAccountId || '');
    var toName = accMap[t.toAccountId] || (t.toAccountId || '');
    var catName = String(t.category || (t.type === 'transfer' ? '振替・資金移動' : '未分類'));
    var subName = String(t.subCategory || '');
    var memo = String(t.description || t.memo || '');

    detailRows.push([
      String(t.date || ''),
      getWeekdayJa_(t.date),
      typeLabel,
      catName,
      subName,
      amt,
      fromName,
      toName,
      memo,
      countFlag
    ]);

    if (!isExcluded) {
      if (t.type === 'income') {
        totalIncome += amt;
      } else {
        totalExpense += amt;
        if (t.source === 'recurring' || t.recurringRuleId || t.isFixed || t.source === 'fixed') {
          fixedExpense += amt;
        } else {
          variableExpense += amt;
        }
        catTotals[catName] = (catTotals[catName] || 0) + amt;
        var payKey = fromName || '未指定';
        accSpendTotals[payKey] = (accSpendTotals[payKey] || 0) + amt;
      }
    }
  }

  detailSheet.getRange(1, 1, detailRows.length, detailRows[0].length).setValues(detailRows);
  detailSheet.setFrozenRows(1);

  // --- シート2: 月間サマリー ---
  var summarySheet = ss.getSheetByName('月間サマリー') || ss.insertSheet('月間サマリー');
  summarySheet.clearContents();

  var ymLabel = ymKey.slice(0, 4) + '年' + Number(ymKey.slice(4, 6)) + '月';
  var summaryRows = [
    ['項目', '金額・値', '補足'],
    ['対象月', ymLabel, '自動同期（あしあと v8.3.2）'],
    ['収入合計', totalIncome, '振替を除く収入'],
    ['支出合計', totalExpense, 'カード引落・チャージ振替は二重計上防止のため除外'],
    ['うち変動費', variableExpense, budgetVal > 0 ? ('予算 ' + budgetVal + '円 / 残 ' + (budgetVal - variableExpense) + '円') : '予算未設定'],
    ['うち固定費', fixedExpense, ''],
    ['月間収支（収入-支出）', totalIncome - totalExpense, ''],
    ['', '', ''],
    ['【費目別 支出内訳】', '金額(円)', '構成比']
  ];

  var catKeys = Object.keys(catTotals).sort(function (a, b) { return catTotals[b] - catTotals[a]; });
  for (var c = 0; c < catKeys.length; c++) {
    var ck = catKeys[c];
    var cv = catTotals[ck];
    var pct = totalExpense > 0 ? Math.round((cv / totalExpense) * 1000) / 10 + '%' : '0%';
    summaryRows.push([ck, cv, pct]);
  }

  summaryRows.push(['', '', '']);
  summaryRows.push(['【支払元別 支出合計】', '金額(円)', '']);
  var payKeys = Object.keys(accSpendTotals).sort(function (a, b) { return accSpendTotals[b] - accSpendTotals[a]; });
  for (var p = 0; p < payKeys.length; p++) {
    summaryRows.push([payKeys[p], accSpendTotals[payKeys[p]], '']);
  }

  summaryRows.push(['', '', '']);
  summaryRows.push(['【口座・資産 残高（最新時点）】', '残高(円)', '種別']);
  for (var a = 0; a < accounts.length; a++) {
    var acc = accounts[a];
    if (!acc) continue;
    summaryRows.push([String(acc.name || ''), Number(acc.balance) || 0, formatAccountTypeJa_(acc.type)]);
  }

  if (fixedCosts.length > 0) {
    summaryRows.push(['', '', '']);
    summaryRows.push(['【登録済みの固定費】', '月額(円)', '計上日・支払元']);
    for (var fc = 0; fc < fixedCosts.length; fc++) {
      var fItem = fixedCosts[fc];
      if (!fItem) continue;
      summaryRows.push([
        String(fItem.name || fItem.title || fItem.category || '固定費'),
        Number(fItem.amount) || 0,
        '毎月' + (fItem.dayOfMonth || fItem.day || 1) + '日 / ' + (accMap[fItem.fromAccountId || fItem.accountId] || '')
      ]);
    }
  }

  summarySheet.getRange(1, 1, summaryRows.length, 3).setValues(summaryRows);
  summarySheet.setFrozenRows(1);
}

// =========================================================================
// ③ Gemini家計相談レポート（Googleドキュメント：あしあと_家計相談レポート）
//    - スマホのGeminiアプリから @Google ドライブ で一瞬で読める形式に自動更新！
// =========================================================================

function getOrCreateGeminiReportDoc_(rootFolder, ownerName) {
  var props = PropertiesService.getScriptProperties();
  var docPropKey = PROP_GEMINI_DOC_ID_KEY + '_' + rootFolder.getId();
  var docTitle = ownerName ? (GEMINI_REPORT_DOC_NAME + '（' + ownerName + '）') : GEMINI_REPORT_DOC_NAME;
  var savedId = props.getProperty(docPropKey);
  if (savedId) {
    try {
      var fById = DriveApp.getFileById(savedId);
      if (fById && !fById.isTrashed()) {
        if (ownerName && fById.getName() !== docTitle) {
          try { fById.setName(docTitle); } catch (ignore) {}
        }
        return DocumentApp.openById(savedId);
      }
    } catch (ignore) {}
  }
  var searchNames = [docTitle, GEMINI_REPORT_DOC_NAME];
  for (var si = 0; si < searchNames.length; si++) {
    var it = rootFolder.getFilesByName(searchNames[si]);
    while (it.hasNext()) {
      var f = it.next();
      if (!f.isTrashed() && f.getMimeType() === MimeType.GOOGLE_DOCS) {
        if (ownerName && f.getName() !== docTitle) {
          try { f.setName(docTitle); } catch (ignore) {}
        }
        try { props.setProperty(docPropKey, f.getId()); } catch (ignore) {}
        return DocumentApp.openById(f.getId());
      }
    }
  }
  var doc = DocumentApp.create(docTitle);
  var docFile = DriveApp.getFileById(doc.getId());
  docFile.moveTo(rootFolder);
  try { props.setProperty(docPropKey, doc.getId()); } catch (ignore) {}
  return doc;
}

function updateGeminiFinanceReportDoc_(rootFolder, payload, jstDateStr) {
  var kStore = payload.kakeiboStore || {};
  var kSettings = payload.kakeiboSettings || {};
  var txs = Array.isArray(kStore.transactions) ? kStore.transactions : [];
  var accounts = Array.isArray(kStore.accounts) ? kStore.accounts : [];
  var fixedCosts = Array.isArray(kStore.recurringRules)
    ? kStore.recurringRules.filter(function (r) { return r && r.isActive !== false; })
    : (Array.isArray(kStore.fixedCosts) ? kStore.fixedCosts : []);
  var accMap = buildAccountMap_(accounts);

  var ownerName = payload.owner === 'saya' ? 'さや' : 'ゆうと';
  var curYm = String(jstDateStr || '').slice(0, 7); // YYYY-MM
  var budgetVal = Number(kSettings.monthlyBudget) || 0;
  var startDateStr = String(kStore.aggregationStartDate || '').slice(0, 10);

  // 月別集計
  var monthStats = {};
  var curMonthCats = {};
  var curMonthPaySources = {};
  var recentDaily = [];

  var cutoffMs = Date.now() - 45 * 86400000;

  for (var i = 0; i < txs.length; i++) {
    var t = txs[i];
    if (!t || !t.date) continue;
    var ym = String(t.date).slice(0, 7);
    var amt = Number(t.amount) || 0;
    var isPreStart = Boolean(startDateStr && String(t.date).slice(0, 10) < startDateStr);
    var isExcluded = (t.type === 'transfer' || t.reserveAllocation === true || t.excludeFromBudget === true || isPreStart);

    if (!monthStats[ym]) {
      monthStats[ym] = { income: 0, expense: 0, variable: 0, fixed: 0, cats: {} };
    }
    if (!isExcluded) {
      if (t.type === 'income') {
        monthStats[ym].income += amt;
      } else {
        monthStats[ym].expense += amt;
        if (t.source === 'recurring' || t.recurringRuleId || t.isFixed || t.source === 'fixed') {
          monthStats[ym].fixed += amt;
        } else {
          monthStats[ym].variable += amt;
        }
        var cName = String(t.category || '未分類');
        monthStats[ym].cats[cName] = (monthStats[ym].cats[cName] || 0) + amt;
        if (ym === curYm) {
          curMonthCats[cName] = (curMonthCats[cName] || 0) + amt;
          var pName = accMap[t.fromAccountId] || '未指定';
          curMonthPaySources[pName] = (curMonthPaySources[pName] || 0) + amt;
        }
      }
    }

    var dMs = Date.parse(String(t.date) + 'T00:00:00+09:00') || 0;
    if (dMs >= cutoffMs) {
      recentDaily.push(t);
    }
  }

  recentDaily.sort(function (a, b) {
    return String(a.date) < String(b.date) ? 1 : (String(a.date) > String(b.date) ? -1 : 0);
  });

  var curStat = monthStats[curYm] || { income: 0, expense: 0, variable: 0, fixed: 0, cats: {} };
  var lines = [];
  lines.push('【あしあと 家計相談レポート（' + ownerName + '専用・自動更新）】');
  lines.push('最終更新: ' + jstDateStr + ' / 全明細数: ' + txs.length + '件');
  lines.push('※クレジットカードの「カード引落」や電子マネーへの「チャージ（振替）」は二重計上防止のため支出集計から除外済みです。');
  lines.push('※過去の各月の全明細は同フォルダ内の「月別家計簿 / YYYYMM_あしあと家計簿」スプレッドシートに保存されています。');
  lines.push('');

  // 1. 今月の状況
  lines.push('■ 1. 今月（' + curYm + '）のサマリー');
  lines.push('- 収入合計: ' + formatYen_(curStat.income));
  lines.push('- 支出合計: ' + formatYen_(curStat.expense) + '（変動費 ' + formatYen_(curStat.variable) + ' / 固定費 ' + formatYen_(curStat.fixed) + '）');
  if (budgetVal > 0) {
    var rem = budgetVal - curStat.variable;
    lines.push('- 変動費予算: ' + formatYen_(budgetVal) + ' → 残り ' + formatYen_(rem) + (rem < 0 ? '（予算オーバー）' : ''));
  }
  lines.push('- 今月収支: ' + formatYen_(curStat.income - curStat.expense));
  lines.push('');

  // 2. 今月の費目別支出
  lines.push('■ 2. 今月（' + curYm + '）の費目別支出');
  var cKeys = Object.keys(curMonthCats).sort(function (a, b) { return curMonthCats[b] - curMonthCats[a]; });
  if (cKeys.length === 0) {
    lines.push('- まだ支出明細がありません');
  } else {
    for (var ci = 0; ci < cKeys.length; ci++) {
      var ck = cKeys[ci];
      var pct = curStat.expense > 0 ? Math.round((curMonthCats[ck] / curStat.expense) * 100) : 0;
      lines.push('- ' + ck + ': ' + formatYen_(curMonthCats[ck]) + '（' + pct + '%）');
    }
  }
  lines.push('');

  // 3. 今月の支払元別支出
  lines.push('■ 3. 今月の支払元別支出（PayPay・クレカ・現金等）');
  var pKeys = Object.keys(curMonthPaySources).sort(function (a, b) { return curMonthPaySources[b] - curMonthPaySources[a]; });
  for (var pi = 0; pi < pKeys.length; pi++) {
    lines.push('- ' + pKeys[pi] + ': ' + formatYen_(curMonthPaySources[pKeys[pi]]));
  }
  lines.push('');

  // 4. 過去6ヶ月の推移
  lines.push('■ 4. 過去6ヶ月の月別推移');
  var ymSorted = Object.keys(monthStats).sort().reverse().slice(0, 6);
  for (var yi = 0; yi < ymSorted.length; yi++) {
    var yk = ymSorted[yi];
    var st = monthStats[yk];
    lines.push('- ' + yk + ': 収入 ' + formatYen_(st.income) + ' / 支出 ' + formatYen_(st.expense) + '（変動 ' + formatYen_(st.variable) + '・固定 ' + formatYen_(st.fixed) + '） / 収支 ' + formatYen_(st.income - st.expense));
  }
  lines.push('');

  // 5. 現在の口座・資産残高
  lines.push('■ 5. 現在の口座・資産残高');
  var liquidTotal = 0;
  for (var ai = 0; ai < accounts.length; ai++) {
    var ac = accounts[ai];
    if (!ac) continue;
    var bal = Number(ac.balance) || 0;
    if (ac.type === 'bank' || ac.type === 'cash' || ac.type === 'emoney' || ac.type === 'savings') {
      liquidTotal += bal;
    }
    lines.push('- ' + ac.name + '（' + formatAccountTypeJa_(ac.type) + '）: ' + formatYen_(bal));
  }
  lines.push('- 現金・銀行・電子マネー合計: ' + formatYen_(liquidTotal));
  lines.push('');

  // 6. 登録固定費
  if (fixedCosts.length > 0) {
    lines.push('■ 6. 毎月の固定費設定');
    for (var fi = 0; fi < fixedCosts.length; fi++) {
      var fc = fixedCosts[fi];
      if (!fc) continue;
      lines.push('- ' + (fc.name || fc.title || fc.category || '固定費') + ': ' + formatYen_(Number(fc.amount) || 0) + '（毎月' + (fc.dayOfMonth || fc.day || 1) + '日 / ' + (accMap[fc.fromAccountId || fc.accountId] || '') + '）');
    }
    lines.push('');
  }

  // 7. 直近45日間の日別明細（最大150件）
  lines.push('■ 7. 直近45日間の日別明細（新しい順）');
  var limit = Math.min(recentDaily.length, 150);
  for (var ri = 0; ri < limit; ri++) {
    var rt = recentDaily[ri];
    var rType = rt.type === 'income' ? '[収入]' : (rt.type === 'transfer' ? '[振替/集計外]' : '[支出]');
    var rFrom = accMap[rt.fromAccountId] || '';
    var rDesc = String(rt.description || rt.memo || '').trim();
    var rCat = String(rt.category || '') + (rt.subCategory ? '/' + rt.subCategory : '');
    lines.push(
      rt.date + ' ' + rType + ' ' + rCat + ' ' + formatYen_(Number(rt.amount) || 0) +
      (rFrom ? '（' + rFrom + '）' : '') +
      (rDesc ? ' ' + rDesc : '')
    );
  }

  var doc = getOrCreateGeminiReportDoc_(rootFolder, ownerName);
  var body = doc.getBody();
  body.clear();
  body.setText(lines.join('\n'));
  doc.saveAndClose();
}

function buildAccountMap_(accounts) {
  var map = {};
  for (var i = 0; i < accounts.length; i++) {
    if (accounts[i] && accounts[i].id) {
      map[accounts[i].id] = String(accounts[i].name || '');
    }
  }
  return map;
}

function formatAccountTypeJa_(t) {
  if (t === 'bank') return '銀行口座';
  if (t === 'cash') return '現金・財布';
  if (t === 'emoney') return '電子マネー/QR';
  if (t === 'credit_card') return 'クレジットカード(未引落額)';
  if (t === 'investment') return '投資・NISA';
  if (t === 'reserve') return '積立・目的別';
  if (t === 'loan') return 'ローン';
  return String(t || '口座');
}

function formatYen_(n) {
  var num = Math.round(Number(n) || 0);
  var sign = num < 0 ? '-' : '';
  var absStr = String(Math.abs(num)).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return sign + '¥' + absStr;
}

function getWeekdayJa_(ymd) {
  var parts = String(ymd || '').split('-');
  if (parts.length !== 3) return '';
  var d = new Date(Number(parts[0]), Number(parts[1]) - 1, Number(parts[2]));
  if (isNaN(d.getTime())) return '';
  return ['日', '月', '火', '水', '木', '金', '土'][d.getDay()];
}

function getOrCreateSubfolder_(parentFolder, name) {
  var it = parentFolder.getFoldersByName(name);
  while (it.hasNext()) {
    var f = it.next();
    if (!f.isTrashed()) return f;
  }
  return parentFolder.createFolder(name);
}

/**
 * フォルダ名・フォルダID・GoogleドライブURLのどれを入力しても自動判別
 */
function parseFolderTarget_(raw, owner) {
  var s = String(raw || '').trim();
  var fallbackId = String(owner || '').toLowerCase() === 'saya' ? DEFAULT_FOLDER_ID_SAYA : DEFAULT_FOLDER_ID_YUTO;
  if (!s || s === DEFAULT_BACKUP_FOLDER_NAME) {
    return { folderName: DEFAULT_BACKUP_FOLDER_NAME, folderId: fallbackId };
  }
  var urlMatch = s.match(/\/folders\/([a-zA-Z0-9_-]{15,})/);
  if (urlMatch && urlMatch[1]) {
    return { folderName: DEFAULT_BACKUP_FOLDER_NAME, folderId: urlMatch[1] };
  }
  if (/^[a-zA-Z0-9_-]{20,}$/.test(s) && s.indexOf('あしあと') === -1) {
    return { folderName: DEFAULT_BACKUP_FOLDER_NAME, folderId: s };
  }
  return { folderName: s, folderId: '' };
}

function resolveBackupFolder_(folderName, folderId) {
  if (folderId) {
    try {
      var byId = DriveApp.getFolderById(folderId);
      if (byId && !byId.isTrashed()) {
        return byId;
      }
    } catch (ignore) {}
  }
  var name = String(folderName || '').trim() || DEFAULT_BACKUP_FOLDER_NAME;
  var it = DriveApp.getRootFolder().getFoldersByName(name);
  while (it.hasNext()) {
    var f = it.next();
    if (!f.isTrashed()) return f;
  }
  return DriveApp.getRootFolder().createFolder(name);
}

function findFileByExactName_(folder, filename) {
  var it = folder.getFilesByName(filename);
  var newest = null;
  while (it.hasNext()) {
    var f = it.next();
    if (f.isTrashed()) continue;
    if (!newest || f.getLastUpdated().getTime() > newest.getLastUpdated().getTime()) {
      newest = f;
    }
  }
  return newest;
}

function upsertJsonFile_(folder, filename, jsonStr) {
  var existing = findFileByExactName_(folder, filename);
  if (existing) {
    existing.setContent(jsonStr);
    return existing;
  }
  return folder.createFile(filename, jsonStr, 'application/json');
}

function pruneOldDailySnapshots_(folder, keepCount) {
  var dailyFiles = [];
  var it = folder.getFiles();
  while (it.hasNext()) {
    var f = it.next();
    if (f.isTrashed()) continue;
    var name = f.getName();
    if (/^ashiato_personal_\d{4}-\d{2}-\d{2}\.json$/.test(name)) {
      dailyFiles.push({ file: f, name: name });
    }
  }
  dailyFiles.sort(function (a, b) {
    return a.name < b.name ? 1 : (a.name > b.name ? -1 : 0);
  });
  for (var i = keepCount; i < dailyFiles.length; i++) {
    try {
      dailyFiles[i].file.setTrashed(true);
    } catch (ignore) {}
  }
}

function listBackupFilesInFolder_(folder) {
  var out = [];
  var it = folder.getFiles();
  while (it.hasNext()) {
    var f = it.next();
    if (f.isTrashed()) continue;
    var name = f.getName();
    if (name !== LATEST_BACKUP_FILENAME && !/^ashiato_personal_\d{4}-\d{2}-\d{2}\.json$/.test(name)) {
      continue;
    }
    var isLatest = name === LATEST_BACKUP_FILENAME;
    var dateMatch = name.match(/^ashiato_personal_(\d{4}-\d{2}-\d{2})\.json$/);
    out.push({
      fileId: f.getId(),
      name: name,
      isLatest: isLatest,
      snapshotDate: dateMatch ? dateMatch[1] : null,
      updatedAt: f.getLastUpdated().toISOString(),
      sizeBytes: f.getSize()
    });
  }
  out.sort(function (a, b) {
    if (a.isLatest && !b.isLatest) return -1;
    if (!a.isLatest && b.isLatest) return 1;
    return a.updatedAt < b.updatedAt ? 1 : (a.updatedAt > b.updatedAt ? -1 : 0);
  });
  return out;
}

function countTransactions_(payload) {
  try {
    if (payload && payload.kakeiboStore && Array.isArray(payload.kakeiboStore.transactions)) {
      return payload.kakeiboStore.transactions.length;
    }
  } catch (ignore) {}
  return 0;
}

function countAccounts_(payload) {
  try {
    if (payload && payload.kakeiboStore && Array.isArray(payload.kakeiboStore.accounts)) {
      return payload.kakeiboStore.accounts.length;
    }
  } catch (ignore) {}
  return 0;
}

function jsonResponse_(obj) {
  return ContentService
    .createTextOutput(JSON.stringify(obj || {}))
    .setMimeType(ContentService.MimeType.JSON);
}
