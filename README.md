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

`bin/dev` は、強制終了などで残った `tmp/pids/server.pid` を自動で掃除してから Rails を起動します。`bundle exec rails server` でも起動できますが、「A server is already running」と表示された場合は `rm tmp/pids/server.pid` で残骸を削除してください。

## テスト

```sh
bundle exec rails test                 # Rails テスト
node --test test/javascript/*_test.js  # 既存 JavaScript テスト
npm test                               # Vitest
```

`npm run check` で型検査・ESLint・Vitest・既存 JavaScript テスト・Vite ビルドをまとめて実行できます。

### npm スクリプト

| コマンド              | 内容                                            |
| --------------------- | ----------------------------------------------- |
| `npm run build`       | Vite で `app/assets/builds/game_core.js` を生成 |
| `npm run dev`         | Vite の watch ビルド                            |
| `npm run typecheck`   | TypeScript の型検査                             |
| `npm run lint`        | ESLint                                          |
| `npm test`            | Vitest                                          |
| `npm run test:legacy` | 既存 JavaScript テスト                          |
| `npm run check`       | 型検査・Lint・テスト・ビルドを一括実行          |

## TypeScript ゲームコア

- `src/core/` は DOM・Vue・Rails に依存しないゲームルール層です。
- `src/integration/browserAdapter.ts` が `window.PachinkoGameCore` としてブラウザへ公開します。
- `npm run build` で `app/assets/builds/game_core.js` を生成し、Propshaft が配信します。
- 抽選はヘソ入賞時に 1 回だけ実行し、結果を保留に保存します。保留消化時に再抽選しません。
- RUSH 中の右入賞も同じく保留として保存し、保留を 1 個消費するごとに ST を 1 回転消費します。RUSH の払出抽選は当たり保留の消化時に実行します。
- `?core=0` で従来の Rails 抽選へフォールバックできます。`?seed=任意の文字列` で乱数を固定できます。
- コア有効時も Rails セッションは表示用に同期し、`/pachinko/consume` は `draw: false` で呼び出します。

## 遊技ダッシュボード

- `src/core/stats/sessionStats.ts` が投資・打ち出し・払出・大当たり履歴・収支を DOM 非依存で集計します。
- `src/integration/sessionStatsStore.ts` が `window.PachinkoSessionStats` として公開し、`sessionStorage` に保存します。
- 初期持ち玉は 0 玉（初期投資 ¥0）で、「追加投資」は 1 回 ¥1,000（250 玉）です。持ち玉が 0 になると自動発射を止めます。
- 自動発射は 0.6 秒間隔（1 分間 100 発）です。「打ち出し停止」は最低 0.6 秒間は発射を継続し、保留 4 個で自動停止、3 個以下で自動再開します。
- 収支は `差玉 × 4円`、持ち玉は `投資玉 + 払出 + 戻り玉 − 打ち出し` で算出します。RUSH 中の右入賞玉は 1 玉として持ち玉へ戻り、RUSH 保留として蓄積されます。
- RUSH 中も通常時と同じ保留上限 4 個です。保留 1 個の消費ごとに ST を 1 回転消費し、RUSH 中抽選（1/99）を行います。当たり時は ST が 159 回へ戻り、ST が 0 になると残りの RUSH 保留は破棄されます。
- 大当たり時はスペックの `roundCount` を履歴に記録します。初当たりの払出は必ず RUSH CHANCE の結果（成功 `chancePayouts.success` / 失敗 `chancePayouts.miss`）で置き換わり、履歴と収支グラフへ即時反映します。
- リセット時はゲームコアとダッシュボードの両方のセッション保存を消去します。

## パチンコスペック

### ゲームフロー

![パチンコゲームの進行を示すORBIT-01のゲームフロー図。通常時から初当たり、RUSH CHALLENGE成功時または失敗時の流れを示し、通常時は大当たり確率1/399、成功時は10,500発・10RでRUSHへ、失敗時は500発・1Rで通常時へ戻ると示される](public/images/game-flow.png)

| 状態 | 内容 |
| --- | --- |
| 通常時 | 大当たり確率 1/399 |
| 初当たり | 500発・1R。初当たり出玉は必ず500発 |
| RUSH CHALLENGE 成功 | 成功率1/10。10,500発・10Rを獲得してRUSHへ |
| RUSH CHALLENGE 失敗 | 失敗率9/10。500発・1Rを獲得して通常時へ戻る |
| RUSH | ST159回、大当たり確率1/99。右打ち。大当たり後はST159回に再セット |
| RUSH継続率 | 約80.1%（`1 − (98/99)^159` の概算） |

### RUSH中の出玉振り分け

![RUSH中の出玉振り分け](public/images/payout-distribution.svg)

| 出玉 | 振り分け | ラウンド |
| --- | ---: | ---: |
| リセット | 5% | — |
| 1,500発 | 25% | 3R |
| 6,000発 | 50% | 6R |
| 10,500発 | 20% | 10R |

大当たり時のラウンド数は出玉に応じて進みます。初当たり500発は1Rです。


## ドキュメント

- [盤面物理の設定と挙動](docs/pachinko-physics.md)
