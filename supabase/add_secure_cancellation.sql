begin;

-- 予約番号だけではキャンセルできないよう、予約ごとの秘密トークンを持たせます。
alter table public.reservations
  add column if not exists cancellation_token uuid default gen_random_uuid();

update public.reservations
set cancellation_token = gen_random_uuid()
where cancellation_token is null;

alter table public.reservations
  alter column cancellation_token set default gen_random_uuid(),
  alter column cancellation_token set not null;

create unique index if not exists reservations_cancellation_token_key
  on public.reservations (cancellation_token);

create or replace function public.get_reservation_cancellation_token(
  p_reservation_id uuid,
  p_request_key uuid
)
returns uuid
language sql
security definer
set search_path = public, pg_temp
as $$
  select cancellation_token
  from public.reservations
  where id = p_reservation_id and client_request_id = p_request_key
  limit 1;
$$;

create or replace function public.cancel_reservation(
  p_reservation_id uuid,
  p_cancellation_token uuid
)
returns table (reservation_number text, reservation_status text)
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_reservation public.reservations%rowtype;
  v_today date := (now() at time zone 'Asia/Tokyo')::date;
begin
  select * into v_reservation
  from public.reservations
  where id = p_reservation_id and cancellation_token = p_cancellation_token
  for update;

  if not found then
    raise exception using errcode = '22023', message = 'RESERVATION_NOT_FOUND';
  end if;

  if v_reservation.reservation_status = 'cancelled' then
    return query select v_reservation.reservation_number, 'cancelled'::text;
    return;
  end if;

  if v_today > v_reservation.cancel_deadline then
    raise exception using errcode = '22023', message = 'CANCELLATION_DEADLINE_PASSED';
  end if;

  update public.reservations
  set reservation_status = 'cancelled', updated_at = now()
  where id = v_reservation.id;

  return query select v_reservation.reservation_number, 'cancelled'::text;
end;
$$;

revoke all on function public.get_reservation_cancellation_token(uuid,uuid) from public, anon, authenticated;
revoke all on function public.cancel_reservation(uuid,uuid) from public, anon, authenticated;
grant execute on function public.get_reservation_cancellation_token(uuid,uuid) to service_role;
grant execute on function public.cancel_reservation(uuid,uuid) to service_role;

commit;
