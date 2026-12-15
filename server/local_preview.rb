#!/usr/bin/env ruby

require 'json'
require 'net/http'
require 'uri'
require 'webrick'

ROOT = File.expand_path('..', __dir__)
DIST = File.join(ROOT, 'dist')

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

def json_response(response, status, body)
  response.status = status
  response['Content-Type'] = 'application/json; charset=utf-8'
  response['Cache-Control'] = 'no-store'
  response.body = JSON.generate(body)
end

def supabase_request(method, path, body = nil)
  url = ENV.fetch('SUPABASE_URL')
  secret = ENV.fetch('SUPABASE_SECRET_KEY')
  uri = URI.join("#{url}/", path.sub(%r{\A/}, ''))
  request = method == :get ? Net::HTTP::Get.new(uri) : Net::HTTP::Post.new(uri)
  request['apikey'] = secret
  request['Content-Type'] = 'application/json'
  request['Accept-Encoding'] = 'identity'
  request.body = JSON.generate(body) if body
  response = Net::HTTP.start(uri.host, uri.port, use_ssl: uri.scheme == 'https', open_timeout: 10, read_timeout: 20) do |http|
    http.request(request)
  end
  data = JSON.parse(response.body.empty? ? 'null' : response.body)
  raise(data.is_a?(Hash) ? data.fetch('message', 'DATABASE_ERROR') : 'DATABASE_ERROR') unless response.is_a?(Net::HTTPSuccess)
  data
end

load_local_env

if ARGV.first == 'verify'
  email = ARGV.fetch(1)
  encoded = URI.encode_www_form_component("eq.#{email}")
  reservations = supabase_request(:get, "/rest/v1/reservations?customer_email=#{encoded}&select=id,reservation_number,pickup_date,pickup_time,total_amount,payment_method,payment_status,reservation_status,cancel_deadline&order=created_at.desc&limit=1")
  abort JSON.generate({ ok: false, error: 'RESERVATION_NOT_FOUND' }) if reservations.empty?
  reservation = reservations.first
  id_filter = URI.encode_www_form_component("eq.#{reservation.fetch('id')}")
  items = supabase_request(:get, "/rest/v1/reservation_items?reservation_id=#{id_filter}&select=product_id,product_name,quantity,unit_price,line_total&order=product_id")
  puts JSON.generate({ ok: true, reservation: reservation, items: items })
  exit
end

unless ENV['SUPABASE_URL'] && ENV['SUPABASE_SECRET_KEY']
  abort 'SUPABASE_URL または SUPABASE_SECRET_KEY が設定されていません。'
end

port = Integer(ENV.fetch('PORT', '4173'))
server = WEBrick::HTTPServer.new(
  Port: port,
  BindAddress: '127.0.0.1',
  DocumentRoot: DIST,
  AccessLog: [],
  Logger: WEBrick::Log.new($stderr, WEBrick::Log::WARN)
)

server.mount_proc '/api/reservations' do |request, response|
  unless request.request_method == 'POST'
    json_response(response, 405, { code: 'METHOD_NOT_ALLOWED', message: 'Method not allowed' })
    next
  end

  begin
    body = JSON.parse(request.body)
    if body['paymentMethod'] == 'online_card'
      json_response(response, 501, { code: 'STRIPE_NOT_CONNECTED', message: 'オンライン決済は現在準備中です。' })
      next
    end
    rows = supabase_request(:post, '/rest/v1/rpc/create_reservation', {
      p_customer_name: body.dig('customer', 'name'),
      p_customer_phone: body.dig('customer', 'phone'),
      p_customer_email: body.dig('customer', 'email'),
      p_pickup_date: body['pickupDate'],
      p_pickup_time: body['pickupTime'],
      p_payment_method: body['paymentMethod'],
      p_notes: body['notes'] || '',
      p_items: Array(body['items']).map { |item| { product_id: item['productId'], quantity: item['quantity'] } },
      p_payment_verified: false
    })
    reservation = rows.first
    json_response(response, 201, {
      reservationId: reservation.fetch('reservation_id'),
      reservationNumber: reservation.fetch('reservation_number'),
      totalAmount: reservation.fetch('total_amount'),
      cancelDeadline: reservation.fetch('cancel_deadline')
    })
  rescue JSON::ParserError
    json_response(response, 400, { code: 'INVALID_JSON', message: '送信内容が正しくありません。' })
  rescue StandardError => error
    status = error.message == 'DAILY_LIMIT_REACHED' ? 409 : (error.message == 'RESERVATION_DEADLINE_PASSED' ? 422 : 500)
    json_response(response, status, { code: error.message, message: error.message })
  end
end

server.mount_proc '/api/availability' do |request, response|
  begin
    pickup_date = request.query['pickupDate']
    unless pickup_date&.match?(/\A\d{4}-\d{2}-\d{2}\z/)
      json_response(response, 400, { code: 'INVALID_DATE', message: '受取日が正しくありません。' })
      next
    end
    rows = supabase_request(:post, '/rest/v1/rpc/get_daily_availability', { p_pickup_date: pickup_date })
    day = rows.first
    json_response(response, 200, { pickupDate: pickup_date, available: day['available'], confirmedCount: day['confirmed_count'], capacity: day['capacity'] })
  rescue StandardError => error
    json_response(response, 500, { code: error.message, message: error.message })
  end
end

trap('INT') { server.shutdown }
trap('TERM') { server.shutdown }
puts "Temiya local preview: http://127.0.0.1:#{port}/"
server.start
