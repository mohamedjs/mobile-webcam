import { StyleSheet, Text, View } from 'react-native';
import { colors, font, radius, space } from '../theme/tokens';

export type BadgeTone = 'neutral' | 'ok' | 'warn' | 'bad' | 'amber';

const TONE: Record<BadgeTone, { bg: string; fg: string; border: string }> = {
  neutral: { bg: colors.glassInput, fg: colors.textSecondary, border: colors.stroke },
  ok: { bg: colors.okSubtle, fg: colors.ok, border: 'rgba(50, 215, 75, 0.30)' },
  warn: { bg: colors.warnSubtle, fg: colors.warn, border: 'rgba(255, 159, 10, 0.32)' },
  bad: { bg: colors.badSubtle, fg: colors.bad, border: 'rgba(255, 69, 58, 0.32)' },
  amber: { bg: colors.accentSubtle, fg: colors.accent, border: colors.accentStroke },
};

export function Badge({ label, tone = 'neutral' }: { label: string; tone?: BadgeTone }) {
  const t = TONE[tone];
  return (
    <View style={[styles.badge, { backgroundColor: t.bg, borderColor: t.border }]}>
      <Text style={[styles.text, { color: t.fg }]}>{label}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  badge: {
    paddingVertical: 4,
    paddingHorizontal: space.md - 2,
    borderRadius: radius.pill,
    borderWidth: 1,
    alignSelf: 'flex-start',
  },
  text: {
    ...font.mono,
    fontSize: 11,
    fontWeight: '600',
  },
});
