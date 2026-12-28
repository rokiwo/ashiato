/**
 * 🐻💕🐰 ペアカレ (PairCal) ⇄ Googleカレンダー ＆ Googleタスク 双方向自動同期ブリッジ (GAS)
 * スマホの Gemini や Googleカレンダー／Google ToDoリストで追加・完了した内容も
 * 自動的にペアカレへ双方向同期されます！
 *
 * 【使い方（1分で完了・APIキー不要）】
 * 1. https://script.google.com/ を開いて「新しいプロジェクト」を作成
 * 2. このコードをすべて貼り付けて保存（Ctrl+S / ⌘+S）
 * 3. ★重要★ 左メニューの「サービス ＋」から「Tasks API」を追加（Googleタスク自動連携に必要）
 * 4. 上の関数選択で「setupAndCheckAuth」を選び「▶ 実行」→ カレンダーと Google ToDoリスト 両方の権限を承認
 * 5. 右上の「デプロイ」＞「新しいデプロイ」（更新時は「デプロイを管理」＞✏️＞新バージョン）
 * 6. 種類の選択（⚙️）で「ウェブアプリ」を選択
 *    - 次のユーザーとして実行：「自分」
 *    - アクセスできるユーザー：「全員」
 * 7. 発行された「ウェブアプリURL (https://script.google.com/macros/s/.../exec)」をペアカレに貼り付けるだけ！
 */

/**
 * 初回セットアップ・動作確認用（GASエディタ上部の「▶ 実行」はこの関数を選択して実行してください）
 */
function setupAndCheckAuth() {
  var cal = CalendarApp.getDefaultCalendar();
  var calName = cal ? cal.getName() : '(未取得)';
  Logger.log('Googleカレンダー接続OK: ' + calName);

  if (!isTasksApiAvailable_()) {
    Logger.log('⚠️ Tasks API サービスが未追加です。左メニューの「サービス ＋」から Tasks API を追加してください。');
    return {
      ok: false,
      calendarName: calName,
      tasksSupported: false,
      error: 'Tasks API サービスが未追加です'
    };
  }

  // GoogleカレンダーとGoogleタスクの両方のOAuth権限を確認（未承認なら承認ダイアログを表示）
  ScriptApp.requireScopes(ScriptApp.AuthMode.FULL, [
    'https://www.googleapis.com/auth/calendar',
    'https://www.googleapis.com/auth/tasks'
  ]);

  var listsRes = Tasks.Tasklists.list({ maxResults: 10 });
  var listsCount = (listsRes && listsRes.items) ? listsRes.items.length : 0;
  Logger.log('Googleタスク接続OK! リスト数=' + listsCount);

  var calApiOk = false;
  if (isCalendarApiAvailable_()) {
    try {
      Calendar.CalendarList.get('primary');
      calApiOk = true;
      Logger.log('Google Calendar API (v3) 超高速モードOK!');
    } catch (calApiErr) {
      Logger.log('Calendar API v3 権限未許可（通常モードで動作します）: ' + calApiErr);
    }
  } else {
    Logger.log('※さらに高速化したい場合は「サービス ＋」から Google Calendar API を追加してください');
  }

  return {
    ok: true,
    calendarName: calName,
    calendarApiSupported: calApiOk,
    tasksSupported: true,
    taskListsCount: listsCount
  };
}

function doGet(e) {
  var _unused = e || {};
  var tasksStatus = checkTasksApiStatus_();
  return jsonResponse_({
    ok: true,
    app: 'PairCal-GoogleCalendar-Tasks-Bridge',
    calendarApiSupported: isCalendarApiAvailable_(),
    tasksSupported: tasksStatus.tasksSupported,
    tasksError: tasksStatus.tasksError,
    message: 'ペアカレ Googleカレンダー＆Googleタスク双方向同期ブリッジが正常に稼働しています✨'
  });
}

function isCalendarApiAvailable_() {
  try {
    return typeof Calendar !== 'undefined' && Calendar && Boolean(Calendar.Events) && typeof Calendar.Events.list === 'function';
  } catch (ignore) {
    return false;
  }
}

function isTasksApiAvailable_() {
  try {
    return typeof Tasks !== 'undefined' && Tasks && Boolean(Tasks.Tasks) && Boolean(Tasks.Tasklists);
  } catch (ignore) {
    return false;
  }
}

function checkTasksApiStatus_() {
  if (!isTasksApiAvailable_()) {
    return {
      tasksSupported: false,
      tasksError: 'GASエディタの「サービス ＋」から Tasks API を追加するとGoogleタスク連携が有効になります。'
    };
  }
  try {
    Tasks.Tasklists.list({ maxResults: 1 });
    return {
      tasksSupported: true,
      tasksError: null
    };
  } catch (err) {
    return {
      tasksSupported: false,
      tasksError: String(err && err.message ? err.message : err)
    };
  }
}

function doPost(e) {
  try {
    var raw = e && e.postData && e.postData.contents ? e.postData.contents : '{}';
    var body = JSON.parse(raw);
    if (!body || typeof body !== 'object') body = {};
    var action = body.action || 'sync';

    if (action === 'ping') {
      var calId = body.calendarId || 'primary';
      var cal = calId === 'primary' ? CalendarApp.getDefaultCalendar() : CalendarApp.getCalendarById(calId);
      if (!cal) {
        return jsonResponse_({ ok: false, error: '指定されたカレンダーIDが見つかりません: ' + calId });
      }
      var pingTasksStatus = checkTasksApiStatus_();
      return jsonResponse_({
        ok: true,
        calendarName: cal.getName(),
        timeZone: cal.getTimeZone(),
        tasksSupported: pingTasksStatus.tasksSupported,
        tasksError: pingTasksStatus.tasksError
      });
    }

    if (action === 'sync') {
      var hasWrites = Boolean(
        (Array.isArray(body.upserts) && body.upserts.length > 0) ||
        (Array.isArray(body.deletions) && body.deletions.length > 0) ||
        (Array.isArray(body.taskUpserts) && body.taskUpserts.length > 0) ||
        (Array.isArray(body.taskDeletions) && body.taskDeletions.length > 0)
      );
      var syncLock = null;
      var lockAcquired = false;
      try {
        if (typeof LockService !== 'undefined' && LockService && typeof LockService.getScriptLock === 'function') {
          syncLock = LockService.getScriptLock();
          lockAcquired = syncLock.tryLock(hasWrites ? 10000 : 4000);
          if (!lockAcquired && hasWrites) {
            return jsonResponse_({
              ok: false,
              error: '別の同期処理が実行中です。数秒後に自動で再同期します。'
            });
          }
        }
        // ⚡ 買い物リスト・タスク専用高速モード（カレンダー読込を丸ごとスキップして約1〜2秒で完了！）
        if (body.tasksOnly) {
          var fastTaskRes = syncGoogleTasks_(body);
          return jsonResponse_({
            ok: true,
            tasksOnly: true,
            pushedMapping: {},
            remoteEvents: [],
            tasksSupported: fastTaskRes.tasksSupported,
            pushedTaskMapping: fastTaskRes.pushedTaskMapping,
            remoteTasks: fastTaskRes.remoteTasks,
            tasksError: fastTaskRes.tasksError || null
          });
        }
        var result = syncCalendarEvents_(body);
        if (result && result.ok && body.syncTasks) {
          var taskRes = syncGoogleTasks_(body);
          result.tasksSupported = taskRes.tasksSupported;
          result.pushedTaskMapping = taskRes.pushedTaskMapping;
          result.remoteTasks = taskRes.remoteTasks;
          result.tasksError = taskRes.tasksError || null;
        }
        return jsonResponse_(result);
      } finally {
        if (lockAcquired && syncLock) {
          try { syncLock.releaseLock(); } catch (ignore) {}
        }
      }
    }

    return jsonResponse_({ ok: false, error: 'Unknown action: ' + action });
  } catch (err) {
    return jsonResponse_({ ok: false, error: String(err && err.message ? err.message : err) });
  }
}

