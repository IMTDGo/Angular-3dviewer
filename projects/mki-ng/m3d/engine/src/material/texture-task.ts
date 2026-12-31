import { RepeatWrapping, type Material, type MeshPhysicalMaterial, type Texture } from 'three';
import { applyUvToTexture, type UvSettings } from '@mki-ng/m3d/data';
import { createGrayscaleTexture, type GrayscaleTextureOptions } from './grayscale-texture';
import { BASE_TEXTURE_SLOTS, updateTransparency, type BaseTextureSlot, type TextureTask } from './material-build';
import { TEXTURE_SOURCE_FIELD, type TextureCache } from './texture-cache';

type SlotHolder = Record<BaseTextureSlot, Texture | null | undefined>;

/** Applies a layer's UV settings to a texture. A missing or broken rotation counts as 0 (MA-109). */
export function applyLayerUv(uv: Partial<UvSettings>, texture: Texture): void {
  const finite = (value: unknown, fallback: number): number =>
    typeof value === 'number' && Number.isFinite(value) ? value : fallback;
  applyUvToTexture(
    {
      offsetX: finite(uv.offsetX, 0),
      offsetY: finite(uv.offsetY, 0),
      repeatX: finite(uv.repeatX, 1),
      repeatY: finite(uv.repeatY, 1),
      rotation: finite(uv.rotation, 0),
    },
    texture,
  );
}

/**
 * The texture one material uses for one task: a copy of the shared texture with its own color
 * space and UV transform, converted to grayscale when the task asks for it (MA-102). The result
 * carries the cache key, so whoever frees it can give the cache use back.
 *
 * When the conversion cannot read the image, the unconverted copy is what comes back (MA-414).
 */
export function createTaskTexture(
  shared: Texture,
  key: string,
  task: TextureTask,
  options: GrayscaleTextureOptions = {},
): Texture {
  const texture = shared.clone();
  texture.userData[TEXTURE_SOURCE_FIELD] = key;
  texture.needsUpdate = true;
  texture.colorSpace = task.colorSpace;
  texture.wrapS = texture.wrapT = RepeatWrapping;
  if (task.uv) applyLayerUv(task.uv, texture);
  if (!task.postProcess) return texture;
  const derived = createGrayscaleTexture(texture, task.postProcess, options);
  // The copy was only the input of the conversion.
  if (derived !== texture) texture.dispose();
  return derived;
}

/**
 * Puts a texture into the slot its task names. A slot that goes from empty to filled needs a new
 * shader, and an alpha or transmission texture changes the transparency flags (MA-195).
 */
export function mountTaskTexture(material: MeshPhysicalMaterial, task: TextureTask, texture: Texture): void {
  (material as unknown as SlotHolder)[task.slot] = texture;
  material.needsUpdate = true;
  if (task.slot === 'alphaMap' || task.slot === 'transmissionMap') updateTransparency(material);
}

/** Every texture the engine put on a material (MA-397). */
export function listEngineTextures(material: Material): Texture[] {
  const slots = material as unknown as SlotHolder;
  const textures = new Set<Texture>();
  for (const slot of BASE_TEXTURE_SLOTS) {
    const texture = slots[slot];
    if (texture && texture.isTexture) textures.add(texture);
  }
  return [...textures];
}

/**
 * Gives one texture back. A texture from the cache counts one use less there, and the copy
 * itself is freed too, or its share of the GPU texture would stay until the renderer goes (MA-396).
 */
export function returnTexture(texture: Texture, cache: TextureCache): void {
  const key: unknown = texture.userData[TEXTURE_SOURCE_FIELD];
  if (typeof key === 'string') cache.release(key);
  texture.dispose();
}

/** Frees a material made from a record together with the textures the engine put on it (MA-394). */
export function releaseBuiltMaterial(material: Material, cache: TextureCache): void {
  const slots = material as unknown as SlotHolder;
  for (const texture of listEngineTextures(material)) returnTexture(texture, cache);
  for (const slot of BASE_TEXTURE_SLOTS) {
    if (slots[slot]) slots[slot] = null;
  }
  material.dispose();
}

export interface TextureTaskFailure {
  task: TextureTask;
  error: unknown;
}

/**
 * Loads every texture of a freshly built material at once and waits for all of them. This is the
 * way to finish a material where nothing is interactive, for example before an export; a scene
 * that must stay responsive queues the same tasks instead (MA-37). A texture that fails leaves
 * its slot empty and is reported in the result.
 */
export async function loadMaterialTextures(
  material: MeshPhysicalMaterial,
  tasks: readonly TextureTask[],
  cache: TextureCache,
  options: GrayscaleTextureOptions = {},
): Promise<TextureTaskFailure[]> {
  const failures: TextureTaskFailure[] = [];
  await Promise.all(
    tasks.map(async (task) => {
      const key = cache.keyOf(task.ref);
      try {
        if (key === null) throw new Error('Not a texture reference.');
        const shared = await cache.acquire(task.ref);
        try {
          mountTaskTexture(material, task, createTaskTexture(shared, key, task, options));
        } catch (error) {
          cache.release(key);
          throw error;
        }
      } catch (error) {
        failures.push({ task, error });
      }
    }),
  );
  return failures;
}
