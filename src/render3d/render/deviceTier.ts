/**
 * How strong is this device? Decides where automatic quality ("אוטומטי") starts, before a single frame
 * has been measured (AdaptiveQuality.ts then corrects it while playing). Pure functions: the inputs are
 * collected in the browser by `collectDeviceInfo`; the tests feed them directly.
 */

export type DeviceTier = 'low' | 'mid' | 'high' | 'top';
export const DEVICE_TIERS: readonly DeviceTier[] = ['low', 'mid', 'high', 'top'];

export interface DeviceInfo {
  /** WebGL renderer string (unmasked through WEBGL_debug_renderer_info where the browser allows) */
  gpu: string;
  /** MAX_TEXTURE_SIZE */
  maxTextureSize: number;
  /** navigator.hardwareConcurrency (0 = unknown) */
  cores: number;
  /** navigator.deviceMemory in GB (0 = unknown; browsers cap it at 8) */
  memoryGB: number;
  /** a phone or tablet */
  mobile: boolean;
  /** a Chromebook (ChromeOS): mostly modest integrated GPUs, often a high-DPI screen */
  chromebook?: boolean;
  /** CSS pixels of the screen (width × height): what the 3D view may have to fill */
  screenPixels: number;
  /** GPU micro-benchmark, ms for the fixed workload (only measured when the GPU string says little) */
  benchMs?: number;
}

export type GpuKind = 'software' | 'integrated' | 'mobile' | 'discrete' | 'unknown';

export interface GpuClass {
  kind: GpuKind;
  /** rough relative strength, 0 (software) … 100 (current high-end desktop) */
  score: number;
}

const num = (s: string, re: RegExp): number => {
  const m = re.exec(s);
  return m ? parseInt(m[1], 10) : NaN;
};

/** Classify a WebGL renderer string (ANGLE wraps it: "ANGLE (NVIDIA, NVIDIA GeForce RTX 3060 …)"). */
export function classifyGpu(renderer: string): GpuClass {
  const s = renderer.toLowerCase();
  if (!s.trim()) return { kind: 'unknown', score: 40 };
  if (/swiftshader|llvmpipe|softpipe|software|basic render|mesa offscreen|virgl/.test(s)) return { kind: 'software', score: 0 };
  // NVIDIA
  if (/nvidia|geforce|quadro|tesla|rtx|gtx/.test(s)) {
    const rtx = num(s, /rtx\s*a?(\d{3,4})/);
    if (!isNaN(rtx)) {
      const gen = Math.floor(rtx / 1000); // 2…5 (A-series workstation cards read as ~gen 2-4)
      const tierInGen = (rtx % 1000) / 100; // 50, 60, 70, 80, 90 → 0.5 … 0.9
      return { kind: 'discrete', score: Math.min(100, 70 + gen * 4 + tierInGen * 10) };
    }
    const gtx = num(s, /gtx\s*(\d{3,4})/);
    if (!isNaN(gtx)) return { kind: 'discrete', score: gtx >= 1600 ? 68 : gtx >= 1000 ? 55 + ((gtx % 100) / 10) * 2 : 45 };
    if (/\bmx\s*\d{3}/.test(s)) return { kind: 'discrete', score: 35 };
    if (/\bgt\s*\d{3,4}/.test(s)) return { kind: 'discrete', score: 22 };
    if (/tegra/.test(s)) return { kind: 'mobile', score: 25 };
    return { kind: 'discrete', score: 60 };
  }
  // AMD
  if (/amd|radeon|ati /.test(s)) {
    const rx = num(s, /rx\s*(\d{3,4})/);
    if (!isNaN(rx)) return { kind: 'discrete', score: rx >= 6000 ? 85 : rx >= 5000 ? 75 : rx >= 400 ? 55 : 50 };
    if (/radeon pro/.test(s)) return { kind: 'discrete', score: 60 };
    if (/vega\s*\d+|radeon\(tm\) graphics|radeon graphics|\d{3}m\b/.test(s)) return { kind: 'integrated', score: 42 };
    return { kind: 'integrated', score: 40 };
  }
  // Apple
  if (/apple/.test(s)) {
    const m = num(s, /apple m(\d)/);
    if (!isNaN(m)) return { kind: 'integrated', score: Math.min(90, 62 + m * 6) };
    // Safari reports just "Apple GPU" on Macs and iPhones alike
    return { kind: 'integrated', score: 55 };
  }
  // Intel
  if (/intel/.test(s)) {
    if (/\barc\b/.test(s)) return { kind: 'discrete', score: 72 };
    if (/iris\(r\) xe|iris xe|\bxe graphics/.test(s)) return { kind: 'integrated', score: 42 };
    if (/iris/.test(s)) return { kind: 'integrated', score: 32 };
    if (/uhd/.test(s)) return { kind: 'integrated', score: 24 };
    if (/hd graphics/.test(s)) return { kind: 'integrated', score: 15 };
    return { kind: 'integrated', score: 28 };
  }
  // phones and tablets
  const adreno = num(s, /adreno[^\d]*(\d{3})/);
  if (!isNaN(adreno)) return { kind: 'mobile', score: adreno >= 730 ? 58 : adreno >= 700 ? 48 : adreno >= 640 ? 40 : adreno >= 600 ? 28 : 15 };
  if (/mali/.test(s)) {
    const g = num(s, /mali-g(\d{2,3})/);
    if (isNaN(g)) return { kind: 'mobile', score: 10 };
    return { kind: 'mobile', score: g >= 710 || (g >= 76 && g < 100) ? 40 : g >= 610 || (g >= 68 && g < 100) ? 30 : 18 };
  }
  if (/immortalis/.test(s)) return { kind: 'mobile', score: 55 };
  if (/powervr|sgx|videocore|vivante/.test(s)) return { kind: 'mobile', score: 12 };
  return { kind: 'unknown', score: 40 };
}

