// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import { Button } from '@/components/ui/Button';
import { Checkbox } from '@/components/ui/Checkbox';
import { Chip } from '@/components/ui/Chip';
import { Modal, ModalContent, ModalHeader, ModalHeading, ModalBody, ModalFooter } from '@/components/ui/Modal';
import { Progress } from '@/components/ui/Progress';
import { Skeleton } from '@/components/ui/Skeleton';
import { Spinner } from '@/components/ui/Spinner';
import { Textarea } from '@/components/ui/Textarea';
import { useRef } from 'react';
import { useToast } from '@/contexts/ToastContext';

import Target from 'lucide-react/icons/target';
import CheckCircle from 'lucide-react/icons/circle-check-big';
import XCircle from 'lucide-react/icons/circle-x';
import Upload from 'lucide-react/icons/upload';
import FileTextIcon from 'lucide-react/icons/file-text';
import Sparkles from 'lucide-react/icons/sparkles';
import X from 'lucide-react/icons/x';
import { useTranslation } from 'react-i18next';
import type { QualificationResult } from './JobDetailTypes';

interface ApplyModalProps {
  isOpen: boolean;
  onOpenChange: (isOpen: boolean) => void;
  applyMessage: string;
  setApplyMessage: (v: string) => void;
  cvFile: File | null;
  setCvFile: (f: File | null) => void;
  cvParsed: { skills: string[]; summary?: string } | null;
  setCvParsed: (v: { skills: string[]; summary?: string } | null) => void;
  isSubmitting: boolean;
  savedProfile: { cover_text?: string | null } | null;
  /** The member has used the kept message, or chosen to start fresh: nothing left to offer. */
  isSavedOfferAnswered: boolean;
  setIsSavedOfferAnswered: (v: boolean) => void;
  onDeleteSaved: () => void;
  /** Whether to offer to keep this message: the community allows it, and it is not the kept one. */
  canKeepMessage: boolean;
  keepMessage: boolean;
  setKeepMessage: (v: boolean) => void;
  onApply: () => void;
  onCvDrop: (e: React.DragEvent<HTMLDivElement>) => void;
  onCvTooBig: () => void;
  onCvInvalidType?: () => void;
}

const CV_ACCEPTED_TYPES = [
  'application/pdf',
  'application/msword',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
];
const CV_ACCEPTED_EXTENSIONS = ['.pdf', '.doc', '.docx'];
const CV_MAX_BYTES = 5 * 1024 * 1024;

function isAcceptedCvFile(file: File): boolean {
  if (file.type && CV_ACCEPTED_TYPES.includes(file.type)) return true;
  // Some browsers report an empty/incorrect MIME type — fall back to extension.
  const name = file.name.toLowerCase();
  return CV_ACCEPTED_EXTENSIONS.some((ext) => name.endsWith(ext));
}

