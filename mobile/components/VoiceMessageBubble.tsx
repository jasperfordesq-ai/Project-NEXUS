// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import { contrastText, withAlpha } from '@/lib/utils/color';
import { useReadableColour } from '@/lib/theme/accentForeground';
import { useState, useEffect, useRef, useCallback, useImperativeHandle, type Ref } from 'react';
import { AccessibilityInfo, Platform, View, Text } from 'react-native';
import { Ionicons } from '@/components/ui/Icon';
import { Spinner } from 'heroui-native';
import { Button as HeroButton } from '@/components/ui/NativeButton';
import { setAudioModeAsync, type AudioStatus } from 'expo-audio';
import { loadAudioPlayer } from '@/lib/media/loadAudioPlayer';

import { useTranslation } from 'react-i18next';

import { useTheme } from '@/lib/hooks/useTheme';
import { authenticatedMediaRequest } from '@/lib/api/client';

/** The bars fill what the parent gives them; this is only the least they can be told apart at. */
const WAVEFORM_MIN_WIDTH = 40;

export type VoicePlayback = 'idle' | 'playing' | 'failed';

interface VoiceMessageBubbleProps {
  /** A message's audio address, or with `isLocal` a recording on this phone. */
  audioUrl: string;
  /** Plays a recording that has not been sent: read from the phone, without the sign-in header. */
  isLocal?: boolean;
  durationMs?: number;
  isOwn: boolean;
  primaryColor: string;
  textColor: string;
  textColorSecondary: string;
  /** Plays or pauses from outside: a message bubble hides this button from VoiceOver. */
  controlRef?: Ref<() => void>;
  /** Tells the message bubble what to say about it, for the same reason. */
  onPlaybackChange?: (playback: VoicePlayback) => void;
  /**
   * 🔴 True while the member is recording. Setting the phone up to play stops every running
   * recorder on an iPhone, and nothing on the screen would say so.
   */
  isDisabled?: boolean;
}

function formatDuration(ms: number): string {
  if (!Number.isFinite(ms) || ms < 0) return '0:00';
  const totalSeconds = Math.floor(ms / 1000);
  const m = Math.floor(totalSeconds / 60);
  const s = totalSeconds % 60;
  return `${m}:${s.toString().padStart(2, '0')}`;
}

