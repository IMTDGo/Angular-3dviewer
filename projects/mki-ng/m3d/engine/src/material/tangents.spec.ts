import { BoxGeometry, BufferAttribute, BufferGeometry, Group, Mesh, MeshPhysicalMaterial, MeshStandardMaterial, SphereGeometry, Vector3 } from 'three';
import { TANGENT_AXIS_FIELD, ensureAxisTangents, hasGeneratedTangents, restoreTangents, usesAnisotropy } from './tangents';

const Y: [number, number, number] = [0, 1, 0];

function tangentAt(geometry: BufferGeometry, index: number): number[] {
  const tangent = geometry.getAttribute('tangent');
  return [tangent.getX(index), tangent.getY(index), tangent.getZ(index), tangent.getW(index)];
}

/** Index of the vertex whose normal is closest to a direction. */
function vertexFacing(geometry: BufferGeometry, x: number, y: number, z: number): number {
  const normals = geometry.getAttribute('normal');
  const target = new Vector3(x, y, z);
  const normal = new Vector3();
  let best = 0;
  let bestDot = -Infinity;
  for (let i = 0; i < normals.count; i++) {
    const dot = normal.fromBufferAttribute(normals, i).dot(target);
    if (dot > bestDot) {
      bestDot = dot;
      best = i;
    }
  }
  return best;
}

const close = (actual: number[], expected: number[]): void => {
  actual.forEach((value, i) => expect(value).toBeCloseTo(expected[i] as number, 5));
};

