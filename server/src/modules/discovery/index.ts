import type { EventBus } from '../../kernel/events/EventBus.js';
import type { Logger } from '../../kernel/logging/logger.js';
import type { AppConfig } from '../config/index.js';
import type { Device, DevicePort } from './domain/Device.js';
import { LibimobiledeviceAdapter } from './infrastructure/LibimobiledeviceAdapter.js';
import { AdbDeviceAdapter } from './infrastructure/AdbDeviceAdapter.js';
import { CompositeDeviceAdapter } from './infrastructure/CompositeDeviceAdapter.js';
import { UsbmuxAdapter } from './infrastructure/UsbmuxAdapter.js';
import { WatchDevices } from './application/WatchDevices.js';

export type { Device, DevicePort };
export { LibimobiledeviceAdapter, AdbDeviceAdapter, CompositeDeviceAdapter };

export class DiscoveryModule {
  readonly #watcher: WatchDevices;
  readonly #usbmux = process.platform !== 'linux' || process.env.WEBCAMO_USBMUX !== undefined ? new UsbmuxAdapter() : null;

  constructor(deps: { log: Logger; bus: EventBus; config: AppConfig; devices?: DevicePort }) {
    const devices = deps.devices ?? new CompositeDeviceAdapter([
      this.#usbmux ?? new LibimobiledeviceAdapter(),
      new AdbDeviceAdapter(),
    ]);

    this.#watcher = new WatchDevices({
      devices,
      bus: deps.bus,
      log: deps.log.child({ module: 'discovery' }),
      intervalMs: deps.config.devicePollMs,
    });
  }

  start(): void { this.#watcher.start(); }
  stop(): void { this.#watcher.stop(); }
  /** True on Windows until Apple's USB software is installed. */
  get appleServiceMissing(): boolean { return this.#usbmux?.serviceMissing ?? false; }
  get device(): Device | null { return this.#watcher.device; }
}
