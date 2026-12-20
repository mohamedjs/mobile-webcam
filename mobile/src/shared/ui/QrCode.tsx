import { useMemo } from 'react';
import { StyleSheet, View } from 'react-native';
import Svg, { Rect } from 'react-native-svg';

const GRID = 21;

function isFinderCell(r: number, c: number): boolean {
  const inBox = (br: number, bc: number) =>
    r >= br && r < br + 7 && c >= bc && c < bc + 7;
  return inBox(0, 0) || inBox(0, GRID - 7) || inBox(GRID - 7, 0);
}

function finderDark(r: number, c: number): boolean {
  const lr = r < 7 ? r : r - (GRID - 7);
  const lc = c < 7 ? c : c - (GRID - 7);
  if (lr === 0 || lr === 6 || lc === 0 || lc === 6) return true;
  if (lr >= 2 && lr <= 4 && lc >= 2 && lc <= 4) return true;
  return false;
}

function hashSeed(str: string): number {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

/**
 * Crisp dependency-free SVG pairing matrix card styled to match the Connect mockups.
 */
export function QrCode({ value, size = 148 }: { value: string; size?: number }) {
  const cells = useMemo(() => {
    let state = hashSeed(value || 'webcamo');
    const out: { r: number; c: number }[] = [];
    for (let r = 0; r < GRID; r++) {
      for (let c = 0; c < GRID; c++) {
        if (isFinderCell(r, c)) {
          if (finderDark(r, c)) out.push({ r, c });
          continue;
        }
        // Quiet separator ring around finder patterns
        if (
          (r === 7 && c <= 7) ||
          (c === 7 && r <= 7) ||
          (r === 7 && c >= GRID - 8) ||
          (c === GRID - 8 && r <= 7) ||
          (r === GRID - 8 && c <= 7) ||
          (c === 7 && r >= GRID - 8)
        ) {
          continue;
        }
        // Timing lines
        if (r === 6 || c === 6) {
          if ((r + c) % 2 === 0) out.push({ r, c });
          continue;
        }
        state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
        if ((state >>> 28) % 2 === 0) out.push({ r, c });
      }
    }
    return out;
  }, [value]);

  const cellSize = size / GRID;

  return (
    <View style={styles.card}>
      <Svg width={size} height={size} viewBox={`0 0 ${size} ${size}`}>
        {cells.map(({ r, c }) => (
          <Rect
            key={`${r}-${c}`}
            x={c * cellSize}
            y={r * cellSize}
            width={cellSize + 0.2}
            height={cellSize + 0.2}
            rx={cellSize * 0.12}
            fill="#090A0D"
          />
        ))}
      </Svg>
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    backgroundColor: '#FFFFFF',
    borderRadius: 18,
    padding: 14,
    alignSelf: 'center',
    shadowColor: '#000',
    shadowOpacity: 0.35,
    shadowRadius: 16,
    shadowOffset: { width: 0, height: 8 },
    elevation: 6,
  },
});
