// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import { useCallback, useEffect, useRef, useState } from 'react';
import { AppState, Linking, View } from 'react-native';
import { CameraView, useCameraPermissions } from 'expo-camera';
import { Surface, Text } from 'heroui-native';
import { useTranslation } from 'react-i18next';

import { useAppToast } from '@/components/ui/AppToast';
import BottomSheet from '@/components/ui/BottomSheet';
import { Button as HeroButton } from '@/components/ui/NativeButton';
import { useTheme } from '@/lib/hooks/useTheme';

export default function QrScannerSheet({
  visible,
  title,
  onClose,
  onScanned,
}: {
  visible: boolean;
  title: string;
  onClose: () => void;
  onScanned: (token: string) => void;
}) {
  const { t } = useTranslation(['marketplace', 'common', 'notifications']);
  const theme = useTheme();
  const { show: showToast } = useAppToast();
  const [permission, requestPermission, getPermission] = useCameraPermissions();
  const [scanned, setScanned] = useState(false);
  const scanClaimed = useRef(false);
  const permissionBusy = useRef(false);
  const permissionAttempted = useRef(false);
  const active = useRef(false);

  const recoverPermission = useCallback(async () => {
    if (!active.current || permissionBusy.current) return;
    permissionBusy.current = true;
    try {
      if (permission?.canAskAgain === false) await Linking.openSettings();
      else await requestPermission();
    } catch {
      if (active.current) showToast({ title: t('common:errors.generic'), variant: 'warning' });
    } finally {
      permissionBusy.current = false;
    }
  }, [permission?.canAskAgain, requestPermission, showToast, t]);

  useEffect(() => {
    active.current = visible;
    return () => { active.current = false; };
  }, [visible]);

  useEffect(() => {
    if (!visible) {
      scanClaimed.current = false;
      permissionAttempted.current = false;
      setScanned(false);
      return;
    }
    if (permission && !permission.granted && permission.canAskAgain !== false && !permissionAttempted.current) {
      permissionAttempted.current = true;
      void recoverPermission();
    }
  }, [permission, recoverPermission, visible]);

  useEffect(() => {
    if (!visible) return;
    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'active') {
        void getPermission().catch(() => {
          if (active.current) showToast({ title: t('common:errors.generic'), variant: 'warning' });
        });
      }
    });
    return () => subscription.remove();
  }, [getPermission, showToast, t, visible]);

  return (
    <BottomSheet visible={visible} onClose={onClose} snapPoints={['60%', '88%']} title={title}>
      <View className="gap-3">
        {permission?.granted ? (
          <View className="h-80 overflow-hidden rounded-panel-inner">
            <CameraView
              style={{ flex: 1 }}
              barcodeScannerSettings={{ barcodeTypes: ['qr'] }}
              onBarcodeScanned={scanned ? undefined : (event) => {
                const token = event.data.trim();
                if (!token || scanClaimed.current || !visible) return;
                scanClaimed.current = true;
                setScanned(true);
                onScanned(token);
              }}
            />
          </View>
        ) : (
          <Surface variant="secondary" className="gap-2 rounded-panel-inner p-4">
            <Text className="text-sm font-bold" style={{ color: theme.text }}>{t('tools.scanner.permissionTitle')}</Text>
            <Text className="text-sm leading-5" style={{ color: theme.textSecondary }}>{t('tools.scanner.permissionHint')}</Text>
            <HeroButton variant="primary" onPress={() => void recoverPermission()}>
              <HeroButton.Label>{permission?.canAskAgain === false ? t('notifications:permissionCard.openSettings') : t('tools.scanner.permissionAction')}</HeroButton.Label>
            </HeroButton>
          </Surface>
        )}
      </View>
    </BottomSheet>
  );
}
