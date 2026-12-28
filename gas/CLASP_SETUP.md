# 統合GAS 自動デプロイ（clasp + GitHub Actions）初回セットアップ手順

この設定を**最初の1回だけ**行うと、今後は `gas/ashiato_main_gas.gs` を GitHub の `main` にプッシュするだけで、**既存のWebアプリURLを変えずに自動で新バージョンへ再デプロイ**されます。

## 1. Google Apps Script API を ON にする
1. PCブラウザで [https://script.google.com/home/usersettings](https://script.google.com/home/usersettings) を開く
2. **「Google Apps Script API」を `オン`** にする

## 2. PCで `clasp login` を実行する
PCのターミナル（PowerShell / コマンドプロンプト / macOSターミナル）で以下を実行します：

```bash
npx --yes @google/clasp@2.4.2 login
```

ブラウザが開くので、統合GASを持っているGoogleアカウントでログイン＆許可します。
成功すると、以下のファイルが作成されます：
- Windows: `C:\Users\<ユーザー名>\.clasprc.json`
- Mac/Linux: `~/.clasprc.json`

中身をまるごとコピーしておきます：
- **Windows (PowerShell)**:
  ```powershell
  Get-Content "$HOME\.clasprc.json" -Raw | Set-Clipboard
  ```
- **Mac**:
  ```bash
  cat ~/.clasprc.json | pbcopy
  ```

## 3. GitHub Secrets に3つ登録する
GitHubのリポジトリ画面を開く：
[https://github.com/rokiwo/ashiato/settings/secrets/actions](https://github.com/rokiwo/ashiato/settings/secrets/actions)

**「New repository secret」** から以下の3つを登録します：

| Name | Value |
|---|---|
| `CLASPRC_JSON` | 手順2でコピーした `.clasprc.json` の中身そのまま |
| `GAS_SCRIPT_ID` | GASエディタ左メニュー「プロジェクトの設定（⚙️）」にある **スクリプト ID** |
| `GAS_DEPLOYMENT_ID` | `AKfycbyY3xqAnhJdvk9gd8Tf1ZU36cp_764ChF9tW7ZGlg8jK5a6y8-9Ssi4EcfB5UfA_dfBCQ` |

## 4. 動作テスト（初回1回だけ）
GitHubの **Actions** タブ → 左側の **「Deploy Main GAS (clasp)」** → 右上の **「Run workflow」** を押します。
緑色の ✅ になれば完了です！以降の修正は自動で反映されます。
