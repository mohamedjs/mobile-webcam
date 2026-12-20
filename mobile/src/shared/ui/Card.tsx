import { Platform, StyleSheet, Text, View } from 'react-native';
import { colors, font, radius, space } from '../theme/tokens';

const IS_ANDROID = Platform.OS === 'android';

export function Card({ title, children }: { title?: string; children: React.ReactNode }) {
  return (
    <View style={styles.wrap}>
      {title ? (
        <Text style={[styles.title, IS_ANDROID && styles.titleAndroid]}>
          {title.toUpperCase()}
        </Text>
      ) : null}
      <View style={styles.card}>
        <View pointerEvents="none" style={styles.specular} />
        {children}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: {
    gap: 6,
  },
  title: {
    ...font.micro,
    color: colors.muted,
    marginLeft: space.xs,
  },
  titleAndroid: {
    color: colors.accent,
  },
  card: {
    backgroundColor: colors.glassSurface,
    borderRadius: IS_ANDROID ? 14 : radius.lg,
    borderWidth: 1,
    borderColor: colors.stroke,
    paddingHorizontal: space.lg,
    paddingVertical: space.md,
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
});
