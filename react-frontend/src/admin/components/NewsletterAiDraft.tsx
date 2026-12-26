// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

/**
 * "Draft with AI" on the newsletter page: a button and the window it opens.
 * The community's own AI writes a first version, the administrator reads it
 * here, and only "Use this draft" puts it in the editor. Nothing is saved or
 * sent. The button is absent where the community has not switched this on.
 */

import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import Sparkles from 'lucide-react/icons/sparkles';
import { Button, Modal, ModalBody, ModalContent, ModalFooter, ModalHeader, Textarea } from '@/components/ui';
import { SafeHtml } from '@/components/ui/SafeHtml';
import { logError } from '@/lib/logger';
import { adminNewsletters, type NewsletterAiDraftResult } from '../api/adminApi';

const MAX_BRIEF = 1000;

interface NewsletterAiDraftProps {
  /** There is text in the editor that a draft would replace. */
  replacesContent: boolean;
  onUse: (draft: NewsletterAiDraftResult) => void;
}

/** The draft as text to read: no links to follow by accident, and the cards described in words. */
function readable(content: string, listingsHere: string): string {
  const note = listingsHere.replace(/&/g, '&amp;').replace(/</g, '&lt;');
  return content
    .replace(/<a [^>]*>/g, '<strong>')
    .replace(/<\/a>/g, '</strong>')
    .replace('{{recent_listings}}', () => `<em>${note}</em>`);
}

export function NewsletterAiDraft({ replacesContent, onUse }: NewsletterAiDraftProps) {
  const { t } = useTranslation('admin_newsletters');
  const [available, setAvailable] = useState(false);
  const [isOpen, setIsOpen] = useState(false);
  const [brief, setBrief] = useState('');
  const [writing, setWriting] = useState(false);
  const [error, setError] = useState('');
  const [draft, setDraft] = useState<NewsletterAiDraftResult | null>(null);

  useEffect(() => {
    let current = true;
    adminNewsletters
      .getAiDraftStatus()
      .then((res) => {
        if (current) setAvailable(res.success && res.data?.available === true);
      })
      .catch((err) => logError('NewsletterAiDraft: could not ask whether drafts are available', err));
    return () => {
      current = false;
    };
  }, []);

  if (!available) return null;

  const write = async () => {
    setWriting(true);
    setError('');
    try {
      const res = await adminNewsletters.draftWithAi(brief.trim());
      if (res.success && res.data?.content) {
        setDraft(res.data);
      } else {
        // admin-i18n-ignore: localized server message — AdminNewsletterController
        // refusals are __() keys, guarded by ApiErrorLocalisationTest.
        setError(res.error || t('newsletter_ai_draft.failed'));
      }
    } catch (err) {
      logError('NewsletterAiDraft: draft failed', err);
      setError(t('newsletter_ai_draft.failed'));
    }
    setWriting(false);
  };

  const use = () => {
    if (!draft) return;
    onUse(draft);
    setDraft(null);
    setIsOpen(false);
  };

  return (
    <>
      <Button
        variant="secondary"
        startContent={<Sparkles aria-hidden="true" size={16} />}
        onPress={() => setIsOpen(true)}
      >
        {t('newsletter_ai_draft.button')}
      </Button>

      <Modal isOpen={isOpen} onClose={() => setIsOpen(false)} isDismissable={!writing} size="2xl" scrollBehavior="inside">
        <ModalContent>
          <ModalHeader>{t('newsletter_ai_draft.button')}</ModalHeader>
          <ModalBody>
            <div className="space-y-4">
              <p className="text-sm text-foreground">{t('newsletter_ai_draft.intro')}</p>
              <Textarea
                label={t('newsletter_ai_draft.brief_label')}
                placeholder={t('newsletter_ai_draft.brief_placeholder')}
                value={brief}
                onValueChange={setBrief}
                maxLength={MAX_BRIEF}
                minRows={3}
                variant="secondary"
                isDisabled={writing}
              />
              <p className="text-xs text-muted">{t('newsletter_ai_draft.what_is_sent')}</p>

              <div aria-live="polite">
                {writing && <p className="text-sm text-muted">{t('newsletter_ai_draft.writing')}</p>}
              </div>
              {error && !writing && (
                <p className="text-sm text-danger" role="alert">
                  {error}
                </p>
              )}

              {draft && !writing && (
                <section aria-label={t('newsletter_ai_draft.result')} className="space-y-3 rounded-lg border border-border p-4">
                  <p className="text-sm font-medium text-foreground">{t('newsletter_ai_draft.check')}</p>
                  {draft.subject && (
                    <div>
                      <p className="text-xs text-muted">{t('newsletter_form.label_subject_line')}</p>
                      <p className="text-sm font-semibold text-foreground">{draft.subject}</p>
                    </div>
                  )}
                  {draft.preview_text && (
                    <div>
                      <p className="text-xs text-muted">{t('newsletter_form.label_preview_text')}</p>
                      <p className="text-sm text-foreground">{draft.preview_text}</p>
                    </div>
                  )}
                  <SafeHtml
                    content={readable(draft.content, t('newsletter_ai_draft.listings_here'))}
                    className="space-y-2 break-words text-sm text-foreground [&_h2]:pt-2 [&_h2]:text-base [&_h2]:font-semibold"
                  />
                  {replacesContent && (
                    <p className="text-sm text-warning-soft-foreground">{t('newsletter_ai_draft.replaces')}</p>
                  )}
                </section>
              )}
            </div>
          </ModalBody>
          <ModalFooter className="flex-wrap">
            <Button variant="tertiary" onPress={() => setIsOpen(false)} isDisabled={writing}>
              {t('newsletter_form.cancel')}
            </Button>
            <Button variant={draft ? 'secondary' : 'primary'} onPress={() => void write()} isLoading={writing}>
              {draft ? t('newsletter_ai_draft.again') : t('newsletter_ai_draft.write')}
            </Button>
            {draft && (
              <Button variant="primary" onPress={use} isDisabled={writing}>
                {t('newsletter_ai_draft.use')}
              </Button>
            )}
          </ModalFooter>
        </ModalContent>
      </Modal>
    </>
  );
}

export default NewsletterAiDraft;
