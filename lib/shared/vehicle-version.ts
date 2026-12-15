export const VEHICLE_VERSIONS = ['PCD', 'L1', 'L2', 'L3'] as const;
export type VehicleVersion = (typeof VEHICLE_VERSIONS)[number];

export function isVehicleVersion(value: unknown): value is VehicleVersion {
  return typeof value === 'string' && VEHICLE_VERSIONS.includes(value as VehicleVersion);
}

export function flagsForVehicleVersion(version: VehicleVersion) {
  return {
    isPCD: version === 'PCD',
    isL1: version === 'L1',
    isL2: version === 'L2',
    isL3: version === 'L3',
  };
}
