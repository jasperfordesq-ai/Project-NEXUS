import { getFormattingLocale } from '@/lib/helpers';
import { Button, Card, CardHeader, CardBody, Input, Chip, Spinner, Select, SelectItem, Switch, Tooltip } from '@/components/ui';
// Copyright Â© 2024â€“2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

/**
 * Newsletter Segment Form
 * Create and edit audience segments with a dynamic rule builder.
 */

import { useState, useCallback, useEffect } from 'react';
import { useNavigate, useParams } from 'react-router-dom';

import { Separator } from '@/components/ui';
import Save from 'lucide-react/icons/save';
import ArrowLeft from 'lucide-react/icons/arrow-left';
import Plus from 'lucide-react/icons/plus';
import Trash2 from 'lucide-react/icons/trash-2';
import Eye from 'lucide-react/icons/eye';
import Users from 'lucide-react/icons/users';
import Sparkles from 'lucide-react/icons/sparkles';
import Lightbulb from 'lucide-react/icons/lightbulb';
import { useTranslation } from 'react-i18next';
import { usePageTitle } from '@/hooks';
import { useTenant } from '@/contexts';
import { adminNewsletters } from '../../api/adminApi';
import { PageHeader } from '../../components/PageHeader';

// â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
// Types
// â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€

interface SegmentRule {
  id: string;
  field: string;
  operator: string;
  value: string;
}

interface SegmentSuggestion {
  name: string;
  description: string;
  match_type: string;
  rules: Array<{ field: string; operator: string; value: string }>;
  estimated_count: number;
}

// â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
// Rule Field Configuration
// â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€

interface RuleFieldConfig {
  key: string;
  type: 'number' | 'text' | 'select' | 'date' | 'boolean';
  operators: string[];
  options?: string[];
}

// Every field here must be implemented by NewsletterService::buildSupportedConditionClause();
// the server refuses (422) any rule it cannot apply rather than dropping it and
// widening the audience. 'community_rank' was removed (E-145 data-01): it has no
// single meaning in the data (rank position or score, both a short-lived cache).
// 'activity_score' was removed (E-145 data-03): it read a table that never existed,
// and the platform's two activity scores are different measures on different scales.
const RULE_FIELDS: RuleFieldConfig[] = [
  { key: 'login_recency', type: 'number', operators: ['less_than', 'greater_than'] },
  { key: 'transaction_count', type: 'number', operators: ['equals', 'greater_than', 'less_than'] },
  { key: 'email_open_rate', type: 'number', operators: ['greater_than', 'less_than'] },
  { key: 'email_click_rate', type: 'number', operators: ['greater_than', 'less_than'] },
  { key: 'county', type: 'text', operators: ['equals', 'contains', 'in'] },
  { key: 'town', type: 'text', operators: ['equals', 'contains', 'in'] },
  { key: 'group_membership', type: 'select', operators: ['in', 'not_in'] },
  { key: 'profile_type', type: 'select', operators: ['equals', 'not_equals'], options: ['individual', 'organisation'] },
  { key: 'user_role', type: 'select', operators: ['equals', 'not_equals'], options: ['member', 'admin', 'broker'] },
  { key: 'member_since', type: 'date', operators: ['before', 'after'] },
  { key: 'has_listings', type: 'boolean', operators: ['equals'] },
  { key: 'listing_count', type: 'number', operators: ['equals', 'greater_than', 'less_than'] },
];

function generateId(): string {
  return Math.random().toString(36).substring(2, 9);
}

const getFieldConfig = (fieldKey: string): RuleFieldConfig | undefined =>
  RULE_FIELDS.find(f => f.key === fieldKey);

// â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
// Component
// â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€

