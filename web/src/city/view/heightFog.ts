// Fog that is thicker near the ground, so streets dissolve and rooftops float
// (art direction, "Fog and atmosphere"). Patches three's fog chunks once, for
// every material on the page: the distance fog stays FogExp2 and a height
// term is added on top. cityFogFactor() is also used by the glow shaders,
// which fade to black rather than to the fog colour.

import { ShaderChunk } from "three";

export interface HeightFog {
  /** Extra fog at ground level, 0..1. */
  density: number;
  /** Height over which it thins out by e. */
  falloff: number;
  /** How quickly it builds with distance from the camera. */
  ramp: number;
}

export const DEFAULT_HEIGHT_FOG: HeightFog = { density: 0.62, falloff: 4.5, ramp: 0.012 };

const f = (n: number): string => (Number.isInteger(n) ? `${n}.0` : String(n));

let patched = false;

export function installHeightFog(h: HeightFog = DEFAULT_HEIGHT_FOG): void {
  if (patched) return;
  patched = true;
  ShaderChunk.fog_pars_vertex = /* glsl */ `
#ifdef USE_FOG
  varying float vFogDepth;
  varying float vFogHeight;
#endif
`;
  ShaderChunk.fog_vertex = /* glsl */ `
#ifdef USE_FOG
  vFogDepth = - mvPosition.z;
  vFogHeight = ( transpose( mat3( viewMatrix ) ) * ( mvPosition.xyz - viewMatrix[ 3 ].xyz ) ).y;
#endif
`;
  ShaderChunk.fog_pars_fragment = /* glsl */ `
#ifdef USE_FOG
  uniform vec3 fogColor;
  varying float vFogDepth;
  varying float vFogHeight;
  #ifdef FOG_EXP2
    uniform float fogDensity;
  #else
    uniform float fogNear;
    uniform float fogFar;
  #endif
  float cityFogFactor() {
    #ifdef FOG_EXP2
      float base = 1.0 - exp( - fogDensity * fogDensity * vFogDepth * vFogDepth );
    #else
      float base = smoothstep( fogNear, fogFar, vFogDepth );
    #endif
    float hf = ${f(h.density)} * exp( - max( vFogHeight, 0.0 ) / ${f(h.falloff)} ) * ( 1.0 - exp( - vFogDepth * ${f(h.ramp)} ) );
    return clamp( 1.0 - ( 1.0 - base ) * ( 1.0 - hf ), 0.0, 1.0 );
  }
#endif
`;
  ShaderChunk.fog_fragment = /* glsl */ `
#ifdef USE_FOG
  gl_FragColor.rgb = mix( gl_FragColor.rgb, fogColor, cityFogFactor() );
#endif
`;
}
