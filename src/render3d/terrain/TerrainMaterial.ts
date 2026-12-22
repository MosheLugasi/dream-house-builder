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
    finishMacroMap: { value: null as THREE.Texture | null },
    finishMacroScale: { value: new THREE.Vector4(0.4, 0.4, 0.17, 0.17) },
    finishMacroParams: { value: new THREE.Vector2(0.2, 0) },
    finishMacroTint: { value: new THREE.Color(1, 1, 1) },
  };
  private ground = '';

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
        'attribute vec4 skirt;\nattribute vec4 splatA;\nattribute vec4 splatB;\nvarying vec4 vSplatA;\nvarying vec4 vSplatB;\nvarying vec2 vTerrainXZ;\n' +
        shader.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\nvSplatA = splatA;\nvSplatB = splatB;\nvTerrainXZ = position.xz;').replace(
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
{
  // the lawn exactly as the ground finish draws it (macro variation included)
  vec2 fmUv = vMapUv;
  float fm1 = texture2D( finishMacroMap, fmUv * finishMacroScale.xy ).r;
  vec2 fmRot = vec2( fmUv.x * 0.8 - fmUv.y * 0.6, fmUv.x * 0.6 + fmUv.y * 0.8 );
  float fm2 = texture2D( finishMacroMap, fmRot * finishMacroScale.zw + 0.37 ).r;
  float fm = ( fm1 * 0.55 + fm2 * 0.45 - 0.5 ) * 2.6;
  vec3 c0 = diffuseColor.rgb * ( 1.0 + clamp( fm, -1.0, 1.0 ) * finishMacroParams.x );
  c0 = mix( c0, c0 * finishMacroTint, clamp( fm, 0.0, 1.0 ) * finishMacroParams.y );
  vec3 col = c0 * vSplatA.x;
  float tvar = 1.0 + clamp( fm, -1.0, 1.0 ) * 0.14;
  #define TERRAIN_LAYER( I, W ) if ( W > 0.004 ) { col += texture( terrainLayers, vec3( vTerrainXZ * terrainScale[ I ], float( I ) ) ).rgb * terrainTint[ I ] * tvar * W; terrainRgh += terrainRough[ I ] * W; terrainOther += W; }
  TERRAIN_LAYER( 0, vSplatA.y )
  TERRAIN_LAYER( 1, vSplatA.z )
  TERRAIN_LAYER( 2, vSplatA.w )
  TERRAIN_LAYER( 3, vSplatB.x )
  TERRAIN_LAYER( 4, vSplatB.y )
  TERRAIN_LAYER( 5, vSplatB.z )
  TERRAIN_LAYER( 6, vSplatB.w )
  diffuseColor.rgb = col / max( 0.001, vSplatA.x + terrainOther );
}`,
          )
          .replace(
            '#include <roughnessmap_fragment>',
            '#include <roughnessmap_fragment>\nroughnessFactor = roughnessFactor * ( 1.0 - terrainOther ) + terrainRgh;',
          )
          .replace(
            '#include <normal_fragment_maps>',
            '#include <normal_fragment_maps>\nnormal = normalize( mix( normal, nonPerturbedNormal, clamp( terrainOther * 0.6, 0.0, 1.0 ) ) );',
          );
    };
    m.customProgramCacheKey = () => 'terrain-splat-2';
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
