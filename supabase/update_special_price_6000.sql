begin;

-- Temiya特製オードブルの現在価格だけを6,000円へ変更します。
-- 過去の予約明細は予約時点の単価を保持するため変更されません。
update public.products
set current_price = 6000
where id = 'special'
  and name = 'Temiya特製オードブル';

commit;
