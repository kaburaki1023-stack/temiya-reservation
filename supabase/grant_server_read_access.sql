-- Temiyaサーバーだけに、予約保存結果を確認するための読み取り権限を付与します。
-- ブラウザ利用者（anon / authenticated）は予約を閲覧できません。

begin;

grant select on public.products to service_role;
grant select on public.reservations to service_role;
grant select on public.reservation_items to service_role;

commit;
