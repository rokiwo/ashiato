/**
 * 🐾 あしあと（Ashiato）個人Googleドライブ自動バックアップ GAS（v8.2.0）
 *
 * 【このGASでできること】
 * ・自分の家計簿（口座・明細・固定費・カテゴリ・予算）と個人設定（テーマ・起動時設定・端末設定・連携URL）を
 *   「自分のGoogleドライブだけ」に裏で自動バックアップします（パートナーからは一切見えません）。
 * ・常に最新ファイル（ashiato_personal_latest.json）を更新しつつ、1日1回「日付別スナップショット」を
 *   最大14日分自動保管します（誤操作やiPhoneのキャッシュ削除時も過去の日付から安全に復元可能）。
 * ・普段のアプリ起動時にはドライブを読み込まないため、動作が重くなることはありません。
 * ・完全無料・追加APIサービス不要（Googleドライブ標準の DriveApp のみ使用）。
 *
 * 【かんたんセットアップ手順（約1分・ゆうと／さや各自のGoogleアカウントで作成）】
 * 1. https://script.google.com/ を開き「新しいプロジェクト」を作成（名前例：あしあと個人バックアップ）
 * 2. このコードをすべて貼り付けて保存（Ctrl+S / ⌘+S）
 * 3. 上部の関数選択で「setupAndCheckAuth」を選び「▶ 実行」→ Googleドライブへの保存権限を承認
 * 4. 右上の「デプロイ」＞「新しいデプロイ」
 *    - 種類の選択（⚙️）：「ウェブアプリ」
 *    - 次のユーザーとして実行：「自分」
 *    - アクセスできるユーザー：「全員」
 * 5. 発行された「ウェブアプリURL（https://script.google.com/macros/s/.../exec）」をコピーし、
 *    あしあとの「⚙️ 設定 ＞ ☁️ 個人Googleドライブ自動バックアップ」のURL欄に貼り付けて保存！
 */

var DEFAULT_BACKUP_FOLDER_NAME = 'あしあと_個人バックアップ';
var LATEST_BACKUP_FILENAME = 'ashiato_personal_latest.json';
var DAILY_PREFIX = 'ashiato_personal_';
var MAX_DAILY_SNAPSHOTS = 14;

/**
 * 初回権限承認＆動作確認用（GASエディタ上部の「▶ 実行」はこの関数を実行してください）
 */
function setupAndCheckAuth() {
  var folder = resolveBackupFolder_(DEFAULT_BACKUP_FOLDER_NAME, '');
  var files = listBackupFilesInFolder_(folder);
  Logger.log('Googleドライブ接続OK! フォルダ名: ' + folder.getName());
  Logger.log('フォルダURL: ' + folder.getUrl());
  Logger.log('現在のバックアップ件数: ' + files.length);
  return {
    ok: true,
    folderName: folder.getName(),
    folderId: folder.getId(),
    folderUrl: folder.getUrl(),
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
      version: 'v8.2.0',
      folderName: folder.getName(),
      folderId: folder.getId(),
      folderUrl: folder.getUrl(),
      latestUpdatedAt: latest ? latest.updatedAt : null,
      snapshotCount: files.length,
      message: 'あしあと個人Googleドライブ自動バックアップGASが正常に稼働しています🐾'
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
    var folderTarget = String(body.folderTarget || body.folderId || body.folderName || '').trim();
    var parsedFolder = parseFolderTarget_(folderTarget);

    if (action === 'ping' || action === 'listBackups') {
      var folderInfo = resolveBackupFolder_(parsedFolder.folderName, parsedFolder.folderId);
      var list = listBackupFilesInFolder_(folderInfo);
      return jsonResponse_({
        ok: true,
        action: action,
        version: 'v8.2.0',
        folderName: folderInfo.getName(),
        folderId: folderInfo.getId(),
        folderUrl: folderInfo.getUrl(),
        files: list
      });
    }

    if (action === 'loadBackup') {
      var loadFolder = resolveBackupFolder_(parsedFolder.folderName, parsedFolder.folderId);
      var targetFileId = String(body.fileId || '').trim();
      var targetFile = null;
      if (targetFileId) {
        targetFile = DriveApp.getFileById(targetFileId);
        if (targetFile && targetFile.isTrashed()) {
          targetFile = null;
        }
      } else {
        targetFile = findFileByExactName_(loadFolder, LATEST_BACKUP_FILENAME);
        if (!targetFile) {
          var fallbackFiles = listBackupFilesInFolder_(loadFolder);
          if (fallbackFiles.length > 0) {
            targetFile = DriveApp.getFileById(fallbackFiles[0].fileId);
          }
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

    if (action === 'saveBackup') {
      locked = lock.tryLock(10000);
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

      var jsonStr = JSON.stringify(payload);
      upsertJsonFile_(saveFolder, LATEST_BACKUP_FILENAME, jsonStr);

      // 1日1ファイルの日付別スナップショットを保存（同日中は上書き更新してフォルダ肥大化を防止）
      var dailyFilename = DAILY_PREFIX + jstDateStr + '.json';
      upsertJsonFile_(saveFolder, dailyFilename, jsonStr);

      // 古い日付別スナップショットはMAX_DAILY_SNAPSHOTS日分を残してゴミ箱へ（完全削除はしない）
      pruneOldDailySnapshots_(saveFolder, MAX_DAILY_SNAPSHOTS);

      var afterList = listBackupFilesInFolder_(saveFolder);
      return jsonResponse_({
        ok: true,
        savedAt: savedAtIso,
        snapshotDate: jstDateStr,
        txCount: incomingTxCount,
        accountCount: incomingAccCount,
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

/**
 * フォルダ名・フォルダID・GoogleドライブURLのどれを入力しても自動判別
 */
function parseFolderTarget_(raw) {
  var s = String(raw || '').trim();
  if (!s) {
    return { folderName: DEFAULT_BACKUP_FOLDER_NAME, folderId: '' };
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