function syncCalendarEvents_(payload) {
  payload = payload && typeof payload === 'object' ? payload : {};
  if (isCalendarApiAvailable_()) {
    try {
      return syncCalendarEventsViaApi_(payload);
    } catch (apiErr) {
      // Calendar API v3 が未承認・一時エラー時は自動的に従来の CalendarApp へフォールバック
      Logger.log('Calendar API v3 fallback to CalendarApp: ' + apiErr);
    }
  }
  var calId = payload.calendarId || 'primary';
  var cal = calId === 'primary' ? CalendarApp.getDefaultCalendar() : CalendarApp.getCalendarById(calId);
  if (!cal) {
    return { ok: false, error: 'カレンダーが見つかりません (' + calId + ')。カレンダーの共有設定またはIDを確認してください。' };
  }

  var pastDays = Number(payload.pastDays || 30);
  var futureDays = Number(payload.futureDays || 120);
  var now = new Date();
  var startRange = new Date(now.getFullYear(), now.getMonth(), now.getDate() - pastDays - 1, 0, 0, 0);
  var endRange = new Date(now.getFullYear(), now.getMonth(), now.getDate() + futureDays + 1, 23, 59, 59);

  var deletions = Array.isArray(payload.deletions) ? payload.deletions : [];
  var upserts = Array.isArray(payload.upserts) ? payload.upserts : [];
  var hasCalWrites = deletions.length > 0 || upserts.length > 0;
  var calTz = cal.getTimeZone() || Session.getScriptTimeZone() || 'Asia/Tokyo';
  var byPairCalId = {};
  var byGoogleId = {};
  var pushedMapping = {}; // { [paircalEventId]: googleEventId }

  // ⚡ 書き込みがある時だけ事前取得（読み込み専用時は1回取得に削減して2倍高速化）
  if (hasCalWrites) {
  // 1. 期間内のGoogleカレンダー予定を一括取得してインデックス化（繰り返し予定は日付付きIDでも登録して正確な回を特定）
  var existingEvents = cal.getEvents(startRange, endRange);

  for (var i = 0; i < existingEvents.length; i++) {
    var gev = existingEvents[i];
    var gid = gev.getId();
    byGoogleId[gid] = gev;
    try {
      if (gev.isRecurringEvent && gev.isRecurringEvent()) {
        var recStart = gev.isAllDayEvent() ? gev.getAllDayStartDate() : gev.getStartTime();
        var recDateStr = Utilities.formatDate(recStart, calTz, 'yyyy-MM-dd');
        byGoogleId[gid + '__' + recDateStr] = gev;
      }
    } catch (ignore) {}
    var desc = gev.getDescription() || '';
    var m = desc.match(/\[PAIRCAL_ID:([^\]]+)\]/);
    var pId = (m && m[1]) ? m[1] : '';
    if (!pId) {
      try {
        pId = gev.getTag('paircal_id') || '';
      } catch (ignore) {}
    }
    if (pId) {
      byPairCalId[pId] = gev;
    }
  }

  // 2a. ペアカレ側で削除（またはプライベート化）された予定（deletions配列）をGoogleカレンダーから削除
  for (var di = 0; di < deletions.length; di++) {
    var delItem = deletions[di];
    if (!delItem) continue;
    var delPairId = delItem.paircalId || delItem.id || '';
    var delGidRaw = delItem.googleEventId ? String(delItem.googleEventId).replace(/__\d{4}-\d{2}-\d{2}$/, '') : '';
    var delEv = null;
    if (delItem.googleEventId && byGoogleId[delItem.googleEventId]) {
      delEv = byGoogleId[delItem.googleEventId];
    } else if (delGidRaw && byGoogleId[delGidRaw]) {
      delEv = byGoogleId[delGidRaw];
    } else if (delPairId && byPairCalId[delPairId]) {
      delEv = byPairCalId[delPairId];
    } else if (delGidRaw) {
      try {
        delEv = cal.getEventById(delGidRaw);
      } catch (ignore) {}
    }
    if (delEv) {
      try {
        var delGid = delEv.getId();
        delEv.deleteEvent();
        delete byGoogleId[delGid];
      } catch (ignore) {}
    }
    if (delPairId && byPairCalId[delPairId]) {
      delete byPairCalId[delPairId];
    }
  }

  // 2b. ペアカレ側の変更（新規追加・更新・削除フラグ付き）をGoogleカレンダーへ反映
  for (var j = 0; j < upserts.length; j++) {
    var item = upserts[j];
    if (!item || !item.id || !item.date) continue;

    var upGidRaw = item.googleEventId ? String(item.googleEventId).replace(/__\d{4}-\d{2}-\d{2}$/, '') : '';
    var targetEv = null;
    if (item.googleEventId && byGoogleId[item.googleEventId]) {
      targetEv = byGoogleId[item.googleEventId];
    } else if (upGidRaw && byGoogleId[upGidRaw]) {
      targetEv = byGoogleId[upGidRaw];
    } else if (byPairCalId[item.id]) {
      targetEv = byPairCalId[item.id];
    } else if (upGidRaw) {
      try {
        targetEv = cal.getEventById(upGidRaw);
      } catch (ignore) {}
    }

    // 削除された予定の場合
    if (item.deletedAt) {
      if (targetEv) {
        try {
          targetEv.deleteEvent();
        } catch (ignore) {}
      }
      continue;
    }

    // Googleカレンダー側の更新日時がペアカレ側より新しい場合は上書きしない
    var itemUpdatedMs = item.updatedAt ? (Date.parse(item.updatedAt) || 0) : 0;
    if (targetEv && itemUpdatedMs > 0 && targetEv.getLastUpdated) {
      try {
        var remLastUpd = targetEv.getLastUpdated();
        if (remLastUpd && remLastUpd.getTime() > itemUpdatedMs + 2000) {
          pushedMapping[item.id] = targetEv.getId();
          continue;
        }
      } catch (ignore) {}
    }

    var rawTitle = String(item.title || '予定');
    var titleText = (item.isTask && rawTitle.indexOf('✅') !== 0 ? '✅ ' : '') + rawTitle;
    var descLines = [];
    if (item.memo) descLines.push(item.memo);
    if (item.supportBadges && item.supportBadges.length > 0) {
      descLines.push('サポート: ' + item.supportBadges.join(' / '));
    }
    descLines.push('[PAIRCAL_ID:' + item.id + ']');
    var fullDesc = descLines.join('\n');

    var dateParts = item.date.split('-');
    var y = Number(dateParts[0]);
    var m = Number(dateParts[1]) - 1;
    var d = Number(dateParts[2]);

    if (item.isAllDay || !item.startTime) {
      var allDayDate = new Date(y, m, d);
      var hasMultiEnd = item.endDate && item.endDate > item.date;
      var allDayEndExclusive = null;
      if (hasMultiEnd) {
        var endP = item.endDate.split('-');
        allDayEndExclusive = new Date(Number(endP[0]), Number(endP[1]) - 1, Number(endP[2]) + 1);
      }
      if (targetEv) {
        var curTitle = targetEv.getTitle();
        var curAllDay = targetEv.isAllDayEvent();
        var curStart = curAllDay && targetEv.getAllDayStartDate ? targetEv.getAllDayStartDate() : targetEv.getStartTime();
        var sameStart = curAllDay && curStart.getFullYear() === y && curStart.getMonth() === m && curStart.getDate() === d;
        var curEnd = curAllDay && targetEv.getAllDayEndDate ? targetEv.getAllDayEndDate() : null;
        var wantEnd = allDayEndExclusive || new Date(y, m, d + 1);
        var sameEnd = curAllDay && curEnd && curEnd.getFullYear() === wantEnd.getFullYear() && curEnd.getMonth() === wantEnd.getMonth() && curEnd.getDate() === wantEnd.getDate();
        if (curTitle !== titleText) targetEv.setTitle(titleText);
        if (!sameStart || !sameEnd) {
          if (allDayEndExclusive && targetEv.setAllDayDates) {
            targetEv.setAllDayDates(allDayDate, allDayEndExclusive);
          } else {
            targetEv.setAllDayDate(allDayDate);
          }
        }
        if ((targetEv.getDescription() || '') !== fullDesc) targetEv.setDescription(fullDesc);
        if (item.reminderMinutes !== undefined) applyReminderIfNeeded_(targetEv, item.reminderMinutes);
      } else {
        if (allDayEndExclusive) {
          targetEv = cal.createAllDayEvent(titleText, allDayDate, allDayEndExclusive, { description: fullDesc });
        } else {
          targetEv = cal.createAllDayEvent(titleText, allDayDate, { description: fullDesc });
        }
        try { targetEv.setTag('paircal_id', item.id); } catch (ignore) {}
        applyReminderIfNeeded_(targetEv, item.reminderMinutes);
      }
    } else {
      var sp = item.startTime.split(':');
      var sh = Number(sp[0] || 9);
      var sm = Number(sp[1] || 0);
      var startDt = new Date(y, m, d, sh, sm, 0);

      var endDt;
      if (item.endTime) {
        var ep = item.endTime.split(':');
        var eh = Number(ep[0]);
        var em = Number(ep[1] || 0);
        var ey = y, emon = m, ed = d;
        if (item.endDate && item.endDate >= item.date) {
          var edParts = item.endDate.split('-');
          ey = Number(edParts[0]);
          emon = Number(edParts[1]) - 1;
          ed = Number(edParts[2]);
        }
        endDt = new Date(ey, emon, ed, eh, em, 0);
        if (!item.endDate && endDt <= startDt) {
          endDt = new Date(y, m, d + 1, eh, em, 0);
        }
      } else {
        endDt = new Date(startDt.getTime() + 60 * 60 * 1000);
      }
      if (endDt <= startDt) {
        endDt = new Date(startDt.getTime() + 30 * 60 * 1000);
      }

      if (targetEv) {
        if (targetEv.getTitle() !== titleText) targetEv.setTitle(titleText);
        if (targetEv.isAllDayEvent() || Math.abs(targetEv.getStartTime().getTime() - startDt.getTime()) > 1000 || Math.abs(targetEv.getEndTime().getTime() - endDt.getTime()) > 1000) {
          targetEv.setTime(startDt, endDt);
        }
        if ((targetEv.getDescription() || '') !== fullDesc) targetEv.setDescription(fullDesc);
        if (item.reminderMinutes !== undefined) applyReminderIfNeeded_(targetEv, item.reminderMinutes);
      } else {
        targetEv = cal.createEvent(titleText, startDt, endDt, { description: fullDesc });
        try { targetEv.setTag('paircal_id', item.id); } catch (ignore) {}
        applyReminderIfNeeded_(targetEv, item.reminderMinutes);
      }
    }

    if (targetEv) {
      pushedMapping[item.id] = targetEv.getId();
    }
  }
  } // end if (hasCalWrites)

  // 3. Googleカレンダー側の最新予定一覧を取得してペアカレへ返す（Gemini等で追加された予定も含む！）
  var refreshedEvents = cal.getEvents(startRange, endRange);
  var remoteList = [];
  var tz = calTz;

  for (var k = 0; k < refreshedEvents.length; k++) {
    var ev = refreshedEvents[k];
    var rawGEventId = ev.getId();
    var rawDesc = ev.getDescription() || '';
    var match = rawDesc.match(/\[PAIRCAL_ID:([^\]]+)\]/);
    var paircalId = (match && match[1]) ? match[1] : '';
    if (!paircalId) {
      try {
        paircalId = ev.getTag('paircal_id') || '';
      } catch (ignore) {}
    }

    var cleanMemo = rawDesc
      .replace(/\n?\[PAIRCAL_ID:[^\]]+\]/g, '')
      .replace(/(?:^|\n)サポート: [^\n]*/g, '')
      .trim();
    var isAllDay = ev.isAllDayEvent();
    var startDateObj = isAllDay ? ev.getAllDayStartDate() : ev.getStartTime();
    var endDateObj = isAllDay ? ev.getAllDayEndDate() : ev.getEndTime();

    var dateStr = Utilities.formatDate(startDateObj, tz, 'yyyy-MM-dd');
    var endDateStr = null;
    if (isAllDay && endDateObj) {
      var inclEnd = Utilities.formatDate(new Date(endDateObj.getTime() - 12 * 60 * 60 * 1000), tz, 'yyyy-MM-dd');
      if (inclEnd > dateStr) endDateStr = inclEnd;
    } else if (!isAllDay && endDateObj) {
      var timedEndDate = Utilities.formatDate(endDateObj, tz, 'yyyy-MM-dd');
      if (timedEndDate > dateStr) endDateStr = timedEndDate;
    }
    var startTimeStr = isAllDay ? '' : Utilities.formatDate(startDateObj, tz, 'HH:mm');
    var endTimeStr = isAllDay ? '' : Utilities.formatDate(endDateObj, tz, 'HH:mm');
    var isRec = false;
    try { isRec = Boolean(ev.isRecurringEvent && ev.isRecurringEvent()); } catch (ignore) {}
    var gEventId = isRec ? (rawGEventId + '__' + dateStr) : rawGEventId;

    var lastUpdatedObj = ev.getLastUpdated ? ev.getLastUpdated() : new Date();
    var updatedIso = lastUpdatedObj ? lastUpdatedObj.toISOString() : new Date().toISOString();

    remoteList.push({
      googleEventId: gEventId,
      paircalId: paircalId || null,
      title: ev.getTitle() || '(無題の予定)',
      date: dateStr,
      endDate: endDateStr,
      isAllDay: isAllDay,
      startTime: startTimeStr || null,
      endTime: endTimeStr || null,
      memo: cleanMemo || null,
      updatedAt: updatedIso
    });
  }

  return {
    ok: true,
    calendarName: cal.getName(),
    pushedMapping: pushedMapping,
    idMap: pushedMapping,
    remoteEvents: remoteList,
    events: remoteList,
    syncedAt: new Date().toISOString()
  };
}

