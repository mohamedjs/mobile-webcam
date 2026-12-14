export interface ProviderActivationResult {
  ok: boolean;
  licenseId?: string;
  instanceId?: string;
  maxDevices?: number;
  code?: 'invalid_key' | 'activation_limit' | 'disabled' | 'expired' | 'provider_error';
  error?: string;
}

export interface ProviderValidationResult {
  ok: boolean;
  valid: boolean;
  licenseId?: string;
  instanceId?: string;
  maxDevices?: number;
  error?: string;
}

export interface ProviderDeactivationResult {
  ok: boolean;
  error?: string;
}

/**
 * Payment/license provider abstraction.
 * Creem.io is the primary launch provider; Polar.sh (or any other MoR) can be
 * swapped in by implementing these three methods.
 */
export interface LicenseProvider {
  readonly name: string;
  activate(key: string, instanceName: string): Promise<ProviderActivationResult>;
  validate(key: string, instanceId: string): Promise<ProviderValidationResult>;
  deactivate(key: string, instanceId: string): Promise<ProviderDeactivationResult>;
}