export function ApplyModal({
  isOpen,
  onOpenChange,
  applyMessage,
  setApplyMessage,
  cvFile,
  setCvFile,
  cvParsed,
  setCvParsed,
  isSubmitting,
  savedProfile,
  isSavedOfferAnswered,
  setIsSavedOfferAnswered,
  onDeleteSaved,
  canKeepMessage,
  keepMessage,
  setKeepMessage,
  onApply,
  onCvDrop,
  onCvTooBig,
  onCvInvalidType,
}: ApplyModalProps) {
  const { t } = useTranslation('jobs');
  const toast = useToast();
  const cvInputRef = useRef<HTMLInputElement>(null);

  const handleInvalidType = () => {
    if (onCvInvalidType) {
      onCvInvalidType();
    } else {
      toast.error(t('apply.cv_invalid_type'));
    }
  };

  return (
    <Modal isOpen={isOpen} onOpenChange={(open) => {
      if (!open) {
        setApplyMessage('');
        setCvFile(null);
        setCvParsed(null);
        setIsSavedOfferAnswered(false);
        setKeepMessage(false);
      }
      onOpenChange(open);
    }}>
      <ModalContent>
        {(onClose) => (
          <>
            <ModalHeader>{t('apply.title')}</ModalHeader>
            <ModalBody>
              <div className="space-y-4">
                {savedProfile?.cover_text && !isSavedOfferAnswered && (
                  <div className="flex flex-wrap items-center gap-3 p-3 rounded-lg bg-accent/5 border border-accent/20 text-sm">
                    <p className="w-full text-theme-primary">{t('saved_profile.found')}</p>
                    <Button
                      size="sm"
                      variant="secondary"
                      onPress={() => {
                        if (savedProfile.cover_text) setApplyMessage(savedProfile.cover_text);
                        setIsSavedOfferAnswered(true);
                      }}
                    >
                      {t('saved_profile.use')}
                    </Button>
                    <Button
                      size="sm"
                      variant="tertiary"
                      className="text-theme-muted"
                      onPress={() => setIsSavedOfferAnswered(true)}
                    >
                      {t('saved_profile.start_fresh')}
                    </Button>
                    <Button size="sm" variant="tertiary" color="danger" onPress={onDeleteSaved}>
                      {t('saved_profile.delete')}
                    </Button>
                  </div>
                )}

                <Textarea
                  label={t('apply.message_label')}
                  placeholder={t('apply.message_placeholder')}
                  value={applyMessage}
                  onValueChange={setApplyMessage}
                  minRows={4}
                  classNames={{
                    input: 'bg-transparent text-theme-primary',
                    inputWrapper: 'bg-theme-elevated border-theme-default',
                  }}
                />
                {canKeepMessage && (
                  <Checkbox isSelected={keepMessage} onValueChange={setKeepMessage} isDisabled={isSubmitting} size="sm">
                    {t(savedProfile?.cover_text ? 'saved_profile.replace' : 'saved_profile.keep')}
                  </Checkbox>
                )}

                <div className="space-y-1">
                  <label className="text-sm font-medium text-foreground">
                    {t('apply.cv_label')}{' '}
                    <span className="text-muted text-xs">
                      {t('apply.cv_hint')}
                    </span>
                  </label>
                  <div
                    className="border-2 border-dashed border-border rounded-lg p-2 text-center hover:border-accent transition-colors"
                    onDrop={onCvDrop}
                    onDragOver={(e) => e.preventDefault()}
                  >
                    <div className="flex items-center gap-2">
                      <Button
                        fullWidth
                        variant="ghost"
                        onPress={() => cvInputRef.current?.click()}
                        aria-label={t('apply.cv_dropzone_aria')}
                        className="min-h-14 flex-1 [--button-bg:transparent] [--button-bg-hover:var(--surface-hover)]"
                      >
                        {cvFile ? (
                          <span className="flex min-w-0 items-center justify-center gap-2 text-sm text-foreground">
                            <FileTextIcon size={16} aria-hidden="true" />
                            <span className="truncate">{cvFile.name}</span>
                            <span className="text-muted">
                              {t('apply.cv_size_kb', { count: Number((cvFile.size / 1024).toFixed(0)) })}
                            </span>
                          </span>
                        ) : (
                          <span className="text-muted text-sm">
                            <Upload size={20} className="mx-auto mb-1" aria-hidden="true" />
                            {t('apply.cv_drop_prompt')}
                          </span>
                        )}
                      </Button>
                      {cvFile ? (
                        <Button
                          size="sm"
                          variant="danger-soft"
                          color="danger"
                          isIconOnly
                          onPress={() => setCvFile(null)}
                          aria-label={t('apply.cv_remove')}
                        >
                          <X size={14} aria-hidden="true" />
                        </Button>
                      ) : null}
                    </div>
                  </div>
                  <input
                    ref={cvInputRef}
                    type="file"
                    accept=".pdf,.doc,.docx"
                    className="hidden"
                    aria-hidden="true"
                    tabIndex={-1}
                    onChange={(e) => {
                      const file = e.target.files?.[0];
                      if (file) {
                        if (!isAcceptedCvFile(file)) {
                          handleInvalidType();
                        } else if (file.size > CV_MAX_BYTES) {
                          onCvTooBig();
                        } else {
                          setCvFile(file);
                          setCvParsed(null);
                        }
                      }
                      // Reset so re-selecting the same (or a rejected) file re-fires onChange.
                      e.target.value = '';
                    }}
                  />
                </div>

                {cvFile && !cvParsed && (
                  <p className="text-xs text-muted flex items-center gap-1 mt-1">
                    <Sparkles size={12} aria-hidden="true" />
                    {t('cv.parse')}
                  </p>
                )}
                {cvParsed && cvParsed.skills && cvParsed.skills.length > 0 && (
                  <div className="p-2 rounded-lg bg-surface-secondary border border-accent text-xs mt-1">
                    <div className="font-medium text-accent mb-1 flex items-center gap-1">
                      <Sparkles size={12} aria-hidden="true" />
                      {t('cv.detected')}
                    </div>
                    <div className="flex flex-wrap gap-1">
                      {cvParsed.skills.map((skill) => (
                        <Chip key={skill} size="sm" variant="tertiary" color="accent">{skill}</Chip>
                      ))}
                    </div>
                    {cvParsed.summary && (
                      <p className="text-muted mt-1 italic">{cvParsed.summary}</p>
                    )}
                  </div>
                )}
              </div>
            </ModalBody>
            <ModalFooter>
              <Button variant="tertiary" onPress={onClose}>
                {t('apply.cancel')}
              </Button>
              <Button
                onPress={onApply}
                isLoading={isSubmitting}
              >
                {t('apply.submit')}
              </Button>
            </ModalFooter>
          </>
        )}
      </ModalContent>
    </Modal>
  );
}

