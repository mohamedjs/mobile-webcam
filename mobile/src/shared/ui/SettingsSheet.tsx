import { useCallback } from 'react';
import {
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { ArrowLeft, ChevronLeft, X } from 'lucide-react-native';
import { colors, font, radius, space } from '../theme/tokens';

const IS_ANDROID = Platform.OS === 'android';

/**
 * Obsidian Glass bottom sheet holding all camera settings over the live preview.
 * Adapts header and section treatment to iOS (inset glass groups) vs Android (Material 3 + glass skin).
 */
export function SettingsSheet({
  visible,
  onClose,
  title = 'Settings',
  children,
}: {
  visible: boolean;
  onClose: () => void;
  title?: string;
  children: React.ReactNode;
}) {
  const insets = useSafeAreaInsets();
  const close = useCallback(() => onClose(), [onClose]);

  return (
    <Modal
      visible={visible}
      animationType="slide"
      transparent
      presentationStyle="overFullScreen"
      onRequestClose={close}
    >
      <View style={styles.backdrop}>
        <Pressable style={styles.dismissArea} onPress={close} />

        <View style={[styles.sheet, { paddingBottom: insets.bottom || space.lg }]}>
          <View pointerEvents="none" style={styles.specular} />
          <View style={styles.grabber} />

          {IS_ANDROID ? (
            <View style={styles.androidHeader}>
              <Pressable
                onPress={close}
                style={styles.headerBtn}
                hitSlop={12}
                accessibilityLabel="Close settings"
              >
                <ArrowLeft size={22} color={colors.text} strokeWidth={1.8} />
              </Pressable>
              <Text style={styles.androidTitle}>{title}</Text>
            </View>
          ) : (
            <View style={styles.iosHeader}>
              <Pressable
                onPress={close}
                style={styles.iosBackBtn}
                hitSlop={12}
                accessibilityLabel="Back"
              >
                <ChevronLeft size={20} color={colors.textSecondary} strokeWidth={1.8} />
                <Text style={styles.iosBackText}>Back</Text>
              </Pressable>
              <Text style={styles.iosTitle}>{title}</Text>
              <Pressable
                onPress={close}
                style={styles.headerBtn}
                hitSlop={12}
                accessibilityLabel="Close settings"
              >
                <X size={18} color={colors.textSecondary} strokeWidth={1.8} />
              </Pressable>
            </View>
          )}

          <ScrollView
            style={styles.scroll}
            contentContainerStyle={styles.scrollContent}
            showsVerticalScrollIndicator={false}
            keyboardShouldPersistTaps="handled"
          >
            {children}
          </ScrollView>
        </View>
      </View>
    </Modal>
  );
}

export function SheetSection({
  title,
  children,
}: {
  title: string;
  children: React.ReactNode;
}) {
  return (
    <View style={styles.section}>
      <Text style={[styles.sectionTitle, IS_ANDROID && styles.sectionTitleAndroid]}>
        {title}
      </Text>
      <View style={styles.sectionBody}>
        <View pointerEvents="none" style={styles.sectionSpecular} />
        {children}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    justifyContent: 'flex-end',
    backgroundColor: 'rgba(9, 10, 13, 0.58)',
  },
  dismissArea: { flex: 1, minHeight: space.xl },
  sheet: {
    maxHeight: '86%',
    backgroundColor: colors.glassSheet,
    borderTopLeftRadius: IS_ANDROID ? 24 : 22,
    borderTopRightRadius: IS_ANDROID ? 24 : 22,
    borderTopWidth: 1,
    borderLeftWidth: 1,
    borderRightWidth: 1,
    borderColor: colors.strokeStrong,
    paddingHorizontal: space.lg,
    paddingTop: space.sm,
    overflow: 'hidden',
  },
  specular: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    height: 1,
    backgroundColor: colors.specular,
  },
  grabber: {
    alignSelf: 'center',
    width: IS_ANDROID ? 32 : 36,
    height: 4,
    borderRadius: 2,
    backgroundColor: 'rgba(255, 255, 255, 0.24)',
    marginBottom: space.sm,
  },
  iosHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: space.sm,
    marginBottom: space.xs,
  },
  iosBackBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 2,
    minWidth: 64,
  },
  iosBackText: {
    fontSize: 15,
    color: colors.textSecondary,
    fontWeight: '400',
  },
  iosTitle: {
    color: colors.text,
    fontSize: 17,
    fontWeight: '600',
    letterSpacing: -0.2,
  },
  androidHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.md,
    height: 52,
    marginBottom: space.xs,
  },
  androidTitle: {
    color: colors.text,
    fontSize: 20,
    fontWeight: '500',
  },
  headerBtn: {
    width: 34,
    height: 34,
    borderRadius: 17,
    alignItems: 'center',
    justifyContent: 'center',
  },
  scroll: { flexGrow: 0 },
  scrollContent: { paddingBottom: space.xl, gap: space.lg },
  section: { gap: 6 },
  sectionTitle: {
    ...font.micro,
    color: colors.muted,
    marginLeft: space.xs,
    textTransform: 'uppercase',
  },
  sectionTitleAndroid: {
    color: colors.accent,
  },
  sectionBody: {
    backgroundColor: colors.glassSurface,
    borderRadius: IS_ANDROID ? 14 : radius.lg,
    borderWidth: 1,
    borderColor: colors.stroke,
    paddingHorizontal: space.lg,
    paddingVertical: 2,
    overflow: 'hidden',
  },
  sectionSpecular: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    height: 1,
    backgroundColor: colors.specular,
  },
});
