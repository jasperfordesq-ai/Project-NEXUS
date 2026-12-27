// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { RefreshControl, ScrollView, Share, Text, View } from 'react-native';
import { router, useFocusEffect, useLocalSearchParams, type Href } from 'expo-router';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useTranslation } from 'react-i18next';

import ContentTranslation from '@/components/ContentTranslation';
import ModalErrorBoundary from '@/components/ModalErrorBoundary';
import ReportMemberSheet from '@/components/ReportMemberSheet';
import { EventLinkRow, EventSection } from '@/components/events/EventSection';
import ReadMoreText from '@/components/groups/ReadMoreText';
import FederatedTransferSheet from '@/components/profile/FederatedTransferSheet';
import ProfileFooter, { ConnectionRequestNotice } from '@/components/profile/ProfileFooter';
import ProfileIdentity from '@/components/profile/ProfileIdentity';
import ProfileListings from '@/components/profile/ProfileListings';
import { ProfileAchievements, ProfileActivity, ProfileLinks } from '@/components/profile/ProfileMore';
import ProfileReviews from '@/components/profile/ProfileReviews';
import ProfileSkills from '@/components/profile/ProfileSkills';
import { ExternalMemberProfile, ProfileShell, ProfileUnavailable } from '@/components/profile/ProfileStates';
import ThanksSheet from '@/components/profile/ThanksSheet';
import AccentIcon from '@/components/ui/AccentIcon';
import ActionSheet from '@/components/ui/ActionSheet';
import AppTopBar from '@/components/ui/AppTopBar';
import { useAppToast } from '@/components/ui/AppToast';
import EmptyState from '@/components/ui/EmptyState';
import ErrorState from '@/components/ui/ErrorState';
import { Ionicons } from '@/components/ui/Icon';
import { Button } from '@/components/ui/NativeButton';
import RefreshFailedNotice from '@/components/ui/RefreshFailedNotice';
import { ProfileSkeleton } from '@/components/ui/Skeleton';
import { useConfirm } from '@/components/ui/useConfirm';
import { withRouteGate } from '@/components/withRouteGate';
import type { ConnectionStatusType } from '@/lib/api/connections';
import { describeApiError } from '@/lib/api/describeApiError';
import { isRefusalStatus } from '@/lib/api/refusal';
import { blockUser } from '@/lib/api/settings';
import { clearVerificationBadgeCache } from '@/lib/api/verification';
import { markEventsStale } from '@/lib/events/eventChanges';
import * as Haptics from '@/lib/haptics';
import { useApi } from '@/lib/hooks/useApi';
import { useAuth } from '@/lib/hooks/useAuth';
import { usePrimaryColor, useTenant } from '@/lib/hooks/useTenant';
import { useTheme } from '@/lib/hooks/useTheme';
import { markListingsStale } from '@/lib/listings/listingChanges';
import {
  loadFederatedProfile,
  loadLocalProfile,
  memberDisplayName,
  profileTarget,
  ratingSummary,
  type LoadedProfile,
} from '@/lib/profile/memberProfile';
import { noteConnectionStatus } from '@/lib/profile/connectionChanges';
import { describeConnectionError } from '@/lib/profile/describeConnectionError';
import { useMemberConnection } from '@/lib/profile/useMemberConnection';
import { memberText } from '@/lib/utils/plainText';
import { buildWebUrl } from '@/lib/utils/webUrl';

/** Coming back sooner than this shows what was fetched a moment ago. */
const FRESH_FOR_MS = 10_000;

/** Where this page leads when there is nothing behind it, or when it can no longer be shown. */
function wayOut(federated: boolean, hasFeature: (key: string) => boolean): Href {
  if (federated) return '/(modals)/federation-members';
  if (hasFeature('connections')) return '/(modals)/members';
  return hasFeature('explore') ? '/(tabs)/explore' : '/(tabs)/home';
}

