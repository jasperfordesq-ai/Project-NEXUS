// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

/**
 * CloseFriendsModal — view and edit the member's "Close friends" list.
 *
 * Stories shared with the "Close friends" audience are only shown to the
 * people on this list. Members can only be added from the viewer's ACCEPTED
 * connections (the server refuses anyone else with a 422), so the picker
 * lists those connections and nothing else.
 *
 * Names are shown exactly as the API shapes them for this viewer: the server
 * withholds surnames from non-admin viewers, and resolveUserDisplayName()
 * prefers that pre-shaped `name` (or an organisation's own name).
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import UserPlus from 'lucide-react/icons/user-plus';
import UserMinus from 'lucide-react/icons/user-minus';
import Heart from 'lucide-react/icons/heart';
import {
  Avatar,
  Button,
  Modal,
  ModalBody,
  ModalContent,
  ModalFooter,
  ModalHeader,
  ModalHeading,
  SearchField,
  Spinner,
} from '@/components/ui';
import { api } from '@/lib/api';
import { logError } from '@/lib/logger';
import { resolveAvatarUrl, resolveUserDisplayName } from '@/lib/helpers';

/** One row of GET /v2/stories/close-friends. */
export interface CloseFriend {
  friend_id: number;
  first_name?: string | null;
  name?: string | null;
  avatar_url?: string | null;
}

/** The partner user of one accepted connection (GET /v2/connections). */
interface ConnectionUser {
  id: number;
  name?: string | null;
  first_name?: string | null;
  profile_type?: string | null;
  organization_name?: string | null;
  avatar_url?: string | null;
}

interface ConnectionRow {
  connection_id: number;
  user: ConnectionUser | null;
}

interface Person {
  id: number;
  displayName: string;
  avatarUrl: string | null;
}

export interface CloseFriendsModalProps {
  isOpen: boolean;
  onClose: () => void;
  /** Called with the current list size whenever it loads or changes. */
  onCountChange?: (count: number) => void;
}

const CONNECTIONS_PAGE_SIZE = 100;
/** Safety bound on paging through connections (100 per page). */
const MAX_CONNECTION_PAGES = 10;