describe('axis tangents', () => {
  it('MA-166 MA-168 MA-169 tangents circle the axis; poles fall back to a fixed direction (scenario 42)', () => {
    const mesh = new Mesh(new SphereGeometry(1, 16, 12));
    expect(ensureAxisTangents(mesh, Y)).toBe('created');
    const geometry = mesh.geometry;
    const tangent = geometry.getAttribute('tangent');
    expect(tangent.itemSize).toBe(4);
    expect(tangent.count).toBe(geometry.getAttribute('normal').count);

    close(tangentAt(geometry, vertexFacing(geometry, 1, 0, 0)), [0, 0, -1, 1]);
    close(tangentAt(geometry, vertexFacing(geometry, 0, 1, 0)), [0, 0, 1, 1]);
    close(tangentAt(geometry, vertexFacing(geometry, 0, -1, 0)), [0, 0, 1, 1]);
    for (let i = 0; i < tangent.count; i++) {
      const [x, y, z, w] = tangentAt(geometry, i) as [number, number, number, number];
      expect(Math.hypot(x, y, z)).toBeCloseTo(1, 5);
      expect(w).toBe(1);
    }
  });

  it('MA-167 takes the axis into the space of the part with the plain inverse (scenario 43)', () => {
    const parent = new Group();
    parent.rotation.x = Math.PI / 2;
    const mesh = new Mesh(new SphereGeometry(1, 16, 12));
    parent.add(mesh);
    ensureAxisTangents(mesh, Y);
    // In the part's own space the axis is (0, 0, -1): a vertex facing +X runs along -Y there.
    const geometry = mesh.geometry;
    close(tangentAt(geometry, vertexFacing(geometry, 1, 0, 0)).slice(0, 3), [0, -1, 0]);
    // Vertices facing along the local axis are the poles now.
    const pole = tangentAt(geometry, vertexFacing(geometry, 0, 0, -1)).slice(0, 3) as [number, number, number];
    expect(Math.abs(pole[2])).toBeLessThan(1e-5);

    // A part squashed to nothing has no inverse; the axis is used as it is.
    const flat = new Mesh(new SphereGeometry(1, 8, 6));
    flat.scale.set(1, 0, 1);
    expect(ensureAxisTangents(flat, Y)).toBe('created');
    close(tangentAt(flat.geometry, vertexFacing(flat.geometry, 1, 0, 0)), [0, 0, -1, 1]);
  });

  it('MA-170 makes no tangents without normals and says so (scenario 44)', () => {
    const geometry = new BufferGeometry();
    geometry.setAttribute('position', new BufferAttribute(new Float32Array(9), 3));
    const mesh = new Mesh(geometry);
    expect(ensureAxisTangents(mesh, Y)).toBe('unavailable');
    expect(geometry.getAttribute('tangent')).toBeUndefined();
    expect(hasGeneratedTangents(geometry)).toBe(false);
  });

  it('MA-171 reads normals only: positions, UVs, index and vertex count stay as they are', () => {
    const mesh = new Mesh(new BoxGeometry(1, 2, 3));
    const geometry = mesh.geometry;
    const before = {
      position: Array.from(geometry.getAttribute('position').array),
      uv: Array.from(geometry.getAttribute('uv').array),
      index: Array.from(geometry.getIndex()?.array ?? []),
      normal: Array.from(geometry.getAttribute('normal').array),
    };
    ensureAxisTangents(mesh, Y);
    expect(Array.from(geometry.getAttribute('position').array)).toEqual(before.position);
    expect(Array.from(geometry.getAttribute('uv').array)).toEqual(before.uv);
    expect(Array.from(geometry.getIndex()?.array ?? [])).toEqual(before.index);
    expect(Array.from(geometry.getAttribute('normal').array)).toEqual(before.normal);

    const noUv = new Mesh(new BoxGeometry(1, 1, 1));
    noUv.geometry.deleteAttribute('uv');
    expect(ensureAxisTangents(noUv, Y)).toBe('created');
  });

  it('MA-172 remembers the axis on the geometry and computes nothing for the same one (scenario 45)', () => {
    const mesh = new Mesh(new SphereGeometry(1, 8, 6));
    expect(ensureAxisTangents(mesh, Y)).toBe('created');
    const first = mesh.geometry.getAttribute('tangent');
    expect(mesh.geometry.userData[TANGENT_AXIS_FIELD]).toEqual([0, 1, 0]);
    expect(JSON.parse(JSON.stringify(mesh.geometry.userData))).toEqual(mesh.geometry.userData);

    expect(ensureAxisTangents(mesh, Y)).toBe('unchanged');
    expect(mesh.geometry.getAttribute('tangent')).toBe(first);

    expect(ensureAxisTangents(mesh, [1, 0, 0])).toBe('created');
    expect(mesh.geometry.getAttribute('tangent')).not.toBe(first);
    expect(mesh.geometry.userData[TANGENT_AXIS_FIELD]).toEqual([1, 0, 0]);
  });

  it('MA-174 MA-175 keeps the tangents a geometry came with and puts them back', () => {
    const own = new Mesh(new SphereGeometry(1, 8, 6));
    const original = new BufferAttribute(new Float32Array(own.geometry.getAttribute('normal').count * 4).fill(0.5), 4);
    own.geometry.setAttribute('tangent', original);
    expect(hasGeneratedTangents(own.geometry)).toBe(false);

    expect(ensureAxisTangents(own, Y)).toBe('created');
    expect(own.geometry.getAttribute('tangent')).not.toBe(original);
    expect(hasGeneratedTangents(own.geometry)).toBe(true);
    // A second axis still remembers the very first tangents.
    ensureAxisTangents(own, [1, 0, 0]);
    expect(restoreTangents(own.geometry)).toBe(true);
    expect(own.geometry.getAttribute('tangent')).toBe(original);
    expect(own.geometry.userData[TANGENT_AXIS_FIELD]).toBeUndefined();
    expect(restoreTangents(own.geometry)).toBe(false);

    const bare = new Mesh(new SphereGeometry(1, 8, 6));
    ensureAxisTangents(bare, Y);
    expect(restoreTangents(bare.geometry)).toBe(true);
    expect(bare.geometry.getAttribute('tangent')).toBeUndefined();
    expect(hasGeneratedTangents(bare.geometry)).toBe(false);
  });

  it('MA-164 only a physical material with anisotropy above zero needs tangents', () => {
    const anisotropic = new MeshPhysicalMaterial();
    anisotropic.anisotropy = 0.3;
    expect(usesAnisotropy(anisotropic)).toBe(true);
    expect(usesAnisotropy(new MeshPhysicalMaterial())).toBe(false);
    expect(usesAnisotropy(new MeshStandardMaterial())).toBe(false);
    expect(usesAnisotropy([anisotropic])).toBe(false);
    expect(usesAnisotropy(null)).toBe(false);
  });
});
