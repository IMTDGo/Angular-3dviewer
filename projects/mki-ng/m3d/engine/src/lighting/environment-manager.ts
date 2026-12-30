import {
  ClampToEdgeWrapping,
  Color,
  DataTexture,
  EquirectangularReflectionMapping,
  HalfFloatType,
  LinearFilter,
  LinearSRGBColorSpace,
  PMREMGenerator,
  RGBAFormat,
  type Scene,
  type WebGLRenderer,
  type WebGLRenderTarget,
} from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import {
  isProcedural,
  type EnvironmentImage,
  type EnvironmentPreset,
  type EnvironmentSource,
  type EnvSettings,
  type StudioSettings,
} from './render-settings';
import { ROOM_BAKE_SIGMA, STUDIO_BAKE_SIGMA, buildStudioScene, disposeStudioScene } from './studio-environment';

const DEG = Math.PI / 180;

/** Pixels of a decoded Radiance image. */
export interface HdrImageData {
  width: number;
  height: number;
  data: Uint16Array | Float32Array;
}

/** Turns the bytes of a Radiance `.hdr` file into half-float pixels. */
export type HdrDecoder = (buffer: ArrayBuffer) => HdrImageData | Promise<HdrImageData>;

/** Decodes with the Radiance loader of three.js, fetched only when an image is first needed. */
export const decodeHdr: HdrDecoder = async (buffer) => {
  const { RGBELoader } = await import('three/addons/loaders/RGBELoader.js');
  const parsed = new RGBELoader().setDataType(HalfFloatType).parse(buffer) as unknown as HdrImageData;
  return { width: parsed.width, height: parsed.height, data: parsed.data };
};

/** A linear, half-float equirectangular texture from decoded pixels (LR-20, LR-155). */
export function createEquirectTexture(image: HdrImageData): DataTexture {
  const texture = new DataTexture(image.data, image.width, image.height, RGBAFormat, HalfFloatType);
  texture.colorSpace = LinearSRGBColorSpace;
  texture.mapping = EquirectangularReflectionMapping;
  texture.wrapS = ClampToEdgeWrapping;
  texture.wrapT = ClampToEdgeWrapping;
  texture.magFilter = LinearFilter;
  texture.minFilter = LinearFilter;
  texture.generateMipmaps = false;
  texture.flipY = true;
  texture.needsUpdate = true;
  return texture;
}

export interface EnvironmentManagerOptions {
  /** Asked for the image of a preset that carries none. */
  source?: EnvironmentSource | null;
  fetch?: typeof fetch;
  decode?: HdrDecoder;
  /** Called when `loading` changes. */
  onLoadingChange?: (loading: boolean) => void;
}

export interface EnvironmentApplyOptions {
  /** Runs right before the new map goes on the scene, only when this request is still the latest. */
  beforeMount?: () => void;
}

export type EnvironmentApplyResult =
  /** The environment is on the scene. */
  | { applied: true }
  /** A newer request took over; nothing changed (LR-164). */
  | { applied: false; reason: 'superseded' }
  | { applied: false; reason: 'failed'; error: unknown };

/**
 * Builds or loads environment maps and puts them on the scene, with background, strength and
 * rotation. Loaded images are cached; the filtered map is made anew on every apply.
 */
export class EnvironmentManager {
  /** How often a map was baked or filtered; for tests and diagnostics. */
  builds = 0;
  /** How many image downloads or reads were started. */
  fetches = 0;

  private readonly source: EnvironmentSource | null;
  private readonly fetchFn: typeof fetch | undefined;
  private readonly decode: HdrDecoder;
  private readonly onLoadingChange: ((loading: boolean) => void) | undefined;
  private readonly cache = new Map<string, DataTexture>();
  private readonly inFlight = new Map<string, Promise<DataTexture>>();
  /** Cache key of a preset whose address came from the environment source. */
  private readonly aliases = new Map<string, string>();
  private readonly solid = new Color();
  private renderer: WebGLRenderer | null = null;
  private scene: Scene | null = null;
  private pmrem: PMREMGenerator | null = null;
  private currentTarget: WebGLRenderTarget | null = null;
  private backgroundTexture: DataTexture | null = null;
  private live: EnvSettings | null = null;
  private last: { preset: Readonly<EnvironmentPreset>; studio: StudioSettings } | null = null;
  private sequence = 0;
  private loadingState = false;
  private generation = 0;

  constructor(options: EnvironmentManagerOptions = {}) {
    this.source = options.source ?? null;
    this.fetchFn = options.fetch;
    this.decode = options.decode ?? decodeHdr;
    this.onLoadingChange = options.onLoadingChange;
  }

