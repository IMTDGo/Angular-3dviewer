import {
  DoubleSide,
  LinearFilter,
  LinearMipmapLinearFilter,
  MeshStandardMaterial,
  NearestFilter,
  type Material,
  type Mesh,
  type MeshPhysicalMaterial,
  type Object3D,
  type Texture,
  type Vector2,
} from 'three';
import type { SurfaceSettings } from './render-settings';

/** The texture slots that get better filtering (LR-323). */
export const SURFACE_TEXTURE_SLOTS = [
  'map',
  'normalMap',
  'roughnessMap',
  'metalnessMap',
  'aoMap',
  'alphaMap',
  'bumpMap',
  'displacementMap',
  'clearcoatMap',
  'clearcoatNormalMap',
  'clearcoatRoughnessMap',
  'sheenColorMap',
  'sheenRoughnessMap',
  'specularIntensityMap',
  'specularColorMap',
  'anisotropyMap',
] as const;

/** Values a material had when it was first seen; every gain is applied to these (LR-320). */
export interface SurfaceBaseline {
  roughness: number;
  envMapIntensity: number;
  normalScaleX: number;
  normalScaleY: number;
  sheen: number;
}

export interface SurfaceStats {
  materials: number;
  textures: number;
  maxAnisotropy: number;
}

const BASELINE = 'm3dSurfaceBaseline';
const clampUnit = (value: number): number => Math.min(1, Math.max(0, value));

function isStandard(material: Material): material is MeshStandardMaterial {
  return (material as MeshStandardMaterial).isMeshStandardMaterial === true;
}

function isPhysical(material: Material): material is MeshPhysicalMaterial {
  return (material as MeshPhysicalMaterial).isMeshPhysicalMaterial === true;
}

function texturesOf(material: Material): Texture[] {
  const slots = material as unknown as Record<string, Texture | null | undefined>;
  const found: Texture[] = [];
  for (const slot of SURFACE_TEXTURE_SLOTS) {
    const texture = slots[slot];
    if (texture && (texture as Texture).isTexture) found.push(texture);
  }
  return found;
}

function readBaseline(material: Material): SurfaceBaseline | undefined {
  return material.userData[BASELINE] as SurfaceBaseline | undefined;
}

function measureBaseline(material: MeshStandardMaterial): SurfaceBaseline {
  const normalScale = material.normalScale as Vector2 | undefined;
  return {
    roughness: material.roughness,
    envMapIntensity: material.envMapIntensity ?? 1,
    normalScaleX: normalScale?.x ?? 1,
    normalScaleY: normalScale?.y ?? 1,
    sheen: isPhysical(material) ? material.sheen : 0,
  };
}

/** A physically based stand-in for a material of another kind (LR-318). */
function toStandard(source: Material): MeshStandardMaterial {
  const from = source as Material & {
    color?: MeshStandardMaterial['color'];
    map?: Texture | null;
    normalMap?: Texture | null;
    alphaMap?: Texture | null;
  };
  const material = new MeshStandardMaterial({
    name: source.name,
    map: from.map ?? null,
    normalMap: from.normalMap ?? null,
    alphaMap: from.alphaMap ?? null,
    transparent: source.transparent,
    opacity: source.opacity,
    side: DoubleSide,
    roughness: 0.9,
    metalness: 0.1,
  });
  if (from.color) material.color.copy(from.color);
  return material;
}

/**
 * Adjustments that apply to every material of the model whatever its file format: shadow flags,
 * texture filtering, and a few global gains.
 */
export class SurfaceTuner {
  private readonly materials = new Set<MeshStandardMaterial>();
  private maxAnisotropy = 1;
  private current: SurfaceSettings | null = null;

  /** A new model: start over, collect its materials and apply the gains (LR-315). */
  modelReady(root: Object3D, maxAnisotropy: number, settings: Readonly<SurfaceSettings>): void {
    this.maxAnisotropy = Math.max(1, maxAnisotropy);
    this.materials.clear();
    this.collect(root);
    this.apply(settings);
  }

