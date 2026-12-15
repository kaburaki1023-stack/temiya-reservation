-- 既存のSupabase商品マスタで、スパイシーツナロール寿司だけを1,200円へ更新します。
-- 48貫セットを含む他商品の価格・予約期限・キャンセル期限は変更しません。
update public.products
set current_price = 1200,
    updated_at = now()
where id = 'spicy';
