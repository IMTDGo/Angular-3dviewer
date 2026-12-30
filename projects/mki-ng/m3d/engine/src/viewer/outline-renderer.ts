import {
  BufferAttribute,
  BufferGeometry,
  Camera,
  Color,
  DoubleSide,
  Matrix4,
  Mesh,
  NearestFilter,
  NoBlending,
  Scene,
  ShaderMaterial,
  Vector2,
  Vector3,
  Vector4,
  WebGLRenderTarget,
  type WebGLRenderer,
} from 'three';
import type { OutlineKind } from '../selection/view-selection';
import { isWorldVisible } from './picking';

/** Samples taken outward per direction at most; also the widest outline, in drawing-buffer pixels. */
export const OUTLINE_MAX_STEPS = 16;
/** Directions sampled around every pixel. */
export const OUTLINE_DIRECTIONS = 16;

export interface OutlineStyle {
  /** Color as it appears on screen, as a hex number. */
  color: number;
  opacity: number;
}

export interface OutlineColors {
  hover: OutlineStyle;
  selected: OutlineStyle;
  active: OutlineStyle;
}

export const DEFAULT_OUTLINE_COLORS: Readonly<OutlineColors> = Object.freeze({
  hover: Object.freeze({ color: 0xffffff, opacity: 0.55 }),
  selected: Object.freeze({ color: 0xf15800, opacity: 1 }),
  active: Object.freeze({ color: 0xffaa40, opacity: 1 }),
});

/** The part of the renderer the outline draws with. */
export type OutlineSurface = Pick<
  WebGLRenderer,
  | 'getRenderTarget'
  | 'setRenderTarget'
  | 'autoClear'
  | 'getClearColor'
  | 'getClearAlpha'
  | 'setClearColor'
  | 'clear'
  | 'getScissor'
  | 'getScissorTest'
  | 'setScissor'
  | 'setScissorTest'
  | 'getDrawingBufferSize'
  | 'getPixelRatio'
  | 'getSize'
  | 'render'
>;

/** The selection outline as the viewer drives it. */
export interface OutlineLayer {
  /** Replaces the outlined parts. Returns whether anything changed (VW-168). */
  setTargets(targets: ReadonlyMap<Mesh, OutlineKind>): boolean;
  /** Says that a part moved, or was shown or hidden, so the cached mask is stale. */
  invalidate(): void;
  /** Removes every outlined part. */
  clear(): void;
  readonly targetCount: number;
  /** Draws the outline over the frame that is on screen. Returns whether it drew anything. */
  render(renderer: OutlineSurface, camera: Camera): boolean;
  dispose(): void;
}

export interface OutlineRendererOptions {
  colors?: OutlineColors;
  /** Outline width in CSS pixels. */
  widthPx?: number;
}

/** Outline width in drawing-buffer pixels (VW-163). */
export function outlineWidthInBufferPixels(widthPx: number, pixelRatio: number, maxSteps = OUTLINE_MAX_STEPS): number {
  return Math.min(widthPx * pixelRatio, maxSteps);
}

export interface ScissorRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

const corner = new Vector3();

/**
 * The screen area the outline can touch, in CSS pixels from the bottom-left corner: the bounding
 * rectangle of every visible mesh's projected bounding box, grown by `padPx` and cut to the frame
 * (VW-180). `null` means the whole frame, used when a box reaches behind the camera (VW-181). A
 * rectangle without area means there is nothing to draw (VW-182).
 */
