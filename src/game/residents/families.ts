/**
 * The families that look for a home. Original characters; every look is modest (`modestLook`). A family's
 * wishes are rules over the house (wishes.ts); its members have hobbies that steer their day (day.ts).
 */
import type { CharacterLook } from '../../render3d/characterTypes';
import * as W from './wishes';
import type { Wish } from './wishes';

export type Hobby = 'cook' | 'read' | 'piano' | 'music' | 'garden' | 'work' | 'tv' | 'play' | 'sport' | 'pets' | 'coffee' | 'swim';

export interface Member {
  id: string;
  name: string;
  age: 'child' | 'adult' | 'senior';
  look: CharacterLook;
  hobbies: Hobby[];
}

export interface Family {
  id: string;
  name: string;
  icon: string;
  /** one short line under the name */
  about: string;
  /** what they say when they move in */
  hello: string;
  members: Member[];
  wishes: Wish[];
}

type Dress = Partial<CharacterLook> & Pick<CharacterLook, 'top' | 'bottom'>;
const base = { skin: '#e8b996', hair: '#4a2f1d', shoes: '#4b4640', accessory: 'none' } as const;
const woman = (d: Dress): CharacterLook => ({ ...base, body: 'woman', hairStyle: 'long', topStyle: 'longsleeve', bottomStyle: 'skirt', ...d });
const man = (d: Dress): CharacterLook => ({ ...base, body: 'man', hairStyle: 'short', topStyle: 'longsleeve', bottomStyle: 'pants', ...d });
const girl = (d: Dress): CharacterLook => ({ ...base, body: 'girl', hairStyle: 'ponytail', topStyle: 'longsleeve', bottomStyle: 'skirt', shoes: '#f4f4f2', ...d });
const boy = (d: Dress): CharacterLook => ({ ...base, body: 'boy', hairStyle: 'short', topStyle: 'tshirt', bottomStyle: 'pants', shoes: '#f4f4f2', ...d });

