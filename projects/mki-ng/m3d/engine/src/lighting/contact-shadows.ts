import {
  Color,
  Group,
  Mesh,
  MeshBasicMaterial,
  MeshDepthMaterial,
  OrthographicCamera,
  PlaneGeometry,
  ShaderMaterial,
  UniformsUtils,
  WebGLRenderTarget,
  type Object3D,
  type Scene,
  type WebGLRenderer,
} from 'three';
import { FullScreenQuad } from 'three/addons/postprocessing/Pass.js';
import { HorizontalBlurShader } from 'three/addons/shaders/HorizontalBlurShader.js';
import { VerticalBlurShader } from 'three/addons/shaders/VerticalBlurShader.js';
import type { ModelMetrics } from '../viewer/model-measure';
import type { RigSettings } from './render-settings';

/** Side of both contact-shadow buffers, in pixels (LR-109). */
export const CONTACT_BUFFER_SIZE = 512;
/** The captured square is this many model radii wide (LR-110). */
export const CONTACT_EXTENT_RATIO = 2.6;
/** Capture camera and display plane sit this far above the model's lowest point (LR-111). */
export const CONTACT_LIFT = 0.0001;
/** The second blur round uses this share of the first round's step (LR-125). */
export const CONTACT_SECOND_BLUR = 0.4;
export const CONTACT_MIN_FAR = 0.001;

/** Far plane of the capture camera: only surfaces this close to the ground cast (LR-112). */
export function contactCaptureFar(reach: number, radius: number): number {
  return Math.max(reach * 2 * radius, CONTACT_MIN_FAR);
}

/** Blur steps of the two rounds, in texture coordinates (LR-125). */
export function contactBlurSteps(blur: number): [number, number] {
  const first = blur / 256;
  return [first, first * CONTACT_SECOND_BLUR];
}

function blurMaterial(shader: typeof HorizontalBlurShader | typeof VerticalBlurShader): ShaderMaterial {
  return new ShaderMaterial({
    uniforms: UniformsUtils.clone(shader.uniforms),
    vertexShader: shader.vertexShader,
    fragmentShader: shader.fragmentShader,
    depthTest: false,
    depthWrite: false,
  });
}

/**
 * Darkening under the model where it meets the ground: the underside is captured from below as
 * depth, blurred, and shown on a plane just above the ground (LR-108).
 */
export class ContactShadows {
  /** Holds the display plane; added to the scene by the rig. */
  readonly group = new Group();
  readonly camera = new OrthographicCamera(-1, 1, 1, -1, 0, 1);
  readonly plane: Mesh<PlaneGeometry, MeshBasicMaterial>;
  /** Capture, then final result. */
  readonly target: WebGLRenderTarget;
  /** Scratch buffer for the blur. */
  readonly blurTarget: WebGLRenderTarget;
  /** How many captures ran; for tests and diagnostics. */
  captures = 0;

  private readonly depthMaterial = new MeshDepthMaterial();
  private readonly horizontal = blurMaterial(HorizontalBlurShader);
  private readonly vertical = blurMaterial(VerticalBlurShader);
  private readonly quad = new FullScreenQuad(this.horizontal);
  private readonly savedClear = new Color();
  private dirty = true;
  private enabled = true;
  private blur = 0;
  private disposed = false;

  constructor() {
    const options = { generateMipmaps: false, depthBuffer: true } as const;
    this.target = new WebGLRenderTarget(CONTACT_BUFFER_SIZE, CONTACT_BUFFER_SIZE, options);
    this.blurTarget = new WebGLRenderTarget(CONTACT_BUFFER_SIZE, CONTACT_BUFFER_SIZE, options);

    // Depth test and depth write stay on: each pixel keeps the surface nearest the ground (LR-117).
    this.depthMaterial.onBeforeCompile = (shader) => {
      // Black, more opaque the closer the surface is to the ground (LR-116).
      shader.fragmentShader = shader.fragmentShader.replace(
        'gl_FragColor = vec4( vec3( 1.0 - fragCoordZ ), opacity );',
        'gl_FragColor = vec4( vec3( 0.0 ), 1.0 - fragCoordZ );',
      );
    };

    // The camera looks straight up; its image has +X to the right and +Z up.
    this.camera.rotation.x = Math.PI / 2;

    // A unit plane facing up. The negative Z scale mirrors it so the image matches the view
    // from below (LR-113).
    const geometry = new PlaneGeometry(1, 1).rotateX(-Math.PI / 2);
    const material = new MeshBasicMaterial({
      map: this.target.texture,
      transparent: true,
      depthWrite: false,
      toneMapped: false,
    });
    this.plane = new Mesh(geometry, material);
    this.plane.renderOrder = 1;
    this.plane.name = 'm3d-contact-shadow';
    this.group.add(this.plane);
    this.group.name = 'm3d-contact-shadows';
  }

