import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type { Engine } from '../render3d/Engine';
import { destinations, landingSpot } from '../render3d/travel';
import { roadQuery, siteReach } from '../model/roads/query';
import { ROAD_CELL, toSite, type Project, type Vec2 } from '../model/types';
import { useStore } from '../store/store';
import { useMiniGame } from '../game/minigames/store';
import { groundKindAt } from '../render3d/drive/ground';
import { drawTerrainLines, terrainMap } from '../editor2d/terrainMap';
import './cityMap.css';

/** half the width of the map: the neighbourhood with the streets that lead out of it (the open country's picture has its own size) */
const mapHalf = (p: Project): number => (p.site.terrain ? p.site.size : siteReach(p.site));

function atlas(p: Project) {
  const site = p.site,
    h = mapHalf(p);
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = Math.min(2048, Math.ceil(h * 5));
  const g = canvas.getContext('2d')!,
    k = canvas.width / (2 * h);
  g.setTransform(k, 0, 0, k, k * h, k * h);
  const field = roadQuery(site).terrain;
  if (field) {
    // the open country's picture is drawn under this one (it is painted while idle): its trails and
    // streams go here, the lawn is left out
    drawTerrainLines(g, field, 1 / k);
  } else {
    g.fillStyle = '#c5dec3';
    g.fillRect(-h, -h, h * 2, h * 2);
  }
  for (const a of site.areas) {
    g.fillStyle = /water|ice/.test(a.finish)
      ? '#7cc9df'
      : /grass/.test(a.finish)
        ? '#98c69d'
        : /sand/.test(a.finish)
          ? '#f4d89d'
          : /asphalt/.test(a.finish)
            ? '#9ca9ae'
            : '#e5e1cd';
    g.fillRect(a.x0, a.y0, a.x1 - a.x0, a.y1 - a.y0);
  }
  g.fillStyle = '#fffdf5';
  for (const [x, y] of site.roads) g.fillRect(x * ROAD_CELL, y * ROAD_CELL, ROAD_CELL, ROAD_CELL);
  const edges = roadQuery(site).geom.edges.filter((e) => !e.cell);
  g.lineCap = g.lineJoin = 'round';
  for (const border of [true, false])
    for (const e of edges) {
      g.beginPath();
      for (const a of e.line) g.lineTo(a.x, a.y);
      g.lineWidth = e.spec.left + e.spec.right + (border ? 1.7 : 0);
      g.strokeStyle = border ? '#a0afa6' : e.kind === 'highway' ? '#ffd17e' : '#fffdf5';
      g.stroke();
    }
  for (const b of p.buildings) {
    g.strokeStyle = '#a49185';
    g.lineWidth = 1.5;
    g.beginPath();
    for (const w of b.levels[0]?.walls ?? []) {
      const a = toSite(b, w.a),
        z = toSite(b, w.b);
      g.moveTo(a.x, a.y);
      g.lineTo(z.x, z.y);
    }
    g.stroke();
  }
  for (const f of site.props)
    if (f.catalogId.startsWith('city-') && f.size) {
      g.save();
      g.translate(f.x, f.y);
      g.rotate(f.rotation);
      g.fillStyle = '#b6afa2';
      g.fillRect(-f.size.w / 2, -f.size.d / 2, f.size.w, f.size.d);
      g.restore();
    }
  return canvas;
}

