begin;

alter table public.reservations
  add column if not exists admin_notification_status text not null default 'pending',
  add column if not exists admin_notification_sent_at timestamptz,
  add column if not exists admin_notification_id text,
  add column if not exists admin_notification_last_error text,
  add column if not exists admin_notification_attempt_count integer not null default 0;

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conname = 'reservations_admin_notification_status_check'
      and conrelid = 'public.reservations'::regclass
  ) then
    alter table public.reservations
      add constraint reservations_admin_notification_status_check
      check (admin_notification_status in ('pending', 'sending', 'sent', 'failed'));
  end if;
end;
$$;

create or replace function public.claim_admin_notification(p_reservation_id uuid)
returns boolean
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_claimed boolean;
begin
  update public.reservations
  set admin_notification_status = 'sending',
      admin_notification_attempt_count = admin_notification_attempt_count + 1,
      admin_notification_last_error = null
  where id = p_reservation_id
    and reservation_status = 'confirmed'
    and (
      admin_notification_status in ('pending', 'failed')
      or (admin_notification_status = 'sending' and updated_at < now() - interval '10 minutes')
    );

  v_claimed := found;
  return v_claimed;
end;
$$;

create or replace function public.finish_admin_notification(
  p_reservation_id uuid,
  p_provider_id text default null,
  p_error text default null
)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  update public.reservations
  set admin_notification_status = case when p_error is null then 'sent' else 'failed' end,
      admin_notification_sent_at = case when p_error is null then now() else null end,
      admin_notification_id = case when p_error is null then p_provider_id else null end,
      admin_notification_last_error = case when p_error is null then null else left(p_error, 300) end
  where id = p_reservation_id
    and admin_notification_status = 'sending';
end;
$$;

revoke all on function public.claim_admin_notification(uuid) from public, anon, authenticated;
revoke all on function public.finish_admin_notification(uuid,text,text) from public, anon, authenticated;
grant execute on function public.claim_admin_notification(uuid) to service_role;
grant execute on function public.finish_admin_notification(uuid,text,text) to service_role;

grant select on public.reservations to service_role;
grant select on public.reservation_items to service_role;

commit;
