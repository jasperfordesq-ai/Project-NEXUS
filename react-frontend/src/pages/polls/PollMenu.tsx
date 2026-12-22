// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import CircleStop from 'lucide-react/icons/circle-stop';
import Download from 'lucide-react/icons/download';
import Ellipsis from 'lucide-react/icons/ellipsis';
import Flag from 'lucide-react/icons/flag';
import Link2 from 'lucide-react/icons/link-2';
import Pencil from 'lucide-react/icons/pencil';
import Trash2 from 'lucide-react/icons/trash-2';
import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Button } from '@/components/ui/Button';
import { Dropdown, DropdownItem, DropdownMenu, DropdownTrigger } from '@/components/ui/Dropdown';

export type PollMenuAction = 'copy' | 'edit' | 'close' | 'export' | 'report' | 'delete';

interface PollMenuProps {
  question: string;
  isCreator: boolean;
  canEdit: boolean;
  canClose: boolean;
  onAction: (action: PollMenuAction) => void;
}

/** What else can be done with a poll: its creator manages it, everyone else can report it. */
export function PollMenu({ question, isCreator, canEdit, canClose, onAction }: PollMenuProps) {
  const { t } = useTranslation('polls');
  const items: { key: PollMenuAction; icon: ReactNode; label: string; isDanger?: boolean }[] = [
    { key: 'copy', icon: <Link2 className="h-4 w-4" aria-hidden="true" />, label: t('copy_link') },
  ];
  if (isCreator) {
    if (canEdit) items.push({ key: 'edit', icon: <Pencil className="h-4 w-4" aria-hidden="true" />, label: t('edit_poll') });
    if (canClose) items.push({ key: 'close', icon: <CircleStop className="h-4 w-4" aria-hidden="true" />, label: t('close_now') });
    items.push(
      { key: 'export', icon: <Download className="h-4 w-4" aria-hidden="true" />, label: t('aria.export_csv') },
      { key: 'delete', icon: <Trash2 className="h-4 w-4" aria-hidden="true" />, label: t('delete_poll'), isDanger: true },
    );
  } else {
    items.push({ key: 'report', icon: <Flag className="h-4 w-4" aria-hidden="true" />, label: t('report.title') });
  }

  return (
    <Dropdown placement="bottom-end">
      <DropdownTrigger>
        <Button
          isIconOnly
          variant="light"
          className="h-11 w-11 min-w-11 text-[var(--text-muted)]"
          aria-label={t('aria.poll_menu', { question })}
        >
          <Ellipsis className="h-5 w-5" aria-hidden="true" />
        </Button>
      </DropdownTrigger>
      <DropdownMenu aria-label={t('aria.poll_menu', { question })}>
        {items.map((item) => (
          <DropdownItem
            key={item.key}
            id={item.key}
            startContent={item.icon}
            color={item.isDanger ? 'danger' : undefined}
            onPress={() => onAction(item.key)}
          >
            {item.label}
          </DropdownItem>
        ))}
      </DropdownMenu>
    </Dropdown>
  );
}