/** The benchmark's workload takes about this long on a GPU of score 50 (see `collectDeviceInfo`). */
export const BENCH_REFERENCE_MS = 6;

export interface TierChoice {
  tier: DeviceTier;
  gpu: GpuClass;
  /** why (for the quality chip's tooltip and debugging) */
  reasons: string[];
}

const down = (t: DeviceTier, n = 1): DeviceTier => DEVICE_TIERS[Math.max(0, DEVICE_TIERS.indexOf(t) - n)];
const cap = (t: DeviceTier, max: DeviceTier): DeviceTier => (DEVICE_TIERS.indexOf(t) > DEVICE_TIERS.indexOf(max) ? max : t);

/** Pick the device tier from what the browser tells about it. */
export function deviceTier(info: DeviceInfo): TierChoice {
  const gpu = classifyGpu(info.gpu);
  const reasons: string[] = [];
  let score = gpu.score;
  // a measured GPU says more than a name we do not know (or a masked one)
  if (info.benchMs !== undefined && info.benchMs > 0 && (gpu.kind === 'unknown' || /^apple gpu$/i.test(info.gpu.trim()))) {
    const measured = Math.max(0, Math.min(100, 50 * (BENCH_REFERENCE_MS / info.benchMs)));
    reasons.push(`bench ${info.benchMs.toFixed(1)} ms`);
    score = gpu.kind === 'unknown' ? measured : (score + measured) / 2;
  }
  let tier: DeviceTier = gpu.kind === 'software' ? 'low' : score >= 75 ? 'top' : score >= 45 ? 'high' : score >= 25 ? 'mid' : 'low';
  reasons.push(`gpu ${gpu.kind} ${Math.round(score)}`);
  // weak devices start lower (automatic quality steps up again when there is headroom)
  if (info.mobile) {
    tier = cap(tier, 'mid');
    reasons.push('mobile');
  }
  if (info.chromebook) {
    tier = cap(tier, 'mid');
    reasons.push('chromebook');
  }
  if (info.memoryGB > 0 && info.memoryGB <= 4) {
    tier = cap(tier, info.memoryGB <= 2 ? 'low' : 'mid');
    reasons.push(`memory ${info.memoryGB} GB`);
  } else if (info.memoryGB > 0 && info.memoryGB < 8) tier = cap(tier, 'high');
  if (info.cores > 0 && info.cores <= 4) {
    tier = cap(tier, info.cores <= 2 ? 'low' : 'mid');
    reasons.push(`${info.cores} cores`);
  } else if (info.cores > 0 && info.cores < 6) tier = cap(tier, 'high');
  if (info.maxTextureSize > 0 && info.maxTextureSize < 4096) {
    tier = 'low';
    reasons.push('small textures');
  }
  // a big screen on a modest GPU: one step less (the high preset draws every CSS pixel)
  if (info.screenPixels > 3.6e6 && score < 60 && tier !== 'low') {
    tier = down(tier);
    reasons.push('large screen');
  }
  return { tier, gpu: { kind: gpu.kind, score: Math.round(score) }, reasons };
}

/** Is this probably a phone / tablet? (user agent, or a touch screen without a fine pointer) */
export function looksMobile(ua: string, coarseOnly: boolean): boolean {
  return /android|iphone|ipad|ipod|mobile|silk|kindle/i.test(ua) || coarseOnly;
}

