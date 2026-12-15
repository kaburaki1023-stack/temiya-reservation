begin;

-- 予約内容全体ではなく、確認メールの送信記録2項目だけを
-- サーバーから更新できるようにします。
grant update (confirmation_email_sent_at, confirmation_email_id)
  on public.reservations
  to service_role;

commit;