function addDaysYmd_(ymd, deltaDays) {
  var p = String(ymd || '').split('-');
  var dt = new Date(Date.UTC(Number(p[0]), Number(p[1]) - 1, Number(p[2]) + deltaDays));
  var y = dt.getUTCFullYear();
  var m = ('0' + (dt.getUTCMonth() + 1)).slice(-2);
  var d = ('0' + dt.getUTCDate()).slice(-2);
  return y + '-' + m + '-' + d;
}

function syncCalendarEventsViaApi_(payload) {
  var calId = payload.calendarId || 'primary';
  var calName = calId;
  var calTz = Session.getScriptTimeZone() || 'Asia/Tokyo';
  try {
    var calMeta = Calendar.CalendarList.get(calId);
    if (calMeta) {
      if (calMeta.summary) calName = calMeta.summary;
      if (calMeta.timeZone) calTz = calMeta.timeZone;
    }
  } catch (metaErr) {
    try {
      var calDirect = Calendar.Calendars.get(calId);
      if (calDirect) {
        if (calDirect.summary) calName = calDirect.summary;
        if (calDirect.timeZone) calTz = calDirect.timeZone;
      }
    } catch (ignore) {}
  }

  var pastDays = Number(payload.pastDays || 30);
  var futureDays = Number(payload.futureDays || 180);
  var now = new Date();
  var startRange = new Date(now.getFullYear(), now.getMonth(), now.getDate() - pastDays - 1, 0, 0, 0);
  var endRange = new Date(now.getFullYear(), now.getMonth(), now.getDate() + futureDays + 1, 23, 59, 59);

  var deletions = Array.isArray(payload.deletions) ? payload.deletions : [];
  var upserts = Array.isArray(payload.upserts) ? payload.upserts : [];
  var pushedMapping = {};

  // 1. Calendar API v3 で期間内の予定を一括JSON取得（CalendarApp比 3〜5倍高速＆1往復のみ！）
  var eventsList = [];
  var pageToken = null;
  do {
    var listOpts = {
      timeMin: startRange.toISOString(),
      timeMax: endRange.toISOString(),
      singleEvents: true,
      maxResults: 2500,
      fields: 'nextPageToken,items(id,iCalUID,recurringEventId,summary,description,start,end,updated,status)'
    };
    if (pageToken) listOpts.pageToken = pageToken;
    var res = Calendar.Events.list(calId, listOpts);
    var pageItems = (res && res.items) ? res.items : [];
    for (var pi = 0; pi < pageItems.length; pi++) {
      if (pageItems[pi] && pageItems[pi].status !== 'cancelled') {
        eventsList.push(pageItems[pi]);
      }
    }
    pageToken = (res && res.nextPageToken) ? res.nextPageToken : null;
  } while (pageToken);

  var byAnyId = {};
  var byPairCalId = {};
  var removedApiIds = {};

  for (var i = 0; i < eventsList.length; i++) {
    var ev0 = eventsList[i];
    if (!ev0 || !ev0.id) continue;
    var ev0AllDay = Boolean(ev0.start && ev0.start.date);
    var ev0Date = ev0AllDay
      ? ev0.start.date
      : (ev0.start && ev0.start.dateTime ? Utilities.formatDate(new Date(ev0.start.dateTime), calTz, 'yyyy-MM-dd') : '');
    byAnyId[ev0.id] = ev0;
    if (ev0.iCalUID) {
      byAnyId[ev0.iCalUID] = ev0;
    }
    if (ev0.recurringEventId && ev0Date) {
      byAnyId[ev0.id + '__' + ev0Date] = ev0;
      if (ev0.iCalUID) {
        byAnyId[ev0.iCalUID + '__' + ev0Date] = ev0;
      }
    }
    var d0 = ev0.description || '';
    var m0 = d0.match(/\[PAIRCAL_ID:([^\]]+)\]/);
    if (m0 && m0[1]) {
      byPairCalId[m0[1]] = ev0;
    }
  }

  // 2a. 削除反映（メモリ上からも除外して再取得不要に）
  for (var di = 0; di < deletions.length; di++) {
    var delItem = deletions[di];
    if (!delItem) continue;
    var delPairId = delItem.paircalId || delItem.id || '';
    var delGidRaw = delItem.googleEventId ? String(delItem.googleEventId).replace(/__\d{4}-\d{2}-\d{2}$/, '') : '';
    var delEv = (delItem.googleEventId && byAnyId[delItem.googleEventId]) ||
      (delGidRaw && byAnyId[delGidRaw]) ||
      (delPairId && byPairCalId[delPairId]) ||
      null;
    if (delEv && delEv.id) {
      try {
        Calendar.Events.remove(calId, delEv.id);
        removedApiIds[delEv.id] = true;
      } catch (ignore) {}
    }
  }

  // 2b. 追加・更新反映（Calendar API v3 なので終日⇔時間指定切替もエラーゼロ）
  for (var j = 0; j < upserts.length; j++) {
    var item = upserts[j];
    if (!item || !item.id || !item.date) continue;

    var upGidRaw = item.googleEventId ? String(item.googleEventId).replace(/__\d{4}-\d{2}-\d{2}$/, '') : '';
    var targetEv = (item.googleEventId && byAnyId[item.googleEventId]) ||
      (upGidRaw && byAnyId[upGidRaw]) ||
      byPairCalId[item.id] ||
      null;
    if (targetEv && removedApiIds[targetEv.id]) {
      targetEv = null;
    }

    if (item.deletedAt) {
      if (targetEv && targetEv.id) {
        try {
          Calendar.Events.remove(calId, targetEv.id);
          removedApiIds[targetEv.id] = true;
        } catch (ignore) {}
      }
      continue;
    }

    var itemUpdatedMs = item.updatedAt ? (Date.parse(item.updatedAt) || 0) : 0;
    if (targetEv && itemUpdatedMs > 0 && targetEv.updated) {
      var remUpdMs = Date.parse(targetEv.updated) || 0;
      if (remUpdMs > itemUpdatedMs + 2000) {
        pushedMapping[item.id] = targetEv.iCalUID || targetEv.id;
        continue;
      }
    }

    var rawTitle = String(item.title || '予定');
    var titleText = (item.isTask && rawTitle.indexOf('✅') !== 0 ? '✅ ' : '') + rawTitle;
    var descLines = [];
    if (item.memo) descLines.push(item.memo);
    if (item.supportBadges && item.supportBadges.length > 0) {
      descLines.push('サポート: ' + item.supportBadges.join(' / '));
    }
    descLines.push('[PAIRCAL_ID:' + item.id + ']');
    var fullDesc = descLines.join('\n');

    var resource = {
      summary: titleText,
      description: fullDesc
    };

    if (item.isAllDay || !item.startTime) {
      var endIncl = (item.endDate && item.endDate > item.date) ? item.endDate : item.date;
      resource.start = { date: item.date };
      resource.end = { date: addDaysYmd_(endIncl, 1) };
    } else {
      var dp = item.date.split('-');
      var y = Number(dp[0]), m = Number(dp[1]) - 1, d = Number(dp[2]);
      var sp = item.startTime.split(':');
      var sh = Number(sp[0] || 9), sm = Number(sp[1] || 0);
      var startDt = new Date(y, m, d, sh, sm, 0);
      var endDt;
      if (item.endTime) {
        var ep = item.endTime.split(':');
        var eh = Number(ep[0]), em = Number(ep[1] || 0);
        var ey = y, emon = m, ed = d;
        if (item.endDate && item.endDate >= item.date) {
          var edp = item.endDate.split('-');
          ey = Number(edp[0]); emon = Number(edp[1]) - 1; ed = Number(edp[2]);
        }
        endDt = new Date(ey, emon, ed, eh, em, 0);
        if (!item.endDate && endDt <= startDt) {
          endDt = new Date(y, m, d + 1, eh, em, 0);
        }
      } else {
        endDt = new Date(startDt.getTime() + 60 * 60 * 1000);
      }
      if (endDt <= startDt) {
        endDt = new Date(startDt.getTime() + 30 * 60 * 1000);
      }
      resource.start = {
        dateTime: Utilities.formatDate(startDt, calTz, "yyyy-MM-dd'T'HH:mm:ssXXX"),
        timeZone: calTz
      };
      resource.end = {
        dateTime: Utilities.formatDate(endDt, calTz, "yyyy-MM-dd'T'HH:mm:ssXXX"),
        timeZone: calTz
      };
    }

    if (item.reminderMinutes !== undefined && item.reminderMinutes !== null) {
      var rMin = Number(item.reminderMinutes);
      if (rMin >= 0 && rMin <= 40320) {
        resource.reminders = {
          useDefault: false,
          overrides: [{ method: 'popup', minutes: rMin }]
        };
      }
    }

    var savedEv = null;
    if (targetEv && targetEv.id) {
      var curStartKey = (targetEv.start && (targetEv.start.date || targetEv.start.dateTime)) || '';
      var curEndKey = (targetEv.end && (targetEv.end.date || targetEv.end.dateTime)) || '';
      var wantStartKey = resource.start.date || resource.start.dateTime || '';
      var wantEndKey = resource.end.date || resource.end.dateTime || '';
      var hasDiff = (targetEv.summary || '') !== titleText ||
        (targetEv.description || '') !== fullDesc ||
        curStartKey !== wantStartKey ||
        curEndKey !== wantEndKey ||
        item.reminderMinutes !== undefined;
      if (hasDiff) {
        savedEv = Calendar.Events.update(resource, calId, targetEv.id);
        for (var ei = 0; ei < eventsList.length; ei++) {
          if (eventsList[ei] && eventsList[ei].id === targetEv.id) {
            eventsList[ei] = savedEv;
            break;
          }
        }
      } else {
        savedEv = targetEv;
      }
    } else {
      savedEv = Calendar.Events.insert(resource, calId);
      if (savedEv && savedEv.id) {
        eventsList.push(savedEv);
      }
    }

    if (savedEv && (savedEv.iCalUID || savedEv.id)) {
      pushedMapping[item.id] = savedEv.iCalUID || savedEv.id;
    }
  }

  // 3. メモリ上の最新一覧からそのまま返却（2回目のAPI取得ゼロ！）
  var remoteList = [];
  for (var k = 0; k < eventsList.length; k++) {
    var ev = eventsList[k];
    if (!ev || !ev.id || ev.status === 'cancelled' || removedApiIds[ev.id]) continue;
    var isAllDay = Boolean(ev.start && ev.start.date);
    var dateStr = '';
    var endDateStr = null;
    var startTimeStr = '';
    var endTimeStr = '';

    if (isAllDay) {
      dateStr = ev.start.date;
      if (ev.end && ev.end.date) {
        var inclEnd = addDaysYmd_(ev.end.date, -1);
        if (inclEnd > dateStr) endDateStr = inclEnd;
      }
    } else if (ev.start && ev.start.dateTime) {
      var sObj = new Date(ev.start.dateTime);
      dateStr = Utilities.formatDate(sObj, calTz, 'yyyy-MM-dd');
      startTimeStr = Utilities.formatDate(sObj, calTz, 'HH:mm');
      if (ev.end && ev.end.dateTime) {
        var eObj = new Date(ev.end.dateTime);
        var eDateStr = Utilities.formatDate(eObj, calTz, 'yyyy-MM-dd');
        if (eDateStr > dateStr) endDateStr = eDateStr;
        endTimeStr = Utilities.formatDate(eObj, calTz, 'HH:mm');
      }
    } else {
      continue;
    }

    var rawDesc = ev.description || '';
    var match = rawDesc.match(/\[PAIRCAL_ID:([^\]]+)\]/);
    var paircalId = (match && match[1]) ? match[1] : '';
    var cleanMemo = rawDesc
      .replace(/\n?\[PAIRCAL_ID:[^\]]+\]/g, '')
      .replace(/(?:^|\n)サポート: [^\n]*/g, '')
      .trim();

    var rawGEventId = ev.iCalUID || ev.id;
    var gEventId = ev.recurringEventId ? (rawGEventId + '__' + dateStr) : rawGEventId;
    var updatedIso = ev.updated || new Date().toISOString();

    remoteList.push({
      googleEventId: gEventId,
      paircalId: paircalId || null,
      title: ev.summary || '(無題の予定)',
      date: dateStr,
      endDate: endDateStr,
      isAllDay: isAllDay,
      startTime: startTimeStr || null,
      endTime: endTimeStr || null,
      memo: cleanMemo || null,
      updatedAt: updatedIso
    });
  }

  return {
    ok: true,
    calendarName: calName,
    calendarApiUsed: true,
    pushedMapping: pushedMapping,
    idMap: pushedMapping,
    remoteEvents: remoteList,
    events: remoteList,
    syncedAt: new Date().toISOString()
  };
}

