# Ruby-Kuiyahaoran

Rails 8.1.4 / Ruby 4.0.6 のパチンコシミュレーター開発用プロジェクトです。盤面の表示、Matter.js による玉の物理演算、ヘソ入賞から抽選までのゲーム進行を段階的に実装しています。

## 必要環境

- Ruby 4.0.6
- Node.js 24 LTS（`.nvmrc` を参照）
- npm

## セットアップ

```sh
bundle install
npm ci
npm run build
```

## 起動

```sh
bin/dev
```

ブラウザで <http://localhost:3000> を開いてください。

`bin/dev` は強制終了などで残った `tmp/pids/server.pid` を自動で掃除してから Rails を起動します。`bundle exec rails server` でも起動できますが、その場合は「A server is already running」と表示されたら `rm tmp/pids/server.pid` で残骸を削除してください。

## テスト

```sh
bundle exec rails test
node --test test/javascript/*_test.js
npm test
```

`npm run check` で型検査・ESLint・Vitest・既存JSテスト・Viteビルドをまとめて実行できます。

## TypeScript ゲームコア

- `src/core/` はDOM・Vue・Railsに依存しないゲームルール層です。
- `src/integration/browserAdapter.ts` が `window.PachinkoGameCore` としてブラウザへ公開します。
- `npm run build` で `app/assets/builds/game_core.js` を生成し、Propshaft が配信します。
- 抽選はヘソ入賞時に1回だけ実行し、結果を保留に保存します。保留消化時に再抽選しません。
- RUSH中の右入賞も同じく保留として保存し、保留を1個消費するごとにSTを1回転消費します。RUSHの払出抽選は当たり保留の消化時に実行します。
- `?core=0` で従来のRails抽選へフォールバックできます。`?seed=任意の文字列` で乱数を固定できます。
- コア有効時も Rails セッションは表示用に同期し、`/pachinko/consume` は `draw: false` で呼び出します。

## 遊技ダッシュボード

- `src/core/stats/sessionStats.ts` が投資・打ち出し・払出・大当たり履歴・収支をDOM非依存で集計します。
- `src/integration/sessionStatsStore.ts` が `window.PachinkoSessionStats` として公開し、`sessionStorage` に保存します。
- 初期持ち玉は0玉（初期投資¥0）で、「追加投資」は1回 ¥1,000（250玉）です。持ち玉が0になると自動発射を止めます。
- 自動発射は0.6秒間隔（1分間100発）です。「打ち出し停止」は最低0.6秒間は発射を継続し、保留4個で自動停止、3個以下で自動再開します。
- 収支は `差玉 × 4円`、持ち玉は `投資玉 + 払出 + 戻り玉 − 打ち出し` で算出します。RUSH中の右入賞玉は1玉として持ち玉へ戻り、RUSH保留として蓄積されます。
- RUSH中も通常時と同じ保留上限4個です。保留1個の消費ごとにSTを1回転消費し、RUSH中抽選（1/99）を行います。当たり時はSTが159回へ戻り、STが0になると残りのRUSH保留は破棄されます。
- 大当たり時はスペックの `roundCount` を履歴に記録します。初当たりの払出は必ずRUSH CHANCEの結果（成功 `chancePayouts.success` / 失敗 `chancePayouts.miss`）で置き換わり、履歴と収支グラフへ即時反映します。
- リセット時はゲームコアとダッシュボードの両方のセッション保存を消去します。

## パチンコスペック

1/399 10凸 81%

デカへそ

初当たり 90% 500発 10% 10500発

右 159回転 1/99

右出玉 25% 1500 50% 6000 5% リセット 20% 10500+@

1図柄 ひかる
2図柄　せいご
3図柄　清田
4図柄　亮太
5図柄　聖
6図柄　岩崎晴也
7図柄　おがゆう
8図柄　野崎
9図柄　こがゆう

## ドキュメント

- 盤面物理の設定と挙動: `docs/pachinko-physics.md`
