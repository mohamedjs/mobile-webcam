import Svg, { Circle, Line } from 'react-native-svg';
import { colors } from '../theme/tokens';

/** Geometric 1.5px optical aperture mark matching the Webcamo glass design system. */
export function ApertureLogo({ size = 24, color = colors.text }: { size?: number; color?: string }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
      <Circle cx="12" cy="12" r="9.5" stroke={color} strokeWidth={1.7} />
      <Circle cx="12" cy="12" r="3.2" stroke={color} strokeWidth={1.6} />
      <Line x1="12" y1="2.8" x2="12" y2="6.2" stroke={color} strokeWidth={1.6} strokeLinecap="round" />
      <Line x1="19.8" y1="7.5" x2="16.9" y2="9.1" stroke={color} strokeWidth={1.6} strokeLinecap="round" />
      <Line x1="19.8" y1="16.5" x2="16.9" y2="14.9" stroke={color} strokeWidth={1.6} strokeLinecap="round" />
      <Line x1="12" y1="21.2" x2="12" y2="17.8" stroke={color} strokeWidth={1.6} strokeLinecap="round" />
      <Line x1="4.2" y1="16.5" x2="7.1" y2="14.9" stroke={color} strokeWidth={1.6} strokeLinecap="round" />
      <Line x1="4.2" y1="7.5" x2="7.1" y2="9.1" stroke={color} strokeWidth={1.6} strokeLinecap="round" />
    </Svg>
  );
}
