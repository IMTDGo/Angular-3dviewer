import { DoubleSide, MeshStandardMaterial, type Material, type Mesh, type Object3D, type Texture } from 'three';
import { resolvePartKeys, type PartKeyResolver } from '@mki-ng/m3d/data';

/** `userData` field holding a part's key, unique within its model (VW-362). */
export const PART_KEY_FIELD = 'm3dPartKey';
/** `userData` field holding a part's visibility at load time (VW-88). */
export const BASE_VISIBLE_FIELD = 'm3dBaseVisible';
/** `userData` field saying whether a part can be clicked (VW-92). */
export const INTERACTIVE_FIELD = 'm3dInteractive';

function isMesh(object: Object3D): object is Mesh {
  return (object as Mesh).isMesh === true;
}

/** Every part of a model, in depth-first order. */
export function collectParts(root: Object3D): Mesh[] {
  const parts: Mesh[] = [];
  root.traverse((object) => {
    if (isMesh(object)) parts.push(object);
  });
  return parts;
}

/**
 * Names the parts that have no name: the prefix plus the count of distinct names seen so far
 * plus one (VW-83).
 */
export function nameUnnamedParts(parts: readonly Mesh[], prefix: string): void {
  const names = new Set<string>();
  for (const part of parts) {
    if (part.name.trim() === '') part.name = `${prefix}${names.size + 1}`;
    names.add(part.name);
  }
}

/** Gives every part a key that is unique in the model and records it on the part (VW-360 to VW-362). */
export function assignPartKeys(parts: readonly Mesh[], resolver?: PartKeyResolver): Map<string, Mesh> {
  const keys = resolvePartKeys(
    parts.map((part) => part.name),
    resolver,
  );
  const index = new Map<string, Mesh>();
  parts.forEach((part, i) => {
    const key = keys[i] as string;
    part.userData[PART_KEY_FIELD] = key;
    index.set(key, part);
  });
  return index;
}

export function getPartKey(part: Object3D): string | null {
  const key: unknown = part.userData[PART_KEY_FIELD];
  return typeof key === 'string' ? key : null;
}

/** The material of a part that has none of its own: white, rough, double-sided (VW-86). */
export function createDefaultPartMaterial(): MeshStandardMaterial {
  return new MeshStandardMaterial({
    color: 0xffffff,
    roughness: 0.9,
    metalness: 0.1,
    side: DoubleSide,
    flatShading: false,
  });
}

function isStandardMaterial(material: Material): material is MeshStandardMaterial {
  return (material as MeshStandardMaterial).isMeshStandardMaterial === true;
}

function isTexture(value: unknown): value is Texture {
  return typeof value === 'object' && value !== null && (value as Texture).isTexture === true;
}

/** Every texture referenced by a material, whatever slot it sits in. */
export function materialTextures(material: Material): Texture[] {
  const textures = new Set<Texture>();
  for (const value of Object.values(material)) if (isTexture(value)) textures.add(value);
  return [...textures];
}

interface LegacyMaterialFields {
  color?: { isColor?: boolean };
  map?: Texture | null;
  normalMap?: Texture | null;
  alphaMap?: Texture | null;
}

/**
 * Standard-material stand-in for a material that scene lighting does not fully support. It keeps
 * the name, base color, base color texture, normal texture, alpha texture, transparency flag and
 * opacity (VW-376).
 */
export function toStandardMaterial(source: Material): MeshStandardMaterial {
  const fields = source as Material & LegacyMaterialFields;
  const material = new MeshStandardMaterial({
    roughness: 0.9,
    metalness: 0.1,
    side: DoubleSide,
    transparent: source.transparent,
    opacity: source.opacity,
    map: fields.map ?? null,
    normalMap: fields.normalMap ?? null,
    alphaMap: fields.alphaMap ?? null,
  });
  material.name = source.name;
  if (fields.color?.isColor === true) material.color.copy(fields.color as MeshStandardMaterial['color']);
  return material;
}

function disposeMaterial(material: Material, withTextures: boolean): void {
  if (withTextures) for (const texture of materialTextures(material)) texture.dispose();
  material.dispose();
}

/**
 * Sets the material a part shows before any material record is applied.
 *
 * Keeping model materials: a standard material stays as it is, any other material is replaced by
 * a standard one and released (VW-375, VW-376). Not keeping them: the part gets the default
 * material and the original, with its textures, is released (VW-378). A part without a material
 * always gets the default one (VW-377).
 */
export function prepareInitialMaterial(part: Mesh, keepModelMaterials: boolean): void {
  const original = part.material as Material | Material[] | null | undefined;
  if (original === null || original === undefined || (Array.isArray(original) && original.length === 0)) {
    part.material = createDefaultPartMaterial();
    return;
  }
  if (!keepModelMaterials) {
    for (const material of Array.isArray(original) ? original : [original]) disposeMaterial(material, true);
    part.material = createDefaultPartMaterial();
    return;
  }
  const keep = (material: Material): Material => {
    if (isStandardMaterial(material)) return material;
    const replacement = toStandardMaterial(material);
    disposeMaterial(material, false);
    return replacement;
  };
  part.material = Array.isArray(original) ? original.map(keep) : keep(original);
}

/** Prepares the parts of a freshly loaded model: material, shadow casting, base visibility. */
export function prepareParts(parts: readonly Mesh[], keepModelMaterials: boolean): void {
  for (const part of parts) {
    prepareInitialMaterial(part, keepModelMaterials);
    part.castShadow = true;
    part.userData[BASE_VISIBLE_FIELD] = part.visible;
  }
}

interface BvhGeometry {
  disposeBoundsTree?: () => void;
}

/**
 * Releases the GPU resources of a model that is no longer in a scene: for every part its
 * acceleration structure, geometry, materials and their textures (VW-343, VW-344).
 *
 * `releaseTexture` may take over a texture, for example to hand it back to a shared cache; it
 * returns true when it did (VW-345).
 */
export function disposeModel(root: Object3D, releaseTexture?: (texture: Texture) => boolean): void {
  const geometries = new Set<Mesh['geometry']>();
  const materials = new Set<Material>();
  root.traverse((object) => {
    if (!isMesh(object)) return;
    if (object.geometry) geometries.add(object.geometry);
    const material = object.material as Material | Material[] | null | undefined;
    for (const item of Array.isArray(material) ? material : material ? [material] : []) materials.add(item);
  });
  for (const geometry of geometries) {
    (geometry as BvhGeometry).disposeBoundsTree?.();
    geometry.dispose();
  }
  const textures = new Set<Texture>();
  for (const material of materials) {
    for (const texture of materialTextures(material)) textures.add(texture);
    material.dispose();
  }
  for (const texture of textures) {
    if (releaseTexture?.(texture) !== true) texture.dispose();
  }
}
