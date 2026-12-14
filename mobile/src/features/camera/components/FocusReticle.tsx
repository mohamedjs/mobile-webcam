import { useEffect, useRef } from 'react';
import { Animated, StyleSheet, Text, View } from 'react-native';
import { colors, font } from '@/shared/theme/tokens';
import type { FocusPoint } from '../hooks/useTapToFocus';

/** Optical Amber corner-bracket focus reticle matching ios-02-live & android-02-live. */
export function FocusReticle({
  point,
  locked = false,
}: {
  point: FocusPoint | null;
  locked?: boolean;
}) {
  const scale = useRef(new Animated.Value(1.3)).current;
  const opacity = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    if (!point) return;
    scale.setValue(1.3);
    opacity.setValue(1);
    Animated.parallel([
      Animated.spring(scale, { toValue: 1, useNativeDriver: true, friction: 6 }),
      Animated.timing(opacity, {
        toValue: locked ? 0.92 : 0,
        duration: 900,
        delay: 400,
        useNativeDriver: true,
      }),
    ]).start();
  }, [point, locked, scale, opacity]);

  if (!point) return null;

  return (
    <Animated.View
      pointerEvents="none"
      style={[
        styles.wrap,
        { left: point.x - 42, top: point.y - 42, opacity, transform: [{ scale }] },
      ]}
    >
      <Text style={styles.label}>{locked ? 'AF LOCK' : 'AF'}</Text>
      <View style={styles.box}>
        <View style={[styles.corner, styles.tl]} />
        <View style={[styles.corner, styles.tr]} />
        <View style={[styles.corner, styles.bl]} />
        <View style={[styles.corner, styles.br]} />
      </View>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  wrap: {
    position: 'absolute',
    width: 84,
    alignItems: 'center',
  },
  label: {
    ...font.mono,
    fontSize: 9.5,
    fontWeight: '700',
    color: colors.accent,
    letterSpacing: 1.2,
    marginBottom: 4,
  },
  box: {
    width: 74,
    height: 74,
    position: 'relative',
  },
  corner: {
    position: 'absolute',
    width: 16,
    height: 16,
    borderColor: colors.accent,
  },
  tl: { top: 0, left: 0, borderTopWidth: 1.8, borderLeftWidth: 1.8, borderTopLeftRadius: 3 },
  tr: { top: 0, right: 0, borderTopWidth: 1.8, borderRightWidth: 1.8, borderTopRightRadius: 3 },
  bl: { bottom: 0, left: 0, borderBottomWidth: 1.8, borderLeftWidth: 1.8, borderBottomLeftRadius: 3 },
  br: { bottom: 0, right: 0, borderBottomWidth: 1.8, borderRightWidth: 1.8, borderBottomRightRadius: 3 },
});
