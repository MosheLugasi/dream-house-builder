import { useState } from 'react';
import { audio } from '../audio';
import { useMiniGame } from '../game/minigames/store';
import { HOLIDAYS, holidayAt, holidayInfo, seasonAt, SEASONS, type Season } from '../model/calendar/holidays';
import { pickFestive, useFestive, type Pick } from '../store/festive';
import { useParty } from '../store/party';
import { Modal } from './Dialogs';
import './festive.css';

interface Host {
  startParty(): void;
  cutCake(): void;
  endParty(): void;
}

/** On tours: which holiday or season the houses are decorated for, and the way to change it or switch it off. */
export function FestiveChip({ engine }: { engine: Host | null }) {
  const now = useFestive((s) => s.now);
  const pick = useFestive((s) => s.pick);
  const party = useParty();
  const gaming = useMiniGame((s) => !!s.active);
  const [open, setOpen] = useState(false);
  const worn = !now ? { icon: '🏠', name: 'בלי קישוטים' } : now.holiday ? holidayInfo(now.holiday) : SEASONS[now.season];
  return (
    <>
      <button className={`chip festive-chip ${now?.holiday ? 'on' : ''}`} onClick={() => setOpen(true)} title="חגים, עונות ומסיבה" aria-label={`קישוטים: ${worn.name}`}>
        {worn.icon} <span className="chip-label">{worn.name}</span>
      </button>
      {party.phase === 'on' && !party.cake && (
        <button className="chip on" onClick={() => engine?.cutCake()}>
          🎂 לחתוך את העוגה
        </button>
      )}
      {party.phase === 'on' && (
        <button className="chip party-chip" onClick={() => engine?.endParty()} title="השכנים הולכים הביתה">
          👋 לסיים את המסיבה
        </button>
      )}
      {open && <FestiveDialog pick={pick} party={party.phase === 'off' && !gaming ? () => engine?.startParty() : null} onClose={() => setOpen(false)} />}
    </>
  );
}

function FestiveDialog({ pick, party, onClose }: { pick: Pick; /** null: there is one already */ party: (() => void) | null; onClose: () => void }) {
  const today = holidayAt(new Date());
  const season = SEASONS[seasonAt(new Date())];
  const choose = (p: Pick) => {
    pickFestive(p);
    audio.play(p === 'off' ? 'click' : 'success', { volume: 0.6 });
    onClose();
  };
  const card = (id: Pick, icon: string, name: string, note?: string) => (
    <button key={id} className={`festive-card ${pick === id ? 'on' : ''}`} aria-pressed={pick === id} onClick={() => choose(id)}>
      <span>{icon}</span>
      <strong>{name}</strong>
      {note && <small>{note}</small>}
    </button>
  );
  return (
    <Modal title="🎉 חגים ועונות" onClose={onClose}>
      {party && (
        <button
          className="festive-card festive-party"
          onClick={() => {
            onClose();
            party();
          }}
        >
          <span>🎈</span>
          <strong>מסיבת שכנים עכשיו!</strong>
          <small>שולחן עם עוגה, מוזיקה ושכנים שבאים לרקוד. בחוץ, קרוב אליכם</small>
        </button>
      )}
      <h4>הקישוטים ליד הדלתות</h4>
      <div className="festive-grid two">
        {card('auto', '📅', 'לפי התאריך', `היום: ${today ? today.holiday.name : season.name}`)}
        {card('off', '🏠', 'בלי קישוטים')}
      </div>
      <h4>או לבחור חג</h4>
      <div className="festive-grid">{HOLIDAYS.map((h) => card(h.id, h.icon, h.name))}</div>
      <h4>או עונה</h4>
      <div className="festive-grid four">{(Object.keys(SEASONS) as Season[]).map((s) => card(s, SEASONS[s].icon, SEASONS[s].name))}</div>
      <p className="note">הקישוטים מופיעים ליד דלתות הבתים בזמן הסיור. הם לא משנים את הבתים שבניתם.</p>
    </Modal>
  );
}