export function CloseFriendsModal({ isOpen, onClose, onCountChange }: CloseFriendsModalProps) {
  const { t } = useTranslation('stories');
  const [friends, setFriends] = useState<Person[]>([]);
  const [connections, setConnections] = useState<Person[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  const [loadError, setLoadError] = useState(false);
  const [saveError, setSaveError] = useState(false);
  const [busyId, setBusyId] = useState<number | null>(null);
  const [query, setQuery] = useState('');
  const onCountChangeRef = useRef(onCountChange);
  useEffect(() => {
    onCountChangeRef.current = onCountChange;
  }, [onCountChange]);

  const load = useCallback(async () => {
    setIsLoading(true);
    setLoadError(false);
    try {
      const friendsRes = await api.get<CloseFriend[]>('/v2/stories/close-friends');
      if (!friendsRes.success) throw new Error(friendsRes.error || 'close friends');
      const friendRows = Array.isArray(friendsRes.data) ? friendsRes.data : [];

      const connectionRows: ConnectionRow[] = [];
      let cursor: string | null = null;
      for (let page = 0; page < MAX_CONNECTION_PAGES; page += 1) {
        const url: string = `/v2/connections?status=accepted&per_page=${CONNECTIONS_PAGE_SIZE}`
          + (cursor ? `&cursor=${encodeURIComponent(cursor)}` : '');
        const res = await api.get<ConnectionRow[]>(url);
        if (!res.success) throw new Error(res.error || 'connections');
        connectionRows.push(...(Array.isArray(res.data) ? res.data : []));
        cursor = res.meta?.has_more ? (res.meta.cursor ?? null) : null;
        if (!cursor) break;
      }

      const people: Person[] = friendRows.map((f) => ({
        id: Number(f.friend_id),
        displayName: resolveUserDisplayName({ name: f.name, first_name: f.first_name }),
        avatarUrl: f.avatar_url ?? null,
      }));
      const seen = new Set<number>();
      const connected: Person[] = [];
      for (const row of connectionRows) {
        const u = row.user;
        if (!u || seen.has(u.id)) continue;
        seen.add(u.id);
        connected.push({
          id: u.id,
          displayName: resolveUserDisplayName(u),
          avatarUrl: u.avatar_url ?? null,
        });
      }

      setFriends(people);
      setConnections(connected);
      onCountChangeRef.current?.(people.length);
    } catch (err) {
      logError('Failed to load close friends', err);
      setLoadError(true);
    } finally {
      setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    if (isOpen) {
      setQuery('');
      setSaveError(false);
      void load();
    }
  }, [isOpen, load]);

  const friendIds = useMemo(() => new Set(friends.map((f) => f.id)), [friends]);
  const normalisedQuery = query.trim().toLocaleLowerCase();
  const matches = useCallback(
    (p: Person) => !normalisedQuery || p.displayName.toLocaleLowerCase().includes(normalisedQuery),
    [normalisedQuery],
  );
  const visibleFriends = friends.filter(matches);
  const candidates = connections.filter((c) => !friendIds.has(c.id) && matches(c));

  const addFriend = async (person: Person) => {
    setBusyId(person.id);
    setSaveError(false);
    try {
      const res = await api.post('/v2/stories/close-friends', { friend_id: person.id });
      if (!res.success) throw new Error(res.error || 'add');
      const next = [...friends, person].sort((a, b) => a.displayName.localeCompare(b.displayName));
      setFriends(next);
      onCountChangeRef.current?.(next.length);
    } catch (err) {
      logError('Failed to add close friend', err);
      setSaveError(true);
    } finally {
      setBusyId(null);
    }
  };

  const removeFriend = async (person: Person) => {
    setBusyId(person.id);
    setSaveError(false);
    try {
      const res = await api.delete(`/v2/stories/close-friends/${person.id}`);
      if (!res.success) throw new Error(res.error || 'remove');
      const next = friends.filter((f) => f.id !== person.id);
      setFriends(next);
      onCountChangeRef.current?.(next.length);
    } catch (err) {
      logError('Failed to remove close friend', err);
      setSaveError(true);
    } finally {
      setBusyId(null);
    }
  };

  const renderRow = (person: Person, onList: boolean) => (
    <li key={person.id} className="flex min-h-14 items-center gap-3 py-1.5">
      <Avatar
        src={person.avatarUrl ? resolveAvatarUrl(person.avatarUrl) : undefined}
        name={person.displayName}
        size="sm"
        className="shrink-0"
      />
      <span className="min-w-0 flex-1 truncate text-sm font-medium text-theme-primary">
        {person.displayName}
      </span>
      {onList ? (
        <Button
          variant="ghost"
          size="sm"
          className="min-h-11 min-w-11 text-theme-primary"
          isDisabled={busyId !== null}
          isLoading={busyId === person.id}
          onPress={() => void removeFriend(person)}
          aria-label={t('close_friends.remove_aria', { name: person.displayName })}
          startContent={busyId === person.id ? undefined : <UserMinus className="h-4 w-4" aria-hidden="true" />}
        >
          {t('close_friends.remove')}
        </Button>
      ) : (
        <Button
          color="primary"
          size="sm"
          className="min-h-11 min-w-11"
          isDisabled={busyId !== null}
          isLoading={busyId === person.id}
          onPress={() => void addFriend(person)}
          aria-label={t('close_friends.add_aria', { name: person.displayName })}
          startContent={busyId === person.id ? undefined : <UserPlus className="h-4 w-4" aria-hidden="true" />}
        >
          {t('close_friends.add')}
        </Button>
      )}
    </li>
  );

  return (
    <Modal isOpen={isOpen} onClose={onClose} size="lg" scrollBehavior="inside">
      <ModalContent>
        <ModalHeader className="flex items-center gap-2">
          <Heart className="h-5 w-5 text-accent" aria-hidden="true" />
          <ModalHeading>{t('close_friends.title')}</ModalHeading>
        </ModalHeader>
        <ModalBody className="gap-4">
          <p className="text-sm text-theme-muted">{t('close_friends.description')}</p>

          {isLoading ? (
            <div className="flex justify-center py-10" role="status" aria-label={t('close_friends.loading')}>
              <Spinner size="md" />
            </div>
          ) : loadError ? (
            <div className="flex flex-col items-center gap-3 py-6 text-center">
              <p className="text-sm text-theme-primary" role="alert">{t('close_friends.load_error')}</p>
              <Button variant="bordered" className="min-h-11" onPress={() => void load()}>
                {t('close_friends.retry')}
              </Button>
            </div>
          ) : (
            <>
              <SearchField
                placeholder={t('close_friends.search_placeholder')}
                aria-label={t('close_friends.search_placeholder')}
                value={query}
                onValueChange={setQuery}
                variant="bordered"
              />

              {saveError && (
                <p className="text-sm text-[var(--color-error)]" role="alert">{t('close_friends.save_error')}</p>
              )}

              <section aria-labelledby="close-friends-on-list" className="pt-3">
                <h3 id="close-friends-on-list" className="mb-1 text-sm font-semibold text-theme-primary">
                  {t('close_friends.on_list_heading', { number: friends.length })}
                </h3>
                {friends.length === 0 ? (
                  <p className="py-2 text-sm text-theme-muted">{t('close_friends.empty_list')}</p>
                ) : visibleFriends.length === 0 ? (
                  <p className="py-2 text-sm text-theme-muted">{t('close_friends.no_results')}</p>
                ) : (
                  <ul className="divide-y divide-[var(--color-border)]">
                    {visibleFriends.map((p) => renderRow(p, true))}
                  </ul>
                )}
              </section>

              <section aria-labelledby="close-friends-connections" className="pt-3">
                <h3 id="close-friends-connections" className="mb-1 text-sm font-semibold text-theme-primary">
                  {t('close_friends.connections_heading')}
                </h3>
                {connections.length === 0 ? (
                  <p className="py-2 text-sm text-theme-muted">{t('close_friends.no_connections')}</p>
                ) : candidates.length === 0 ? (
                  <p className="py-2 text-sm text-theme-muted">
                    {normalisedQuery ? t('close_friends.no_results') : t('close_friends.all_added')}
                  </p>
                ) : (
                  <ul className="divide-y divide-[var(--color-border)]">
                    {candidates.map((p) => renderRow(p, false))}
                  </ul>
                )}
              </section>
            </>
          )}
        </ModalBody>
        <ModalFooter>
          <Button color="primary" className="min-h-11" onPress={onClose}>
            {t('close_friends.done')}
          </Button>
        </ModalFooter>
      </ModalContent>
    </Modal>
  );
}

export default CloseFriendsModal;
