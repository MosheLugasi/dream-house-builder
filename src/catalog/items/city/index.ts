import type * as THREE from 'three';
import type { ColorSlot, FurnitureDef, ItemSize, PhysicsSpec, ResizeSpec } from '../../types';
import { formHeight } from '../../../model/city/forms';
import { cityTemplate } from './cityGeo';
import { planRoof } from './cityFacade';
import { buildApartments, buildHouse, buildMixed } from './residential';
import { buildBillboard, buildGasStation, buildKiosk, buildMall, buildOfficeBlock, buildOfficeTower, buildSupermarket } from './commercial';
import { buildClinic, buildFireStation, buildHospital, buildPolice, buildSchool } from './civic';
import { buildParkingGarage, buildWarehouse, buildWorkshop } from './industrial';
import { buildParkingLot, buildPatch, drawPatch } from './ground';
import { buildParkedCar, drawParkedCar } from './cars';

export { setCityGlow } from './cityMaterials';

/**
 * City buildings and ground patches (site props, not enterable): compact parametric catalog items that
 * the zone filler (`model/city/fill.ts`) places by the dozen. Each builds once per size and colours (its
 * own template cache, see cityGeo.ts) into a handful of meshes – one per material – plus a far level of
 * detail that the static batches switch to by distance (`userData.lodDistance`).
 */

const GROUP = 'בניינים בעיר';
const GROUND_GROUP = 'רחבות וחניות';
const SOLID: PhysicsSpec = { body: 'static', material: 'stone' };

type Make = (id: string, s: ItemSize, c: Record<string, string>) => THREE.Group;
type Plan = (ctx: CanvasRenderingContext2D, s: ItemSize, c: Record<string, string>) => void;

interface CityItem {
  id: string;
  name: string;
  size: ItemSize;
  resize: ResizeSpec;
  colors?: ColorSlot[];
  tags: string[];
  make: Make;
  plan: Plan;
  group?: string;
  walkable?: boolean;
  physics?: PhysicsSpec;
}

function city(o: CityItem): FurnitureDef {
  const slots = (o.colors ?? []).map((c) => c.key);
  return {
    id: o.id,
    name: o.name,
    category: 'street',
    group: o.group ?? GROUP,
    tags: o.tags,
    size: o.size,
    colors: o.colors,
    resize: o.resize,
    parametric: true,
    noBake: true,
    walkable: o.walkable,
    physics: o.physics ?? SOLID,
    build(ctx) {
      const s = ctx.size ?? o.size;
      const colors = ctx.colors;
      const key = `${o.id}|${s.w}|${s.d}|${s.h}|${slots.map((k) => colors[k]).join(',')}`;
      return cityTemplate(key, () => o.make(o.id, s, colors));
    },
    draw2d(ctx, colors, size) {
      o.plan(ctx, size ?? o.size, colors);
    },
  };
}

const slot = (key: string, label: string, def: string): ColorSlot => ({ key, label, default: def });
const WALL = (def: string) => slot('wall', 'חזית', def);
const ACCENT = (def: string) => slot('accent', 'עיטורים', def);

const FLAT_ROOF = '#bcb8b0';

/** flat roof with rooftop boxes */
const flatPlan =
  (rooms: (s: ItemSize) => Array<[number, number, number, number, string]> = () => []): Plan =>
  (ctx, s) =>
    planRoof(ctx, s.w, s.d, FLAT_ROOF, rooms(s));

/** solar water heaters in rows */
const heaters = (s: ItemSize): Array<[number, number, number, number, string]> => {
  const out: Array<[number, number, number, number, string]> = [];
  for (let z = s.d / 2 - 1.5; z > -s.d / 2 + 1.5; z -= 2.5) out.push([0, z, Math.max(1, s.w - 2), 1.6, '#3f5677']);
  out.push([0, -0.6, 3.2, 4.2, '#e6e2d8']);
  return out;
};

