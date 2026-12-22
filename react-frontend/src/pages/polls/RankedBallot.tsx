// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

/** The ballot for a ranked poll: put the options in order with the up and down buttons. */

import { useEffect, useRef, useState } from 'react';
import ArrowDown from 'lucide-react/icons/arrow-down';
import ArrowUp from 'lucide-react/icons/arrow-up';
import ListOrdered from 'lucide-react/icons/list-ordered';
import { useTranslation } from 'react-i18next';
import { Button } from '@/components/ui/Button';
import { Modal, ModalBody, ModalContent, ModalFooter, ModalHeader, ModalHeading } from '@/components/ui/Modal';
import { PRIMARY_ACTION } from './pollStyles';

interface RankedBallotProps {
  question: string;
  options: { id: number; label: string }[];
  onClose: () => void;
  /** Option ids, most preferred first. */
  onSubmit: (order: number[]) => Promise<boolean>;
}

type Direction = 'up' | 'down';

export function RankedBallot({ question, options, onClose, onSubmit }: RankedBallotProps) {
  const { t } = useTranslation('polls');
  const [order, setOrder] = useState<number[]>(() => options.map((option) => option.id));
  const [isSending, setIsSending] = useState(false);
  const [announcement, setAnnouncement] = useState('');
  const listRef = useRef<HTMLOListElement>(null);
  const lastMove = useRef<{ id: number; direction: Direction } | null>(null);

  // Moving a row takes focus off its button, and the button at either end of the
  // list is switched off. Put focus back on the same option so it can be moved again.
  useEffect(() => {
    const move = lastMove.current;
    if (!move) return;
    lastMove.current = null;
    const find = (direction: Direction) => listRef.current?.querySelector<HTMLButtonElement>(
      `[data-move="${move.id}-${direction}"]:not([disabled]):not([data-disabled="true"])`,
    );
    (find(move.direction) ?? find(move.direction === 'up' ? 'down' : 'up'))?.focus();
  }, [order]);

  const labelOf = (id: number) => options.find((option) => option.id === id)?.label ?? '';

  const move = (index: number, direction: Direction) => {
    const target = direction === 'up' ? index - 1 : index + 1;
    const id = order[index];
    const other = order[target];
    if (id === undefined || other === undefined) return;
    const next = [...order];
    next[target] = id;
    next[index] = other;
    lastMove.current = { id, direction };
    setOrder(next);
    setAnnouncement(t('rank_moved', { option: labelOf(id), position: target + 1, total: order.length }));
  };

  const submit = async () => {
    setIsSending(true);
    await onSubmit(order);
    setIsSending(false);
  };

  return (
    <Modal isOpen onClose={onClose} size="lg" classNames={{ base: 'bg-overlay border border-theme-default' }}>
      <ModalContent>
        <ModalHeader className="flex flex-col gap-1">
          <ModalHeading className="flex items-center gap-2 text-[var(--text-primary)]">
            <ListOrdered className="h-5 w-5 text-accent" aria-hidden="true" />
            {t('rank_preferences')}
          </ModalHeading>
          <p className="text-sm font-normal text-[var(--text-secondary)]">{question}</p>
        </ModalHeader>
        <ModalBody>
          <p className="mb-3 text-sm text-[var(--text-muted)]">{t('ranked_instructions')}</p>
          <ol ref={listRef} className="space-y-2" aria-label={question}>
            {order.map((id, index) => {
              const label = labelOf(id);
              return (
                <li
                  key={id}
                  className="flex items-center gap-3 rounded-xl border border-[var(--border-hover)] bg-[var(--surface-elevated)] p-2 ps-3"
                >
                  <span className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-xs font-bold ${PRIMARY_ACTION}`}>
                    {index + 1}
                  </span>
                  <span className="min-w-0 flex-1 break-words text-sm font-medium text-[var(--text-primary)]">{label}</span>
                  <div className="flex items-center gap-1">
                    <Button
                      isIconOnly
                      variant="tertiary"
                      className="h-11 w-11 min-w-11 text-[var(--text-secondary)]"
                      data-move={`${id}-up`}
                      onPress={() => move(index, 'up')}
                      isDisabled={index === 0 || isSending}
                      aria-label={t('aria.move_rank_up', { option: label })}
                    >
                      <ArrowUp className="h-4 w-4" aria-hidden="true" />
                    </Button>
                    <Button
                      isIconOnly
                      variant="tertiary"
                      className="h-11 w-11 min-w-11 text-[var(--text-secondary)]"
                      data-move={`${id}-down`}
                      onPress={() => move(index, 'down')}
                      isDisabled={index === order.length - 1 || isSending}
                      aria-label={t('aria.move_rank_down', { option: label })}
                    >
                      <ArrowDown className="h-4 w-4" aria-hidden="true" />
                    </Button>
                  </div>
                </li>
              );
            })}
          </ol>
          <p className="sr-only" aria-live="polite">{announcement}</p>
          <p className="mt-3 text-xs text-[var(--text-muted)]">{t('vote_is_final')}</p>
        </ModalBody>
        <ModalFooter>
          <Button variant="tertiary" onPress={onClose} isDisabled={isSending} className="min-h-11 text-[var(--text-secondary)]">
            {t('confirm_delete.cancel')}
          </Button>
          <Button className={`min-h-11 ${PRIMARY_ACTION}`} onPress={submit} isLoading={isSending}>
            {t('submit_rankings')}
          </Button>
        </ModalFooter>
      </ModalContent>
    </Modal>
  );
}
