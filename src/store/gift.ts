import { audio } from '../audio';
import { loadPart } from '../assets/loadPart';
import { showOnMap } from '../editor2d/look';
import { parseProject, saveFile } from '../io/storage';
import { useProgress } from '../game/progress';
import { currentBuilding, openBackup, useStore } from './store';
import { useGarage } from '../craft/garage';
import { useWorkshop } from './workshop';

/** One house for a friend: as a file, by hand; nothing is sent anywhere (io/houseFile.ts). */
const houseFile = () => loadPart(() => import('../io/houseFile'));

const MAX = 40_000_000;

const tell = (text: string) => useProgress.getState().setFlash(text);

/** Save a building as a file to give away. */
export async function giveHouse(id: string): Promise<void> {
  try {
    const { packHouse } = await houseFile();
    const { project } = useStore.getState();
    const b = project.buildings.find((x) => x.id === id);
    if (!b) return;
    saveFile(packHouse(b, project), 'בית-במתנה.dreamhouse.json');
    tell('🎁 הקובץ ״בית-במתנה״ ירד למחשב. תנו אותו לחבר, והוא יפתח אותו ב״פתיחת קובץ״');
  } catch (err) {
    tell(messageOf(err));
  }
}

const messageOf = (err: unknown): string => (err instanceof Error && /[א-ת]/.test(err.message) ? err.message : 'לא הצלחנו. נסו שוב');

/** Open a file from the computer: a whole project, or a house from a friend. */
export async function openFile(file: File): Promise<void> {
  try {
    tell(await open(file));
  } catch (err) {
    tell(messageOf(err));
  }
}

async function open(file: File): Promise<string> {
  if (file.size > MAX) return 'הקובץ גדול מדי';
  const raw = await file.text();
  if (/"format"\s*:\s*"dream-house-builder-house"/.test(raw.slice(0, 300))) return openHouse(raw);
  if (/"format"\s*:\s*"dream-house-builder-vehicle"/.test(raw.slice(0, 300))) return openCraft(raw);
  return `הקובץ נפתח: "${openBackup(parseProject(raw))}"`;
}

/** A vehicle from a friend goes into the garage of this browser, and the workshop shows it. */
async function openCraft(raw: string): Promise<string> {
  const { readCraft } = await loadPart(() => import('../craft/file'));
  const d = readCraft(raw);
  if (!useGarage.getState().put(d)) return 'המוסך מלא. מחקו כלי ישן בסדנה ונסו שוב';
  useWorkshop.getState().show(d.id);
  return `🎁 ״${d.name}״ נכנס למוסך שלכם!`;
}

/** Put a house from a file on free ground near the house that is being built (one undo step). The text to show. */
export async function openHouse(raw: string): Promise<string> {
  const { readHouse, settle } = await houseFile();
  const house = readHouse(raw);
  const { project } = useStore.getState();
  const here = currentBuilding(project);
  const placed = settle(project, house, { x: here.x, y: here.y });
  if (!placed) return 'אין בשכונה מקום פנוי לבית כזה. פנו מקום, או התחילו שכונה חדשה, ונסו שוב';
  const st = useStore.getState();
  st.update((d) => {
    d.buildings.push(placed.building);
    d.site.props.push(...placed.props);
  });
  st.setMode('site');
  st.select({ kind: 'building', id: placed.building.id });
  showOnMap(placed.building);
  audio.play('place');
  return '🎁 הבית מהחבר עומד בשכונה! לחצו עליו פעמיים כדי להיכנס';
}
