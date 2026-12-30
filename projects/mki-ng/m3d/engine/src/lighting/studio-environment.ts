import {
  BackSide,
  Color,
  DoubleSide,
  Mesh,
  MeshBasicMaterial,
  PlaneGeometry,
  Scene,
  ShaderMaterial,
  SphereGeometry,
  Vector3,
  type BufferGeometry,
  type Material,
} from 'three';
import { kelvinToLinear, polarToPosition, type StudioSettings, type Vec3 } from './render-settings';

/** Scale of the studio; an environment map keeps directions only, so it sets apparent sizes (LR-132). */
export const STUDIO_SCALE = 12;
/** Blur applied when the studio is baked, in radians (LR-131). */
export const STUDIO_BAKE_SIGMA = 0.02;
/** Blur applied when the reference room is baked (LR-147). */
export const ROOM_BAKE_SIGMA = 0.04;

export const STUDIO_SHELL = Object.freeze({
  radiusRatio: 1.6,
  widthSegments: 32,
  heightSegments: 16,
  exponent: 1.4,
  topGain: 1.6,
  bottomGain: 0.25,
  topColor: Object.freeze([1, 1, 1] as const),
  bottomColor: Object.freeze([0.85, 0.87, 0.95] as const),
});

/** One glowing rectangle of the studio. Colors are linear (LR-18). */
export interface StudioPanel {
  name: string;
  width: number;
  height: number;
  /** Linear color before the power is applied. */
  color: readonly [number, number, number];
  power: number;
  position: Vec3;
  /** Lies flat, long side along X, instead of standing and facing the center. */
  flat?: boolean;
}

/** The seven panels for a set of studio settings (LR-138 to LR-143). */
export function studioPanels(studio: Readonly<StudioSettings>): StudioPanel[] {
  const e = STUDIO_SCALE;
  return [
    {
      name: 'key',
      width: studio.key.width,
      height: studio.key.width * 0.72,
      color: kelvinToLinear(studio.key.kelvin),
      power: studio.key.power,
      position: polarToPosition(studio.key.azimuthDeg, studio.key.elevationDeg, 0.72 * e),
    },
    {
      name: 'fill',
      width: studio.fill.width,
      height: studio.fill.width * 0.8,
      color: [0.88, 0.93, 1.0],
      power: studio.fill.power,
      position: polarToPosition(58, 12, 0.85 * e),
    },
    {
      name: 'rim',
      width: studio.rim.width,
      height: studio.rim.width * 0.28,
      color: [1.0, 0.98, 0.95],
      power: studio.rim.power,
      position: polarToPosition(168, 30, 0.8 * e),
    },
    {
      name: 'top',
      width: 1.15 * e,
      height: 0.16 * e,
      color: [1, 1, 1],
      power: studio.top.power,
      position: { x: 0, y: 0.92 * e, z: 0 },
      flat: true,
    },
    {
      name: 'side-left',
      width: 0.1 * e,
      height: 1.1 * e,
      color: [1, 1, 1],
      power: studio.side.power,
      position: polarToPosition(-95, 8, 0.88 * e),
    },
    {
      name: 'side-right',
      width: 0.1 * e,
      height: 1.1 * e,
      color: [1, 1, 1],
      power: studio.side.power,
      position: polarToPosition(95, 8, 0.88 * e),
    },
    {
      name: 'bounce',
      width: 1.3 * e,
      height: 0.9 * e,
      color: [1, 0.99, 0.97],
      power: studio.bounce.power,
      position: { x: 0, y: -0.55 * e, z: 0.3 * e },
    },
  ];
}

/** Top and bottom colors of the shell for a wall level (LR-135). */
export function shellColors(level: number): { top: [number, number, number]; bottom: [number, number, number] } {
  const top = STUDIO_SHELL.topColor.map((c) => c * level * STUDIO_SHELL.topGain) as [number, number, number];
  const bottom = STUDIO_SHELL.bottomColor.map((c) => c * level * STUDIO_SHELL.bottomGain) as [number, number, number];
  return { top, bottom };
}

/** Shell color for a direction whose vertical component is `y` (LR-134). */
export function shellColorAt(y: number, level: number): [number, number, number] {
  const { top, bottom } = shellColors(level);
  const h = Math.pow(Math.min(1, Math.max(0, 0.5 * y + 0.5)), STUDIO_SHELL.exponent);
  return [0, 1, 2].map((i) => bottom[i]! + (top[i]! - bottom[i]!) * h) as [number, number, number];
}

const SHELL_VERTEX = /* glsl */ `
varying vec3 vDirection;
void main() {
  vDirection = normalize( ( modelMatrix * vec4( position, 0.0 ) ).xyz );
  gl_Position = projectionMatrix * modelViewMatrix * vec4( position, 1.0 );
}`;

const SHELL_FRAGMENT = /* glsl */ `
uniform vec3 topColor;
uniform vec3 bottomColor;
uniform float exponent;
varying vec3 vDirection;
void main() {
  float h = pow( clamp( 0.5 * normalize( vDirection ).y + 0.5, 0.0, 1.0 ), exponent );
  gl_FragColor = vec4( bottomColor + ( topColor - bottomColor ) * h, 1.0 );
}`;

/**
 * A temporary scene: a faintly graded shell around seven glowing panels placed the way product
 * photography lights a subject. Baked into an environment map, the panels show up as shaped
 * softbox reflections (LR-131). Free it with `disposeStudioScene` right after baking.
 */
export function buildStudioScene(studio: Readonly<StudioSettings>): Scene {
  const scene = new Scene();
  const colors = shellColors(studio.wall.level);
  const shell = new Mesh(
    new SphereGeometry(
      STUDIO_SHELL.radiusRatio * STUDIO_SCALE,
      STUDIO_SHELL.widthSegments,
      STUDIO_SHELL.heightSegments,
    ),
    new ShaderMaterial({
      uniforms: {
        topColor: { value: new Vector3(...colors.top) },
        bottomColor: { value: new Vector3(...colors.bottom) },
        exponent: { value: STUDIO_SHELL.exponent },
      },
      vertexShader: SHELL_VERTEX,
      fragmentShader: SHELL_FRAGMENT,
      side: BackSide,
      depthWrite: false,
      toneMapped: false,
    }),
  );
  shell.name = 'shell';
  scene.add(shell);

  for (const panel of studioPanels(studio)) {
    const power = Math.max(0, panel.power);
    const material = new MeshBasicMaterial({ side: DoubleSide, fog: false, toneMapped: false });
    // Stored as given: these values are already linear and may exceed 1 (LR-137).
    material.color = new Color().setRGB(panel.color[0] * power, panel.color[1] * power, panel.color[2] * power);
    const mesh = new Mesh(new PlaneGeometry(panel.width, panel.height), material);
    mesh.name = panel.name;
    mesh.position.set(panel.position.x, panel.position.y, panel.position.z);
    if (panel.flat) mesh.rotation.x = Math.PI / 2;
    else mesh.lookAt(0, 0, 0);
    scene.add(mesh);
  }
  return scene;
}

/** Frees every geometry and material of a temporary scene and empties it (LR-145). */
export function disposeStudioScene(scene: Scene): void {
  scene.traverse((object) => {
    const mesh = object as Mesh<BufferGeometry, Material | Material[]>;
    if (!mesh.isMesh) return;
    mesh.geometry.dispose();
    for (const material of Array.isArray(mesh.material) ? mesh.material : [mesh.material]) material.dispose();
  });
  scene.clear();
}