  /** New materials were put on a part or a subtree; earlier ones stay listed (LR-331). */
  materialMounted(target: Object3D): void {
    this.collect(target);
    if (this.current) this.apply(this.current);
  }

  /**
   * A material's raw values were written in place. They become its new baseline, except the
   * environment gain, which keeps the one it had (LR-332).
   */
  materialRewritten(material: Material): void {
    if (!isStandard(material)) return;
    const previous = readBaseline(material);
    const next = measureBaseline(material);
    if (previous) next.envMapIntensity = previous.envMapIntensity;
    material.userData[BASELINE] = next;
    this.upgradeTextures(material);
    this.materials.add(material);
    if (this.current) this.applyTo(material, this.current);
  }

  /**
   * Textures were put on a listed material. Its numbers are untouched, so the baseline stays as
   * it is and only filtering is brought up to date.
   */
  texturesChanged(material: Material): void {
    if (!this.materials.has(material as MeshStandardMaterial)) return;
    this.upgradeTextures(material);
    if (this.current) this.applyTo(material as MeshStandardMaterial, this.current);
  }

  materialReleased(material: Material): void {
    this.materials.delete(material as MeshStandardMaterial);
  }

  /** Drops every reference; the materials themselves are not freed here (LR-335). */
  clear(): void {
    this.materials.clear();
  }

  /** Applies the gains to every listed material. Repeating it changes nothing (LR-330). */
  apply(settings: Readonly<SurfaceSettings>): void {
    this.current = { ...settings };
    for (const material of this.materials) this.applyTo(material, settings);
  }

  stats(): SurfaceStats {
    const textures = new Set<Texture>();
    for (const material of this.materials) for (const texture of texturesOf(material)) textures.add(texture);
    return { materials: this.materials.size, textures: textures.size, maxAnisotropy: this.maxAnisotropy };
  }

  has(material: Material): boolean {
    return this.materials.has(material as MeshStandardMaterial);
  }

  private collect(root: Object3D): void {
    root.traverse((object) => {
      const mesh = object as Mesh;
      if (!mesh.isMesh) return;
      // Loaders leave these off; without them nothing casts a shadow (LR-317).
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      if (Array.isArray(mesh.material)) mesh.material = mesh.material.map((material) => this.adopt(material));
      else if (mesh.material) mesh.material = this.adopt(mesh.material);
    });
  }

  private adopt(material: Material): Material {
    let standard: MeshStandardMaterial;
    if (isStandard(material)) {
      standard = material;
    } else {
      standard = toStandard(material);
      material.dispose();
    }
    // One entry per material, however many parts share it (LR-319).
    if (!this.materials.has(standard)) {
      if (!readBaseline(standard)) standard.userData[BASELINE] = measureBaseline(standard);
      this.upgradeTextures(standard);
      this.materials.add(standard);
    }
    return standard;
  }

  private upgradeTextures(material: Material): void {
    for (const texture of texturesOf(material)) {
      if (texture.minFilter === LinearFilter || texture.minFilter === NearestFilter) {
        texture.minFilter = LinearMipmapLinearFilter;
        texture.generateMipmaps = true;
        texture.needsUpdate = true;
      }
      texture.magFilter = LinearFilter;
    }
  }

  private applyTo(material: MeshStandardMaterial, settings: Readonly<SurfaceSettings>): void {
    const baseline = readBaseline(material);
    if (!baseline) return;
    material.envMapIntensity = baseline.envMapIntensity * settings.envGain;
    material.roughness = clampUnit(baseline.roughness + settings.roughnessBias);
    if (material.normalScale) {
      material.normalScale.set(baseline.normalScaleX * settings.normalGain, baseline.normalScaleY * settings.normalGain);
    }
    if (isPhysical(material) && baseline.sheen > 0) material.sheen = clampUnit(baseline.sheen * settings.sheenGain);
    const anisotropy = settings.anisotropicFiltering ? this.maxAnisotropy : 1;
    for (const texture of texturesOf(material)) {
      if (texture.anisotropy !== anisotropy) {
        texture.anisotropy = anisotropy;
        texture.needsUpdate = true;
      }
    }
  }
}
