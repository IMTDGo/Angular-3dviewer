import {
  AmbientLight,
  DirectionalLight,
  Group,
  Scene,
  ShadowMaterial,
  Texture,
  Vector3,
  type Light,
  type MeshStandardMaterial,
  type Object3D,
} from 'three';
import { createStubRenderer, modelBox, scenarioBox } from './lighting-kit.spec';
import {
  NEUTRAL_LIGHTS,
  RIG,
  StudioLightRig,
  createRadialFadeTexture,
  jitterBasis,
  radialFadeValue,
} from './light-rig';
import { DEFAULT_LIGHT_GROUPS, DEFAULT_RENDER_SETTINGS, cloneRenderSettings, type RigSettings } from './render-settings';

const rigSettings = (): RigSettings => cloneRenderSettings(DEFAULT_RENDER_SETTINGS).rig;

function expectVector(actual: { x: number; y: number; z: number }, expected: [number, number, number], precision = 3): void {
  expect(actual.x).withContext('x').toBeCloseTo(expected[0], precision);
  expect(actual.y).withContext('y').toBeCloseTo(expected[1], precision);
  expect(actual.z).withContext('z').toBeCloseTo(expected[2], precision);
}

function lightsIn(scene: Scene): Light[] {
  const lights: Light[] = [];
  scene.traverse((object) => {
    if ((object as Light).isLight) lights.push(object as Light);
  });
  return lights;
}