  /** Moves capture and display to fit the model. */
  place(metrics: ModelMetrics, reach: number): void {
    const extent = CONTACT_EXTENT_RATIO * metrics.radius;
    const half = extent / 2;
    const y = metrics.floorY + CONTACT_LIFT;
    this.group.position.set(metrics.center.x, y, metrics.center.z);
    this.plane.scale.set(extent, 1, -extent);
    this.camera.position.set(metrics.center.x, y, metrics.center.z);
    this.camera.left = -half;
    this.camera.right = half;
    this.camera.top = half;
    this.camera.bottom = -half;
    this.camera.near = 0;
    this.camera.far = contactCaptureFar(reach, metrics.radius);
    this.camera.updateProjectionMatrix();
    this.dirty = true;
  }

  /** Applies the contact settings (LR-114, LR-115). The next drawn frame captures again (LR-128). */
  update(contact: Readonly<RigSettings['contact']>, metrics: ModelMetrics): void {
    this.enabled = contact.enabled;
    this.blur = contact.blur;
    this.plane.material.opacity = contact.strength;
    this.plane.visible = contact.enabled;
    this.place(metrics, contact.reach);
  }

  invalidate(): void {
    this.dirty = true;
  }

  get needsCapture(): boolean {
    return this.dirty;
  }

  /**
   * Captures when marked, before the scene of that frame is drawn (LR-126). `hidden` lists
   * objects to leave out, on top of the display plane itself (LR-118).
   */
  captureIfNeeded(renderer: WebGLRenderer, scene: Scene, hidden: readonly Object3D[]): boolean {
    if (!this.dirty || this.disposed) return false;
    this.dirty = false;
    if (!this.enabled) return false;

    const concealed = [this.plane, ...hidden].map((object) => ({ object, visible: object.visible }));
    for (const entry of concealed) entry.object.visible = false;

    const previousTarget = renderer.getRenderTarget();
    const previousBackground = scene.background;
    const previousOverride = scene.overrideMaterial;
    const previousAlpha = renderer.getClearAlpha();
    const previousShadows = renderer.shadowMap.enabled;
    const previousAutoClear = renderer.autoClear;
    renderer.getClearColor(this.savedClear);

    try {
      scene.background = null;
      scene.overrideMaterial = this.depthMaterial;
      // Transparent black, so blurred edges fade to nothing instead of to the clear color.
      renderer.setClearColor(0x000000, 0);
      renderer.shadowMap.enabled = false;
      renderer.autoClear = false;
      this.camera.updateMatrixWorld(true);

      renderer.setRenderTarget(this.target);
      renderer.clear(true, true, false);
      renderer.render(scene, this.camera);
      scene.overrideMaterial = previousOverride;

      const [first, second] = contactBlurSteps(this.blur);
      this.blurRound(renderer, first);
      this.blurRound(renderer, second);
      this.captures++;
    } finally {
      scene.overrideMaterial = previousOverride;
      scene.background = previousBackground;
      renderer.shadowMap.enabled = previousShadows;
      renderer.autoClear = previousAutoClear;
      renderer.setClearColor(this.savedClear, previousAlpha);
      renderer.setRenderTarget(previousTarget);
      // Each object goes back to what it was, not simply to visible (LR-119).
      for (const entry of concealed) entry.object.visible = entry.visible;
    }
    return true;
  }

  /** One separable blur: horizontal into the scratch buffer, vertical back (LR-124). */
  private blurRound(renderer: WebGLRenderer, step: number): void {
    this.horizontal.uniforms['tDiffuse']!.value = this.target.texture;
    this.horizontal.uniforms['h']!.value = step;
    this.quad.material = this.horizontal;
    renderer.setRenderTarget(this.blurTarget);
    renderer.clear(true, true, false);
    this.quad.render(renderer);

    this.vertical.uniforms['tDiffuse']!.value = this.blurTarget.texture;
    this.vertical.uniforms['v']!.value = step;
    this.quad.material = this.vertical;
    renderer.setRenderTarget(this.target);
    renderer.clear(true, true, false);
    this.quad.render(renderer);
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.group.removeFromParent();
    this.plane.geometry.dispose();
    this.plane.material.dispose();
    this.target.dispose();
    this.blurTarget.dispose();
    this.depthMaterial.dispose();
    this.horizontal.dispose();
    this.vertical.dispose();
    this.quad.dispose();
  }
}
