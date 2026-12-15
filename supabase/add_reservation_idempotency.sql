begin;

alter table public.reservations
  add column if not exists client_request_id uuid;

create unique index if not exists reservations_client_request_id_key
  on public.reservations (client_request_id)
  where client_request_id is not null;

create or replace function public.create_reservation_v2(
  p_request_key uuid,
  p_customer_name text,
  p_customer_phone text,
  p_customer_email text,
  p_pickup_date date,
  p_pickup_time time,
  p_payment_method text,
  p_notes text,
  p_items jsonb,
  p_payment_verified boolean default false
)
returns table (reservation_id uuid, reservation_number text, total_amount integer, cancel_deadline date)
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_reservation_id uuid := gen_random_uuid();
  v_reservation_number text;
  v_total integer;
  v_reserve_days integer;
  v_cancel_days integer;
  v_item_count integer;
  v_confirmed_count integer;
  v_today date := (now() at time zone 'Asia/Tokyo')::date;
  v_payment_status text;
begin
  if p_request_key is null then
    raise exception using errcode = '22023', message = 'INVALID_REQUEST_KEY';
  end if;

  perform pg_advisory_xact_lock(hashtext('temiya-request:' || p_request_key::text));

  return query
  select r.id, r.reservation_number, r.total_amount, r.cancel_deadline
  from public.reservations r
  where r.client_request_id = p_request_key
  limit 1;
  if found then
    return;
  end if;

  if nullif(trim(p_customer_name), '') is null
     or nullif(trim(p_customer_phone), '') is null
     or nullif(trim(p_customer_email), '') is null then
    raise exception using errcode = '22023', message = 'CUSTOMER_REQUIRED';
  end if;
  if length(trim(p_customer_name)) > 100 or length(trim(p_customer_email)) > 254
     or length(coalesce(p_notes, '')) > 1000 then
    raise exception using errcode = '22023', message = 'INPUT_TOO_LONG';
  end if;
  if trim(p_customer_email) !~* '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$' then
    raise exception using errcode = '22023', message = 'INVALID_EMAIL';
  end if;
  if trim(p_customer_phone) !~ '^[0-9+() -]+$'
     or length(regexp_replace(p_customer_phone, '[^0-9]', '', 'g')) not between 10 and 11 then
    raise exception using errcode = '22023', message = 'INVALID_PHONE';
  end if;
  if p_payment_method not in ('cash', 'online_card') then
    raise exception using errcode = '22023', message = 'INVALID_PAYMENT_METHOD';
  end if;
  if p_payment_method = 'online_card' and not p_payment_verified then
    raise exception using errcode = '22023', message = 'PAYMENT_NOT_VERIFIED';
  end if;
  if p_pickup_date is null or p_pickup_time is null then
    raise exception using errcode = '22023', message = 'PICKUP_REQUIRED';
  end if;
  if p_pickup_time < time '11:00' or p_pickup_time > time '16:00'
     or extract(minute from p_pickup_time)::integer not in (0, 30)
     or extract(second from p_pickup_time) <> 0 then
    raise exception using errcode = '22023', message = 'INVALID_PICKUP_TIME';
  end if;
  if jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) = 0 then
    raise exception using errcode = '22023', message = 'ITEMS_REQUIRED';
  end if;
  if jsonb_array_length(p_items) > 7 then
    raise exception using errcode = '22023', message = 'TOO_MANY_ITEMS';
  end if;
  if exists (
    select 1 from jsonb_to_recordset(p_items) as item(product_id text, quantity integer)
    where item.product_id is null or item.quantity is null or item.quantity < 1 or item.quantity > 20
  ) then
    raise exception using errcode = '22023', message = 'INVALID_ITEM';
  end if;
  if exists (
    select item.product_id from jsonb_to_recordset(p_items) as item(product_id text, quantity integer)
    group by item.product_id having count(*) > 1
  ) then
    raise exception using errcode = '22023', message = 'DUPLICATE_ITEM';
  end if;

  select count(*), sum(product.current_price * item.quantity), max(product.reserve_days), max(product.cancel_days)
  into v_item_count, v_total, v_reserve_days, v_cancel_days
  from jsonb_to_recordset(p_items) as item(product_id text, quantity integer)
  join public.products product on product.id = item.product_id and product.active = true;

  if v_item_count <> jsonb_array_length(p_items) then
    raise exception using errcode = '22023', message = 'PRODUCT_NOT_AVAILABLE';
  end if;
  if p_pickup_date < v_today + v_reserve_days then
    raise exception using errcode = '22023', message = 'RESERVATION_DEADLINE_PASSED';
  end if;

  perform pg_advisory_xact_lock(hashtext('temiya:' || p_pickup_date::text));
  select count(*) into v_confirmed_count
  from public.reservations
  where pickup_date = p_pickup_date and reservation_status = 'confirmed';
  if v_confirmed_count >= 20 then
    raise exception using errcode = 'P0001', message = 'DAILY_LIMIT_REACHED';
  end if;

  v_reservation_number := 'TM-' || to_char(p_pickup_date, 'YYYYMMDD') || '-' || upper(substr(replace(v_reservation_id::text, '-', ''), 1, 6));
  v_payment_status := case when p_payment_method = 'online_card' then 'paid' else 'unpaid' end;

  insert into public.reservations (
    id, client_request_id, reservation_number, customer_name, customer_phone, customer_email,
    pickup_date, pickup_time, total_amount, payment_method, payment_status,
    reservation_status, cancel_deadline, notes
  ) values (
    v_reservation_id, p_request_key, v_reservation_number, trim(p_customer_name), trim(p_customer_phone), lower(trim(p_customer_email)),
    p_pickup_date, p_pickup_time, v_total, p_payment_method, v_payment_status,
    'confirmed', p_pickup_date - v_cancel_days, coalesce(p_notes, '')
  );

  insert into public.reservation_items (reservation_id, product_id, product_name, quantity, unit_price)
  select v_reservation_id, product.id, product.name, item.quantity, product.current_price
  from jsonb_to_recordset(p_items) as item(product_id text, quantity integer)
  join public.products product on product.id = item.product_id and product.active = true;

  return query select v_reservation_id, v_reservation_number, v_total, p_pickup_date - v_cancel_days;
end;
$$;

revoke all on function public.create_reservation_v2(uuid,text,text,text,date,time,text,text,jsonb,boolean)
  from public, anon, authenticated;
grant execute on function public.create_reservation_v2(uuid,text,text,text,date,time,text,text,jsonb,boolean)
  to service_role;

commit;