function MemberProfileScreen() {
  const { t } = useTranslation('members');
  const params = useLocalSearchParams<{ id?: string | string[]; tenant_id?: string }>();
  const { user } = useAuth();
  const { hasFeature } = useTenant();
  const target = profileTarget(params.id, user?.id);

  if (target.kind === 'external') return <ExternalMemberProfile memberId={target.id} tenantIdParam={params.tenant_id} />;
  if (target.kind === 'signedOut') {
    return (
      <ProfileShell title={t('profileTitle')} fallback={wayOut(false, hasFeature)}>
        <EmptyState icon="log-in-outline" title={t('profile.signInRequired')} />
      </ProfileShell>
    );
  }
  if (target.kind === 'invalid') {
    return (
      <ProfileShell title={t('profileTitle')} fallback={wayOut(false, hasFeature)}>
        <ProfileUnavailable memberId={null} status={404} code={null} fallback={wayOut(false, hasFeature)} />
      </ProfileShell>
    );
  }
  const routeTenantId = Number(params.tenant_id);
  const tenantId = Number.isSafeInteger(routeTenantId) && routeTenantId > 0 ? routeTenantId : null;
  return <MemberProfilePage memberId={target.id} tenantId={tenantId} federated={tenantId !== null && tenantId !== Number(user?.tenant_id)} />;
}