  init(renderer: WebGLRenderer, scene: Scene): void {
    this.renderer = renderer;
    this.scene = scene;
    this.generation++;
  }

  /** True while an image is downloaded and decoded; never for a cached one (LR-162). */
  get loading(): boolean {
    return this.loadingState;
  }

  /** The filtered map on the scene. */
  get environmentTarget(): WebGLRenderTarget | null {
    return this.currentTarget;
  }

  get cachedKeys(): string[] {
    return [...this.cache.keys()];
  }

  /** Whether a preset can be used: generated ones always, images when one can be found for them. */
  canResolve(preset: Readonly<EnvironmentPreset>): boolean {
    return isProcedural(preset) || preset.source != null || this.source !== null;
  }

  /** Whether applying this preset needs no download. */
  isReady(preset: Readonly<EnvironmentPreset>): boolean {
    return isProcedural(preset) || this.cachedImage(preset) !== null;
  }

  /**
   * Makes the environment of a preset and puts it on the scene. Generated environments and
   * cached images finish before this returns; a download finishes later. Either way the promise
   * reports whether this request took effect (LR-164).
   */
  apply(
    preset: Readonly<EnvironmentPreset>,
    studio: Readonly<StudioSettings>,
    options: EnvironmentApplyOptions = {},
  ): Promise<EnvironmentApplyResult> {
    const renderer = this.renderer;
    const scene = this.scene;
    const sequence = ++this.sequence;
    if (!renderer || !scene) return Promise.resolve({ applied: false, reason: 'superseded' });

    if (isProcedural(preset)) {
      this.setLoading(false);
      options.beforeMount?.();
      this.mount(this.bake(renderer, preset, studio), null, preset, studio);
      return Promise.resolve({ applied: true });
    }

    const cached = this.cachedImage(preset);
    if (cached) {
      this.setLoading(false);
      options.beforeMount?.();
      this.mount(this.filter(renderer, cached), cached, preset, studio);
      return Promise.resolve({ applied: true });
    }

    this.setLoading(true);
    const generation = this.generation;
    return this.load(preset).then(
      (texture): EnvironmentApplyResult => {
        // A newer request, or a disposed manager, leaves the scene alone (LR-163, LR-374).
        if (sequence !== this.sequence || generation !== this.generation || !this.renderer || !this.scene) {
          return { applied: false, reason: 'superseded' };
        }
        this.setLoading(false);
        options.beforeMount?.();
        this.mount(this.filter(this.renderer, texture), texture, preset, studio);
        return { applied: true };
      },
      (error: unknown): EnvironmentApplyResult => {
        if (sequence !== this.sequence || generation !== this.generation) return { applied: false, reason: 'superseded' };
        // The scene keeps the environment and background it had (LR-167).
        this.setLoading(false);
        return { applied: false, reason: 'failed', error };
      },
    );
  }

  /** Strength, rotation and background. Cheap enough to follow a dragged control (LR-173). */
  updateLive(env: Readonly<EnvSettings>): void {
    this.live = { ...env };
    const scene = this.scene;
    if (!scene) return;
    scene.environmentIntensity = env.strength;
    const yaw = env.yawDeg * DEG;
    scene.environmentRotation.set(0, yaw, 0);
    scene.backgroundRotation.set(0, yaw, 0);
    if (env.asBackground && this.backgroundTexture) {
      scene.background = this.backgroundTexture;
      scene.backgroundBlurriness = env.backgroundSoftness;
      scene.backgroundIntensity = env.backgroundLevel;
    } else {
      // One color object for the lifetime of the manager (LR-174).
      scene.background = this.solid.set(env.solidColor);
      scene.backgroundBlurriness = 0;
      scene.backgroundIntensity = 1;
    }
  }

  /** Makes the current map again, after the graphics context came back (LR-357). */
  regenerate(): void {
    const renderer = this.renderer;
    if (!renderer || !this.last) return;
    // Everything on the old context is gone; start from a fresh generator.
    this.pmrem?.dispose();
    this.pmrem = null;
    const { preset, studio } = this.last;
    const image = isProcedural(preset) ? null : this.cachedImage(preset);
    if (image) image.needsUpdate = true;
    const target = image ? this.filter(renderer, image) : this.bake(renderer, preset, studio);
    this.mount(target, image, preset, studio);
  }

