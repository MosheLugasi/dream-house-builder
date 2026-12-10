import * as THREE from 'three';

/**
 * Aerial perspective for every material, through three's fog chunks (patched once, before any program
 * is compiled; nothing per material). The scene keeps a plain `THREE.Fog`, whose two numbers get a new
 * meaning:
 *  - `near`: haze distance at ground level, m (the optical depth of the air is distance / near): far
 *    things fade into the sky's horizon colour; the haze thins out with height, so a view from above
 *    sees through more air before it gets as hazy as a street view,
 *  - `far`: the world's edge, which fades out completely between 60 % and 100 % of it.
 * In lit materials the haze also glows towards the sun (forward scattering), in the sun's own colour.
 * `FogExp2` keeps three's behaviour.
 */

/** height over which the haze thins out by 1/e, m */
const HAZE_HEIGHT = 100;
/** forward scattering towards the sun, × the sun's light */
const HAZE_SUN = 0.09;

let installed = false;

export function installAtmosphericFog(): void {
  if (installed) return;
  installed = true;
  const C = THREE.ShaderChunk as unknown as Record<string, string>;
  C.fog_pars_vertex = /* glsl */ `
#ifdef USE_FOG
	varying float vFogDepth;
	varying vec3 vFogView;
#endif
`;
  C.fog_vertex = /* glsl */ `
#ifdef USE_FOG
	vFogDepth = - mvPosition.z;
	vFogView = mvPosition.xyz;
#endif
`;
  C.fog_pars_fragment = /* glsl */ `
#ifdef USE_FOG
	uniform vec3 fogColor;
	varying float vFogDepth;
	varying vec3 vFogView;
	#ifdef FOG_EXP2
		uniform float fogDensity;
	#else
		uniform float fogNear;
		uniform float fogFar;
	#endif
#endif
`;
  C.fog_fragment = /* glsl */ `
#ifdef USE_FOG
	#ifdef FOG_EXP2
		float fogFactor = 1.0 - exp( - fogDensity * fogDensity * vFogDepth * vFogDepth );
		gl_FragColor.rgb = mix( gl_FragColor.rgb, fogColor, fogFactor );
	#else
		// the ray from the eye in world space (view → world: the transpose of the view rotation)
		vec3 fogRay = ( vec4( vFogView, 0.0 ) * viewMatrix ).xyz;
		float fogDist = length( vFogView );
		// exponential height fog: optical depth = ∫ density, density = exp( -height / H ) / near
		float fogK = fogRay.y / ${HAZE_HEIGHT.toFixed(1)};
		float fogLine = abs( fogK ) > 1e-3 ? ( 1.0 - exp( - fogK ) ) / fogK : 1.0 - 0.5 * fogK;
		float fogOptical = fogDist / fogNear * exp( - max( cameraPosition.y, 0.0 ) / ${HAZE_HEIGHT.toFixed(1)} ) * fogLine;
		float fogFactor = max( 1.0 - exp( - fogOptical ), smoothstep( fogFar * 0.6, fogFar, fogDist ) );
		vec3 fogTint = fogColor;
		#if defined( FOG_LIT ) && NUM_DIR_LIGHTS > 0
			float fogSun = pow( max( dot( vFogView / max( fogDist, 1e-4 ), directionalLights[ 0 ].direction ), 0.0 ), 6.0 );
			fogTint += directionalLights[ 0 ].color * ( fogSun * ${HAZE_SUN.toFixed(3)} );
		#endif
		gl_FragColor.rgb = mix( gl_FragColor.rgb, fogTint, fogFactor );
	#endif
#endif
`;
  // lit materials declare the light uniforms: let the fog know it may read the sun
  if (!C.lights_pars_begin.includes('FOG_LIT')) C.lights_pars_begin = '#define FOG_LIT\n' + C.lights_pars_begin;
}

/** Fraction of a colour that the haze replaces at a distance (CPU mirror of the shader, for tests / tuning). */
export function hazeAmount(dist: number, rayDy: number, cameraY: number, near: number, far: number): number {
  const k = rayDy / HAZE_HEIGHT;
  const line = Math.abs(k) > 1e-3 ? (1 - Math.exp(-k)) / k : 1 - 0.5 * k;
  const optical = (dist / near) * Math.exp(-Math.max(cameraY, 0) / HAZE_HEIGHT) * line;
  const t = Math.max(0, Math.min(1, (dist - far * 0.6) / (far * 0.4)));
  return Math.max(1 - Math.exp(-optical), t * t * (3 - 2 * t));
}