export function CityMap({ engine }: { engine: Engine }) {
  const project = useStore((s) => s.project),
    half = mapHalf(project);
  const game = useMiniGame((s) => s.active);
  const sites = useMemo(() => destinations(project), [project]);
  const map = useMemo(() => atlas(project), [project]);
  const field = roadQuery(project.site).terrain;
  const terrain = field ? terrainMap(field) : null;
  const small = useRef<HTMLCanvasElement>(null),
    large = useRef<HTMLCanvasElement>(null);
  const [open, setOpen] = useState(false),
    [pin, setPin] = useState<(Vec2 & { name?: string }) | null>(null);
  const [error, setError] = useState('');
  const [view, setView] = useState({ x: 0, y: 0, h: half });
  const drag = useRef<{ x: number; y: number; center: Vec2; moved: boolean } | null>(null);
  const walk = engine.walk;
  const select = (p: Vec2) => {
    setPin(p);
    setError('');
  };
  const show = () => {
    walk.clearMovement();
    setOpen(true);
    setView({ x: 0, y: 0, h: half });
    setPin(null);
    setError('');
  };
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.repeat || e.altKey || e.metaKey || e.ctrlKey) return;
      if (open && (e.code === 'Escape' || e.code === 'KeyL')) {
        e.preventDefault();
        e.stopPropagation();
        setOpen(false);
      } else if (
        !open &&
        e.code === 'KeyL' &&
        !document.querySelector('.modal-backdrop') &&
        !walk.occupation &&
        !(e.target instanceof HTMLInputElement)
      ) {
        e.preventDefault();
        e.stopPropagation();
        show();
      }
    };
    window.addEventListener('keydown', key, true);
    return () => window.removeEventListener('keydown', key, true);
  }, [open, half, walk]);
  useEffect(() => {
    function draw() {
      const canvas = open ? large.current : small.current;
      if (!canvas) return;
      const g = canvas.getContext('2d')!,
        size = canvas.width;
      const h = open ? view.h : Math.min(half, walk.flight?.active ? 260 : walk.driving ? 115 : 65);
      const center = open ? view : walk.pos;
      const k = size / (2 * h),
        x = (n: number) => size / 2 + (n - center.x) * k,
        y = (n: number) => size / 2 + (n - center.y) * k;
      g.fillStyle = '#a1b8bc';
      g.fillRect(0, 0, size, size);
      if (terrain) {
        // the lawn, the hills, lakes and woods round the town, then the town over them
        g.fillStyle = '#c5dec3';
        g.fillRect(x(-half), y(-half), 2 * half * k, 2 * half * k);
        g.save();
        g.setTransform(k, 0, 0, k, x(0), y(0));
        g.beginPath();
        g.rect(-half, -half, 2 * half, 2 * half);
        g.clip();
        terrain.focus(center.x, center.y, h);
        terrain.draw(g);
        g.restore();
      }
      g.drawImage(map, x(-half), y(-half), 2 * half * k, 2 * half * k);
      const dot = (pos: Vec2, r: number, color: string) => {
        g.beginPath();
        g.arc(x(pos.x), y(pos.y), r, 0, 2 * Math.PI);
        g.fillStyle = color;
        g.fill();
        g.strokeStyle = 'white';
        g.lineWidth = 3;
        g.stroke();
      };
      for (const d of sites) {
        if (Math.abs(d.x - center.x) > h || Math.abs(d.y - center.y) > h) continue;
        dot(d, open ? 15 : 12, '#154c58');
        g.textAlign = 'center';
        g.textBaseline = 'middle';
        g.font = (open ? 20 : 16) + 'px system-ui';
        g.fillText(d.icon, x(d.x), y(d.y));
      }
      if (pin && open) {
        dot(pin, 18, '#ef5532');
        dot(pin, 5, 'white');
      }
      g.save();
      g.translate(x(walk.pos.x), y(walk.pos.y));
      g.rotate(Math.PI - (walk.currentVehicle?.holder.rotation.y ?? walk.facing));
      g.beginPath();
      g.moveTo(0, -22);
      g.lineTo(15, 16);
      g.lineTo(0, 10);
      g.lineTo(-15, 16);
      g.closePath();
      g.fillStyle = '#1063ef';
      g.strokeStyle = 'white';
      g.lineWidth = 5;
      g.stroke();
      g.fill();
      g.restore();
    }
    draw();
    const id = setInterval(draw, open ? 250 : 110);
    return () => clearInterval(id);
  }, [open, map, view, pin, walk, sites, half, terrain]);
  function travel() {
    if (!pin) return;
    if (game) return setError('כדי לעבור ליעד יש לסיים את המשחקון.');
    if (walk.flight?.active && !walk.flight.canExit()) return setError('צריך לנחות ולעצור לפני המעבר.');
    if (walk.driving && Math.abs(walk.vehicleSpeed) > 1) return setError('יש לעצור את הרכב לפני המעבר.');
    const spot = landingSpot(walk.world, pin, (x, y) => groundKindAt(project.site, 0, x, y) === 'water' || !!field?.waterAt(x, y));
    if (!spot) return setError('אין כאן מקום פנוי. בחרו נקודה אחרת.');
    walk.teleport({ x: spot.x, y: spot.y }, Math.PI, spot.h);
    setOpen(false);
  }
  const zoom = (scale: number) => setView((v) => ({ ...v, h: Math.min(half, Math.max(Math.min(half, 24), v.h * scale)) }));
  return (
    <>
      <button className="miniAtlas" onClick={show} aria-label="פתיחת מפת העיר" title="מפת העיר (L)">
        <canvas ref={small} width={280} height={280} />
        <b>צ</b>
        <span>מפה ↗</span>
      </button>
      {open &&
        createPortal(
          <div dir="rtl" className="modal-backdrop cityAtlas" onClick={() => setOpen(false)}>
            <section role="dialog" aria-modal="true" aria-label="מפת העיר" onClick={(e) => e.stopPropagation()}>
              <header>
                <strong>מפת העיר</strong>
                <button onClick={() => setOpen(false)} autoFocus aria-label="סגירה">
                  ✕
                </button>
              </header>
              <div className="atlasBody">
                <div className="atlasFrame">
                  <canvas
                    ref={large}
                    width={1024}
                    height={1024}
                    aria-label="לחצו לבחירת יעד או גררו להזזת המפה"
                    onPointerDown={(e) => {
                      e.currentTarget.setPointerCapture(e.pointerId);
                      drag.current = { x: e.clientX, y: e.clientY, center: view, moved: false };
                    }}
                    onPointerMove={(e) => {
                      const d = drag.current;
                      if (!d) return;
                      const dx = e.clientX - d.x,
                        dy = e.clientY - d.y;
                      if (Math.hypot(dx, dy) < 4 && !d.moved) return;
                      d.moved = true;
                      const k = (2 * view.h) / e.currentTarget.clientWidth;
                      const clamp = (v: number) => Math.min(half, Math.max(-half, v));
                      setView({ ...view, x: clamp(d.center.x - dx * k), y: clamp(d.center.y - dy * k) });
                    }}
                    onPointerCancel={() => (drag.current = null)}
                    onPointerUp={(e) => {
                      const d = drag.current;
                      drag.current = null;
                      if (!d || d.moved) return;
                      const r = e.currentTarget.getBoundingClientRect();
                      const x = view.x + ((e.clientX - r.left) / r.width - 0.5) * 2 * view.h,
                        y = view.y + ((e.clientY - r.top) / r.height - 0.5) * 2 * view.h;
                      const distance = (p: Vec2) => Math.hypot(x - p.x, y - p.y);
                      const near = sites.filter((p) => distance(p) < view.h * 0.035).sort((a, b) => distance(a) - distance(b))[0];
                      if (Math.max(Math.abs(x), Math.abs(y)) <= half) select(near ?? { x, y });
                    }}
                    onWheel={(e) => zoom(e.deltaY < 0 ? 0.75 : 1.33)}
                  />
                  <div className="atlasNav">
                    <button aria-label="הגדלה" onClick={() => zoom(0.6)}>
                      ＋
                    </button>
                    <button aria-label="הקטנה" onClick={() => zoom(1.65)}>
                      −
                    </button>
                    <button onClick={() => setView({ ...walk.pos, h: Math.min(100, half) })}>המיקום שלי</button>
                    <button onClick={() => setView({ x: 0, y: 0, h: half })}>הכול</button>
                  </div>
                </div>
                <aside>
                  {sites.map((p) => (
                    <button
                      key={p.name + p.x + p.y}
                      aria-pressed={pin === p}
                      onClick={() => {
                        select(p);
                        setView({ ...p, h: Math.min(95, half) });
                      }}
                    >
                      {p.icon} {p.name}
                    </button>
                  ))}
                </aside>
              </div>
              <footer>
                <span aria-live="polite">
                  {error ||
                    (pin
                      ? (pin.name ?? 'נקודה במפה') + ' · ' + Math.round(Math.hypot(walk.pos.x - pin.x, walk.pos.y - pin.y)) + ' מ׳'
                      : 'בחרו יעד ברשימה או נקודה במפה')}
                </span>
                <button disabled={!pin || !!game} onClick={travel}>
                  {game ? 'בזמן משחקון' : 'מעבר ברגל'}
                </button>
              </footer>
            </section>
          </div>,
          document.body,
        )}
    </>
  );
}
