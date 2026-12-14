import { Platform, StyleSheet, Text, View } from 'react-native';
import { Screen, Card, Row, Badge, Button, QrCode } from '@/shared/ui';
import { colors, font, space } from '@/shared/theme/tokens';
import { PermissionGate, usePairingToken, usePermissions } from '@/features/connection';
import { useStreamStore } from '@/features/streaming';

const IS_ANDROID = Platform.OS === 'android';

export default function Connection() {
  const { token, enabled, enable, disable } = usePairingToken();
  const { camera, openSettings, refresh } = usePermissions();
  const running = useStreamStore((s) => s.running);
  const port = useStreamStore((s) => s.port);
  const clients = useStreamStore((s) => s.clients);

  const qrPayload = `webcamo://pair?port=${port || 8080}${token ? `&token=${token}` : ''}`;

  return (
    <Screen title="Connection" showBack>
      <PermissionGate />

      <Card title="Pairing">
        <View style={styles.qrWrap}>
          <QrCode value={qrPayload} size={132} />
          <Text style={styles.codeLabel}>PAIRING CODE</Text>
          <Text style={styles.code}>
            {enabled ? `${token.slice(0, 3)} ${token.slice(3)}` : 'USB DIRECT'}
          </Text>
          <Text style={styles.note}>
            {enabled
              ? 'Enter this code in Webcamo Desktop Settings → Pairing Code.'
              : 'No pairing code required over USB cable. Enable one below for extra isolation.'}
          </Text>
          <View style={styles.btnRow}>
            <Button
              title={enabled ? 'Disable code' : 'Generate 6-digit code'}
              variant="ghost"
              onPress={() => void (enabled ? disable() : enable())}
            />
          </View>
        </View>
      </Card>

      <Card title={IS_ANDROID ? 'USB Debugging (ADB)' : 'USB Connection'}>
        <Text style={styles.step}>
          1. Plug your {IS_ANDROID ? 'Android phone' : 'iPhone'} into your computer with a data USB cable.
        </Text>
        <Text style={styles.step}>
          {IS_ANDROID
            ? '2. Enable Developer Options → USB Debugging and tap Allow on the prompt.'
            : '2. Unlock your iPhone and tap Trust This Computer if prompted.'}
        </Text>
        <Text style={styles.step}>
          3. Tap Start Camera and open Webcamo on your computer — it connects automatically.
        </Text>
      </Card>

      <Card title="Server">
        <Row label="State">
          <Badge label={running ? 'listening' : 'stopped'} tone={running ? 'ok' : 'neutral'} />
        </Row>
        <Row label="Transport">
          <Text style={styles.mono}>{IS_ANDROID ? 'ADB Forward' : 'USB · usbmuxd'}</Text>
        </Row>
        <Row label="Port"><Text style={styles.mono}>{port || 8080}</Text></Row>
        <Row label="Connected clients" last><Text style={styles.mono}>{clients.length}</Text></Row>
      </Card>

      <Card title="Permissions">
        <Row label="Camera" last>
          <Badge label={camera ? 'granted' : 'missing'} tone={camera ? 'ok' : 'bad'} />
        </Row>
        <Text style={styles.note}>
          {IS_ANDROID
            ? 'Camera access is the only permission required. Webcamo is camera-only.'
            : 'If the server cannot bind over USB, verify Settings → Privacy & Security → Local Network → Webcamo is enabled.'}
        </Text>
        <View style={styles.actions}>
          <Button title={IS_ANDROID ? 'Open App Settings' : 'Open iOS Settings'} variant="ghost" onPress={openSettings} />
          <Button title="Re-check" variant="ghost" onPress={() => void refresh()} />
        </View>
      </Card>
    </Screen>
  );
}

const styles = StyleSheet.create({
  qrWrap: { alignItems: 'center', paddingVertical: space.sm, gap: 6 },
  codeLabel: { ...font.micro, color: colors.textSecondary, marginTop: space.md },
  code: { ...font.mono, color: colors.accent, fontSize: 24, fontWeight: '700', letterSpacing: 3 },
  step: { ...font.body, color: colors.text, marginBottom: space.sm, lineHeight: 21 },
  note: { ...font.body, fontSize: 12.5, color: colors.textSecondary, marginTop: space.xs, lineHeight: 19, textAlign: 'center' },
  mono: { ...font.mono, color: colors.text, fontSize: 13 },
  btnRow: { marginTop: space.sm, width: '100%' },
  actions: { marginTop: space.md, gap: space.sm },
});
