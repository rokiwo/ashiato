/**
 * Antigravity 更新前自動バックアップスクリプト
 * - アプリやGASを更新する前に実行すると、同日分の更新前スナップショットを
 *   01_ゆうと用 / 02_さや用 / 03_アプリ全体のデータ保存 の3フォルダすべてに保存（同日再実行時は最新で上書き更新）します。
 */
const GAS_URL = 'https://script.google.com/macros/s/AKfycbyY3xqAnhJdvk9gd8Tf1ZU36cp_764ChF9tW7ZGlg8jK5a6y8-9Ssi4EcfB5UfA_dfBCQ/exec';
const PASSCODE = 'yutosaya';
const note = process.argv[2] || 'antigravity_preupdate';

async function main() {
  const res = await fetch(GAS_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'text/plain;charset=utf-8' },
    body: JSON.stringify({
      action: 'preUpdateBackup',
      passcode: PASSCODE,
      note
    }),
    redirect: 'follow'
  });
  const data = await res.json();
  if (!data || !data.ok) {
    console.error('PRE-UPDATE BACKUP FAILED:', JSON.stringify(data));
    process.exit(1);
  }
  const r = data.result || {};
  console.log(`PRE-UPDATE BACKUP OK (${r.date}, note=${r.note}):`);
  console.log('  01_ゆうと用:', JSON.stringify(r.yuto));
  console.log('  02_さや用:', JSON.stringify(r.saya));
  console.log('  03_全体保存:', JSON.stringify(r.fullApp));
}

main().catch((err) => {
  console.error('PRE-UPDATE BACKUP ERROR:', err);
  process.exit(1);
});