function applyReminderIfNeeded_(ev, reminderMinutes) {
  try {
    if (!ev) return;
    if (reminderMinutes !== undefined && reminderMinutes !== null) {
      ev.removeAllReminders();
      var min = Number(reminderMinutes);
      if (min >= 0 && min <= 40320) {
        ev.addPopupReminder(min);
      }
    }
  } catch (ignore) {}
}

function normalizeShoppingTaskKey_(rawTitle) {
  var s = String(rawTitle || '').replace(/^(?:🛒|🛍️)\s*/, '').trim();
  if (!s) return '';
  s = s
    .replace(/(?:\s+|×|x|X)*(?:\d+(?:\.\d+)?|[一二三四五六七八九十]+)\s*(?:個|本|袋|箱|パック|玉|束|枚|組|セット|缶|瓶|丁|切れ|ロール|足|冊|尾|匹|株|房|kg|g|ml|mL|L|リットル)$/i, '')
    .replace(/\s*(?:詰め替え(?:用)?|詰替(?:用)?|つめかえ(?:用)?|大容量|特大|徳用)$/, '')
    .replace(/[Ａ-Ｚａ-ｚ０-９]/g, function (ch) { return String.fromCharCode(ch.charCodeAt(0) - 65248); })
    .replace(/[\u30a1-\u30f6]/g, function (ch) { return String.fromCharCode(ch.charCodeAt(0) - 96); })
    .replace(/[\s　・,、。]+/g, '')
    .toLowerCase();
  return s;
}

