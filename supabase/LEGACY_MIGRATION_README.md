# 旧reservationsテーブルからUUID設計への移行

`schema.sql` の先頭に安全な移行処理を追加済みです。Supabase SQL Editorで `schema.sql` 全体をもう一度実行してください。

SQL全体をトランザクションで囲んでいるため、途中でエラーになった場合は、テーブル名の変更を含む今回の処理がまとめて取り消されます。

移行処理は次の順で動きます。

1. 既存の `reservations.id` が `bigint` か確認します。
2. 中身が空、または予約番号 `TEST-001` の1件だけであることを確認します。
3. 既存の `reservation_items` がある場合は、空であることを確認してから削除します。
4. 古い `reservations` を削除せず、`reservations_legacy_backup` へ名前変更します。
5. UUID版の `reservations` と新しい `reservation_items` を作成します。
6. 商品、権限、予約保存関数、20件上限判定を設定します。

想定外の実データや既存バックアップが見つかった場合は、`MIGRATION_STOPPED` エラーで停止します。その場合はテーブルを手動削除せず、エラー内容を確認してください。
