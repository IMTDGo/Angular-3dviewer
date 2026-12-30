import { BackSide, DoubleSide, Vector3, type Mesh, type MeshBasicMaterial, type ShaderMaterial, type SphereGeometry } from 'three';
import { DEFAULT_LIGHT_GROUPS, DEFAULT_RENDER_SETTINGS, cloneRenderSettings } from './render-settings';
import {
  ROOM_BAKE_SIGMA,
  STUDIO_BAKE_SIGMA,
  STUDIO_SCALE,
  STUDIO_SHELL,
  buildStudioScene,
  disposeStudioScene,
  shellColorAt,
  shellColors,
  studioPanels,
} from './studio-environment';

const studio = () => cloneRenderSettings(DEFAULT_RENDER_SETTINGS).studio;

function expectTriple(actual: readonly number[], expected: readonly number[], precision = 3): void {
  actual.forEach((value, i) => expect(value).withContext(`component ${i}`).toBeCloseTo(expected[i]!, precision));
}

describe('studio environment', () => {
  it('LR-132 uses a scale of 12 and the two bake blur amounts', () => {
    expect(STUDIO_SCALE).toBe(12);
    expect(STUDIO_BAKE_SIGMA).toBe(0.02);
    expect(ROOM_BAKE_SIGMA).toBe(0.04);
  });

  it('LR-138 LR-139 LR-140 LR-141 LR-142 LR-143 lays out seven panels with their sizes, colors and positions', () => {
    const panels = studioPanels(studio());
    expect(panels.map((p) => p.name)).toEqual(['key', 'fill', 'rim', 'top', 'side-left', 'side-right', 'bounce']);
    const by = (name: string) => panels.find((p) => p.name === name)!;
    const at = (name: string) => Object.values(by(name).position);

    expect([by('key').width, by('key').height, by('key').power]).toEqual([8.5, 8.5 * 0.72, 6]);
    expectTriple(at('key'), [-6.017, 6.109, -1.061]);
    expectTriple(by('key').color, [1.0, 0.8655, 0.7551], 4);

    expect([by('fill').width, by('fill').height, by('fill').power]).toEqual([13, 13 * 0.8, 1.4]);
    expectTriple(at('fill'), [8.461, 2.121, 5.287]);
    expect(by('fill').color).toEqual([0.88, 0.93, 1.0]);

    expect(by('rim').width).toBe(6);
    expect(by('rim').height).toBeCloseTo(1.68, 6);
    expect(by('rim').power).toBe(2.2);
    expectTriple(at('rim'), [1.729, 4.8, -8.132]);
    expect(by('rim').color).toEqual([1.0, 0.98, 0.95]);

    expect([by('top').width, by('top').height, by('top').power]).toEqual([1.15 * 12, 0.16 * 12, 2.6]);
    expectTriple(at('top'), [0, 11.04, 0]);
    expect(by('top').flat).toBeTrue();

    for (const name of ['side-left', 'side-right']) {
      expect(by(name).width).withContext(name).toBeCloseTo(1.2, 6);
      expect(by(name).height).withContext(name).toBeCloseTo(13.2, 6);
      expect(by(name).power).withContext(name).toBe(0.8);
    }
    expectTriple(at('side-left'), [-10.417, 1.47, -0.911]);
    expectTriple(at('side-right'), [10.417, 1.47, -0.911]);

    expect(by('bounce').width).toBeCloseTo(15.6, 6);
    expect(by('bounce').height).toBeCloseTo(10.8, 6);
    expect(by('bounce').power).toBe(1.0);
    expectTriple(at('bounce'), [0, -6.6, 3.6]);
    expect(by('bounce').color).toEqual([1, 0.99, 0.97]);
  });

  it('LR-138 the key panel follows the studio settings of a light group', () => {
    const dramatic = DEFAULT_LIGHT_GROUPS.find((g) => g.key === 'dramatic')!.settings.studio;
    const key = studioPanels(dramatic).find((p) => p.name === 'key')!;
    expectTriple(Object.values(key.position), [-7.369, 4.32, -1.299]);
    expect(key.width).toBe(4.2);
    expect(key.height).toBeCloseTo(3.024, 6);
    expect(studioPanels(dramatic).find((p) => p.name === 'rim')!.power).toBe(16);
  });

  it('LR-134 LR-135 grades the shell from a bottom color to a top color', () => {
    const { top, bottom } = shellColors(0.22);
    expectTriple(top, [0.352, 0.352, 0.352], 6);
    expectTriple(bottom, [0.85 * 0.055, 0.87 * 0.055, 0.95 * 0.055], 6);
    expectTriple(shellColorAt(1, 0.22), top, 6);
    expectTriple(shellColorAt(-1, 0.22), bottom, 6);
    const h = Math.pow(0.5, 1.4);
    expectTriple(
      shellColorAt(0, 0.22),
      bottom.map((b, i) => b + (top[i]! - b) * h),
      6,
    );
    expectTriple(shellColorAt(1, 0), [0, 0, 0], 6);
  });

  it('LR-131 LR-133 LR-136 builds a shell and seven glowing panels in a temporary scene', () => {
    const scene = buildStudioScene(studio());
    expect(scene.children.length).toBe(8);

    const shell = scene.getObjectByName('shell') as Mesh<SphereGeometry, ShaderMaterial>;
    expect(shell.geometry.parameters.radius).toBeCloseTo(19.2, 6);
    expect([shell.geometry.parameters.widthSegments, shell.geometry.parameters.heightSegments]).toEqual([32, 16]);
    expect([shell.material.side, shell.material.depthWrite, shell.material.toneMapped]).toEqual([BackSide, false, false]);
    expect(shell.material.uniforms['exponent']!.value).toBe(STUDIO_SHELL.exponent);
    expect(shell.material.fragmentShader).toContain('pow(');

    for (const panel of studioPanels(studio())) {
      const mesh = scene.getObjectByName(panel.name) as Mesh;
      const material = mesh.material as MeshBasicMaterial;
      expect([material.side, material.fog, material.toneMapped]).withContext(panel.name).toEqual([DoubleSide, false, false]);
      expect(material.isMeshBasicMaterial).withContext(panel.name).toBeTrue();
      // The front of every panel faces the center.
      scene.updateMatrixWorld(true);
      const normal = new Vector3(0, 0, 1).transformDirection(mesh.matrixWorld);
      const toCenter = mesh.position.clone().negate().normalize();
      expect(normal.dot(toCenter)).withContext(panel.name).toBeGreaterThan(0.999);
    }
    // The top strip keeps its long side along X.
    const top = scene.getObjectByName('top') as Mesh;
    expectTriple(new Vector3(1, 0, 0).transformDirection(top.matrixWorld).toArray(), [1, 0, 0], 6);
    disposeStudioScene(scene);
  });

  it('LR-136 LR-137 a panel shows its color times its power, above 1 when bright, never below 0', () => {
    const settings = studio();
    settings.side.power = -3;
    const scene = buildStudioScene(settings);
    const color = (name: string) => ((scene.getObjectByName(name) as Mesh).material as MeshBasicMaterial).color;
    expectTriple(color('key').toArray(), [6.0, 0.8655 * 6, 0.7551 * 6], 3);
    expect(color('key').r).toBeGreaterThan(1);
    expectTriple(color('top').toArray(), [2.6, 2.6, 2.6], 6);
    expectTriple(color('side-left').toArray(), [0, 0, 0], 6);
    disposeStudioScene(scene);
  });

  it('LR-145 frees every geometry and material and empties the temporary scene', () => {
    const scene = buildStudioScene(studio());
    let geometries = 0;
    let materials = 0;
    scene.traverse((object) => {
      const mesh = object as Mesh;
      if (!mesh.isMesh) return;
      mesh.geometry.addEventListener('dispose', () => geometries++);
      (mesh.material as MeshBasicMaterial).addEventListener('dispose', () => materials++);
    });
    disposeStudioScene(scene);
    expect([geometries, materials]).toEqual([8, 8]);
    expect(scene.children.length).toBe(0);
  });
});