function fetchAllGoogleTasksMap_(taskLists, completedDays) {
  var items = [];
  var byGoogleTaskId = {};
  var byPairCalId = {};
  var byPairCalIdAll = {};
  var lists = Array.isArray(taskLists) ? taskLists : [];
  var days = Number(completedDays || 14);
  if (!(days > 0)) days = 14;
  // ⚠️ 重要：Google Tasks API は completedMin を渡すと未完了(needsAction)タスクが全件除外される仕様のため、
  // ①未完了タスク(completedMinなし) と ②直近days日間の完了済みタスク(completedMinあり) を必ず別クエリで取得して統合する
  var completedMinIso = new Date(Date.now() - days * 24 * 60 * 60 * 1000).toISOString();

  function addTaskEntry_(t, listId, listTitle) {
    if (!t || !t.id || t.deleted) return;
    if (byGoogleTaskId[t.id]) return;
    var entry = { task: t, listId: listId, listTitle: listTitle || '' };
    items.push(entry);
    byGoogleTaskId[t.id] = entry;
    var notes = t.notes || '';
    var m = notes.match(/\[PAIRCAL_ID:([^\]]+)\]/);
    if (m && m[1]) {
      var pid = m[1];
      if (!byPairCalIdAll[pid]) byPairCalIdAll[pid] = [];
      byPairCalIdAll[pid].push(entry);
      if (!byPairCalId[pid] || (byPairCalId[pid].task.status === 'completed' && t.status !== 'completed')) {
        byPairCalId[pid] = entry;
      }
    }
  }

  for (var li = 0; li < lists.length; li++) {
    var listId = lists[li] && lists[li].id ? lists[li].id : '';
    if (!listId) continue;
    var listTitle = (lists[li] && lists[li].title) ? lists[li].title : '';

    // ① 未完了タスクを全件取得（completedMin を絶対に付けない）
    var openPageToken = null;
    do {
      var openOpts = {
        showCompleted: false,
        showHidden: false,
        maxResults: 100
      };
      if (openPageToken) {
        openOpts.pageToken = openPageToken;
      }
      var openRes = Tasks.Tasks.list(listId, openOpts);
      var openItems = (openRes && openRes.items) ? openRes.items : [];
      for (var oi = 0; oi < openItems.length; oi++) {
        addTaskEntry_(openItems[oi], listId, listTitle);
      }
      openPageToken = openRes && openRes.nextPageToken ? openRes.nextPageToken : null;
    } while (openPageToken);

    // ② 直近の完了済みタスクを取得（スマホ側でチェックした完了状態を反映するため）
    var donePageToken = null;
    do {
      var doneOpts = {
        showCompleted: true,
        showHidden: true,
        completedMin: completedMinIso,
        maxResults: 100
      };
      if (donePageToken) {
        doneOpts.pageToken = donePageToken;
      }
      var doneRes = Tasks.Tasks.list(listId, doneOpts);
      var doneItems = (doneRes && doneRes.items) ? doneRes.items : [];
      for (var di = 0; di < doneItems.length; di++) {
        addTaskEntry_(doneItems[di], listId, listTitle);
      }
      donePageToken = doneRes && doneRes.nextPageToken ? doneRes.nextPageToken : null;
    } while (donePageToken);
  }

  return {
    items: items,
    byGoogleTaskId: byGoogleTaskId,
    byPairCalId: byPairCalId,
    byPairCalIdAll: byPairCalIdAll
  };
}

