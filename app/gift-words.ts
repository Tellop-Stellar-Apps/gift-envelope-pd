/** The words this page builds from an envelope: its money, its dates and the network's refusals. */

import { formatDate, formatDecimal, formatTime, formatWeekday } from '../lib/format.js';
import { t } from '../lib/i18n/index.js';
import type { Locale } from '../lib/i18n/index.js';
import type { ChangeRefused } from '../lib/stellar/change.ts';
import { giftRefusal } from '../lib/stellar/gift.ts';
import { formatTestMoney } from '../lib/stellar/network.ts';

import { daysUntil } from './gift-days.ts';

export function moneyWords(stroops: bigint, locale: Locale): string {
  return t('stellar.testMoney', locale, { amount: formatDecimal(formatTestMoney(stroops), locale) });
}

const momentOf = (second: number) => new Date(second * 1000);

/** A day in the reader's own time zone. */
export function dayWords(second: number, locale: Locale): string {
  return formatDate(momentOf(second), locale);
}

export function timeWords(second: number, locale: Locale): string {
  return formatTime(momentOf(second), locale);
}

/** A moment in full, with its weekday. */
export function whenWords(second: number, locale: Locale): string {
  return t('gift.when', locale, {
    weekday: formatWeekday(momentOf(second), locale),
    date: dayWords(second, locale),
    time: timeWords(second, locale),
  });
}

/** How long until an envelope opens, counted in days on a calendar. */
export function opensWords(opensAt: number, now: number, locale: Locale): string {
  const days = daysUntil(now, opensAt);
  if (days <= 0) return t('gift.opensToday', locale, { time: timeWords(opensAt, locale) });
  if (days === 1) return t('gift.opensTomorrow', locale, { time: timeWords(opensAt, locale) });
  return t('gift.opensInDays', locale, { count: String(days) });
}

/** The app's own words for a refusal of the network, or `undefined` for the kit's words. */
export function refusalWords(doing: 'seal' | 'open' | 'take-back', end: ChangeRefused, locale: Locale): string | undefined {
  switch (giftRefusal(end.codes)) {
    case 'cannot-take':
      return doing === 'take-back' ? t('gift.refusedBackDate', locale) : t('gift.refusedOpenDate', locale);
    case 'gone':
      return t('gift.refusedGone', locale);
    case 'low-reserve':
      return t('gift.refusedSetAside', locale);
    default:
      if (end.reason === 'expired') return t('gift.refusedLate', locale);
      // The form checked everything else: only the time has moved on since.
      return doing === 'seal' && end.reason === 'invalid-value' ? t('gift.wrongPast', locale) : undefined;
  }
}
