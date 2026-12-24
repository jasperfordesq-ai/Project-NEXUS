import { Button } from '@/components/ui/Button';
import { Chip } from '@/components/ui/Chip';
import { Description } from '@/components/ui/Description';
import { GlassCard } from '@/components/ui/GlassCard';
import { Input } from '@/components/ui/Input';
import { Label } from '@/components/ui/Label';
import { Modal, ModalContent, ModalHeader, ModalBody, ModalFooter } from '@/components/ui/Modal';
import { NumberField } from '@/components/ui/NumberField';
import { Select, SelectItem } from '@/components/ui/Select';
import { Spinner } from '@/components/ui/Spinner';
import { Textarea } from '@/components/ui/Textarea';
import { useDisclosure } from '@/components/ui/useDisclosure';
// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

/**
 * Create/Edit Challenge Page - Admin-only form for ideation challenges
 *
 * Features:
 * - Create new challenge or edit existing (via :id param)
 * - Category dropdown from API (I1)
 * - Template picker modal (I9)
 * - All fields: title, description, category, prize, deadlines, max ideas, status
 * - Tag input with chips
 * - Validation with error display
 * - Redirects non-admin users
 */

import { useState, useEffect, useRef } from 'react';
import { useParams, useNavigate } from 'react-router-dom';

import ArrowLeft from 'lucide-react/icons/arrow-left';
import FileText from 'lucide-react/icons/file-text';
import Eye from 'lucide-react/icons/eye';
import HelpCircle from 'lucide-react/icons/circle-help';
import { useTranslation } from 'react-i18next';
import { useAuth, useToast, useTenant } from '@/contexts';
import { PageMeta } from '@/components/seo';
import { usePageTitle } from '@/hooks';
import { api, type ApiResponse } from '@/lib/api';
import { logError } from '@/lib/logger';
import { ImageUploader } from '@/components/compose/shared/ImageUploader';
import { resolveThumbnailUrl } from '@/lib/helpers';
import { parseCriteria } from './ideaParts';

/* ───────────────────────── Types ───────────────────────── */

interface ChallengeForm {
  title: string;
  description: string;
  category: string;
  prize_description: string;
  /** As typed, on the community's clock: "2027-07-15T20:00", or "2027-07-15" for the end of that day. */
  submission_deadline: string;
  voting_deadline: string;
  max_ideas_per_user: string;
  status: string;
  cover_image: string;
  /** One per line. */
  evaluation_criteria: string;
  tags: string[];
}

interface ChallengeData {
  id: number;
  title: string;
  description: string;
  category: string | null;
  prize_description: string | null;
  submission_deadline: string | null;
  voting_deadline: string | null;
  max_ideas_per_user: number | null;
  status: string;
  cover_image: string | null;
  evaluation_criteria?: unknown;
  tags: string[];
}

interface Category {
  id: number;
  name: string;
  slug: string;
  icon: string | null;
  color: string | null;
}

interface Template {
  id: number;
  name: string;
  description: string | null;
  category: string | null;
  tags: string[];
  created_at: string;
}

interface TemplateData {
  title: string;
  description: string;
  category: string | null;
  prize_description: string | null;
  submission_deadline: string | null;
  voting_deadline: string | null;
  max_ideas_per_user: number | null;
  cover_image: string | null;
  tags: string[];
}

const INITIAL_FORM: ChallengeForm = {
  title: '',
  description: '',
  category: '',
  prize_description: '',
  submission_deadline: '',
  voting_deadline: '',
  max_ideas_per_user: '',
  status: 'draft',
  cover_image: '',
  evaluation_criteria: '',
  tags: [],
};

const DEADLINES = ['submission_deadline', 'voting_deadline'] as const;

/* ───────────────────────── Main Component ───────────────────────── */

