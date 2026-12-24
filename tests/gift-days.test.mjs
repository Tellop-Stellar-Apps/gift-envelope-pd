/**
 * Days and times where the reader is: `app/gift-days.ts`, the words made from
 * them and the draft that uses them, in Istanbul, and in Berlin on the two
 * days its clocks change.
 */

import assert from 'node:assert/strict';
import { test } from 'node:test';

import { DAY, ME, YOU } from './fixtures/gift/horizon.mjs';

const { dayOf, daysUntil, secondOf, timeOf, tomorrow } = await import('../app/gift-days.ts');
const { opensWords, whenWords } = await import('../app/gift-words.ts');
const { EMPTY_DRAFT, readDraft } = await import('../app/gift-draft.ts');
const { t } = await import('../lib/i18n/index.js');

const at = (moment) => Date.parse(moment) / 1000;

/** Runs `check` with this computer's clock in `zone`, and makes sure it really is there. */
function inZone(zone, offset, check) {
  test(`${zone}: ${check.name}`, () => {
    const before = process.env.TZ;
    process.env.TZ = zone;
    try {
      assert.equal(-new Date(at('2027-01-15T00:00:00Z') * 1000).getTimezoneOffset() / 60, offset, 'the zone was not set, so nothing here was measured');
      check();
    } finally {
      if (before === undefined) delete process.env.TZ;
      else process.env.TZ = before;
    }
  });
}

inZone('Europe/Istanbul', 3, function aDayAndATimeAreOneMomentThere() {
  assert.equal(secondOf('2026-12-31', '00:30'), at('2026-12-30T21:30:00Z'));
  assert.equal(dayOf(at('2026-12-30T21:30:00Z')), '2026-12-31');
  assert.equal(timeOf(at('2026-12-30T21:30:00Z')), '00:30');
  assert.equal(whenWords(at('2026-12-30T21:30:00Z'), 'tr'), '31 Ara 2026 Perşembe, 00:30');
  assert.match(whenWords(at('2026-12-30T21:30:00Z'), 'en'), /^Thursday, Dec 31, 2026, 12:30\sAM$/u);
  // Istanbul's clocks have not changed since 2016: no hour is missing on the days Berlin's change.
  assert.equal(secondOf('2027-03-28', '02:30'), at('2027-03-27T23:30:00Z'));
});

inZone('Europe/Istanbul', 3, function daysAreCountedOnTheCalendar() {
  const evening = at('2026-12-24T23:50:00+03:00');
  assert.equal(opensWords(at('2026-12-24T23:59:00+03:00'), evening, 'tr'), 'Bugün açılır, saat 23:59');
  assert.equal(opensWords(at('2026-12-25T00:10:00+03:00'), evening, 'tr'), 'Yarın açılır, saat 00:10');
  assert.equal(opensWords(at('2026-12-27T00:10:00+03:00'), evening, 'en'), 'Opens in 3 days');
  assert.equal(opensWords(at('2027-01-01T09:00:00+03:00'), at('2026-12-31T09:00:00+03:00'), 'tr'), 'Yarın açılır, saat 09:00');
  assert.equal(tomorrow(at('2026-12-31T23:59:59+03:00')), '2027-01-01');
});

inZone('Europe/Berlin', 1, function theClocksGoForward() {
  assert.equal(secondOf('2027-03-28', '01:59'), at('2027-03-28T00:59:00Z'));
  assert.equal(secondOf('2027-03-28', '02:30'), null, 'that half hour never comes');
  assert.equal(secondOf('2027-03-28', '03:00'), at('2027-03-28T01:00:00Z'));
  assert.equal(daysUntil(at('2027-03-28T00:10:00+01:00'), at('2027-03-29T00:10:00+02:00')), 1, 'a day of 23 hours is a day');
  assert.equal(tomorrow(at('2027-03-27T23:59:00+01:00')), '2027-03-28');
  const draft = { ...EMPTY_DRAFT, to: YOU, amount: '25', day: '2027-03-28', time: '02:30' };
  const read = readDraft(draft, { address: ME, waiting: 0, testMoney: BigInt(10) ** BigInt(12) }, at('2027-03-20T12:00:00Z'), 'en');
  assert.deepEqual(read, { ok: false, field: 'opens', words: t('gift.wrongSkippedTime', 'en') });
});

inZone('Europe/Berlin', 1, function theClocksGoBack() {
  // 02:30 comes twice that night: the first one is meant.
  assert.equal(secondOf('2027-10-31', '02:30'), at('2027-10-31T00:30:00Z'));
  assert.equal(daysUntil(at('2027-10-31T00:10:00+02:00'), at('2027-11-01T00:10:00+01:00')), 1, 'a day of 25 hours is a day');
  assert.equal(tomorrow(at('2027-10-31T00:10:00+02:00')), '2027-11-01');
});

test('what is not a day or a time is no moment', () => {
  for (const [day, time] of [['2027-02-30', '09:00'], ['2027-13-01', '09:00'], ['', '09:00'], ['2027-01-01', ''], ['2027-01-01', '24:00'], ['2027-01-01', '9:00'], ['01/02/2027', '09:00']]) {
    assert.equal(secondOf(day, time), null, `${day} ${time}`);
  }
});

test('a draft becomes a gift as the person meant it, in their own way of writing amounts', () => {
  const now = at('2027-01-10T12:00:00Z');
  const wallet = { address: ME, waiting: 0, testMoney: BigInt(145_100_000) };
  const draft = { ...EMPTY_DRAFT, to: ` ${YOU} `, amount: '12,5', day: '2027-01-20', time: '09:00', days: ' 7 ', note: ' Merhaba ' };
  const read = readDraft(draft, wallet, now, 'tr');
  assert.deepEqual(read, { ok: true, gift: { from: ME, to: YOU, stroops: BigInt(125_000_000), opensAt: secondOf('2027-01-20', '09:00'), days: 7, note: 'Merhaba' } });
  assert.equal(readDraft({ ...draft, rightAway: true }, wallet, now, 'tr').gift.opensAt, null);
  // 12.5 for the gift, 1 set aside, 1 that stays and 0.01 for the network's fees: the smallest part less is not enough.
  assert.equal(readDraft(draft, { ...wallet, testMoney: wallet.testMoney - BigInt(1) }, now, 'tr').field, 'amount');
  // Each envelope that already waits holds 1 more back.
  assert.equal(readDraft(draft, { ...wallet, waiting: 1 }, now, 'tr').words, t('gift.wrongMoney', 'tr', { amount: '15,51 test XLM' }));
  assert.equal(readDraft(draft, { ...wallet, waiting: 1, testMoney: wallet.testMoney + BigInt(10_000_000) }, now, 'tr').ok, true);
  assert.equal(readDraft({ ...draft, days: '7.5' }, wallet, now, 'tr').field, 'days');
  assert.equal(readDraft({ ...draft, day: null, time: '09:00' }, wallet, now, 'tr').gift.opensAt, secondOf(tomorrow(now), '09:00'));
  assert.equal(readDraft({ ...draft, day: dayOf(now + 366 * DAY) }, wallet, now, 'tr').words, t('gift.wrongFar', 'tr'));
});
