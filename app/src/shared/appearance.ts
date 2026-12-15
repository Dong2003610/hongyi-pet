export const PET_SKIN_IDS = ['classic', 'custom'] as const;

export type PetSkinId = (typeof PET_SKIN_IDS)[number];

export interface CustomSkinInfo {
  hasCustom: boolean;
  mode?: 'single' | 'pack';
  label?: string;
  frameCount: number;
  updatedAt?: string;
}

export interface CustomSkinAssets {
  hasCustom: boolean;
  frames: Record<string, string>;
  fallbackDataUrl?: string;
}

export function isValidSkinId(value: unknown): value is PetSkinId {
  return typeof value === 'string' && (PET_SKIN_IDS as readonly string[]).includes(value);
}
