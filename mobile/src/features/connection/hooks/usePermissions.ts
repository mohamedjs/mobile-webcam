import { useCallback, useEffect, useState } from 'react';
import { Linking } from 'react-native';
import { WebcamServer } from '@/native/WebcamServer';

export interface PermissionState {
  camera: boolean;
  /** iOS never reports this directly; inferred from whether the listener bound. */
  localNetwork: boolean;
}

export function usePermissions() {
  const [state, setState] = useState<PermissionState>({
    camera: false, localNetwork: false,
  });
  const [checked, setChecked] = useState(false);

  const refresh = useCallback(async () => {
    try {
      const caps = await WebcamServer.getCapabilities();
      setState((s) => ({ ...s, camera: caps.lenses.length > 0 }));
    } catch {
      setState({ camera: false, localNetwork: false });
    } finally {
      setChecked(true);
    }
  }, []);

  useEffect(() => { void refresh(); }, [refresh]);

  const openSettings = useCallback(() => { void Linking.openSettings(); }, []);

  return {
    ...state,
    checked,
    allGranted: state.camera,
    refresh,
    openSettings,
  };
}
