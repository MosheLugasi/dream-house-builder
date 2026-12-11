/**
 * Builds realistic bodies off the main thread (a module worker, see `service.ts`): `init` with the unpacked
 * humans.bin (+ hair.bin) bytes, then `build` messages with looks; every result goes back with its typed arrays transferred.
 */
import type { CharacterLook } from '../../characterTypes';
import { buildHumanArrays, humanKey, transferables } from './build';
import { HumanData } from './data';
import { HairData } from './hairData';

type Msg = { type: 'init'; bytes: Uint8Array; hair?: Uint8Array } | { type: 'build'; look: CharacterLook };

const scope = self as unknown as Worker;
let data: HumanData | null = null;

scope.onmessage = (e: MessageEvent<Msg>) => {
  const m = e.data;
  if (m.type === 'init') {
    data = new HumanData(m.bytes);
    if (m.hair) data.hair = new HairData(m.hair);
    return;
  }
  if (!data) {
    scope.postMessage({ key: humanKey(m.look), error: 'not initialised' });
    return;
  }
  try {
    const a = buildHumanArrays(data, m.look);
    scope.postMessage(a, transferables(a));
  } catch (err) {
    scope.postMessage({ key: humanKey(m.look), error: String(err) });
  }
};
