'use client';

/**
 * The envelopes on the network that name the connected wallet: the ones for
 * it, which it opens, and the ones it sent, which it can take back once their
 * last day has passed. Every wait and ending is told in its own list, because
 * an envelope that was taken is gone from it.
 */

import { useState } from 'react';
import type { ReactNode } from 'react';

import { Button } from '@/components/ui/button';

import { t } from '../lib/i18n/index.js';
import type { Locale } from '../lib/i18n/index.js';
import { openGift, readNote, stageOf, takeBack } from '../lib/stellar/gift.ts';
import type { Envelope } from '../lib/stellar/gift.ts';
import type { StellarProblem } from '../lib/stellar/network.ts';

import { DateLine, EnvelopeArt } from './gift-art.tsx';
import { moneyWords, opensWords, refusalWords, whenWords } from './gift-words.ts';
import { problemWords } from './stellar-problems.ts';
import { useChange } from './use-change.ts';
import type { ChangeDesk } from './use-change.ts';
import { OutcomeLine, WaitButton, shortAddress } from './wallet-card.tsx';

type Note = { readonly kind: 'reading' } | { readonly kind: 'read'; readonly note: string | null } | { readonly kind: 'problem'; readonly reason: StellarProblem };

/** The notes read so far, by envelope. One is asked for only when a person presses its envelope. */
function useNotes() {
  const [notes, setNotes] = useState<ReadonlyMap<string, Note>>(new Map());
  const keep = (id: string, note: Note) => setNotes((before) => new Map(before).set(id, note));
  const read = async (envelope: Envelope) => {
    const before = notes.get(envelope.id);
    if (before !== undefined && before.kind !== 'problem') return;
    keep(envelope.id, { kind: 'reading' });
    const answer = await readNote(envelope);
    keep(envelope.id, answer.ok ? { kind: 'read', note: answer.note } : { kind: 'problem', reason: answer.reason });
  };
  return { notes, read };
}

/** An envelope's note, always under the words that say whose it is (`whose`): it is somebody else's text on this page. */
function NotePart(props: { readonly note: Note | undefined; readonly whose: string; readonly locale: Locale; readonly onRead: () => void }) {
  const { note, whose, locale } = props;
  return (
    <>
      {note === undefined || note.kind === 'problem' ? (
        <Button className="gift-link" onClick={props.onRead} variant="ghost">
          {t('gift.readNote', locale)}
        </Button>
      ) : null}
      {note === undefined ? null : (
        <div className="gift-note-line" role="status">
          {note.kind === 'reading' ? t('gift.noteReading', locale) : null}
          {note.kind === 'problem' ? problemWords(note.reason, locale) : null}
          {note.kind === 'read' && note.note === null ? t('gift.noNote', locale) : null}
          {note.kind === 'read' && note.note !== null ? (
            <>
              <p className="gift-quiet">{whose}</p>
              <p className="gift-note-said" dir="auto">
                {t('gift.noteWords', locale, { note: note.note })}
              </p>
            </>
          ) : null}
        </div>
      )}
    </>
  );
}

type ListProps = {
  readonly wallet: string;
  readonly envelopes: readonly Envelope[];
  /** Older ones may wait that were not read: an empty list is then no proof that nothing waits. */
  readonly more: boolean;
  readonly now: number;
  readonly locale: Locale;
  readonly desk: ChangeDesk;
  /** Told as a change starts, so that the line about one that may still go through stands in this list. */
  readonly onStart: () => void;
  readonly held: ReactNode;
};

