import { MuxUnavailable, deviceInfo, listDevices } from '../../../kernel/apple/usbmux.js';
import type { Device, DevicePort } from '../domain/Device.js';

/** iPhones on Windows and macOS, without any bundled tool. */
export class UsbmuxAdapter implements DevicePort {
  #missing = false;

  /** Windows without Apple's USB software: an iPhone cannot be seen at all. */
  get serviceMissing(): boolean { return this.#missing; }

  async list(): Promise<string[]> {
    try {
      const devices = await listDevices();
      this.#missing = false;
      return devices.map((d) => d.udid);
    } catch (e) {
      this.#missing = e instanceof MuxUnavailable;
      return [];
    }
  }

  async describe(udid: string): Promise<Device> {
    let info: Record<string, string> = {};
    try {
      const device = (await listDevices()).find((d) => d.udid === udid);
      if (device) info = await deviceInfo(device.id, ['DeviceName', 'ProductType', 'ProductVersion']);
    } catch {
      // A locked or just attached phone may not answer; the names are cosmetic.
    }
    const version = info.ProductVersion ?? 'unknown';
    return {
      udid,
      name: info.DeviceName ?? 'iPhone',
      model: info.ProductType ?? 'unknown',
      ios: version,
      platform: 'ios',
      osVersion: version,
    };
  }
}