export function computeOutlineScissor(
  meshes: Iterable<Mesh>,
  camera: Camera,
  cssWidth: number,
  cssHeight: number,
  padPx: number,
): ScissorRect | null {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const mesh of meshes) {
    if (!mesh.visible) continue;
    const geometry = mesh.geometry;
    if (!geometry.boundingBox) geometry.computeBoundingBox();
    const box = geometry.boundingBox;
    if (!box || box.isEmpty()) continue;
    for (let i = 0; i < 8; i++) {
      corner
        .set(i & 1 ? box.max.x : box.min.x, i & 2 ? box.max.y : box.min.y, i & 4 ? box.max.z : box.min.z)
        .applyMatrix4(mesh.matrixWorld)
        .applyMatrix4(camera.matrixWorldInverse);
      if (corner.z > -0.0001) return null;
      corner.applyMatrix4(camera.projectionMatrix);
      const x = (corner.x * 0.5 + 0.5) * cssWidth;
      const y = (corner.y * 0.5 + 0.5) * cssHeight;
      minX = Math.min(minX, x);
      maxX = Math.max(maxX, x);
      minY = Math.min(minY, y);
      maxY = Math.max(maxY, y);
    }
  }
  if (minX > maxX) return { x: 0, y: 0, width: 0, height: 0 };
  const clamp = (value: number, max: number): number => Math.min(max, Math.max(0, value));
  const x0 = clamp(Math.floor(minX - padPx), cssWidth);
  const x1 = clamp(Math.ceil(maxX + padPx), cssWidth);
  const y0 = clamp(Math.floor(minY - padPx), cssHeight);
  const y1 = clamp(Math.ceil(maxY + padPx), cssHeight);
  return { x: x0, y: y0, width: x1 - x0, height: y1 - y0 };
}

const MASK_VERTEX = /* glsl */ `
void main() {
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}`;

const MASK_FRAGMENT = /* glsl */ `
uniform vec2 uCode;
void main() {
  gl_FragColor = vec4(uCode, 0.0, 1.0);
}`;

const COMPOSITE_VERTEX = /* glsl */ `
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = vec4(position.xy, 0.0, 1.0);
}`;

const COMPOSITE_FRAGMENT = /* glsl */ `
uniform sampler2D tMask;
uniform vec2 uTexel;
uniform float uWidth;
uniform vec3 uColors[3];
uniform float uOpacities[3];
varying vec2 vUv;

void main() {
  vec4 own = texture2D(tMask, vUv);
  float ownRank = floor(own.r * 255.0 + 0.5) * 256.0 + floor(own.g * 255.0 + 0.5);
  float kind = 0.0;
  float nearest = 1.0e6;
  for (int n = 0; n < ${OUTLINE_DIRECTIONS}; n++) {
    float angle = float(n) * 6.283185307179586 / ${OUTLINE_DIRECTIONS}.0;
    vec2 direction = vec2(cos(angle), sin(angle));
    for (int s = 1; s <= ${OUTLINE_MAX_STEPS}; s++) {
      float distance = float(s);
      if (distance > uWidth) break;
      vec4 other = texture2D(tMask, vUv + direction * distance * uTexel);
      float otherKind = floor(other.r * 255.0 + 0.5);
      float otherRank = otherKind * 256.0 + floor(other.g * 255.0 + 0.5);
      if (otherKind > 0.5 && otherRank > ownRank) {
        kind = max(kind, otherKind);
        nearest = min(nearest, distance);
        break;
      }
    }
  }
  if (kind < 0.5) discard;
  int index = int(kind + 0.5) - 1;
  vec3 color = index == 2 ? uColors[2] : (index == 1 ? uColors[1] : uColors[0]);
  float opacity = index == 2 ? uOpacities[2] : (index == 1 ? uOpacities[1] : uOpacities[0]);
  gl_FragColor = vec4(color, opacity * clamp(uWidth + 0.5 - nearest, 0.0, 1.0));
}`;

interface Proxy {
  mesh: Mesh<BufferGeometry, ShaderMaterial>;
  kind: OutlineKind;
  id: number;
}

/** A screen color as three plain channel values: no color-space conversion on the way (VW-162). */
function screenColor(hex: number): Vector3 {
  return new Vector3(((hex >> 16) & 255) / 255, ((hex >> 8) & 255) / 255, (hex & 255) / 255);
}

/**
 * Draws an outline around selected and hovered parts, also where other parts cover them.
 *
 * Every outlined part gets a stand-in that shares its geometry and is drawn into an off-screen
 * mask as a flat code. A full-screen pass then looks around each pixel of that mask and paints
 * the outline just outside each silhouette.
 */
export class OutlineRenderer implements OutlineLayer {
  /** Times the mask was drawn; a still camera and unchanged targets reuse the cached mask. */
  maskDraws = 0;

