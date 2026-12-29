import * as THREE from 'three';
import { finishes } from '../../materials/finishes';
import { applyShaderPatches } from '../../materials/shaderPatches';

/**
 * The material of the terrain: the site's ground finish (lawn) blended with seven more surfaces by
 * per-vertex weights (`splatA` = meadow, dry, forest, dirt; `splatB` = sand, mud, rock, snow).
 *
 * The lawn layer is the ground finish itself (its map, normal and roughness maps, colour and the same
 * low-frequency "macro" variation as `finishes.ts`), with UVs in meters like the ground plane, so where
 * the terrain meets the plain lawn there is no seam. The other seven layers are the colour maps of their
 * finishes (generated, then photographic once loaded) packed into one texture array: one sampler for
 * all of them, so the terrain needs no more texture units than an ordinary finish.
 */

/** finishes of layers 1..7 (layer 0 is the site's ground) */
export const TERRAIN_LAYER_FINISHES = ['grass-dry', 'forest-floor', 'park-path', 'sand', 'mud', 'rock', 'snow'] as const;
/** roughness of layers 1..7 */
const ROUGH = [0.95, 0.92, 0.93, 0.95, 0.42, 0.86, 0.64];
const RES = 512;
const hasDom = typeof document !== 'undefined';

export class TerrainMaterial {
  readonly material: THREE.MeshStandardMaterial;
  private layers: THREE.DataArrayTexture;
  private sources: Array<unknown> = TERRAIN_LAYER_FINISHES.map(() => null);
  private ctx: CanvasRenderingContext2D | null = null;
  private uniforms = {
    terrainLayers: { value: null as THREE.DataArrayTexture | null },
    terrainScale: { value: TERRAIN_LAYER_FINISHES.map(() => new THREE.Vector2(0.5, 0.5)) },
    terrainTint: { value: TERRAIN_LAYER_FINISHES.map(() => new THREE.Color(1, 1, 1)) },
    terrainRough: { value: ROUGH.slice() },
    /** 1: the ground near the eye has a relief (three more texture reads per pixel: not on weaker computers) */
    terrainRelief: { value: 1 },
    finishMacroMap: { value: null as THREE.Texture | null },
    finishMacroScale: { value: new THREE.Vector4(0.4, 0.4, 0.17, 0.17) },
    finishMacroParams: { value: new THREE.Vector2(0.2, 0) },
    finishMacroTint: { value: new THREE.Color(1, 1, 1) },
  };
  private ground = '';

  setRelief(on: boolean): void {
    this.uniforms.terrainRelief.value = on ? 1 : 0;
  }

