import { Platform, Switch } from 'react-native';
import { colors } from '../theme/tokens';

export function Toggle({
  value,
  onChange,
  disabled = false,
}: {
  value: boolean;
  onChange: (v: boolean) => void;
  disabled?: boolean;
}) {
  return (
    <Switch
      value={value}
      onValueChange={onChange}
      disabled={disabled}
      trackColor={{
        false: 'rgba(255, 255, 255, 0.16)',
        true: colors.accent,
      }}
      thumbColor={Platform.OS === 'android' ? '#FFFFFF' : '#FFFFFF'}
      ios_backgroundColor="rgba(255, 255, 255, 0.16)"
    />
  );
}
