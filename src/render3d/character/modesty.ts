/**
 * Modest garment lengths, shared by the procedural and the realistic bodies (checked by tests/modesty.test.ts):
 * every top closes at the base of the neck, front and back; the skirt and the dress reach mid-calf; girls' and
 * women's sleeves reach below the elbow (the 'blouse' and the dress) or the wrist.
 */

/** How far down the forearm (elbow 0 … wrist 1) the elbow-length sleeves reach. */
export const SLEEVE = { blouse: 0.3, dress: 0.45 } as const;

/** How far below the knee (knee 0 … ankle 1) the hems reach. */
export const HEM = { skirt: 0.55, dress: 0.6 } as const;

/** The hem height of the skirt or of the dress. */
export const skirtHemY = (s: { kneeY: number; ankleY: number }, dress: boolean): number => s.kneeY - (dress ? HEM.dress : HEM.skirt) * (s.kneeY - s.ankleY);
