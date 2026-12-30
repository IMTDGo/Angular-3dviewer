import {
  BoxGeometry,
  Color,
  DoubleSide,
  Group,
  Mesh,
  MeshBasicMaterial,
  NearestFilter,
  OrthographicCamera,
  PerspectiveCamera,
  Scene,
  Vector2,
  Vector4,
  WebGLRenderer,
  type Camera,
  type ColorRepresentation,
  type Object3D,
  type ShaderMaterial,
  type WebGLRenderTarget,
} from 'three';
import { OUTLINE_ACTIVE, OUTLINE_HOVER, OUTLINE_SELECTED, type OutlineKind } from '../selection/view-selection';
import {
  computeOutlineScissor,
  DEFAULT_OUTLINE_COLORS,
  OUTLINE_DIRECTIONS,
  OUTLINE_MAX_STEPS,
  OutlineRenderer,
  outlineWidthInBufferPixels,
  type OutlineSurface,
} from './outline-renderer';
import { boxMesh } from './test-kit.spec';

interface RecordedRender {
  scene: Object3D;
  camera: Camera;
  target: WebGLRenderTarget | null;
  autoClear: boolean;
  scissorTest: boolean;
  scissor: number[];
}

/** A renderer that draws nothing and records what the outline asks of it. */
class RecordingSurface {
  log: string[] = [];
  renders: RecordedRender[] = [];
  autoClear = true;
  target: WebGLRenderTarget | null = null;
  clearColor = new Color(0x123456);
  clearAlpha = 0.25;
  scissor = new Vector4(1, 2, 3, 4);
  scissorTest = true;
  size = new Vector2(64, 64);
  ratio = 1;
  failOnRender = false;

  getRenderTarget(): WebGLRenderTarget | null {
    return this.target;
  }
  setRenderTarget(target: WebGLRenderTarget | null): void {
    this.target = target;
    this.log.push(target ? 'target:mask' : 'target:screen');
  }
  getClearColor(target: Color): Color {
    return target.copy(this.clearColor);
  }
  getClearAlpha(): number {
    return this.clearAlpha;
  }
  setClearColor(color: ColorRepresentation, alpha = 1): void {
    this.clearColor.set(color);
    this.clearAlpha = alpha;
    this.log.push(`clearColor:${this.clearColor.getHexString()}:${alpha}`);
  }
  clear(color = true, depth = true, stencil = true): void {
    this.log.push(`clear:${color}:${depth}:${stencil}`);
  }
  getScissor(target: Vector4): Vector4 {
    return target.copy(this.scissor);
  }
  getScissorTest(): boolean {
    return this.scissorTest;
  }
  setScissor(x: Vector4 | number, y = 0, width = 0, height = 0): void {
    if (typeof x === 'number') this.scissor.set(x, y, width, height);
    else this.scissor.copy(x);
    this.log.push('scissor');
  }
  setScissorTest(enabled: boolean): void {
    this.scissorTest = enabled;
    this.log.push(`scissorTest:${enabled}`);
  }
  getDrawingBufferSize(target: Vector2): Vector2 {
    return target.set(this.size.x * this.ratio, this.size.y * this.ratio);
  }
  getPixelRatio(): number {
    return this.ratio;
  }
  getSize(target: Vector2): Vector2 {
    return target.copy(this.size);
  }
  render(scene: Object3D, camera: Camera): void {
    if (this.failOnRender) throw new Error('drawing failed');
    this.renders.push({
      scene,
      camera,
      target: this.target,
      autoClear: this.autoClear,
      scissorTest: this.scissorTest,
      scissor: this.scissor.toArray(),
    });
    this.log.push('render');
  }
  get surface(): OutlineSurface {
    return this as unknown as OutlineSurface;
  }
}

/** Looks down -Z; one world unit is one pixel of a 64 x 64 frame. */
function pixelCamera(): OrthographicCamera {
  const camera = new OrthographicCamera(-32, 32, 32, -32, 0.1, 100);
  camera.position.set(0, 0, 10);
  camera.lookAt(0, 0, 0);
  camera.updateMatrixWorld();
  return camera;
}

