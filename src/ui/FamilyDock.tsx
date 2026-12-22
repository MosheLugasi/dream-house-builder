import { useEffect } from 'react';
import type { Family } from '../game/residents/families';
import { useFamily } from '../game/residents/store';
import type { Happiness, WishState } from '../game/residents/wishes';
import { fits, FAMILIES, grant, homeOf, moveIn, useHomeMood, watchHome } from '../store/family';
import { useStore } from '../store/store';

function Hearts({ n }: { n: number }) {
  return (
    <span className="hearts" aria-label={`${n} לבבות מתוך 5`} dir="rtl">
      {[1, 2, 3, 4, 5].map((i) => (
        <i key={i} className={n >= i ? 'full' : n >= i - 0.5 ? 'half' : ''}>
          ♥
        </i>
      ))}
    </span>
  );
}

const KIND_ACTION: Record<string, string> = { item: 'להוסיף', furnish: 'לרהט', room: 'לבנות', window: 'להוסיף', door: 'להוסיף', level: 'להוסיף קומה', balcony: 'להוסיף' };

function WishRow({ s }: { s: WishState }) {
  const facts = useHomeMood((m) => m.facts);
  const fix = facts && !s.done ? s.wish.fix(facts) : null;
  return (
    <li className={s.done ? 'done' : ''}>
      <span className="w-icon">{s.done ? '✅' : s.wish.icon}</span>
      <span className="w-text">
        {s.wish.text}
        {!s.done && s.need > 1 && (
          <span className="w-bar" title={`${s.have} מתוך ${s.need}`}>
            <i style={{ width: `${(s.have / s.need) * 100}%` }} />
          </span>
        )}
      </span>
      {fix && (
        <button className="btn" onClick={() => grant(fix)}>
          {KIND_ACTION[fix.do]}
        </button>
      )}
    </li>
  );
}

function FamilyCard({ f, fit }: { f: Family; fit: Happiness | null }) {
  const lives = homeOf(f.id);
  return (
    <button className="family-card" onClick={() => moveIn(f.id)}>
      <span className="f-icon">{f.icon}</span>
      <span className="f-body">
        <strong>{f.name}</strong>
        <small>{f.about}</small>
        {lives ? <small className="f-lives">גרים עכשיו ב״{lives}״</small> : fit && <Hearts n={fit.hearts} />}
      </span>
      <span className="f-go">🔑</span>
    </button>
  );
}

/** "Who lives here": the chip on the plan / the 3D view, and the panel with the families or the family's wishes. */
export default function FamilyDock() {
  const open = useFamily((s) => s.open);
  const { family, facts, mood } = useHomeMood();
  useEffect(() => watchHome(), []);
  const set = useFamily.getState().set;
  // (schools and shops have no tenants)
  if (!facts?.rooms.length || (!family && (facts.building.kind ?? 'house') !== 'house')) return null;
  const visit = () => {
    set({ open: false });
    useStore.getState().setMode('walk');
  };
  const wishes = mood ? [...mood.states].sort((a, b) => Number(a.done) - Number(b.done) || Number(!!b.wish.basic) - Number(!!a.wish.basic)) : [];
  return (
    <div className={`family-dock ${open ? 'open' : ''}`}>
      <button className={`family-chip ${family ? '' : 'new'}`} aria-expanded={open} onClick={() => set({ open: !open })}>
        {family && mood ? (
          <>
            <span>{family.icon}</span>
            <strong>{family.name}</strong>
            <Hearts n={mood.hearts} />
          </>
        ) : (
          <>
            <span>🔑</span>
            <strong>מי יגור כאן?</strong>
          </>
        )}
      </button>
      {open && (
        <section className="family-panel" aria-label={family ? family.name : 'מי יגור כאן?'}>
          <header>
            <div>
              <h3>{family ? `${family.icon} ${family.name}` : 'איזו משפחה תגור בבית?'}</h3>
              <small>{family ? family.about : 'בוחרים משפחה – והיא עוברת לגור כאן באמת'}</small>
            </div>
            <button className="icon-btn" aria-label="סגירה" onClick={() => set({ open: false })}>
              ✕
            </button>
          </header>
          {family && mood ? (
            <>
              <div className="f-mood">
                <Hearts n={mood.hearts} />
                <span>{mood.dream ? '🏰 בית חלומות!' : `${mood.done} מתוך ${mood.total} משאלות`}</span>
              </div>
              <button className="btn primary f-visit" onClick={visit}>
                🚶 לבקר אותם בבית
              </button>
              <ul className="wish-list">
                {wishes.map((s) => (
                  <WishRow key={s.wish.id} s={s} />
                ))}
              </ul>
              <button className="btn f-out" onClick={() => moveIn(null)}>
                להזמין משפחה אחרת
              </button>
            </>
          ) : (
            <div className="family-list">
              {FAMILIES.map((f) => (
                <FamilyCard key={f.id} f={f} fit={fits(facts, f)} />
              ))}
            </div>
          )}
        </section>
      )}
    </div>
  );
}
