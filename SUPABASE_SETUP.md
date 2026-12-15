# Temiya予約データベースの準備

現時点ではSupabaseへ接続していません。予約ページは従来どおり確認用として動作し、外部へ個人情報を送信しません。

## Supabase側で次に行うこと

1. Supabaseで新しいプロジェクトを作成します。
2. Supabaseの管理画面から「SQL Editor」を開きます。
3. `supabase/schema.sql` の内容をすべてコピーし、SQL Editorへ貼り付けて実行します。
4. 「Table Editor」で `products`、`reservations`、`reservation_items` の3つが作成されたことを確認します。
5. `products` を開き、7商品、価格、予約期限、キャンセル期限が正しいことを確認します。
6. Project SettingsのAPI画面でProject URLを確認します。
7. Secret key（`sb_secret_` で始まるキー）は、HTMLやブラウザ用JavaScriptには貼り付けないでください。チャットにも送らず、公開サーバーの環境変数にだけ保存します。
8. `.env.example` を参考に、公開サーバー側へ `SUPABASE_URL` と `SUPABASE_SECRET_KEY` を設定します。`.env.example` 自体に本物の鍵は書きません。
9. `server/reservation-worker.example.mjs` を公開サーバーのAPIとして組み込みます。この処理だけがSupabaseへアクセスします。
10. APIを公開した後、`dist/reservation.html` の `temiya-reservation-api` を `/api` に設定します。
11. テスト予約を1件だけ行い、`reservations` と `reservation_items` の両方へ保存されたこと、合計金額と商品単価が正しいことを確認します。
12. 本番受付前に、20件目と21件目、予約期限外、キャンセル、個人情報の閲覧権限をテストします。

## 保存設計

- `reservations`：お客様情報、受取日時、合計、支払い・予約状態、キャンセル期限を保存します。
- `reservation_items`：商品ID、商品名、数量、予約時点の単価を保存します。後から商品価格が変わっても過去の予約金額は変わりません。
- `products`：現在の商品価格と期限ルールを管理します。
- `create_reservation`：価格、予約期限、受取時間、1日20件上限をデータベース内で再確認し、予約と商品明細を同時に保存します。

## セキュリティ

- 3テーブルはRLSを有効にし、一般利用者からの直接閲覧・追加を許可していません。
- 保存用関数は `anon` と `authenticated` から実行できません。
- Secret keyはサーバー側だけで使用します。旧service_roleキーは使用しません。
- ブラウザから送られた価格や予約期限は信用せず、データベースの商品表から計算し直します。
- 受取日ごとの処理をロックしてから件数を数えるため、同時予約でも20件を超えにくい設計です。

## 現在は確認用の機能

- 予約完了画面と予約番号
- キャンセル画面
- 確認メール
- オンラインカード決済
- 日ごとの空き状況・受付終了表示

## Supabase接続後に実動作する機能

- 予約と商品明細の保存
- 予約時点の商品名・単価の保存
- サーバー側での予約期限・受取時間・合計金額の再検証
- confirmed予約の1日20件上限
- サーバーが発行する一意の予約番号

Stripe決済、メール送信、管理画面、キャンセル・返金は別工程です。
