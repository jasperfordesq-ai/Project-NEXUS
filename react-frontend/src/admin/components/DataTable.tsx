// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

/**
 * Admin Data Table
 * Reusable table with sorting, filtering, pagination, and bulk actions.
 * Built on HeroUI Table component.
 *
 * Opt-in layouts for narrow screens:
 * - `stickyActions` pins the actions column to the right edge, so the buttons
 *   stay visible while a wide table scrolls sideways.
 * - `mobileCards` renders each row as a card below the `md` breakpoint (labels
 *   beside values, actions at the bottom) instead of a table that needs
 *   sideways scrolling on a phone. `cardsBelow="lg"` does so on a small
 *   tablet as well.
 * - `fitToWidth` lets cells wrap so the table is never wider than the screen.
 * Columns can also `hideBelow` a breakpoint to drop the least useful detail
 * on smaller screens.
 */

import { useState, useMemo, useCallback, useRef, type ReactNode, type KeyboardEvent as ReactKeyboardEvent, type SyntheticEvent } from 'react';
import { useMediaQuery } from '@/hooks/useMediaQuery';
import { useTranslation } from 'react-i18next';
import Search from 'lucide-react/icons/search';
import RefreshCw from 'lucide-react/icons/refresh-cw';
import { Button } from '@/components/ui/Button';
import { Checkbox } from '@/components/ui/Checkbox';
import { Chip } from '@/components/ui/Chip';
import { Input } from '@/components/ui/Input';
import { Pagination } from '@/components/ui/Pagination';
import { Spinner } from '@/components/ui/Spinner';
import {
  Table,
  TableHeader,
  TableColumn,
  TableBody,
  TableRow,
  TableCell,
  type Selection,
  type SortDescriptor,
} from '@/components/ui/Table';

// ─────────────────────────────────────────────────────────────────────────────
// Types
// ─────────────────────────────────────────────────────────────────────────────

export type ColumnBreakpoint = 'sm' | 'md' | 'lg' | 'xl' | '2xl';

export interface Column<T> {
  key: string;
  label: ReactNode;
  sortable?: boolean;
  isRowHeader?: boolean;
  render?: (item: T) => ReactNode;
  width?: number;
  /** Table layout: hide this column on screens narrower than the breakpoint. */
  hideBelow?: ColumnBreakpoint;
  /** The row's buttons. Defaults to `key === 'actions'`. Pinned by `stickyActions`, placed last in cards. */
  isActions?: boolean;
  /** Card layout: leave this column out of the card. */
  hideInCard?: boolean;
}

// Literal class names so Tailwind generates them.
const HIDE_BELOW_CLASS: Record<ColumnBreakpoint, string> = {
  sm: 'hidden sm:table-cell',
  md: 'hidden md:table-cell',
  lg: 'hidden lg:table-cell',
  xl: 'hidden xl:table-cell',
  '2xl': 'hidden 2xl:table-cell',
};
const STICKY_ACTIONS_CELL = 'sticky right-0 z-[1] bg-surface shadow-[-10px_0_10px_-10px_rgba(0,0,0,0.25)]';
// `!` because the table's own header style is the same colour at 70% opacity
// and won the cascade: the pinned heading was see-through, so the heading of
// whichever column had scrolled underneath showed through it.
const STICKY_ACTIONS_HEAD = 'sticky right-0 z-[2] !bg-surface-secondary shadow-[-10px_0_10px_-10px_rgba(0,0,0,0.25)]';

function isActionsColumn<T>(col: Column<T>): boolean {
  return col.isActions ?? col.key === 'actions';
}

/** Sort state a page keeps for server-side sorting. */
export interface DataTableSort {
  column: string;
  direction: 'asc' | 'desc';
}

/**
 * Anything inside a row that is itself clickable. A click on one of these
 * must never also count as a click on the row.
 */
const INTERACTIVE_CHILD_SELECTOR =
  'button, a, input, select, textarea, label, [role="menuitem"], [role="checkbox"], [role="button"], [role="menu"], [role="listbox"], [role="dialog"], [contenteditable="true"]';