describe('StudioLightRig', () => {
  let rig: StudioLightRig;
  let scene: Scene;

  beforeEach(() => {
    rig = new StudioLightRig();
    scene = new Scene();
    rig.attach(scene);
  });

  afterEach(() => rig.dispose());

  it('LR-41 starts from radius 1 around the origin with the ground at 0', () => {
    expect(rig.metrics.radius).toBe(1);
    expectVector(rig.metrics.center, [0, 0, 0]);
    expect(rig.metrics.floorY).toBe(0);
  });

  it('LR-48 LR-51 LR-56 LR-60 LR-65 has one directional light and two area lights, and nothing else that shines', () => {
    const lights = lightsIn(scene);
    expect(lights.length).toBe(3);
    expect(lights.filter((light) => (light as DirectionalLight).isDirectionalLight)).toEqual([rig.caster]);
    expect([rig.fill.isRectAreaLight, rig.rim.isRectAreaLight]).toEqual([true, true]);
    expect(lights.some((light) => (light as AmbientLight).isAmbientLight)).toBeFalse();
    expect(rig.caster.color.getHex()).toBe(0xffffff);
    expect(rig.fill.color.getHexString()).toBe('dce6ff');
    expect(rig.rim.color.getHexString()).toBe('fff6ec');
  });

  it('LR-52 LR-53 LR-57 LR-61 places the three lights around the model', () => {
    expectVector(rig.caster.position, [-0.588, 2.828, -2.767]);
    expectVector(rig.fill.position, [-0.539, 0.774, 3.058]);
    expectVector(rig.rim.position, [2.629, 1.408, -0.323]);
    expect(rig.caster.target.parent).toBe(scene);
    expectVector(rig.caster.target.position, [0, 0, 0]);
    // Both area lights face the model.
    for (const light of [rig.fill, rig.rim]) {
      light.updateMatrixWorld(true);
      const facing = new Vector3(0, 0, -1).transformDirection(light.matrixWorld);
      expect(facing.dot(light.position.clone().negate().normalize())).toBeGreaterThan(0.999);
    }
  });

  it('LR-54 LR-58 LR-59 LR-62 LR-63 sizes the area lights and sets the three powers in full mode', () => {
    expect(rig.caster.intensity).toBe(4.2);
    expect([rig.fill.width, rig.fill.height, rig.fill.intensity]).toEqual([3.0, 2.4, 0.35]);
    expect([rig.rim.width, rig.rim.height, rig.rim.intensity]).toEqual([2.2, 0.8, 0.4]);
    expect([rig.fill.visible, rig.rim.visible, rig.caster.visible]).toEqual([true, true, true]);
  });

  it('LR-50 LR-55 LR-64 in shadow-only mode the key light is dark but still casts, and the area lights hide', () => {
    const settings = rigSettings();
    settings.lights = 'shadow-only';
    rig.update(settings);
    expect(rig.caster.intensity).toBe(0);
    expect([rig.caster.visible, rig.caster.castShadow]).toEqual([true, true]);
    expect([rig.fill.visible, rig.rim.visible]).toEqual([false, false]);
    settings.lights = 'full';
    rig.update(settings);
    expect([rig.caster.intensity, rig.fill.visible, rig.rim.visible]).toEqual([4.2, true, true]);
  });

  it('LR-66 the yaw offset turns both area lights and leaves the key light alone', () => {
    const settings = rigSettings();
    settings.yawOffsetDeg = 0;
    rig.update(settings);
    expectVector(rig.caster.position, [-0.588, 2.828, -2.767]);
    const fill = 3.2 * Math.cos((14 * Math.PI) / 180);
    expectVector(rig.fill.position, [fill * Math.sin((58 * Math.PI) / 180), 3.2 * Math.sin((14 * Math.PI) / 180), fill * Math.cos((58 * Math.PI) / 180)]);
    const rim = 3.0 * Math.cos((28 * Math.PI) / 180);
    expectVector(rig.rim.position, [rim * Math.sin((165 * Math.PI) / 180), 3.0 * Math.sin((28 * Math.PI) / 180), rim * Math.cos((165 * Math.PI) / 180)]);
  });

  it('LR-71 LR-72 LR-73 LR-74 LR-75 LR-76 LR-78 sets up the only shadow: an orthographic frustum sized by the model', () => {
    const shadow = rig.caster.shadow;
    expect(rig.caster.castShadow).toBeTrue();
    expect(lightsIn(scene).filter((light) => light.castShadow)).toEqual([rig.caster]);
    expect([shadow.camera.left, shadow.camera.right, shadow.camera.top, shadow.camera.bottom]).toEqual([-2.2, 2.2, 2.2, -2.2]);
    expect([shadow.camera.near, shadow.camera.far]).toEqual([0.5, 8]);
    expect(shadow.normalBias).toBeCloseTo(0.02, 9);
    expect(shadow.bias).toBe(-0.0005);
    expect(shadow.mapSize.toArray()).toEqual([2048, 2048]);
    expect(shadow.intensity).toBe(1);
  });

  it('LR-77 a new shadow resolution replaces the shadow map; the same one keeps it', () => {
    const shadow = rig.caster.shadow;
    let disposed = 0;
    const map = { dispose: () => disposed++ } as unknown as NonNullable<typeof shadow.map>;
    shadow.map = map;
    rig.update(rigSettings());
    expect(shadow.map).toBe(map);
    expect(disposed).toBe(0);

    const settings = rigSettings();
    settings.shadow.resolution = 1024;
    rig.update(settings);
    expect(disposed).toBe(1);
    expect(shadow.map).toBeNull();
    expect(shadow.mapSize.toArray()).toEqual([1024, 1024]);
  });

  it('LR-36 LR-37 LR-38 LR-39 LR-42 LR-45 measures the model and scales everything to it', () => {
    const metrics = rig.alignToModel(scenarioBox());
    expect(metrics.radius).toBeCloseTo(2, 6);
    expectVector(metrics.center, [0, 1, 0], 6);
    expect(metrics.floorY).toBeCloseTo(-0.5, 6);

    expectVector(rig.caster.position, [-1.176, 6.657, -5.533]);
    expectVector(rig.caster.target.position, [0, 1, 0], 6);
    const shadow = rig.caster.shadow;
    expect(shadow.camera.right).toBeCloseTo(4.4, 6);
    expect([shadow.camera.near, shadow.camera.far].map((v) => +v.toFixed(6))).toEqual([1, 16]);
    expect(shadow.normalBias).toBeCloseTo(0.04, 6);

    expectVector(rig.fill.position, [-1.078, 2.548, 6.116]);
    expect([rig.fill.width, rig.fill.height].map((v) => +v.toFixed(6))).toEqual([6.0, 4.8]);

    expect(rig.paper.scale.x).toBeCloseTo(18, 6);
    expect(rig.paper.position.y).toBeCloseTo(-0.5, 6);
    expect(rig.catcher.position.y).toBeCloseTo(-0.4998, 6);

    expect(rig.contact.plane.scale.x).toBeCloseTo(5.2, 6);
    expect(rig.contact.camera.far).toBeCloseTo(1.4, 6);
    expect(rig.contact.needsCapture).toBeTrue();

    // A tiny model never gives a radius of zero.
    const speck = modelBox([1e-7, 1e-7, 1e-7], [0, 0, 0]);
    expect(new StudioLightRig().alignToModel(speck).radius).toBe(0.0001);
  });

  it('LR-40 a model without geometry keeps the earlier measurements', () => {
    const before = rig.alignToModel(scenarioBox());
    const after = rig.alignToModel(new Group());
    expect(after).toBe(before);
    expect(rig.paper.scale.x).toBeCloseTo(18, 6);
  });

  it('LR-86 builds two unit vectors across the light direction', () => {
    const direction = new Vector3(1, 1, 1).normalize();
    const { u, v } = jitterBasis(direction);
    expect(u.length()).toBeCloseTo(1, 9);
    expect(v.length()).toBeCloseTo(1, 9);
    expect(u.dot(direction)).toBeCloseTo(0, 9);
    expect(v.dot(direction)).toBeCloseTo(0, 9);
    expect(u.dot(v)).toBeCloseTo(0, 9);
    expectVector(u, new Vector3(0, 1, 0).cross(direction).normalize().toArray() as [number, number, number], 9);
    // Straight up: the cross product vanishes and X is used instead.
    expectVector(jitterBasis(new Vector3(0, 1, 0)).u, [1, 0, 0], 9);
  });

  it('LR-87 LR-88 LR-89 LR-90 jitter moves the key light on a disc and leaves the target; reset puts it back', () => {
    const base = rig.casterBasePosition.clone();
    rig.jitter(1, 0);
    // Reach = penumbra 0.3 x radius 1 x 1.6.
    expect(rig.caster.position.distanceTo(base)).toBeCloseTo(0.48, 6);
    const direction = base.clone().normalize();
    expect(rig.caster.position.clone().sub(base).dot(direction)).toBeCloseTo(0, 6);
    expectVector(rig.caster.target.position, [0, 0, 0], 9);

    rig.jitter(0.6, -0.8);
    expect(rig.caster.position.distanceTo(base)).toBeCloseTo(0.48, 6);

    rig.resetJitter();
    expectVector(rig.caster.position, base.toArray() as [number, number, number], 9);

    const settings = rigSettings();
    settings.shadow.penumbra = 0;
    rig.update(settings);
    rig.jitter(1, 1);
    expectVector(rig.caster.position, base.toArray() as [number, number, number], 9);
  });

  it('LR-87 the disc of each light group has its own radius', () => {
    const radii = DEFAULT_LIGHT_GROUPS.map((group) => {
      const local = new StudioLightRig();
      local.update(cloneRenderSettings(group.settings).rig);
      const base = local.casterBasePosition.clone();
      local.jitter(1, 0);
      const radius = local.caster.position.distanceTo(base);
      local.dispose();
      return +radius.toFixed(4);
    });
    expect(radii).toEqual([0.48, 0.56, 0.448, 0.48]);
  });

  it('LR-91 LR-92 LR-93 LR-94 LR-95 the ground is two discs sharing one geometry, the catcher just above the paper', () => {
    expect(rig.paper).not.toBe(rig.catcher as unknown as typeof rig.paper);
    expect(rig.paper.geometry).toBe(rig.catcher.geometry);
    expect(rig.paper.geometry.parameters.radius).toBe(1);
    expect(rig.paper.geometry.parameters.segments).toBe(96);
    // Lying flat, facing up.
    const normal = rig.paper.geometry.getAttribute('normal');
    expect([normal.getX(0), normal.getY(0), normal.getZ(0)].map((v) => +v.toFixed(6))).toEqual([0, 1, 0]);
    expect(rig.paper.scale.toArray()).toEqual([9, 9, 9]);
    expect(rig.catcher.scale.toArray()).toEqual([9, 9, 9]);
    expectVector(rig.paper.position, [0, 0, 0], 9);
    expectVector(rig.catcher.position, [0, 0.0001, 0], 9);
  });

  it('LR-96 LR-97 LR-99 LR-102 LR-107 the paper is a lit, transparent backdrop that fades out and takes no shadows', () => {
    const material = rig.paper.material as MeshStandardMaterial;
    expect(material.isMeshStandardMaterial).toBeTrue();
    expect([material.metalness, material.transparent, material.depthWrite]).toEqual([0, true, false]);
    expect(material.roughness).toBe(0.9);
    expect(material.color.getHexString()).toBe('2a2a2c');
    expect(material.alphaMap).toBeInstanceOf(Texture);
    expect(rig.paper.receiveShadow).toBeFalse();
    expect([material.polygonOffset, material.polygonOffsetFactor, material.polygonOffsetUnits]).toEqual([true, 1, 1]);

    const settings = rigSettings();
    settings.floor.roughness = 0.62;
    settings.floor.color = '#1a1a1c';
    settings.shadow.strength = 0.2;
    rig.update(settings);
    expect(material.roughness).toBe(0.62);
    expect(material.color.getHexString()).toBe('1a1a1c');
    // Shadow depth and backdrop brightness are separate controls.
    expect(rig.catcher.material.opacity).toBe(0.2);
  });

  it('LR-98 the fade is a 512 pixel image: white to 42% of the radius, then a straight ramp to black', () => {
    expect(radialFadeValue(0)).toBe(1);
    expect(radialFadeValue(0.42)).toBe(1);
    expect(radialFadeValue(0.71)).toBeCloseTo(0.5, 6);
    expect(radialFadeValue(1)).toBe(0);
    expect(radialFadeValue(1.3)).toBe(0);

    const texture = createRadialFadeTexture();
    const { width, height, data } = texture.image as { width: number; height: number; data: Uint8Array };
    expect([width, height]).toEqual([512, 512]);
    const at = (x: number, y: number): number => data[(y * 512 + x) * 4]!;
    expect(at(256, 256)).toBe(255);
    expect(at(256 + 100, 256)).toBe(255);
    expect(at(511, 256)).toBeLessThan(3);
    expect(at(0, 0)).toBe(0);
    const mid = at(256 + Math.round(0.71 * 256), 256);
    expect(mid).toBeGreaterThan(120);
    expect(mid).toBeLessThan(135);
    expect(texture.colorSpace).toBe('');
    texture.dispose();
  });

  it('LR-100 LR-101 LR-103 the catcher shows only shadows, with fixed draw orders for the ground layers', () => {
    const material = rig.catcher.material;
    expect(material).toBeInstanceOf(ShadowMaterial);
    expect(material.color.getHex()).toBe(0x000000);
    expect([material.transparent, material.depthWrite, material.opacity]).toEqual([true, false, 0.7]);
    expect([material.polygonOffset, material.polygonOffsetFactor, material.polygonOffsetUnits]).toEqual([true, 1, 1]);
    expect(rig.catcher.receiveShadow).toBeTrue();
    expect([rig.paper.renderOrder, rig.catcher.renderOrder, rig.contact.plane.renderOrder]).toEqual([-2, -1, 1]);
  });

  it('LR-104 LR-105 LR-106 the paper shows only in paper mode; the catcher whenever the ground is on', () => {
    const settings = rigSettings();
    expect([rig.paper.visible, rig.catcher.visible]).toEqual([true, true]);
    settings.floor.mode = 'catcher';
    rig.update(settings);
    expect([rig.paper.visible, rig.catcher.visible]).toEqual([false, true]);
    settings.floor.enabled = false;
    rig.update(settings);
    expect([rig.paper.visible, rig.catcher.visible]).toEqual([false, false]);
    settings.floor.mode = 'paper';
    rig.update(settings);
    expect([rig.paper.visible, rig.catcher.visible]).toEqual([false, false]);
  });

  it('LR-128 applying rig settings or measuring a model marks the contact shadows for a new capture', () => {
    const renderer = createStubRenderer() as never;
    rig.contact.captureIfNeeded(renderer, scene, []);
    expect(rig.contact.needsCapture).toBeFalse();
    rig.update(rigSettings());
    expect(rig.contact.needsCapture).toBeTrue();
    rig.contact.captureIfNeeded(renderer, scene, []);
    rig.alignToModel(scenarioBox());
    expect(rig.contact.needsCapture).toBeTrue();
    rig.contact.captureIfNeeded(renderer, scene, []);
    rig.invalidateContactShadows();
    expect(rig.contact.needsCapture).toBeTrue();
  });

  it('LR-359 LR-360 LR-361 neutral lighting hides the rig, removes the environment and adds three white lights until restored', () => {
    const settings = rigSettings();
    settings.floor.mode = 'catcher';
    rig.update(settings);
    const environment = new Texture();
    scene.environment = environment;
    const tracked: Object3D[] = [rig.caster, rig.fill, rig.rim, rig.paper, rig.catcher, rig.contact.plane];
    const before = tracked.map((object) => object.visible);
    expect(before).toEqual([true, true, true, false, true, true]);

    const restore = rig.enterNeutralLighting();
    expect(tracked.map((object) => object.visible)).toEqual([false, false, false, false, false, false]);
    expect(scene.environment).toBeNull();
    const added = lightsIn(scene).filter((light) => ![rig.caster, rig.fill, rig.rim].includes(light as never));
    expect(added.length).toBe(3);
    const ambient = added.find((light) => (light as AmbientLight).isAmbientLight)!;
    const directional = added.filter((light) => (light as DirectionalLight).isDirectionalLight) as DirectionalLight[];
    expect(ambient.intensity).toBe(NEUTRAL_LIGHTS.ambient);
    expect(ambient.intensity).toBe(0.9);
    expect(directional.map((light) => [light.intensity, ...light.position.toArray()])).toEqual([
      [1.6, 5, 10, 7],
      [0.6, -6, 4, -5],
    ]);
    expect(added.every((light) => light.color.getHex() === 0xffffff && !light.castShadow)).toBeTrue();
    expect(directional.every((light) => light.target.position.lengthSq() === 0)).toBeTrue();

    restore();
    // Each object returns to what it was, including the hidden paper.
    expect(tracked.map((object) => object.visible)).toEqual(before);
    expect(scene.environment).toBe(environment);
    expect(lightsIn(scene).length).toBe(3);
    restore();
    expect(lightsIn(scene).length).toBe(3);
  });

  it('LR-368 dispose takes everything out of the scene and frees it', () => {
    const freed: string[] = [];
    rig.paper.geometry.addEventListener('dispose', () => freed.push('geometry'));
    rig.paper.material.addEventListener('dispose', () => freed.push('paper'));
    rig.catcher.material.addEventListener('dispose', () => freed.push('catcher'));
    rig.paper.material.alphaMap!.addEventListener('dispose', () => freed.push('fade'));
    rig.contact.target.addEventListener('dispose', () => freed.push('contact'));
    rig.contact.blurTarget.addEventListener('dispose', () => freed.push('contact-blur'));
    rig.contact.plane.material.addEventListener('dispose', () => freed.push('contact-material'));
    rig.contact.plane.geometry.addEventListener('dispose', () => freed.push('contact-geometry'));
    let shadowMaps = 0;
    rig.caster.shadow.map = { dispose: () => shadowMaps++ } as never;

    rig.dispose();
    expect(scene.children.length).toBe(0);
    expect(shadowMaps).toBe(1);
    expect(freed.sort()).toEqual(
      ['catcher', 'contact', 'contact-blur', 'contact-geometry', 'contact-material', 'fade', 'geometry', 'paper'].sort(),
    );
    // A second call does nothing.
    rig.dispose();
    expect(freed.length).toBe(8);
    expect(RIG.floorRadius).toBe(9);
  });
});
