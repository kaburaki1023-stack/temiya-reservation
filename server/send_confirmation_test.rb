#!/usr/bin/env ruby

require 'json'
require 'net/http'
require 'uri'
require 'cgi'
require 'time'

ROOT = File.expand_path('..', __dir__)

def load_local_env
  path = File.join(ROOT, '.env.local')
  return unless File.file?(path)

  File.foreach(path) do |line|
    next if line.strip.empty? || line.lstrip.start_with?('#')
    key, value = line.split('=', 2)
    next unless key && value
    ENV[key.strip] ||= value.strip.sub(/\A["']/, '').sub(/["']\z/, '')
  end
end

def http_json(uri, request)
  response = Net::HTTP.start(uri.host, uri.port, use_ssl: uri.scheme == 'https', open_timeout: 10, read_timeout: 30) do |http|
    http.request(request)
  end
  response_body = response.body.to_s
  data = JSON.parse(response_body.empty? ? 'null' : response_body)
  return data if response.is_a?(Net::HTTPSuccess)

  message = data.is_a?(Hash) ? (data['message'] || data['error'] || 'REQUEST_FAILED') : 'REQUEST_FAILED'
  raise message
end

def supabase_get(path)
  uri = URI.join("#{ENV.fetch('SUPABASE_URL')}/", path.sub(%r{\A/}, ''))
  request = Net::HTTP::Get.new(uri)
  request['apikey'] = ENV.fetch('SUPABASE_SECRET_KEY')
  request['Accept-Encoding'] = 'identity'
  http_json(uri, request)
end

def supabase_patch(path, body)
  uri = URI.join("#{ENV.fetch('SUPABASE_URL')}/", path.sub(%r{\A/}, ''))
  request = Net::HTTP::Patch.new(uri)
  request['apikey'] = ENV.fetch('SUPABASE_SECRET_KEY')
  request['Content-Type'] = 'application/json'
  request['Prefer'] = 'return=minimal'
  request['Accept-Encoding'] = 'identity'
  request.body = JSON.generate(body)
  http_json(uri, request)
end

def yen(amount)
  "#{amount.to_i.to_s.reverse.scan(/.{1,3}/).join(',').reverse}円"
end

def payment_label(value)
  value == 'cash' ? '店頭で現金払い' : 'オンラインクレジットカード決済'
end

load_local_env

%w[SUPABASE_URL SUPABASE_SECRET_KEY RESEND_API_KEY RESEND_TEST_RECIPIENT].each do |name|
  abort "#{name} が設定されていません。" if ENV[name].to_s.strip.empty?
end

reservation_id = ARGV.first.to_s.strip
abort '予約IDを指定してください。' unless reservation_id.match?(/\A[0-9a-f-]{36}\z/i)

id_filter = URI.encode_www_form_component("eq.#{reservation_id}")
reservation_fields = 'id,reservation_number,customer_name,customer_email,pickup_date,pickup_time,total_amount,payment_method,confirmation_email_sent_at'
reservations = supabase_get("/rest/v1/reservations?id=#{id_filter}&select=#{reservation_fields}&limit=1")
abort '予約が見つかりません。' if reservations.empty?
reservation = reservations.first
abort 'この予約には確認メールを送信済みです。' if reservation['confirmation_email_sent_at']

items = supabase_get("/rest/v1/reservation_items?reservation_id=#{id_filter}&select=product_name,quantity,unit_price,line_total&order=product_id")
abort '商品明細が見つかりません。' if items.empty?

recipient = ENV.fetch('RESEND_TEST_RECIPIENT').strip
abort 'RESEND_TEST_RECIPIENT の形式が正しくありません。' unless recipient.match?(/\A[^\s@]+@[^\s@]+\.[^\s@]+\z/)

item_text = items.map { |item| "・#{item.fetch('product_name')} × #{item.fetch('quantity')}　#{yen(item.fetch('line_total'))}" }.join("\n")
item_html = items.map do |item|
  "<li>#{CGI.escapeHTML(item.fetch('product_name'))} × #{item.fetch('quantity')}　#{yen(item.fetch('line_total'))}</li>"
end.join

pickup_time = reservation.fetch('pickup_time').to_s[0, 5]
subject = "【Temiya】ご予約を承りました（#{reservation.fetch('reservation_number')}）"
text = <<~TEXT
  #{reservation.fetch('customer_name')} 様

  Temiyaへのご予約ありがとうございます。

  予約番号：#{reservation.fetch('reservation_number')}
  受取日時：#{reservation.fetch('pickup_date')} #{pickup_time}
  お支払い：#{payment_label(reservation.fetch('payment_method'))}

  ご注文内容
  #{item_text}

  合計金額：#{yen(reservation.fetch('total_amount'))}

  ご指定の日時に店舗でお受け取りください。
  予約番号が分かる状態でお越しください。

  Temiya
TEXT

html = <<~HTML
  <!doctype html><html lang="ja"><body style="margin:0;background:#f4efe5;color:#24201d;font-family:-apple-system,BlinkMacSystemFont,'Helvetica Neue','Yu Gothic',sans-serif;">
  <div style="max-width:600px;margin:0 auto;padding:40px 24px 56px;">
    <p style="margin:0 0 32px;color:#9d3028;letter-spacing:.12em;">Temiya</p>
    <h1 style="margin:0 0 28px;font-family:'Yu Mincho','Hiragino Mincho ProN',serif;font-size:24px;font-weight:400;">ご予約を承りました</h1>
    <p>#{CGI.escapeHTML(reservation.fetch('customer_name'))} 様</p>
    <p style="line-height:1.9;">Temiyaへのご予約ありがとうございます。</p>
    <div style="margin:28px 0;padding:24px;background:#fffaf1;border-top:1px solid #b8aa96;border-bottom:1px solid #b8aa96;">
      <p><strong>予約番号</strong><br>#{reservation.fetch('reservation_number')}</p>
      <p><strong>受取日時</strong><br>#{reservation.fetch('pickup_date')} #{pickup_time}</p>
      <p><strong>お支払い</strong><br>#{payment_label(reservation.fetch('payment_method'))}</p>
      <p style="margin-bottom:8px;"><strong>ご注文内容</strong></p>
      <ul style="padding-left:1.2em;line-height:1.9;">#{item_html}</ul>
      <p style="margin-bottom:0;"><strong>合計金額</strong><br>#{yen(reservation.fetch('total_amount'))}</p>
    </div>
    <p style="line-height:1.9;">ご指定の日時に店舗でお受け取りください。<br>予約番号が分かる状態でお越しください。</p>
    <p style="margin-top:36px;color:#9d3028;letter-spacing:.12em;">Temiya</p>
  </div></body></html>
HTML

uri = URI('https://api.resend.com/emails')
request = Net::HTTP::Post.new(uri)
request['Authorization'] = "Bearer #{ENV.fetch('RESEND_API_KEY')}"
request['Content-Type'] = 'application/json'
request['Idempotency-Key'] = "temiya-confirmation-#{reservation.fetch('id')}"
request.body = JSON.generate({
  from: 'Temiya <onboarding@resend.dev>',
  to: [recipient],
  subject: subject,
  text: text,
  html: html
})
result = http_json(uri, request)

supabase_patch("/rest/v1/reservations?id=#{id_filter}&confirmation_email_sent_at=is.null", {
  confirmation_email_sent_at: Time.now.utc.iso8601,
  confirmation_email_id: result.fetch('id')
})

puts JSON.generate({ ok: true, reservation_number: reservation.fetch('reservation_number'), email_saved: true })
