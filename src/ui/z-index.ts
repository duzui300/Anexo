// Injected UI must sit above ChatGPT's own fixed header and dialogs. Keep
// these near the top of the 32-bit z-index range so host-page stacking
// contexts cannot cover the rail, power button or Command Center.
export const Z_INDEX = {
  rail: 2_147_483_000,
  power: 2_147_483_001,
  toast: 2_147_483_002,
  modal: 2_147_483_003,
  menu: 2_147_483_004,
} as const;
