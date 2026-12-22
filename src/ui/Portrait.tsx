import type { CharacterLook } from '../render3d/characterTypes';

/** A small drawn portrait of a look (head and shoulders): no 3D, any number of them. */
export function Portrait({ look, grey }: { look: CharacterLook; /** wrinkles of a grandparent */ grey?: boolean }) {
  const { skin, hair, hairStyle: hs, top, accessory: acc } = look;
  const child = look.body === 'girl' || look.body === 'boy';
  const she = look.body === 'girl' || look.body === 'woman';
  const accent = look.accessoryColor ?? '#d9483b';
  const scarf = acc === 'headscarf';
  const long = hs === 'long' || hs === 'braids' || hs === 'ponytail';
  const eye = child ? 2.5 : 2.1;
  return (
    <svg viewBox="0 0 80 80" className="portrait" aria-hidden="true">
      {/* behind the head */}
      {!scarf && hs === 'long' && <path d="M22 34C20 14 60 14 58 34L61 60C52 64 28 64 19 60Z" fill={hair} />}
      {!scarf && hs === 'curly' && [[25, 26], [32, 17], [42, 15], [52, 20], [56, 30], [23, 37], [57, 40]].map(([x, y]) => <circle key={`${x}-${y}`} cx={x} cy={y} r="8.5" fill={hair} />)}
      {!scarf && hs === 'bob' && <path d="M22 33C20 13 60 13 58 33L59 47C54 50 26 50 21 47Z" fill={hair} />}
      {!scarf && hs === 'ponytail' && <path d="M54 22C68 22 68 44 62 56C58 50 60 38 52 32Z" fill={hair} />}
      {!scarf && hs === 'bun' && <circle cx="40" cy="12" r="8" fill={hair} />}
      {scarf && <path d="M21 34C19 13 61 13 59 34L62 58C50 64 30 64 18 58Z" fill={accent} />}
      {/* shoulders */}
      <path d="M10 80C10 62 24 57 40 57C56 57 70 62 70 80Z" fill={top} />
      <path d="M34 48H46V57C46 62 34 62 34 57Z" fill={skin} />
      <path d="M31 57.5C34 62.5 46 62.5 49 57.5L51 58.5C47 66 33 66 29 58.5Z" fill={top} stroke="rgba(0,0,0,0.13)" strokeWidth="0.8" />
      {/* the head */}
      <ellipse cx="25.6" cy="36" rx="2.6" ry="3.8" fill={skin} />
      <ellipse cx="54.4" cy="36" rx="2.6" ry="3.8" fill={skin} />
      <path d={child ? 'M26 32C26 19 54 19 54 32C54 44 48 51 40 51C32 51 26 44 26 32Z' : 'M26 31C26 18 54 18 54 31C54 45 47 53 40 53C33 53 26 45 26 31Z'} fill={skin} />
      <circle cx="34" cy="35" r={eye} fill={look.eyes ?? '#4a3020'} />
      <circle cx="46" cy="35" r={eye} fill={look.eyes ?? '#4a3020'} />
      <circle cx="34.8" cy="34.2" r="0.75" fill="#fff" />
      <circle cx="46.8" cy="34.2" r="0.75" fill="#fff" />
      <path d="M30.5 30Q34 28 37 30M43 30Q46 28 49.5 30" stroke={hs === 'bald' ? '#6b5a4c' : hair} strokeWidth="1.5" fill="none" strokeLinecap="round" />
      <path d="M35 43.5Q40 48 45 43.5" stroke="#a8493d" strokeWidth="1.8" fill="none" strokeLinecap="round" />
      <circle cx="30.5" cy="41" r="2.6" fill="#e8735a" opacity="0.28" />
      <circle cx="49.5" cy="41" r="2.6" fill="#e8735a" opacity="0.28" />
      {grey && <path d="M28.5 38.5l-1.6 1M51.5 38.5l1.6 1M32 47q1-2 1-3M48 47q-1-2-1-3" stroke="rgba(90,50,30,0.4)" strokeWidth="0.8" fill="none" strokeLinecap="round" />}
      {/* hair over the forehead */}
      {scarf ? (
        <path d="M25 33C24 17 56 17 55 33C49 23 31 23 25 33Z" fill={accent} stroke="rgba(0,0,0,0.12)" strokeWidth="0.8" />
      ) : hs === 'bald' ? null : hs === 'buzz' ? (
        <path d="M26 31C25 17 55 17 54 31C52 24 28 24 26 31Z" fill={hair} opacity="0.8" />
      ) : she || long ? (
        <path d="M25 35C22 13 58 13 55 35C54 28 48 24 42 23C38 27 30 28 27 29C26 31 25.5 33 25 35Z" fill={hair} />
      ) : (
        <path d="M25.5 32C23 13 57 13 54.5 32C53 27 51 25 48 24C42 27 34 26 30 24C28 26 26.5 28 25.5 32Z" fill={hair} />
      )}
      {!scarf && hs === 'braids' && (
        <>
          <path d="M25 38C19 44 20 54 23 62M55 38C61 44 60 54 57 62" stroke={hair} strokeWidth="6" fill="none" strokeLinecap="round" />
          <circle cx="23" cy="60" r="2" fill={accent} />
          <circle cx="57" cy="60" r="2" fill={accent} />
        </>
      )}
      {acc === 'glasses' && <path d="M28.5 35a5.5 5.5 0 1 0 11 0a5.5 5.5 0 1 0 -11 0M40.5 35a5.5 5.5 0 1 0 11 0a5.5 5.5 0 1 0 -11 0M39.5 34.5h1" stroke="#3a3a3c" strokeWidth="1.3" fill="none" />}
      {acc === 'kippah' && <path d="M31 19.5C34 14.5 46 14.5 49 19.5C44 17.8 36 17.8 31 19.5Z" fill={accent} />}
      {acc === 'cap' && <path d="M25 27C25 12 55 12 55 27L64 29C64 32 56 31 54 30C46 26 34 26 25 30Z" fill={accent} />}
      {acc === 'hat' && <path d="M16 27C24 23 27 23 28 21C29 10 51 10 52 21C53 23 56 23 64 27C56 31 24 31 16 27Z" fill={accent} />}
      {acc === 'bow' && <path d="M46 17l8-5v10zM46 17l-6-5v9z" fill={accent} />}
      {acc === 'backpack' && <path d="M22 62v18M58 62v18" stroke={accent} strokeWidth="5" strokeLinecap="round" />}
    </svg>
  );
}