function syncGoogleTasks_(payload) {
  payload = payload && typeof payload === 'object' ? payload : {};
  if (!isTasksApiAvailable_()) {
    return {
      tasksSupported: false,
      pushedTaskMapping: {},
      remoteTasks: [],
      tasksError: 'GASエディタの「サービス ＋」から Tasks API を追加するとGoogleタスク連携が有効になります。'
    };
  }

  try {
    var listsRes = Tasks.Tasklists.list({ maxResults: 100 });
    var taskLists = (listsRes && listsRes.items) ? listsRes.items.slice() : [];
    // ⚡ 高速化：Tasklists.list() の先頭が常にデフォルトリストのため、空の時のみ Tasklists.get('@default') を呼んで1往復削減
    var defaultListId = (taskLists.length > 0 && taskLists[0].id) ? taskLists[0].id : '@default';
    if (taskLists.length === 0) {
      try {
        var defList = Tasks.Tasklists.get('@default');
        if (defList && defList.id) {
          defaultListId = defList.id;
          taskLists.unshift({ id: defaultListId, title: defList.title || '' });
        }
      } catch (ignore) {}
    }

    // レシピ・冷蔵庫アプリ連携用「買い物リスト」が存在すれば、新規買い物アイテムはそこへ自動登録する
    var listTitleById = {};
    var shoppingListId = '';
    for (var sl = 0; sl < taskLists.length; sl++) {
      var tList = taskLists[sl];
      if (!tList || !tList.id) continue;
      var tTitle = String(tList.title || '').trim();
      listTitleById[tList.id] = tTitle;
      if (tTitle === '買い物リスト') {
        shoppingListId = tList.id;
      } else if (!shoppingListId && /買い物|買う|ショッピング/i.test(tTitle)) {
        shoppingListId = tList.id;
      }
    }

    // ⚡ tasksOnly 高速モード時は完了済み取得幅を直近3日に絞って応答時間を短縮（通常フル同期は14日）
    var completedWindowDays = payload.tasksOnly ? 3 : 14;
    var state = fetchAllGoogleTasksMap_(taskLists, completedWindowDays);
    var removedTaskIds = {};

    // 1. ペアカレで削除されたタスクを Google Tasks から削除（同一 PAIRCAL_ID の重複も含め全件削除）
    var taskDeletions = Array.isArray(payload.taskDeletions) ? payload.taskDeletions : [];
    for (var di = 0; di < taskDeletions.length; di++) {
      var delItem = taskDeletions[di];
      if (!delItem) continue;
      var delTargets = [];
      if (delItem.googleTaskId && state.byGoogleTaskId[delItem.googleTaskId]) {
        delTargets.push(state.byGoogleTaskId[delItem.googleTaskId]);
      }
      if (delItem.id && state.byPairCalIdAll && state.byPairCalIdAll[delItem.id]) {
        var dupDels = state.byPairCalIdAll[delItem.id];
        for (var ddi = 0; ddi < dupDels.length; ddi++) {
          if (delTargets.indexOf(dupDels[ddi]) === -1) delTargets.push(dupDels[ddi]);
        }
      }
      if (delTargets.length > 0) {
        for (var dti = 0; dti < delTargets.length; dti++) {
          var dtEntry = delTargets[dti];
          if (!dtEntry || !dtEntry.task || !dtEntry.task.id || removedTaskIds[dtEntry.task.id]) continue;
          try {
            Tasks.Tasks.remove(dtEntry.listId, dtEntry.task.id);
            removedTaskIds[dtEntry.task.id] = true;
          } catch (ignore) {}
        }
      } else if (delItem.googleTaskId) {
        var delListId = delItem.googleTaskListId || defaultListId;
        if (delListId && !removedTaskIds[delItem.googleTaskId]) {
          try {
            Tasks.Tasks.remove(delListId, delItem.googleTaskId);
            removedTaskIds[delItem.googleTaskId] = true;
          } catch (ignore) {}
        }
      }
    }

    // 2. ペアカレのタスク（追加・編集・完了/未完了）を Google Tasks へ反映
    var taskUpserts = Array.isArray(payload.taskUpserts) ? payload.taskUpserts : [];
    var pushedTaskMapping = {};

    function cleanupDuplicatePairCalTasks_(paircalId, keepTaskId) {
      if (!paircalId || !state.byPairCalIdAll || !state.byPairCalIdAll[paircalId]) return;
      var allEntries = state.byPairCalIdAll[paircalId];
      for (var ci = 0; ci < allEntries.length; ci++) {
        var dupEntry = allEntries[ci];
        if (!dupEntry || !dupEntry.task || !dupEntry.task.id) continue;
        if (dupEntry.task.id === keepTaskId || removedTaskIds[dupEntry.task.id]) continue;
        try {
          Tasks.Tasks.remove(dupEntry.listId, dupEntry.task.id);
          removedTaskIds[dupEntry.task.id] = true;
        } catch (ignore) {}
      }
    }

    for (var ui = 0; ui < taskUpserts.length; ui++) {
      var item = taskUpserts[ui];
      if (!item || !item.id) continue;

      var titleText = (item.title || 'タスク').trim();
      var descLines = [];
      if (item.memo) descLines.push(String(item.memo).trim());
      descLines.push('[PAIRCAL_ID:' + item.id + ']');
      var fullNotes = descLines.join('\n').trim();
      var wantDueDate = item.date ? String(item.date).slice(0, 10) : '';
      var dueIso = wantDueDate ? (wantDueDate + 'T00:00:00.000Z') : null;
      var wantCompleted = Boolean(item.isCompleted);
      var isShoppingPayload = fullNotes.indexOf('[PAIRCAL_SHOPPING:') !== -1;

      var target = (item.googleTaskId && state.byGoogleTaskId[item.googleTaskId]) ||
        state.byPairCalId[item.id] ||
        null;
      if (target && removedTaskIds[target.task.id]) {
        target = null;
      }

      if (!target && item.googleTaskId) {
        try {
          var fallbackListId = item.googleTaskListId || defaultListId;
          var fetched = Tasks.Tasks.get(fallbackListId, item.googleTaskId);
          if (fetched && fetched.id && !fetched.deleted && !removedTaskIds[fetched.id]) {
            target = { task: fetched, listId: fallbackListId, listTitle: listTitleById[fallbackListId] || '' };
            state.items.push(target);
            state.byGoogleTaskId[fetched.id] = target;
          }
        } catch (ignore) {}
      }

      // 新規 insert 前に、同名の既存買い物タスクがあれば再利用して二重作成を防止
      if (!target && isShoppingPayload) {
        var normWantKey = normalizeShoppingTaskKey_(titleText);
        if (normWantKey) {
          for (var si = 0; si < state.items.length; si++) {
            var cand = state.items[si];
            if (!cand || !cand.task || !cand.task.id || removedTaskIds[cand.task.id]) continue;
            var candCompleted = cand.task.status === 'completed';
            if (!wantCompleted && candCompleted) continue;
            var candNotes = cand.task.notes || '';
            var candPidMatch = candNotes.match(/\[PAIRCAL_ID:([^\]]+)\]/);
            if (candPidMatch && candPidMatch[1] && candPidMatch[1] !== item.id) continue;
            if (normalizeShoppingTaskKey_(cand.task.title) === normWantKey) {
              target = cand;
              if (!candCompleted) break;
            }
          }
        }
      }

      if (target) {
        var remUpdatedMs = target.task.updated ? (Date.parse(target.task.updated) || 0) : 0;
        var itemUpdatedMs = item.updatedAt ? (Date.parse(item.updatedAt) || 0) : Date.now();
        if (remUpdatedMs > itemUpdatedMs + 2000) {
          pushedTaskMapping[item.id] = {
            googleTaskId: target.task.id,
            googleTaskListId: target.listId
          };
          cleanupDuplicatePairCalTasks_(item.id, target.task.id);
          continue;
        }

        // 未完了タスクのみ：個人タスク⇔買い物タスクの種別変更時に Google Tasks 側のリストを自動移動
        // （完了済みタスクを移動すると新 googleTaskId が発行され端末間で未完了分身を生むため移動しない）
        var needMoveToShopping = Boolean(!wantCompleted && isShoppingPayload && shoppingListId && target.listId !== shoppingListId);
        var needMoveToDefault = Boolean(!wantCompleted && !isShoppingPayload && shoppingListId && target.listId === shoppingListId && defaultListId && defaultListId !== shoppingListId);
        if (needMoveToShopping || needMoveToDefault) {
          var moveTargetListId = needMoveToShopping ? shoppingListId : defaultListId;
          var moveTaskRes = {
            title: titleText,
            notes: fullNotes,
            status: wantCompleted ? 'completed' : 'needsAction'
          };
          if (dueIso) {
            moveTaskRes.due = dueIso;
          }
          if (wantCompleted) {
            moveTaskRes.completed = target.task.completed || item.updatedAt || new Date().toISOString();
          }
          var movedTask = Tasks.Tasks.insert(moveTaskRes, moveTargetListId);
          if (movedTask && movedTask.id) {
            var oldListId = target.listId;
            var oldTaskId = target.task.id;
            try {
              Tasks.Tasks.remove(oldListId, oldTaskId);
              removedTaskIds[oldTaskId] = true;
            } catch (ignore) {}
            target.task = movedTask;
            target.listId = moveTargetListId;
            target.listTitle = listTitleById[moveTargetListId] || '';
            state.byGoogleTaskId[movedTask.id] = target;
            pushedTaskMapping[item.id] = {
              googleTaskId: movedTask.id,
              googleTaskListId: moveTargetListId
            };
            cleanupDuplicatePairCalTasks_(item.id, movedTask.id);
            continue;
          }
        }

        var curStatus = target.task.status === 'completed';
        var curTitle = (target.task.title || '').trim();
        var curNotes = (target.task.notes || '').trim();
        var curDueDate = target.task.due ? String(target.task.due).slice(0, 10) : '';
        var hasDiff = curTitle !== titleText ||
          curStatus !== wantCompleted ||
          curNotes !== fullNotes ||
          curDueDate !== wantDueDate;

        if (hasDiff) {
          // 読み取り専用プロパティ(etag/selfLink/links/updated/position/hidden等)を除いた最小リソースで更新
          var resObj = {
            id: target.task.id,
            title: titleText,
            notes: fullNotes,
            status: wantCompleted ? 'completed' : 'needsAction'
          };
          if (dueIso) {
            resObj.due = dueIso;
          } else {
            resObj.due = null;
          }
          if (wantCompleted) {
            resObj.completed = target.task.completed || item.updatedAt || new Date().toISOString();
          }
          var updatedTask = Tasks.Tasks.update(resObj, target.listId, target.task.id);
          if (updatedTask && updatedTask.id) {
            target.task = updatedTask;
          }
          pushedTaskMapping[item.id] = {
            googleTaskId: (updatedTask && updatedTask.id) ? updatedTask.id : target.task.id,
            googleTaskListId: target.listId
          };
        } else {
          pushedTaskMapping[item.id] = {
            googleTaskId: target.task.id,
            googleTaskListId: target.listId
          };
        }
        cleanupDuplicatePairCalTasks_(item.id, pushedTaskMapping[item.id].googleTaskId);
      } else {
        var insertListId = (isShoppingPayload && shoppingListId) ? shoppingListId : defaultListId;
        var newTaskRes = {
          title: titleText,
          notes: fullNotes,
          status: wantCompleted ? 'completed' : 'needsAction'
        };
        if (dueIso) {
          newTaskRes.due = dueIso;
        }
        if (wantCompleted) {
          newTaskRes.completed = item.updatedAt || new Date().toISOString();
        }
        var createdTask = Tasks.Tasks.insert(newTaskRes, insertListId);
        if (createdTask && createdTask.id) {
          var createdEntry = {
            task: createdTask,
            listId: insertListId,
            listTitle: listTitleById[insertListId] || ''
          };
          state.items.push(createdEntry);
          state.byGoogleTaskId[createdTask.id] = createdEntry;
          pushedTaskMapping[item.id] = {
            googleTaskId: createdTask.id,
            googleTaskListId: insertListId
          };
        }
      }
    }

    // 3. メモリ上の最新タスクリストをそのまま返却（書き込み後の2回目全件再取得を廃止して約2倍高速化！）
    var remoteTasks = [];

    for (var ri = 0; ri < state.items.length; ri++) {
      var entry = state.items[ri];
      var gt = entry.task;
      if (!gt || !gt.id || removedTaskIds[gt.id]) continue;
      var rawNotes = gt.notes || '';
      var pMatch = rawNotes.match(/\[PAIRCAL_ID:([^\]]+)\]/);
      var pId = (pMatch && pMatch[1]) ? pMatch[1] : null;
      var cleanMemo = rawNotes.replace(/\n?\[PAIRCAL_ID:[^\]]+\]/g, '').trim();
      var dueStr = gt.due ? String(gt.due).slice(0, 10) : null;
      var completedFlag = gt.status === 'completed';

      remoteTasks.push({
        googleTaskId: gt.id,
        googleTaskListId: entry.listId,
        googleTaskListTitle: entry.listTitle || null,
        paircalId: pId,
        title: (gt.title || '').trim() || '(無題のタスク)',
        date: dueStr,
        memo: cleanMemo || null,
        isCompleted: completedFlag,
        completedAt: gt.completed || null,
        updatedAt: gt.updated || gt.completed || new Date().toISOString()
      });
    }

    return {
      tasksSupported: true,
      pushedTaskMapping: pushedTaskMapping,
      remoteTasks: remoteTasks,
      tasksError: null
    };
  } catch (err) {
    return {
      tasksSupported: false,
      pushedTaskMapping: {},
      remoteTasks: [],
      tasksError: String(err && err.message ? err.message : err)
    };
  }
}

function jsonResponse_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj || {}))
    .setMimeType(ContentService.MimeType.JSON);
}
