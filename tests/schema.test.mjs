import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const migration = await readFile(new URL('../supabase/add_reservation_idempotency.sql', import.meta.url), 'utf8');
const reservationHtml = await readFile(new URL('../dist/reservation.html', import.meta.url), 'utf8');
const reservationConfig = await readFile(new URL('../dist/reservation-config.js', import.meta.url), 'utf8');
const schema = await readFile(new URL('../supabase/schema.sql', import.meta.url), 'utf8');
const priceMigration = await readFile(new URL('../supabase/update_special_price_6000.sql', import.meta.url), 'utf8');
const homeHtml = await readFile(new URL('../dist/index.html', import.meta.url), 'utf8');

test('Temiya special platter is 6,000 yen in the form and database setup', () => {
  assert.match(reservationConfig, /id: 'special'.*price: 6000/);
  assert.match(schema, /\('special', 'Temiya特製オードブル', 6000, 4, 3\)/);
  assert.match(priceMigration, /set current_price = 6000/);
  assert.match(priceMigration, /where id = 'special'/);
});

test('shop guidance distinguishes advance-order pickup from business hours', () => {
  assert.match(homeHtml, /完全予約制（事前注文のみ）。/);
  assert.match(homeHtml, /店頭での一般販売は行っていません。/);
  assert.match(homeHtml, /<dt>Pickup<\/dt><dd>受取時間 11:00〜16:00（要事前予約）<\/dd>/);
  assert.match(reservationConfig, /pickupTimes:.*'11:00'.*'16:00'/s);
});

test('server applies the longest product reservation and cancellation deadlines', () => {
  assert.match(migration, /max\(product\.reserve_days\)/);
  assert.match(migration, /max\(product\.cancel_days\)/);
  assert.match(migration, /p_pickup_date < v_today \+ v_reserve_days/);
  assert.match(migration, /p_pickup_date - v_cancel_days/);
});

test('server only accepts pickup times from 11:00 through 16:00 in 30 minute steps', () => {
  assert.match(migration, /p_pickup_time < time '11:00'/);
  assert.match(migration, /p_pickup_time > time '16:00'/);
  assert.match(migration, /extract\(minute from p_pickup_time\).*not in \(0, 30\)/s);
});

test('daily capacity is checked under a date-specific transaction lock', () => {
  const lock = migration.indexOf("pg_advisory_xact_lock(hashtext('temiya:' || p_pickup_date::text))");
  const count = migration.indexOf('select count(*) into v_confirmed_count');
  const reject = migration.indexOf('v_confirmed_count >= 20');
  assert.ok(lock >= 0 && lock < count && count < reject);
});

test('database and request key prevent duplicate reservations', () => {
  assert.match(migration, /unique index if not exists reservations_client_request_id_key/);
  assert.match(migration, /pg_advisory_xact_lock\(hashtext\('temiya-request:'/);
  assert.match(migration, /where r\.client_request_id = p_request_key/);
});

test('unfinished online card payment cannot be selected in the customer form', () => {
  assert.match(reservationHtml, /name="payment" value="card" disabled/);
  assert.match(reservationHtml, /オンラインクレジットカード決済/);
  assert.match(reservationHtml, /現在準備中です。/);
});
