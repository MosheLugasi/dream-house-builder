import { lazy, Suspense, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { loadPart } from '../assets/loadPart';
import { report, useProgress } from '../game/progress';
import { useFamily } from '../game/residents/store';
import { calledOf, FAMILY_ICONS, heightOf, heightRange, HOBBIES, isChild, MAX_HOBBIES, MAX_MEMBERS, newMember, roleOf, ROLES, useOwn, type OwnMember, type Role } from '../game/residents/own';
import { closeOwn, deleteOwn, homeOf, moveIn, useHomeMood } from '../store/family';
import { Icon } from './icons';
import { Optional } from './Optional';
import { Portrait } from './Portrait';

const CharacterCreator = lazy(() => loadPart(() => import('./CharacterCreator')).then((m) => ({ default: m.CharacterCreator })));

/** The player's own family: who is in it, what they are called, how they look and what they love. */
export default function FamilyEditor() {
  const id = useFamily((s) => s.editing);
  const family = useOwn((s) => s.families.find((f) => f.id === id));
  const mine = useProgress((s) => s.look);
  const setMine = useProgress((s) => s.setLook);
  const here = useHomeMood((s) => s.family?.id);
  const [at, setAt] = useState<string | null>(null);
  const [dressing, setDressing] = useState(false);
  const [sure, setSure] = useState(false);
  const card = useRef<HTMLElement>(null);
  const people = family?.members ?? [];
  const m = people.find((x) => x.id === at) ?? people[people.length - 1];
  const busy = useRef(dressing);
  busy.current = dressing;
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !busy.current) closeOwn();
    };
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, []);
  if (!family) return null;

  const change = useOwn.getState().change;
  const set = (patch: Partial<OwnMember>) => m && change(family.id, { members: people.map((x) => (x.id === m.id ? { ...x, ...patch } : x)) });
  const pick = (who: string) => {
    setAt(who);
    // (on a phone what there is to say about them is further down)
    requestAnimationFrame(() => card.current?.scrollIntoView({ block: 'nearest', behavior: 'smooth' }));
  };
  const lookOf = (x: OwnMember) => (x.me ? mine : x.look);
  const add = (role: Role) => {
    const n = newMember(role, people, mine);
    change(family.id, { members: [...people, n] });
    setAt(n.id);
  };
  const love = (h: OwnMember['hobbies'][number]) => m && set({ hobbies: m.hobbies.includes(h) ? m.hobbies.filter((x) => x !== h) : [...m.hobbies, h].slice(-MAX_HOBBIES) });
  const lives = here === family.id;
  const elsewhere = lives ? null : homeOf(family.id);
  const live = () => {
    closeOwn();
    moveIn(family.id);
  };
  const [lo, hi] = m ? heightRange(m) : [1, 2];

  return createPortal(
    <div className="modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && closeOwn()}>
      <div className="modal fe" role="dialog" aria-label="המשפחה שלי" dir="rtl">
        <header>
          <input className="fe-name" type="text" value={family.name} maxLength={22} placeholder="המשפחה שלי" aria-label="שם המשפחה" onChange={(e) => change(family.id, { name: e.target.value })} />
          <button className="icon-btn" onClick={closeOwn} aria-label="סגירה">
            <Icon name="close" />
          </button>
        </header>
        <div className="fe-body">
          <div className="fe-icons" role="group" aria-label="סמל המשפחה">
            {FAMILY_ICONS.map((i) => (
              <button key={i} type="button" className={family.icon === i ? 'on' : ''} aria-pressed={family.icon === i} onClick={() => change(family.id, { icon: i })}>
                {i}
              </button>
            ))}
          </div>
          {people.length > 0 && (
            <div className="fe-people" role="group" aria-label="מי במשפחה">
              {people.map((x) => (
                <button key={x.id} type="button" className={x === m ? 'on' : ''} aria-pressed={x === m} onClick={() => pick(x.id)}>
                  <Portrait look={lookOf(x)} grey={x.senior} />
                  <span>{calledOf(x)}</span>
                </button>
              ))}
            </div>
          )}
          {people.length < MAX_MEMBERS && (
            <div className="fe-add">
              <strong>{people.length ? 'מי עוד?' : 'מי במשפחה?'}</strong>
              {ROLES.filter((r) => r.id !== 'me' || !people.some((x) => x.me)).map((r) => (
                <button key={r.id} type="button" onClick={() => add(r.id)} aria-label={`להוסיף: ${r.label}`}>
                  <i>{r.icon}</i>
                  {r.label}
                </button>
              ))}
            </div>
          )}
          {m && (
            <section className="fe-one" key={m.id} ref={card}>
              <div className="fe-face">
                <Portrait look={lookOf(m)} grey={m.senior} />
                <button type="button" className="btn" onClick={() => setDressing(true)}>
                  🎨 לעצב
                </button>
              </div>
              <div className="fe-fields">
                <label className="fe-field">
                  <span>איך קוראים?</span>
                  <input type="text" value={m.name} maxLength={14} placeholder={ROLES.find((r) => r.id === roleOf(m))!.label} onChange={(e) => set({ name: e.target.value })} />
                </label>
                {m.me ? (
                  <p className="note">זו הדמות שלך: את הבית היא מבקרת איתך, ומיטה מחכה לה.</p>
                ) : (
                  <label className="fe-field">
                    <span>גובה</span>
                    <input type="range" min={lo} max={hi} step={0.02} value={heightOf(m)} aria-label="גובה" onChange={(e) => set({ look: { ...m.look, height: Number(e.target.value) } })} />
                    <em>{Math.round(heightOf(m) * 100)} ס"מ</em>
                  </label>
                )}
                <div className="fe-loves" role="group" aria-label="מה אוהבים">
                  <span>מה אוהבים? (עד {MAX_HOBBIES})</span>
                  {HOBBIES.filter((h) => !h.adult || !isChild({ look: lookOf(m) })).map((h) => (
                    <button key={h.id} type="button" className={m.hobbies.includes(h.id) ? 'on' : ''} aria-pressed={m.hobbies.includes(h.id)} onClick={() => love(h.id)}>
                      {h.icon} {h.label}
                    </button>
                  ))}
                </div>
                <button type="button" className="link fe-out" onClick={() => change(family.id, { members: people.filter((x) => x !== m) })}>
                  להוציא את {calledOf(m)} מהמשפחה
                </button>
              </div>
            </section>
          )}
        </div>
        <footer>
          <small>🔒 השמות והדמויות נשמרים רק במחשב הזה</small>
          {people.length > 0 &&
            (sure ? (
              <button type="button" className="btn danger" onClick={() => (deleteOwn(family.id), closeOwn())}>
                כן, למחוק את המשפחה
              </button>
            ) : (
              <button type="button" className="icon-btn" title="מחיקת המשפחה" aria-label="מחיקת המשפחה" onClick={() => setSure(true)}>
                <Icon name="trash" />
              </button>
            ))}
          {lives ? (
            <button type="button" className="btn primary" onClick={closeOwn}>
              ✓ סיום
            </button>
          ) : (
            <button type="button" className="btn primary" disabled={!people.length} title={elsewhere ? `גרים עכשיו ב״${elsewhere}״` : undefined} onClick={live}>
              🔑 לעבור לגור כאן
            </button>
          )}
        </footer>
      </div>
      {dressing && m && (
        <Optional>
          <Suspense fallback={null}>
            <CharacterCreator
              title={m.me ? undefined : `המראה של ${calledOf(m)}`}
              look={lookOf(m)}
              onChange={(look) => {
                if (!m.me) return set({ look });
                setMine(look);
                // (beds and hobbies go by who the player is)
                set({ look });
              }}
              onClose={() => {
                if (m.me) report('avatar-changed');
                setDressing(false);
              }}
            />
          </Suspense>
        </Optional>
      )}
    </div>,
    document.body,
  );
}
