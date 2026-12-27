// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

/** What the tests of the ideas pages stand in for the phone and the server with. Tests only. */

import type { ReactNode } from 'react';
import { Pressable, Text, View } from 'react-native';

type Words = Record<string, unknown>;

/** The app's real English words, so a missing or misspelt key shows up as the key itself. */
export function englishWords(home = 'ideation') {
  const words: Record<string, Words> = {
    ideation: require('@/locales/en/ideation.json'),
    common: require('@/locales/en/common.json'),
    exchanges: require('@/locales/en/exchanges.json'),
    events: require('@/locales/en/events.json'),
  };
  const read = (namespace: string, path: string) => path.split('.').reduce<unknown>((node, part) => (node as Words | undefined)?.[part], words[namespace]);
  const t = (key: string, options: Record<string, unknown> = {}) => {
    const [namespace, path] = key.includes(':') ? key.split(':') : [home, key];
    const plural = typeof options.count === 'number' ? read(namespace, `${path}_${options.count === 1 ? 'one' : 'other'}`) : undefined;
    const found = plural ?? read(namespace, path);
    if (typeof found !== 'string') return key;
    return found.replace(/\{\{(\w+)\}\}/g, (_all, name: string) => String(options[name] ?? ''));
  };
  const i18n = { language: 'en' };
  return { useTranslation: (asked?: string | string[]) => ({ t: asked === 'common' ? (key: string, options?: Record<string, unknown>) => t(key.includes(':') ? key : `common:${key}`, options) : t, i18n }) };
}

export function theme() {
  const colours = {
    bg: '#ffffff', surface: '#f8f9fa', text: '#000000', textSecondary: '#666666', textMuted: '#999999',
    border: '#dddddd', borderSubtle: '#eeeeee', error: '#e53e3e', errorBg: '#ffeeee', success: '#16a34a',
    warning: '#d97706', info: '#2563eb',
  };
  return { useTheme: () => colours };
}

export function topBar() {
  return function MockTopBar({ title, onBack, rightAction }: { title: string; onBack?: () => void; rightAction?: { accessibilityLabel: string; onPress: () => void } }) {
    return (
      <View testID="top-bar">
        <Text>{title}</Text>
        {onBack ? <Pressable testID="top-bar-back" onPress={onBack} /> : null}
        {rightAction ? <Pressable testID="top-bar-action" accessibilityLabel={rightAction.accessibilityLabel} onPress={rightAction.onPress} /> : null}
      </View>
    );
  };
}

/** The sheet itself is a native overlay; what matters here is which actions it is given. */
export function actionSheet() {
  return function MockSheet({ visible, title, actions, onClose }: { visible: boolean; title?: string; onClose: () => void; actions: { label: string; onPress: () => void }[] }) {
    if (!visible) return null;
    return (
      <View testID="menu">
        <Text>{title}</Text>
        {actions.map((action) => <Pressable key={action.label} onPress={() => { onClose(); action.onPress(); }}><Text>{action.label}</Text></Pressable>)}
      </View>
    );
  };
}

export function bottomSheet() {
  return function MockBottomSheet({ visible, title, children }: { visible: boolean; title?: string; children: ReactNode }) {
    return visible ? <View testID="sheet"><Text>{title}</Text>{children}</View> : null;
  };
}

export const page = <T,>(items: T[], more = false) => ({ items, cursor: more ? 'next' : null, hasMore: more });
