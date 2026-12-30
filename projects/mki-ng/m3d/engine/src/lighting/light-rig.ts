import {
  AmbientLight,
  CircleGeometry,
  DataTexture,
  DirectionalLight,
  LinearFilter,
  Mesh,
  MeshStandardMaterial,
  RectAreaLight,
  RGBAFormat,
  ShadowMaterial,
  UnsignedByteType,
  Vector3,
  type Object3D,
  type Scene,
  type Texture,
  type WebGLRenderer,
} from 'three';
import { RectAreaLightUniformsLib } from 'three/addons/lights/RectAreaLightUniformsLib.js';
import type { LightRig, ViewerRenderer } from '../viewer/collaborators';
import { INITIAL_MODEL_METRICS, measureModel, type ModelMetrics } from '../viewer/model-measure';
import { ContactShadows } from './contact-shadows';
import { DEFAULT_RENDER_SETTINGS, cloneRenderSettings, polarToPosition, type RigSettings } from './render-settings';

/** Every distance and size of the rig is a multiple of the model radius (LR-45). */
export const RIG = Object.freeze({
  casterDistance: 4,
  casterColor: 0xffffff,
  fill: Object.freeze({ color: 0xdce6ff, azimuthDeg: 58, elevationDeg: 14, distance: 3.2, width: 3.0, height: 2.4 }),
  rim: Object.freeze({ color: 0xfff6ec, azimuthDeg: 165, elevationDeg: 28, distance: 3.0, width: 2.2, height: 0.8 }),
  shadowExtent: 2.2,
  shadowNear: 0.5,
  shadowFar: 8,
  shadowNormalBias: 0.02,
  shadowBias: -0.0005,
  jitterScale: 1.6,
  floorRadius: 9,
  floorSegments: 96,
  catcherLift: 0.0001,
  gradientSize: 512,
  gradientSolidUntil: 0.42,
  paperOrder: -2,
  catcherOrder: -1,
});

/** The three lights that stand in while a still is captured without the environment (LR-361). */
export const NEUTRAL_LIGHTS = Object.freeze({
  ambient: 0.9,
  key: Object.freeze({ intensity: 1.6, position: Object.freeze({ x: 5, y: 10, z: 7 }) }),
  fill: Object.freeze({ intensity: 0.6, position: Object.freeze({ x: -6, y: 4, z: -5 }) }),
});

/** White up to 42% of the radius, then a straight fade to black at the rim (LR-98). */
export function radialFadeValue(distanceRatio: number): number {
  if (distanceRatio <= RIG.gradientSolidUntil) return 1;
  if (distanceRatio >= 1) return 0;
  return 1 - (distanceRatio - RIG.gradientSolidUntil) / (1 - RIG.gradientSolidUntil);
}

/** The fade of the paper backdrop as a square image; it carries no color space. */
export function createRadialFadeTexture(size: number = RIG.gradientSize): DataTexture {
  const data = new Uint8Array(size * size * 4);
  const half = size / 2;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const dx = (x + 0.5 - half) / half;
      const dy = (y + 0.5 - half) / half;
      const value = Math.round(radialFadeValue(Math.hypot(dx, dy)) * 255);
      const i = (y * size + x) * 4;
      data[i] = data[i + 1] = data[i + 2] = value;
      data[i + 3] = 255;
    }
  }
  const texture = new DataTexture(data, size, size, RGBAFormat, UnsignedByteType);
  texture.magFilter = LinearFilter;
  texture.minFilter = LinearFilter;
  texture.needsUpdate = true;
  return texture;
}

/** The two unit vectors across the light direction that the key light is moved along (LR-86). */
export function jitterBasis(direction: Vector3): { u: Vector3; v: Vector3 } {
  const u = new Vector3(0, 1, 0).cross(direction);
  if (u.lengthSq() < 1e-12) u.set(1, 0, 0);
  u.normalize();
  const v = new Vector3().crossVectors(direction, u).normalize();
  return { u, v };
}

/**
 * One shadow-casting key light, two area lights, the ground in two layers and contact shadows.
 * The environment does most of the lighting; the rig adds what it cannot: cast shadows, the
 * darkening where the model touches the ground, and shaped highlights (LR-48).
 */
export class StudioLightRig implements LightRig {
  readonly caster = new DirectionalLight(RIG.casterColor, 0);
  readonly fill: RectAreaLight;
  readonly rim: RectAreaLight;
  /** The lit paper backdrop, below. */
  readonly paper: Mesh<CircleGeometry, MeshStandardMaterial>;
  /** Shows nothing but shadows, above. */
  readonly catcher: Mesh<CircleGeometry, ShadowMaterial>;
  readonly contact = new ContactShadows();

  private readonly floorGeometry: CircleGeometry;
  private readonly fade: DataTexture;
  private readonly base = new Vector3();
  private readonly center = new Vector3();
  private readonly scratch = new Vector3();
  private scene: Scene | null = null;
  private renderer: WebGLRenderer | null = null;
  private current: RigSettings = cloneRenderSettings(DEFAULT_RENDER_SETTINGS).rig;
  private modelMetrics: ModelMetrics = INITIAL_MODEL_METRICS;
  private disposed = false;

