import { useCallback, useRef, useState } from 'react';
import { LayoutChangeEvent, PanResponder, StyleSheet, Text, View } from 'react-native';
import { colors, font, radius, space } from '../theme/tokens';

/**
 * Dependency-free precision optical slider matching 102-glass-design-system.md.
 */
export function Slider({
  value,
  min,
  max,
  step = 0.1,
  onChange,
  format,
}: {
  value: number;
  min: number;
  max: number;
  step?: number;
  onChange: (v: number) => void;
  format?: (v: number) => string;
}) {
  const [width, setWidth] = useState(0);
  const widthRef = useRef(0);
  const onLayout = (e: LayoutChangeEvent) => {
    const w = e.nativeEvent.layout.width;
    widthRef.current = w;
    setWidth(w);
  };

  const emit = useCallback(
    (x: number) => {
      const w = widthRef.current || 1;
      const ratio = Math.max(0, Math.min(1, x / w));
      const raw = min + ratio * (max - min);
      const snapped = Math.round(raw / step) * step;
      onChange(Number(Math.max(min, Math.min(max, snapped)).toFixed(4)));
    },
    [min, max, step, onChange],
  );

  const responder = useRef(
    PanResponder.create({
      onStartShouldSetPanResponder: () => true,
      onMoveShouldSetPanResponder: () => true,
      onPanResponderGrant: (e) => emit(e.nativeEvent.locationX),
      onPanResponderMove: (e) => emit(e.nativeEvent.locationX),
    }),
  ).current;

  const pct = max > min ? Math.max(0, Math.min(1, (value - min) / (max - min))) : 0;

  return (
    <View style={styles.wrap}>
      <View style={styles.track} onLayout={onLayout} {...responder.panHandlers}>
        <View style={styles.rail} />
        <View style={[styles.fill, { width: pct * width }]} />
        <View style={[styles.knob, { left: Math.max(0, pct * width - 9) }]} />
      </View>
      <Text style={styles.value}>{format ? format(value) : value.toFixed(1)}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { flexDirection: 'row', alignItems: 'center', gap: space.sm, width: 176 },
  track: {
    flex: 1,
    height: 28,
    justifyContent: 'center',
  },
  rail: {
    position: 'absolute',
    left: 0,
    right: 0,
    height: 4,
    borderRadius: radius.pill,
    backgroundColor: colors.glassInput,
  },
  fill: {
    position: 'absolute',
    height: 4,
    borderRadius: radius.pill,
    backgroundColor: colors.accent,
  },
  knob: {
    position: 'absolute',
    width: 18,
    height: 18,
    borderRadius: 9,
    backgroundColor: colors.text,
    top: 5,
    borderWidth: 1,
    borderColor: 'rgba(9, 10, 13, 0.35)',
    shadowColor: '#000',
    shadowOpacity: 0.35,
    shadowRadius: 4,
    shadowOffset: { width: 0, height: 1 },
    elevation: 3,
  },
  value: { ...font.mono, color: colors.text, fontWeight: '600', minWidth: 54, textAlign: 'right' },
});
