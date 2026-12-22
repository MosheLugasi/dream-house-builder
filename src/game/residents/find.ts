import { FAMILIES, type Family } from './families';
import { asFamily, useOwn } from './own';

/** The family of an id: one of the ready ones, or one the player made in this browser. */
export function familyById(id: string | undefined): Family | undefined {
  if (!id) return undefined;
  const own = id.startsWith('own-') ? useOwn.getState().families.find((f) => f.id === id) : undefined;
  // (a family whose last member was taken out is not anybody)
  return own ? (own.members.length ? asFamily(own) : undefined) : FAMILIES.find((f) => f.id === id);
}