  constructor() {
    // Area lights need their lookup tables before the first one exists (LR-49).
    RectAreaLightUniformsLib.init();
    this.fill = new RectAreaLight(RIG.fill.color, 0, 1, 1);
    this.rim = new RectAreaLight(RIG.rim.color, 0, 1, 1);
    this.caster.name = 'm3d-key-light';
    this.fill.name = 'm3d-fill-light';
    this.rim.name = 'm3d-rim-light';

    this.caster.castShadow = true;
    this.caster.shadow.bias = RIG.shadowBias;
    // Shadow depth comes from the catcher's opacity alone.
    this.caster.shadow.intensity = 1;

    this.floorGeometry = new CircleGeometry(1, RIG.floorSegments).rotateX(-Math.PI / 2);
    this.fade = createRadialFadeTexture();
    this.paper = new Mesh(
      this.floorGeometry,
      new MeshStandardMaterial({
        metalness: 0,
        transparent: true,
        depthWrite: false,
        alphaMap: this.fade,
        polygonOffset: true,
        polygonOffsetFactor: 1,
        polygonOffsetUnits: 1,
      }),
    );
    this.paper.name = 'm3d-floor-paper';
    this.paper.renderOrder = RIG.paperOrder;
    this.paper.receiveShadow = false;

    this.catcher = new Mesh(
      this.floorGeometry,
      new ShadowMaterial({
        color: 0x000000,
        transparent: true,
        depthWrite: false,
        polygonOffset: true,
        polygonOffsetFactor: 1,
        polygonOffsetUnits: 1,
      }),
    );
    this.catcher.name = 'm3d-floor-shadow';
    this.catcher.renderOrder = RIG.catcherOrder;
    this.catcher.receiveShadow = true;
  }

  get metrics(): ModelMetrics {
    return this.modelMetrics;
  }

  get settings(): Readonly<RigSettings> {
    return this.current;
  }

  /** Base position of the key light, before any jitter. */
  get casterBasePosition(): Readonly<Vector3> {
    return this.base;
  }

  attach(scene: Scene, renderer?: ViewerRenderer): void {
    if (this.disposed) return;
    this.scene = scene;
    this.renderer = (renderer as WebGLRenderer | undefined) ?? null;
    scene.add(this.caster, this.caster.target, this.fill, this.rim, this.paper, this.catcher, this.contact.group);
    this.update(this.current);
  }

  /** Applies the rig settings. Nothing is rebuilt except a shadow map whose size changed (LR-10). */
  update(settings: Readonly<RigSettings>): void {
    this.current = {
      ...settings,
      caster: { ...settings.caster },
      areaFill: { ...settings.areaFill },
      areaRim: { ...settings.areaRim },
      shadow: { ...settings.shadow },
      contact: { ...settings.contact },
      floor: { ...settings.floor },
    };
    const { radius: r, center, floorY } = this.modelMetrics;
    const full = settings.lights === 'full';
    this.center.copy(center);

    // Key light: always on for its shadow, dark when the environment does the lighting (LR-55).
    const keyOffset = polarToPosition(settings.caster.azimuthDeg, settings.caster.elevationDeg, RIG.casterDistance * r);
    this.base.set(center.x + keyOffset.x, center.y + keyOffset.y, center.z + keyOffset.z);
    this.caster.position.copy(this.base);
    this.caster.target.position.copy(center);
    this.caster.target.updateMatrixWorld();
    this.caster.intensity = full ? settings.caster.power : 0;
    this.caster.visible = true;

    const shadow = this.caster.shadow;
    const extent = RIG.shadowExtent * r;
    shadow.camera.left = -extent;
    shadow.camera.right = extent;
    shadow.camera.top = extent;
    shadow.camera.bottom = -extent;
    shadow.camera.near = RIG.shadowNear * r;
    shadow.camera.far = RIG.shadowFar * r;
    shadow.camera.updateProjectionMatrix();
    shadow.normalBias = RIG.shadowNormalBias * r;
    const resolution = Math.max(1, Math.round(settings.shadow.resolution));
    if (shadow.mapSize.x !== resolution || shadow.mapSize.y !== resolution) {
      shadow.map?.dispose();
      shadow.map = null;
      shadow.mapSize.set(resolution, resolution);
    }

    this.placeAreaLight(this.fill, RIG.fill, settings.areaFill.power, settings.yawOffsetDeg, full);
    this.placeAreaLight(this.rim, RIG.rim, settings.areaRim.power, settings.yawOffsetDeg, full);

    // Ground.
    const floorScale = RIG.floorRadius * r;
    this.paper.scale.setScalar(floorScale);
    this.catcher.scale.setScalar(floorScale);
    this.paper.position.set(center.x, floorY, center.z);
    this.catcher.position.set(center.x, floorY + RIG.catcherLift * r, center.z);
    this.paper.material.roughness = settings.floor.roughness;
    this.paper.material.color.set(settings.floor.color);
    this.paper.visible = settings.floor.enabled && settings.floor.mode === 'paper';
    this.catcher.material.opacity = settings.shadow.strength;
    this.catcher.visible = settings.floor.enabled;

    this.contact.update(settings.contact, this.modelMetrics);
  }