export function CreateChallengePage() {
  const { t } = useTranslation('ideation');
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const { user } = useAuth();
  const { tenant, tenantPath } = useTenant();
  const toast = useToast();

  const isEdit = Boolean(id);

  usePageTitle(isEdit ? t('edit_page.page_title') : t('create_page.page_title'));

  const [form, setForm] = useState<ChallengeForm>(INITIAL_FORM);
  const [isLoading, setIsLoading] = useState(isEdit);
  const [isSaving, setIsSaving] = useState(false);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [tagInput, setTagInput] = useState('');
  const [photo, setPhoto] = useState<File | null>(null);
  const [photoPreview, setPhotoPreview] = useState<string | null>(null);
  const deadlinesRef = useRef<HTMLDivElement>(null);

  // Categories (I1)
  const [categories, setCategories] = useState<Category[]>([]);

  // Templates (I9)
  const { isOpen: isTemplateOpen, onOpen: onTemplateOpen, onClose: onTemplateClose } = useDisclosure();
  const [templates, setTemplates] = useState<Template[]>([]);
  const [selectedTemplateId, setSelectedTemplateId] = useState<number | null>(null);
  const [isApplyingTemplate, setIsApplyingTemplate] = useState(false);

  const isAdmin = user?.role && ['admin', 'tenant_admin', 'tenant_super_admin', 'super_admin'].includes(user.role);

  // Redirect non-admins
  useEffect(() => {
    if (!isAdmin) {
      navigate(tenantPath('/ideation'), { replace: true });
    }
  }, [isAdmin, navigate, tenantPath]);

  // Fetch categories
  useEffect(() => {
    let cancelled = false;
    const fetchCategories = async () => {
      try {
        const response = await api.get<Category[]>('/v2/ideation-categories');
        if (cancelled) return;
        if (response.success && response.data) {
          setCategories(Array.isArray(response.data) ? response.data : []);
        }
      } catch (err) {
        if (!cancelled) logError('Failed to fetch categories', err);
      }
    };
    fetchCategories();
    return () => { cancelled = true; };
  }, []);

  // Templates are read up front: the button is only offered when there are some.
  useEffect(() => {
    if (isEdit) return;
    let cancelled = false;
    const fetchTemplates = async () => {
      try {
        const response = await api.get<Template[]>('/v2/ideation-templates');
        if (!cancelled && response.success && Array.isArray(response.data)) setTemplates(response.data);
      } catch (err) {
        if (!cancelled) logError('Failed to fetch templates', err);
      }
    };
    fetchTemplates();
    return () => { cancelled = true; };
  }, [isEdit]);

  // Load existing challenge for editing
  useEffect(() => {
    if (!isEdit || !id) return;

    let cancelled = false;
    const fetchChallenge = async () => {
      try {
        setIsLoading(true);
        const response = await api.get<ChallengeData>(`/v2/ideation-challenges/${id}`);
        if (cancelled) return;

        if (response.success && response.data) {
          const challenge = response.data;
          setForm({
            title: challenge.title ?? '',
            description: challenge.description ?? '',
            category: challenge.category ?? '',
            prize_description: challenge.prize_description ?? '',
            submission_deadline: challenge.submission_deadline
              ? challenge.submission_deadline.slice(0, 16)
              : '',
            voting_deadline: challenge.voting_deadline
              ? challenge.voting_deadline.slice(0, 16)
              : '',
            max_ideas_per_user: challenge.max_ideas_per_user != null
              ? String(challenge.max_ideas_per_user)
              : '',
            status: challenge.status ?? 'draft',
            cover_image: challenge.cover_image ?? '',
            evaluation_criteria: parseCriteria(challenge.evaluation_criteria).join('\n'),
            tags: challenge.tags ?? [],
          });
        }
      } catch (err) {
        if (cancelled) return;
        logError('Failed to fetch challenge for editing', err);
        toast.error(t('toast.error_generic'));
        navigate(tenantPath('/ideation'));
      } finally {
        if (!cancelled) setIsLoading(false);
      }
    };

    fetchChallenge();
    return () => { cancelled = true; };
  }, [id, isEdit, navigate, tenantPath, toast, t]);

  const updateField = (field: keyof ChallengeForm, value: string) => {
    setForm(prev => ({ ...prev, [field]: value }));
    if (errors[field]) {
      setErrors(prev => {
        const next = { ...prev };
        delete next[field];
        return next;
      });
    }
  };

  const handleTagKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      const tag = tagInput.trim();
      if (tag && !form.tags.includes(tag)) {
        setForm(prev => ({ ...prev, tags: [...prev.tags, tag] }));
      }
      setTagInput('');
    }
  };

  const removeTag = (tagToRemove: string) => {
    setForm(prev => ({
      ...prev,
      tags: prev.tags.filter(t => t !== tagToRemove),
    }));
  };

  const validate = (): boolean => {
    const newErrors: Record<string, string> = {};

    if (!form.title.trim()) {
      newErrors.title = t('validation.title_required');
    }
    if (!form.description.trim()) {
      newErrors.description = t('validation.description_required');
    }
    for (const field of DEADLINES) {
      // A browser reports a half-typed day or time as empty. Only `badInput` says there is something there.
      const inputs = deadlinesRef.current?.querySelectorAll<HTMLInputElement>(`[name="${field}"]`) ?? [];
      const halfTyped = Array.from(inputs).some((input) => input.validity.badInput);
      if (halfTyped || form[field].startsWith('T')) newErrors[field] = t('validation.deadline_incomplete');
    }

    setErrors(newErrors);
    return Object.keys(newErrors).length === 0;
  };

  // A refusal resolves with { success: false }: mark the fields it names, and
  // always say why, because not every field shows its own error.
  const showRefusal = (response: ApiResponse) => {
    const fieldErrors: Record<string, string> = {};
    for (const { field, message } of response.errors ?? []) {
      if (field && message) fieldErrors[field] = message;
    }
    setErrors(fieldErrors);
    toast.error(response.error || t('toast.error_generic'));
  };

  // The challenge is already saved, so a refused photo is reported on its own.
  const uploadPhoto = async (challengeId: number | string) => {
    if (!photo) return;
    const response = await api.upload(`/v2/ideation-challenges/${challengeId}/image`, photo, 'image');
    if (!response.success) toast.error(response.error || t('toast.error_generic'));
  };

  const handleSubmit = async () => {
    if (!validate()) return;

    setIsSaving(true);
    try {
      const payload: Record<string, unknown> = {
        title: form.title.trim(),
        description: form.description.trim(),
        category: form.category.trim() || null,
        prize_description: form.prize_description.trim() || null,
        submission_deadline: form.submission_deadline || null,
        voting_deadline: form.voting_deadline || null,
        max_ideas_per_user: form.max_ideas_per_user ? parseInt(form.max_ideas_per_user, 10) : null,
        cover_image: form.cover_image.trim() || null,
        evaluation_criteria: form.evaluation_criteria.split('\n').map((line) => line.trim()).filter(Boolean),
        tags: form.tags,
      };

      if (!isEdit) {
        payload.status = form.status;
      }

      if (isEdit && id) {
        const response = await api.put(`/v2/ideation-challenges/${id}`, payload);
        if (response.success) {
          await uploadPhoto(id);
          toast.success(t('toast.challenge_updated'));
          navigate(tenantPath(`/ideation/${id}`));
        } else {
          showRefusal(response);
        }
      } else {
        const response = await api.post<ChallengeData>('/v2/ideation-challenges', payload);
        if (response.success && response.data) {
          await uploadPhoto(response.data.id);
          toast.success(t('toast.challenge_created'));
          navigate(tenantPath(`/ideation/${response.data.id}`));
        } else {
          showRefusal(response);
        }
      }
    } catch (err: unknown) {
      logError('Failed to save challenge', err);
      toast.error(t('toast.error_generic'));
    } finally {
      setIsSaving(false);
    }
  };

  const handleApplyTemplate = async () => {
    if (!selectedTemplateId) return;

    setIsApplyingTemplate(true);
    try {
      const response = await api.get<TemplateData>(`/v2/ideation-templates/${selectedTemplateId}/data`);
      if (response.success && response.data) {
        const td = response.data;
        setForm({
          title: td.title ?? '',
          description: td.description ?? '',
          category: td.category ?? '',
          prize_description: td.prize_description ?? '',
          submission_deadline: td.submission_deadline
            ? td.submission_deadline.slice(0, 16)
            : '',
          voting_deadline: td.voting_deadline
            ? td.voting_deadline.slice(0, 16)
            : '',
          max_ideas_per_user: td.max_ideas_per_user != null
            ? String(td.max_ideas_per_user)
            : '',
          status: 'draft',
          cover_image: td.cover_image ?? '',
          evaluation_criteria: '',
          tags: td.tags ?? [],
        });
        onTemplateClose();
        toast.success(t('toast.template_applied'));
      }
    } catch (err) {
      logError('Failed to apply template', err);
      toast.error(t('toast.error_generic'));
    } finally {
      setIsApplyingTemplate(false);
    }
  };

  if (!isAdmin) {
    return null;
  }

  if (isLoading) {
    return (
      <div role="status" aria-busy="true" aria-label={t('loading')} className="flex justify-center py-12">
        <Spinner size="lg" />
      </div>
    );
  }

  return (
    <div className="max-w-3xl mx-auto px-4 py-6">
      <PageMeta title={t('page_meta.create_challenge.title')} noIndex />
      {/* Back link */}
      <Button
        variant="light"
        startContent={<ArrowLeft className="w-4 h-4" />}
        className="mb-4 -ml-2"
        onPress={() => navigate(isEdit
          ? tenantPath(`/ideation/${id}`)
          : tenantPath('/ideation')
        )}
      >
        {isEdit ? t('idea_detail.back_to_challenge') : t('title')}
      </Button>

      {/* Header */}
      <div className="flex items-center justify-between mb-6">
        <div>
          <h1 className="text-2xl font-bold text-[var(--color-text)]">
            {isEdit ? t('edit_page.title') : t('create_page.title')}
          </h1>
          {!isEdit && (
            <p className="text-sm text-[var(--color-text-secondary)] mt-1">
              {t('create_page.subtitle')}
            </p>
          )}
        </div>

        {/* Template picker button (I9) - only on create */}
        {!isEdit && templates.length > 0 && (
          <Button
            variant="flat"
            startContent={<FileText className="w-4 h-4" />}
            onPress={onTemplateOpen}
          >
            {t('templates.start_from_template')}
          </Button>
        )}
      </div>

      {/* Form */}
      <GlassCard className="p-6">
        <div className="space-y-5">
          {/* Challenge Framing Guidance */}
          {!isEdit && (
            <div className="rounded-xl border border-accent/20 bg-accent/5 p-4 space-y-3">
              <div className="flex items-start gap-2">
                <HelpCircle className="w-5 h-5 text-accent shrink-0 mt-0.5" />
                <div>
                  <h3 className="text-sm font-semibold text-[var(--color-text)] mb-1">
                    {t('guidance.title')}
                  </h3>
                  <p className="text-sm text-[var(--color-text-secondary)]">
                    {t('guidance.intro')}
                  </p>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="space-y-1">
                  <p className="text-xs font-medium text-[var(--color-text)]">
                    {t('guidance.tips.clear_problem.title')}
                  </p>
                  <p className="text-xs text-[var(--color-text-tertiary)]">
                    {t('guidance.tips.clear_problem.description')}
                  </p>
                </div>
                <div className="space-y-1">
                  <p className="text-xs font-medium text-[var(--color-text)]">
                    {t('guidance.tips.scope.title')}
                  </p>
                  <p className="text-xs text-[var(--color-text-tertiary)]">
                    {t('guidance.tips.scope.description')}
                  </p>
                </div>
                <div className="space-y-1">
                  <p className="text-xs font-medium text-[var(--color-text)]">
                    {t('guidance.tips.criteria.title')}
                  </p>
                  <p className="text-xs text-[var(--color-text-tertiary)]">
                    {t('guidance.tips.criteria.description')}
                  </p>
                </div>
                <div className="space-y-1">
                  <p className="text-xs font-medium text-[var(--color-text)]">
                    {t('guidance.tips.engagement.title')}
                  </p>
                  <p className="text-xs text-[var(--color-text-tertiary)]">
                    {t('guidance.tips.engagement.description')}
                  </p>
                </div>
              </div>

              <details className="group">
                <summary className="text-xs font-medium text-accent cursor-pointer hover:underline">
                  {t('guidance.examples_toggle')}
                </summary>
                <div className="mt-2 space-y-2 text-xs text-[var(--color-text-secondary)]">
                  <div className="p-2 rounded-lg bg-[var(--color-surface)]">
                    <p className="font-medium text-[var(--color-text)]">{t('guidance.example_good.label')}</p>
                    <p className="italic mt-0.5">&ldquo;{t('guidance.example_good.text')}&rdquo;</p>
                  </div>
                  <div className="p-2 rounded-lg bg-[var(--color-surface)]">
                    <p className="font-medium text-[var(--color-text)]">{t('guidance.example_weak.label')}</p>
                    <p className="italic mt-0.5">&ldquo;{t('guidance.example_weak.text')}&rdquo;</p>
                    <p className="text-[var(--color-text-tertiary)] mt-0.5">{t('guidance.example_weak.why')}</p>
                  </div>
                </div>
              </details>
            </div>
          )}

          {/* Title */}
          <Input
            label={t('form.title_label')}
            placeholder={t('form.title_placeholder')}
            value={form.title}
            onValueChange={(val) => updateField('title', val)}
            variant="bordered"
            isRequired
            isInvalid={Boolean(errors.title)}
            errorMessage={errors.title}
          />

          {/* Description */}
          <Textarea
            label={t('form.description_label')}
            placeholder={t('form.description_placeholder')}
            description={t('form.description_helper')}
            value={form.description}
            onValueChange={(val) => updateField('description', val)}
            variant="bordered"
            minRows={4}
            isRequired
            isInvalid={Boolean(errors.description)}
            errorMessage={errors.description}
          />

          {/* Category (I1 - dropdown from API) */}
          {categories.length > 0 ? (
            <Select
              label={t('form.category_label')}
              placeholder={t('form.category_placeholder')}
              selectedKeys={form.category ? new Set([form.category]) : new Set<string>()}
              onSelectionChange={(keys) => {
                if (keys === 'all') return;
                const selected = Array.from(keys)[0];
                updateField('category', selected ? String(selected) : '');
              }}
              variant="bordered"
            >
              {categories.map((cat) => (
                <SelectItem key={cat.name} id={cat.name}>
                  {cat.name}
                </SelectItem>
              ))}
            </Select>
          ) : (
            <Input
              label={t('form.category_free_label')}
              placeholder={t('form.category_free_placeholder')}
              value={form.category}
              onValueChange={(val) => updateField('category', val)}
              variant="bordered"
            />
          )}

          {/* Photo */}
          <div>
            <p className="mb-2 text-sm font-medium text-[var(--color-text)]">{t('cover_image.label')}</p>
            <ImageUploader
              file={photo}
              preview={photoPreview ?? (form.cover_image ? resolveThumbnailUrl(form.cover_image, { width: 640, height: 480 }) : null)}
              maxSizeMb={8}
              onSelect={(file, preview) => { setPhoto(file); setPhotoPreview(preview); }}
              onRemove={() => { setPhoto(null); setPhotoPreview(null); updateField('cover_image', ''); }}
              onError={(message) => toast.error(message)}
            />
          </div>

          {/* How ideas are chosen: one line each */}
          <Textarea
            label={t('form.evaluation_criteria_label')}
            placeholder={t('form.evaluation_criteria_placeholder')}
            description={t('form.evaluation_criteria_helper')}
            value={form.evaluation_criteria}
            onValueChange={(val) => updateField('evaluation_criteria', val)}
            variant="bordered"
            minRows={2}
          />

          {/* Tags */}
          <div>
            <Input
              label={t('tags.label')}
              placeholder={t('tags.placeholder')}
              description={t('tags.helper')}
              value={tagInput}
              onValueChange={setTagInput}
              onKeyDown={handleTagKeyDown}
              variant="bordered"
            />
            {form.tags.length > 0 && (
              <div className="flex flex-wrap gap-1.5 mt-2">
                {form.tags.map((tag) => (
                  <Chip
                    key={tag}
                    size="sm"
                    variant="flat"
                    onClose={() => removeTag(tag)}
                  >
                    {tag}
                  </Chip>
                ))}
              </div>
            )}
          </div>

          {/* Prize Description */}
          <Textarea
            label={t('form.prize_label')}
            placeholder={t('form.prize_placeholder')}
            description={t('form.prize_helper')}
            value={form.prize_description}
            onValueChange={(val) => updateField('prize_description', val)}
            variant="bordered"
            minRows={2}
          />

          {/* Deadlines */}
          <div ref={deadlinesRef} className="space-y-4">
            {DEADLINES.map((field) => {
              const label = t(`form.${field}_label`);
              const [day = '', time = ''] = form[field].split('T');
              const change = (nextDay: string, nextTime: string) =>
                updateField(field, nextTime ? `${nextDay}T${nextTime}` : nextDay);
              return (
                <fieldset key={field} className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                  <legend className="sr-only">{label}</legend>
                  <Input
                    type="date"
                    name={field}
                    label={label}
                    value={day}
                    onValueChange={(val) => change(val, time)}
                    variant="bordered"
                    isInvalid={Boolean(errors[field])}
                    errorMessage={errors[field]}
                  />
                  <Input
                    type="time"
                    name={field}
                    label={t('form.deadline_time_label')}
                    description={t('form.deadline_time_helper', { timezone: tenant?.settings?.timezone ?? 'UTC' })}
                    value={time}
                    onValueChange={(val) => change(day, val)}
                    variant="bordered"
                  />
                </fieldset>
              );
            })}
          </div>

          {/* Max Ideas Per User */}
          <NumberField
            minValue={1}
            value={form.max_ideas_per_user === '' ? undefined : Number(form.max_ideas_per_user)}
            onChange={(val) =>
              updateField(
                'max_ideas_per_user',
                val === undefined || Number.isNaN(val) ? '' : String(val),
              )
            }
          >
            <Label>{t('form.max_ideas_label')}</Label>
            <NumberField.Group>
              <NumberField.DecrementButton />
              <NumberField.Input placeholder={t('form.max_ideas_placeholder')} />
              <NumberField.IncrementButton />
            </NumberField.Group>
            <Description>{t('form.max_ideas_helper')}</Description>
          </NumberField>

          {/* Status (only for create) */}
          {!isEdit && (
            <Select
              label={t('form.status_label')}
              selectedKeys={[form.status]}
              onSelectionChange={(keys) => {
                const selected = Array.from(keys)[0];
                if (selected) updateField('status', String(selected));
              }}
              variant="bordered"
            >
              <SelectItem key="draft" id="draft">{t('status.draft')}</SelectItem>
              <SelectItem key="open" id="open">{t('status.open')}</SelectItem>
            </Select>
          )}

          {/* Submit */}
          <div className="flex justify-end gap-3 pt-2">
            <Button
              variant="flat"
              onPress={() => navigate(isEdit
                ? tenantPath(`/ideation/${id}`)
                : tenantPath('/ideation')
              )}
            >
              {t('form.cancel')}
            </Button>
            <Button
              color="primary"
              isLoading={isSaving}
              onPress={handleSubmit}
            >
              {isSaving
                ? (isEdit ? t('form.updating') : t('form.creating'))
                : (isEdit ? t('form.update') : t('form.create'))
              }
            </Button>
          </div>
        </div>
      </GlassCard>

      {/* Template Picker Modal (I9) */}
      <Modal isOpen={isTemplateOpen} onClose={onTemplateClose} size="2xl" scrollBehavior="inside">
        <ModalContent>
          <ModalHeader>{t('templates.title')}</ModalHeader>
          <ModalBody>
            {templates.length > 0 && (
              <div className="space-y-3">
                {templates.map((tmpl) => (
                  <GlassCard
                    key={tmpl.id}
                    className={`p-4 cursor-pointer transition-all ${
                      selectedTemplateId === tmpl.id
                        ? 'ring-2 ring-accent bg-accent/5'
                        : 'hover:bg-[var(--color-surface-hover)]'
                    }`}
                    onClick={() => setSelectedTemplateId(tmpl.id)}
                  >
                    <h4 className="font-semibold text-[var(--color-text)] mb-1">
                      {tmpl.name}
                    </h4>
                    {tmpl.description && (
                      <p className="text-sm text-[var(--color-text-secondary)] mb-2">
                        {tmpl.description}
                      </p>
                    )}
                    <div className="flex items-center gap-2 flex-wrap">
                      {tmpl.category && (
                        <Chip size="sm" variant="flat">{tmpl.category}</Chip>
                      )}
                      {tmpl.tags?.map((tag) => (
                        <Chip key={tag} size="sm" variant="bordered" className="text-xs">{tag}</Chip>
                      ))}
                    </div>
                  </GlassCard>
                ))}
              </div>
            )}
          </ModalBody>
          <ModalFooter>
            <Button variant="flat" onPress={onTemplateClose}>
              {t('form.cancel')}
            </Button>
            <Button
              color="primary"
              isLoading={isApplyingTemplate}
              isDisabled={!selectedTemplateId}
              startContent={<Eye className="w-4 h-4" />}
              onPress={handleApplyTemplate}
            >
              {t('templates.use_template')}
            </Button>
          </ModalFooter>
        </ModalContent>
      </Modal>
    </div>
  );
}

export default CreateChallengePage;
