import { useEffect, useState } from 'react';
import { Link } from 'expo-router';
import { Platform, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { activateKeepAwakeAsync, deactivateKeepAwake } from 'expo-keep-awake';
import {
  Activity,
  Check,
  Flashlight,
  Lock,
  QrCode as QrIcon,
  RefreshCw,
  Settings,
  Unlock,
  Usb,
  Zap,
} from 'lucide-react-native';
import { WebcamPreview } from '@/native/WebcamPreview';
import { colors, font, radius, space } from '@/shared/theme/tokens';
import { ApertureLogo, Button, QrCode, SettingsSheet } from '@/shared/ui';
import { useStreamStore } from '@/features/streaming';
import { useSettingsStore, usePowerStore, SettingsSheetContent } from '@/features/settings';
import { PermissionGate, usePairingToken, usePermissions } from '@/features/connection';
import { FocusReticle, useTapToFocus } from '@/features/camera';
import { useTelemetry } from '@/features/diagnostics';

const IS_ANDROID = Platform.OS === 'android';

function shortLensLabel(id: string, fallback: string): string {
  const real = /^([\d.]+)[x×]/.exec(fallback); // Android names the real factor
  if (real) return `${real[1]}×`;
  if (id.includes('ultrawide')) return '0.5×';
  if (id.includes('tele')) return '3×';
  if (id === 'front') return 'Front';
  if (id.includes('wide')) return '1×';
  return fallback.replace(/\s.*/, '');
}

function formatCode(token: string): string {
  if (!token) return 'USB READY';
  const clean = token.replace(/\s+/g, '');
  return clean.length === 6 ? `${clean.slice(0, 3)} ${clean.slice(3)}` : clean;
}

/**
 * Primary Webcamo Mobile screen (100% free companion app, camera-only, zero purchase UI).
 * - Standby: Obsidian Glass Connect screen (iOS native / Android Material 3 glass).
 * - Live: Full-bleed edge-to-edge camera viewfinder with floating translucent glass HUD.
 */
export default function Home() {
  const settings = useSettingsStore((s) => s.settings);
  const caps = useSettingsStore((s) => s.capabilities);
  const patch = useSettingsStore((s) => s.patch);

  const running = useStreamStore((s) => s.running);
  const busy = useStreamStore((s) => s.busy);
  const port = useStreamStore((s) => s.port);
  const start = useStreamStore((s) => s.start);
  const stop = useStreamStore((s) => s.stop);
  const clients = useStreamStore((s) => s.clients);

  const batterySaver = usePowerStore((s) => s.batterySaver);
  const keepAwake = usePowerStore((s) => s.keepAwake);
  const hydratePower = usePowerStore((s) => s.hydrate);

  const insets = useSafeAreaInsets();
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [transportTab, setTransportTab] = useState<'usb' | 'wifi'>('usb');
  const [dimAwake, setDimAwake] = useState(false);

  const { token, enabled: tokenEnabled, enable: enableToken } = usePairingToken();
  const { allGranted } = usePermissions();
  const { point, onLayout, onTouch } = useTapToFocus();
  const telemetry = useTelemetry(running);

  useEffect(() => {
    void hydratePower();
  }, [hydratePower]);

  useEffect(() => {
    if (running && keepAwake) {
      void activateKeepAwakeAsync('webcamo-live').catch(() => {});
    } else {
      void deactivateKeepAwake('webcamo-live').catch(() => {});
    }
    return () => {
      void deactivateKeepAwake('webcamo-live').catch(() => {});
    };
  }, [running, keepAwake]);

  useEffect(() => {
    if (!running) setDimAwake(false);
  }, [running]);

  const isStreaming = running && clients.length > 0;
  const activeLens = caps?.lenses.find((l) => l.id === settings?.lens);
  const resHeight = settings?.resolution.height ?? 1080;
  const fps = settings?.fps ?? 30;
  const lensText = activeLens?.label ?? '1× Wide';
  const afLocked = Boolean(settings?.focus.locked && settings?.exposure.locked);

  const handleStart = () => {
    void start(token);
  };

  const handleStop = () => {
    void stop();
  };

  const handleFlipCamera = () => {
    if (!caps || !settings || settings.lockLens) return;
    const isFront = activeLens?.position === 'front' || settings.lens === 'front';
    const target = isFront
      ? caps.lenses.find((l) => l.id === 'back-wide') ?? caps.lenses.find((l) => l.position === 'back')
      : caps.lenses.find((l) => l.position === 'front');
    if (target) void patch({ lens: target.id });
  };

  const handleToggleLock = () => {
    if (!settings) return;
    const next = !afLocked;
    void patch({
      focus: { locked: next },
      exposure: { locked: next },
      whiteBalance: { locked: next },
    });
  };

  const handleToggleTorch = () => {
    if (!settings) return;
    void patch({ torch: !settings.torch });
  };

  // ── LIVE CAMERA VIEW (matches ios-02-live & android-02-live, camera-only) ──
  if (running) {
    const batteryPct = telemetry?.battery != null ? `${Math.round(telemetry.battery * 100)}%` : '—';
    const thermalBad = telemetry?.thermalState === 'serious' || telemetry?.thermalState === 'critical';
    const rearLenses = (caps?.lenses ?? []).filter((l) => l.position === 'back');
    const lensChoices = rearLenses.length > 0 ? rearLenses : (caps?.lenses ?? []);

    return (
      <View style={styles.liveContainer}>
        {/* Full-bleed edge-to-edge camera preview with tap-to-focus */}
        <Pressable
          style={StyleSheet.absoluteFill}
          onLayout={onLayout}
          onPress={onTouch}
        >
          <WebcamPreview style={StyleSheet.absoluteFill} resizeMode="fill" />
          <FocusReticle point={point} locked={afLocked} />
        </Pressable>

        {/* Battery saver dim overlay */}
        {batterySaver && !dimAwake ? (
          <Pressable
            style={styles.batterySaverOverlay}
            onPress={() => setDimAwake(true)}
          >
            <Text style={styles.batterySaverText}>
              BATTERY SAVER · STREAMING {resHeight}p {fps}
            </Text>
            <Text style={styles.batterySaverHint}>Tap anywhere to view camera</Text>
          </Pressable>
        ) : null}

        {/* Top Floating Translucent Glass HUD */}
        <View style={[styles.liveTopBar, { top: (insets.top || space.md) + 6 }]}>
          <View style={styles.hudPill}>
            <View
              style={[
                styles.tallyDot,
                { backgroundColor: isStreaming ? colors.live : colors.warn },
              ]}
            />
            <Text style={styles.hudPrimary}>
              {isStreaming ? 'LIVE' : 'READY'}
            </Text>
            <View style={styles.hudSep} />
            <Usb size={12} color={colors.textSecondary} strokeWidth={1.8} />
            <Text style={styles.hudMono}>
              {IS_ANDROID ? 'ADB USB' : 'USB'}
            </Text>
            <View style={styles.hudSep} />
            <Text style={styles.hudMono}>
              {resHeight}p {fps}
            </Text>
          </View>

          <View style={styles.hudPill}>
            {thermalBad ? <View style={[styles.tallyDot, { backgroundColor: colors.warn }]} /> : null}
            <Text style={styles.hudMono}>
              {telemetry ? `${telemetry.fps.toFixed(0)} fps` : `${fps} fps`} · {batteryPct}
            </Text>
          </View>
        </View>

        {/* Right-edge Glass Tool Capsule (Camera-only: Torch, Flip, Lock AF/AE, Diagnostics) */}
        <View style={styles.rightToolDock}>
          <Pressable
            style={[styles.toolBtn, settings?.torch && styles.toolBtnActive]}
            onPress={handleToggleTorch}
            accessibilityLabel="Toggle torch"
          >
            {IS_ANDROID ? (
              <Flashlight
                size={20}
                color={settings?.torch ? colors.accent : colors.text}
                strokeWidth={1.7}
              />
            ) : (
              <Zap
                size={20}
                color={settings?.torch ? colors.accent : colors.text}
                strokeWidth={1.7}
              />
            )}
          </Pressable>

          {!settings?.lockLens ? (
            <Pressable
              style={styles.toolBtn}
              onPress={handleFlipCamera}
              accessibilityLabel="Flip camera"
            >
              <RefreshCw size={20} color={colors.text} strokeWidth={1.7} />
            </Pressable>
          ) : null}

          <Pressable
            style={[styles.toolBtn, afLocked && styles.toolBtnActive]}
            onPress={handleToggleLock}
            accessibilityLabel="Lock focus and exposure"
          >
            {afLocked ? (
              <Lock size={20} color={colors.accent} strokeWidth={1.8} />
            ) : (
              <Unlock size={20} color={colors.text} strokeWidth={1.7} />
            )}
          </Pressable>

          <Link href="/diagnostics" asChild>
            <Pressable style={styles.toolBtn} accessibilityLabel="Diagnostics">
              <Activity size={19} color={colors.textSecondary} strokeWidth={1.7} />
            </Pressable>
          </Link>
        </View>

        {/* Bottom Controls: Lens Selector + Stop Shutter + Settings */}
        <View style={[styles.liveBottomArea, { bottom: (insets.bottom || space.lg) + 8 }]}>
          {!settings?.lockLens && lensChoices.length > 0 ? (
            <View style={styles.lensBar}>
              {lensChoices.map((l) => {
                const active = settings?.lens === l.id;
                return (
                  <Pressable
                    key={l.id}
                    style={[styles.lensChip, active && styles.lensChipActive]}
                    onPress={() => void patch({ lens: l.id })}
                  >
                    <Text style={[styles.lensChipText, active && styles.lensChipTextActive]}>
                      {shortLensLabel(l.id, l.label)}
                    </Text>
                  </Pressable>
                );
              })}
            </View>
          ) : null}

          <View style={styles.shutterRow}>
            <Link href="/connection" asChild>
              <Pressable style={styles.glassCircleBtn} accessibilityLabel="Connection info">
                <QrIcon size={20} color={colors.text} strokeWidth={1.7} />
              </Pressable>
            </Link>

            <Pressable
              style={({ pressed }) => [styles.stopOuter, pressed && { transform: [{ scale: 0.94 }] }]}
              onPress={handleStop}
              disabled={busy}
              accessibilityLabel="Stop camera"
            >
              <View style={styles.stopInner} />
            </Pressable>

            <Pressable
              style={styles.glassCircleBtn}
              onPress={() => setSettingsOpen(true)}
              accessibilityLabel="Open settings"
            >
              <Settings size={21} color={colors.text} strokeWidth={1.7} />
            </Pressable>
          </View>
        </View>

        <SettingsSheet visible={settingsOpen} onClose={() => setSettingsOpen(false)}>
          <SettingsSheetContent onNavigate={() => setSettingsOpen(false)} />
        </SettingsSheet>
      </View>
    );
  }

  // ── CONNECT / HOME SCREEN (matches ios-01-connect & android-01-connect) ────
  const qrPayload = `webcamo://pair?port=${port || 8080}${token ? `&token=${token}` : ''}`;

  return (
    <View style={[styles.connectContainer, { paddingTop: insets.top || space.md }]}>
      {/* Top App Bar */}
      <View style={styles.topHeader}>
        <View style={styles.brandRow}>
          <ApertureLogo size={24} color={colors.text} />
          <Text style={styles.brandTitle}>Webcamo</Text>
        </View>
        <Pressable
          style={styles.headerGearBtn}
          onPress={() => setSettingsOpen(true)}
          accessibilityLabel="Open settings"
        >
          <Settings size={20} color={colors.textSecondary} strokeWidth={1.7} />
        </Pressable>
      </View>

      <ScrollView
        contentContainerStyle={[
          styles.connectBody,
          { paddingBottom: (insets.bottom || space.lg) + 12 },
        ]}
        showsVerticalScrollIndicator={false}
      >
        <PermissionGate />

        {/* Platform-Native Transport Header */}
        {IS_ANDROID ? (
          <>
            {/* Material 3 Segmented Transport Bar */}
            <View style={styles.m3Segment}>
              <Pressable
                style={[styles.m3SegBtn, transportTab === 'usb' && styles.m3SegBtnActive]}
                onPress={() => setTransportTab('usb')}
              >
                {transportTab === 'usb' ? (
                  <Check size={15} color={colors.accent} strokeWidth={2.2} />
                ) : null}
                <Text style={[styles.m3SegText, transportTab === 'usb' && styles.m3SegTextActive]}>
                  USB (ADB)
                </Text>
              </Pressable>
              <Pressable
                style={[styles.m3SegBtn, transportTab === 'wifi' && styles.m3SegBtnActive]}
                onPress={() => setTransportTab('wifi')}
              >
                <Text style={[styles.m3SegText, transportTab === 'wifi' && styles.m3SegTextActive]}>
                  Wi-Fi
                </Text>
              </Pressable>
            </View>

            {/* Android ADB Readiness Card */}
            <View style={styles.statusGlassCard}>
              <View style={styles.specularLine} />
              <View style={styles.statusHeaderRow}>
                <View style={[styles.statusDot, { backgroundColor: allGranted ? colors.ok : colors.warn }]} />
                <View style={{ flex: 1 }}>
                  <Text style={styles.statusTitle}>
                    {transportTab === 'usb' ? 'USB Debugging Ready' : 'Wi-Fi Pairing'}
                  </Text>
                  <Text style={styles.statusSub}>
                    {transportTab === 'usb'
                      ? 'ADB Forward · Plug in USB cable and start camera'
                      : 'USB cable is recommended for lowest latency'}
                  </Text>
                </View>
              </View>
            </View>
          </>
        ) : (
          /* iOS Native Liquid Glass Connection Card */
          <View style={styles.statusGlassCard}>
            <View style={styles.specularLine} />
            <View style={styles.iosStatusRow}>
              <View style={styles.statusHeaderRow}>
                <View style={[styles.statusDot, { backgroundColor: allGranted ? colors.ok : colors.warn }]} />
                <View>
                  <Text style={styles.statusTitle}>
                    {transportTab === 'usb' ? 'USB Ready' : 'Wi-Fi Mode'}
                  </Text>
                  <Text style={styles.statusSub}>
                    {transportTab === 'usb' ? 'usbmuxd · Cable direct' : 'USB recommended'}
                  </Text>
                </View>
              </View>

              <View style={styles.iosMiniSeg}>
                <Pressable
                  style={[styles.iosMiniBtn, transportTab === 'usb' && styles.iosMiniBtnActive]}
                  onPress={() => setTransportTab('usb')}
                >
                  <Text style={[styles.iosMiniText, transportTab === 'usb' && styles.iosMiniTextActive]}>
                    USB
                  </Text>
                </Pressable>
                <Pressable
                  style={[styles.iosMiniBtn, transportTab === 'wifi' && styles.iosMiniBtnActive]}
                  onPress={() => setTransportTab('wifi')}
                >
                  <Text style={[styles.iosMiniText, transportTab === 'wifi' && styles.iosMiniTextActive]}>
                    Wi-Fi
                  </Text>
                </Pressable>
              </View>
            </View>
          </View>
        )}

        {/* Center Glass Pairing Card (QR + 6-digit Code) */}
        <View style={styles.pairingCard}>
          <View style={styles.specularLine} />
          <QrCode value={qrPayload} size={146} />
          <Text style={styles.pairingLabel}>PAIRING CODE</Text>
          <Pressable
            onPress={() => {
              if (!tokenEnabled) void enableToken();
            }}
          >
            <Text style={styles.pairingCode}>{formatCode(token)}</Text>
          </Pressable>
          <Text style={styles.pairingHint}>
            {tokenEnabled
              ? 'Enter this code in Webcamo Desktop to pair'
              : 'Open Webcamo on your computer to connect over USB'}
          </Text>
        </View>

        {/* Stream Format Summary (Camera-only — NO mic badge) */}
        {IS_ANDROID ? (
          <View style={styles.androidChipsRow}>
            <View style={styles.summaryChip}><Text style={styles.summaryChipText}>{lensText}</Text></View>
            <View style={styles.summaryChip}><Text style={styles.summaryChipText}>{resHeight}p {fps}</Text></View>
            <View style={styles.summaryChip}><Text style={styles.summaryChipText}>Camera Only</Text></View>
          </View>
        ) : (
          <View style={styles.iosSummaryPill}>
            <Text style={styles.iosSummaryText}>
              {lensText} · {resHeight}p · {fps} fps
            </Text>
          </View>
        )}

        {/* Single Optical Amber Primary Action Button */}
        <View style={styles.startWrap}>
          <Button
            title="Start Camera"
            variant="primary"
            disabled={!allGranted || busy}
            loading={busy}
            onPress={handleStart}
          />
        </View>
      </ScrollView>

      <SettingsSheet visible={settingsOpen} onClose={() => setSettingsOpen(false)}>
        <SettingsSheetContent onNavigate={() => setSettingsOpen(false)} />
      </SettingsSheet>
    </View>
  );
}

const styles = StyleSheet.create({
  // ── Connect Screen ──
  connectContainer: {
    flex: 1,
    backgroundColor: colors.bg,
  },
  topHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: space.lg,
    paddingVertical: space.md,
  },
  brandRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  brandTitle: {
    ...font.h1,
    color: colors.text,
  },
  headerGearBtn: {
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: colors.glassSurface,
    borderWidth: 1,
    borderColor: colors.stroke,
    alignItems: 'center',
    justifyContent: 'center',
  },
  connectBody: {
    paddingHorizontal: space.lg,
    paddingTop: space.sm,
    gap: space.lg,
    flexGrow: 1,
  },
  specularLine: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    height: 1,
    backgroundColor: colors.specular,
  },
  statusGlassCard: {
    backgroundColor: colors.glassSurface,
    borderRadius: IS_ANDROID ? 14 : radius.lg,
    borderWidth: 1,
    borderColor: colors.stroke,
    paddingHorizontal: space.lg,
    paddingVertical: 14,
    overflow: 'hidden',
  },
  iosStatusRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: space.sm,
  },
  statusHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  statusDot: {
    width: 9,
    height: 9,
    borderRadius: 5,
  },
  statusTitle: {
    fontSize: 15,
    fontWeight: '600',
    color: colors.text,
  },
  statusSub: {
    fontSize: 12,
    color: colors.textSecondary,
    marginTop: 2,
  },
  iosMiniSeg: {
    flexDirection: 'row',
    backgroundColor: colors.glassInput,
    borderRadius: radius.pill,
    padding: 3,
    borderWidth: 1,
    borderColor: colors.stroke,
  },
  iosMiniBtn: {
    paddingHorizontal: 12,
    paddingVertical: 5,
    borderRadius: radius.pill,
  },
  iosMiniBtnActive: {
    backgroundColor: colors.glassElevated,
  },
  iosMiniText: {
    fontSize: 12,
    fontWeight: '500',
    color: colors.textSecondary,
  },
  iosMiniTextActive: {
    color: colors.text,
    fontWeight: '600',
  },
  m3Segment: {
    flexDirection: 'row',
    backgroundColor: colors.glassSurface,
    borderRadius: radius.pill,
    borderWidth: 1,
    borderColor: colors.stroke,
    padding: 4,
  },
  m3SegBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    height: 38,
    borderRadius: radius.pill,
  },
  m3SegBtnActive: {
    backgroundColor: colors.accentSubtle,
    borderWidth: 1,
    borderColor: colors.accentStroke,
  },
  m3SegText: {
    fontSize: 13,
    fontWeight: '500',
    color: colors.textSecondary,
  },
  m3SegTextActive: {
    color: colors.text,
    fontWeight: '600',
  },
  pairingCard: {
    backgroundColor: colors.glassSurface,
    borderRadius: radius.xl,
    borderWidth: 1,
    borderColor: colors.strokeStrong,
    paddingVertical: 26,
    paddingHorizontal: space.lg,
    alignItems: 'center',
    overflow: 'hidden',
  },
  pairingLabel: {
    ...font.micro,
    color: colors.textSecondary,
    marginTop: 18,
  },
  pairingCode: {
    ...font.mono,
    fontSize: 30,
    lineHeight: 36,
    fontWeight: '700',
    color: colors.text,
    letterSpacing: 3,
    marginTop: 6,
  },
  pairingHint: {
    fontSize: 12.5,
    color: colors.textSecondary,
    textAlign: 'center',
    marginTop: 8,
  },
  iosSummaryPill: {
    alignSelf: 'center',
    backgroundColor: colors.glassSurface,
    borderRadius: radius.pill,
    borderWidth: 1,
    borderColor: colors.stroke,
    paddingVertical: 8,
    paddingHorizontal: 18,
  },
  iosSummaryText: {
    ...font.mono,
    fontSize: 12,
    color: colors.textSecondary,
  },
  androidChipsRow: {
    flexDirection: 'row',
    justifyContent: 'center',
    gap: space.sm,
    flexWrap: 'wrap',
  },
  summaryChip: {
    backgroundColor: colors.glassSurface,
    borderRadius: radius.pill,
    borderWidth: 1,
    borderColor: colors.stroke,
    paddingVertical: 7,
    paddingHorizontal: 14,
  },
  summaryChipText: {
    ...font.mono,
    fontSize: 12,
    color: colors.text,
  },
  startWrap: {
    marginTop: 'auto',
    paddingTop: space.sm,
  },

  // ── Live Camera Screen ──
  liveContainer: {
    flex: 1,
    backgroundColor: colors.stage,
  },
  batterySaverOverlay: {
    position: 'absolute',
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    backgroundColor: 'rgba(9, 10, 13, 0.90)',
    zIndex: 5,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
  },
  batterySaverText: {
    ...font.mono,
    color: colors.accent,
    fontSize: 12,
    fontWeight: '600',
    letterSpacing: 1,
  },
  batterySaverHint: {
    fontSize: 12,
    color: colors.textSecondary,
  },
  liveTopBar: {
    position: 'absolute',
    left: space.md,
    right: space.md,
    zIndex: 10,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: space.sm,
  },
  hudPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
    backgroundColor: colors.glassHud,
    borderRadius: radius.pill,
    borderWidth: 1,
    borderColor: colors.strokeStrong,
    paddingVertical: 7,
    paddingHorizontal: 12,
  },
  tallyDot: {
    width: 7,
    height: 7,
    borderRadius: 4,
  },
  hudPrimary: {
    ...font.mono,
    fontSize: 11.5,
    fontWeight: '700',
    color: colors.text,
    letterSpacing: 0.6,
  },
  hudMono: {
    ...font.mono,
    fontSize: 11.5,
    color: colors.text,
  },
  hudSep: {
    width: 1,
    height: 11,
    backgroundColor: colors.strokeStrong,
  },
  rightToolDock: {
    position: 'absolute',
    right: space.md,
    top: '34%',
    zIndex: 10,
    backgroundColor: colors.glassHud,
    borderRadius: radius.pill,
    borderWidth: 1,
    borderColor: colors.strokeStrong,
    padding: 6,
    gap: 8,
    alignItems: 'center',
  },
  toolBtn: {
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: 'rgba(255, 255, 255, 0.06)',
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
    borderColor: 'transparent',
  },
  toolBtnActive: {
    backgroundColor: colors.accentSubtle,
    borderColor: colors.accent,
  },
  liveBottomArea: {
    position: 'absolute',
    left: space.lg,
    right: space.lg,
    zIndex: 10,
    alignItems: 'center',
    gap: 18,
  },
  lensBar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: colors.glassHud,
    borderRadius: radius.pill,
    borderWidth: 1,
    borderColor: colors.strokeStrong,
    padding: 4,
  },
  lensChip: {
    paddingVertical: 6,
    paddingHorizontal: 12,
    borderRadius: radius.pill,
    minWidth: 40,
    alignItems: 'center',
  },
  lensChipActive: {
    backgroundColor: colors.accent,
  },
  lensChipText: {
    ...font.mono,
    fontSize: 12,
    fontWeight: '600',
    color: colors.textSecondary,
  },
  lensChipTextActive: {
    color: colors.onAccent,
  },
  shutterRow: {
    width: '100%',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: space.md,
  },
  glassCircleBtn: {
    width: 48,
    height: 48,
    borderRadius: IS_ANDROID ? 14 : 24,
    backgroundColor: colors.glassHud,
    borderWidth: 1,
    borderColor: colors.strokeStrong,
    alignItems: 'center',
    justifyContent: 'center',
  },
  stopOuter: {
    width: 68,
    height: 68,
    borderRadius: 34,
    backgroundColor: 'rgba(255, 69, 58, 0.88)',
    borderWidth: 2,
    borderColor: 'rgba(255, 255, 255, 0.36)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  stopInner: {
    width: 22,
    height: 22,
    borderRadius: 5,
    backgroundColor: '#FFFFFF',
  },
});