/**
 * Read what the browser tells about the device (the renderer's own WebGL context; no extra context).
 * `bench` runs only when the GPU string says little (masked / unknown names).
 */
export function collectDeviceInfo(gl: WebGLRenderingContext | WebGL2RenderingContext, bench?: () => number): DeviceInfo {
  let gpu = '';
  try {
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    gpu = String((ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER)) ?? '');
  } catch {
    gpu = '';
  }
  const nav = (typeof navigator !== 'undefined' ? navigator : {}) as Navigator & { deviceMemory?: number };
  const coarseOnly =
    typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches && !matchMedia('(any-pointer: fine)').matches;
  const scr = typeof screen !== 'undefined' ? screen : { width: 1280, height: 800 };
  const info: DeviceInfo = {
    gpu,
    maxTextureSize: Number(gl.getParameter(gl.MAX_TEXTURE_SIZE)) || 0,
    cores: nav.hardwareConcurrency ?? 0,
    memoryGB: nav.deviceMemory ?? 0,
    mobile: looksMobile(nav.userAgent ?? '', coarseOnly),
    chromebook: /\bCrOS\b/.test(nav.userAgent ?? ''),
    screenPixels: scr.width * scr.height,
  };
  const kind = classifyGpu(gpu).kind;
  if (bench && (kind === 'unknown' || /^apple gpu$/i.test(gpu.trim()))) {
    try {
      info.benchMs = bench();
    } catch {
      /* no benchmark: the name decides */
    }
  }
  return info;
}

/**
 * A tiny GPU benchmark (only for GPUs we do not know by name): four full passes of a 512 × 512 target
 * with an arithmetic-heavy fragment shader, timed to a pixel read-back. Milliseconds per pass, or 0 when
 * it cannot run. Restore the renderer's state cache afterwards (`renderer.resetState()`).
 */
export function benchmarkGpu(gl: WebGLRenderingContext | WebGL2RenderingContext): number {
  const now = () => (typeof performance !== 'undefined' ? performance.now() : Date.now());
  const sh = (type: number, src: string) => {
    const s = gl.createShader(type)!;
    gl.shaderSource(s, src);
    gl.compileShader(s);
    return s;
  };
  const vs = sh(gl.VERTEX_SHADER, 'attribute vec2 p;void main(){gl_Position=vec4(p,0.0,1.0);}');
  const fs = sh(
    gl.FRAGMENT_SHADER,
    'precision highp float;uniform float k;void main(){vec2 u=gl_FragCoord.xy*0.013;float a=k;' +
      'for(int i=0;i<96;i++){a=sin(a*1.7+u.x)*cos(a*0.9-u.y)+fract(a*3.1);}gl_FragColor=vec4(a,a*0.5,0.0,1.0);}',
  );
  const prog = gl.createProgram()!;
  gl.attachShader(prog, vs);
  gl.attachShader(prog, fs);
  gl.linkProgram(prog);
  const tex = gl.createTexture();
  const fb = gl.createFramebuffer();
  const buf = gl.createBuffer();
  let ms = 0;
  try {
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) return 0;
    const S = 512;
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, S, S, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
    gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
    if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE) return 0;
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
    gl.useProgram(prog);
    const loc = gl.getAttribLocation(prog, 'p');
    gl.enableVertexAttribArray(loc);
    gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);
    gl.viewport(0, 0, S, S);
    gl.disable(gl.DEPTH_TEST);
    gl.disable(gl.BLEND);
    gl.disable(gl.SCISSOR_TEST);
    const px = new Uint8Array(4);
    const kLoc = gl.getUniformLocation(prog, 'k');
    // (the first draw links and uploads: not timed)
    gl.uniform1f(kLoc, 0.5);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px);
    const t0 = now();
    let n = 0;
    for (; n < 4; n++) {
      gl.uniform1f(kLoc, 0.7 + n * 0.1);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      // a very slow GPU: one pass says enough (no long stall at start-up)
      if (n === 0) {
        gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px);
        if (now() - t0 > 40) {
          n = 1;
          break;
        }
      }
    }
    gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px);
    ms = (now() - t0) / n;
  } catch {
    ms = 0;
  } finally {
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.deleteFramebuffer(fb);
    gl.deleteTexture(tex);
    gl.deleteBuffer(buf);
    gl.deleteProgram(prog);
    gl.deleteShader(vs);
    gl.deleteShader(fs);
  }
  return ms;
}
