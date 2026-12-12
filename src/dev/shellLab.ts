import { getFurniture } from '../catalog';
import { VehicleSoftBody } from '../physics/softBody';
import { physicsProfile } from '../physics/profile';
import { cars, driveCourse } from './driveCourse';

type Course = Awaited<ReturnType<typeof driveCourse>>;
const rate = 120;

/** Capture the production solver in fixed ticks so slow playback and scrubbing
 * do not change a result. Keep only the short interval around contact. */
export function recordImpact(r: Course, kmh: number) {
  const id = r.driver.def.id;
  r.physics.repairShell(id);
  r.reset(16, 21, kmh / 3.6);
  const p = physicsProfile(r.driver.def, r.driver.def.size);
  const rest = new VehicleSoftBody(p.hx, p.hy, p.hz, p.mass);
  const contact: { shell?: VehicleSoftBody } = {};
  const capture = (e: { id: string; shell?: VehicleSoftBody }) => {
    if (e.id === id && e.shell) contact.shell = e.shell;
  };
  r.physics.impacts.add(capture);
  const frames: { z: number; cm: number; peak: number; offset: Float32Array }[] = [];
  let peak = 0, hit = -1;
  try {
    for (let i = 0; i < 3 * rate; i++) {
      const st = r.tick({ gas: 0, turn: 0, hand: false }, 1 / rate);
      const s = contact.shell;
      if (s && hit < 0) hit = frames.length;
      const offset = s ? s.offset.slice() : rest.offset;
      let cm = 0;
      for (let k = 0; k < offset.length; k += 3) cm = Math.max(cm, 100 * Math.hypot(offset[k], offset[k+1], offset[k+2]));
      peak = Math.max(peak, cm);
      frames.push({ z: st.z, cm, peak, offset });
      if (s && !s.active) break;
    }
  } finally {
    r.physics.impacts.delete(capture);
  }
  return { rest, frames, hit };
}