export const FAMILIES: Family[] = [
  {
    id: 'alon',
    name: 'משפחת אלון',
    icon: '👨‍👩‍👧‍👦',
    about: 'הורים, שני ילדים – והרבה משחקים',
    hello: 'איזה כיף! אנחנו ארבעה, והילדים כבר בחרו מי ישן איפה.',
    members: [
      { id: 'tamar', name: 'תמר', age: 'adult', hobbies: ['read', 'garden', 'coffee'], look: woman({ top: '#2f7f79', bottom: '#33415c', hair: '#5a3620', hairStyle: 'bun' }) },
      { id: 'itay', name: 'איתי', age: 'adult', hobbies: ['cook', 'tv', 'work'], look: man({ top: '#c9643b', bottom: '#3a4250', face: 1 }) },
      { id: 'noa', name: 'נועה', age: 'child', hobbies: ['play', 'read', 'pets'], look: girl({ top: '#e46a8e', bottom: '#4a5f94', height: 1.34 }) },
      { id: 'uri', name: 'אורי', age: 'child', hobbies: ['play', 'tv', 'pets'], look: boy({ top: '#f0b429', bottom: '#40618c', hairStyle: 'curly', height: 1.16 }) },
    ],
    wishes: [W.frontDoor, W.beds(4), W.kitchen, W.bathrooms(1), W.table(4), W.sofa, W.kidsRooms(1, 'חדר ילדים משלהם'), W.toys(2), W.swing, W.pet('dog', 'כלב או חתול במשפחה', '🐶', 'pet-dog')],
  },
  {
    id: 'lavi',
    name: 'סבתא זהבה וסבא יעקב',
    icon: '👵👴',
    about: 'אוהבים שקט, ספרים וגינה – ונכדים בשבת',
    hello: 'כמה נעים כאן. בשבת כולם באים אלינו לאכול!',
    members: [
      { id: 'zehava', name: 'סבתא זהבה', age: 'senior', hobbies: ['cook', 'garden', 'coffee'], look: woman({ top: '#8d6bb0', bottom: '#4b4558', hair: '#d8d4cf', hairStyle: 'bun', accessory: 'glasses', build: 'heavy', height: 1.6 }) },
      { id: 'yaakov', name: 'סבא יעקב', age: 'senior', hobbies: ['read', 'garden', 'tv'], look: man({ top: '#5e7f58', bottom: '#5a5348', hair: '#e4e1dc', accessory: 'hat', face: 5, height: 1.7 }) },
    ],
    wishes: [W.frontDoor, W.beds(2), W.kitchen, W.bathrooms(1), W.guests, W.groundBed, W.books, W.trees(5), W.gardenSeat, W.fireplace],
  },
  {
    id: 'tzlil',
    name: 'משפחת צליל',
    icon: '🎵',
    about: 'מנגנים, מציירים ושרים – כל היום',
    hello: 'האקוסטיקה פה מושלמת! מי רוצה לשמוע שיר?',
    members: [
      { id: 'liat', name: 'ליאת', age: 'adult', hobbies: ['piano', 'read', 'coffee'], look: woman({ top: '#b83e4d', bottom: '#2f3140', hair: '#20140e', hairStyle: 'curly', skin: '#c68a5f' }) },
      { id: 'gal', name: 'גל', age: 'adult', hobbies: ['music', 'cook', 'tv'], look: man({ top: '#37516e', bottom: '#4a4038', hair: '#20140e', hairStyle: 'curly', skin: '#b87a50', face: 3 }) },
      { id: 'michael', name: 'מיכאל', age: 'child', hobbies: ['music', 'piano', 'play'], look: boy({ top: '#4fa3a0', bottom: '#3a3f4b', hair: '#20140e', hairStyle: 'curly', skin: '#c68a5f', height: 1.42 }) },
    ],
    wishes: [W.frontDoor, W.beds(3), W.kitchen, W.bathrooms(1), W.table(4), W.piano, W.instruments(2), W.quietSofa, W.art(3), W.balcony],
  },
  {
    id: 'rotem',
    name: 'משפחת רותם',
    icon: '👨‍👩‍👧‍👧',
    about: 'חמישה בבית אחד: צריך הרבה מקום!',
    hello: 'וואו, כמה חדרים! סוף סוף לא עומדים בתור למקלחת.',
    members: [
      { id: 'yael', name: 'יעל', age: 'adult', hobbies: ['work', 'cook', 'garden'], look: woman({ top: '#3e6fb0', bottom: '#3d3a45', accessory: 'headscarf', accessoryColor: '#d9b36c' }) },
      { id: 'amir', name: 'אמיר', age: 'adult', hobbies: ['cook', 'sport', 'tv'], look: man({ top: '#4c5563', bottom: '#2f3947', accessory: 'kippah', face: 3, build: 'athletic' }) },
      { id: 'shaked', name: 'שקד', age: 'child', hobbies: ['read', 'play', 'music'], look: girl({ top: '#7a62c9', bottom: '#37405a', hairStyle: 'braids', height: 1.45 }) },
      { id: 'maya', name: 'מאיה', age: 'child', hobbies: ['play', 'pets', 'swim'], look: girl({ top: '#f08a4b', bottom: '#5a7f5c', hairStyle: 'curly', height: 1.28 }) },
      { id: 'ido', name: 'עידו', age: 'child', hobbies: ['play', 'tv', 'garden'], look: boy({ top: '#53a653', bottom: '#4d5870', height: 1.1 }) },
    ],
    wishes: [W.frontDoor, W.beds(5), W.kitchen, W.bathrooms(1), W.table(6), W.bathrooms(2), W.parentsRoom, W.kidsRooms(2, 'שני חדרי ילדים'), W.bigLiving(25), W.washing, W.grill],
  },
  {
    id: 'gefen',
    name: 'אורנה ויונתן גפן',
    icon: '💻',
    about: 'עובדים מהבית ומגדלים צמחים',
    hello: 'שולחן עם אור טבעי? אנחנו לא יוצאים מפה לעולם!',
    members: [
      { id: 'orna', name: 'אורנה', age: 'adult', hobbies: ['work', 'garden', 'read'], look: woman({ top: '#d0a53c', bottom: '#4c4a42', hair: '#8a4a25', hairStyle: 'bob', accessory: 'glasses' }) },
      { id: 'yonatan', name: 'יונתן', age: 'adult', hobbies: ['work', 'sport', 'coffee'], look: man({ top: '#6b8f9c', bottom: '#37414a', hair: '#2b1c12', build: 'slim' }) },
    ],
    wishes: [W.frontDoor, W.beds(2), W.kitchen, W.bathrooms(1), W.table(2), W.homeOffice(2), W.brightLiving, W.plants(4), W.books, W.workout],
  },
  {
    id: 'yam',
    name: 'משפחת ים',
    icon: '🏊',
    about: 'ספורטאים שאוהבים מים ושמש',
    hello: 'מי קופץ ראשון למים?!',
    members: [
      { id: 'shachar', name: 'שחר', age: 'adult', hobbies: ['sport', 'swim', 'work'], look: woman({ top: '#2f9fc4', bottom: '#28374b', bottomStyle: 'pants', hair: '#a4703a', hairStyle: 'ponytail', build: 'athletic' }) },
      { id: 'nir', name: 'ניר', age: 'adult', hobbies: ['swim', 'sport', 'cook'], look: man({ top: '#e2703a', bottom: '#2c4152', topStyle: 'tshirt', build: 'athletic', hairStyle: 'buzz' }) },
      { id: 'dolev', name: 'דולב', age: 'child', hobbies: ['swim', 'play', 'tv'], look: boy({ top: '#3dbbd3', bottom: '#2f4a66', hair: '#a4703a', height: 1.38 }) },
    ],
    wishes: [W.frontDoor, W.beds(3), W.kitchen, W.bathrooms(1), W.table(4), W.pool, W.workout, W.gardenSeat, W.aquarium, W.sofa],
  },
  {
    id: 'erez',
    name: 'משפחת ארז',
    icon: '🐾',
    about: 'איפה שיש חיות – שם הבית',
    hello: 'הכלב כבר מצא את הפינה שלו. אנחנו נשארים!',
    members: [
      { id: 'hila', name: 'הילה', age: 'adult', hobbies: ['pets', 'garden', 'read'], look: woman({ top: '#6d9b4c', bottom: '#5b4a3a', hair: '#c79a5a', hairStyle: 'braids' }) },
      { id: 'omer', name: 'עומר', age: 'adult', hobbies: ['cook', 'pets', 'music'], look: man({ top: '#a34f3a', bottom: '#40403c', topStyle: 'hoodie', face: 5 }) },
      { id: 'alma', name: 'עלמה', age: 'child', hobbies: ['pets', 'play', 'garden'], look: girl({ top: '#f2b6c6', bottom: '#6a8a5a', hair: '#c79a5a', hairStyle: 'long', height: 1.24 }) },
    ],
    wishes: [W.frontDoor, W.beds(3), W.kitchen, W.bathrooms(1), W.table(4), W.pet('dog', 'כלב, חתול או חיה אחרת', '🐕', 'pet-dog-golden'), W.petCorner, W.trees(3), W.aquarium, W.secondFloor],
  },
  {
    id: 'students',
    name: 'ניצן, עדי ורוני',
    icon: '🎓',
    about: 'שלוש חברות מהאוניברסיטה בדירה אחת',
    hello: 'כל אחת בחדר שלה, וכולן במטבח. מושלם!',
    members: [
      { id: 'nitzan', name: 'ניצן', age: 'adult', hobbies: ['work', 'music', 'coffee'], look: woman({ top: '#ef8f6b', bottom: '#46507a', hair: '#2b1c12', hairStyle: 'ponytail', build: 'slim' }) },
      { id: 'adi', name: 'עדי', age: 'adult', hobbies: ['read', 'work', 'cook'], look: woman({ top: '#4f8f86', bottom: '#5b4a68', hair: '#7a3a1c', hairStyle: 'curly', skin: '#d9a47a', accessory: 'glasses' }) },
      { id: 'roni', name: 'רוני', age: 'adult', hobbies: ['tv', 'play', 'sport'], look: woman({ top: '#8a72c4', bottom: '#3a4a5a', hair: '#d8b06a', hairStyle: 'long' }) },
    ],
    wishes: [W.frontDoor, W.beds(3), W.kitchen, W.bathrooms(1), W.table(3), W.ownRooms(3), W.quietSofa, W.homeOffice(2), W.playroom, W.art(2)],
  },
];

export const familyById = (id: string | undefined): Family | undefined => (id ? FAMILIES.find((f) => f.id === id) : undefined);
