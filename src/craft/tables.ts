/**
 * What the workshop's parts are really like: materials, engines, tyres and wing sections. Round numbers of
 * the real things (weights with everything that belongs to the part), in SI units.
 */
import type { Range } from './design';

// ---- materials of the skin and frame ----------------------------------------------------------------

export type BodyMaterialId = 'steel' | 'alu' | 'carbon' | 'fibre' | 'wood' | 'plastic' | 'fabric';

export interface BodyMaterial {
  label: string;
  icon: string;
  /** kg per m² of skin with its frame (a body 4 m long) */
  kg: number;
  /** how much it carries compared with aluminium, per m² */
  strength: number;
  note: string;
}

export const BODY_MATERIALS: Record<BodyMaterialId, BodyMaterial> = {
  steel: { label: 'פלדה', icon: '🔩', kg: 20, strength: 2, note: 'חזקה וכבדה: טובה למכוניות, כבדה מדי למטוסים' },
  alu: { label: 'אלומיניום', icon: '🥫', kg: 10, strength: 1, note: 'קל וחזק: ממנו בונים את רוב המטוסים' },
  carbon: { label: 'סיבי פחמן', icon: '🏎️', kg: 5.5, strength: 1.5, note: 'הכי קל והכי חזק: מכוניות מרוץ ומטוסים חדישים' },
  fibre: { label: 'פיברגלס', icon: '🚤', kg: 8, strength: 0.8, note: 'קל וחלק: סירות, דאונים וקסדות' },
  wood: { label: 'עץ', icon: '🪵', kg: 9, strength: 0.6, note: 'קל לבנות ממנו: המטוסים הראשונים וסירות' },
  plastic: { label: 'פלסטיק', icon: '🧱', kg: 7, strength: 0.35, note: 'זול וקל, אבל לא חזק' },
  fabric: { label: 'בד על מסגרת', icon: '⛺', kg: 1.8, strength: 0.3, note: 'הכי קל: טיסנים, מצנחי רחיפה ומטוסים קלים מאוד' },
};

// ---- engines ----------------------------------------------------------------------------------------

export type EngineKind = 'pedals' | 'electric' | 'moped' | 'petrol' | 'sport' | 'diesel' | 'turbine' | 'jet';

export interface EngineSpec {
  label: string;
  icon: string;
  /** power it is made in, kW (jets: thrust in kN × 10) */
  kw: Range;
  /** kg = base + perKw · kW (gearbox, cooling and, for electric motors, no battery: that is "fuel") */
  base: number;
  perKw: number;
  /** how quickly it follows the pedal, s */
  lag: number;
  /** torque by revs: full from standstill (electric), or only in its range */
  curve: 'electric' | 'petrol' | 'diesel' | 'legs';
  /** gears and first gear / top gear */
  gears: number;
  spread: number;
  /** MJ of movement out of a kilogram of its fuel / battery */
  energy: number;
  /** the sound it makes (`VehicleSpec.engine`) */
  sound: 'petrol' | 'diesel' | 'electric' | 'moped' | 'sport' | 'truck';
  note: string;
}

export const ENGINES: Record<EngineKind, EngineSpec> = {
  pedals: { label: 'דוושות', icon: '🚲', kw: [0.1, 0.5], base: 5, perKw: 0, lag: 0.2, curve: 'legs', gears: 7, spread: 3, energy: 0, sound: 'electric', note: 'כוח הרגליים: פחות מחצי קילוואט. בשביל לטוס ככה צריך כנפיים ענקיות וקלות מאוד' },
  electric: { label: 'חשמלי', icon: '⚡', kw: [0.5, 500], base: 8, perKw: 0.75, lag: 0.08, curve: 'electric', gears: 1, spread: 1, energy: 0.75, sound: 'electric', note: 'כל הכוח מהרגע הראשון, שקט. הסוללה כבדה' },
  moped: { label: 'מנוע קטן', icon: '🛵', kw: [1, 25], base: 8, perKw: 1.5, lag: 0.15, curve: 'petrol', gears: 1, spread: 1, energy: 9, sound: 'moped', note: 'של קטנוע או טיסן: קטן וקל' },
  petrol: { label: 'בנזין', icon: '⛽', kw: [15, 250], base: 35, perKw: 1.15, lag: 0.25, curve: 'petrol', gears: 6, spread: 4.5, energy: 11, sound: 'petrol', note: 'מנוע רגיל של מכונית או של מטוס קל' },
  sport: { label: 'ספורט', icon: '🏁', kw: [80, 750], base: 60, perKw: 0.55, lag: 0.12, curve: 'petrol', gears: 7, spread: 3.8, energy: 10, sound: 'sport', note: 'הרבה כוח במשקל קטן, אוהב סיבובים גבוהים' },
  diesel: { label: 'דיזל', icon: '🚜', kw: [30, 450], base: 90, perKw: 2.1, lag: 0.45, curve: 'diesel', gears: 8, spread: 6, energy: 15, sound: 'diesel', note: 'כבד וחזק מלמטה: ג׳יפים, משאיות וטרקטורים' },
  turbine: { label: 'טורבינה', icon: '🚁', kw: [150, 1500], base: 50, perKw: 0.28, lag: 0.9, curve: 'electric', gears: 1, spread: 1, energy: 8.5, sound: 'truck', note: 'של מסוקים ומטוסי מדחף גדולים: המון כוח במשקל קטן' },
  jet: { label: 'סילון', icon: '🚀', kw: [2, 400], base: 6, perKw: 1.9, lag: 1.6, curve: 'electric', gears: 1, spread: 1, energy: 6, sound: 'sport', note: 'דוחף אוויר חם אחורה. לא מסובב גלגלים' },
};

