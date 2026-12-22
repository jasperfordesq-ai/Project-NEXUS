// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

/**
 * One poll: the question, the ballot or the results, and what its creator (or
 * anyone else) can do with it. The list and the poll's own page both use it.
 */

import { memo, useCallback, useEffect, useId, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import BarChart3 from 'lucide-react/icons/chart-column';
import CheckCircle from 'lucide-react/icons/circle-check-big';
import Clock from 'lucide-react/icons/clock';
import EyeOff from 'lucide-react/icons/eye-off';
import ListOrdered from 'lucide-react/icons/list-ordered';
import Tag from 'lucide-react/icons/tag';
import Users from 'lucide-react/icons/users';
import { useTranslation } from 'react-i18next';
import { TranslateButton } from '@/components/i18n/TranslateButton';
import { SocialInteractionPanel } from '@/components/social/SocialInteractionPanel';
import { Avatar } from '@/components/ui/Avatar';
import { Button } from '@/components/ui/Button';
import { Chip } from '@/components/ui/Chip';
import { GlassCard } from '@/components/ui/GlassCard';
import { useTenant } from '@/contexts';
import { formatRelativeTime, resolveAvatarUrl } from '@/lib/helpers';
import { ConfirmPollModal } from './ConfirmPollModal';
import { EditPollModal } from './EditPollModal';
import { PollMenu, type PollMenuAction } from './PollMenu';
import { PollOptionList, PollOwnVote, PollTiming } from './PollParts';
import { PollResults } from './PollResults';
import { PollVoteForm } from './PollVoteForm';
import { RankedBallot } from './RankedBallot';
import { RankedResults } from './RankedResults';
import { ReportPollModal } from './ReportPollModal';
import { PRIMARY_ACTION } from './pollStyles';
import { isPollCreator, isRankedPoll, resultsAreVisible, type Poll, type PollOption } from './types';
import type { PollActions } from './usePollActions';

/** Browsers cannot hold a timer longer than this; a poll further off is not worth waiting for. */
const LONGEST_TIMER = 24 * 60 * 60 * 1000;
/** Lets a dialog finish handing focus back before it is moved to the result. */
const FOCUS_DELAY = 50;

interface PollCardProps {
  poll: Poll;
  currentUserId?: number;
  actions: PollActions;
  onChange: (poll: Poll) => void;
  /** The poll's own page: question as the page heading, comments open, every round shown. */
  isDetail?: boolean;
  /** One below the heading the card sits under. */
  headingLevel?: 2 | 3;
}

export const PollCard = memo(function PollCard({ poll, currentUserId, actions, onChange, isDetail = false, headingLevel = 2 }: PollCardProps) {
  const { t } = useTranslation('polls');
  const { tenantPath } = useTenant();
  const questionId = useId();
  const statusRef = useRef<HTMLParagraphElement>(null);
  const focusStatus = useRef(false);
  const [dialog, setDialog] = useState<'rank' | PollMenuAction | null>(null);

  const isOpen = poll.status === 'open';
  const isRanked = isRankedPoll(poll);
  const isCreator = isPollCreator(poll, currentUserId);
  const resultsVisible = resultsAreVisible(poll);
  const canVote = isOpen && !poll.has_voted && !poll.is_hidden;

  /* ── Reader-requested translation: question, description and every option ── */
  const [translatedQuestion, setTranslatedQuestion] = useState<string | null>(null);
  const [translatedFields, setTranslatedFields] = useState<Record<string, string> | null>(null);
  const onTranslatedText = useCallback((text: string, isTranslated: boolean) => setTranslatedQuestion(isTranslated ? text : null), []);
  const onTranslatedFields = useCallback((fields: Record<string, string> | null) => setTranslatedFields(fields), []);
  const translatableFields: Record<string, string | null> = { description: poll.description };
  poll.options.forEach((option) => { translatableFields[`option_${option.id}`] = option.label; });
  const question = translatedQuestion ?? poll.question;
  const description = translatedFields?.description ?? poll.description;
  const labelFor = (id: number, fallback: string) => translatedFields?.[`option_${id}`] ?? fallback;
  const optionLabel = (option: PollOption) => labelFor(option.id, option.label);
  const ballotOptions = poll.options.map((option) => ({ id: option.id, label: optionLabel(option) }));

  // The ballot disappears once the vote is in. Move focus to the line that says
  // so, instead of letting it fall back to the top of the page.
  useEffect(() => {
    if (!focusStatus.current || !poll.has_voted) return;
    const timer = setTimeout(() => {
      focusStatus.current = false;
      statusRef.current?.focus();
    }, FOCUS_DELAY);
    return () => clearTimeout(timer);
  }, [poll.has_voted, dialog]);

  // When the end arrives while the poll is on screen, show it closed.
  const { refresh } = actions;
  useEffect(() => {
    if (!isOpen || !poll.expires_at) return;
    const wait = new Date(poll.expires_at).getTime() - Date.now();
    if (!(wait > 0 && wait < LONGEST_TIMER)) return;
    const timer = setTimeout(() => { void refresh(poll.id); }, wait + 1500);
    return () => clearTimeout(timer);
  }, [isOpen, poll.expires_at, poll.id, refresh]);

  const vote = async (optionId: number) => {
    focusStatus.current = true;
    const recorded = await actions.vote(poll, optionId);
    if (!recorded) focusStatus.current = false;
    return recorded;
  };

  const rank = async (order: number[]) => {
    focusStatus.current = true;
    const recorded = await actions.rank(poll, order);
    if (!recorded) focusStatus.current = false;
    else setDialog(null);
    return recorded;
  };

  // The ranking dialog has nothing to offer once the poll has closed or the vote is in.
  if (dialog === 'rank' && !canVote) setDialog(null);

  const onMenuAction = (action: PollMenuAction) => {
    if (action === 'copy') void actions.copyLink(poll);
    else if (action === 'export') void actions.exportCsv(poll);
    else setDialog(action);
  };

  const ownOption = poll.options.find((option) => option.id === poll.voted_option_id);
  const ownRanking = [...(poll.user_rankings ?? [])]
    .sort((a, b) => a.rank - b.rank)
    .map((ranking) => poll.options.find((option) => option.id === ranking.option_id))
    .filter((option): option is PollOption => option !== undefined);

  const closesNote = isOpen && !resultsVisible ? t('results_hidden_until_close') : null;
  const turnout = poll.eligible_voters
    ? t('turnout', { voted: poll.total_votes, count: poll.eligible_voters })
    : t('total_votes', { count: poll.total_votes });

  const Heading = headingLevel === 3 ? 'h3' : 'h2';
  const questionClass = isDetail
    ? 'text-xl font-bold text-[var(--text-primary)] sm:text-2xl'
    : 'text-lg font-semibold text-[var(--text-primary)]';

  return (
    <GlassCard className="gap-0 overflow-hidden p-0">
      <div className={`h-0.5 vivid:h-1 bg-gradient-to-r ${isOpen ? 'from-amber-500/30 to-orange-500/30' : 'from-gray-400/20 to-gray-500/20'}`} />

      <div className={isDetail ? 'p-5 sm:p-6' : 'p-5'}>
        <div className="mb-3 flex items-start justify-between gap-2">
          <Link to={tenantPath(`/profile/${poll.creator.id}`)} className="group flex min-h-11 min-w-0 items-center gap-3">
            <Avatar
              name={poll.creator.name}
              src={resolveAvatarUrl(poll.creator.avatar_url)}
              size="sm"
              className="shrink-0 ring-2 ring-[var(--border-default)]"
              isBordered
              aria-hidden="true"
            />
            <span className="min-w-0">
              <span className="block break-words text-sm font-semibold text-[var(--text-primary)] transition-colors group-hover:text-[var(--color-primary)]">
                {poll.creator.name}
              </span>
              <span className="block text-xs text-[var(--text-muted)]">{formatRelativeTime(poll.created_at, 'long')}</span>
            </span>
          </Link>
          <PollMenu
            question={question}
            isCreator={isCreator}
            canEdit={poll.can_edit ?? false}
            canClose={poll.can_close ?? false}
            onAction={onMenuAction}
          />
        </div>

        {isDetail ? (
          <h1 id={questionId} className={`break-words ${questionClass}`}>{question}</h1>
        ) : (
          <Heading className={`break-words ${questionClass}`}>
            <Link id={questionId} to={tenantPath(`/polls/${poll.id}`)} className="transition-colors hover:text-[var(--color-primary)] hover:underline">
              {question}
            </Link>
          </Heading>
        )}

        <div className="mt-2 flex flex-wrap items-center gap-2">
          <Chip
            size="sm"
            variant="soft"
            color={isOpen ? 'warning' : 'default'}
            startContent={isOpen ? <BarChart3 className="h-3 w-3" aria-hidden="true" /> : <CheckCircle className="h-3 w-3" aria-hidden="true" />}
          >
            {isOpen ? t('status.open') : t('status.closed')}
          </Chip>
          {isRanked && (
            <Chip size="sm" variant="soft" color="default" startContent={<ListOrdered className="h-3 w-3" aria-hidden="true" />}>
              {t('badges.ranked')}
            </Chip>
          )}
          {poll.is_anonymous && (
            <Chip size="sm" variant="soft" color="default" startContent={<EyeOff className="h-3 w-3" aria-hidden="true" />}>
              {t('badges.anonymous')}
            </Chip>
          )}
          {poll.category && (
            <Chip
              size="sm"
              variant="soft"
              data-testid="poll-category-chip"
              className="bg-accent-soft text-accent-soft-foreground"
              startContent={<Tag className="h-3 w-3" aria-hidden="true" />}
            >
              {poll.category}
            </Chip>
          )}
        </div>

        {description && (
          <p className="mt-3 whitespace-pre-wrap break-words text-sm text-[var(--text-secondary)]">{description}</p>
        )}

        <div className="my-4 space-y-4">
          {poll.is_hidden && (
            <p className="flex items-start gap-2 rounded-lg bg-warning-soft p-3 text-sm text-warning-soft-foreground">
              <EyeOff className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
              <span>{t('hidden_notice')}</span>
            </p>
          )}

          {poll.has_voted && (
            <PollOwnVote
              ref={statusRef}
              isRanked={isRanked}
              choice={ownOption && optionLabel(ownOption)}
              ranking={ownRanking.map((option) => ({ id: option.id, label: optionLabel(option) }))}
              note={closesNote}
            />
          )}

          {canVote && !isRanked && (
            <PollVoteForm options={ballotOptions} question={question} onVote={vote} />
          )}

          {canVote && isRanked && (
            <div className="space-y-3">
              <PollOptionList options={ballotOptions} labelledBy={questionId} />
              <Button
                className={`min-h-11 ${PRIMARY_ACTION}`}
                startContent={<ListOrdered className="h-4 w-4" aria-hidden="true" />}
                onPress={() => setDialog('rank')}
                aria-label={t('rank_in', { question })}
              >
                {t('rank_preferences')}
              </Button>
            </div>
          )}

          {resultsVisible ? (
            <div>
              {isOpen && <p className="mb-3 text-xs font-medium text-[var(--text-secondary)]">{t('running_results')}</p>}
              {isRanked ? (
                <RankedResults poll={poll} labelFor={labelFor} showRounds={isDetail} />
              ) : (
                <PollResults
                  labelledBy={questionId}
                  rows={poll.options.map((option) => ({
                    id: option.id,
                    label: optionLabel(option),
                    votes: option.vote_count,
                    percentage: option.percentage,
                    isOwnChoice: option.id === poll.voted_option_id,
                  }))}
                />
              )}
            </div>
          ) : (
            // Voted, results withheld. A ranked ballot already lists the options.
            !canVote && !(isRanked && ownRanking.length > 0) && (
              <PollOptionList options={ballotOptions} labelledBy={questionId} ownChoiceId={poll.voted_option_id} />
            )
          )}
        </div>

        <TranslateButton
          contentType="poll"
          contentId={poll.id}
          sourceText={poll.question}
          sourceLocale={null}
          onTextChange={onTranslatedText}
          extraFields={translatableFields}
          onFieldsChange={onTranslatedFields}
          className="mb-3"
        />

        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-[var(--text-secondary)]">
          <span className="flex items-center gap-1.5">
            <Users className="h-3.5 w-3.5" aria-hidden="true" />
            {turnout}
          </span>
          <span className="flex items-center gap-1.5">
            <Clock className="h-3.5 w-3.5" aria-hidden="true" />
            <span><PollTiming poll={poll} /></span>
          </span>
        </div>

        <SocialInteractionPanel
          targetType="poll"
          targetId={poll.id}
          initialLiked={poll.is_liked ?? false}
          initialLikesCount={poll.likes_count ?? 0}
          initialCommentsCount={poll.comments_count ?? 0}
          title={poll.question}
          description={poll.description}
          targetOwnerId={poll.creator.id}
          className="mt-3"
          // Its share button copies the address on screen, which is this poll only on its own page.
          showShare={isDetail}
          defaultShowComments={isDetail}
          compact
        />
      </div>

      {dialog === 'rank' && (
        <RankedBallot question={question} options={ballotOptions} onClose={() => setDialog(null)} onSubmit={rank} />
      )}
      {dialog === 'edit' && (
        <EditPollModal poll={poll} onClose={() => setDialog(null)} onSaved={onChange} onRefresh={actions.refresh} />
      )}
      {dialog === 'report' && (
        <ReportPollModal pollId={poll.id} question={question} onClose={() => setDialog(null)} />
      )}
      {dialog === 'close' && (
        <ConfirmPollModal
          title={t('confirm_close.title')}
          message={t('confirm_close.message')}
          confirmLabel={t('close_now')}
          question={question}
          onClose={() => setDialog(null)}
          onConfirm={() => actions.close(poll)}
        />
      )}
      {dialog === 'delete' && (
        <ConfirmPollModal
          title={t('confirm_delete.title')}
          message={t('confirm_delete.message')}
          confirmLabel={t('confirm_delete.confirm')}
          question={question}
          isDanger
          onClose={() => setDialog(null)}
          onConfirm={() => actions.remove(poll)}
        />
      )}
    </GlassCard>
  );
});