/** `boundary` is the clickable row/card itself, which must not count as its own child. */
function isInteractiveTarget(target: EventTarget | null, boundary?: EventTarget | null): boolean {
  if (!(target instanceof Element)) return false;
  const hit = target.closest(INTERACTIVE_CHILD_SELECTOR);
  return hit !== null && hit !== boundary;
}

/**
 * A press that starts on a control inside a cell belongs to that control, not
 * to the row. React Aria ticks a row on mouse-DOWN, so a press on a plain link
 * or button in a row also ticked the row; the bulk-action bar then appeared
 * above the list, the list moved before the button came back up, and the click
 * landed on nothing. The shield is a layout-free wrapper inside each cell.
 */
function startsOnChildControl(event: SyntheticEvent): boolean {
  if (!(event.target instanceof Element)) return false;
  const hit = event.target.closest(INTERACTIVE_CHILD_SELECTOR);
  return hit !== null && hit !== event.currentTarget && event.currentTarget.contains(hit);
}
function shieldRowFromChildPress(event: SyntheticEvent) {
  if (startsOnChildControl(event)) event.stopPropagation();
}
function shieldRowFromChildKey(event: ReactKeyboardEvent) {
  if ((event.key === 'Enter' || event.key === ' ') && startsOnChildControl(event)) event.stopPropagation();
}

function toHeroDirection(direction: DataTableSort['direction']): 'ascending' | 'descending' {
  return direction === 'desc' ? 'descending' : 'ascending';
}

function fromHeroDirection(direction: 'ascending' | 'descending' | undefined): DataTableSort['direction'] {
  return direction === 'descending' ? 'desc' : 'asc';
}

/** A ticked row, when the table draws its own boxes (React Aria marks its own). */
const TICKED_ROW_CLASS = 'bg-accent/[0.06]';
/** Row styling once a row can be clicked: a pointer and a hover tint. */
const CLICKABLE_ROW_CLASS =
  'cursor-pointer transition-colors hover:bg-surface-secondary/50 data-[hovered=true]:bg-surface-secondary/50 data-[focus-visible=true]:outline data-[focus-visible=true]:outline-2 data-[focus-visible=true]:-outline-offset-2 data-[focus-visible=true]:outline-accent';
const CLICKABLE_CARD_CLASS =
  'cursor-pointer transition-colors hover:bg-surface-secondary/40 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
interface DataTableProps<T extends Record<string, any>> {
  columns: Column<T>[];
  data: T[];
  keyField?: string;
  isLoading?: boolean;
  searchable?: boolean;
  searchPlaceholder?: string;
  totalItems?: number;
  page?: number;
  pageSize?: number;
  onPageChange?: (page: number) => void;
  onSearch?: (query: string) => void;
  onRefresh?: () => void;
  selectable?: boolean;
  onSelectionChange?: (selectedKeys: Set<string>) => void;
  /**
   * Optional controlled selection. When provided, the table operates in
   * controlled mode and reflects this set on the row checkboxes — including
   * clearing them after the parent resets state (e.g. after a bulk action).
   * Without this, HeroUI's Table runs uncontrolled and row checkboxes can
   * stay visually checked even after the parent's selectedIds is empty.
   */
  selectedKeys?: Set<string>;
  topContent?: ReactNode;
  emptyContent?: ReactNode;
  /** Pin the actions column to the right edge while the table scrolls sideways. */
  stickyActions?: boolean;
  /** Below the `cardsBelow` breakpoint, show each row as a card instead of a table row. */
  mobileCards?: boolean;
  cardsBelow?: 'md' | 'lg';
  /**
   * Share out the width there is: headings and text wrap inside their cell
   * instead of widening the table until the last columns can only be reached by
   * scrolling sideways. Pair it with `hideBelow` for screens too narrow for
   * every column.
   */
  fitToWidth?: boolean;
  /**
   * Controlled search text. A page that keeps the search in the URL passes it
   * here so the box shows the term a deep link arrived with. Typing still
   * reports through `onSearch`.
   */
  searchValue?: string;
  /**
   * Makes every row clickable (pointer cursor, hover tint, Enter from the
   * keyboard). A click on a button, link, input, checkbox or menu inside the
   * row never also fires this.
   *
   * Together with `selectable` the two jobs are kept apart: the row always
   * opens, and only its box ticks it, also while other rows are ticked.
   * (Until November 2026 a row click ticked the row instead once anything was
   * ticked, which read as the list ticking and unticking at random.)
   */
  onRowClick?: (row: T) => void;
  /**
   * Server-side sorting. When `onSortChange` is given the table reports header
   * clicks as `(key, direction)` and does NOT sort the visible page itself;
   * `sortDescriptor` tells it which header to mark.
   */
  sortDescriptor?: DataTableSort;
  onSortChange?: (key: string, direction: DataTableSort['direction']) => void;
}

