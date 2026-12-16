import { useEffect } from 'react';
import { AppState } from 'react-native';
import { useSettingsStore } from '../store/settingsStore';

const POLL_MS = 1000;

/**
 * Keeps the screen showing what the camera is really doing.
 *
 * The desktop changes resolution, frame rate and lens through the native HTTP
 * server, which JavaScript never hears about. Reading the settings once at
 * launch left the phone showing "1080p 60" whatever the desktop had picked.
 * Mount at the root layout, not per screen.
 */
export function useSettingsSync(): void {
  const hydrate = useSettingsStore((s) => s.hydrate);
  const sync = useSettingsStore((s) => s.sync);

  useEffect(() => {
    void hydrate();
    const id = setInterval(() => {
      if (AppState.currentState === 'active') void sync();
    }, POLL_MS);
    return () => clearInterval(id);
  }, [hydrate, sync]);
}