/** jets: newtons of thrust of a "kW" of the slider */
export const JET_N = 100;

export const isJet = (kind: EngineKind): boolean => kind === 'jet';

// ---- tyres ------------------------------------------------------------------------------------------

export type TyreId = 'street' | 'slick' | 'offroad' | 'fat' | 'bike' | 'aero' | 'wood';

export interface TyreSpec {
  label: string;
  icon: string;
  /** grip on dry asphalt, rolling resistance, how much grip it keeps on sand, grass and dirt (0 … 1) */
  mu: number;
  roll: number;
  offroad: number;
  /** slip angle of the strongest side grip, rad; grip left when sliding */
  peak: number;
  slide: number;
  /** weight compared with a car's wheel of its size */
  kg: number;
  note: string;
}

export const TYRES: Record<TyreId, TyreSpec> = {
  street: { label: 'כביש', icon: '🚗', mu: 1, roll: 0.013, offroad: 0.05, peak: 0.13, slide: 0.8, kg: 1, note: 'טובים לכביש, בגשם וביובש' },
  slick: { label: 'מרוץ חלק', icon: '🏎️', mu: 1.45, roll: 0.014, offroad: 0, peak: 0.1, slide: 0.75, kg: 0.75, note: 'נדבקים לאספלט, אבל אבודים בחול ובדשא' },
  offroad: { label: 'שטח', icon: '🚙', mu: 0.92, roll: 0.019, offroad: 0.75, peak: 0.16, slide: 0.84, kg: 1.25, note: 'בליטות גדולות שאוחזות בחול, בוץ ודשא' },
  fat: { label: 'בלון', icon: '🏖️', mu: 0.85, roll: 0.024, offroad: 0.95, peak: 0.18, slide: 0.86, kg: 0.7, note: 'רחבים ורכים: לא שוקעים בחול' },
  bike: { label: 'אופניים', icon: '🚲', mu: 0.9, roll: 0.006, offroad: 0.1, peak: 0.1, slide: 0.75, kg: 0.32, note: 'דקים וקלים מאוד: כמעט לא מאטים' },
  aero: { label: 'מטוס', icon: '✈️', mu: 0.8, roll: 0.016, offroad: 0.25, peak: 0.14, slide: 0.75, kg: 0.8, note: 'חזקים לנחיתות' },
  wood: { label: 'עץ', icon: '🛞', mu: 0.55, roll: 0.03, offroad: 0.1, peak: 0.12, slide: 0.85, kg: 1.1, note: 'כמו של עגלה: מחליקים' },
};

// ---- wing sections ----------------------------------------------------------------------------------

export type FoilId = 'curved' | 'lift' | 'even' | 'reflex' | 'board';

export interface Foil {
  label: string;
  /** angle of no lift, rad (a curved section lifts at zero angle already) */
  a0: number;
  /** strongest lift coefficient */
  clMax: number;
  /** drag of the section */
  cd0: number;
  /** its own nose-up (+) or nose-down (−) twist: why most aeroplanes need a tail */
  cm: number;
  /** thickness / chord (drawing) */
  thick: number;
  camber: number;
  note: string;
}

export const FOILS: Record<FoilId, Foil> = {
  curved: { label: 'קמורה', a0: -0.05, clMax: 1.5, cd0: 0.009, cm: -0.055, thick: 0.13, camber: 0.03, note: 'הכנף הרגילה: מעלה כבר בזווית אפס' },
  lift: { label: 'עילוי חזק', a0: -0.095, clMax: 1.95, cd0: 0.015, cm: -0.11, thick: 0.16, camber: 0.06, note: 'מרימה הרבה גם לאט, אבל מאטה וסוחבת את האף למטה' },
  even: { label: 'סימטרית', a0: 0, clMax: 1.25, cd0: 0.008, cm: 0, thick: 0.12, camber: 0, note: 'אותו דבר למעלה ולמטה: לזנב, להגה ולאקרובטיקה' },
  reflex: { label: 'כנף מעופפת', a0: -0.02, clMax: 1.2, cd0: 0.011, cm: 0.02, thick: 0.13, camber: 0.02, note: 'הקצה מתרומם קצת: מתאזנת גם בלי זנב' },
  board: { label: 'לוח שטוח', a0: 0, clMax: 0.85, cd0: 0.018, cm: 0, thick: 0.03, camber: 0, note: 'קרש פשוט: עובד, אבל פחות טוב' },
};

// ---- people and other weights -----------------------------------------------------------------------

/** the player, kg (with clothes and a helmet) */
export const PILOT_KG = 55;
export const SEAT_KG = 11;
/** helium: kg it lifts per m³ (air − helium), and the skin of the balloon, kg/m² */
export const HELIUM_LIFT = 1.225 - 0.179;
export const BALLOON_SKIN = 0.22;
