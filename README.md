# 車いすおでかけマップ

**車いすで使えるトイレ・駐車場・飲食店を、まとめて1回で探せる**無料のWebアプリです。
スマホのブラウザで開いて、そのまま「ホーム画面に追加」すればアプリのように使えます。

- 🚻 **車いす対応トイレ**（公衆トイレのほか、駅・お店・施設の中の車いすトイレも）
- 🅿️ **駐車場**（「♿ 車いす用区画あり」の駐車場は色を濃くして目立たせます）
- 🍴 **車いすで入りやすい飲食店**（店内に車いすトイレがあるお店は「🚻 店内に車いすトイレ」と表示）

サーバーは使っていません。データはすべて無料の公開サービスから、その場で取ってきます。

---

## 使い方

1. **場所を決める**
   - 地名・駅名を入れて「🔍 探す」（例：下関駅、東京駅、清水寺）
   - または「📍 現在地のまわりを探す」（はじめに位置情報の許可を聞かれます）
2. **範囲を選ぶ**：500m／1km／2km（場所が決まったあとに押すと、その範囲で探しなおします）
3. **結果を見る**
   - 地図：🚻青・🅿️紫・🍴オレンジのピン。色が塗りつぶしのピンは「いちばん条件がいい」場所です
   - リスト：近い順。上のタブで「トイレ」「駐車場」「飲食店」に絞りこめます
   - 「◎（車いすでOK）だけ表示」「♿ 車いす用区画ありだけ表示」のチェックで、さらに絞れます
   - 「🧭 Googleマップでナビ」で道案内、「📞 電話で確認」でお店に電話できます（電話番号が登録されている場合）
4. 地図を動かすと「🔄 地図の真ん中で探しなおす」ボタンが出ます

### マークの意味

| マーク | 意味 |
|---|---|
| ◎ 車いすでOK | 段差がなく、車いすのまま入れて中も動ける、と登録されている |
| △ 一部OK | 小さな段差がある・一部だけ使える・手伝いがあれば入れる、など条件つき |
| ♿ 車いす用区画あり | 駐車場に車いすマークの広い区画がある |
| 🚻 店内に車いすトイレ | そのお店の中に車いすで使えるトイレがある |

> ⚠️ 情報は OpenStreetMap にボランティアが登録した内容です。古かったり、まちがっていたりすることがあります。**行く前にお店や施設に確認**してください。
> 登録が少ない地域では、実際にはあっても出てこないことがあります（例：下関駅1km → トイレ1件・駐車場12件、東京駅1km → トイレ46件・駐車場46件・飲食店168件）。

---

## 使っている無料サービス

| 用途 | サービス | ひとこと |
|---|---|---|
| 地名・駅名 → 位置 | Nominatim（OpenStreetMap）→ 国土地理院の住所検索 | 1秒に1回までのルールを守っています |
| トイレ・駐車場・飲食店 | Overpass API（OpenStreetMap） | 「探す」を押したときだけ、3種類を**1回のリクエスト**にまとめて取得 |
| 背景の地図 | 国土地理院タイル（国内）／OpenStreetMapタイル（海外） | |

- Overpass は、応答の速い **maps.mail.ru（VK Maps 提供）** を先に使います。混んでいる・落ちているときだけ、待ち時間をのばしながら（1.5秒→3秒→6秒→10秒）本家 **overpass-api.de** と交互に聞き直します（最大5回）。2026年12月の確認では、どちらのサーバーも混雑でエラーを返すことがよくありました。それでもだめなときは「1分ほど待ってからもう一度」と表示します。
- 同じ場所・同じ範囲を5分以内にもう一度探したときは、前の結果を使います（サーバーに負担をかけないため）。
- 出典表記「© OpenStreetMap contributors」は、地図の右下とページの一番下に出しています。**消さないでください**（OpenStreetMap の利用条件です）。

---

## パソコンで試す（ローカル）

Python が入っていれば、このフォルダで次を実行して、ブラウザで http://localhost:8766 を開きます。

```powershell
python -m http.server 8766 --directory "C:\Users\shiro\パパ旅企画\barrier-free-map"
```

※ ファイルをダブルクリックで開く（file://）と、ホーム画面追加などが動きません。必ず上の方法で開いてください。

---

## GitHub Pages で公開する手順

旅のしおりアプリ（https://kakubee-1.github.io/shiori-app/）と同じやり方です。

1. GitHub で新しいリポジトリを作る（例：`barrier-free-map`、Public）
2. このフォルダの中身をそのリポジトリに入れる（push する）
   ```powershell
   cd "C:\Users\shiro\パパ旅企画\barrier-free-map"
   ```
   ```powershell
   git init; git add .; git commit -m "車いすおでかけマップ 初版"
   ```
   ```powershell
   git branch -M main; git remote add origin https://github.com/kakubee-1/barrier-free-map.git; git push -u origin main
   ```
3. GitHub のリポジトリ画面 → **Settings** → **Pages** → 「Branch」を `main` ／ `/ (root)` にして **Save**
4. 1〜2分待つと `https://kakubee-1.github.io/barrier-free-map/` で開けるようになります

### 更新するとき

ファイルを直したら、`sw.js` の1行目近くにある `VERSION = 'bfmap-v1.0.0'` の数字を上げてから push してください（スマホに古い画面が残るのを防ぎます）。

---

## ファイル構成

```
barrier-free-map/
├─ index.html            画面
├─ css/app.css           見た目（スマホ優先・大きめの文字とボタン）
├─ js/osm.js             データ取得（場所の検索・Overpass）と、種類分け・表示用の整理
├─ js/app.js             画面の動き（地図・リスト・タブ・絞り込み）
├─ sw.js                 オフライン用（アプリ本体と見た地図を保存）
├─ manifest.webmanifest  ホーム画面に追加するための設定
└─ icons/                アプリのアイコン
```

### どんなデータを拾っているか（くわしい人向け）

- トイレ：`amenity=toilets` かつ `wheelchair=yes|limited|designated`、または `toilets:wheelchair=yes|limited|designated`（駅・お店などの中のトイレも含む）
- 駐車場：`amenity=parking`（`access=private|no` は除く）と、`amenity=parking_space` + `parking_space=disabled`。
  `capacity:disabled`・`parking_space=disabled`・`wheelchair=yes` があれば「♿ 車いす用区画あり」
- 飲食店：`amenity=restaurant|cafe|fast_food|food_court` かつ `wheelchair=yes|limited|designated`。
  `toilets:wheelchair=yes` なら「🚻 店内に車いすトイレ」。入口の情報がなく車いすトイレだけ登録されているお店は「トイレ」に入れています
- 営業時間 `opening_hours`、電話 `phone`、料金 `fee`、台数 `capacity`、高さ制限 `maxheight`、おむつ替え台 `changing_table` があれば表示

## クレジット

- 地図データ：© [OpenStreetMap contributors](https://www.openstreetmap.org/copyright)（ODbL）
- 背景地図：[国土地理院](https://maps.gsi.go.jp/development/ichiran.html)
- 地図ライブラリ：[Leaflet](https://leafletjs.com/)