export const CITY: FurnitureDef[] = [
  city({
    id: 'city-apartments',
    name: 'בניין דירות',
    size: { w: 24, d: 13, h: formHeight('city-apartments', 6) },
    resize: { w: [12, 44], d: [10, 18], h: [formHeight('city-apartments', 2), formHeight('city-apartments', 10)] },
    colors: [WALL('#efe9dc'), ACCENT('#c96f4a'), slot('rail', 'מעקות', '#2b2d30')],
    tags: ['בניין', 'דירות', 'שיכון', 'מרפסות', 'דודי שמש', 'עיר', 'טיח'],
    make: (id, s, c) => buildApartments(id, s, c, 'plaster'),
    plan: flatPlan(heaters),
  }),
  city({
    id: 'city-apartments-stone',
    name: 'בניין דירות מאבן',
    size: { w: 24, d: 13, h: formHeight('city-apartments-stone', 7) },
    resize: { w: [12, 44], d: [10, 18], h: [formHeight('city-apartments-stone', 2), formHeight('city-apartments-stone', 10)] },
    colors: [WALL('#efe3cb'), ACCENT('#b59b6e'), slot('rail', 'מעקות', '#3f4a52')],
    tags: ['בניין', 'דירות', 'אבן ירושלמית', 'מרפסות', 'עיר'],
    make: (id, s, c) => buildApartments(id, s, c, 'stone'),
    plan: flatPlan(heaters),
  }),
  city({
    id: 'city-walkup',
    name: 'בניין שיכון ותיק',
    size: { w: 16, d: 12, h: formHeight('city-walkup', 4) },
    resize: { w: [10, 30], d: [9, 14], h: [formHeight('city-walkup', 2), formHeight('city-walkup', 5)] },
    colors: [WALL('#ebe0cc'), ACCENT('#8b9a6b'), slot('rail', 'מעקות', '#e9e9e4')],
    tags: ['שיכון', 'בניין', 'דירות', 'ותיק', 'עיר'],
    make: (id, s, c) => buildApartments(id, s, c, 'walkup'),
    plan: flatPlan(heaters),
  }),
  city({
    id: 'city-mixed',
    name: 'בניין עם חנויות',
    size: { w: 18, d: 13, h: formHeight('city-mixed', 3) },
    resize: { w: [8, 30], d: [8, 18], h: [formHeight('city-mixed', 1), formHeight('city-mixed', 5)] },
    colors: [WALL('#efe3cb'), slot('awning', 'סוככים', '#b8433a')],
    tags: ['חנויות', 'מסחר', 'רחוב', 'שלטים', 'סוכך', 'עיר'],
    make: buildMixed,
    plan: (ctx, s, c) => planRoof(ctx, s.w, s.d, FLAT_ROOF, [[0, s.d / 2 - 0.4, s.w, 0.8, c.awning], ...heaters(s).slice(0, -1)]),
  }),
  city({
    id: 'city-house',
    name: 'בית פרטי עם גג רעפים',
    size: { w: 10, d: 10, h: formHeight('city-house', 2) },
    resize: { w: [7, 16], d: [7, 14], h: [formHeight('city-house', 1), formHeight('city-house', 3)] },
    colors: [WALL('#efe9dc'), slot('roof', 'גג', '#b05a3c')],
    tags: ['בית', 'וילה', 'רעפים', 'שכונה'],
    make: buildHouse,
    plan: (ctx, s, c) => {
      planRoof(ctx, s.w, s.d, c.roof);
      ctx.strokeStyle = 'rgba(0,0,0,0.35)';
      ctx.lineWidth = 0.1;
      ctx.beginPath();
      ctx.moveTo(-s.w / 2 + Math.min(s.w, s.d) / 2, 0);
      ctx.lineTo(s.w / 2 - Math.min(s.w, s.d) / 2, 0);
      ctx.stroke();
    },
  }),
  city({
    id: 'city-office-tower',
    name: 'מגדל משרדים',
    size: { w: 26, d: 24, h: formHeight('city-office-tower', 16) },
    resize: { w: [16, 44], d: [14, 40], h: [formHeight('city-office-tower', 8), formHeight('city-office-tower', 26)] },
    colors: [slot('glass', 'זכוכית', '#6f93a8'), slot('frame', 'מסגרות', '#2b2e33')],
    tags: ['מגדל', 'משרדים', 'זכוכית', 'מרכז העיר', 'גורד שחקים'],
    make: buildOfficeTower,
    plan: (ctx, s, c) => planRoof(ctx, s.w, s.d, '#9ea6ad', [[0, -0.5, s.w * 0.5, s.d * 0.45, '#c7cbce']], c.frame),
  }),
  city({
    id: 'city-office-block',
    name: 'בניין משרדים',
    size: { w: 30, d: 16, h: formHeight('city-office-block', 7) },
    resize: { w: [12, 48], d: [10, 30], h: [formHeight('city-office-block', 3), formHeight('city-office-block', 12)] },
    colors: [WALL('#d9d6cf'), slot('glass', 'זכוכית', '#5f8b8a')],
    tags: ['משרדים', 'מרכז העיר', 'עסקים'],
    make: buildOfficeBlock,
    plan: flatPlan((s) => [[0, 0, Math.min(s.w * 0.4, 12), Math.min(s.d * 0.4, 8), '#c7cbce']]),
  }),
  city({
    id: 'city-supermarket',
    name: 'סופרמרקט',
    size: { w: 40, d: 28, h: 7.5 },
    resize: { w: [20, 60], d: [16, 40], h: [6.5, 9] },
    colors: [WALL('#ece8df'), slot('brand', 'צבע המותג', '#c8312b')],
    tags: ['סופר', 'קניות', 'מכולת', 'מסחר'],
    make: buildSupermarket,
    plan: (ctx, s, c) => planRoof(ctx, s.w, s.d, FLAT_ROOF, [[0, s.d / 2 - 0.3, s.w, 0.6, c.brand], [0, s.d / 2 - 1.2, Math.min(s.w - 4, Math.max(10, s.w * 0.45)) + 2, 2, c.brand]]),
  }),
  city({
    id: 'city-mall',
    name: 'קניון שכונתי',
    size: { w: 60, d: 38, h: 13 },
    resize: { w: [36, 90], d: [24, 56], h: [11, 16] },
    colors: [WALL('#e9e4da'), ACCENT('#c96f4a')],
    tags: ['קניון', 'חנויות', 'קניות', 'מסחר'],
    make: buildMall,
    plan: (ctx, s, c) => planRoof(ctx, s.w, s.d, FLAT_ROOF, [[0, s.d / 2 - 2.5, Math.min(16, s.w * 0.3), 5, '#5a7690'], [0, -1.5, s.w * 0.6, 4, '#5a7690'], [0, s.d / 2 - 3.2, s.w, 0.5, c.accent]]),
  }),
  city({
    id: 'city-gas-station',
    name: 'תחנת דלק',
    size: { w: 26, d: 20, h: 6.5 },
    resize: { w: [18, 36], d: [16, 28], h: [6, 8] },
    colors: [slot('canopy', 'גגון', '#d23a2c'), WALL('#ecebe6')],
    tags: ['דלק', 'משאבות', 'נהיגה', 'רכב'],
    make: buildGasStation,
    plan: (ctx, s, c) => {
      ctx.fillStyle = '#5c5d60';
      ctx.fillRect(-s.w / 2, -s.d / 2, s.w, s.d);
      const sw = Math.min(14, s.w * 0.5);
      const sd = Math.min(7, s.d * 0.35);
      planRoofAt(ctx, -s.w / 2 + 0.6 + sw / 2, -s.d / 2 + 0.4 + sd / 2, sw, sd, c.wall);
      const cz0 = -s.d / 2 + 0.4 + sd + 1.6;
      ctx.fillStyle = c.canopy;
      ctx.fillRect(-s.w / 2 + 1.2, cz0, s.w - 4.4, s.d / 2 - 0.6 - cz0);
    },
  }),
  city({
    id: 'city-school',
    name: 'בית ספר',
    size: { w: 48, d: 16, h: formHeight('city-school', 3) },
    resize: { w: [24, 72], d: [12, 24], h: [formHeight('city-school', 1), formHeight('city-school', 4)] },
    colors: [WALL('#efe6d4'), ACCENT('#e2783a')],
    tags: ['בית ספר', 'כיתות', 'ילדים', 'חינוך', 'ציבורי'],
    make: buildSchool,
    plan: (ctx, s) => planRoof(ctx, s.w, s.d, FLAT_ROOF, [[0, -1.3, s.w - 4, s.d - 6, '#3f5677']]),
  }),
  city({
    id: 'city-clinic',
    name: 'מרפאה',
    size: { w: 24, d: 15, h: formHeight('city-clinic', 2) },
    resize: { w: [12, 40], d: [10, 22], h: [formHeight('city-clinic', 1), formHeight('city-clinic', 4)] },
    colors: [WALL('#f3f2ee'), ACCENT('#4f8fbf')],
    tags: ['מרפאה', 'רופא', 'קופת חולים', 'בריאות', 'ציבורי'],
    make: buildClinic,
    plan: (ctx, s) => {
      planRoof(ctx, s.w, s.d, FLAT_ROOF);
      ctx.fillStyle = '#2e9e4f';
      const k = Math.min(s.w, s.d) * 0.12;
      ctx.fillRect(-k * 1.5, -k / 2, k * 3, k);
      ctx.fillRect(-k / 2, -k * 1.5, k, k * 3);
    },
  }),
  city({
    id: 'city-hospital',
    name: 'בית חולים',
    size: { w: 48, d: 26, h: formHeight('city-hospital', 5) },
    resize: { w: [30, 72], d: [18, 36], h: [formHeight('city-hospital', 3), formHeight('city-hospital', 8)] },
    colors: [WALL('#f1f0ec'), ACCENT('#4f8fbf')],
    tags: ['בית חולים', 'רפואה', 'מסוק', 'בריאות', 'ציבורי'],
    make: buildHospital,
    plan: (ctx, s) => {
      planRoof(ctx, s.w, s.d, FLAT_ROOF);
      const D = s.d - 4.5;
      const r = Math.min(7, Math.min(s.w, D) / 2 - 2.5);
      ctx.fillStyle = '#e8c547';
      ctx.beginPath();
      ctx.arc(s.w / 2 - r - 1.5, -2.25, r, 0, Math.PI * 2);
      ctx.fill();
    },
  }),
  city({
    id: 'city-police',
    name: 'תחנת משטרה',
    size: { w: 24, d: 15, h: formHeight('city-police', 2) },
    resize: { w: [14, 36], d: [10, 22], h: [formHeight('city-police', 1), formHeight('city-police', 4)] },
    colors: [WALL('#e8dbc0')],
    tags: ['משטרה', 'שוטרים', 'ציבורי'],
    make: buildPolice,
    plan: (ctx, s) => planRoof(ctx, s.w, s.d, FLAT_ROOF, [[0, s.d / 2 - 0.9, 6, 1.8, '#1f4f8f']]),
  }),
  city({
    id: 'city-fire-station',
    name: 'תחנת כיבוי אש',
    size: { w: 28, d: 18, h: 10 },
    resize: { w: [18, 40], d: [14, 26], h: [9.6, 16] },
    colors: [WALL('#e9e1d2'), slot('door', 'דלתות', '#b8261c')],
    tags: ['כבאים', 'כיבוי אש', 'מכבי אש', 'ציבורי'],
    make: buildFireStation,
    plan: (ctx, s, c) => {
      planRoof(ctx, s.w, s.d, FLAT_ROOF, [[s.w / 2 - 1.8, -s.d / 2 + 2.8, 3.6, 3.6, '#a33'], [-1.8, s.d / 2 - 0.3, s.w - 3.6, 0.6, c.door]]);
    },
  }),
  city({
    id: 'city-warehouse',
    name: 'מחסן לוגיסטי',
    size: { w: 40, d: 28, h: 9 },
    resize: { w: [16, 70], d: [14, 44], h: [6, 13] },
    colors: [WALL('#b9bec2'), slot('door', 'דלתות', '#c9ccce')],
    tags: ['מחסן', 'תעשייה', 'משאיות', 'פח'],
    make: buildWarehouse,
    plan: (ctx, s, c) => {
      planRoof(ctx, s.w, s.d, c.wall);
      ctx.strokeStyle = 'rgba(0,0,0,0.3)';
      ctx.lineWidth = 0.15;
      ctx.beginPath();
      ctx.moveTo(-s.w / 2, 0);
      ctx.lineTo(s.w / 2, 0);
      ctx.stroke();
    },
  }),
  city({
    id: 'city-workshop',
    name: 'מוסך',
    size: { w: 16, d: 12, h: 6 },
    resize: { w: [8, 30], d: [8, 20], h: [4.5, 8] },
    colors: [WALL('#8f9aa3'), slot('door', 'דלתות', '#3d6f9e')],
    tags: ['מוסך', 'סדנה', 'תעשייה', 'רכב'],
    make: buildWorkshop,
    plan: flatPlan(),
  }),
  city({
    id: 'city-parking-garage',
    name: 'חניון קומות',
    size: { w: 44, d: 34, h: 12 },
    resize: { w: [30, 70], d: [24, 50], h: [6.5, 19] },
    colors: [WALL('#cfcac0')],
    tags: ['חניון', 'חניה', 'רכב', 'קומות'],
    make: buildParkingGarage,
    plan: (ctx, s) => {
      planRoof(ctx, s.w, s.d, '#8d8b86', [[0, 0, s.w - 11.2, s.d - 11.2, '#a9a6a0'], [s.w / 2 - 2.4, s.d / 2 - 2.4, 3.6, 3.6, '#e9e6df']]);
    },
  }),
  city({
    id: 'city-kiosk',
    name: 'קיוסק',
    size: { w: 3.2, d: 2.6, h: 3.2 },
    resize: { w: [2.6, 5], d: [2.2, 3.5], h: [2.8, 3.6] },
    colors: [WALL('#2f6b4f'), slot('awning', 'סוכך', '#b8433a')],
    tags: ['קיוסק', 'פיצוציה', 'ממתקים', 'רחוב'],
    make: buildKiosk,
    plan: (ctx, s, c) => planRoof(ctx, s.w, s.d, c.wall, [[0, s.d / 2 - 0.35, s.w, 0.7, c.awning]]),
  }),
  city({
    id: 'city-billboard',
    name: 'שלט פרסומת',
    size: { w: 6, d: 0.8, h: 7 },
    resize: { w: [3, 10], d: [0.6, 1.2], h: [4, 9] },
    tags: ['שלט', 'פרסומת', 'מודעה', 'רחוב'],
    make: (id, s) => buildBillboard(id, s),
    physics: { body: 'static', material: 'metal' },
    plan: (ctx, s) => {
      ctx.fillStyle = '#5d6266';
      ctx.fillRect(-s.w / 2, -0.15, s.w, 0.3);
      ctx.fillStyle = '#f2c14e';
      ctx.fillRect(-s.w / 2 + 0.2, -0.08, s.w - 0.4, 0.16);
    },
  }),
  // ---- ground ----
  city({
    id: 'city-paving',
    name: 'ריצוף רחבה',
    group: GROUND_GROUP,
    size: { w: 6, d: 6, h: 0.03 },
    resize: { w: [0.5, 400], d: [0.5, 400], h: [0.02, 0.1] },
    tags: ['ריצוף', 'רחבה', 'מדרכה', 'אבנים משתלבות'],
    make: (id, s) => buildPatch(id, s, 'paving'),
    plan: (ctx, s) => drawPatch(ctx, s, 'paving'),
    walkable: true,
    physics: { body: 'none' },
  }),
  city({
    id: 'city-lawn',
    name: 'מדשאה',
    group: GROUND_GROUP,
    size: { w: 6, d: 6, h: 0.03 },
    resize: { w: [0.5, 400], d: [0.5, 400], h: [0.02, 0.1] },
    tags: ['דשא', 'מדשאה', 'גינה', 'פארק'],
    make: (id, s) => buildPatch(id, s, 'lawn'),
    plan: (ctx, s) => drawPatch(ctx, s, 'lawn'),
    walkable: true,
    physics: { body: 'none' },
  }),
  city({
    id: 'city-asphalt',
    name: 'משטח אספלט',
    group: GROUND_GROUP,
    size: { w: 6, d: 6, h: 0.03 },
    resize: { w: [0.5, 400], d: [0.5, 400], h: [0.02, 0.1] },
    tags: ['אספלט', 'כביש', 'חצר', 'משטח'],
    make: (id, s) => buildPatch(id, s, 'asphalt'),
    plan: (ctx, s) => drawPatch(ctx, s, 'asphalt'),
    walkable: true,
    physics: { body: 'none' },
  }),
  city({
    id: 'city-parking-lot',
    name: 'מגרש חניה',
    group: GROUND_GROUP,
    size: { w: 30, d: 16, h: 0.15 },
    resize: { w: [6, 300], d: [6, 300], h: [0.03, 0.2] },
    tags: ['חניה', 'חניון', 'מכוניות', 'אספלט'],
    make: (id, s) => buildParkingLot(id, s),
    plan: (ctx, s) => drawPatch(ctx, s, 'parking'),
    walkable: true,
    physics: { body: 'none' },
  }),
  city({
    id: 'city-car',
    name: 'רכב חונה',
    group: GROUND_GROUP,
    size: { w: 1.8, d: 4.5, h: 1.45 },
    resize: { w: [1.6, 2.1], d: [3.6, 5.2], h: [1.3, 2] },
    colors: [slot('body', 'צבע', '#8c9196')],
    tags: ['מכונית', 'רכב', 'חונה', 'חניה'],
    make: buildParkedCar,
    plan: drawParkedCar,
    physics: { body: 'static', material: 'metal' },
  }),
];

function planRoofAt(ctx: CanvasRenderingContext2D, x: number, z: number, w: number, d: number, fill: string): void {
  ctx.save();
  ctx.translate(x, z);
  planRoof(ctx, w, d, fill);
  ctx.restore();
}
