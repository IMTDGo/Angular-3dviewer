import { Color, Mesh, MeshBasicMaterial, MeshDepthMaterial, OrthographicCamera, PlaneGeometry, Scene, Vector3 } from 'three';
import {
  CONTACT_BUFFER_SIZE,
  CONTACT_EXTENT_RATIO,
  CONTACT_LIFT,
  ContactShadows,
  contactBlurSteps,
  contactCaptureFar,
} from './contact-shadows';
import { createGl, createStubRenderer, disposeRenderers, modelBox } from './lighting-kit.spec';
import { DEFAULT_RENDER_SETTINGS } from './render-settings';
import type { ModelMetrics } from '../viewer/model-measure';

const contactSettings = () => ({ ...DEFAULT_RENDER_SETTINGS.rig.contact });
const metrics = (radius = 1, center: [number, number, number] = [0, 0, 0], floorY = 0): ModelMetrics => ({
  radius,
  center: new Vector3(...center),
  floorY,
});

describe('ContactShadows', () => {
  let contact: ContactShadows;

  beforeEach(() => {
    contact = new ContactShadows();
    contact.update(contactSettings(), metrics());
  });

  afterEach(() => {
    contact.dispose();
    disposeRenderers();
  });

  it('LR-109 uses two 512 pixel buffers with 8 bits per channel and no mipmaps', () => {
    expect(CONTACT_BUFFER_SIZE).toBe(512);
    for (const target of [contact.target, contact.blurTarget]) {
      expect([target.width, target.height]).toEqual([512, 512]);
      expect(target.texture.generateMipmaps).toBeFalse();
      expect(target.texture.type).toBe(1009);
      expect(target.texture.format).toBe(1023);
      expect(target.depthBuffer).toBeTrue();
    }
    expect(contact.target).not.toBe(contact.blurTarget);
  });

  it('LR-110 LR-111 LR-112 the capture camera looks up from just above the ground over a square of 2.6 radii', () => {
    contact.update(contactSettings(), metrics(2, [3, 1, -4], -0.5));
    const camera = contact.camera;
    expect(camera).toBeInstanceOf(OrthographicCamera);
    expect(CONTACT_EXTENT_RATIO).toBe(2.6);
    expect([camera.left, camera.right, camera.top, camera.bottom]).toEqual([-2.6, 2.6, 2.6, -2.6]);
    expect(camera.near).toBe(0);
    expect(camera.far).toBeCloseTo(1.4, 9);
    expect(camera.position.toArray()).toEqual([3, -0.5 + CONTACT_LIFT, -4]);
    camera.updateMatrixWorld(true);
    const forward = camera.getWorldDirection(new Vector3());
    expect(forward.y).toBeCloseTo(1, 9);

    expect(contactCaptureFar(0.35, 1)).toBeCloseTo(0.7, 9);
    expect(contactCaptureFar(0.45, 1)).toBeCloseTo(0.9, 9);
    expect(contactCaptureFar(0, 1)).toBe(0.001);
  });

  it('LR-113 the display plane lies at the camera, faces up and mirrors the capture', () => {
    contact.update(contactSettings(), metrics(2, [3, 1, -4], -0.5));
    const plane = contact.plane;
    contact.group.updateMatrixWorld(true);
    expect(contact.group.position.toArray()).toEqual(contact.camera.position.toArray());
    expect(Math.abs(plane.scale.x)).toBeCloseTo(5.2, 9);

    // World position of each corner against the image coordinate it shows.
    const position = plane.geometry.getAttribute('position');
    const uv = plane.geometry.getAttribute('uv');
    const camera = contact.camera;
    camera.updateMatrixWorld(true);
    for (let i = 0; i < position.count; i++) {
      const world = new Vector3().fromBufferAttribute(position, i).applyMatrix4(plane.matrixWorld);
      const ndc = world.clone().project(camera);
      expect(uv.getX(i)).withContext(`corner ${i} u`).toBeCloseTo(ndc.x * 0.5 + 0.5, 6);
      expect(uv.getY(i)).withContext(`corner ${i} v`).toBeCloseTo(ndc.y * 0.5 + 0.5, 6);
      expect(world.y).toBeCloseTo(-0.5 + CONTACT_LIFT, 9);
    }
    // Seen from above: the geometry's normal points up.
    const normal = plane.geometry.getAttribute('normal');
    expect([normal.getX(0), normal.getY(0), normal.getZ(0)].map((v) => +v.toFixed(6))).toEqual([0, 1, 0]);
  });

  it('LR-114 LR-115 the plane is unlit, transparent, never tone mapped, and hidden when contact shadows are off', () => {
    const material = contact.plane.material;
    expect(material).toBeInstanceOf(MeshBasicMaterial);
    expect([material.transparent, material.depthWrite, material.toneMapped, material.opacity]).toEqual([true, false, false, 0.85]);
    expect(material.map).toBe(contact.target.texture);

    const renderer = createStubRenderer();
    contact.update({ ...contactSettings(), enabled: false, strength: 0.4 }, metrics());
    expect(contact.plane.visible).toBeFalse();
    expect(material.opacity).toBe(0.4);
    expect(contact.captureIfNeeded(renderer as never, new Scene(), [])).toBeFalse();
    expect(renderer.renders.length).toBe(0);
  });

  it('LR-125 blurs in two rounds, the second at 0.4 of the first step', () => {
    expect(contactBlurSteps(2.2)[0]).toBeCloseTo(2.2 / 256, 12);
    expect(contactBlurSteps(2.2)[1]).toBeCloseTo((2.2 / 256) * 0.4, 12);
    expect(contactBlurSteps(0)).toEqual([0, 0]);
  });

  it('LR-116 LR-117 LR-118 LR-120 LR-123 LR-124 captures the scene with one depth material and blurs it twice', () => {
    const scene = new Scene();
    scene.background = new Color(0x123456);
    const grid = new Mesh(new PlaneGeometry(), new MeshBasicMaterial());
    grid.name = 'grid';
    const paper = new Mesh(new PlaneGeometry(), new MeshBasicMaterial());
    paper.name = 'paper';
    paper.visible = false;
    scene.add(grid, paper, contact.group);
    const renderer = createStubRenderer([grid, paper, contact.plane]);

    expect(contact.captureIfNeeded(renderer as never, scene, [grid, paper])).toBeTrue();
    expect(contact.captures).toBe(1);

    const [capture, ...blurs] = renderer.renders;
    expect(capture!.subject).toBe('scene');
    expect(capture!.target).toBe(contact.target);
    expect(capture!.background).toBeNull();
    expect(capture!.overrideMaterial).toBeInstanceOf(MeshDepthMaterial);
    expect([capture!.shadows, capture!.clearAlpha]).toEqual([false, 0]);
    expect(capture!.hidden.sort()).toEqual(['grid', 'm3d-contact-shadow', 'paper']);
    const depth = capture!.overrideMaterial as MeshDepthMaterial;
    expect([depth.depthTest, depth.depthWrite]).toEqual([true, true]);

    // Two rounds of horizontal then vertical blur, ending in the display buffer.
    expect(blurs.map((entry) => entry.target)).toEqual([contact.blurTarget, contact.target, contact.blurTarget, contact.target]);
    // The capture buffer is cleared before the scene goes in, and so is each blur target.
    expect(renderer.clears).toBe(5);
  });

  it('LR-116 the depth material writes black, more opaque near the ground', () => {
    const scene = new Scene();
    const renderer = createStubRenderer();
    contact.captureIfNeeded(renderer as never, scene, []);
    const depth = renderer.renders[0]!.overrideMaterial as MeshDepthMaterial;
    const shader = {
      fragmentShader: 'void main() { gl_FragColor = vec4( vec3( 1.0 - fragCoordZ ), opacity ); }',
    };
    depth.onBeforeCompile(shader as never, null as never);
    expect(shader.fragmentShader).toContain('gl_FragColor = vec4( vec3( 0.0 ), 1.0 - fragCoordZ );');
  });

  it('LR-119 LR-121 puts back every object, the background, the override material and the renderer state', () => {
    const scene = new Scene();
    const background = (scene.background = new Color(0x123456));
    const override = (scene.overrideMaterial = new MeshBasicMaterial());
    const shown = new Mesh(new PlaneGeometry(), new MeshBasicMaterial());
    const concealed = new Mesh(new PlaneGeometry(), new MeshBasicMaterial());
    concealed.visible = false;
    scene.add(shown, concealed, contact.group);
    const renderer = createStubRenderer();
    const earlierTarget = { name: 'earlier' };
    renderer.setRenderTarget(earlierTarget);
    renderer.setClearColor(null, 0.6);
    renderer.autoClear = true;

    contact.captureIfNeeded(renderer as never, scene, [shown, concealed]);

    expect([shown.visible, concealed.visible, contact.plane.visible]).toEqual([true, false, true]);
    expect(scene.background).toBe(background);
    expect(scene.overrideMaterial).toBe(override);
    expect(renderer.getRenderTarget()).toBe(earlierTarget);
    expect(renderer.getClearAlpha()).toBe(0.6);
    expect([renderer.shadowMap.enabled, renderer.autoClear]).toEqual([true, true]);
  });

  it('LR-126 LR-127 LR-129 captures only when marked: once at first, then not again until invalidated', () => {
    const scene = new Scene();
    const renderer = createStubRenderer();
    expect(contact.needsCapture).toBeTrue();
    expect(contact.captureIfNeeded(renderer as never, scene, [])).toBeTrue();
    // A camera move marks nothing, so later frames capture nothing.
    expect(contact.captureIfNeeded(renderer as never, scene, [])).toBeFalse();
    expect(contact.captureIfNeeded(renderer as never, scene, [])).toBeFalse();
    expect(contact.captures).toBe(1);
    contact.invalidate();
    expect(contact.captureIfNeeded(renderer as never, scene, [])).toBeTrue();
    expect(contact.captures).toBe(2);
  });

  it('LR-108 LR-122 in a real context: a box near the ground leaves a dark, soft patch below it and nothing elsewhere', () => {
    const renderer = createGl();
    if (!renderer) return;
    const scene = new Scene();
    // The box sits off center, toward +X and +Z, hovering just above the ground.
    const box = modelBox([0.4, 0.4, 0.4], [0.6, 0.25, 0.6]);
    scene.add(box, contact.group);
    contact.update(contactSettings(), metrics(1, [0, 0, 0], 0));
    renderer.setClearColor(0xff0000, 1);

    expect(contact.captureIfNeeded(renderer, scene, [])).toBeTrue();

    const pixels = new Uint8Array(512 * 512 * 4);
    renderer.readRenderTargetPixels(contact.target, 0, 0, 512, 512, pixels);
    const at = (worldX: number, worldZ: number): number[] => {
      const u = Math.round((worldX / 2.6 + 0.5) * 511);
      const v = Math.round((worldZ / 2.6 + 0.5) * 511);
      return [...pixels.subarray((v * 512 + u) * 4, (v * 512 + u) * 4 + 4)];
    };
    const under = at(0.6, 0.6);
    // Black, and fairly opaque: the underside is 0.05 above the ground out of a reach of 0.7.
    expect(under.slice(0, 3)).toEqual([0, 0, 0]);
    expect(under[3]).toBeGreaterThan(200);
    // The mirrored position and the center stay clear.
    expect(at(-0.6, -0.6)[3]).toBe(0);
    expect(at(0.6, -0.6)[3]).toBe(0);
    expect(at(0, 0)[3]).toBe(0);
    // Blurred: just outside the box edge there is a partial value, without any clear color in it.
    const edge = at(0.6 + 0.2 + 0.03, 0.6);
    expect(edge[3]).toBeGreaterThan(0);
    expect(edge[3]).toBeLessThan(under[3]!);
    expect(edge.slice(0, 3)).toEqual([0, 0, 0]);
    // The renderer is left as it was.
    expect(renderer.getRenderTarget()).toBeNull();
    expect(renderer.getClearAlpha()).toBe(1);
    expect(renderer.getClearColor(new Color()).getHex()).toBe(0xff0000);
  });

  it('LR-112 in a real context: a surface above the reach casts nothing', () => {
    const renderer = createGl();
    if (!renderer) return;
    const scene = new Scene();
    // Underside at 0.9, beyond the reach of 0.35 x 2 x radius = 0.7.
    scene.add(modelBox([0.6, 0.2, 0.6], [0, 1.0, 0]), contact.group);
    contact.captureIfNeeded(renderer, scene, []);
    const pixels = new Uint8Array(4);
    renderer.readRenderTargetPixels(contact.target, 256, 256, 1, 1, pixels);
    expect(pixels[3]).toBe(0);
  });
});
