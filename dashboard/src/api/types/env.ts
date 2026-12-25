export interface EnvVar {
  key: string;
  value: string;
  /** Optional human note kept in the settings KV, not in ~/.octop/env. */
  description?: string;
}