  private readonly colors: OutlineColors;
  private readonly widthPx: number;
  private readonly maskScene = new Scene();
  private readonly proxies = new Map<Mesh, Proxy>();
  private readonly compositeScene = new Scene();
  private readonly compositeCamera = new Camera();
  private readonly compositeGeometry = new BufferGeometry();
  private readonly compositeMaterial: ShaderMaterial;
  private mask: WebGLRenderTarget | null = null;
  private maskDirty = true;
  private nextId = 1;

  private readonly lastCameraWorld = new Matrix4();
  private readonly lastProjection = new Matrix4();
  private readonly bufferSize = new Vector2();
  private readonly cssSize = new Vector2();
  private readonly savedClearColor = new Color();
  private readonly savedScissor = new Vector4();

  constructor(options: OutlineRendererOptions = {}) {
    this.colors = options.colors ?? DEFAULT_OUTLINE_COLORS;
    this.widthPx = options.widthPx ?? 2;
    // Stand-ins carry the world matrix of their part; nothing here may recompute it.
    this.maskScene.matrixWorldAutoUpdate = false;
    this.compositeScene.matrixWorldAutoUpdate = false;

    // One triangle that covers the whole frame, given directly in clip space (VW-176).
    this.compositeGeometry.setAttribute('position', new BufferAttribute(new Float32Array([-1, -1, 0, 3, -1, 0, -1, 3, 0]), 3));
    this.compositeGeometry.setAttribute('uv', new BufferAttribute(new Float32Array([0, 0, 2, 0, 0, 2]), 2));
    this.compositeMaterial = new ShaderMaterial({
      vertexShader: COMPOSITE_VERTEX,
      fragmentShader: COMPOSITE_FRAGMENT,
      transparent: true,
      depthTest: false,
      depthWrite: false,
      uniforms: {
        tMask: { value: null },
        uTexel: { value: new Vector2(1, 1) },
        uWidth: { value: this.widthPx },
        uColors: { value: [this.colors.hover, this.colors.selected, this.colors.active].map((style) => screenColor(style.color)) },
        uOpacities: { value: [this.colors.hover.opacity, this.colors.selected.opacity, this.colors.active.opacity] },
      },
    });
    const triangle = new Mesh(this.compositeGeometry, this.compositeMaterial);
    triangle.frustumCulled = false;
    this.compositeScene.add(triangle);
  }

  get targetCount(): number {
    return this.proxies.size;
  }

  /** The stand-in of a part, for inspection. */
  getProxy(part: Mesh): Mesh | null {
    return this.proxies.get(part)?.mesh ?? null;
  }

  /** The off-screen mask; `null` until the first draw. */
  get maskTarget(): WebGLRenderTarget | null {
    return this.mask;
  }

  setTargets(targets: ReadonlyMap<Mesh, OutlineKind>): boolean {
    let changed = false;
    for (const [part, proxy] of [...this.proxies]) {
      if (targets.has(part)) continue;
      this.removeProxy(part, proxy);
      changed = true;
    }
    for (const [part, kind] of targets) {
      const proxy = this.proxies.get(part);
      if (!proxy) {
        this.addProxy(part, kind);
        changed = true;
      } else if (proxy.kind !== kind) {
        proxy.kind = kind;
        proxy.mesh.material.uniforms['uCode']!.value.set(kind / 255, proxy.id / 255);
        changed = true;
      }
    }
    if (changed) this.maskDirty = true;
    return changed;
  }

  invalidate(): void {
    this.maskDirty = true;
  }

  clear(): void {
    for (const [part, proxy] of [...this.proxies]) this.removeProxy(part, proxy);
    this.maskDirty = true;
  }