/** For the connected wallet. `funded` is false while it has no test XLM: a wallet needs a little to open an envelope. */
export function ForYou(props: ListProps & { readonly funded: boolean }) {
  const { wallet, envelopes, now, locale, desk } = props;
  const change = useChange(desk, (end) => refusalWords('open', end, locale));
  const { notes, read } = useNotes();
  const [pressed, setPressed] = useState<string | null>(null);
  /** Opened on this page. The network keeps no list of them, so they stay only until the page is left. */
  const [opened, setOpened] = useState<readonly Envelope[]>([]);

  const open = (envelope: Envelope) => {
    props.onStart();
    setPressed(envelope.id);
    void read(envelope);
    void change.start((onStage) => openGift(wallet, envelope.id, onStage), t('gift.opened', locale, { amount: moneyWords(envelope.stroops, locale) }), () => setOpened((before) => [envelope, ...before]));
  };

  const mine = opened.filter((envelope) => envelope.to === wallet);
  const waiting = envelopes.filter((envelope) => !mine.some(({ id }) => id === envelope.id));
  return (
    <section aria-labelledby="gift-for-you" className="gift-list">
      <h2 className="gift-heading" id="gift-for-you">
        {t('gift.forYou', locale)}
      </h2>
      <OutcomeLine locale={locale} outcome={change.outcome} />
      {props.held}
      {waiting.length === 0 && mine.length === 0 ? <p className="gift-quiet">{props.more ? t('gift.noneNewest', locale) : t('gift.noneForYou', locale)}</p> : null}
      <ul className="gift-items">
        {mine.map((envelope) => (
          <li className="gift-item" data-gift="opened" key={`opened-${envelope.id}`}>
            <EnvelopeArt amount={moneyWords(envelope.stroops, locale)} front={t('gift.from', locale, { name: shortAddress(envelope.from) })} note={null} small state="opened" />
            <div className="gift-item-words">
              <p className="gift-status">{t('gift.openedStatus', locale)}</p>
              <NotePart locale={locale} note={notes.get(envelope.id)} onRead={() => void read(envelope)} whose={t('gift.noteFromGiver', locale)} />
            </div>
          </li>
        ))}
        {waiting.map((envelope) => {
          const stage = stageOf(envelope, now);
          return (
            <li className="gift-item" data-gift={stage} key={envelope.id}>
              <EnvelopeArt amount="" front={t('gift.from', locale, { name: shortAddress(envelope.from) })} note={null} small state="closed" />
              <div className="gift-item-words">
                <p className="gift-status">
                  {stage === 'sealed' ? opensWords(envelope.opensAt, now, locale) : null}
                  {stage === 'open' ? t('gift.openNow', locale) : null}
                  {stage === 'back' ? t('gift.missed', locale) : null}
                </p>
                {stage === 'back' ? null : (
                  <p className="gift-quiet">
                    {stage === 'sealed' ? whenWords(envelope.opensAt, locale) : t('gift.openUntil', locale, { when: whenWords(envelope.backAt, locale) })}
                  </p>
                )}
                {stage === 'open' ? (
                  <WaitButton busy={desk.busy || !props.funded} locale={locale} onClick={() => open(envelope)} wait={pressed === envelope.id ? change.wait : null}>
                    {t('gift.openAction', locale)}
                  </WaitButton>
                ) : null}
                {stage === 'open' && !props.funded ? <p className="gift-quiet">{t('gift.fundToOpen', locale)}</p> : null}
                <NotePart locale={locale} note={notes.get(envelope.id)} onRead={() => void read(envelope)} whose={t('gift.noteFromGiver', locale)} />
              </div>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

export function SentByYou(props: ListProps) {
  const { wallet, envelopes, now, locale, desk } = props;
  const none = props.more ? t('gift.noneNewest', locale) : t('gift.noneSent', locale);
  const change = useChange(desk, (end) => refusalWords('take-back', end, locale));
  const { notes, read } = useNotes();
  const [pressed, setPressed] = useState<string | null>(null);

  const back = (envelope: Envelope) => {
    props.onStart();
    setPressed(envelope.id);
    void change.start((onStage) => takeBack(wallet, envelope.id, onStage), t('gift.tookBack', locale, { amount: moneyWords(envelope.stroops, locale) }));
  };

  return (
    <section aria-labelledby="gift-sent" className="gift-list">
      <h2 className="gift-heading" id="gift-sent">
        {t('gift.sentTitle', locale)}
      </h2>
      <OutcomeLine locale={locale} outcome={change.outcome} />
      {props.held}
      <p className="gift-quiet">{envelopes.length === 0 ? none : t('gift.sentLeave', locale)}</p>
      <ul className="gift-items">
        {envelopes.map((envelope) => {
          const stage = stageOf(envelope, now);
          return (
            <li className="gift-sent" data-gift={stage} key={envelope.id}>
              <p className="gift-sent-amount">{moneyWords(envelope.stroops, locale)}</p>
              <p className="gift-sent-to" title={envelope.to}>
                {t('gift.for', locale, { name: shortAddress(envelope.to) })}
              </p>
              <p className="gift-status">
                {stage === 'sealed' ? opensWords(envelope.opensAt, now, locale) : null}
                {stage === 'open' ? t('gift.sentOpen', locale) : null}
                {stage === 'back' ? t('gift.sentBack', locale) : null}
              </p>
              <DateLine dates={envelope} locale={locale} />
              {stage === 'back' ? (
                <WaitButton busy={desk.busy} locale={locale} onClick={() => back(envelope)} variant="outline" wait={pressed === envelope.id ? change.wait : null}>
                  {t('gift.backAction', locale)}
                </WaitButton>
              ) : null}
              <NotePart locale={locale} note={notes.get(envelope.id)} onRead={() => void read(envelope)} whose={t('gift.noteYours', locale)} />
            </li>
          );
        })}
      </ul>
    </section>
  );
}
