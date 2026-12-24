/**
 * An envelope, drawn: its flap, its seal and the card inside. The words on it
 * are plain text, whoever wrote them. `gift.css` holds the drawing.
 */

import { Gift } from 'lucide-react';

import { t } from '../lib/i18n/index.js';
import type { Locale } from '../lib/i18n/index.js';
import type { Envelope } from '../lib/stellar/gift.ts';

import { dayWords, timeWords } from './gift-words.ts';

export function EnvelopeArt(props: {
  /** `closed`; `opened` lifts the flap once; `open` stands open, as while it is written. */
  readonly state: 'closed' | 'opened' | 'open';
  readonly small?: boolean;
  /** What is written on the front. */
  readonly front: string;
  readonly amount: string;
  readonly note: string | null;
}) {
  return (
    <div className="gift-art" data-size={props.small === true ? 'small' : 'large'} data-state={props.state}>
      <div className="gift-art-back" />
      {props.state === 'closed' ? null : (
        <div className="gift-art-card">
          <p className="gift-art-amount">{props.amount}</p>
          {props.note === null ? null : (
            <p className="gift-art-note" dir="auto">
              {props.note}
            </p>
          )}
        </div>
      )}
      <div className="gift-art-front">
        <p className="gift-art-label" dir="auto">
          {props.front}
        </p>
      </div>
      <div className="gift-art-flap" />
      {props.state === 'closed' ? (
        <span className="gift-art-seal">
          <Gift aria-hidden="true" />
        </span>
      ) : null}
    </div>
  );
}

/** An envelope's three dates on a line, in the reader's own time zone. */
export function DateLine({ dates, locale, daysOnly = false }: { readonly dates: Pick<Envelope, 'sentAt' | 'opensAt' | 'backAt'>; readonly locale: Locale; readonly daysOnly?: boolean }) {
  const steps = [
    { name: t('gift.dateSealed', locale), second: dates.sentAt },
    { name: t('gift.dateOpens', locale), second: dates.opensAt },
    { name: t('gift.dateBack', locale), second: dates.backAt },
  ];
  return (
    <ol className="gift-dates">
      {steps.map(({ name, second }) =>
        second === null ? null : (
          <li key={name}>
            <span className="gift-dates-name">{name}</span>
            <span className="gift-dates-day">{dayWords(second, locale)}</span>
            {daysOnly ? null : <span className="gift-dates-time">{timeWords(second, locale)}</span>}
          </li>
        ),
      )}
    </ol>
  );
}
