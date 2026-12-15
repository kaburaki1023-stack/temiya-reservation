-- 接続確認用：実行するとテスト予約を1件だけ保存します。
-- 同じSQLを繰り返し実行すると、その回数だけ予約が増えるため1回だけ実行してください。

create temporary table temiya_test_result as
select *
from public.create_reservation(
  p_customer_name      => 'Temiya 接続テスト',
  p_customer_phone     => '09000000000',
  p_customer_email     => 'supabase-connection-test@example.invalid',
  p_pickup_date        => (now() at time zone 'Asia/Tokyo')::date + 7,
  p_pickup_time        => time '12:00',
  p_payment_method     => 'cash',
  p_notes              => 'Supabase接続確認用テスト予約',
  p_items              => jsonb_build_array(
    jsonb_build_object('product_id', 'aburi', 'quantity', 1),
    jsonb_build_object('product_id', 'spicy', 'quantity', 2)
  ),
  p_payment_verified   => false
);

select
  r.id,
  r.reservation_number,
  r.customer_name,
  r.pickup_date,
  r.pickup_time,
  r.total_amount,
  r.payment_method,
  r.payment_status,
  r.reservation_status,
  r.cancel_deadline,
  jsonb_agg(
    jsonb_build_object(
      'product_id', i.product_id,
      'product_name', i.product_name,
      'quantity', i.quantity,
      'unit_price', i.unit_price,
      'line_total', i.line_total
    ) order by i.product_id
  ) as reservation_items
from temiya_test_result t
join public.reservations r on r.id = t.reservation_id
join public.reservation_items i on i.reservation_id = r.id
group by
  r.id,
  r.reservation_number,
  r.customer_name,
  r.pickup_date,
  r.pickup_time,
  r.total_amount,
  r.payment_method,
  r.payment_status,
  r.reservation_status,
  r.cancel_deadline;
