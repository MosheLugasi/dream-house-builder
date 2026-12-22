import { useRef, useState } from 'react';
import { giveHouse, openFile } from '../store/gift';

/** "Give it to a friend": the house as a file. */
export function GiveHouse({ id }: { id: string }) {
  const [busy, setBusy] = useState(false);
  return (
    <div className="give-house">
      <button
        className="btn block"
        disabled={busy}
        onClick={async () => {
          setBusy(true);
          await giveHouse(id);
          setBusy(false);
        }}
      >
        🎁 לתת את הבית לחבר
      </button>
      <p className="note">יורד קובץ עם הבית והגינה, בלי שמות ובלי המשפחה שגרה בו.</p>
    </div>
  );
}

/** "A house from a friend": choose the file. */
export function OpenGift() {
  const ref = useRef<HTMLInputElement>(null);
  return (
    <>
      <button className="gift-card" onClick={() => ref.current?.click()}>
        <i>🎁</i>
        <span>
          <strong>קיבלתי בית מחבר</strong>
          <small>בוחרים את הקובץ, והבית עומד בשכונה</small>
        </span>
      </button>
      <input
        ref={ref}
        type="file"
        accept=".json,application/json"
        hidden
        onChange={(e) => {
          const file = e.target.files?.[0];
          e.target.value = '';
          if (file) void openFile(file);
        }}
      />
    </>
  );
}
