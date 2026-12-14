import AsyncStorage from '@react-native-async-storage/async-storage';
import { create } from 'zustand';

const KEY = 'webcamo.powerPrefs';

interface PowerState {
  batterySaver: boolean;
  keepAwake: boolean;
  hydrated: boolean;
  hydrate: () => Promise<void>;
  setBatterySaver: (v: boolean) => void;
  setKeepAwake: (v: boolean) => void;
}

export const usePowerStore = create<PowerState>((set, get) => ({
  batterySaver: false,
  keepAwake: true,
  hydrated: false,

  hydrate: async () => {
    try {
      const raw = await AsyncStorage.getItem(KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as Partial<Pick<PowerState, 'batterySaver' | 'keepAwake'>>;
        set({
          batterySaver: Boolean(parsed.batterySaver),
          keepAwake: parsed.keepAwake ?? true,
          hydrated: true,
        });
        return;
      }
    } catch {
      // ignore storage errors
    }
    set({ hydrated: true });
  },

  setBatterySaver: (batterySaver) => {
    set({ batterySaver });
    void AsyncStorage.setItem(KEY, JSON.stringify({ batterySaver, keepAwake: get().keepAwake })).catch(() => {});
  },

  setKeepAwake: (keepAwake) => {
    set({ keepAwake });
    void AsyncStorage.setItem(KEY, JSON.stringify({ batterySaver: get().batterySaver, keepAwake })).catch(() => {});
  },
}));