export default function VoiceMessageBubble({
  audioUrl,
  isLocal = false,
  durationMs,
  isOwn,
  primaryColor,
  textColor,
  textColorSecondary,
  controlRef,
  onPlaybackChange,
  isDisabled = false,
}: VoiceMessageBubbleProps) {
  const { t } = useTranslation('messages');
  const soundRef = useRef<Awaited<ReturnType<typeof loadAudioPlayer>> | null>(null);
  const loadController = useRef<AbortController | null>(null);
  const inFlight = useRef(false);
  const finished = useRef(false);
  const disabledRef = useRef(isDisabled);
  disabledRef.current = isDisabled;
  const [isPlaying, setIsPlaying] = useState(false);
  const [isLoading, setIsLoading] = useState(false);
  const [hasError, setHasError] = useState(false);
  const [positionMs, setPositionMs] = useState(0);
  const [totalMs, setTotalMs] = useState(durationMs ?? 0);

  // A recycled message must never retain another message's audio or a pending load.
  useEffect(() => {
    const controller = new AbortController();
    loadController.current = controller;
    setIsPlaying(false);
    setIsLoading(false);
    setPositionMs(0);
    setTotalMs(durationMs ?? 0);
    setHasError(false);
    finished.current = false;
    return () => {
      controller.abort();
      soundRef.current?.release();
      soundRef.current = null;
      inFlight.current = false;
    };
  }, [audioUrl, durationMs]);

  const onPlaybackStatusUpdate = useCallback((status: AudioStatus) => {
    if (status.playbackState === 'error' || status.playbackState === 'failed') {
      soundRef.current = null;
      setHasError(true);
      setIsPlaying(false);
      return;
    }
    if (!status.isLoaded) return;
    setPositionMs(status.currentTime * 1000);
    if (status.duration) setTotalMs(status.duration * 1000);
    setIsPlaying(status.playing);
    if (status.didJustFinish) {
      finished.current = true;
      setIsPlaying(false);
      setPositionMs(0);
    }
  }, []);

  useEffect(() => {
    if (!isDisabled || !soundRef.current) return;
    soundRef.current.player.pause();
    setIsPlaying(false);
  }, [isDisabled]);

  const handlePlayPause = useCallback(async () => {
    if (inFlight.current || disabledRef.current) return;
    const controller = loadController.current;
    if (!controller || controller.signal.aborted) return;
    inFlight.current = true;
    setHasError(false);
    try {
      if (soundRef.current) {
        if (isPlaying) {
          soundRef.current.player.pause();
          setIsPlaying(false);
        } else {
          if (finished.current) {
            await soundRef.current.player.seekTo(0);
            finished.current = false;
          }
          if (controller.signal.aborted || disabledRef.current) return;
          soundRef.current?.player.play();
          setIsPlaying(true);
        }
        return;
      }

      // First play — load the sound
      setIsLoading(true);
      await setAudioModeAsync({ playsInSilentMode: true, allowsRecording: false, shouldPlayInBackground: false, shouldRouteThroughEarpiece: false, interruptionMode: 'doNotMix' });
      if (controller.signal.aborted) return;
      const source = isLocal ? { uri: audioUrl } : await authenticatedMediaRequest(audioUrl);
      if (controller.signal.aborted) return;
      const sound = await loadAudioPlayer(source, onPlaybackStatusUpdate, controller.signal);
      if (controller.signal.aborted) { sound.release(); return; }
      soundRef.current = sound;
      // A recording started while this was loading: it stays loaded for the next tap.
      if (disabledRef.current) return;
      sound.player.play();
      setIsPlaying(true);
    } catch {
      if (controller.signal.aborted) return;
      soundRef.current?.release();
      soundRef.current = null;
      setHasError(true);
      setIsPlaying(false);
    } finally {
      if (loadController.current === controller) {
        inFlight.current = false;
        if (!controller.signal.aborted) setIsLoading(false);
      }
    }
  }, [audioUrl, isLocal, isPlaying, onPlaybackStatusUpdate]);
  useImperativeHandle(controlRef, () => () => { void handlePlayPause(); }, [handlePlayPause]);

  const playback: VoicePlayback = hasError ? 'failed' : isPlaying ? 'playing' : 'idle';
  useEffect(() => { onPlaybackChange?.(playback); }, [onPlaybackChange, playback]);
  // The live region below speaks on Android only.
  useEffect(() => {
    if (hasError && Platform.OS === 'ios') AccessibilityInfo.announceForAccessibility(t('voice.failed'));
  }, [hasError, t]);

  // theme kept only for border color in waveform (dynamic unfilled bar color depends on isOwn + theme.border)
  const theme = useTheme();
  const readable = useReadableColour();

  // Own bubbles are painted with the community colour, which can be pale: pick the
  // readable foreground for it instead of assuming white.
  const onPrimary = contrastText(primaryColor);
  const iconColor = isOwn ? onPrimary : readable(primaryColor);
  const timeColor = isOwn ? onPrimary : textColorSecondary;
  // Red on a community-coloured bubble can vanish, so there the icon and the words say it.
  const failedColor = isOwn ? onPrimary : textColor;
  const failedIconColor = isOwn ? onPrimary : readable(theme.error);
  const unfilledBarColor = isOwn ? withAlpha(onPrimary, 0.35) : theme.border;

  const progress = totalMs > 0 ? positionMs / totalMs : 0;
  const displayTime = isPlaying || positionMs > 0
    ? formatDuration(totalMs - positionMs)
    : totalMs > 0 ? formatDuration(totalMs) : '0:00';

  // The whole length, not the time left: a name that changed four times a second would be
  // read out again and again.
  const action = isPlaying ? 'pause' : 'play';
  const buttonLabel = totalMs > 0
    ? t(isLocal ? `thread.voice.${action}` : `voice.${action}Length`, { length: formatDuration(totalMs) })
    : t(`voice.${action}`);

  return (
    <View className="gap-1">
      <View className="flex-row items-center gap-1.5">
        <HeroButton
          isIconOnly
          variant="ghost"
          size="sm"
          onPress={handlePlayPause}
          isDisabled={isLoading || isDisabled}
          style={{ borderColor: iconColor }}
          className="w-8 h-8 rounded-full border-[1.5px] items-center justify-center"
          accessibilityLabel={buttonLabel}
        >
          {isLoading ? (
            <Spinner size="sm" color={iconColor} />
          ) : (
            <Ionicons
              name={isPlaying ? 'pause' : 'play'}
              size={18}
              color={iconColor}
            />
          )}
        </HeroButton>

        <View testID="voice-waveform" className="flex-1 flex-row items-center gap-0.5" style={{ minWidth: WAVEFORM_MIN_WIDTH }}>
          {/* Simple waveform bar visualization */}
          {Array.from({ length: 20 }).map((_, i) => {
            const barHeight = 6 + ((i % 5) * 3) + (i % 3 === 0 ? 4 : 0);
            const filled = i / 20 <= progress;
            return (
              <View
                key={i}
                style={{
                  flex: 1,
                  height: barHeight,
                  borderRadius: 2,
                  backgroundColor: filled
                    ? iconColor
                    : unfilledBarColor,
                }}
              />
            );
          })}
        </View>

        <Text style={{ fontSize: 11, color: timeColor, minWidth: 30, textAlign: 'right', fontVariant: ['tabular-nums'] }}>
          {displayTime}
        </Text>
      </View>
      {hasError ? (
        <View className="flex-row items-center gap-1">
          <Ionicons name="alert-circle" size={14} color={failedIconColor} />
          <Text
            accessibilityRole="alert"
            accessibilityLiveRegion="polite"
            style={{ flexShrink: 1, fontSize: 12, color: failedColor }}
          >
            {t('voice.failed')}
          </Text>
        </View>
      ) : null}
    </View>
  );
}