// ─────────────────────────────────────────────────────────────────────────────
// Component
// ─────────────────────────────────────────────────────────────────────────────

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function DataTable<T extends Record<string, any>>({
  columns,
  data,
  keyField = 'id',
  isLoading = false,
  searchable = true,
  searchPlaceholder,
  totalItems,
  page = 1,
  pageSize = 20,
  onPageChange,
  onSearch,
  onRefresh,
  selectable = false,
  onSelectionChange,
  selectedKeys,
  topContent,
  emptyContent,
  stickyActions = false,
  mobileCards = false,
  cardsBelow = 'md',
  fitToWidth = false,
  searchValue: controlledSearch,
  onRowClick,
  sortDescriptor: serverSort,
  onSortChange,
}: DataTableProps<T>) {
  const { t } = useTranslation('admin_nav');
  const isNarrow = useMediaQuery(cardsBelow === 'lg' ? '(max-width: 1023px)' : '(max-width: 767px)');
  const showCards = mobileCards && isNarrow;
  const [internalSearch, setInternalSearch] = useState('');
  // The page owns the text when it passes `searchValue`; otherwise it's local.
  const searchValue = controlledSearch ?? internalSearch;
  const [localSort, setLocalSort] = useState<SortDescriptor | undefined>(undefined);
  const serverSorting = typeof onSortChange === 'function';
  // A list that opens its rows draws its own boxes, so a press on the row can
  // never tick it. Otherwise React Aria runs selection (a row press ticks).
  const ticksByBoxOnly = selectable && typeof onRowClick === 'function';
  const [internalTicked, setInternalTicked] = useState<Set<string>>(() => new Set());
  const ticked = selectedKeys ?? internalTicked;
  const sortDescriptor = useMemo<SortDescriptor | undefined>(() => {
    if (!serverSorting) return localSort;
    return serverSort ? { column: serverSort.column, direction: toHeroDirection(serverSort.direction) } : undefined;
  }, [serverSorting, serverSort, localSort]);

  const totalPages = totalItems ? Math.ceil(totalItems / pageSize) : 1;
  const effectiveSearchPlaceholder = searchPlaceholder ?? t('shared.search');

  const handleSearchChange = useCallback(
    (value: string) => {
      setInternalSearch(value);
      onSearch?.(value);
    },
    [onSearch]
  );

  const handleSortChange = useCallback(
    (descriptor: SortDescriptor) => {
      if (!descriptor) return;
      if (serverSorting) {
        onSortChange?.(String(descriptor.column), fromHeroDirection(descriptor.direction));
      } else {
        setLocalSort(descriptor);
      }
    },
    [serverSorting, onSortChange]
  );

  // Row click. React Aria fires `onRowAction` for a press anywhere in the
  // row — including on a plain <button> or <a> a cell renders — so the last
  // pointer/keyboard interaction is checked in the capture phase and the row
  // action is dropped when it began on an interactive child.
  const lastInteractionOnChild = useRef(false);
  const rememberInteractionTarget = useCallback((event: SyntheticEvent) => {
    lastInteractionOnChild.current = isInteractiveTarget(event.target);
  }, []);
  const handleRowAction = useCallback(
    (key: unknown) => {
      if (!onRowClick || lastInteractionOnChild.current) return;
      const row = data.find((item) => String(item[keyField]) === String(key));
      if (row) onRowClick(row);
    },
    [onRowClick, data, keyField]
  );

  const handleSelectionChange = useCallback(
    (keys: Selection) => {
      if (keys === 'all') {
        onSelectionChange?.(new Set(data.map((item) => String(item[keyField]))));
      } else {
        onSelectionChange?.(keys as Set<string>);
      }
    },
    [data, keyField, onSelectionChange]
  );

  const setTicked = useCallback(
    (next: Set<string>) => {
      setInternalTicked(next);
      onSelectionChange?.(next);
    },
    [onSelectionChange]
  );
  const tickRow = useCallback(
    (key: string, on: boolean) => {
      const next = new Set(ticked);
      if (on) next.add(key);
      else next.delete(key);
      setTicked(next);
    },
    [ticked, setTicked]
  );

  // Sort data locally if no server-side sorting
  const sortedData = useMemo(() => {
    if (serverSorting || !sortDescriptor?.column) return data;
    const { column, direction } = sortDescriptor;
    return [...data].sort((a, b) => {
      const aVal = a[column as string];
      const bVal = b[column as string];
      if (aVal === bVal) return 0;
      if (aVal === null || aVal === undefined) return 1;
      if (bVal === null || bVal === undefined) return -1;
      const cmp = String(aVal).localeCompare(String(bVal), undefined, { numeric: true });
      return direction === 'ascending' ? cmp : -cmp;
    });
  }, [data, sortDescriptor, serverSorting]);

  // Top content (search + actions)
  const tableTopContent = useMemo(
    () => (
      <div className="flex min-w-0 flex-col items-stretch justify-between gap-4 sm:flex-row sm:items-center">
        <div className="flex min-w-0 flex-1 items-center gap-3 sm:w-auto">
          {searchable && (
            <Input
              className="w-full sm:max-w-sm"
              type="search"
              name="datatable-search"
              autoComplete="off"
              placeholder={effectiveSearchPlaceholder}
              aria-label={effectiveSearchPlaceholder}
              startContent={<Search size={16} className="text-muted" />}
              value={searchValue}
              onValueChange={handleSearchChange}
              size="sm"
              variant="secondary"
              classNames={{ inputWrapper: 'bg-surface-secondary/40 border-divider/70' }}
            />
          )}
          {onRefresh && (
            <Button
              isIconOnly
              variant="tertiary"
              size="sm"
              onPress={onRefresh}
              aria-label={t('shared.refresh')}
              className="bg-surface-secondary/70 text-muted"
            >
              <RefreshCw size={16} />
            </Button>
          )}
        </div>
        {topContent && <div className="flex flex-wrap items-center gap-2">{topContent}</div>}
      </div>
    ),
    [searchable, effectiveSearchPlaceholder, searchValue, handleSearchChange, onRefresh, topContent, t],
  );

  // Bottom content (pagination)
  const tableBottomContent = useMemo(() => {
    if (!onPageChange || totalPages <= 1) return null;
    return (
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 px-2 py-2">
        <span className="whitespace-nowrap text-sm text-muted">
          {totalItems ? t('shared.total_count', { count: totalItems }) : ''}
        </span>
        <Pagination
          total={totalPages}
          page={page}
          onChange={onPageChange}
          showControls
          size="sm"
        />
      </div>
    );
  }, [onPageChange, totalPages, page, totalItems, t])

  function columnClass(col: Column<T>, head: boolean): string | undefined {
    const parts: string[] = [];
    if (col.hideBelow) parts.push(HIDE_BELOW_CLASS[col.hideBelow]);
    if (stickyActions && isActionsColumn(col)) parts.push(head ? STICKY_ACTIONS_HEAD : STICKY_ACTIONS_CELL);
    return parts.length ? parts.join(' ') : undefined;
  }

  if (showCards) {
    const titleColumn = columns.find((c) => c.isRowHeader) ?? columns[0];
    const actionColumns = columns.filter((c) => isActionsColumn(c));
    const detailColumns = columns.filter((c) => c !== titleColumn && !isActionsColumn(c) && !c.hideInCard);
    const cell = (col: Column<T>, item: T): ReactNode =>
      col.render ? col.render(item) : ((item[col.key] as ReactNode) ?? '—');
    const selection = selectable && selectedKeys && onSelectionChange ? selectedKeys : null;
    const toggle = tickRow;
    // Cards are plain elements, so the row click is wired directly: a click
    // or Enter/Space anywhere on the card except on its own controls.
    const cardClick = (item: T) => (event: SyntheticEvent) => {
      if (!onRowClick || isInteractiveTarget(event.target, event.currentTarget)) return;
      onRowClick(item);
    };
    const cardKey = (item: T) => (event: ReactKeyboardEvent<HTMLDivElement>) => {
      if (!onRowClick || event.target !== event.currentTarget) return;
      if (event.key === 'Enter' || event.key === ' ') {
        event.preventDefault();
        onRowClick(item);
      }
    };

    return (
      <div className="min-w-0 space-y-3" data-testid="data-table-cards">
        {tableTopContent}
        {isLoading ? (
          <div role="status" aria-busy="true" aria-label={t('shared.loading')} className="flex justify-center py-10">
            <Spinner size="lg" />
          </div>
        ) : sortedData.length === 0 ? (
          <div className="rounded-2xl border border-divider/70 bg-surface p-6 text-center text-sm text-muted shadow-sm">
            {emptyContent || t('shared.no_data')}
          </div>
        ) : (
          <ul className="space-y-3" aria-label={t('shared.data_table')}>
            {sortedData.map((item) => {
              const key = String(item[keyField]);
              return (
                <li key={key} className="rounded-2xl border border-divider/70 bg-surface shadow-sm shadow-black/[0.03]">
                {/* The card body is the clickable thing; the li stays a plain list item for screen readers. */}
                <div
                  role={onRowClick ? 'button' : undefined}
                  tabIndex={onRowClick ? 0 : undefined}
                  onClick={onRowClick ? cardClick(item) : undefined}
                  onKeyDown={onRowClick ? cardKey(item) : undefined}
                  className={`rounded-2xl p-4 ${onRowClick ? CLICKABLE_CARD_CLASS : ''}`}
                >
                  <div className="flex min-w-0 items-start gap-3">
                    {selection && (
                      <Checkbox
                        aria-label={t('shared.select_row', { id: key })}
                        isSelected={selection.has(key)}
                        onChange={(on) => toggle(key, on)}
                        className="mt-0.5"
                        // A visible edge: the default box is too faint on a white card (WCAG 1.4.11).
                        classNames={{ wrapper: 'border border-foreground/60' }}
                      />
                    )}
                    <div className="min-w-0 flex-1 text-sm">{titleColumn ? cell(titleColumn, item) : key}</div>
                  </div>
                  {detailColumns.length > 0 && (
                    <dl className="mt-3 grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-2 text-sm">
                      {detailColumns.map((col) => (
                        <div key={col.key} className="contents">
                          <dt className="text-xs font-medium text-muted">{col.label}</dt>
                          <dd className="min-w-0 break-words text-foreground">{cell(col, item)}</dd>
                        </div>
                      ))}
                    </dl>
                  )}
                  {actionColumns.map((col) => (
                    <div
                      key={col.key}
                      className="mt-3 flex flex-wrap items-center justify-end gap-2 border-t border-divider/60 pt-3"
                    >
                      {cell(col, item)}
                    </div>
                  ))}
                </div>
                </li>
              );
            })}
          </ul>
        )}
        {tableBottomContent}
      </div>
    );
  }

  const pageKeys = sortedData.map((item) => String(item[keyField]));
  const tickedOnPage = pageKeys.filter((key) => ticked.has(key)).length;
  const allTicked = pageKeys.length > 0 && tickedOnPage === pageKeys.length;
  const someTicked = tickedOnPage > 0;

  return (
    // The wrapper only observes where an interaction started (capture phase)
    // so a row press that began on a nested button or link can be ignored.
    <div
      className="min-w-0"
      onPointerDownCapture={onRowClick ? rememberInteractionTarget : undefined}
      onMouseDownCapture={onRowClick ? rememberInteractionTarget : undefined}
      onKeyDownCapture={onRowClick ? rememberInteractionTarget : undefined}
    >
    <Table
      aria-label={t('shared.data_table')}
      selectionMode={selectable && !ticksByBoxOnly ? 'multiple' : 'none'}
      selectedKeys={selectable && !ticksByBoxOnly && selectedKeys ? (selectedKeys as unknown as Selection) : undefined}
      onSelectionChange={selectable && !ticksByBoxOnly ? handleSelectionChange : undefined}
      sortDescriptor={sortDescriptor}
      onSortChange={handleSortChange}
      onRowAction={onRowClick ? handleRowAction : undefined}
      topContent={tableTopContent}
      topContentPlacement="outside"
      bottomContent={tableBottomContent}
      bottomContentPlacement="outside"
      classNames={{
        base: 'min-w-0',
        wrapper: 'max-w-full overflow-x-auto border border-divider/70 bg-surface shadow-sm shadow-black/[0.03]',
        table: fitToWidth ? undefined : 'min-w-max',
        // `!` because the shared table keeps headings on one line. They wrap
        // between words only, never inside one.
        th: `${fitToWidth ? '!whitespace-normal !break-normal' : 'whitespace-nowrap'} bg-surface-secondary/70 text-xs font-semibold uppercase tracking-normal text-muted`,
        td: 'align-top text-sm',
      }}
    >
      <TableHeader>
        {selectable ? (
          <TableColumn className="w-10 pr-0" aria-label={t('shared.select_all_rows')}>
            {ticksByBoxOnly ? (
              <Checkbox
                aria-label={t('shared.select_all_rows')}
                isSelected={allTicked}
                isIndeterminate={someTicked && !allTicked}
                isDisabled={pageKeys.length === 0}
                onChange={(on) => setTicked(on ? new Set(pageKeys) : new Set())}
              />
            ) : (
              <Checkbox aria-label={t('shared.select_all_rows')} slot="selection" />
            )}
          </TableColumn>
        ) : null}
        {columns.map((col, index) => (
          <TableColumn
            key={col.key}
            // React Aria keys the sort descriptor on `id`, not the React key —
            // without it a header click reported `react-aria-N` and sorted nothing.
            id={col.key}
            allowsSorting={col.sortable}
            isRowHeader={col.isRowHeader ?? index === 0}
            width={col.width}
            scope="col"
            className={columnClass(col, true)}
          >
            {col.label}
          </TableColumn>
        ))}
      </TableHeader>
      <TableBody
        isLoading={isLoading}
        loadingContent={
          <div role="status" aria-busy="true" aria-label={t('shared.loading')}>
            <Spinner size="lg" />
          </div>
        }
        emptyContent={
          emptyContent || (
            <span>
              <span>{t('shared.no_data')}</span>
              <span className="sr-only">{t('shared.no_data_available')}</span>
            </span>
          )
        }
      >
        {sortedData.map((item) => {
          const rowKey = String(item[keyField]);
          const isTicked = ticksByBoxOnly && ticked.has(rowKey);
          const rowClass = [onRowClick ? CLICKABLE_ROW_CLASS : '', isTicked ? TICKED_ROW_CLASS : ''].filter(Boolean).join(' ');
          return (
            <TableRow key={rowKey} id={rowKey} className={rowClass || undefined}>
              {selectable ? (
                <TableCell className="w-10 pr-0">
                  {ticksByBoxOnly ? (
                    <Checkbox
                      aria-label={t('shared.select_row', { id: rowKey })}
                      isSelected={isTicked}
                      onChange={(on) => tickRow(rowKey, on)}
                      variant="secondary"
                    />
                  ) : (
                    <Checkbox aria-label={t('shared.select_row', { id: rowKey })} slot="selection" variant="secondary" />
                  )}
                </TableCell>
              ) : null}
              {columns.map((col) => {
                const content = col.render ? col.render(item as T) : ((item[col.key] as ReactNode) ?? '—');
                return (
                  <TableCell key={col.key} className={columnClass(col, false)}>
                    {selectable && !ticksByBoxOnly ? (
                      // `contents`: no box of its own, so the cell lays out exactly as before.
                      // It only watches presses pass through; it is not a control itself.
                      <span
                        role="presentation"
                        className="contents"
                        onPointerDown={shieldRowFromChildPress}
                        onMouseDown={shieldRowFromChildPress}
                        onTouchStart={shieldRowFromChildPress}
                        onClick={shieldRowFromChildPress}
                        onKeyDown={shieldRowFromChildKey}
                        onKeyUp={shieldRowFromChildKey}
                      >
                        {content}
                      </span>
                    ) : (
                      content
                    )}
                  </TableCell>
                );
              })}
            </TableRow>
          );
        })}
      </TableBody>
    </Table>
    </div>
  );
}

