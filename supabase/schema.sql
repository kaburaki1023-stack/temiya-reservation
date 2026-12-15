begin;

create extension if not exists pgcrypto;

-- 旧reservations.idがbigintの場合だけ、安全確認後にバックアップへ退避します。
-- TEST-001以外の行がある場合は何も変更せずエラーで停止します。
do $$
declare
  v_id_type text;
  v_total bigint;
  v_non_test bigint;
  v_items bigint;
  v_index record;
begin
  select data_type into v_id_type
  from information_schema.columns
  where table_schema = 'public' and table_name = 'reservations' and column_name = 'id';

  if v_id_type = 'bigint' then
    if to_regclass('public.reservations_legacy_backup') is not null then
      raise exception 'MIGRATION_STOPPED: reservations_legacy_backup already exists';
    end if;

    select count(*), count(*) filter (where reservation_number is distinct from 'TEST-001')
    into v_total, v_non_test
    from public.reservations;

    if v_total > 1 or v_non_test > 0 then
      raise exception 'MIGRATION_STOPPED: reservations contains data other than TEST-001';
    end if;

    if to_regclass('public.reservation_items') is not null then
      execute 'select count(*) from public.reservation_items' into v_items;
      if v_items > 0 then
        raise exception 'MIGRATION_STOPPED: reservation_items is not empty';
      end if;
      drop table public.reservation_items;
    end if;

    alter table public.reservations rename to reservations_legacy_backup;

    -- 古い主キー・ユニーク索引名が、新テーブル作成時に衝突しないよう変更します。
    for v_index in
      select indexname from pg_indexes
      where schemaname = 'public' and tablename = 'reservations_legacy_backup'
    loop
      execute format(
        'alter index public.%I rename to %I',
        v_index.indexname,
        left(v_index.indexname || '_legacy', 63)
      );
    end loop;

    alter table public.reservations_legacy_backup enable row level security;
    revoke all on public.reservations_legacy_backup from anon, authenticated;
    raise notice 'Legacy bigint reservations table was preserved as reservations_legacy_backup';
  elsif v_id_type is not null and v_id_type <> 'uuid' then
    raise exception 'MIGRATION_STOPPED: unsupported reservations.id type: %', v_id_type;
  end if;
end;
$$;

create table if not exists public.products (
  id text primary key,
  name text not null,
  current_price integer not null check (current_price >= 0),
  reserve_days integer not null check (reserve_days between 0 and 30),
  cancel_days integer not null check (cancel_days between 0 and 30),
  active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.reservations (
  id uuid primary key default gen_random_uuid(),
  reservation_number text not null unique,
  received_at timestamptz not null default now(),
  customer_name text not null,
  customer_phone text not null,
  customer_email text not null,
  pickup_date date not null,
  pickup_time time not null,
  total_amount integer not null check (total_amount >= 0),
  payment_method text not null check (payment_method in ('cash', 'online_card')),
  payment_status text not null check (payment_status in ('unpaid', 'paid', 'refunded')),
  reservation_status text not null default 'confirmed' check (reservation_status in ('confirmed', 'cancelled')),
  cancel_deadline date not null,
  notes text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.reservation_items (
  id bigint generated always as identity primary key,
  reservation_id uuid not null references public.reservations(id) on delete cascade,
  product_id text not null references public.products(id) on update cascade,
  product_name text not null,
  quantity integer not null check (quantity between 1 and 20),
  unit_price integer not null check (unit_price >= 0),
  line_total integer generated always as (quantity * unit_price) stored,
  created_at timestamptz not null default now()
);

create index if not exists reservations_confirmed_pickup_date_idx
  on public.reservations (pickup_date)
  where reservation_status = 'confirmed';
create index if not exists reservation_items_reservation_id_idx
  on public.reservation_items (reservation_id);

insert into public.products (id, name, current_price, reserve_days, cancel_days)
values
  ('special', 'Temiya特製オードブル', 6000, 4, 3),
  ('oshi30', '押し寿司オードブル30貫', 5000, 3, 2),
  ('mix48', '押し寿司&ロール寿司48貫', 7000, 3, 2),
  ('aburi', '炙り押し寿司（8貫）', 1300, 2, 2),
  ('california', '炙りカリフォルニアロール寿司（8貫）', 1300, 2, 2),
  ('aburiMix', '炙り押し寿司&炙りカリフォルニアロール寿司（8貫）', 1400, 2, 2),
  ('spicy', 'スパイシーツナロール寿司（8貫）', 1100, 2, 2)
on conflict (id) do update set
  name = excluded.name,
  current_price = excluded.current_price,
  reserve_days = excluded.reserve_days,
  cancel_days = excluded.cancel_days,
  active = true,
  updated_at = now();

create or replace function public.set_updated_at()
returns trigger language plpgsql as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

drop trigger if exists products_set_updated_at on public.products;
create trigger products_set_updated_at before update on public.products
for each row execute function public.set_updated_at();
drop trigger if exists reservations_set_updated_at on public.reservations;
create trigger reservations_set_updated_at before update on public.reservations
for each row execute function public.set_updated_at();

alter table public.products enable row level security;
alter table public.reservations enable row level security;
alter table public.reservation_items enable row level security;

revoke all on public.products from anon, authenticated;
revoke all on public.reservations from anon, authenticated;
revoke all on public.reservation_items from anon, authenticated;

-- サーバー側の保存確認・管理処理に必要な読み取り権限です。
-- ブラウザ利用者（anon / authenticated）には付与しません。
grant select on public.products to service_role;
grant select on public.reservations to service_role;
grant select on public.reservation_items to service_role;

create or replace function public.create_reservation(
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
    id, reservation_number, customer_name, customer_phone, customer_email,
    pickup_date, pickup_time, total_amount, payment_method, payment_status,
    reservation_status, cancel_deadline, notes
  ) values (
    v_reservation_id, v_reservation_number, trim(p_customer_name), trim(p_customer_phone), lower(trim(p_customer_email)),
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

create or replace function public.get_daily_availability(p_pickup_date date)
returns table (confirmed_count integer, capacity integer, available boolean)
language sql
security definer
set search_path = public, pg_temp
as $$
  select count(*)::integer, 20, count(*) < 20
  from public.reservations
  where pickup_date = p_pickup_date and reservation_status = 'confirmed';
$$;

revoke all on function public.create_reservation(text,text,text,date,time,text,text,jsonb,boolean) from public, anon, authenticated;
revoke all on function public.get_daily_availability(date) from public, anon, authenticated;
grant execute on function public.create_reservation(text,text,text,date,time,text,text,jsonb,boolean) to service_role;
grant execute on function public.get_daily_availability(date) to service_role;

commit;
