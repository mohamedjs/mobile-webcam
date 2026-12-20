import { Pressable, StyleSheet, Text } from 'react-native';
import { colors, font, radius, space } from '../theme/tokens';

export function Pill({
  label,
  active = false,
  onPress,
  disabled = false,
}: {
  label: string;
  active?: boolean;
  onPress: () => void;
  disabled?: boolean;
}) {
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled}
      style={({ pressed }) => [
        styles.pill,
        active && styles.active,
        disabled && styles.disabled,
        pressed && !disabled && { opacity: 0.8 },
      ]}
    >
      <Text style={[styles.text, active && styles.activeText]}>{label}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  pill: {
    paddingVertical: 7,
    paddingHorizontal: space.md + 2,
    borderRadius: radius.pill,
    backgroundColor: colors.glassInput,
    borderWidth: 1,
    borderColor: colors.stroke,
  },
  active: {
    backgroundColor: colors.accent,
    borderColor: colors.accent,
  },
  disabled: { opacity: 0.4 },
  text: {
    ...font.label,
    fontSize: 12,
    color: colors.textSecondary,
  },
  activeText: {
    color: colors.onAccent,
    fontWeight: '600',
  },
});