export default DataTable;

// ─────────────────────────────────────────────────────────────────────────────
// Status Badge helper
// ─────────────────────────────────────────────────────────────────────────────

const statusColorMap: Record<string, 'success' | 'warning' | 'danger' | 'default' | 'primary' | 'secondary'> = {
  active: 'success',
  approved: 'success',
  completed: 'success',
  published: 'success',
  sent: 'success',
  success: 'success',
  pending: 'warning',
  draft: 'default',
  scheduled: 'primary',
  suspended: 'danger',
  terminated: 'danger',
  banned: 'danger',
  rejected: 'danger',
  deleted: 'default',
  declined: 'danger',
  failed: 'danger',
  error: 'danger',
  inactive: 'default',
  idle: 'default',
  cancelled: 'danger',
  critical: 'danger',
  high: 'warning',
  in_progress: 'primary',
  in_review: 'warning',
  investigating: 'warning',
  low: 'default',
  medium: 'primary',
  open: 'warning',
  planned: 'default',
  processing: 'primary',
  resolved: 'success',
  // Super admin audit action types
  user_created: 'success',
  user_moved: 'primary',
  tenant_created: 'success',
  tenant_updated: 'primary',
  bulk_users_moved: 'warning',
  bulk_tenants_updated: 'warning',
  federation_lockdown: 'danger',
  federation_updated: 'secondary',
};

