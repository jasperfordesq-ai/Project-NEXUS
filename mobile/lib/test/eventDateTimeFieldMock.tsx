// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import React from 'react';
import { Text, TextInput, View } from 'react-native';

/**
 * Stands in for `EventDateTimeField` in a screen's test: the phone's pickers cannot be driven
 * there and have a test of their own, so a date is simply typed.
 *
 *   jest.mock('@/components/events/EventDateTimeField', () => require('@/lib/test/eventDateTimeFieldMock'));
 */
export default function MockEventDateTimeField({ value, onChange, error, testID }: {
  value: string;
  onChange: (value: string) => void;
  error?: string;
  testID: string;
}) {
  return (
    <View>
      <TextInput testID={testID} value={value} onChangeText={onChange} />
      {error ? <Text>{error}</Text> : null}
    </View>
  );
}