  dispose(): void {
    // Loads still under way must not touch the scene when they finish (LR-369).
    this.sequence++;
    this.generation++;
    const scene = this.scene;
    if (scene) {
      scene.environment = null;
      scene.background = null;
    }
    this.currentTarget?.dispose();
    this.currentTarget = null;
    this.backgroundTexture = null;
    for (const texture of this.cache.values()) texture.dispose();
    this.cache.clear();
    this.aliases.clear();
    this.inFlight.clear();
    this.pmrem?.dispose();
    this.pmrem = null;
    this.last = null;
    this.live = null;
    this.renderer = null;
    this.scene = null;
    this.setLoading(false);
  }

  private setLoading(loading: boolean): void {
    if (this.loadingState === loading) return;
    this.loadingState = loading;
    this.onLoadingChange?.(loading);
  }

  private generator(renderer: WebGLRenderer): PMREMGenerator {
    if (!this.pmrem) {
      this.pmrem = new PMREMGenerator(renderer);
      this.pmrem.compileEquirectangularShader();
    }
    return this.pmrem;
  }

  private bake(renderer: WebGLRenderer, preset: Readonly<EnvironmentPreset>, studio: Readonly<StudioSettings>): WebGLRenderTarget {
    this.builds++;
    if (preset.generator === 'room') {
      const room = new RoomEnvironment();
      try {
        return this.generator(renderer).fromScene(room, ROOM_BAKE_SIGMA);
      } finally {
        room.dispose();
      }
    }
    const scene = buildStudioScene(studio);
    try {
      return this.generator(renderer).fromScene(scene, STUDIO_BAKE_SIGMA);
    } finally {
      disposeStudioScene(scene);
    }
  }

  private filter(renderer: WebGLRenderer, image: DataTexture): WebGLRenderTarget {
    this.builds++;
    return this.generator(renderer).fromEquirectangular(image);
  }

  private mount(
    target: WebGLRenderTarget,
    background: DataTexture | null,
    preset: Readonly<EnvironmentPreset>,
    studio: Readonly<StudioSettings>,
  ): void {
    const scene = this.scene;
    if (!scene) {
      target.dispose();
      return;
    }
    const previous = this.currentTarget;
    // New map first, then the old one goes; never a frame without environment light (LR-165).
    scene.environment = target.texture;
    this.currentTarget = target;
    // The background image belongs to the cache and is not freed here (LR-166).
    this.backgroundTexture = background;
    this.last = { preset, studio: JSON.parse(JSON.stringify(studio)) as StudioSettings };
    if (previous && previous !== target) previous.dispose();
    if (this.live) this.updateLive(this.live);
  }

  private cachedImage(preset: Readonly<EnvironmentPreset>): DataTexture | null {
    const key = typeof preset.source === 'string' ? preset.source : (this.aliases.get(preset.key) ?? preset.key);
    return this.cache.get(key) ?? null;
  }

  /** Downloads or reads, decodes and caches the image of a preset (LR-158). */
  private async load(preset: Readonly<EnvironmentPreset>): Promise<DataTexture> {
    const image: EnvironmentImage | null | undefined = preset.source ?? (await this.source?.(preset.key, preset));
    if (image == null) throw new Error(`No image is available for the environment "${preset.key}".`);
    // An address is its own cache key; anything else is cached under the preset.
    const key = typeof image === 'string' ? image : preset.key;
    if (key !== preset.key) this.aliases.set(preset.key, key);
    const cached = this.cache.get(key);
    if (cached) return cached;
    const pending = this.inFlight.get(key);
    if (pending) return pending;

    const generation = this.generation;
    const job = this.read(image).then(async (buffer) => {
      const texture = createEquirectTexture(await this.decode(buffer));
      if (generation !== this.generation) {
        // Finished after the manager was disposed: discard (LR-374).
        texture.dispose();
        throw new Error('The environment manager was disposed.');
      }
      this.cache.set(key, texture);
      return texture;
    });
    this.inFlight.set(key, job);
    const forget = (): void => {
      if (this.inFlight.get(key) === job) this.inFlight.delete(key);
    };
    job.then(forget, forget);
    return job;
  }

  private async read(image: EnvironmentImage): Promise<ArrayBuffer> {
    this.fetches++;
    if (typeof image !== 'string') return image instanceof ArrayBuffer ? image : image.arrayBuffer();
    const response = await (this.fetchFn ? this.fetchFn(image) : globalThis.fetch(image));
    if (!response.ok) throw new Error(`The environment image could not be loaded (HTTP ${response.status}).`);
    return response.arrayBuffer();
  }
}