export function StatusBadge({ status }: { status: string }) {
  const { t } = useTranslation('admin_nav');
  const safeStatus = status || 'unknown';
  const normalizedStatus = safeStatus.toLowerCase();
  const color = statusColorMap[normalizedStatus] || 'default';
  const statusLabels: Record<string, string> = {
    active: t('shared.statuses.active'),
    approved: t('shared.statuses.approved'),
    banned: t('shared.statuses.banned'),
    bulk_tenants_updated: t('shared.statuses.bulk_tenants_updated'),
    bulk_users_moved: t('shared.statuses.bulk_users_moved'),
    completed: t('shared.statuses.completed'),
    draft: t('shared.statuses.draft'),
    error: t('shared.statuses.error'),
    failed: t('shared.statuses.failed'),
    federation_lockdown: t('shared.statuses.federation_lockdown'),
    federation_updated: t('shared.statuses.federation_updated'),
    idle: t('shared.statuses.idle'),
    cancelled: t('shared.statuses.cancelled'),
    critical: t('shared.statuses.critical'),
    declined: t('shared.statuses.declined'),
    high: t('shared.statuses.high'),
    in_progress: t('shared.statuses.in_progress'),
    in_review: t('shared.statuses.in_review'),
    investigating: t('shared.statuses.investigating'),
    low: t('shared.statuses.low'),
    medium: t('shared.statuses.medium'),
    open: t('shared.statuses.open'),
    planned: t('shared.statuses.planned'),
    processing: t('shared.statuses.processing'),
    resolved: t('shared.statuses.resolved'),
    inactive: t('shared.statuses.inactive'),
    pending: t('shared.statuses.pending'),
    published: t('shared.statuses.published'),
    rejected: t('shared.statuses.rejected'),
    deleted: t('shared.statuses.deleted'),
    scheduled: t('shared.statuses.scheduled'),
    sent: t('shared.statuses.sent'),
    success: t('shared.statuses.success'),
    suspended: t('shared.statuses.suspended'),
    terminated: t('shared.statuses.terminated'),
    tenant_created: t('shared.statuses.tenant_created'),
    tenant_updated: t('shared.statuses.tenant_updated'),
    user_created: t('shared.statuses.user_created'),
    user_moved: t('shared.statuses.user_moved'),
  };
  return (
    <Chip size="sm" variant="soft" color={color}>
      {statusLabels[normalizedStatus] ?? t('shared.statuses.unknown')}
    </Chip>
  );
}
