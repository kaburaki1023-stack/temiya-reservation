-- 公開前確認用（読み取りのみ）。秘密情報は表示しません。

select id, name, current_price, reserve_days, cancel_days, active
from public.products
where id in ('special', 'mix48', 'spicy')
order by id;

select
  count(*) filter (where reservation_status = 'confirmed') as confirmed_total,
  count(*) filter (
    where reservation_status = 'confirmed'
      and (
        customer_email ilike '%example.%'
        or customer_name like '%テスト%'
        or client_request_id::text like 'c0000000-%'
        or client_request_id::text like 'd0000000-%'
        or client_request_id::text like 'e0000000-%'
      )
  ) as possible_confirmed_tests
from public.reservations;

select
  to_regprocedure('public.create_reservation_v2(uuid,text,text,text,date,time without time zone,text,text,jsonb,boolean)') is not null as idempotent_booking_ready,
  to_regprocedure('public.claim_admin_notification(uuid)') is not null as admin_notification_ready,
  to_regprocedure('public.cancel_reservation(uuid,uuid)') is not null as cancellation_ready,
  exists (
    select 1 from information_schema.columns
    where table_schema = 'public' and table_name = 'reservations' and column_name = 'cancellation_token'
  ) as cancellation_token_ready;