export function SegmentForm() {
  const { t } = useTranslation('admin_newsletters');
  const { tenantPath } = useTenant();
  const { id } = useParams<{ id: string }>();
  const isEdit = Boolean(id);
  const navigate = useNavigate();
  usePageTitle(isEdit ? t('segment_form.title_edit') : t('segment_form.title_create'));

  // Form state
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [isActive, setIsActive] = useState(true);
  const [matchType, setMatchType] = useState<'all' | 'any'>('all');
  const [rules, setRules] = useState<SegmentRule[]>([
    { id: generateId(), field: '', operator: '', value: '' },
  ]);

  // UI state
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [previewCount, setPreviewCount] = useState<number | null>(null);
  const [previewing, setPreviewing] = useState(false);
  const [suggestions, setSuggestions] = useState<SegmentSuggestion[]>([]);
  const [loadingSuggestions, setLoadingSuggestions] = useState(false);
  const [errors, setErrors] = useState<Record<string, string>>({});

  // Load existing segment for edit mode
  useEffect(() => {
    if (!isEdit || !id) return;
    setLoading(true);
    adminNewsletters.getSegment(Number(id)).then(res => {
      if (res.success && res.data) {
        const seg = res.data as Record<string, unknown>;
        setName((seg.name as string) || '');
        setDescription((seg.description as string) || '');
        setIsActive(Boolean(seg.is_active));
        setMatchType((seg.match_type as 'all' | 'any') || 'all');

        let parsedRules: Array<{ field: string; operator: string; value: string }> = [];
        if (typeof seg.rules === 'string') {
          try { parsedRules = JSON.parse(seg.rules); } catch { /* empty */ }
        } else if (Array.isArray(seg.rules)) {
          parsedRules = seg.rules as Array<{ field: string; operator: string; value: string }>;
        }

        if (parsedRules.length > 0) {
          setRules(parsedRules.map(r => ({
            id: generateId(),
            field: r.field || '',
            operator: r.operator || '',
            value: String(r.value ?? ''),
          })));
        }
      }
    }).catch(() => {
      // Navigate back if segment not found
      navigate(tenantPath('/admin/newsletters/segments'));
    }).finally(() => setLoading(false));
  }, [isEdit, id, navigate, tenantPath]);

  // Load suggestions in create mode
  useEffect(() => {
    if (isEdit) return;
    setLoadingSuggestions(true);
    adminNewsletters.getSegmentSuggestions().then(res => {
      if (res.success && Array.isArray(res.data)) {
        setSuggestions(res.data as SegmentSuggestion[]);
      }
    }).catch(() => {
      // Suggestions are optional
    }).finally(() => setLoadingSuggestions(false));
  }, [isEdit]);

  // â”€â”€ Rule Handlers â”€â”€

  const addRule = useCallback(() => {
    setRules(prev => [...prev, { id: generateId(), field: '', operator: '', value: '' }]);
  }, []);

  const removeRule = useCallback((ruleId: string) => {
    setRules(prev => prev.length > 1 ? prev.filter(r => r.id !== ruleId) : prev);
  }, []);

  const updateRule = useCallback((ruleId: string, key: keyof SegmentRule, value: string) => {
    setRules(prev => prev.map(r => {
      if (r.id !== ruleId) return r;
      const updated = { ...r, [key]: value };
      // Reset operator and value when field changes
      if (key === 'field') {
        const fieldConfig = RULE_FIELDS.find(f => f.key === value);
        updated.operator = fieldConfig?.operators[0] || '';
        updated.value = fieldConfig?.type === 'boolean' ? '1' : '';
      }
      return updated;
    }));
  }, []);

  // â”€â”€ Preview â”€â”€

  const handlePreview = useCallback(async () => {
    setPreviewing(true);
    setPreviewCount(null);
    try {
      const validRules = rules
        .filter(r => r.field && r.operator)
        .map(({ field, operator, value }) => ({ field, operator, value }));

      const res = await adminNewsletters.previewSegment({
        match_type: matchType,
        rules: validRules,
      });

      if (res.success && res.data) {
        const data = res.data as { matching_count: number };
        setPreviewCount(data.matching_count ?? 0);
        setErrors(prev => ({ ...prev, form: '' }));
      } else {
        // admin-i18n-ignore: localized server message — a rule the server cannot
        // apply is refused with api.newsletter_segment_rule_unsupported (422).
        setErrors(prev => ({ ...prev, form: res.error || t('listings_digest.preview_failed') }));
      }
    } catch {
      setPreviewCount(0);
    }
    setPreviewing(false);
  }, [rules, matchType, t]);

  // â”€â”€ Save â”€â”€

  const handleSave = useCallback(async () => {
    // Validate
    const newErrors: Record<string, string> = {};
    if (!name.trim()) newErrors.name = t('segment_form.name_required');
    if (Object.keys(newErrors).length > 0) {
      setErrors(newErrors);
      return;
    }
    setErrors({});

    setSaving(true);
    try {
      const validRules = rules
        .filter(r => r.field && r.operator)
        .map(({ field, operator, value }) => ({ field, operator, value }));

      const payload = {
        name: name.trim(),
        description: description.trim(),
        is_active: isActive,
        match_type: matchType,
        rules: validRules,
      };

      const res = isEdit && id
        ? await adminNewsletters.updateSegment(Number(id), payload)
        : await adminNewsletters.createSegment(payload);

      if (res.success) {
        navigate(tenantPath('/admin/newsletters/segments'));
      } else {
        // admin-i18n-ignore: localized server message — AdminNewsletterController
        // refusals (e.g. api.newsletter_segment_rule_unsupported) are __() keys.
        setErrors({ form: res.error || t('newsletters.failed_to_save_segment') });
      }
    } catch {
      setErrors({ form: t('newsletters.failed_to_save_segment') });
    }
    setSaving(false);
  }, [name, description, isActive, matchType, rules, isEdit, id, navigate, tenantPath, t]);

  // â”€â”€ Apply Suggestion â”€â”€

  const applySuggestion = useCallback((suggestion: SegmentSuggestion) => {
    setName(suggestion.name);
    setDescription(suggestion.description);
    setMatchType(suggestion.match_type as 'all' | 'any');
    setRules(
      suggestion.rules.map(r => ({
        id: generateId(),
        field: r.field,
        operator: r.operator,
        value: String(r.value ?? ''),
      }))
    );
    setPreviewCount(suggestion.estimated_count);
  }, []);

  // â”€â”€ Render helpers â”€â”€

  const renderValueInput = (rule: SegmentRule) => {
    const fieldConfig = getFieldConfig(rule.field);
    if (!fieldConfig) return null;

    if (fieldConfig.type === 'boolean') {
      return (
        <Select
          size="sm"
          label={t('segment_form.label_value')}
          selectedKeys={rule.value ? [rule.value] : []}
          onSelectionChange={(keys) => {
            const val = Array.from(keys)[0] as string;
            if (val) updateRule(rule.id, 'value', val);
          }}
          className="min-w-[120px]"
        >
          <SelectItem key="1" id="1">{t('segment_form.value_yes')}</SelectItem>
          <SelectItem key="0" id="0">{t('segment_form.value_no')}</SelectItem>
        </Select>
      );
    }

    if (fieldConfig.type === 'select' && fieldConfig.options) {
      return (
        <Select
          size="sm"
          label={t('segment_form.label_value')}
          selectedKeys={rule.value ? [rule.value] : []}
          onSelectionChange={(keys) => {
            const val = Array.from(keys)[0] as string;
            if (val) updateRule(rule.id, 'value', val);
          }}
          className="min-w-[160px]"
        >
          {fieldConfig.options.map(opt => (
            <SelectItem key={opt} id={opt}>{t(`segment_form.option_${opt}`, { defaultValue: t('segment_form.option_unknown') })}</SelectItem>
          ))}
        </Select>
      );
    }

    if (fieldConfig.type === 'date') {
      return (
        <Input
          size="sm"
          type="date"
          label={t('segment_form.label_value')}
          value={rule.value}
          onValueChange={(val) => updateRule(rule.id, 'value', val)}
          className="min-w-[160px]"
        />
      );
    }

    return (
      <Input
        size="sm"
        type={fieldConfig.type === 'number' ? 'number' : 'text'}
        label={t('segment_form.label_value')}
        placeholder={fieldConfig.type === 'number' ? '0' : t('segment_form.placeholder_enter_value')}
        value={rule.value}
        onValueChange={(val) => updateRule(rule.id, 'value', val)}
        className="min-w-[160px]"
      />
    );
  };

  if (loading) {
    return (
      <div className="flex items-center justify-center py-20">
        <div role="status" aria-busy="true" aria-label={t('common.loading')} className="flex justify-center py-4"><Spinner size="lg" label={t('segment_form.loading_segment')} /></div>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title={isEdit ? t('segment_form.title_edit') : t('segment_form.title_create')}
        description={isEdit ? t('segment_form.desc_edit') : t('segment_form.desc_create')}
        actions={
          <Button
            variant="secondary"
            startContent={<ArrowLeft size={16} />}
            onPress={() => navigate(tenantPath('/admin/newsletters/segments'))}
          >
            {t('segment_form.btn_back_to_segments')}
          </Button>
        }
      />

      {errors.form && (
        <Card>
          <CardBody>
            <p className="text-danger text-sm">{errors.form}</p>
          </CardBody>
        </Card>
      )}

      {/* Segment Details */}
      <Card>
        <CardHeader className="pb-0">
          <h3 className="text-lg font-semibold">{t('segment_form.section_segment_details')}</h3>
        </CardHeader>
        <CardBody className="space-y-4">
          <Input
            label={t('segment_form.label_segment_name')}
            placeholder={t('segment_form.placeholder_segment_name')}
            value={name}
            onValueChange={setName}
            isRequired
            isInvalid={Boolean(errors.name)}
            errorMessage={errors.name}
          />
          <Input
            label={t('segment_form.label_description')}
            placeholder={t('segment_form.placeholder_description')}
            value={description}
            onValueChange={setDescription}
          />
          <div className="flex items-center gap-3">
            <Switch
              isSelected={isActive}
              onValueChange={setIsActive}
              size="sm"
            />
            <span className="text-sm text-foreground">
              {isActive ? t('segment_form.status_active') : t('segment_form.status_inactive')} - {isActive ? t('segment_form.status_active_hint') : t('segment_form.status_inactive_hint')}
            </span>
          </div>
        </CardBody>
      </Card>

      {/* Rule Builder */}
      <Card>
        <CardHeader className="flex justify-between items-center pb-0">
          <h3 className="text-lg font-semibold">{t('segment_form.section_targeting_rules')}</h3>
          <Select
            size="sm"
            label={t('segment_form.label_match_logic')}
            selectedKeys={[matchType]}
            onSelectionChange={(keys) => {
              const val = Array.from(keys)[0] as string;
              if (val === 'all' || val === 'any') setMatchType(val);
            }}
            className="max-w-[200px]"
          >
            <SelectItem key="all" id="all">{t('segment_form.match_all_and')}</SelectItem>
            <SelectItem key="any" id="any">{t('segment_form.match_any_or')}</SelectItem>
          </Select>
        </CardHeader>
        <CardBody className="space-y-3">
          <p className="text-sm text-muted">
            {matchType === 'all'
              ? t('segment_form.match_all_description')
              : t('segment_form.match_any_description')}
          </p>

          <Separator />

          {rules.map((rule, index) => (
            <div key={rule.id} className="flex flex-wrap items-end gap-2">
              {index > 0 && (
                <Chip size="sm" variant="soft" color="accent" className="mb-1">
                  {matchType === 'all' ? t('segment_form.chip_and') : t('segment_form.chip_or')}
                </Chip>
              )}

              <Select
                size="sm"
                label={t('segment_form.label_field')}
                selectedKeys={rule.field ? [rule.field] : []}
                onSelectionChange={(keys) => {
                  const val = Array.from(keys)[0] as string;
                  if (val) updateRule(rule.id, 'field', val);
                }}
                className="min-w-[180px] flex-1"
              >
                {RULE_FIELDS.map(f => (
                  <SelectItem key={f.key} id={f.key}>{t(`segment_form.field_${f.key}`, { defaultValue: t('segment_form.field_unknown') })}</SelectItem>
                ))}
              </Select>

              {rule.field && (
                <Select
                  size="sm"
                label={t('segment_form.label_operator')}
                  selectedKeys={rule.operator ? [rule.operator] : []}
                  onSelectionChange={(keys) => {
                    const val = Array.from(keys)[0] as string;
                    if (val) updateRule(rule.id, 'operator', val);
                  }}
                  className="min-w-[150px]"
                >
                  {(getFieldConfig(rule.field)?.operators || []).map(op => (
                    <SelectItem key={op} id={op}>{t(`segment_form.operator_${op}`, { defaultValue: t('segment_form.operator_unknown') })}</SelectItem>
                  ))}
                </Select>
              )}

              {rule.field && rule.operator && renderValueInput(rule)}

              <Tooltip content={t('segment_form.remove_rule_tooltip')}>
                <Button
                  isIconOnly
                  size="sm"
                  variant="danger"
                  onPress={() => removeRule(rule.id)}
                  isDisabled={rules.length === 1}
                  aria-label={t('segment_form.remove_rule_aria')}
                >
                  <Trash2 size={14} />
                </Button>
              </Tooltip>
            </div>
          ))}

          <div className="pt-2">
            <Button
              size="sm"
              variant="secondary"
              startContent={<Plus size={14} />}
              onPress={addRule}
            >
              {t('segment_form.btn_add_rule')}
            </Button>
          </div>
        </CardBody>
      </Card>

      {/* Preview */}
      <Card>
        <CardHeader className="pb-0">
          <h3 className="text-lg font-semibold">{t('segment_form.section_preview')}</h3>
        </CardHeader>
        <CardBody>
          <div className="flex items-center gap-4">
            <Button
              variant="secondary"
              startContent={previewing ? undefined : <Eye size={16} />}
              onPress={handlePreview}
              isLoading={previewing}
            >
              {t('segment_form.btn_preview_members')}
            </Button>

            {previewCount !== null && (
              <div className="flex items-center gap-2 px-4 py-2 rounded-lg bg-surface-secondary">
                <Users size={18} className="text-accent" />
                <span className="text-lg font-semibold text-foreground">
                  {previewCount.toLocaleString(getFormattingLocale())}
                </span>
                <span className="text-sm text-muted">
                  {t('segment_form.members_match')}
                </span>
              </div>
            )}
          </div>
        </CardBody>
      </Card>

      {/* Smart Suggestions (create mode only) */}
      {!isEdit && (
        <Card>
          <CardHeader className="flex items-center gap-2 pb-0">
            <Sparkles size={18} className="text-warning" />
            <h3 className="text-lg font-semibold">{t('segment_form.section_smart_suggestions')}</h3>
          </CardHeader>
          <CardBody>
            {loadingSuggestions ? (
              <div className="flex items-center gap-2 py-4">
                <div role="status" aria-busy="true" aria-label={t('common.loading')} className="flex justify-center py-4"><Spinner size="sm" /></div>
                <span className="text-sm text-muted">{t('segment_form.analyzing_member_data')}</span>
              </div>
            ) : suggestions.length === 0 ? (
              <p className="text-sm text-muted py-2">
                {t('segment_form.no_suggestions')}
              </p>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
                {suggestions.map((suggestion) => (
                  <Button
                    key={suggestion.name}
                    onPress={() => applySuggestion(suggestion)}
                    variant="outline"
                    className="min-h-28 justify-start rounded-lg border-border p-4 text-left hover:border-accent hover:bg-accent-soft"
                  >
                    <div className="flex items-start gap-2 text-left w-full">
                      <Lightbulb size={16} className="text-warning mt-0.5 flex-shrink-0" />
                      <div>
                        <p className="font-medium text-foreground text-sm">{suggestion.name}</p>
                        <p className="text-xs text-muted mt-1 line-clamp-2">{suggestion.description}</p>
                        <Chip size="sm" variant="soft" color="accent" className="mt-2">
                          {t('segment_form.approx_members')}
                        </Chip>
                      </div>
                    </div>
                  </Button>
                ))}
              </div>
            )}
          </CardBody>
        </Card>
      )}

      {/* Actions */}
      <div className="flex justify-end gap-3 pb-8">
        <Button
          variant="tertiary"
          onPress={() => navigate(tenantPath('/admin/newsletters/segments'))}
        >
          {t('segment_form.btn_cancel')}
        </Button>
        <Button
          startContent={saving ? undefined : <Save size={16} />}
          onPress={handleSave}
          isLoading={saving}
        >
          {isEdit ? t('segment_form.btn_update_segment') : t('segment_form.btn_create_segment')}
        </Button>
      </div>
    </div>
  );
}

export default SegmentForm;