function MemberProfilePage({ memberId, tenantId, federated }: { memberId: number; tenantId: number | null; federated: boolean }) {
  const { t } = useTranslation(['members', 'federation', 'common']);
  const primary = usePrimaryColor();
  const theme = useTheme();
  const { hasFeature, hasModule, tenant } = useTenant();
  const { user } = useAuth();
  const { show: showToast } = useAppToast();
  const { confirm, confirmDialog } = useConfirm();
  const isOwn = !federated && Number(user?.id) === memberId;
  const fallback = wayOut(federated, hasFeature);

  // ---- What this community has switched on -------------------------------------------
  const listingsOn = hasModule('listings');
  const reviewsOn = hasFeature('reviews');
  const achievementsOn = hasFeature('gamification');
  const walletOn = hasModule('wallet');
  const messagesOn = hasModule('messages') && hasFeature('direct_messaging');

  // ---- Loading -----------------------------------------------------------------------
  const lastGood = useRef<LoadedProfile | undefined>(undefined);
  const { data, isLoading, error, errorStatus, errorCode, refresh } = useApi(
    () => {
      // A badge given or withdrawn since it was last read must show with everything else.
      clearVerificationBadgeCache(memberId);
      return federated
        ? loadFederatedProfile(memberId, tenantId, lastGood.current)
        : loadLocalProfile(memberId, { listings: listingsOn, reviews: reviewsOn, achievements: achievementsOn }, lastGood.current);
    },
    [memberId, tenantId, federated, listingsOn, reviewsOn, achievementsOn],
    { clearOnRefusal: true },
  );
  lastGood.current = data ?? undefined;

  const loadedAt = useRef(0);
  useEffect(() => { if (data) loadedAt.current = Date.now(); }, [data]);
  const [pulling, setPulling] = useState(false);
  useEffect(() => { if (!isLoading) setPulling(false); }, [isLoading]);
  // Coming back from Edit profile, a conversation or a listing, the page underneath still
  // held what it had fetched before. Quietly: only a pull shows the spinner.
  const focusedBefore = useRef(false);
  useFocusEffect(useCallback(() => {
    if (focusedBefore.current && (isOwn || Date.now() - loadedAt.current > FRESH_FOR_MS)) refresh();
    focusedBefore.current = true;
  }, [isOwn, refresh]));

  // ---- The two of you ----------------------------------------------------------------
  const member = data?.member ?? null;
  const name = (member && memberDisplayName(member)) || t('federation:directory.members.memberFallback');
  const contactAllowed = member?.safeguarding?.contact_allowed !== false;
  const partnerTakesContact = !federated || member?.messaging_enabled !== false;
  const connectionsOn = !isOwn && (federated || hasFeature('connections'));

  const onConnectionDone = useCallback((now: ConnectionStatusType, was: ConnectionStatusType | null) => {
    void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    if (now === 'connected') showToast({ title: t('profile.connected'), description: t('profile.connectedMessage', { name }), variant: 'success' });
    else if (now === 'pending_sent') showToast({ title: t('profile.pendingSent'), description: t('profile.requestSentMessage', { name }), variant: 'success' });
    else if (now === 'none') {
      const title = was === 'pending_received' ? 'profile.requestDeclined' : was === 'pending_sent' ? 'profile.requestCancelled' : 'profile.connectionRemoved';
      showToast({ title: t(title), variant: 'success' });
    }
  }, [name, showToast, t]);
  const onConnectionError = useCallback((failure: unknown) => {
    void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error);
    showToast({ title: t('profile.connectionError'), description: describeConnectionError(failure, t, '') || undefined, variant: 'danger' });
  }, [showToast, t]);
  const connection = useMemberConnection({
    memberId, tenantId, federated, enabled: connectionsOn, loaded: member, onDone: onConnectionDone, onError: onConnectionError,
  });

  const [menuOpen, setMenuOpen] = useState(false);
  const [thanksOpen, setThanksOpen] = useState(false);
  const [transferOpen, setTransferOpen] = useState(false);
  const [reportOpen, setReportOpen] = useState(false);
  const blocking = useRef(false);

  const skills = useMemo(() => {
    const seen = new Set<string>();
    return (Array.isArray(member?.skills) ? member.skills : []).map((skill) => String(skill ?? '').trim()).filter((skill) => {
      if (!skill || seen.has(skill)) return false;
      seen.add(skill);
      return true;
    });
  }, [member?.skills]);

  const title = t(isOwn ? 'profile.myProfile' : 'profileTitle');

  if (!member || !data) {
    return (
      <ProfileShell title={title} fallback={fallback}>
        {isLoading ? (
          <View accessible accessibilityLabel={t('resultsLoading')} accessibilityRole="progressbar" testID="member-profile-loading"><ProfileSkeleton /></View>
        ) : isRefusalStatus(errorStatus) ? (
          <ProfileUnavailable memberId={isOwn ? null : memberId} status={errorStatus} code={errorCode} fallback={fallback} />
        ) : (
          <ErrorState title={t('profile.loadError')} onRetry={refresh} />
        )}
      </ProfileShell>
    );
  }

  // ---- Words -------------------------------------------------------------------------
  const bio = memberText(member.bio).trim();
  // The server fills an empty tagline with the start of the bio. Shown above that same bio, it would repeat it.
  const storedTagline = String(member.tagline ?? '');
  const tagline = storedTagline && !String(member.bio ?? '').startsWith(storedTagline) ? memberText(storedTagline).trim() : '';
  // Skills translate with the bio, one per line (AWID report, Oct 2026).
  const translation = (
    <ContentTranslation
      contentType="profile_bio"
      contentId={member.id}
      disabled={federated}
      fields={{ body: bio, tagline }}
      companionFields={{ skills: skills.join('\n') }}
    />
  );

  // ---- What can be done here ---------------------------------------------------------
  const canMessage = !isOwn && contactAllowed && partnerTakesContact && (federated || messagesOn);
  const canSendCredits = !isOwn && contactAllowed && (federated ? member.transactions_enabled === true : walletOn);
  const canThank = !isOwn && !federated && hasFeature('appreciations');
  const showsRequest = connectionsOn && connection.status === 'pending_received';
  // Whatever already stands between you stays visible; only making it is withheld.
  const showsConnection = connectionsOn && ((contactAllowed && partnerTakesContact) || connection.status === 'connected' || connection.status === 'pending_sent');

  const press = (action: () => void) => () => {
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    action();
  };

  async function share() {
    try {
      // Slug-prefixed so the link resolves to this community on the shared host.
      await Share.share({ message: t('profile.shareMessage', { name, url: buildWebUrl(tenant?.slug, `/profile/${memberId}`) }) });
    } catch {
      // Closing the share sheet is not an error.
    }
  }

  function openMessage() {
    if (federated) {
      router.push({
        pathname: '/(modals)/federation-messages',
        params: { compose: 'true', to_user: String(memberId), to_tenant: String(member?.timebank?.id ?? member?.tenant_id ?? tenantId ?? '') },
      } as unknown as Href);
      return;
    }
    router.push({ pathname: '/(modals)/thread', params: { recipientId: String(memberId), name } });
  }

  function openSendCredits() {
    if (federated) setTransferOpen(true);
    else router.push({ pathname: '/(modals)/wallet', params: { to: String(memberId), name } } as unknown as Href);
  }

  function confirmEndConnection() {
    const pending = connection.status === 'pending_sent';
    confirm({
      title: t(pending ? 'connections.cancelConfirmTitle' : 'profile.disconnectConfirm'),
      message: t(pending ? 'connections.cancelConfirmMessage' : 'profile.disconnectMessage'),
      confirmLabel: t(pending ? 'connections.cancel' : 'profile.disconnect'),
      cancelLabel: t(pending ? 'connections.keepRequest' : 'common:buttons.cancel'),
      variant: 'danger',
      onConfirm: () => (pending ? connection.cancelRequest() : connection.disconnect()),
    });
  }

  function confirmBlock() {
    confirm({
      title: t('profile.blockConfirmTitle', { name }),
      message: t('profile.blockConfirmMessage'),
      confirmLabel: t('profile.block'),
      cancelLabel: t('common:buttons.cancel'),
      variant: 'danger',
      onConfirm: async () => {
        if (blocking.current) return;
        blocking.current = true;
        try {
          await blockUser(memberId);
          markListingsStale(); // their listings and events are hidden from now on
          markEventsStale();
          if (!federated) noteConnectionStatus(memberId, 'none'); // a block ends the connection
          showToast({ title: t('profile.blockSuccessTitle'), description: t('profile.blockSuccessMessage'), variant: 'success' });
          router.replace(fallback);
        } catch (failure) {
          showToast({ title: t('profile.blockFailed'), description: describeApiError(failure, t('profile.blockFailed')), variant: 'danger' });
        } finally {
          blocking.current = false;
        }
      },
    });
  }

  const menu: React.ComponentProps<typeof ActionSheet>['actions'] = [];
  // The website has no page for another community's member under this one's address.
  if (!federated) menu.push({ label: t('share'), icon: 'share-outline', onPress: () => void share() });
  if (connectionsOn && connection.status === 'pending_sent') menu.push({ label: t('connections.cancel'), icon: 'close-circle-outline', onPress: confirmEndConnection });
  if (connectionsOn && connection.status === 'connected') menu.push({ label: t('profile.disconnect'), icon: 'person-remove-outline', onPress: confirmEndConnection });
  // Reports go to this community's coordinators, so never about a member of another one.
  if (!federated) menu.push({ label: t('common:memberReport.titleMember', { name }), icon: 'flag-outline', onPress: () => setReportOpen(true) });
  menu.push({ label: t('profile.block'), icon: 'ban-outline', onPress: confirmBlock, destructive: true });

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: theme.bg }}>
      <AppTopBar
        title={title}
        backLabel={t('common:buttons.back')}
        fallbackHref={fallback}
        rightAction={isOwn
          ? { accessibilityLabel: t('share'), icon: 'share-outline', onPress: press(() => void share()) }
          : { accessibilityLabel: t('profile.moreActions'), icon: 'ellipsis-horizontal', onPress: press(() => setMenuOpen(true)) }}
      />
      <ScrollView
        style={{ flex: 1 }}
        showsVerticalScrollIndicator={false}
        contentContainerStyle={{ paddingHorizontal: 16, paddingTop: 4, paddingBottom: isOwn ? 40 : 24, gap: 12 }}
        refreshControl={<RefreshControl refreshing={pulling} onRefresh={() => { setPulling(true); refresh(); }} tintColor={primary} colors={[primary]} />}
      >
        {/* A failed refresh never takes away a profile already on screen. */}
        <RefreshFailedNotice error={error ? t('profile.loadError') : null} onRetry={refresh} isRetrying={isLoading} />

        <ProfileIdentity member={member} name={name} tagline={tagline} federated={federated} showRating={federated || reviewsOn} badgesKey={data}>
          {!bio && tagline ? translation : null}
          {isOwn ? (
            <Button variant="primary" onPress={press(() => router.push('/(modals)/edit-profile'))} testID="profile-edit">
              <AccentIcon name="create-outline" size={18} />
              <Button.Label>{t('profile.editProfile')}</Button.Label>
            </Button>
          ) : null}
          {canSendCredits || canThank ? (
            <View className="flex-row flex-wrap gap-3">
              {canSendCredits ? (
                <Button variant="secondary" style={{ flexGrow: 1 }} onPress={press(openSendCredits)} testID="profile-send-credits">
                  <Ionicons name="wallet-outline" size={18} color={primary} />
                  <Button.Label>{t('profile.sendCredits')}</Button.Label>
                </Button>
              ) : null}
              {canThank ? (
                <Button variant="secondary" style={{ flexGrow: 1 }} onPress={press(() => setThanksOpen(true))} testID="profile-say-thanks">
                  <Ionicons name="heart-outline" size={18} color={primary} />
                  <Button.Label>{t('profile.sayThanks')}</Button.Label>
                </Button>
              ) : null}
            </View>
          ) : null}
        </ProfileIdentity>

        {showsRequest ? <ConnectionRequestNotice name={name} connection={connection} /> : null}
        {!isOwn && !contactAllowed ? (
          <EventSection testID="member-profile-no-contact">
            <View className="flex-row items-start gap-2">
              <Ionicons name="information-circle-outline" size={20} color={theme.info} />
              <Text className="min-w-0 flex-1 text-base leading-6" style={{ color: theme.text }}>
                {member.safeguarding?.detail?.trim() || member.safeguarding?.message?.trim() || t('profile.contactNotAllowed')}
              </Text>
            </View>
          </EventSection>
        ) : null}

        {bio || isOwn ? (
          <EventSection title={t('profile.about')} icon="person-outline" testID="member-profile-about">
            {bio ? (
              <>
                <ReadMoreText text={bio} className="text-base leading-6" selectable />
                {translation}
              </>
            ) : <EventLinkRow icon="add-circle-outline" title={t('profile.addBio')} detail={t('profile.noBioOwn')} onPress={() => router.push('/(modals)/edit-profile')} testID="profile-add-bio" />}
          </EventSection>
        ) : null}

        {skills.length > 0 ? (
          <ProfileSkills memberId={memberId} name={name} skills={skills} endorsements={data.endorsements} viewerId={user?.id} canEndorse={!isOwn && !federated} isOwn={isOwn} />
        ) : isOwn ? (
          <EventSection title={t('profile.skills')} icon="sparkles-outline">
            <EventLinkRow icon="add-circle-outline" title={t('profile.addSkills')} detail={t('profile.addSkillsHint')} onPress={() => router.push('/(modals)/skills')} testID="profile-add-skills" />
          </EventSection>
        ) : null}

        {federated || listingsOn ? (
          <ProfileListings memberId={memberId} listings={data.listings} isOwn={isOwn} federated={federated} onRetry={refresh} isRetrying={isLoading} />
        ) : null}
        {federated || reviewsOn ? (
          <ProfileReviews memberId={memberId} reviews={data.reviews} rating={ratingSummary(member, federated)} federated={federated} onRetry={refresh} isRetrying={isLoading} />
        ) : null}
        {/* A partner community sends none of these, and a nought would read as "has done nothing". */}
        {federated ? null : (
          <>
            <ProfileActivity member={member} isOwn={isOwn} shows={{ wallet: walletOn, groups: hasFeature('groups'), events: hasFeature('events') }} />
            {achievementsOn && data.achievements ? <ProfileAchievements achievements={data.achievements} isOwn={isOwn} /> : null}
            <ProfileLinks memberId={memberId} name={name} isOwn={isOwn} showAppreciations={hasFeature('appreciations')} />
          </>
        )}
      </ScrollView>

      {isOwn ? null : (
        <ProfileFooter connection={showsConnection ? connection : null} onMessage={canMessage ? press(openMessage) : null} />
      )}

      <ActionSheet visible={menuOpen} onClose={() => setMenuOpen(false)} title={name} actions={menu} />
      {canThank ? <ThanksSheet visible={thanksOpen} memberId={memberId} name={name} onClose={() => setThanksOpen(false)} /> : null}
      {federated && canSendCredits ? (
        <FederatedTransferSheet
          visible={transferOpen}
          member={member}
          name={name}
          onClose={() => setTransferOpen(false)}
          onComplete={() => { setTransferOpen(false); refresh(); }}
        />
      ) : null}
      <ReportMemberSheet
        visible={reportOpen}
        target={!isOwn && !federated ? { type: 'member', id: memberId } : null}
        subjectName={name}
        onClose={() => setReportOpen(false)}
      />
      {confirmDialog}
    </SafeAreaView>
  );
}

function MemberProfileRoute() {
  const params = useLocalSearchParams<{ id?: string; tenant_id?: string }>();
  const { user } = useAuth();
  const { tenant } = useTenant();
  // A new member, account or community starts the page afresh, with nothing left over.
  return (
    <ModalErrorBoundary key={`${tenant?.id ?? tenant?.slug ?? 'no-tenant'}:${user?.id ?? 'no-user'}:${params.tenant_id ?? 'local'}:${params.id ?? 'self'}`}>
      <MemberProfileScreen />
    </ModalErrorBoundary>
  );
}

export default withRouteGate(MemberProfileRoute, 'member-profile');
