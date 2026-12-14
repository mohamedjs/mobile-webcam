import { Screen } from '@/shared/ui';
import { TelemetryPanel, LogViewer } from '@/features/diagnostics';

export default function Diagnostics() {
  return (
    <Screen title="Diagnostics" showBack>
      <TelemetryPanel />
      <LogViewer />
    </Screen>
  );
}
