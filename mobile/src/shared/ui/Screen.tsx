import { Platform, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useRouter } from 'expo-router';
import { ArrowLeft, ChevronLeft } from 'lucide-react-native';
import { colors, space } from '../theme/tokens';

const IS_ANDROID = Platform.OS === 'android';

export function Screen({
  title,
  showBack = false,
  rightAction,
  children,
  scroll = true,
}: {
  title?: string;
  showBack?: boolean;
  rightAction?: React.ReactNode;
  children: React.ReactNode;
  scroll?: boolean;
}) {
  const router = useRouter();
  const Body = scroll ? ScrollView : View;

  return (
    <SafeAreaView style={styles.safe} edges={['top', 'bottom']}>
      {title ? (
        IS_ANDROID ? (
          <View style={styles.androidBar}>
            {showBack ? (
              <Pressable onPress={() => router.back()} style={styles.iconBtn} hitSlop={12}>
                <ArrowLeft size={22} color={colors.text} strokeWidth={1.8} />
              </Pressable>
            ) : null}
            <Text style={styles.androidTitle}>{title}</Text>
            <View style={styles.rightWrap}>{rightAction}</View>
          </View>
        ) : (
          <View style={styles.iosBar}>
            <View style={styles.sideSlot}>
              {showBack ? (
                <Pressable onPress={() => router.back()} style={styles.iosBack} hitSlop={12}>
                  <ChevronLeft size={20} color={colors.textSecondary} strokeWidth={1.8} />
                  <Text style={styles.iosBackText}>Back</Text>
                </Pressable>
              ) : null}
            </View>
            <Text style={styles.iosTitle}>{title}</Text>
            <View style={[styles.sideSlot, styles.sideRight]}>{rightAction}</View>
          </View>
        )
      ) : null}
      <Body contentContainerStyle={scroll ? styles.content : undefined} style={styles.flex}>
        {children}
      </Body>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: colors.bg },
  flex: { flex: 1 },
  content: { padding: space.lg, gap: space.lg, paddingBottom: space.xxl },
  iosBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    height: 48,
    paddingHorizontal: space.lg,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.stroke,
  },
  iosBack: { flexDirection: 'row', alignItems: 'center', gap: 2 },
  iosBackText: { fontSize: 15, color: colors.textSecondary },
  iosTitle: { fontSize: 17, fontWeight: '600', color: colors.text, letterSpacing: -0.2 },
  sideSlot: { minWidth: 68, justifyContent: 'center' },
  sideRight: { alignItems: 'flex-end' },
  androidBar: {
    flexDirection: 'row',
    alignItems: 'center',
    height: 60,
    paddingHorizontal: space.lg,
    gap: space.md,
  },
  androidTitle: { fontSize: 20, fontWeight: '500', color: colors.text, flex: 1 },
  iconBtn: { width: 36, height: 36, justifyContent: 'center', alignItems: 'center' },
  rightWrap: { marginLeft: 'auto' },
});
