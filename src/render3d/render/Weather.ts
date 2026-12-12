import * as T from 'three';
import { windStrength, windTime } from '../effects';
import { roadWetness } from '../../materials/finishes';

export type WeatherMode = 'clear' | 'overcast' | 'rain';

// Camera-local rain volume. Each streak has two vertices and falls entirely on the GPU.
// The extra gap around the viewer keeps rain off the inside of vehicle windscreens.
export class Weather {
  private drops?: T.LineSegments<T.BufferGeometry, T.ShaderMaterial>;
  private make() {
    const positions = new Float32Array(960 * 6);
    let seed = 3162;
    const rand = () => (seed = (Math.imul(1664525, seed) + 1013904223) >>> 0) / 4294967296;
    for (let i = 0; i < positions.length; i += 6) {
      const x = rand() * 26,
        y = rand() * 15,
        z = rand() * 26;
      positions.set([x, y, z, x, y + 0.19, z], i);
    }
    const geo = new T.BufferGeometry();
    geo.setAttribute('position', new T.BufferAttribute(positions, 3));
    const mat = new T.ShaderMaterial({
      uniforms: { clock: windTime, floorY: { value: 0 }, brightness: { value: 1 } },
      transparent: true,
      depthWrite: false,
      vertexShader: `
 uniform float clock,floorY;
 varying float fade;
 void main(){
 float end=mod(float(gl_VertexID),2.);
 vec3 p=position-vec3(.0,.19*end,.0);
 vec2 drift=vec2(1.6,.48);
 p.xz=mod(p.xz+drift*clock-cameraPosition.xz+13.,26.)-13.;
 p.y=mod(p.y-12.*clock,15.)-4.;
 fade=(1.-smoothstep(6.,13.,length(p.xz)))*smoothstep(1.55,2.7,length(p.xz))*step(floorY,p.y+cameraPosition.y);
 p+=cameraPosition+vec3(-.026,.19,-.008)*end;
 gl_Position=projectionMatrix*viewMatrix*vec4(p,1.);
 }`,
      fragmentShader: `
 uniform float brightness;
 varying float fade;
 void main(){
 gl_FragColor=vec4(vec3(.65,.78,.9)*brightness,.28*fade);
 #include <colorspace_fragment>
 }`,
    });
    const drops = new T.LineSegments(geo, mat);
    drops.frustumCulled = false;
    drops.name = 'rain';
    return drops;
  }
  update(scene: T.Scene, mode: WeatherMode, dt: number, indoors: boolean, floor: number, low: boolean, night: number) {
    const raining = mode === 'rain';
    const target = raining ? 1 : 0;
    const blend = 1 - Math.exp(-dt * (raining ? 0.8 : 0.13));
    roadWetness.value += (target - roadWetness.value) * blend;
    if (Math.abs(roadWetness.value - target) < 0.001) roadWetness.value = target;
    windStrength.value =
      (mode === 'clear' ? 1 : raining ? 2.1 : 1.45) * (1 + 0.19 * Math.sin(windTime.value * 0.87) + 0.12 * Math.sin(windTime.value * 1.7));
    if (!raining || indoors) {
      if (this.drops) this.drops.visible = false;
      return;
    }
    if (!this.drops) {
      this.drops = this.make();
      scene.add(this.drops);
    }
    this.drops.visible = true;
    this.drops.geometry.setDrawRange(0, low ? 560 : 1920);
    this.drops.material.uniforms.floorY.value = floor;
    this.drops.material.uniforms.brightness.value = 1 - 0.76 * night;
  }
  dispose() {
    this.drops?.removeFromParent();
    this.drops?.geometry.dispose();
    this.drops?.material.dispose();
    this.drops = undefined;
    roadWetness.value = 0;
    windStrength.value = 1;
  }
}
