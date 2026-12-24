'use client';

/** The envelope being written: the stage that draws it live, and the form that seals and sends it. */

import { enUS, tr } from 'date-fns/locale';
import { useId, useRef, useState } from 'react';
import type { FormEvent, ReactNode } from 'react';

import { Button } from '@/components/ui/button';
import { DateField, dateWords } from '@/components/ui/date-field';
import { Field, FieldDescription, FieldError, FieldLabel } from '@/components/ui/field';
import { Input } from '@/components/ui/input';

import { t } from '../lib/i18n/index.js';
import type { Locale } from '../lib/i18n/index.js';
import { GIFT_LIMITS, SET_ASIDE, backAtOf, noteBytes, sendGift } from '../lib/stellar/gift.ts';
import type { Envelope } from '../lib/stellar/gift.ts';
import { isAccountAddress } from '../lib/stellar/network.ts';

import { readAmount } from './amount-text.ts';
import { DateLine, EnvelopeArt } from './gift-art.tsx';
import { EMPTY_DRAFT, dayIn, daysIn, isWritten, opensAtIn, readDraft } from './gift-draft.ts';
import type { Draft, DraftField, DraftProblem } from './gift-draft.ts';
import { moneyWords, refusalWords, whenWords } from './gift-words.ts';
import { problemWords } from './stellar-problems.ts';
import { useChange } from './use-change.ts';
import type { ChangeDesk } from './use-change.ts';
import { OutcomeLine, WaitButton, shortAddress } from './wallet-card.tsx';
import type { WalletSeen } from './wallet-seen.ts';

/** The example's dates: noon on fixed days, drawn without the hour, so that the server and every browser draw the same. */
const EXAMPLE = { sentAt: Date.UTC(2027, 2, 3, 12) / 1000, opensAt: Date.UTC(2027, 2, 8, 12) / 1000, backAt: Date.UTC(2027, 3, 7, 12) / 1000 };
const EXAMPLE_STROOPS = BigInt(250_000_000);

/** The large envelope: the example until something is written, then the person's own, and closed once it is sent. */
export function Stage(props: { readonly draft: Draft; readonly sealed: Pick<Envelope, 'to' | 'sentAt' | 'opensAt' | 'backAt'> | null; readonly now: number | null; readonly locale: Locale }) {
  const { draft, sealed, now, locale } = props;
  const [exampleOpen, setExampleOpen] = useState(false);
  const written = isWritten(draft);
  if (now === null || (!written && sealed === null)) {
    return (
      <div className="gift-stage-scene" data-gift-stage="example">
        <EnvelopeArt
          amount={moneyWords(EXAMPLE_STROOPS, locale)}
          front={t('gift.for', locale, { name: t('gift.exampleName', locale) })}
          note={t('gift.exampleNote', locale)}
          state={exampleOpen ? 'opened' : 'closed'}
        />
        <div className="gift-stage-under">
          <span className="gift-tag">{t('gift.exampleTag', locale)}</span>
          <Button onClick={() => setExampleOpen(!exampleOpen)} variant="outline">
            {exampleOpen ? t('gift.exampleClose', locale) : t('gift.exampleOpen', locale)}
          </Button>
        </div>
        <DateLine dates={EXAMPLE} daysOnly locale={locale} />
      </div>
    );
  }
  if (!written && sealed !== null) {
    return (
      <div className="gift-stage-scene" data-gift-stage="sealed">
        <EnvelopeArt amount="" front={t('gift.for', locale, { name: shortAddress(sealed.to) })} note={null} state="closed" />
        <DateLine dates={sealed} locale={locale} />
      </div>
    );
  }
  const amount = readAmount(draft.amount, locale);
  const opensAt = opensAtIn(draft, now);
  const to = draft.to.trim();
  return (
    <div className="gift-stage-scene" data-gift-stage="writing">
      <EnvelopeArt
        amount={amount.ok ? moneyWords(amount.stroops, locale) : '…'}
        front={t('gift.for', locale, { name: isAccountAddress(to) ? shortAddress(to) : '…' })}
        note={draft.note.trim() === '' ? null : draft.note.trim()}
        state="open"
      />
      {opensAt === null || daysIn(draft) === 0 ? null : <DateLine dates={{ sentAt: now, opensAt, backAt: backAtOf(opensAt, daysIn(draft)) }} locale={locale} />}
    </div>
  );
}

