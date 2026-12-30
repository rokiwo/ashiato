import React, { createContext, useContext, useState, useRef, useEffect, useCallback, useMemo } from 'react';

const BackHandlerContext = createContext(null);

/**
 * Androidの物理・ジェスチャー戻るボタンやブラウザの戻る操作で
 * 意図せずアプリが終了してホーム画面に戻ってしまうのを防ぐ集中管理プロバイダー
 */
export function BackHandlerProvider({ children, activeTab, setActiveTab }) {
  const [isExitConfirmOpen, setIsExitConfirmOpen] = useState(false);
  const stackRef = useRef([]);
  const isExitingRef = useRef(false);

  const activeTabRef = useRef(activeTab);
  activeTabRef.current = activeTab;

  const setActiveTabRef = useRef(setActiveTab);
  setActiveTabRef.current = setActiveTab;

  const isExitConfirmOpenRef = useRef(isExitConfirmOpen);
  isExitConfirmOpenRef.current = isExitConfirmOpen;

  const pushGuard = useCallback(() => {
    try {
      window.history.pushState({ appGuard: Date.now() }, '', window.location.href);
    } catch {
      // ignore SecurityError / rate limits
    }
  }, []);

  // 終了確認モーダルでユーザーが「アプリを閉じる」を明示的に選んだ際にガードを解除する
  const allowExitNavigation = useCallback(() => {
    isExitingRef.current = true;
    setTimeout(() => {
      isExitingRef.current = false;
    }, 1000);
  }, []);

  // モーダルやシートが開いた時に戻るアクションをスタックに登録する関数
  const registerHandler = useCallback((id, onBackRef, priority = 10) => {
    if (!id) return () => {};

    const alreadyRegistered = stackRef.current.some((item) => item.id === id);
    stackRef.current = stackRef.current.filter((item) => item.id !== id);
    stackRef.current.push({ id, onBackRef, priority });
    stackRef.current.sort((a, b) => a.priority - b.priority);

    // 新規登録時のみガードステートを1回だけ積む（再レンダー毎の pushState 増殖を防止）
    if (!alreadyRegistered) {
      pushGuard();
    }

    return () => {
      stackRef.current = stackRef.current.filter((item) => item.id !== id);
    };
  }, [pushGuard]);

  useEffect(() => {
    pushGuard();

    const handlePopState = () => {
      // ユーザーが「アプリを閉じる」を実行した場合は履歴戻りを妨害しない
      if (isExitingRef.current) {
        return;
      }

      // 1. 「アプリ終了確認アナウンス」が開いていれば閉じる（キャンセル）
      if (isExitConfirmOpenRef.current) {
        setIsExitConfirmOpen(false);
        pushGuard();
        return;
      }

      // 2. 開いているモーダルやシートがあれば、最前面のものを1つだけ閉じる
      if (stackRef.current.length > 0) {
        const top = stackRef.current.pop();
        const fn = typeof top?.onBackRef === 'function' ? top.onBackRef : top?.onBackRef?.current;
        if (typeof fn === 'function') {
          try {
            fn();
          } catch (err) {
            console.error('Error executing back handler:', err);
          }
        }
        pushGuard();
        return;
      }

      // 3. マップ以外のタブにいる場合はマップ（ホーム）に戻る
      if (activeTabRef.current !== 'map') {
        if (typeof setActiveTabRef.current === 'function') {
          setActiveTabRef.current('map');
        }
        pushGuard();
        return;
      }

      // 4. マップ最上位画面で戻る操作された場合は終了確認アナウンスを表示
      setIsExitConfirmOpen(true);
      pushGuard();
    };

    window.addEventListener('popstate', handlePopState);
    return () => {
      window.removeEventListener('popstate', handlePopState);
    };
  }, [pushGuard]);

  const contextValue = useMemo(
    () => ({
      registerHandler,
      isExitConfirmOpen,
      setIsExitConfirmOpen,
      pushGuard,
      allowExitNavigation
    }),
    [registerHandler, isExitConfirmOpen, pushGuard, allowExitNavigation]
  );

  return (
    <BackHandlerContext.Provider value={contextValue}>
      {children}
    </BackHandlerContext.Provider>
  );
}

/**
 * 各モーダル・シートが簡単に戻るボタンに連動できるカスタムフック
 * ★onBack を ref 保持することで、インライン関数を渡しても毎レンダーの pushState 暴発を完全防止
 */
export function useBackHandler({ id, isOpen, onBack, priority = 10 }) {
  const ctx = useContext(BackHandlerContext);
  const onBackRef = useRef(onBack);
  onBackRef.current = onBack;

  useEffect(() => {
    if (!ctx || !isOpen) return;
    return ctx.registerHandler(id, onBackRef, priority);
  }, [ctx, id, isOpen, priority]);
}

export function useBackHandlerContext() {
  return useContext(BackHandlerContext);
}