interface QualificationModalProps {
  isOpen: boolean;
  onOpenChange: (isOpen: boolean) => void;
  qualification: QualificationResult | null;
  isLoading: boolean;
  hasApplied: boolean;
  vacancyStatus: string;
  onApplyOpen: () => void;
}

export function QualificationModal({
  isOpen,
  onOpenChange,
  qualification,
  isLoading,
  hasApplied,
  vacancyStatus,
  onApplyOpen,
}: QualificationModalProps) {
  const { t } = useTranslation('jobs');

  return (
    <Modal isOpen={isOpen} onOpenChange={onOpenChange} size="lg">
      <ModalContent>
        {(onClose) => (
          <>
            <ModalHeader>
              <ModalHeading className="flex items-center gap-2">
                <Target className="w-5 h-5 text-accent" aria-hidden="true" />
                {t('qualified.title')}
              </ModalHeading>
            </ModalHeader>
            <ModalBody>
              {isLoading ? (
                <div role="status" aria-busy="true" aria-label={t('common:loading')} className="space-y-4">
                  <Skeleton className="h-4 w-3/4 rounded" />
                  <Skeleton className="h-8 rounded" />
                  <Skeleton className="h-4 w-1/2 rounded" />
                </div>
              ) : qualification ? (
                <div className="space-y-5">
                  <div className="text-center">
                    <div className="text-4xl font-bold text-theme-primary mb-1">
                      {qualification.percentage}%
                    </div>
                    <p className="text-sm text-theme-muted">
                      {t(`qualified.level_${qualification.level}`)}
                    </p>
                    <p className="text-sm text-theme-subtle mt-1">
                      {t('qualified.matched_count', {
                        matched: qualification.total_matched,
                        total: qualification.total_required,
                      })}
                    </p>
                  </div>

                  <Progress
                    value={qualification.percentage}
                    color={
                      qualification.percentage >= 80 ? 'success' :
                      qualification.percentage >= 60 ? 'primary' :
                      qualification.percentage >= 40 ? 'warning' : 'danger'
                    }
                    className="max-w-full"
                    aria-label={t('aria.qualification_percentage')}
                  />

                  <div className="space-y-2">
                    {qualification.breakdown.map((item) => (
                      <div
                        key={`${item.skill}-${item.matched}`}
                        className={`flex items-center gap-3 p-3 rounded-lg ${
                          item.matched ? 'bg-success/5 border border-success/20' : 'bg-danger/5 border border-danger/20'
                        }`}
                      >
                        {item.matched ? (
                          <CheckCircle className="w-5 h-5 text-success flex-shrink-0" aria-hidden="true" />
                        ) : (
                          <XCircle className="w-5 h-5 text-danger flex-shrink-0" aria-hidden="true" />
                        )}
                        <span className={`text-sm ${item.matched ? 'text-success' : 'text-danger'}`}>
                          {item.skill}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              ) : (
                <div className="flex justify-center py-8" role="status" aria-busy="true" aria-label={t('common:loading')}>
                  <Spinner />
                </div>
              )}
            </ModalBody>
            <ModalFooter>
              <Button variant="flat" onPress={onClose}>
                {t('apply.cancel')}
              </Button>
              {qualification && qualification.percentage > 0 && !hasApplied && vacancyStatus === 'open' && (
                <Button
                  color="primary"
                  onPress={() => {
                    onClose();
                    onApplyOpen();
                  }}
                >
                  {t('apply.button')}
                </Button>
              )}
            </ModalFooter>
          </>
        )}
      </ModalContent>
    </Modal>
  );
}

interface RenewModalProps {
  isOpen: boolean;
  onOpenChange: (isOpen: boolean) => void;
  renewDays: number;
  setRenewDays: (d: number) => void;
  isRenewing: boolean;
  onRenew: () => void;
}

export function RenewModal({
  isOpen,
  onOpenChange,
  renewDays,
  setRenewDays,
  isRenewing,
  onRenew,
}: RenewModalProps) {
  const { t } = useTranslation('jobs');

  return (
    <Modal isOpen={isOpen} onOpenChange={onOpenChange}>
      <ModalContent>
        {(onClose) => (
          <>
            <ModalHeader>{t('renew.title')}</ModalHeader>
            <ModalBody>
              <p className="text-theme-muted mb-4">{t('renew.description')}</p>
              <div className="flex gap-2">
                {[7, 14, 30, 60].map((d) => (
                  <Button
                    key={d}
                    size="sm"
                    variant={renewDays === d ? 'solid' : 'flat'}
                    color={renewDays === d ? 'primary' : 'default'}
                    onPress={() => setRenewDays(d)}
                  >
                    {d} {t('analytics.days')}
                  </Button>
                ))}
              </div>
            </ModalBody>
            <ModalFooter>
              <Button variant="flat" onPress={onClose}>
                {t('apply.cancel')}
              </Button>
              <Button
                color="primary"
                onPress={onRenew}
                isLoading={isRenewing}
              >
                {t('renew.button')}
              </Button>
            </ModalFooter>
          </>
        )}
      </ModalContent>
    </Modal>
  );
}

interface DeleteModalProps {
  isOpen: boolean;
  onOpenChange: (isOpen: boolean) => void;
  onDelete: () => void;
}

export function DeleteModal({ isOpen, onOpenChange, onDelete }: DeleteModalProps) {
  const { t } = useTranslation('jobs');

  return (
    <Modal isOpen={isOpen} onOpenChange={onOpenChange} size="sm">
      <ModalContent>
        {(onClose) => (
          <>
            <ModalHeader>{t('detail.confirm_delete_title')}</ModalHeader>
            <ModalBody>
              <p className="text-theme-muted">{t('detail.confirm_delete')}</p>
            </ModalBody>
            <ModalFooter>
              <Button variant="flat" onPress={onClose}>
                {t('apply.cancel')}
              </Button>
              <Button color="danger" onPress={onDelete}>
                {t('detail.delete')}
              </Button>
            </ModalFooter>
          </>
        )}
      </ModalContent>
    </Modal>
  );
}

interface DeclineModalProps {
  isOpen: boolean;
  titleKey: string;
  notesLabelKey: string;
  notesPlaceholderKey: string;
  declineNotes: string;
  setDeclineNotes: (v: string) => void;
  isLoading: boolean;
  onClose: () => void;
  onConfirm: () => void;
}

export function DeclineModal({
  isOpen,
  titleKey,
  notesLabelKey,
  notesPlaceholderKey,
  declineNotes,
  setDeclineNotes,
  isLoading,
  onClose,
  onConfirm,
}: DeclineModalProps) {
  const { t } = useTranslation('jobs');

  return (
    <Modal isOpen={isOpen} onClose={onClose} size="sm">
      <ModalContent>
        <ModalHeader>{t(titleKey)}</ModalHeader>
        <ModalBody>
          <Textarea
            label={t(notesLabelKey)}
            placeholder={t(notesPlaceholderKey)}
            value={declineNotes}
            onValueChange={setDeclineNotes}
            minRows={3}
            classNames={{
              input: 'bg-transparent text-theme-primary',
              inputWrapper: 'bg-theme-elevated border-theme-default',
            }}
          />
        </ModalBody>
        <ModalFooter>
          <Button variant="flat" onPress={onClose}>
            {t('apply.cancel')}
          </Button>
          <Button color="danger" isLoading={isLoading} onPress={onConfirm}>
            {t(titleKey)}
          </Button>
        </ModalFooter>
      </ModalContent>
    </Modal>
  );
}