  private placeAreaLight(
    light: RectAreaLight,
    spec: { azimuthDeg: number; elevationDeg: number; distance: number; width: number; height: number },
    power: number,
    yawOffsetDeg: number,
    full: boolean,
  ): void {
    const { radius: r, center } = this.modelMetrics;
    const offset = polarToPosition(spec.azimuthDeg + yawOffsetDeg, spec.elevationDeg, spec.distance * r);
    light.position.set(center.x + offset.x, center.y + offset.y, center.z + offset.z);
    light.lookAt(center);
    light.width = spec.width * r;
    light.height = spec.height * r;
    light.intensity = power;
    light.visible = full;
  }

  /** Measures the model and moves lights, ground and contact shadows to fit it (LR-36 to LR-42). */
  alignToModel(root: Object3D): ModelMetrics {
    this.modelMetrics = measureModel(root, this.modelMetrics);
    this.update(this.current);
    return this.modelMetrics;
  }

  /** Forgets the model, as before the first one was measured (LR-41). */
  resetMetrics(): void {
    this.modelMetrics = INITIAL_MODEL_METRICS;
    this.update(this.current);
  }

  /**
   * Moves the key light across a disc so that averaged frames get a real penumbra. `(u, v)` is a
   * point on the unit disc (LR-87). The target stays put (LR-89).
   */
  jitter(u: number, v: number): void {
    const penumbra = this.current.shadow.penumbra;
    if (penumbra <= 0 || (u === 0 && v === 0)) {
      this.caster.position.copy(this.base);
      return;
    }
    const direction = this.scratch.copy(this.base).sub(this.center).normalize();
    const basis = jitterBasis(direction);
    const reach = penumbra * this.modelMetrics.radius * RIG.jitterScale;
    this.caster.position
      .copy(this.base)
      .addScaledVector(basis.u, u * reach)
      .addScaledVector(basis.v, v * reach);
  }

  resetJitter(): void {
    this.caster.position.copy(this.base);
  }

  beginAccumulation(): void {}
  endAccumulation(): void {}

  invalidateContactShadows(): void {
    this.contact.invalidate();
  }

  prepareFrame(hidden: readonly Object3D[]): void {
    if (!this.scene || !this.renderer) return;
    this.contact.captureIfNeeded(this.renderer, this.scene, [this.paper, this.catcher, ...hidden]);
  }

  /**
   * Swaps the rig for three plain white lights and takes the environment map away, for a still
   * drawn by another renderer. Returns the function that puts everything back (LR-359 to LR-361).
   */
  enterNeutralLighting(): () => void {
    const scene = this.scene;
    if (!scene) return () => {};
    const objects: Object3D[] = [this.caster, this.fill, this.rim, this.paper, this.catcher, this.contact.plane];
    const visible = objects.map((object) => object.visible);
    for (const object of objects) object.visible = false;
    const environment: Texture | null = scene.environment;
    scene.environment = null;

    const ambient = new AmbientLight(0xffffff, NEUTRAL_LIGHTS.ambient);
    const key = new DirectionalLight(0xffffff, NEUTRAL_LIGHTS.key.intensity);
    key.position.set(NEUTRAL_LIGHTS.key.position.x, NEUTRAL_LIGHTS.key.position.y, NEUTRAL_LIGHTS.key.position.z);
    const fill = new DirectionalLight(0xffffff, NEUTRAL_LIGHTS.fill.intensity);
    fill.position.set(NEUTRAL_LIGHTS.fill.position.x, NEUTRAL_LIGHTS.fill.position.y, NEUTRAL_LIGHTS.fill.position.z);
    scene.add(ambient, key, fill);

    let restored = false;
    return () => {
      if (restored) return;
      restored = true;
      scene.remove(ambient, key, fill);
      ambient.dispose();
      key.dispose();
      fill.dispose();
      // The environment may have been replaced meanwhile; only put back what was taken.
      if (scene.environment === null) scene.environment = environment;
      objects.forEach((object, i) => (object.visible = visible[i]!));
    };
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    const scene = this.scene;
    scene?.remove(this.caster, this.caster.target, this.fill, this.rim, this.paper, this.catcher);
    this.caster.shadow.map?.dispose();
    this.caster.shadow.map = null;
    this.caster.dispose();
    this.fill.dispose();
    this.rim.dispose();
    this.floorGeometry.dispose();
    this.paper.material.dispose();
    this.catcher.material.dispose();
    this.fade.dispose();
    this.contact.dispose();
    this.scene = null;
    this.renderer = null;
  }
}
