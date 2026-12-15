import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const migration = await readFile(new URL('../supabase/add_reservation_idempotency.sql', import.meta.url), 'utf8');
const reservationHtml = await readFile(new URL('../dist/reservation.html', import.meta.url), 'utf8');
const reservationConfig = await readFile(new URL('../dist/reservation-config.js', import.meta.url), 'utf8');
const schema = await readFile(new URL('../supabase/schema.sql', import.meta.url), 'utf8');
const priceMigration = await readFile(new URL('../supabase/update_special_price_6000.sql', import.meta.url), 'utf8');
const spicyPriceMigration = await readFile(new URL('../supabase/update_spicy_price_1200.sql', import.meta.url), 'utf8');
const homeHtml = await readFile(new URL('../dist/index.html', import.meta.url), 'utf8');

test('Temiya special platter is 6,000 yen in the form and database setup', () => {
  assert.match(reservationConfig, /id: 'special'.*price: 6000/);
  assert.match(schema, /\('special', 'Temiya特製オードブル', 6000, 4, 3\)/);
  assert.match(priceMigration, /set current_price = 6000/);
  assert.match(priceMigration, /where id = 'special'/);
});

test('spicy tuna is 1,200 yen while mix48 remains 7,000 yen', () => {
  assert.match(reservationConfig, /id: 'spicy'.*price: 1200.*reserveDays: 2.*cancelDays: 2/);
  assert.match(schema, /\('spicy', 'スパイシーツナロール寿司（8貫）', 1200, 2, 2\)/);
  assert.match(reservationConfig, /id: 'mix48'.*price: 7000.*reserveDays: 3.*cancelDays: 2/);
  assert.match(schema, /\('mix48', '押し寿司&ロール寿司48貫', 7000, 3, 2\)/);
  assert.match(spicyPriceMigration, /set current_price = 1200/);
  assert.match(spicyPriceMigration, /where id = 'spicy'/);
});

test('official reservation lead times remain unchanged', () => {
  assert.match(reservationConfig, /id: 'special'.*reserveDays: 4/);
  assert.match(reservationConfig, /id: 'oshi30'.*reserveDays: 3/);
  assert.match(reservationConfig, /id: 'mix48'.*reserveDays: 3/);
  for (const id of ['aburi', 'california', 'aburiMix', 'spicy']) {
    assert.match(reservationConfig, new RegExp(`id: '${id}'.*reserveDays: 2`));
  }
});

test('shop guidance distinguishes advance-order pickup from business hours', () => {
  assert.match(homeHtml, /完全予約制（事前注文のみ）。/);
  assert.match(homeHtml, /店頭での一般販売は行っていません。/);
  assert.match(homeHtml, /<dt>Pickup<\/dt><dd>受取時間 11:00〜16:00（要事前予約）<\/dd>/);
  assert.match(reservationConfig, /pickupTimes:.*'11:00'.*'16:00'/s);
  assert.match(homeHtml, /沖縄県沖縄市高原5-1-47/);
  assert.match(homeHtml, /うるマルシェでも販売しています（月曜定休）/);
  assert.match(homeHtml, /https:\/\/www\.instagram\.com\/temiya_oshizushiya\//);
});

test('home page includes restaurant structured data, textual prices, and FAQ', () => {
  assert.match(homeHtml, /"@type": "Restaurant"/);
  assert.match(homeHtml, /"latitude": 26\.324805/);
  assert.match(homeHtml, /"longitude": 127\.822874/);
  assert.doesNotMatch(homeHtml, /"openingHours"|"telephone"/);
  assert.match(homeHtml, /スパイシーツナロール寿司（8貫）<\/span><span>1,200円/);
  assert.match(homeHtml, /押し寿司&amp;ロール寿司48貫<\/span><span>7,000円/);
  assert.match(homeHtml, /よくあるご質問/);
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