  constructor() {
    const data = new Uint8Array(RES * RES * 4 * TERRAIN_LAYER_FINISHES.length).fill(128);
    this.layers = new THREE.DataArrayTexture(data, RES, RES, TERRAIN_LAYER_FINISHES.length);
    this.layers.format = THREE.RGBAFormat;
    this.layers.type = THREE.UnsignedByteType;
    this.layers.colorSpace = THREE.SRGBColorSpace;
    this.layers.wrapS = this.layers.wrapT = THREE.RepeatWrapping;
    this.layers.magFilter = THREE.LinearFilter;
    this.layers.minFilter = THREE.LinearMipmapLinearFilter;
    this.layers.generateMipmaps = true;
    this.layers.anisotropy = 4;
    this.layers.needsUpdate = true;
    this.uniforms.terrainLayers.value = this.layers;
    const m = new THREE.MeshStandardMaterial({ color: '#ffffff', roughness: 1 });
    m.name = 'terrain';
    const u = this.uniforms;
    m.onBeforeCompile = (shader) => {
      applyShaderPatches(shader);
      Object.assign(shader.uniforms, u);
      shader.vertexShader =
        'attribute vec4 skirt;\nattribute vec4 splatA;\nattribute vec4 splatB;\nvarying vec4 vSplatA;\nvarying vec4 vSplatB;\nvarying vec2 vTerrainXZ;\nvarying vec2 vGround;\n' +
        shader.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\nvSplatA = splatA;\nvSplatB = splatB;\nvTerrainXZ = position.xz;\nvGround = skirt.yz / 255.0;').replace(
          '#include <project_vertex>',
          // The ground is drawn a few pixels' worth of its own slope behind (setDepthLayer): seen at a flat
          // angle that is metres, and the upright skirts, which have no such slope, showed through it as
          // dotted lines along the chunk borders. They go back at least as far: in depth one pixel along a
          // surface is near / (distance of the eye from its plane × focal length in pixels).
          `#include <project_vertex>
if ( skirt.x > 0.5 ) {
  float skirtNear = projectionMatrix[ 3 ][ 2 ] / ( projectionMatrix[ 2 ][ 2 ] - 1.0 );
  float skirtH = max( abs( dot( cameraPosition - ( modelMatrix * vec4( transformed, 1.0 ) ).xyz, normal ) ), 0.12 );
  gl_Position.z += gl_Position.w * min( 0.02, 14.0 * skirtNear / ( skirtH * 450.0 * projectionMatrix[ 1 ][ 1 ] ) );
}`,
        );
      shader.fragmentShader =
        `varying vec4 vSplatA;
varying vec4 vSplatB;
varying vec2 vTerrainXZ;
varying vec2 vGround;
uniform float terrainRelief;
uniform mediump sampler2DArray terrainLayers;
uniform vec2 terrainScale[7];
uniform vec3 terrainTint[7];
uniform float terrainRough[7];
uniform sampler2D finishMacroMap;
uniform vec4 finishMacroScale;
uniform vec2 finishMacroParams;
uniform vec3 finishMacroTint;
` +
        shader.fragmentShader
          .replace(
            '#include <map_fragment>',
            `#include <map_fragment>
float terrainOther = 0.0;
float terrainRgh = 0.0;
int terrainTop = -1;
{
  // the lawn exactly as the ground finish draws it (macro variation included)
  vec2 fmUv = vMapUv;
  float fm1 = texture2D( finishMacroMap, fmUv * finishMacroScale.xy ).r;
  vec2 fmRot = vec2( fmUv.x * 0.8 - fmUv.y * 0.6, fmUv.x * 0.6 + fmUv.y * 0.8 );
  float fm2 = texture2D( finishMacroMap, fmRot * finishMacroScale.zw + 0.37 ).r;
  float fm = ( fm1 * 0.55 + fm2 * 0.45 - 0.5 ) * 2.6;
  vec3 c0 = diffuseColor.rgb * ( 1.0 + clamp( fm, -1.0, 1.0 ) * finishMacroParams.x );
  c0 = mix( c0, c0 * finishMacroTint, clamp( fm, 0.0, 1.0 ) * finishMacroParams.y );
  // out in the open nobody mows or waters: patches of dry grass, duller and darker greens, all by how wild
  // the land is (0 along the town, where this ground meets the plain lawn)
  float wild = vGround.x;
  // (slow waves across each other instead of one more texture read)
  float fm3 = 0.5 + 0.13 * ( sin( vTerrainXZ.x * 0.047 + 2.1 * sin( vTerrainXZ.y * 0.031 ) ) + sin( vTerrainXZ.y * 0.059 + 1.7 * sin( vTerrainXZ.x * 0.023 + 1.3 ) ) );
  float parched = wild * 0.78 * smoothstep( 0.43, 0.62, fm3 * 0.62 + fm2 * 0.38 );
  vec4 wA = vSplatA;
  vec4 wB = vSplatB;
  wA.y += wA.x * parched;
  wA.x *= 1.0 - parched;
  // under the trees: litter with grass coming through in patches, not one sheet of leaves
  float under = wA.z * wild * 0.75 * smoothstep( 0.44, 0.64, fm3 * 0.4 + fm2 * 0.6 );
  wA.z -= under;
  wA.x += under * 0.55;
  wA.y += under * 0.45;
  c0 *= mix( vec3( 1.0 ), vec3( 0.9, 0.86, 0.7 ) * ( 0.86 + 0.3 * fm1 ), wild );
  float tvar = 1.0 + clamp( fm, -1.0, 1.0 ) * 0.14;
  // where surfaces meet, what stands higher (pebbles, leaves, tufts: the brighter part of the picture) wins:
  // gravel runs out between the blades instead of fading away
  float l0 = wA.x * ( 0.3 + 2.4 * dot( c0, vec3( 0.33 ) ) );
  vec3 col = c0 * l0;
  float sum = l0;
  float best = 0.35;
  #define TERRAIN_LAYER( I, W ) if ( W > 0.004 ) { vec3 t = texture( terrainLayers, vec3( vTerrainXZ * terrainScale[ I ], float( I ) ) ).rgb * terrainTint[ I ]; float k = W * ( 0.3 + 2.4 * dot( t, vec3( 0.33 ) ) ); col += t * tvar * k; sum += k; terrainRgh += terrainRough[ I ] * k; terrainOther += k; if ( W > best ) { best = W; terrainTop = I; } }
  TERRAIN_LAYER( 0, wA.y )
  if ( wA.z > 0.004 ) {
    // (old leaves and needles are brown and grey: fresh autumn orange only here and there)
    vec3 t = texture( terrainLayers, vec3( vTerrainXZ * terrainScale[ 1 ], 1.0 ) ).rgb * terrainTint[ 1 ];
    t = mix( vec3( dot( t, vec3( 0.33 ) ) ) * vec3( 1.06, 0.98, 0.84 ), t, 0.35 + 0.3 * fm1 ) * ( 0.62 + 0.3 * fm3 );
    float k = wA.z * ( 0.3 + 2.4 * dot( t, vec3( 0.33 ) ) );
    col += t * tvar * k; sum += k; terrainRgh += terrainRough[ 1 ] * k; terrainOther += k;
    if ( wA.z > best ) { best = wA.z; terrainTop = 1; }
  }
  TERRAIN_LAYER( 2, wA.w )
  TERRAIN_LAYER( 3, wB.x )
  TERRAIN_LAYER( 4, wB.y )
  TERRAIN_LAYER( 5, wB.z )
  TERRAIN_LAYER( 6, wB.w )
  sum = max( sum, 1e-4 );
  terrainOther /= sum;
  terrainRgh /= sum;
  // wet ground by the water is darker and has a sheen
  diffuseColor.rgb = col / sum * ( 1.0 - 0.45 * vGround.y );
}`,
          )
          .replace(
            '#include <roughnessmap_fragment>',
            '#include <roughnessmap_fragment>\nroughnessFactor = mix( roughnessFactor * ( 1.0 - terrainOther ) + terrainRgh, 0.32, vGround.y * 0.75 );',
          )
          .replace(
            '#include <normal_fragment_maps>',
            `#include <normal_fragment_maps>
normal = normalize( mix( normal, nonPerturbedNormal, clamp( terrainOther, 0.0, 1.0 ) ) );
// near the eye the main surface gets a relief of its own (leaves, pebbles, ripples in the sand: the
// brightness of its picture as a height, two more reads of the same array)
float terrainNear = 1.0 - smoothstep( 9.0, 30.0, vViewPosition.z );
if ( terrainRelief > 0.5 && terrainTop >= 0 && terrainNear > 0.01 ) {
  vec2 tu = vTerrainXZ * terrainScale[ terrainTop ];
  float tl = float( terrainTop );
  const float te = 1.6 / ${RES}.0;
  vec3 tg = vec3( 0.33 );
  float t0 = dot( texture( terrainLayers, vec3( tu, tl ) ).rgb, tg );
  vec2 ts = vec2( dot( texture( terrainLayers, vec3( tu + vec2( te, 0.0 ), tl ) ).rgb, tg ), dot( texture( terrainLayers, vec3( tu + vec2( 0.0, te ), tl ) ).rgb, tg ) ) - t0;
  ts *= 2.6 * terrainNear * terrainOther * ( 1.0 - 0.6 * vGround.y );
  normal = normalize( normal - ( viewMatrix * vec4( ts.x, 0.0, ts.y, 0.0 ) ).xyz );
}`,
          );
    };
    m.customProgramCacheKey = () => 'terrain-splat-5';
    this.material = m;
    if (hasDom) {
      const c = document.createElement('canvas');
      c.width = c.height = RES;
      this.ctx = c.getContext('2d', { willReadFrequently: true });
    }
  }

  /**
   * Follow the ground finish and the layers' textures (generated first, then photographic when they
   * arrive): cheap when nothing changed. Call every frame or so.
   */
  sync(groundFinish: string): void {
    const base = finishes.material(groundFinish);
    const m = this.material;
    if (m.map !== base.map || m.normalMap !== base.normalMap || m.roughnessMap !== base.roughnessMap || groundFinish !== this.ground) {
      const program = !!m.map !== !!base.map || !!m.normalMap !== !!base.normalMap || !!m.roughnessMap !== !!base.roughnessMap;
      this.ground = groundFinish;
      m.map = base.map;
      m.normalMap = base.normalMap;
      m.roughnessMap = base.roughnessMap;
      m.color.copy(base.color);
      m.roughness = base.roughness;
      m.normalScale.copy(base.normalScale);
      if (program) m.needsUpdate = true;
    }
    const macro = base.userData.finishMacro as
      | { finishMacroMap: { value: THREE.Texture }; finishMacroScale: { value: THREE.Vector4 }; finishMacroParams: { value: THREE.Vector2 }; finishMacroTint: { value: THREE.Color } }
      | undefined;
    const u = this.uniforms;
    if (macro) {
      u.finishMacroMap.value = macro.finishMacroMap.value;
      u.finishMacroScale.value.copy(macro.finishMacroScale.value);
      u.finishMacroParams.value.copy(macro.finishMacroParams.value);
      u.finishMacroTint.value.copy(macro.finishMacroTint.value);
    } else u.finishMacroParams.value.set(0, 0);
    if (!u.finishMacroMap.value) u.finishMacroMap.value = base.map;
    TERRAIN_LAYER_FINISHES.forEach((id, i) => {
      const lm = finishes.material(id);
      const map = lm.map;
      if (!map) return;
      u.terrainScale.value[i].copy(map.repeat);
      u.terrainTint.value[i].copy(lm.color);
      if (this.sources[i] === map.image) return;
      if (this.pack(i, map.image)) this.sources[i] = map.image;
    });
  }

  /** Draw one layer's image into the array (false: the image is not ready yet). */
  private pack(i: number, img: unknown): boolean {
    const ctx = this.ctx;
    if (!ctx || !img) return false;
    const src = img as CanvasImageSource & { width?: number; height?: number; data?: ArrayLike<number> };
    try {
      if (src.data && src.width && src.height && !(src instanceof HTMLCanvasElement)) {
        // raw pixels (DataTexture image)
        const id = new ImageData(new Uint8ClampedArray(src.data as ArrayLike<number>), src.width, src.height);
        const tmp = document.createElement('canvas');
        tmp.width = src.width;
        tmp.height = src.height;
        tmp.getContext('2d')!.putImageData(id, 0, 0);
        ctx.drawImage(tmp, 0, 0, RES, RES);
      } else {
        if (!src.width) return false;
        ctx.drawImage(src, 0, 0, RES, RES);
      }
    } catch {
      return false;
    }
    const px = ctx.getImageData(0, 0, RES, RES).data;
    const data = this.layers.image.data as Uint8Array;
    data.set(px, i * RES * RES * 4);
    this.layers.addLayerUpdate(i);
    this.layers.needsUpdate = true;
    return true;
  }

  dispose(): void {
    this.layers.dispose();
    this.material.dispose();
  }
}