/** Diagnostic top section through the lattice, also available without WebGL. */
export async function openShellLab(root: HTMLElement, params: URLSearchParams, fallback = false) {
  const id = cars.find(c => c.includes(params.get('driveLab') || '~')) ?? cars[0];
  const r = await driveCourse(id);
  root.innerHTML = `<style>
    #shellLab{height:100%;overflow:auto;color:#e5f4fc;background:radial-gradient(ellipse at 55% 0%,#173554,#071321 78%);padding:clamp(12px,4vh,52px) 4vw;font:16px system-ui}
    #shellLab main{max-width:940px;margin:auto}#shellLab h1{font-size:clamp(24px,3vw,35px);margin:10px 0}
    #shellLab header,#shellLab nav,#shellLab footer{display:flex;align-items:center;flex-wrap:wrap;gap:12px}
    #shellLab header,#shellLab footer{justify-content:space-between}#shellLab p,#shellLab a,#shellLab small{color:#b2cce0;line-height:1.6}
    #shellLab a{font-size:14px}#shellLab nav{margin:20px 0}#shellLab button,#shellLab select{padding:11px 15px;border:1px solid #385268;border-radius:10px;background:#152c42;color:white;font:inherit}
    #shellLab button:first-of-type{background:#75efd5;color:#072621;font-weight:700;border-color:#75efd5}
    #shellLab article{background:#0b1c2c;border:1px solid #2a475f;border-radius:18px;overflow:hidden}
    #shellLab section{display:grid;grid-template-columns:repeat(3,1fr);padding:18px;background:#12283c}
    #shellLab strong{display:block;font:600 clamp(19px,3vw,31px) system-ui;font-variant-numeric:tabular-nums;color:#75efd5}
    #shellLab section div:last-child strong{color:#ffc075}
    #shellLab canvas{width:100%;display:block}#shellLab footer{padding:10px 20px 18px}
    #shellLab input{width:100%;accent-color:#75efd5;cursor:pointer}#shellLab label{display:flex;align-items:center;gap:8px}
    @media(max-width:600px){#shellLab nav{gap:7px}#shellLab button,#shellLab select{padding:9px;font-size:14px}#shellLab section{padding:12px;font-size:13px}}
  </style>
  <div id="shellLab"><main>
    <header><h1>מבחן פגיעה · מבט על</h1><a href="./">חזרה למשחק</a></header>
    <p>${fallback ? 'WebGL אינו זמין בדפדפן הזה. ' : ''}החתך מציג שכבה אחת ברשת המרכב. הצבע הכתום מסמן את האזורים שזזו הכי הרבה.</p>
    <nav><select aria-label="רכב">${cars.map(c => '<option value="'+c+'">'+getFurniture(c)!.name+'</option>').join('')}</select>
    <label>מהירות התחלתית<select aria-label="מהירות התחלתית">${[20,40,60,80,100].map(v=>'<option value="'+v+'">'+v+' קמ״ש</option>').join('')}</select></label>
    <button>מבחן פגיעה בהילוך איטי</button><button>איפוס</button></nav>
    <article><section><div>זמן מהפגיעה<strong dir="ltr"></strong></div><div>עיוות נוכחי<strong></strong></div><div>שיא העיוות<strong></strong></div></section>
    <canvas width="1400" height="510" aria-label="חתך רשת המרכב במבט על"></canvas>
    <footer><input type="range" aria-label="זמן בסימולציה" dir="ltr" min="0" value="0"><small>גררו את ציר הזמן כדי לבחון כל רגע בפגיעה</small>
    <small>המדידה מתייחסת לכל שכבות המרכב</small></footer></article>
    <p>נתוני סימולציה במשחק. המדידות אינן תוצאות ניסוי של יצרן הרכב.</p>
    </main></div>`;
  const [model, speed] = root.querySelectorAll('select');
  const [play, reset] = root.querySelectorAll('button');
  const [clock, current, peak] = root.querySelectorAll('strong');
  const slider = root.querySelector('input')!;
  const ctx = root.querySelector('canvas')!.getContext('2d')!;
  model.value = id;
  speed.value = params.get('speed') ?? '60';
  if (!speed.value) speed.value = '60';
  model.onchange = () => {
    params.set('driveLab', model.value);
    params.set('speed', speed.value);
    location.search = params.toString();
  };
  let run = recordImpact(r, Number(speed.value));
  let playing = false, frame = 0, previous = 0;
  function draw() {
    const { frames, rest, hit } = run;
    const index = Math.min(frames.length - 1, Math.floor(frame));
    const f = frames[index];
    slider.max = String(frames.length - 1);
    slider.value = String(index);
    clock.textContent = hit < 0 ? '—' : Math.round((index - hit) * 1000 / rate) + ' ms';
    current.textContent = f.cm.toFixed(1) + ' ס״מ';
    peak.textContent = f.peak.toFixed(1) + ' ס״מ';
    const { nx, ny, nz, origin } = rest;
    const scale = 186;
    ctx.clearRect(0, 0, 1400, 510);
    ctx.fillStyle = '#244056';
    for (let y = 15; y < 510; y += 30) for (let x = 10; x < 1400; x += 30) ctx.fillRect(x, y, 2, 2);
    // Stationary wall in the vehicle-following view.
    const wall = 610 + (r.road.walls[0].a.y - r.road.walls[0].half - f.z) * scale;
    ctx.fillStyle = '#27415a';
    ctx.fillRect(wall, 0, 44, 510);
    ctx.fillStyle = '#f5a65b';
    for (let i = -1; i < 12; i++) {
      ctx.beginPath();
      ctx.moveTo(wall, i*48); ctx.lineTo(wall+44, i*48+24); ctx.lineTo(wall+44, i*48+48); ctx.lineTo(wall, i*48+24);
      ctx.fill();
    }
    const x = (k: number) => 610 + scale * (origin[k+2] + f.offset[k+2]);
    const y = (k: number) => 255 - scale * (origin[k] + f.offset[k]);
    const node = (row: number, col: number) => 3 * (row + nx * (1 + ny * col));
    // Wheel locations and rigid passenger cell reference are drawn below
    // the deformable layer. The dashed outline shows the intact footprint.
    ctx.fillStyle = '#173449';
    ctx.fillRect(610 - rest.hz*scale*0.48, 255-rest.hx*scale, rest.hz*scale*0.96, rest.hx*scale*2);
    for (const wheel of r.holder.userData.wheels) {
      const hub = (wheel.steer ?? wheel.spin).position;
      ctx.fillStyle = '#06121f';
      ctx.strokeStyle = '#547188';
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.roundRect(610 + (hub.z - wheel.radius)*scale, 255 - hub.x*scale - 22, 2 * wheel.radius*scale, 44, 11);
      ctx.fill();
      ctx.stroke();
    }
    ctx.setLineDash([8, 7]);
    ctx.strokeStyle = '#acbfce';
    ctx.lineWidth = 2;
    ctx.strokeRect(610 - rest.hz*scale, 255-rest.hx*scale, rest.hz*scale*2, rest.hx*scale*2);
    ctx.setLineDash([]);
    for (let i = 0; i < nx; i++) for (let j = 0; j < nz; j++) {
      const k = node(i, j);
      const stretch = Math.min(1, Math.hypot(f.offset[k], f.offset[k+1], f.offset[k+2]) / 0.14);
      const color = 'hsl(' + (170 - stretch * 146) + ' 90% 66%)';
      for (const [di, dj] of [[0,1],[1,0],[1,1],[1,-1]]) {
        if (i+di >= nx || j+dj >= nz || j+dj < 0) continue;
        const b = node(i+di, j+dj);
        ctx.beginPath();
        ctx.moveTo(x(k), y(k)); ctx.lineTo(x(b), y(b));
        ctx.lineWidth = di && dj ? 2 : 4;
        ctx.strokeStyle = di && dj ? '#34586b' : color;
        ctx.stroke();
      }
      ctx.beginPath();
      ctx.arc(x(k), y(k), 7, 0, 2*Math.PI);
      ctx.fillStyle = color;
      ctx.fill();
    }
    ctx.fillStyle = '#d7eaff';
    ctx.font = 'bold 26px system-ui';
    ctx.textAlign = 'center';
    ctx.fillText('חזית  →', 610 + rest.hz * scale - 60, 493);
    ctx.fillText('אחור', 610 - rest.hz * scale + 38, 493);
    play.textContent = playing ? 'השהיה' : frame > 0 && index < frames.length-1 ? 'המשך' : 'מבחן פגיעה בהילוך איטי';
  }
  function step(now: number) {
    if (!playing) return;
    if (previous) frame += Math.min(0.1, (now-previous)/1000) * rate * (frame < run.hit - 7 ? 0.5 : 0.12);
    previous = now;
    if (frame >= run.frames.length-1) playing = false;
    draw();
    if (playing) requestAnimationFrame(step);
  }
  play.onclick = () => {
    playing = !playing;
    if (frame >= run.frames.length-1) frame = 0;
    previous = 0;
    if (playing) requestAnimationFrame(step);
    draw();
  };
  reset.onclick = () => { playing = false; frame = 0; draw(); };
  speed.onchange = () => { run = recordImpact(r, Number(speed.value)); reset.click(); };
  slider.oninput = () => { playing = false; frame = Number(slider.value); draw(); };
  draw();
}
