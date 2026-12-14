import { StyleSheet, Text, View } from 'react-native';
import { colors, font, space } from '../theme/tokens';

export function Row({
  label,
  hint,
  icon,
  children,
  last = false,
}: {
  label: string;
  hint?: string;
  icon?: React.ReactNode;
  children?: React.ReactNode;
  last?: boolean;
}) {
  return (
    <View style={[styles.row, last && styles.last]}>
      <View style={styles.left}>
        {icon ? <View style={styles.iconWrap}>{icon}</View> : null}
        <View style={styles.labels}>
          <Text style={styles.label}>{label}</Text>
          {hint ? <Text style={styles.hint}>{hint}</Text> : null}
        </View>
      </View>
      <View style={styles.control}>{children}</View>
    </View>
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: 13,
    gap: space.md,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.stroke,
  },
  last: { borderBottomWidth: 0 },
  left: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.md,
    flex: 1,
    minWidth: 100,
  },
  iconWrap: {
    width: 24,
    alignItems: 'center',
    justifyContent: 'center',
  },
  labels: { flex: 1, gap: 2 },
  label: { ...font.body, color: colors.text, fontWeight: '500' },
  hint: { fontSize: 12, color: colors.textSecondary, lineHeight: 16 },
  control: { flexDirection: 'row', alignItems: 'center', justifyContent: 'flex-end', gap: space.sm, flexShrink: 1 },
});