export function WriteForm(props: {
  readonly locale: Locale;
  readonly wallet: WalletSeen;
  readonly now: number | null;
  readonly draft: Draft;
  readonly onDraft: (draft: Draft) => void;
  readonly onSealed: (envelope: Pick<Envelope, 'to' | 'sentAt' | 'opensAt' | 'backAt'>) => void;
  /** The envelopes of this wallet that already wait, as far as they were read. */
  readonly sent: readonly Envelope[];
  readonly desk: ChangeDesk;
  /** Told as the change starts, so that the line about one that may still go through stands under this form. */
  readonly onStart: () => void;
  readonly held: ReactNode;
}) {
  const { locale, wallet, now, draft, desk } = props;
  const form = useRef<HTMLFormElement>(null);
  const name = useId();
  const [problem, setProblem] = useState<DraftProblem | null>(null);
  /** Counts the envelopes sealed: the day field starts afresh after each. */
  const [sealedCount, setSealedCount] = useState(0);
  const change = useChange(desk, (end) => refusalWords('seal', end, locale));
  const testMoney = wallet.kind === 'connected' && typeof wallet.testMoney === 'bigint' ? wallet.testMoney : null;

  const write = (part: Partial<Draft>) => {
    setProblem(null);
    change.clear();
    props.onDraft({ ...draft, ...part });
  };
  const wrong = (field: DraftField) => (problem?.field === field ? <FieldError>{problem.words}</FieldError> : null);

  const seal = (event: FormEvent) => {
    event.preventDefault();
    if (wallet.kind !== 'connected' || testMoney === null || desk.busy) return;
    // The day field keeps its last good day while what is typed in it is not one.
    if (form.current?.querySelector('[data-slot="date-field"] [aria-invalid="true"]')) {
      setProblem({ field: 'opens', words: dateWords(t('gift.wrongDay', locale), locale) });
      return;
    }
    const second = Math.floor(Date.now() / 1000);
    const read = readDraft(draft, { address: wallet.address, testMoney, waiting: props.sent.length }, second, locale);
    setProblem(read.ok ? null : read);
    if (!read.ok) return;
    const { gift } = read;
    props.onStart();
    const opensAt = gift.opensAt ?? second;
    const words = t('gift.sealed', locale, { amount: moneyWords(gift.stroops, locale), name: shortAddress(gift.to) });
    void change.start((onStage) => sendGift(gift, onStage), words, () => {
      props.onSealed({ to: gift.to, sentAt: second, opensAt, backAt: backAtOf(opensAt, gift.days) });
      props.onDraft(EMPTY_DRAFT);
      setSealedCount((count) => count + 1);
    });
  };

  const opensAt = now === null ? null : opensAtIn(draft, now);
  const days = daysIn(draft);
  return (
    <form className="gift-form" onSubmit={seal} ref={form}>
      <h2 className="gift-heading">{t('gift.writeTitle', locale)}</h2>

      <Field>
        <FieldLabel htmlFor={`${name}-to`}>{t('gift.to', locale)}</FieldLabel>
        <Input
          aria-describedby={`${name}-to-hint`}
          aria-invalid={problem?.field === 'to'}
          autoComplete="off"
          id={`${name}-to`}
          maxLength={80}
          onChange={(event) => write({ to: event.target.value })}
          spellCheck={false}
          value={draft.to}
        />
        <FieldDescription id={`${name}-to-hint`}>{t('gift.toHint', locale)}</FieldDescription>
        {wrong('to')}
      </Field>

      <Field>
        <FieldLabel htmlFor={`${name}-amount`}>{t('gift.amount', locale)}</FieldLabel>
        <div className="gift-amount">
          <Input
            aria-describedby={`${name}-aside`}
            aria-invalid={problem?.field === 'amount'}
            autoComplete="off"
            id={`${name}-amount`}
            inputMode="decimal"
            maxLength={24}
            onChange={(event) => write({ amount: event.target.value })}
            value={draft.amount}
          />
          <span>{t('gift.unit', locale)}</span>
        </div>
        <FieldDescription id={`${name}-aside`}>{t('gift.aside', locale, { amount: moneyWords(SET_ASIDE, locale) })}</FieldDescription>
        {wrong('amount')}
      </Field>

      <fieldset className="gift-opens">
        <legend>{t('gift.opens', locale)}</legend>
        <div className="gift-choice">
          <Button aria-pressed={!draft.rightAway} onClick={() => write({ rightAway: false })} type="button" variant={draft.rightAway ? 'outline' : 'secondary'}>
            {t('gift.opensOnDay', locale)}
          </Button>
          <Button aria-pressed={draft.rightAway} onClick={() => write({ rightAway: true })} type="button" variant={draft.rightAway ? 'secondary' : 'outline'}>
            {t('gift.opensNow', locale)}
          </Button>
        </div>
        <div className="gift-when">
          {draft.rightAway || now === null ? null : (
            <>
              <DateField
                calendarLocale={locale === 'tr' ? tr : enUS}
                className="gift-day"
                label={t('gift.day', locale)}
                onSave={(day) => {
                  write({ day });
                  return day;
                }}
                resetKey={sealedCount}
                value={dayIn(draft, now)}
                words={{ choose: t('gift.dayChoose', locale), invalid: t('gift.wrongDay', locale), failed: t('gift.wrongDay', locale), saved: '' }}
              />
              <Field className="gift-time">
                <FieldLabel htmlFor={`${name}-time`}>{t('gift.time', locale)}</FieldLabel>
                <Input
                  aria-invalid={problem?.field === 'opens'}
                  id={`${name}-time`}
                  onChange={(event) => write({ time: event.target.value })}
                  type="time"
                  value={draft.time}
                />
              </Field>
            </>
          )}
          <Field className="gift-days">
            <FieldLabel htmlFor={`${name}-days`}>{t('gift.days', locale)}</FieldLabel>
            <Input
              aria-invalid={problem?.field === 'days'}
              id={`${name}-days`}
              inputMode="numeric"
              maxLength={3}
              onChange={(event) => write({ days: event.target.value })}
              value={draft.days}
            />
          </Field>
        </div>
        {wrong('opens')}
        {wrong('days')}
        {opensAt === null || days === 0 ? null : (
          <p className="gift-in-words">
            {draft.rightAway ? t('gift.opensNowWords', locale) : t('gift.opensWords', locale, { when: whenWords(opensAt, locale) })}{' '}
            {t('gift.backWords', locale, { when: whenWords(backAtOf(opensAt, days), locale) })}
          </p>
        )}
      </fieldset>

      <Field>
        <div className="gift-label-row">
          <FieldLabel htmlFor={`${name}-note`}>{t('gift.note', locale)}</FieldLabel>
          <span className="gift-count" data-over={noteBytes(draft.note.trim()) > GIFT_LIMITS.noteBytes}>
            {t('gift.noteUsed', locale, { used: String(noteBytes(draft.note.trim())), most: String(GIFT_LIMITS.noteBytes) })}
          </span>
        </div>
        <Input
          aria-describedby={`${name}-note-hint`}
          aria-invalid={problem?.field === 'note'}
          autoComplete="off"
          id={`${name}-note`}
          maxLength={60}
          onChange={(event) => write({ note: event.target.value })}
          value={draft.note}
        />
        <FieldDescription id={`${name}-note-hint`}>{t('gift.noteHint', locale)}</FieldDescription>
        {wrong('note')}
      </Field>

      <div className="gift-send">
        {wallet.kind === 'preview' ? (
          <p className="gift-quiet">{problemWords('open-in-browser', locale)}</p>
        ) : (
          <WaitButton busy={desk.busy || testMoney === null || testMoney === BigInt(0)} className="gift-main-button" locale={locale} size="lg" type="submit" wait={change.wait}>
            {t('gift.sealAction', locale)}
          </WaitButton>
        )}
        {wallet.kind === 'connected' || wallet.kind === 'preview' ? null : <p className="gift-quiet">{t('gift.connectToSeal', locale)}</p>}
        {testMoney === BigInt(0) ? <p className="gift-quiet">{t('gift.fundToSeal', locale)}</p> : null}
        <OutcomeLine locale={locale} outcome={change.outcome} />
        {props.held}
      </div>
    </form>
  );
}
