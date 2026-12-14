import { useEffect } from 'react';
import { Platform, Pressable, StyleSheet, Text, View } from 'react-native';
import { useRouter } from 'expo-router';
import {
  Activity,
  Aperture,
  BatteryCharging,
  ChevronRight,
  Gauge,
  Info,
  Lock,
  Smartphone,
  Sparkles,
  Usb,
  Video,
} from 'lucide-react-native';
import { Row, Toggle, Pill, SheetSection } from '@/shared/ui';
import { colors, font, space } from '@/shared/theme/tokens';
import { useSettingsStore } from '../store/settingsStore';
import { usePowerStore } from '../store/powerStore';
import { ResolutionPicker } from './ResolutionPicker';
import { FpsPicker } from './FpsPicker';
import { BitratePicker } from './BitratePicker';
import { RestartWarning } from './RestartWarning';
import { ExposureControls, LensSelector, TorchButton, ZoomSlider } from '@/features/camera';
import { CinematicPanel } from '@/features/cinematic';

const ROTATIONS = [0, 90, 180, 270] as const;
const IS_ANDROID = Platform.OS === 'android';

/**
 * Unified camera-only Settings matching ios-03-settings & android-03-settings.
 * Strictly zero purchase UI, zero pricing, zero external checkout links.
 */
export function SettingsSheetContent({ onNavigate }: { onNavigate?: () => void }) {
  const router = useRouter();
  const settings = useSettingsStore((s) => s.settings);
  const caps = useSettingsStore((s) => s.capabilities);
  const patch = useSettingsStore((s) => s.patch);

  const batterySaver = usePowerStore((s) => s.batterySaver);
  const keepAwake = usePowerStore((s) => s.keepAwake);
  const setBatterySaver = usePowerStore((s) => s.setBatterySaver);
  const setKeepAwake = usePowerStore((s) => s.setKeepAwake);
  const hydratePower = usePowerStore((s) => s.hydrate);

  useEffect(() => {
    void hydratePower();
  }, [hydratePower]);

  if (!settings || !caps) {
    return <Text style={styles.empty}>Connecting to the camera…</Text>;
  }

  const icon = (node: React.ReactNode) => (IS_ANDROID ? node : undefined);

  const go = (path: '/connection' | '/diagnostics' | '/settings/advanced') => {
    onNavigate?.();
    router.push(path);
  };

  return (
    <>
      <SheetSection title="Video">
        <Row
          label="Resolution"
          hint={`${settings.resolution.width}×${settings.resolution.height} · restarts stream`}
          icon={icon(<Video size={18} color={colors.textSecondary} strokeWidth={1.7} />)}
        >
          <ResolutionPicker />
        </Row>
        <Row
          label="Frame rate"
          hint={`${settings.fps} fps · restarts stream`}
          icon={icon(<Gauge size={18} color={colors.textSecondary} strokeWidth={1.7} />)}
        >
          <FpsPicker />
        </Row>
        {!settings.lockLens ? (
          <Row
            label={IS_ANDROID ? 'Camera lens' : 'Default lens'}
            icon={icon(<Aperture size={18} color={colors.textSecondary} strokeWidth={1.7} />)}
          >
            <LensSelector />
          </Row>
        ) : null}
        <Row
          label="Stabilization"
          icon={icon(<Sparkles size={18} color={colors.textSecondary} strokeWidth={1.7} />)}
        >
          <View style={styles.pills}>
            {caps.stabilization.map((s) => (
              <Pill
                key={s}
                label={s}
                active={settings.stabilization === s}
                onPress={() => void patch({ stabilization: s })}
              />
            ))}
          </View>
        </Row>
        <Row label="Bitrate" hint="applies live" last>
          <BitratePicker />
        </Row>
        <RestartWarning />
      </SheetSection>

      <SheetSection title={IS_ANDROID ? 'Battery & Display' : 'Power & Stream'}>
        <Row
          label="Battery saver"
          hint="Dim preview while streaming"
          icon={icon(<BatteryCharging size={18} color={colors.textSecondary} strokeWidth={1.7} />)}
        >
          <Toggle value={batterySaver} onChange={setBatterySaver} />
        </Row>
        <Row
          label="Keep screen awake"
          hint="Prevent auto-lock during calls"
          icon={icon(<Smartphone size={18} color={colors.textSecondary} strokeWidth={1.7} />)}
        >
          <Toggle value={keepAwake} onChange={setKeepAwake} />
        </Row>
        <Row
          label="Lock lens in call"
          hint="Hides lens switcher while streaming"
          icon={icon(<Lock size={18} color={colors.textSecondary} strokeWidth={1.7} />)}
          last
        >
          <Toggle value={settings.lockLens} onChange={(lockLens) => void patch({ lockLens })} />
        </Row>
      </SheetSection>

      <SheetSection title="Optics & Framing">
        <Row label="Zoom"><ZoomSlider /></Row>
        <Row label="Mirror">
          <Toggle value={settings.mirror} onChange={(mirror) => void patch({ mirror })} />
        </Row>
        <Row label="Rotation" hint="restarts stream">
          <View style={styles.pills}>
            {ROTATIONS.map((r) => (
              <Pill
                key={r}
                label={`${r}°`}
                active={settings.rotation === r}
                onPress={() => void patch({ rotation: r })}
              />
            ))}
          </View>
        </Row>
        <Row label="HDR">
          <Toggle
            value={settings.hdr}
            disabled={!caps.hdr}
            onChange={(hdr) => void patch({ hdr })}
          />
        </Row>
        <Row label="Torch" last><TorchButton /></Row>
      </SheetSection>

      <SheetSection title="Portrait Blur & Focus">
        <CinematicPanel />
        <View style={styles.spacer} />
        <ExposureControls />
      </SheetSection>

      <SheetSection title="About">
        <Row
          label={IS_ANDROID ? 'USB transport' : 'Transport'}
          icon={icon(<Usb size={18} color={colors.textSecondary} strokeWidth={1.7} />)}
        >
          <Text style={styles.metaValue}>{IS_ANDROID ? 'ADB Forward' : 'USB · usbmuxd'}</Text>
        </Row>
        <Row
          label="Version"
          icon={icon(<Info size={18} color={colors.textSecondary} strokeWidth={1.7} />)}
        >
          <Text style={styles.metaValue}>1.0.0</Text>
        </Row>
        <Pressable onPress={() => go('/connection')}>
          <Row
            label="Connection & pairing"
            icon={icon(<Usb size={18} color={colors.textSecondary} strokeWidth={1.7} />)}
          >
            <ChevronRight size={18} color={colors.muted} />
          </Row>
        </Pressable>
        <Pressable onPress={() => go('/diagnostics')}>
          <Row
            label={IS_ANDROID ? 'Connection diagnostics' : 'Diagnostics'}
            icon={icon(<Activity size={18} color={colors.textSecondary} strokeWidth={1.7} />)}
            last
          >
            <ChevronRight size={18} color={colors.muted} />
          </Row>
        </Pressable>
      </SheetSection>
    </>
  );
}

const styles = StyleSheet.create({
  pills: { flexDirection: 'row', gap: space.sm, flexWrap: 'wrap' },
  empty: { ...font.body, color: colors.textSecondary, padding: space.xl, textAlign: 'center' },
  metaValue: { ...font.mono, color: colors.textSecondary, fontSize: 13 },
  spacer: { height: space.sm },
});
