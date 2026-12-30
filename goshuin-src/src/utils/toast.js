/**
 * アプリ全体の軽量トースト通知を発火するヘルパー
 * @param {string} message 表示メッセージ
 * @param {'info'|'success'|'warn'} tone トーン
 */
export function emitToast(message, tone = 'success') {
  if (!message || typeof window === 'undefined') return;
  window.dispatchEvent(
    new CustomEvent('goshuin-toast', {
      detail: { message, tone, id: Date.now() + Math.random() }
    })
  );
}