  render(renderer: OutlineSurface, camera: Camera): boolean {
    if (this.proxies.size === 0) return false;
    camera.updateMatrixWorld();
    const buffer = renderer.getDrawingBufferSize(this.bufferSize);
    const width = Math.max(1, Math.floor(buffer.x));
    const height = Math.max(1, Math.floor(buffer.y));
    const css = renderer.getSize(this.cssSize);
    const bufferWidthPx = outlineWidthInBufferPixels(this.widthPx, renderer.getPixelRatio());

    // Whatever happens below, the renderer is handed back as it was found (VW-183).
    const savedTarget = renderer.getRenderTarget();
    const savedAutoClear = renderer.autoClear;
    renderer.getClearColor(this.savedClearColor);
    const savedClearAlpha = renderer.getClearAlpha();
    renderer.getScissor(this.savedScissor);
    const savedScissorTest = renderer.getScissorTest();
    try {
      renderer.autoClear = false;
      const mask = this.ensureMask(width, height);
      const cameraMoved =
        !this.lastCameraWorld.equals(camera.matrixWorld) || !this.lastProjection.equals(camera.projectionMatrix);
      if (this.maskDirty || cameraMoved) this.drawMask(renderer, camera, mask);

      const scissor = computeOutlineScissor(this.proxyMeshes(), camera, css.x, css.y, this.widthPx + 2);
      if (scissor && (scissor.width <= 0 || scissor.height <= 0)) return false;

      renderer.setRenderTarget(null);
      if (scissor) {
        renderer.setScissor(scissor.x, scissor.y, scissor.width, scissor.height);
        renderer.setScissorTest(true);
      } else {
        renderer.setScissorTest(false);
      }
      const uniforms = this.compositeMaterial.uniforms;
      uniforms['tMask']!.value = mask.texture;
      uniforms['uTexel']!.value.set(1 / width, 1 / height);
      uniforms['uWidth']!.value = bufferWidthPx;
      renderer.render(this.compositeScene, this.compositeCamera);
      return true;
    } finally {
      renderer.setRenderTarget(savedTarget);
      renderer.autoClear = savedAutoClear;
      renderer.setClearColor(this.savedClearColor, savedClearAlpha);
      renderer.setScissor(this.savedScissor);
      renderer.setScissorTest(savedScissorTest);
    }
  }

  dispose(): void {
    this.clear();
    this.mask?.dispose();
    this.mask = null;
    this.compositeGeometry.dispose();
    this.compositeMaterial.dispose();
  }

  private *proxyMeshes(): Iterable<Mesh> {
    for (const proxy of this.proxies.values()) yield proxy.mesh;
  }

  private addProxy(part: Mesh, kind: OutlineKind): void {
    const id = this.nextId;
    this.nextId = this.nextId === 255 ? 1 : this.nextId + 1;
    const material = new ShaderMaterial({
      vertexShader: MASK_VERTEX,
      fragmentShader: MASK_FRAGMENT,
      side: DoubleSide,
      blending: NoBlending,
      uniforms: { uCode: { value: new Vector2(kind / 255, id / 255) } },
    });
    // The stand-in shares the geometry of its part; only the material is its own.
    const mesh = new Mesh(part.geometry, material);
    mesh.matrixAutoUpdate = false;
    mesh.matrixWorldAutoUpdate = false;
    this.maskScene.add(mesh);
    this.proxies.set(part, { mesh, kind, id });
  }

  private removeProxy(part: Mesh, proxy: Proxy): void {
    this.maskScene.remove(proxy.mesh);
    proxy.mesh.material.dispose();
    this.proxies.delete(part);
  }

  /** The mask has the size of the drawing buffer; a new size makes the old mask stale. */
  private ensureMask(width: number, height: number): WebGLRenderTarget {
    if (!this.mask) {
      this.mask = new WebGLRenderTarget(width, height, {
        minFilter: NearestFilter,
        magFilter: NearestFilter,
        depthBuffer: true,
        generateMipmaps: false,
      });
      this.maskDirty = true;
    } else if (this.mask.width !== width || this.mask.height !== height) {
      this.mask.setSize(width, height);
      this.maskDirty = true;
    }
    return this.mask;
  }

  private drawMask(renderer: OutlineSurface, camera: Camera, mask: WebGLRenderTarget): void {
    for (const [part, proxy] of this.proxies) {
      part.updateWorldMatrix(true, false);
      proxy.mesh.matrixWorld.copy(part.matrixWorld);
      proxy.mesh.visible = isWorldVisible(part);
    }
    renderer.setRenderTarget(mask);
    renderer.setScissorTest(false);
    renderer.setClearColor(0x000000, 0);
    renderer.clear(true, true, false);
    // Only outlined parts are in this scene, so they hide each other but nothing else hides them.
    renderer.render(this.maskScene, camera);
    this.maskDirty = false;
    this.lastCameraWorld.copy(camera.matrixWorld);
    this.lastProjection.copy(camera.projectionMatrix);
    this.maskDraws++;
  }
}

