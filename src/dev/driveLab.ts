import { VehicleDamageView } from '../render3d/drive/VehicleDamage';
import type { VehicleSoftBody } from '../physics/softBody';
import { audio } from '../audio';
import { roadRig } from '../catalog/items/_roadDetails';
import { driverCamera, CockpitView } from '../render3d/drive/CockpitView';
import * as THREE from 'three';
import { HDRLoader } from 'three/examples/jsm/loaders/HDRLoader.js';
import { Weather, type WeatherMode } from '../render3d/render/Weather';
import { brushAt, updateEffects } from '../render3d/effects';
import { getFurniture, resolveColors } from '../catalog';
import { finishes, roadWetness } from '../materials/finishes';
import { brushLane } from './driveCourse';
import { assetUrl } from '../assets/loader';
import { cars, driveCourse, lanes } from './driveCourse';
import { localTop } from '../render3d/walkSurfaces';

/** Optional standalone proving ground. No project loads, modifications or autosaves. */
export async function openLab(root: HTMLElement) {
  root.dir = 'rtl';
  root.innerHTML = `<style>
    #lab{position:fixed;inset:0;overflow:hidden;background:#c2dae8;color:white;font:15px system-ui}
    #lab canvas{display:block;width:100%;height:100%}
    #lab header,#lab aside,#lab footer{position:absolute;z-index:1;display:flex;align-items:center;gap:10px;flex-wrap:wrap;background:#0a192ce8;padding:12px 16px;border:1px solid #ffffff22;border-radius:18px}
    #lab header{top:14px;right:2%;left:2%}
    #lab aside{bottom:18px;right:2%;display:grid;min-width:172px}
    #lab footer{bottom:18px;left:2%;max-width:52%}
    #lab select,#lab button,#lab a{font:inherit;background:#233d55;color:white;border-radius:9px;border:1px solid #ffffff33;padding:7px 10px;text-decoration:none;touch-action:none}
    #lab a{margin-inline-start:auto} #lab button:active{background:#0f7e74}
    #lab strong{font-size:29px;font-variant-numeric:tabular-nums;color:#68efcf}
    #lab output{font-variant-numeric:tabular-nums}
    #lab .crush{position:absolute;right:2%;bottom:18px;display:grid;gap:6px;background:#0a192ce8;border-radius:15px;padding:12px 16px}
    #lab .crush[hidden]{display:none}
    #lab .crush button{background:#096962}
    #lab .crush meter{width:100%;accent-color:#68efcf}
    @media(max-width:660px){#lab .crush{font-size:12px;gap:2px;padding:6px;bottom:110px}}
    #lab section{display:grid;grid-template-columns:1fr 1fr;gap:5px;direction:ltr}
    #lab section span{border-radius:4px;padding:4px;background:#285867;text-align:center;font-size:13px}
    @media(min-width:661px) and (max-width:1120px){#lab header{font-size:13px;gap:6px;padding:8px}#lab header b{display:none}#lab header>*{padding:6px}}
    @media(pointer:fine){#lab footer{padding:7px 12px}#lab footer button{display:none}#lab footer small{display:block}}
    @media(max-width:660px){#lab header,#lab aside,#lab footer{font-size:12px;padding:7px;gap:4px}#lab aside{min-width:38%}#lab small{display:none}}
  </style>
  <div id="lab"><header><b>מסלול ניסוי</b>
    <select aria-label="רכב">${cars.map((id) => '<option>' + (getFurniture(id)?.name ?? id) + '</option>').join('')}</select>
    <select aria-label="מסלול">${lanes.map((l) => '<option>' + l.label + '</option>').join('')}</select>
    <select aria-label="נהיגה"><option>מציאותית</option><option>קלה</option></select>
    <select aria-label="מזג אוויר"><option value="clear">בהיר</option><option value="overcast">מעונן</option><option value="rain">גשם</option></select>
    <button id="view">מצלמה · V</button><button id="door">דלת · O</button><button id="flash">אזהרה</button>
    <button id="again">התחלה מחדש · R</button><a href="./">חזרה למשחק</a></header>
    <aside><strong>טוען…</strong><output></output><div>מהלך מתלים במ״מ</div><section><span></span><span></span><span></span><span></span></section></aside>
    <div class="crush" hidden><button id="impact">מבחן פגיעה בהילוך איטי</button>
    <div id="depth"></div><meter min="0" max="40" value="0" aria-label="עיוות המרכב בסנטימטרים"></meter><a href="?view=shell">צפייה ברשת הפיזיקלית</a></div>
    <footer><button data-key="KeyW">גז</button><button data-key="KeyS">בלם / אחורה</button><button data-key="KeyD">→</button><button data-key="KeyA">←</button><button data-key="Space">בלם יד</button>
    <small>W/S גז ובלם · A/D היגוי · רווח לבלם יד · איתות בפסיק ובנקודה · גרירה לסיבוב בתצוגת הרכב</small></footer></div>`;
  const lab = root.querySelector<HTMLElement>('#lab')!;
  const [model, lane, assist, sky] = Array.from(lab.querySelectorAll('select'));
  const speed = lab.querySelector('strong')!,
    out = lab.querySelector('output')!;
  const gauges = Array.from(lab.querySelectorAll<HTMLSpanElement>('section span'));
  const params = new URLSearchParams(location.search);
  const diagram = params.get('view') === 'shell';
  const probe = document.createElement('canvas');
  if (diagram || !probe.getContext('webgl2', { antialias: true })) {
    return (await import('./shellLab')).openShellLab(root, params, !diagram);
  }
  const renderer = new THREE.WebGLRenderer({ canvas: probe, antialias: true });
  renderer.setPixelRatio(Math.min(devicePixelRatio, 1.5));
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  lab.append(renderer.domElement);
  const camera = new THREE.PerspectiveCamera(52, 1, 0.08, 600);
  function size() {
    renderer.setSize(innerWidth, innerHeight, false);
    camera.aspect = innerWidth / innerHeight;
    camera.updateProjectionMatrix();
  }
  size();
  window.addEventListener('resize', size);

  model.selectedIndex = Math.max(0, cars.findIndex((id) => id.includes(params.get('driveLab') || '~')));
  lane.selectedIndex = lanes.findIndex((l) => l.x === Number(params.get('lane')));
  if (lane.selectedIndex < 0) lane.selectedIndex = 0;
  const paint = params.get('paint') ?? '';
  const r = await driveCourse(cars[model.selectedIndex], undefined, /^[0-9a-f]{6}$/i.test(paint) ? '#' + paint : undefined);
  model.onchange = () => {
    params.set('driveLab', cars[model.selectedIndex]);
    params.set('lane', String(lanes[lane.selectedIndex].x));
    location.search = params.toString();
  };
  const scene = r.scene;
  const weather = new Weather();
  sky.value = ['rain', 'overcast'].includes(params.get('weather') ?? '') ? params.get('weather')! : 'clear';
  if (sky.value === 'rain') roadWetness.value = 1;
  sky.onchange = () => {
    params.set('weather', sky.value);
    history.replaceState(null, '', '?' + params);
  };
  for (const { id, x, z } of brushLane) {
    const def = getFurniture(id)!;
    const plant = def.build({ colors: resolveColors(def) });
    plant.position.set(x, 0, z);
    scene.add(plant);
  }
  const view = new CockpitView();
  const rig = roadRig(r.holder)!;
  const modes = ['chase', 'cockpit', 'front', 'side', 'rear', 'cabin', 'seats'];
  let azimuth = 0;
  let mode = Math.max(0, modes.indexOf(params.get('view') ?? 'chase'));
  function changeView(next: number) {
    mode = next % modes.length;
    params.set('view', modes[mode]);
    azimuth = [0, 0, 0.372, Math.PI / 2, Math.PI - 0.516, 0, 0][mode];
    camera.fov = mode === 6 ? 78 : mode === 1 || mode === 5 ? 68 : mode >= 2 ? 22 : 52;
    history.replaceState(null, '', '?' + params.toString());
    camera.updateProjectionMatrix();
    lab.querySelector<HTMLElement>('.crush')!.style.bottom = mode === 0 ? '210px' : '';
    lab.querySelector('aside')!.style.display = mode !== 0 ? 'none' : '';
  }
  changeView(mode);
  const canvas = renderer.domElement;
  canvas.style.touchAction = 'none';
  let dragX = 0;
  canvas.onpointerdown = (e) => {
    if (mode === 0) return;
    canvas.setPointerCapture(e.pointerId);
    dragX = e.clientX;
  };
  canvas.onpointermove = (e) => {
    if (mode === 0 || !canvas.hasPointerCapture(e.pointerId)) return;
    azimuth -= ((e.clientX - dragX) * Math.PI * 2) / Math.max(1, canvas.clientWidth);
    dragX = e.clientX;
  };
  lab.querySelector<HTMLButtonElement>('#view')!.onclick = () => changeView(mode + 1);
  lab.querySelector<HTMLButtonElement>('#door')!.onclick = () => rig.key('KeyO', Math.hypot(r.state.vx, r.state.vz));
  lab.querySelector<HTMLButtonElement>('#flash')!.onclick = () => rig.key('Slash', 0);
  window.addEventListener('pointerdown', () => audio.unlock(), { once: true });
  window.addEventListener('pagehide', (e) => {
    audio.setVehicle(null);
    if (!e.persisted) {
      view.dispose();
      weather.dispose();
      brushAt();
    }
  });
  scene.background = new THREE.Color(0xc6dfea);
  scene.fog = new THREE.FogExp2(0xc6dfea, 0.0065);
  new HDRLoader().load(assetUrl('hdri/highway_bridge_sunset_1k.hdr'), (sky) => {
    sky.mapping = THREE.EquirectangularReflectionMapping;
    scene.background = scene.environment = sky;
    scene.backgroundIntensity = 0.88;
    scene.backgroundBlurriness = 0.065;
    scene.environmentIntensity = 0.75;
  });
  const sun = new THREE.DirectionalLight(0xffedd2, 2.65);
  sun.castShadow = true;
  sun.shadow.mapSize.set(1024, 1024);
  Object.assign(sun.shadow.camera, { left: -7, right: 7, top: 7, bottom: -7, far: 65 });
  sun.shadow.camera.updateProjectionMatrix();
  sun.shadow.normalBias = 0.016;
  scene.add(sun, sun.target, new THREE.HemisphereLight(0xe2f4ff, 0x8a8171, 1.3));
  const mats = new Map<number, THREE.MeshStandardMaterial>();
  function box(x: number, y: number, z: number, w: number, h: number, d: number, color: number) {
    if (!mats.has(color)) mats.set(color, new THREE.MeshStandardMaterial({ color }));
    const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d, Math.ceil(w / 80), 1, Math.ceil(d / 40)), mats.get(color));
    m.position.set(x, y, z);
    m.receiveShadow = true;
    m.castShadow = h > 0.08;
    scene.add(m);
    return m;
  }
  // Avoid coincident ground surfaces and large triangles near the camera.
  for (const side of [-1, 1]) {
    box(side * 348, -0.061, 250, 640, 0.12, 1800, 0x738260);
    box(0, -0.061, 250 + side * 600, 56, 0.12, 600, 0x738260);
  }
  const asphalt = box(0, -0.05, 250, 56, 0.1, 600, 0x41474c);
  asphalt.material = finishes.material('asphalt');
  const uv = asphalt.geometry.attributes.uv;
  for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * 56, uv.getY(i) * 600);
  for (const x of [-27, -20, -12, -4, 4, 12, 20]) box(x, 0.003, 250, 0.1, 0.005, 600, 0xd3d6cb);
  for (const l of lanes) {
    box(l.x, 0.006, 3, 5, 0.006, 0.22, 0xffffff);
    for (let n = 0; n < 5; n++) box(l.x, 0.008, 7 + n, 2.3 - n * 0.4, 0.01, 0.25, 0xffc55d);
  }
  for (const [x, z, u, v, h] of r.road.raised!) box((x + u) / 2, h / 2, (z + v) / 2, u - x, h, v - z, 0xced4d1);
  for (const wall of r.road.walls) {
    box((wall.a.x + wall.b.x) / 2, 1, wall.a.y, wall.b.x - wall.a.x, 2, 2 * wall.half, 0xdddcd3);
    for (let n = -2; n <= 2; n++) box(16 + n, 1, 27.73, 0.36, 1.8, 0.05, 0xce4b29).rotation.z = -0.32;
  }
  for (const s of r.road.surfaces!) {
    const profile = s.profileZ!;
    for (let i = 1; i < profile.length; i++) {
      const z0 = profile[i - 1][0],
        z1 = profile[i][0];
      const m = box(s.x, 0, s.y, 2 * s.hw, 1, z1 - z0, 0x909ea8);
      const a = m.geometry.attributes.position;
      for (let j = 0; j < a.count; j++) {
        const z = a.getZ(j) + (z0 + z1) / 2;
        a.setXYZ(j, a.getX(j), a.getY(j) > 0 ? localTop(s, a.getX(j), z) : -0.005, z);
      }
      m.geometry.computeVertexNormals();
    }
  }
  // Isolate the shell's response in the proving ground. The city adds secondary
  // damage (lamps, paint, wheel faults) through DriveSystem.
  const crush = lab.querySelector<HTMLElement>('.crush')!;
  const depth = lab.querySelector<HTMLElement>('#depth')!;
  crush.querySelector('a')!.href = '?' + new URLSearchParams({ driveLab: cars[model.selectedIndex], lane: '16', view: 'shell' });
  const meter = lab.querySelector<HTMLMeterElement>('meter')!;
  const impact = lab.querySelector<HTMLButtonElement>('#impact')!;
  let skin: VehicleDamageView | undefined;
  let shell: VehicleSoftBody | undefined;
  let peak = 0, slow = false;
  r.physics.impacts.add(e => {
    if (!e.shell || e.kind !== 'player') return;
    shell = e.shell;
    skin ??= new VehicleDamageView(r.holder, scene, r.road.groundAt);
    skin.bindShell(shell);
  });
  const held = new Set<string>();
  let chase = 0;
  function reset() {
    held.clear();
    slow = false;
    peak = 0;
    if (shell || lanes[lane.selectedIndex].x !== 16) {
      skin?.restore();
      skin = undefined;
    }
    shell = undefined;
    r.physics.repairShell(cars[model.selectedIndex]);
    crush.hidden = lanes[lane.selectedIndex].x !== 16;
    rig.reset();
    r.reset(lanes[lane.selectedIndex].x);
    chase = 0;
  }
  impact.onclick = async () => {
    impact.disabled = true;
    await r.holder.userData.ready;
    impact.disabled = false;
    if (lanes[lane.selectedIndex].x !== 16) return;
    reset();
    changeView(3);
    r.reset(16, 12, 60 / 3.6);
    slow = true;
  };
  lane.onchange = () => {
    params.set('lane', String(lanes[lane.selectedIndex].x));
    history.replaceState(null, '', '?' + params);
    reset();
  };
  lab.querySelector<HTMLButtonElement>('#again')!.onclick = reset;
  window.addEventListener('keydown', (e) => {
    audio.unlock();
    if (!e.repeat && e.code === 'KeyV') changeView(mode + 1);
    if (!e.repeat && rig.key(e.code, Math.hypot(r.state.vx, r.state.vz))) e.preventDefault();
    if (e.code === 'KeyR') {
      reset();
      return;
    }
    if (['KeyW', 'KeyS', 'KeyA', 'KeyD', 'Space'].includes(e.code)) {
      e.preventDefault();
      held.add(e.code);
    }
  });
  window.addEventListener('keyup', (e) => held.delete(e.code));
  window.addEventListener('blur', () => held.clear());
  lab.querySelectorAll<HTMLButtonElement>('[data-key]').forEach((btn) => {
    btn.onpointerdown = (e) => {
      btn.setPointerCapture(e.pointerId);
      held.add(btn.dataset.key!);
    };
    btn.onlostpointercapture = () => held.delete(btn.dataset.key!);
  });
  reset();
  let prev = performance.now(),
    acc = 1 / 60;
  const point = new THREE.Vector3();
  function frame(now: number) {
    const dt = Math.max(0, Math.min(0.1, (now - prev) / 1000));
    const modeSky = sky.value as WeatherMode;
    weather.update(scene, modeSky, dt, false, 0, innerWidth < 700, 0);
    sun.intensity = modeSky === 'clear' ? 2.65 : 0.75;
    scene.backgroundIntensity = modeSky === 'clear' ? 0.88 : 0.49;
    scene.fog!.color.set(modeSky === 'clear' ? 0xc6dfea : 0x9baabb);
    (scene.fog as THREE.FogExp2).density = modeSky === 'clear' ? 0.0065 : 0.018;
    updateEffects(dt);
    if (slow && (r.state.z < 10 || (shell && !shell.active))) slow = false;
    acc += slow && (r.state.z > 23.4 || shell) ? dt * 0.14 : dt;
    prev = now;
    while (acc >= 1 / 60) {
      r.tick(
        { gas: +held.has('KeyW') - +held.has('KeyS'), turn: +held.has('KeyD') - +held.has('KeyA'), hand: held.has('Space') },
        1 / 60,
        assist.selectedIndex ? 'easy' : 'realistic',
        roadWetness.value,
      );
      acc -= 1 / 60;
    }
    if (!crush.hidden && !shell && r.holder.userData.roadModel === 'glb') {
      skin ??= new VehicleDamageView(r.holder, scene, r.road.groundAt);
      skin.warm();
    }
    skin?.update(dt);
    if (!crush.hidden) {
      let nowCm = 0;
      if (shell) {
        const p = shell.offset;
        for (let i = 0; i < p.length; i += 3) {
          nowCm = Math.max(nowCm, p[i]*p[i] + p[i+1]*p[i+1] + p[i+2]*p[i+2]);
        }
        nowCm = 100 * Math.sqrt(nowCm);
      }
      peak = Math.max(peak, nowCm);
      depth.textContent = 'עיוות ' + nowCm.toFixed(1) + ' ס״מ · שיא ' + peak.toFixed(1) + ' ס״מ';
      meter.value = nowCm;
    }
    const st = r.state;
    chase += Math.atan2(Math.sin(st.yaw - chase), Math.cos(st.yaw - chase)) * 0.16;
    point.copy(r.holder.position);
    sun.target.position.copy(point);
    sun.position.set(8, 16, -6).add(point);
    const dist = innerWidth < innerHeight ? 10 : 7.2;
    camera.position.set(-Math.sin(chase) * dist, 3.05, -Math.cos(chase) * dist).add(point);
    camera.lookAt(point.x, point.y + 0.96, point.z);
    speed.textContent = Math.round(Math.hypot(st.vx, st.vz) * 3.6) + ' קמ״ש';
    out.textContent = 'מגע בקרקע ' + (st.chassis?.contacts ?? 4) + '/4 · גובה ' + st.y.toFixed(2) + ' מ׳';
    gauges.forEach((g, i) => {
      const w = r.driver.sim.wheels[i];
      g.textContent = ['FL', 'FR', 'RL', 'RR'][i] + ' ' + Math.round(w.travel * 1000);
      g.style.background = w.load > 0 ? '#245967' : '#ae5036';
    });
    if (mode === 1) driverCamera(camera, r.holder, rig, Math.PI + azimuth);
    if (mode === 5) {
      camera.position
        .set(0, rig.eye.y + 0.014, rig.eye.z - 0.32)
        .applyQuaternion(r.holder.quaternion)
        .add(point);
      camera.rotation.set(-0.24, Math.PI + azimuth, 0, 'YXZ');
      camera.quaternion.premultiply(r.holder.quaternion);
    }
    if (mode === 6) {
      camera.position
        .set(0, rig.eye.y - 0.065, rig.eye.z + 0.674)
        .applyQuaternion(r.holder.quaternion)
        .add(point);
      camera.rotation.set(-0.25, azimuth, 0, 'YXZ');
      camera.quaternion.premultiply(r.holder.quaternion);
    }
    if (mode >= 2 && mode <= 4) {
      const span = 2.18 * Math.abs(Math.cos(azimuth)) + 4.87 * Math.abs(Math.sin(azimuth));
      const distance = Math.max(8.1, span / (0.314 * camera.aspect) + 1.38);
      camera.position
        .set(distance * Math.sin(azimuth), 0.7 + 0.16 * distance, distance * Math.cos(azimuth))
        .applyQuaternion(r.holder.quaternion)
        .add(point);
      camera.lookAt(point.x, point.y + 0.72, point.z);
    }
    const velocity = Math.hypot(st.vx, st.vz);
    const sim = r.driver.sim;
    brushAt(r.holder, 1.91, 4.83, r.driver.forwardOf(st.yaw));
    rig.update(dt, velocity, r.driver.steer);
    r.holder.userData.vehicleLights.set({
      brake: sim.controls.brake > 0.12 || sim.controls.handbrake,
      reverse: sim.gear < 0,
      headlights: true,
    });
    audio.setVehicle({
      model: cars[model.selectedIndex],
      kind: 'car',
      speed: velocity,
      throttle: sim.controls.throttle,
      rpm: sim.rev,
      gear: sim.gear,
      skid: sim.skid,
    });
    view.render(renderer, scene, r.holder, r.driver, velocity, mode === 1 || mode === 5, now);
    if (lab.dataset.model !== r.holder.userData.roadModel) lab.dataset.model = r.holder.userData.roadModel;
    renderer.render(scene, camera);
    requestAnimationFrame(frame);
  }
  requestAnimationFrame(frame);
}
