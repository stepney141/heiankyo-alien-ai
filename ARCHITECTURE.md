# 公式ウェブ版と自動プレイの構成

このアプリは、[公式サイトの「ゲーム開始」](https://www.heiankyo-alien.com/gameplay)と同じ配信元からゲームを読み込み、**ROOM 1（1人用）** を手元のブラウザで実行します。
ほかのプレイヤーと盤面を共有するルームには接続せず、得点も公式ランキングに送信しません。

ゲームの読み込みが終わると、このアプリが同じタブに操作パネルを追加します。
別のページに移動しないため、アドレスバーには公式版のURLが残ります。
通常のブラウザで同じURLを開いても、そのパネルは表示されません。

## プログラムの実行場所

`npm start` を実行すると、手元のパソコンで Node.js が [play.js](play.js) を読み込みます。
このプログラムは、ブラウザを自動操作するライブラリ **Playwright** を使って専用の Chromium を起動します。
公式ゲームと自動操作を担う人工知能（AI）は、同じタブの中で動きます。

```mermaid
flowchart TB
    server["公式の配信サーバー"]
    subgraph local["手元のパソコン"]
        runner["Node.js と Playwright"]
        subgraph tab["Chromium のタブ"]
            game["公式ゲーム"]
            bot["自動プレイの処理"]
            panel["操作パネル"]
        end
        files["プレイ記録（runs/）"]
    end
    server -->|ゲーム本体と画像| game
    runner <-->|起動と結果の取得| bot
    game <-->|盤面の取得とキー入力| bot
    bot <-->|得点の表示と速度変更| panel
    runner -->|保存| files
```

ゲーム本体は、ブラウザ内でプログラムを実行するための技術 **WebAssembly** を使っています。
敵の動き、当たり判定、得点計算は公式ゲームが処理します。
AIがどの情報を使って行動を選ぶかは、[アルゴリズムの解説](ALGORITHM.md)にまとめています。

## ROOM 1の指定と通信の制限

公式版のルーム選択画面では、ROOM 1〜3が1人用で、ROOM 4、5、6がそれぞれ2人、4人、6人用です。
このアプリはルーム選択画面を経由せず、ゲームの配信先 `https://heiankyo-alien.hyperware.workers.dev/wasm/browser/` を直接開きます。
[src/browser.js](src/browser.js) の `gameUrl()` が、起動時のURLにルーム番号やプレイ方法を指定するパラメータを付けます。

| 主な起動条件 | 役割 |
| --- | --- |
| `room=simple-1` | 公式版でROOM 1に割り当てられた識別子を指定します。 |
| `local=1` | 手元の端末でゲームを進めます。 |
| `play=pc` と `autostart=1` | パソコン向けの操作方法でゲームを自動開始します。 |
| `debug=1` と `step=1` | デバッグ機能を有効にし、ゲームを1フレームずつ進められる状態にします。 |

自動操作を始める前に、[src/driver.js](src/driver.js) は起動条件に加えて、実際のプレイヤー数が1人で、ほかの端末との同期が無効になっていることを確認します。
ゲームがフレーム送りを待っている状態も確認し、条件を満たさなければ操作を中止します。

公式版 v0.40.32 は、ローカルモードでもハイスコア登録用の通信を試みました。
そこで、ページを開く前に Playwright で通信先とリクエストの種類を制限します。
公式の配信元からゲームのページや画像などを取得する `GET` リクエストだけを許可します。
得点の送信や、協力プレイで双方向通信に使う WebSocket 接続は遮断します。
通常のブラウザで同じURLを開いた場合には、このアプリによる通信制限は適用されません。

## 操作パネルの表示

[src/browser.js](src/browser.js) の `bundle()` は、自動操作とパネル表示に必要なコードを1本の JavaScript にまとめます。
公式ゲームが起動すると、`openGame()` が [Playwright の `page.addScriptTag()`](https://playwright.dev/docs/api/class-page#page-add-script-tag) を使って、そのコードを開いているページに追加します。

```js
await page.addScriptTag({ content: script });
return page.evaluate(options => window.heianAI.start(options), options);
```

ブラウザは、ページを構成する要素をツリー構造で管理しています。
この構造をプログラムから扱う仕組みを **DOM（Document Object Model）** と呼びます。
[src/panel.js](src/panel.js) はこの仕組みを使い、公式のゲーム画面を囲む `.page-shell` に操作パネル `aside#pilot` を追加します。
コードのうち、パネルを作成してページに追加する部分を抜き出すと次のようになります。

```js
const el = document.createElement('aside');
el.id = 'pilot';
// ボタンや得点欄などを組み立てる処理は省略
document.querySelector('.page-shell').append(el);
```

[src/panel.css](src/panel.css) が画面の幅に応じて、パネルをゲーム画面の右側か下側に配置します。
公式サーバー上のファイルは変わらず、ページを再読み込みすると追加したパネルは消えます。
画面を開かずに実行する `--headless` では、パネルを作らずに自動操作を続けます。

## 1フレームの処理と記録

[src/game.js](src/game.js) は、公式ゲームが JavaScript に公開している関数からプレイヤーや敵の座標、穴の状態、得点を読み取ります。
例えば、得点の表示には `_HeianCanvasPlayerScore(0)` の戻り値を100倍した値を使います。

操作できるときは、AIが選んだ行動に応じてキー入力をゲームに送ります。
移動には方向キーを使い、穴を掘るときはZキー、埋めるときはXキーを方向キーと同時に押します。
続いて `window.HeianBrowserHost.stepFrame()` でゲームを1フレーム進め、押したキーを離してから盤面を読み直します。

操作パネルの「一時停止」は、このフレーム送りを止めます。
「4倍」や「最速」では、同じ処理を短い間隔で繰り返すため、早送り中も各フレームで盤面を確認できます。

ブラウザは操作履歴や画面をまとめて Node.js に返します。[play.js](play.js) が `runs/` にプレイごとのディレクトリを作り、[src/record.js](src/record.js) がそこに[プレイ記録](README.md#プレイ記録の保存)を保存します。
標準では [src/video.js](src/video.js) が FFmpeg を使ってゲーム画面を動画に変換し、集計の `play.json` と同じディレクトリに `play.mp4` を保存します。
終了画像と録画には公式ゲームの描画領域 `canvas#heian-canvas` だけを使うため、その外にある操作パネルは映りません。

## 公式版での確認結果

2026年12月12日に公式ウェブ版 v0.40.32 で、操作パネルを追加する前後のページと通信を調べました。

| 確認した項目 | 観測結果 |
| --- | --- |
| プレイヤー数と同期 | プレイヤーは1人で、ほかの端末との同期は無効でした。WebSocket 接続は0件でした。 |
| ハイスコア登録 | 公式ゲームが試みた `POST /simple-rooms/high-score-session` をブラウザ側で遮断しました。 |
| 操作パネルの追加 | 追加前後でURLは変わらず、同じ `canvas` 要素にゲームを描画していました。再読み込みでパネルは消えました。 |
| プレイ中の通信 | 自動操作の開始から1,200点に達するまで、追加の通信要求は0件でした。 |
| 読み込み後のオフライン実行 | 別の試行でゲームの読み込み後に通信を遮断しても、1,200点に達しました。 |

起動時には公式版を取得するためにインターネット接続が必要です。
公式版の更新後は、`npm test` で[通信を許可する条件](test/browser.test.js)を、`npm run test:live` で[公式版での入力、得点、パネル操作](scripts/live.js)を確認できます。