/** A box covering the pixel columns and rows 22 to 41 of the 64 x 64 frame. */
function centerBox(name = 'Box'): Mesh {
  return boxMesh(name, [-10, -10, -1], [10, 10, 1]);
}

function targets(...entries: [Mesh, OutlineKind][]): Map<Mesh, OutlineKind> {
  return new Map(entries);
}

function code(outline: OutlineRenderer, part: Mesh): [number, number] {
  const uniform = (outline.getProxy(part)!.material as ShaderMaterial).uniforms['uCode']!.value as Vector2;
  return [Math.round(uniform.x * 255), Math.round(uniform.y * 255)];
}

describe('OutlineRenderer', () => {
  it('VW-161 VW-162 uses the configured screen colors as they are, without color conversion', () => {
    expect(DEFAULT_OUTLINE_COLORS).toEqual({
      hover: { color: 0xffffff, opacity: 0.55 },
      selected: { color: 0xf15800, opacity: 1 },
      active: { color: 0xffaa40, opacity: 1 },
    });
    const surface = new RecordingSurface();
    const outline = new OutlineRenderer();
    outline.setTargets(targets([centerBox(), OUTLINE_ACTIVE]));
    outline.render(surface.surface, pixelCamera());
    const composite = (surface.renders[1]!.scene.children[0] as Mesh).material as ShaderMaterial;
    const colors = (composite.uniforms['uColors']!.value as { toArray(): number[] }[]).map((color) =>
      color.toArray().map((channel) => Math.round(channel * 255)),
    );
    expect(colors).toEqual([
      [255, 255, 255],
      [241, 88, 0],
      [255, 170, 64],
    ]);
    expect(composite.uniforms['uOpacities']!.value).toEqual([0.55, 1, 1]);
    // Neither shader converts colors or applies tone mapping.
    expect(composite.fragmentShader).not.toContain('colorspace_fragment');
    expect(composite.fragmentShader).not.toContain('tonemapping_fragment');
  });

  it('VW-163 is 2 CSS pixels wide, counted in drawing-buffer pixels and never more than 16', () => {
    expect(outlineWidthInBufferPixels(2, 1)).toBe(2);
    expect(outlineWidthInBufferPixels(2, 2)).toBe(4);
    expect(outlineWidthInBufferPixels(2, 3)).toBe(6);
    expect(outlineWidthInBufferPixels(2, 10)).toBe(16);
    expect(OUTLINE_MAX_STEPS).toBe(16);
    expect(OUTLINE_DIRECTIONS).toBe(16);

    const surface = new RecordingSurface();
    surface.ratio = 2;
    const outline = new OutlineRenderer();
    outline.setTargets(targets([centerBox(), OUTLINE_ACTIVE]));
    outline.render(surface.surface, pixelCamera());
    const composite = (surface.renders[1]!.scene.children[0] as Mesh).material as ShaderMaterial;
    expect(composite.uniforms['uWidth']!.value).toBe(4);
    expect((composite.uniforms['uTexel']!.value as Vector2).toArray()).toEqual([1 / 128, 1 / 128]);
  });

  it('VW-168 says whether a new set of targets changed anything', () => {
    const outline = new OutlineRenderer();
    const a = centerBox('A');
    const b = centerBox('B');
    expect(outline.setTargets(targets([a, OUTLINE_SELECTED]))).toBeTrue();
    expect(outline.setTargets(targets([a, OUTLINE_SELECTED]))).toBeFalse();
    // One more target, one target of another kind, one target less.
    expect(outline.setTargets(targets([a, OUTLINE_SELECTED], [b, OUTLINE_HOVER]))).toBeTrue();
    expect(outline.setTargets(targets([a, OUTLINE_ACTIVE], [b, OUTLINE_HOVER]))).toBeTrue();
    expect(outline.setTargets(targets([a, OUTLINE_ACTIVE], [b, OUTLINE_HOVER]))).toBeFalse();
    expect(outline.setTargets(targets([a, OUTLINE_ACTIVE]))).toBeTrue();
    expect(outline.targetCount).toBe(1);
    expect(outline.setTargets(targets())).toBeTrue();
    expect(outline.setTargets(targets())).toBeFalse();
  });

  it('VW-166 VW-169 gives each target a stand-in that shares its geometry and lives in a scene of its own', () => {
    const scene = new Scene();
    const part = centerBox();
    scene.add(part);
    const outline = new OutlineRenderer();
    outline.setTargets(targets([part, OUTLINE_SELECTED]));
    const proxy = outline.getProxy(part)!;
    expect(proxy.geometry).toBe(part.geometry);
    expect(proxy.material).not.toBe(part.material);
    expect((proxy.material as ShaderMaterial).side).toBe(DoubleSide);
    expect((proxy.material as ShaderMaterial).fragmentShader).toContain('uCode');
    // Shadows, ambient occlusion and captures draw the main scene; the stand-in is not in it.
    expect(proxy.parent).not.toBe(scene);
    expect(proxy.parent!.parent).toBeNull();
    let inMainScene = false;
    scene.traverse((object) => {
      if (object === proxy) inMainScene = true;
    });
    expect(inMainScene).toBeFalse();
  });

  it('VW-170 VW-171 codes a stand-in as kind and number, numbers running from 1 to 255 and round again', () => {
    const outline = new OutlineRenderer();
    const geometry = new BoxGeometry(1, 1, 1);
    const first = new Mesh(geometry);
    const second = new Mesh(geometry);
    outline.setTargets(targets([first, OUTLINE_ACTIVE], [second, OUTLINE_HOVER]));
    expect(code(outline, first)).toEqual([3, 1]);
    expect(code(outline, second)).toEqual([1, 2]);
    // A change of kind keeps the number.
    outline.setTargets(targets([first, OUTLINE_SELECTED], [second, OUTLINE_HOVER]));
    expect(code(outline, first)).toEqual([2, 1]);

    let last = second;
    for (let id = 3; id <= 255; id++) {
      last = new Mesh(geometry);
      outline.setTargets(targets([last, OUTLINE_SELECTED]));
    }
    expect(code(outline, last)).toEqual([2, 255]);
    const wrapped = new Mesh(geometry);
    outline.setTargets(targets([wrapped, OUTLINE_SELECTED]));
    expect(code(outline, wrapped)).toEqual([2, 1]);
  });

  it('VW-172 VW-186 copies the world matrix and world visibility of each part before the mask is drawn', () => {
    const group = new Group();
    group.position.set(3, 4, 5);
    const part = centerBox();
    group.add(part);
    const surface = new RecordingSurface();
    const outline = new OutlineRenderer();
    outline.setTargets(targets([part, OUTLINE_ACTIVE]));
    const proxy = outline.getProxy(part)!;
    expect(proxy.matrixAutoUpdate).toBeFalse();
    expect(proxy.matrixWorldAutoUpdate).toBeFalse();

    outline.render(surface.surface, pixelCamera());
    expect(proxy.matrixWorld.equals(part.matrixWorld)).toBeTrue();
    expect(proxy.matrixWorld.elements[12]).toBe(3);
    expect(proxy.visible).toBeTrue();

    // A hidden ancestor hides the stand-in; a moved part moves it.
    group.visible = false;
    group.position.x = 8;
    outline.invalidate();
    outline.render(surface.surface, pixelCamera());
    expect(proxy.visible).toBeFalse();
    expect(proxy.matrixWorld.elements[12]).toBe(8);
  });

  it('VW-173 draws the mask into a target of the drawing-buffer size, at least 1 x 1', () => {
    const surface = new RecordingSurface();
    surface.size.set(100, 50);
    surface.ratio = 2;
    const outline = new OutlineRenderer();
    outline.setTargets(targets([centerBox(), OUTLINE_ACTIVE]));
    outline.render(surface.surface, pixelCamera());
    const mask = outline.maskTarget!;
    expect([mask.width, mask.height]).toEqual([200, 100]);
    expect(mask.texture.minFilter).toBe(NearestFilter);
    expect(mask.texture.magFilter).toBe(NearestFilter);
    expect(mask.texture.generateMipmaps).toBeFalse();
    expect(mask.depthBuffer).toBeTrue();

    surface.size.set(0, 0);
    outline.render(surface.surface, pixelCamera());
    expect([mask.width, mask.height]).toEqual([1, 1]);
  });

  it('VW-174 clears the mask to transparent black and draws only the targets, with the main camera', () => {
    const surface = new RecordingSurface();
    const outline = new OutlineRenderer();
    const part = centerBox();
    const camera = pixelCamera();
    outline.setTargets(targets([part, OUTLINE_ACTIVE]));
    outline.render(surface.surface, camera);
    expect(surface.log.slice(0, 5)).toEqual([
      'target:mask',
      'scissorTest:false',
      'clearColor:000000:0',
      'clear:true:true:false',
      'render',
    ]);
    const maskPass = surface.renders[0]!;
    expect(maskPass.camera).toBe(camera);
    expect(maskPass.target).toBe(outline.maskTarget);
    expect(maskPass.scene.children).toEqual([outline.getProxy(part)!]);
  });

  it('VW-175 keeps the mask until targets, part positions, frame size or camera change', () => {
    const surface = new RecordingSurface();
    const outline = new OutlineRenderer();
    const part = centerBox();
    const camera = pixelCamera();
    outline.setTargets(targets([part, OUTLINE_SELECTED]));
    outline.render(surface.surface, camera);
    outline.render(surface.surface, camera);
    expect(outline.maskDraws).toBe(1);

    outline.setTargets(targets([part, OUTLINE_ACTIVE]));
    outline.render(surface.surface, camera);
    expect(outline.maskDraws).toBe(2);

    outline.invalidate();
    outline.render(surface.surface, camera);
    expect(outline.maskDraws).toBe(3);

    surface.size.set(80, 64);
    outline.render(surface.surface, camera);
    expect(outline.maskDraws).toBe(4);

    camera.position.x = 2;
    outline.render(surface.surface, camera);
    expect(outline.maskDraws).toBe(5);

    camera.zoom = 2;
    camera.updateProjectionMatrix();
    outline.render(surface.surface, camera);
    expect(outline.maskDraws).toBe(6);
    outline.render(surface.surface, camera);
    expect(outline.maskDraws).toBe(6);
  });

  it('VW-176 VW-185 composites with one clip-space triangle over the frame on screen, without clearing it', () => {
    const surface = new RecordingSurface();
    const outline = new OutlineRenderer();
    outline.setTargets(targets([centerBox(), OUTLINE_ACTIVE]));
    outline.render(surface.surface, pixelCamera());
    const pass = surface.renders[1]!;
    expect(pass.target).toBeNull();
    expect(pass.autoClear).toBeFalse();
    expect(surface.log.filter((entry) => entry.startsWith('clear:')).length).toBe(1);
    const triangle = pass.scene.children[0] as Mesh;
    expect(Array.from(triangle.geometry.getAttribute('position').array)).toEqual([-1, -1, 0, 3, -1, 0, -1, 3, 0]);
    expect(Array.from(triangle.geometry.getAttribute('uv').array)).toEqual([0, 0, 2, 0, 0, 2]);
    expect(triangle.frustumCulled).toBeFalse();
    const material = triangle.material as ShaderMaterial;
    expect(material.transparent).toBeTrue();
    expect(material.depthTest).toBeFalse();
    expect(material.depthWrite).toBeFalse();
    // The triangle is given in clip space: the camera plays no part.
    expect(material.vertexShader).not.toContain('projectionMatrix');
    expect(material.uniforms['tMask']!.value).toBe(outline.maskTarget!.texture);
  });

  it('VW-180 limits compositing to the projected bounds of the targets plus a margin', () => {
    const camera = pixelCamera();
    const part = centerBox();
    part.updateMatrixWorld();
    expect(computeOutlineScissor([part], camera, 64, 64, 4)).toEqual({ x: 18, y: 18, width: 28, height: 28 });

    // Cut to the frame.
    const edge = boxMesh('Edge', [25, -40, -1], [40, 0, 1]);
    edge.updateMatrixWorld();
    expect(computeOutlineScissor([edge], camera, 64, 64, 4)).toEqual({ x: 53, y: 0, width: 11, height: 36 });

    // Several targets share one rectangle.
    const corner = boxMesh('Corner', [-30, -30, -1], [-25, -25, 1]);
    corner.updateMatrixWorld();
    expect(computeOutlineScissor([part, corner], camera, 64, 64, 4)).toEqual({ x: 0, y: 0, width: 46, height: 46 });

    const surface = new RecordingSurface();
    const outline = new OutlineRenderer();
    outline.setTargets(targets([part, OUTLINE_ACTIVE]));
    outline.render(surface.surface, camera);
    expect(surface.renders[1]!.scissorTest).toBeTrue();
    expect(surface.renders[1]!.scissor).toEqual([18, 18, 28, 28]);
  });

  it('VW-181 composites the whole frame when a target reaches behind the camera', () => {
    const camera = new PerspectiveCamera(50, 1, 0.1, 100);
    camera.position.set(0, 0, 0.5);
    camera.lookAt(0, 0, -1);
    camera.updateMatrixWorld();
    const part = centerBox();
    part.updateMatrixWorld();
    expect(computeOutlineScissor([part], camera, 64, 64, 4)).toBeNull();

    const surface = new RecordingSurface();
    const outline = new OutlineRenderer();
    outline.setTargets(targets([part, OUTLINE_ACTIVE]));
    expect(outline.render(surface.surface, camera)).toBeTrue();
    expect(surface.renders[1]!.scissorTest).toBeFalse();
  });

  it('VW-182 composites nothing when no target is visible', () => {
    const part = centerBox();
    part.visible = false;
    part.updateMatrixWorld();
    expect(computeOutlineScissor([part], pixelCamera(), 64, 64, 4)).toEqual({ x: 0, y: 0, width: 0, height: 0 });

    const surface = new RecordingSurface();
    const outline = new OutlineRenderer();
    outline.setTargets(targets([part, OUTLINE_ACTIVE]));
    expect(outline.render(surface.surface, pixelCamera())).toBeFalse();
    // The mask was drawn, the frame on screen was not touched.
    expect(surface.renders.length).toBe(1);
    expect(surface.renders[0]!.target).not.toBeNull();
  });

  it('VW-183 hands the renderer back as it was, also when drawing fails', () => {
    const before = (surface: RecordingSurface) => ({
      target: surface.target,
      autoClear: surface.autoClear,
      clearColor: surface.clearColor.getHex(),
      clearAlpha: surface.clearAlpha,
      scissor: surface.scissor.toArray(),
      scissorTest: surface.scissorTest,
    });
    const surface = new RecordingSurface();
    const expected = before(surface);
    const outline = new OutlineRenderer();
    outline.setTargets(targets([centerBox(), OUTLINE_ACTIVE]));
    outline.render(surface.surface, pixelCamera());
    expect(before(surface)).toEqual(expected);

    surface.failOnRender = true;
    outline.invalidate();
    expect(() => outline.render(surface.surface, pixelCamera())).toThrowError('drawing failed');
    expect(before(surface)).toEqual(expected);
  });

  it('VW-184 does nothing at all without targets', () => {
    const surface = new RecordingSurface();
    const outline = new OutlineRenderer();
    expect(outline.render(surface.surface, pixelCamera())).toBeFalse();
    expect(surface.log).toEqual([]);
    expect(outline.maskTarget).toBeNull();
  });

  it('VW-189 VW-346 releases its own materials and the mask, never the geometry of a part', () => {
    const surface = new RecordingSurface();
    const outline = new OutlineRenderer();
    const part = centerBox();
    let geometryDisposed = false;
    part.geometry.addEventListener('dispose', () => (geometryDisposed = true));
    outline.setTargets(targets([part, OUTLINE_ACTIVE]));
    outline.render(surface.surface, pixelCamera());

    const disposed: string[] = [];
    const proxy = outline.getProxy(part)!;
    (proxy.material as ShaderMaterial).addEventListener('dispose', () => disposed.push('proxy material'));
    const triangle = surface.renders[1]!.scene.children[0] as Mesh;
    triangle.geometry.addEventListener('dispose', () => disposed.push('triangle'));
    (triangle.material as ShaderMaterial).addEventListener('dispose', () => disposed.push('composite material'));
    outline.maskTarget!.addEventListener('dispose', () => disposed.push('mask'));

    outline.dispose();
    expect(disposed).toEqual(['proxy material', 'mask', 'triangle', 'composite material']);
    expect(outline.targetCount).toBe(0);
    expect(proxy.parent).toBeNull();
    expect(geometryDisposed).toBeFalse();
  });

  describe('in WebGL', () => {
    let renderer: WebGLRenderer | null = null;

    /** A 64 x 64 frame, one buffer pixel per CSS pixel unless `ratio` says otherwise. */
    function start(ratio = 1): WebGLRenderer | null {
      try {
        renderer = new WebGLRenderer({ antialias: false });
      } catch {
        pending('WebGL is not available in this browser');
        return null;
      }
      renderer.setPixelRatio(ratio);
      renderer.setSize(64 / ratio, 64 / ratio, false);
      renderer.setClearColor(0x000000, 1);
      return renderer;
    }

    /** The colors of the middle row, one [r, g, b] per column. */
    function middleRow(): number[][] {
      const gl = renderer!.getContext();
      const data = new Uint8Array(64 * 4);
      gl.readPixels(0, 32, 64, 1, gl.RGBA, gl.UNSIGNED_BYTE, data);
      return Array.from({ length: 64 }, (_, x) => [data[x * 4]!, data[x * 4 + 1]!, data[x * 4 + 2]!]);
    }

    function expectColor(actual: number[] | undefined, expected: number[], label: string): void {
      expect(actual).withContext(label).toBeDefined();
      expected.forEach((channel, i) => expect(Math.abs(actual![i]! - channel)).withContext(label).toBeLessThanOrEqual(2));
    }

    const BLACK = [0, 0, 0];
    const ACTIVE = [255, 170, 64];
    const ACTIVE_HALF = [128, 85, 32];
    const SELECTED = [241, 88, 0];
    const SELECTED_HALF = [121, 44, 0];

    afterEach(() => {
      renderer?.forceContextLoss();
      renderer?.dispose();
      renderer = null;
    });

    it('VW-164 VW-177 VW-179 paints the outline just outside the silhouette, the outer ring at half strength', () => {
      const gl = start();
      if (!gl) return;
      const outline = new OutlineRenderer();
      outline.setTargets(targets([centerBox(), OUTLINE_ACTIVE]));
      gl.clear();
      expect(outline.render(gl, pixelCamera())).toBeTrue();
      const row = middleRow();
      expectColor(row[19], BLACK, 'three pixels out');
      expectColor(row[20], ACTIVE_HALF, 'outer ring, left');
      expectColor(row[21], ACTIVE, 'inner ring, left');
      // Nothing is painted on the outlined part itself.
      for (let x = 22; x <= 41; x++) expectColor(row[x], BLACK, `on the part, column ${x}`);
      expectColor(row[42], ACTIVE, 'inner ring, right');
      expectColor(row[43], ACTIVE_HALF, 'outer ring, right');
      expectColor(row[44], BLACK, 'three pixels out, right');
      outline.dispose();
    });

    it('VW-161 paints a hover outline in translucent white', () => {
      const gl = start();
      if (!gl) return;
      const outline = new OutlineRenderer();
      outline.setTargets(targets([centerBox(), OUTLINE_HOVER]));
      gl.clear();
      outline.render(gl, pixelCamera());
      const row = middleRow();
      expectColor(row[21], [140, 140, 140], 'inner ring');
      expectColor(row[20], [70, 70, 70], 'outer ring');
      outline.dispose();
    });

    it('VW-163 doubles the ring on a screen with two buffer pixels per CSS pixel', () => {
      const gl = start(2);
      if (!gl) return;
      const outline = new OutlineRenderer();
      outline.setTargets(targets([centerBox(), OUTLINE_ACTIVE]));
      gl.clear();
      outline.render(gl, pixelCamera());
      const row = middleRow();
      expectColor(row[17], BLACK, 'five pixels out');
      expectColor(row[18], ACTIVE_HALF, 'fourth pixel');
      for (let x = 19; x <= 21; x++) expectColor(row[x], ACTIVE, `column ${x}`);
      expectColor(row[22], BLACK, 'on the part');
      outline.dispose();
    });

    it('VW-165 VW-174 outlines a covered part exactly like an uncovered one (scenario 19)', () => {
      const gl = start();
      if (!gl) return;
      const scene = new Scene();
      const part = centerBox();
      const cover = boxMesh('Cover', [-30, -30, 4], [30, 30, 5]);
      cover.material = new MeshBasicMaterial({ color: 0x0000ff });
      part.material = new MeshBasicMaterial({ color: 0x00ff00 });
      scene.add(part, cover);
      const camera = pixelCamera();
      const outline = new OutlineRenderer();
      outline.setTargets(targets([part, OUTLINE_ACTIVE]));
      gl.render(scene, camera);
      outline.render(gl, camera);
      const row = middleRow();
      const BLUE = [0, 0, 255];
      expectColor(row[19], BLUE, 'cover, away from the part');
      expectColor(row[20], [128, 85, 160], 'outer ring over the cover');
      expectColor(row[21], ACTIVE, 'inner ring over the cover');
      expectColor(row[30], BLUE, 'cover in front of the part');
      expectColor(row[42], ACTIVE, 'inner ring, right');
      outline.dispose();
    });

    it('VW-178 between two outlined parts the outline falls on the lower one (scenario 20)', () => {
      const gl = start();
      if (!gl) return;
      const active = boxMesh('A', [-10, -10, -1], [0, 10, 1]);
      const selected = boxMesh('B', [0, -10, -1], [10, 10, 1]);
      const outline = new OutlineRenderer();
      outline.setTargets(targets([active, OUTLINE_ACTIVE], [selected, OUTLINE_SELECTED]));
      gl.clear();
      outline.render(gl, pixelCamera());
      const row = middleRow();
      expectColor(row[21], ACTIVE, 'outer edge of the active part');
      expectColor(row[30], BLACK, 'active part');
      expectColor(row[31], BLACK, 'active part, next to the border');
      // The border is drawn in the color of the active part, on the selected part.
      expectColor(row[32], ACTIVE, 'selected part, first pixel');
      expectColor(row[33], ACTIVE_HALF, 'selected part, second pixel');
      expectColor(row[34], BLACK, 'selected part');
      expectColor(row[42], SELECTED, 'outer edge of the selected part');
      expectColor(row[43], SELECTED_HALF, 'outer ring of the selected part');
      outline.dispose();
    });

    it('VW-178 between two parts of the same kind the outline falls on the one with the lower number', () => {
      const gl = start();
      if (!gl) return;
      const first = boxMesh('First', [-10, -10, -1], [0, 10, 1]);
      const second = boxMesh('Second', [0, -10, -1], [10, 10, 1]);
      const outline = new OutlineRenderer();
      outline.setTargets(targets([first, OUTLINE_SELECTED], [second, OUTLINE_SELECTED]));
      gl.clear();
      outline.render(gl, pixelCamera());
      const row = middleRow();
      expectColor(row[30], SELECTED_HALF, 'first part, second pixel from the border');
      expectColor(row[31], SELECTED, 'first part, next to the border');
      expectColor(row[32], BLACK, 'second part');
      outline.dispose();
    });

    it('VW-183 leaves render target, clear color and scissor of a real renderer as they were', () => {
      const gl = start();
      if (!gl) return;
      gl.setClearColor(0x336699, 0.5);
      gl.setScissor(1, 2, 30, 40);
      gl.setScissorTest(false);
      const outline = new OutlineRenderer();
      outline.setTargets(targets([centerBox(), OUTLINE_ACTIVE]));
      outline.render(gl, pixelCamera());
      expect(gl.getRenderTarget()).toBeNull();
      expect(gl.autoClear).toBeTrue();
      expect(gl.getClearColor(new Color()).getHex()).toBe(0x336699);
      expect(gl.getClearAlpha()).toBe(0.5);
      expect(gl.getScissor(new Vector4()).toArray()).toEqual([1, 2, 30, 40]);
      expect(gl.getScissorTest()).toBeFalse();
      outline.dispose();
    });
  });
});
