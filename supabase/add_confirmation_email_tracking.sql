begin;

alter table public.reservations
  add column if not exists confirmation_email_sent_at timestamptz,
  add column if not exists confirmation_email_id text;

comment on column public.reservations.confirmation_email_sent_at is
  '予約確認メールを正常送信した日時。未送信の場合はnull。';
comment on column public.reservations.confirmation_email_id is
  'メール送信サービスが返した送信ID。重複送信確認に使用する。';

commit;
