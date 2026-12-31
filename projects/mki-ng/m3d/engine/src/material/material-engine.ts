import { Matrix4, type Material, type Mesh, type MeshPhysicalMaterial, type Object3D, type Texture } from 'three';
import type { MaterialRecord, PartAssignment, PartKeyResolver } from '@mki-ng/m3d/data';
import type { MaterialEngineHooks, MaterialViewLink } from '../viewer/collaborators';
import { assignPartKeys, collectParts, getPartKey, prepareInitialMaterial } from '../viewer/model-prepare';
import { buildMaterial, listTextureTasks, usedLayers, type BaseTextureSlot, type TextureTask } from './material-build';
import {
  DEFAULT_MATERIAL_ENGINE_CONFIG,
  consoleDiagnostics,
  type DiagnosticSink,
  type MaterialDiagnostic,
  type MaterialEngineConfig,
} from './material-config';
import { ValueStore, type ReadableValue } from './observable-value';
import { ensureAxisTangents, hasGeneratedTangents, restoreTangents, usesAnisotropy } from './tangents';
import {
  TEXTURE_SOURCE_FIELD,
  TextureCache,
  describeTextureRef,
  type EngineTextureRef,
  type TextureSource,
} from './texture-cache';
import { createTaskTexture, mountTaskTexture, releaseBuiltMaterial, returnTexture } from './texture-task';

/** Whether materials are still on their way, and how far the textures are. */
export interface MaterialLoadingState {
  /** True while assignments are fetched, parts are being given materials, or textures are loading. */
  loading: boolean;
  /** Whole percent of the textures that are done, or `null` when none are expected. */
  progress: number | null;
  /** Textures that arrived or failed. */
  settled: number;
  /** Textures expected. */
  total: number;
}

/** One texture that could not be loaded. The part shows without it. */
export interface TextureFailure {
  partKey: string;
  /** Index of the layer; 0 is the base layer. */
  layerIndex: number;
  slot: BaseTextureSlot;
  /** Which texture it was. */
  source: string;
  reason: string;
}

/** What became of a batch of records. */
export interface ApplyRecordsResult {
  /** Parts whose record was stored and scheduled. */
  applied: string[];
  /** Parts that are not in the model, or records without a part key. */
  skipped: string[];
  /** Parts whose material could not be built. */
  failed: string[];
}

export interface LoadAssignmentsOptions {
  /**
   * When the batch was requested, as a millisecond timestamp. Snapshots written here after that
   * moment win over the batch.
   */
  requestedAt?: number;
}

export interface MaterialEngineOptions {
  config?: Partial<MaterialEngineConfig>;
  /** Resolves texture references that carry a key. */
  textureSource?: TextureSource | null;
  /** Gives a texture reference a cache key of the host's choosing. */
  textureKey?: (ref: EngineTextureRef) => string | null | undefined;
  /** Finds the part key of an assignment that has none, from whatever else identifies its part. */
  resolvePartKey?: (assignment: unknown) => string | null | undefined;
  /** Decides part keys for models that did not come through the viewer. */
  partKeyResolver?: PartKeyResolver;
  /** Receives every skipped, dropped or degraded step. Defaults to the console. */
  log?: DiagnosticSink;
  /** Downloads a URL. Replaces the built-in loader, for example in tests. */
  loadUrl?: (url: string, crossOrigin: string) => Promise<Texture>;
  /** Waits for the next animation frame. */
  requestFrame?: (callback: () => void) => void;
  /** Millisecond clock. */
  now?: () => number;
  /** Makes the canvas grayscale conversion draws on. */
  createCanvas?: (width: number, height: number) => HTMLCanvasElement;
}

interface PartEntry {
  key: string;
  mesh: Mesh;
  /** What the part showed when the model was registered. It is never changed or freed here. */
  initial: Material | Material[];
  /** The material made from the part's record, or `null` while the part shows its initial one. */
  current: MeshPhysicalMaterial | null;
}

interface TextureJob {
  partKey: string;
  material: MeshPhysicalMaterial;
  task: TextureTask;
  key: string;
  /** True while the job owns one use of the cached texture. */
  held: boolean;
}

const IDLE: MaterialLoadingState = Object.freeze({ loading: false, progress: null, settled: 0, total: 0 });

const sameLoading = (a: MaterialLoadingState, b: MaterialLoadingState): boolean =>
  a.loading === b.loading && a.progress === b.progress && a.settled === b.settled && a.total === b.total;

const isKey = (value: unknown): value is string => typeof value === 'string' && value.length > 0;

function defaultRequestFrame(callback: () => void): void {
  if (typeof requestAnimationFrame === 'function') requestAnimationFrame(() => callback());
  else setTimeout(callback, 16);
}

/** A failure in words. Hosts may reject with anything, so only errors and strings are quoted. */
function reasonOf(error: unknown): string {
  if (error instanceof Error && error.message !== '') return error.message;
  return typeof error === 'string' && error !== '' ? error : 'Unknown error.';
}

/** Millisecond time of an assignment: the modified time, else the created time; unreadable is oldest. */
function timestampOf(assignment: PartAssignment): number {
  const raw: unknown = assignment.updatedAt ?? assignment.createdAt;
  const time = typeof raw === 'number' ? raw : typeof raw === 'string' ? Date.parse(raw) : Number.NaN;
  return Number.isFinite(time) ? time : Number.NEGATIVE_INFINITY;
}

/**
 * Turns material records into three.js materials on the parts of a model.
 *
 * The engine outlives the 3D view: its snapshot table, one record per part, stays when the view
 * goes away and is applied again when a model is registered (MA-01). The table is the only source
 * of material data; nothing is ever read back from a three.js material (MA-421). The engine never
 * saves anything and never draws (MA-05, MA-388).
 */
export class MaterialEngine implements MaterialEngineHooks {
  readonly config: Readonly<MaterialEngineConfig>;
  /** Shared textures and their use counts. */
  readonly cache: TextureCache;
  /** Whether materials are still loading, and the texture progress. */
  readonly loadingState: ReadableValue<MaterialLoadingState>;
  /** Every snapshot, in table order. A new array on each change. */
  readonly snapshots: ReadableValue<readonly PartAssignment[]>;
  /** Textures that could not be loaded for the materials now shown (MA-427). */
  readonly failedTextures: ReadableValue<readonly TextureFailure[]>;

  private readonly loadingStore = new ValueStore<MaterialLoadingState>(IDLE, sameLoading);
  private readonly snapshotStore = new ValueStore<readonly PartAssignment[]>([]);
  private readonly failureStore = new ValueStore<readonly TextureFailure[]>([]);
  private readonly appearanceListeners = new Set<() => void>();
  private readonly log: DiagnosticSink;
  private readonly requestFrame: (callback: () => void) => void;
  private readonly now: () => number;
  private readonly options: MaterialEngineOptions;

  private parts = new Map<string, PartEntry>();
  private root: Object3D | null = null;
  private unitCm = 1;
  private table = new Map<string, PartAssignment>();
  /** When each part's snapshot was last written here, in milliseconds. */
  private localWrites = new Map<string, number>();
  private view: MaterialViewLink | null = null;

  /** Goes up whenever the scene is unloaded; work started before that is void (MA-201). */
  private generation = 0;
  private waiting: TextureJob[] = [];
  private running = 0;
  private total = 0;
  private settled = 0;
  private externalLoads = 0;
  private rounds = 0;
  private idleWaiters: (() => void)[] = [];

  constructor(options: MaterialEngineOptions = {}) {
    this.options = options;
    this.config = Object.freeze({ ...DEFAULT_MATERIAL_ENGINE_CONFIG, ...options.config });
    this.log = options.log ?? consoleDiagnostics;
    this.requestFrame = options.requestFrame ?? defaultRequestFrame;
    this.now = options.now ?? Date.now;
    this.cache = new TextureCache({
      source: options.textureSource ?? null,
      crossOrigin: this.config.textureCrossOrigin,
      maxAnisotropy: this.config.maxTextureAnisotropy,
      textureKey: options.textureKey,
      loadUrl: options.loadUrl,
      log: this.log,
    });
    this.loadingState = this.loadingStore;
    this.snapshots = this.snapshotStore;
    this.failedTextures = this.failureStore;
  }

  // ---------------------------------------------------------------------------------------------
  // The view

  /** The 3D view exists: where material changes are reported from now on. */
  attachView(link: MaterialViewLink): void {
    this.view = link;
  }

  detachView(): void {
    this.view = null;
  }

  /** The renderer's maximum anisotropy, given once after the renderer is created (MA-99). */
  setMaxAnisotropy(value: number): void {
    this.cache.setMaxAnisotropy(value);
  }

  /** Calls `listener` whenever the look of a part changed and shadows must be drawn again. */
  onAppearanceChanged(listener: () => void): () => void {
    this.appearanceListeners.add(listener);
    return () => void this.appearanceListeners.delete(listener);
  }

  // ---------------------------------------------------------------------------------------------
  // Model

  /**
   * Lists every mesh of a model as a part and remembers the material it shows now. A snapshot
   * table that is not empty is applied right away, a few parts per frame (MA-27).
   */
  registerModel(root: Object3D, info: { unitCm?: number | null } = {}): void {
    // A model that was never unloaded must not keep its materials.
    if (this.root) this.sceneWillUnload();
    this.root = root;
    this.unitCm = info.unitCm !== undefined && info.unitCm !== null && info.unitCm > 0 ? info.unitCm : 1;

    const meshes = collectParts(root);
    meshes.forEach((mesh, index) => {
      if (mesh.name.trim() === '') mesh.name = `${this.config.unnamedPartPrefix}${index + 1}`;
    });
    // Keys decided by the viewer are taken as they are; otherwise the same rule decides them.
    if (!meshes.every((mesh) => getPartKey(mesh) !== null)) assignPartKeys(meshes, this.options.partKeyResolver);

    const parts = new Map<string, PartEntry>();
    for (const mesh of meshes) {
      const original = mesh.material as Material | Material[] | null | undefined;
      const missing = original === null || original === undefined || (Array.isArray(original) && original.length === 0);
      // Scene lighting only works on standard materials, so anything else is converted first.
      prepareInitialMaterial(mesh, true);
      if (missing) mesh.castShadow = true;
      const key = getPartKey(mesh) as string;
      parts.set(key, { key, mesh, initial: mesh.material, current: null });
    }
    this.parts = parts;
    if (this.table.size > 0) void this.runRound([...this.table.values()]);
  }

  /**
   * The model is about to leave the scene. Materials made from records are freed and every part
   * gets back the material it came with, which is released with the model. Queued work is
   * dropped. Snapshots stay (MA-401).
   */
  sceneWillUnload(): void {
    const geometries = new Set<Mesh['geometry']>();
    for (const entry of this.parts.values()) {
      if (entry.mesh.geometry) geometries.add(entry.mesh.geometry);
      const material = entry.current;
      if (!material) continue;
      entry.current = null;
      entry.mesh.material = entry.initial;
      this.releaseMaterial(material);
    }
    for (const geometry of geometries) restoreTangents(geometry);
    this.parts = new Map();
    this.root = null;
    for (const job of this.waiting) this.dropJob(job);
    this.waiting = [];
    this.running = 0;
    this.generation += 1;
    this.total = 0;
    this.settled = 0;
    this.rounds = 0;
    this.failureStore.set([]);
    this.publishLoading();
  }

  /** Forgets everything: the scene as in `sceneWillUnload`, and every snapshot (MA-403). */
  clearAll(): void {
    this.sceneWillUnload();
    this.table = new Map();
    this.localWrites.clear();
    this.publishSnapshots();
  }

  /**
   * Hands a texture back when the viewer releases a model. Returns true when the texture was
   * the engine's, false when the viewer should free it itself.
   */
  releaseTexture(texture: Texture): boolean {
    if (typeof texture.userData[TEXTURE_SOURCE_FIELD] !== 'string') return false;
    returnTexture(texture, this.cache);
    return true;
  }

  // ---------------------------------------------------------------------------------------------
  // Queries: they return `null` instead of throwing (MA-04)

  getPart(partKey: string): Mesh | null {
    return this.parts.get(partKey)?.mesh ?? null;
  }

  partKeys(): string[] {
    return [...this.parts.keys()];
  }

  getSnapshot(partKey: string): PartAssignment | null {
    return this.table.get(partKey) ?? null;
  }

  isLoading(): boolean {
    return this.externalLoads > 0 || this.rounds > 0 || this.settled < this.total;
  }

  /** Resolves when nothing is loading any more. */
  whenIdle(): Promise<void> {
    if (!this.isLoading()) return Promise.resolve();
    return new Promise((resolve) => this.idleWaiters.push(resolve));
  }

  // ---------------------------------------------------------------------------------------------
  // Snapshots

  /**
   * Stores one snapshot. The scene is not touched: showing it is a separate step (MA-218).
   * A snapshot must never be changed afterwards; replace it with a new object (MA-422).
   */
  writeSnapshot(assignment: PartAssignment): boolean {
    return this.writeSnapshots([assignment]).length === 1;
  }

  /** Stores several snapshots at one moment. Returns the part keys that were written (MA-219). */
  writeSnapshots(assignments: readonly PartAssignment[]): string[] {
    const written: string[] = [];
    const time = this.now();
    for (const assignment of assignments) {
      if (!isKey(assignment?.partKey)) {
        this.report({ level: 'warn', code: 'snapshot-without-part-key', message: 'A snapshot without a part key was not stored' });
        continue;
      }
      this.table.set(assignment.partKey, assignment);
      this.localWrites.set(assignment.partKey, time);
      written.push(assignment.partKey);
    }
    if (written.length > 0) this.publishSnapshots();
    return written;
  }

  /**
   * Replaces the snapshot table with a batch of assignments, as loaded from storage. Parts that
   * are not in the batch lose their snapshot and go back to their initial material. With a
   * request time, snapshots written here after it are kept (MA-222, MA-223).
   */
  loadAssignments(data: readonly unknown[] | null | undefined, options: LoadAssignmentsOptions = {}): void {
    const incoming = this.arrange(data ?? []);
    const previous = this.table;
    const next = new Map<string, PartAssignment>();
    if (options.requestedAt !== undefined) {
      for (const [key, snapshot] of previous) {
        const written = this.localWrites.get(key);
        if (written !== undefined && written > options.requestedAt) next.set(key, snapshot);
      }
    }
    for (const [key, snapshot] of incoming) {
      if (!next.has(key)) next.set(key, snapshot);
    }
    for (const key of [...this.localWrites.keys()]) {
      if (next.get(key) !== previous.get(key)) this.localWrites.delete(key);
    }
    this.table = next;
    this.publishSnapshots();

    // Without a model the table waits for one (MA-228).
    if (this.parts.size === 0) return;
    for (const key of previous.keys()) {
      if (!next.has(key)) this.revert(key);
    }
    const changed = [...next.values()].filter((snapshot) => previous.get(snapshot.partKey) !== snapshot);
    if (changed.length > 0) void this.runRound(changed);
  }

  /**
   * Stores a batch of records and shows them, a few parts per frame. Everything is stored before
   * the first frame, so the table is complete even if the scene goes away halfway (MA-242).
   */
  async applyRecords(assignments: readonly PartAssignment[]): Promise<ApplyRecordsResult> {
    const result: ApplyRecordsResult = { applied: [], skipped: [], failed: [] };
    const accepted: PartAssignment[] = [];
    for (const assignment of assignments) {
      const key: unknown = assignment?.partKey;
      if (this.config.readOnly || !isKey(key) || !this.parts.has(key)) {
        if (isKey(key)) result.skipped.push(key);
        continue;
      }
      accepted.push(assignment);
    }
    // A part named twice is shown once, with the record that was stored last.
    result.applied = [...new Set(this.writeSnapshots(accepted))];
    result.failed = await this.runRound(result.applied.map((key) => this.table.get(key) as PartAssignment));
    return result;
  }

  /** Shows the stored snapshots of the given parts, or of every part, again. */
  async applySnapshots(partKeys?: Iterable<string>): Promise<string[]> {
    const keys = partKeys ? [...partKeys] : [...this.table.keys()];
    return this.runRound(keys.flatMap((key) => this.table.get(key) ?? []));
  }

  /**
   * Takes the record off a part: the snapshot is deleted and the part shows its initial material
   * again (MA-30). Returns whether there was one to remove.
   */
  removePartMaterial(partKey: string): boolean {
    if (this.config.readOnly || !this.table.has(partKey)) return false;
    this.table.delete(partKey);
    this.localWrites.delete(partKey);
    this.publishSnapshots();
    this.revert(partKey);
    return true;
  }

  // ---------------------------------------------------------------------------------------------
  // Loading state

  /** Someone started fetching assignments. Pair every call with `externalLoadEnded` (MA-206). */
  externalLoadStarted(): void {
    this.externalLoads += 1;
    this.publishLoading();
  }

  /** The fetch ended: with data, with an error, or cancelled. */
  externalLoadEnded(): void {
    this.externalLoads = Math.max(0, this.externalLoads - 1);
    this.publishLoading();
  }

  // ---------------------------------------------------------------------------------------------
  // Internals: batches

  /** Fills in missing part keys, drops what cannot be used, and keeps the newest record per part. */
  private arrange(data: readonly unknown[]): Map<string, PartAssignment> {
    const groups = new Map<string, PartAssignment[]>();
    for (const raw of data) {
      if (raw === null || typeof raw !== 'object') {
        this.report({ level: 'warn', code: 'assignment-dropped', message: 'An assignment that is not an object was dropped' });
        continue;
      }
      let assignment = raw as PartAssignment;
      if (!isKey(assignment.partKey)) {
        const resolved = this.options.resolvePartKey?.(raw);
        if (!isKey(resolved)) {
          this.report({
            level: 'warn',
            code: 'assignment-without-part-key',
            message: 'An assignment without a part key was dropped',
            source: isKey(assignment.recordId) ? assignment.recordId : undefined,
          });
          continue;
        }
        assignment = { ...assignment, partKey: resolved };
      }
      const group = groups.get(assignment.partKey);
      if (group) group.push(assignment);
      else groups.set(assignment.partKey, [assignment]);
    }

    const arranged = new Map<string, PartAssignment>();
    for (const [key, group] of groups) {
      let chosen = group[0] as PartAssignment;
      // Only a strictly newer record replaces an earlier one.
      for (const candidate of group) {
        if (timestampOf(candidate) > timestampOf(chosen)) chosen = candidate;
      }
      if (group.length > 1) {
        this.report({
          level: 'warn',
          code: 'assignment-duplicates',
          message: `Several records for one part: ${group.map((item) => String(item.recordId)).join(', ')}; using ${String(chosen.recordId)}`,
          partKey: key,
        });
      }
      arranged.set(key, chosen);
    }
    return arranged;
  }

  /**
   * Shows a list of snapshots, a fixed number of parts per animation frame (MA-236). The number
   * of textures is known before the first frame, so progress never runs backwards (MA-209).
   * Returns the parts whose material could not be built.
   */
  private async runRound(items: readonly PartAssignment[]): Promise<string[]> {
    const failed: string[] = [];
    if (items.length === 0 || this.parts.size === 0) return failed;
    // A finished earlier round leaves its counts in place; a new one starts from zero (MA-213).
    if (!this.isLoading()) this.total = this.settled = 0;
    const generation = this.generation;
    const reserved = items.map((item) => this.countTextures(item));
    this.rounds += 1;
    this.total += reserved.reduce((sum, count) => sum + count, 0);
    this.publishLoading();

    let index = 0;
    try {
      while (index < items.length) {
        await new Promise<void>((resolve) => this.requestFrame(resolve));
        if (generation !== this.generation) return failed;
        for (let n = 0; n < this.config.partsPerFrame && index < items.length; n++, index++) {
          const item = items[index] as PartAssignment;
          const count = reserved[index] as number;
          try {
            this.applyOne(item, count);
          } catch (error) {
            // One bad record must not stop the parts after it (MA-238).
            this.release(count);
            if (isKey(item.partKey)) failed.push(item.partKey);
            this.report({
              level: 'error',
              code: 'material-build-failed',
              message: `The material could not be built: ${reasonOf(error)}`,
              partKey: item.partKey,
              error,
            });
          }
        }
      }
    } finally {
      // Counts were reset when the scene was unloaded; there is nothing left to give back then.
      if (generation === this.generation) {
        this.rounds = Math.max(0, this.rounds - 1);
        for (; index < items.length; index++) this.release(reserved[index] as number);
        this.publishLoading();
      }
    }
    return failed;
  }

  private countTextures(item: PartAssignment): number {
    try {
      return listTextureTasks(item.record, { settings: this.config }).length;
    } catch {
      return 0;
    }
  }

  /** Takes reserved textures out of the total again (MA-210). */
  private release(count: number): void {
    this.total = Math.max(this.total - count, this.settled);
  }

  /** Builds the material of one snapshot and puts it on its part. */
  private applyOne(item: PartAssignment, reserved: number): void {
    const key = item.partKey;
    // Replaced while this round waited: whoever replaced it shows the new one (MA-239).
    if (!isKey(key) || this.table.get(key) !== item) {
      this.release(reserved);
      return;
    }
    const entry = this.parts.get(key);
    if (!entry) {
      this.release(reserved);
      this.report({ level: 'warn', code: 'part-not-in-model', message: 'A snapshot names a part the model does not have', partKey: key });
      return;
    }
    const { used, ignored } = usedLayers(item.record, this.config.maxLayers);
    if (used.length === 0) {
      this.release(reserved);
      this.report({ level: 'warn', code: 'record-without-layers', message: 'A record without layers was skipped', partKey: key });
      return;
    }
    if (ignored.length > 0) {
      this.report({
        level: 'warn',
        code: 'layers-over-limit',
        message: `Layers beyond the limit of ${this.config.maxLayers} were ignored: ${ignored.map((layer) => String(layer?.id)).join(', ')}`,
        partKey: key,
      });
    }

    const build = buildMaterial(item.record as MaterialRecord, {
      unitCm: this.unitCm,
      partScale: this.partScale(entry.mesh),
      settings: this.config,
    });
    // The new material takes its uses of cached textures before the old one gives its own back;
    // otherwise a texture both need would be dropped and downloaded again (MA-235).
    const jobs: TextureJob[] = [];
    for (const task of build.tasks) {
      const cacheKey = this.cache.keyOf(task.ref) as string;
      jobs.push({ partKey: key, material: build.material, task, key: cacheKey, held: this.cache.has(cacheKey) && this.cache.retain(cacheKey) });
    }
    this.total += jobs.length - reserved;
    this.setFailures(this.failureStore.value.filter((failure) => failure.partKey !== key));
    this.mount(entry, build.material);
    for (const job of jobs) this.waiting.push(job);
    this.pump();
  }

  /** Scale of a part relative to the model root; 1 when it cannot be told. */
  private partScale(mesh: Mesh): number {
    const root = this.root;
    if (!root) return 1;
    mesh.updateWorldMatrix(true, false);
    const relative = new Matrix4().copy(root.matrixWorld).invert().multiply(mesh.matrixWorld);
    const scale = Math.cbrt(Math.abs(relative.determinant()));
    return Number.isFinite(scale) && scale > 0 ? scale : 1;
  }

  // ---------------------------------------------------------------------------------------------
  // Internals: materials on parts

  /** Puts a record material on a part, or its initial material when `material` is `null` (MA-230). */
  private mount(entry: PartEntry, material: MeshPhysicalMaterial | null): void {
    const previous = entry.current;
    entry.current = material;
    entry.mesh.material = material ?? entry.initial;
    if (material) material.needsUpdate = true;
    this.syncTangents(entry);
    this.view?.surface?.materialMounted(entry.mesh);
    if (previous) this.releaseMaterial(previous);
    this.emitAppearance();
  }

  /** Shows the initial material of a part again and frees the one made from its record. */
  private revert(partKey: string): void {
    const entry = this.parts.get(partKey);
    this.setFailures(this.failureStore.value.filter((failure) => failure.partKey !== partKey));
    if (entry?.current) this.mount(entry, null);
  }

  /**
   * Anisotropy needs per-vertex tangents; everything else is better off without the generated
   * ones, which do not follow the UV layout (MA-164, MA-174).
   */
  private syncTangents(entry: PartEntry): void {
    const geometry = entry.mesh.geometry;
    if (!geometry) return;
    if (entry.current && usesAnisotropy(entry.current)) {
      // A new attribute means the shader has to be built again with tangents (MA-173).
      if (ensureAxisTangents(entry.mesh, this.config.tangentAxis) === 'created') entry.current.needsUpdate = true;
      return;
    }
    if (!hasGeneratedTangents(geometry)) return;
    const sharing = [...this.parts.values()].filter((other) => other.mesh.geometry === geometry);
    if (sharing.some((other) => usesAnisotropy(other.current))) return;
    restoreTangents(geometry);
    for (const other of sharing) {
      const shown = other.mesh.material as Material | Material[];
      for (const item of Array.isArray(shown) ? shown : [shown]) item.needsUpdate = true;
    }
  }

  /** Frees a material made from a record: its textures, its listing with the pipeline, itself (MA-394). */
  private releaseMaterial(material: MeshPhysicalMaterial): void {
    // The pipeline must not keep a material that is gone (MA-381).
    this.view?.surface?.materialReleased(material);
    releaseBuiltMaterial(material, this.cache);
  }

  // ---------------------------------------------------------------------------------------------
  // Internals: textures

  /** Starts waiting texture jobs, never more at a time than the limit (MA-197). */
  private pump(): void {
    while (this.running < this.config.textureConcurrency && this.waiting.length > 0) {
      const job = this.waiting.shift() as TextureJob;
      const generation = this.generation;
      this.running += 1;
      void this.runJob(job, generation).finally(() => {
        // After an unload the counts were reset already (MA-201).
        if (generation !== this.generation) return;
        this.running -= 1;
        this.pump();
      });
    }
  }

  /** A job is void once its material is no longer the one its part shows (MA-202). */
  private isVoid(job: TextureJob): boolean {
    return this.parts.get(job.partKey)?.current !== job.material;
  }

  /** Gives back the cache use of a job that will not put its texture anywhere (MA-400). */
  private dropJob(job: TextureJob): void {
    if (!job.held) return;
    job.held = false;
    this.cache.release(job.key);
  }

  private async runJob(job: TextureJob, generation: number): Promise<void> {
    // Never inside the frame that built the material.
    await null;
    if (generation !== this.generation) return this.dropJob(job);
    if (this.isVoid(job)) {
      this.dropJob(job);
      return this.settle();
    }

    let shared = job.held ? this.cache.peek(job.key) : null;
    if (!shared) {
      try {
        shared = await this.cache.acquire(job.task.ref);
        job.held = true;
      } catch (error) {
        if (generation === this.generation) this.fail(job, error);
        return;
      }
    }
    if (generation !== this.generation) return this.dropJob(job);
    if (this.isVoid(job)) {
      this.dropJob(job);
      return this.settle();
    }

    let texture: Texture;
    try {
      texture = createTaskTexture(shared, job.key, job.task, {
        lumaWeights: this.config.lumaWeights,
        whitePointPercentile: this.config.whitePointPercentile,
        log: (diagnostic) => this.report({ ...diagnostic, partKey: job.partKey }),
        createCanvas: this.options.createCanvas,
      });
    } catch (error) {
      this.dropJob(job);
      return this.fail(job, error);
    }
    // From here the texture on the material carries the job's cache use.
    job.held = false;
    mountTaskTexture(job.material, job.task, texture);
    // The numbers of the material did not change, so its baseline must not be measured again (MA-380).
    this.view?.surface?.texturesChanged(job.material);
    this.settle();
    this.emitAppearance();
  }

  private fail(job: TextureJob, error: unknown): void {
    const source = describeTextureRef(job.task.ref);
    this.report({
      level: 'error',
      code: 'texture-load-failed',
      message: `A texture could not be loaded: ${reasonOf(error)}`,
      partKey: job.partKey,
      source,
      error,
    });
    if (!this.isVoid(job)) {
      this.setFailures([
        ...this.failureStore.value,
        { partKey: job.partKey, layerIndex: job.task.layerIndex, slot: job.task.slot, source, reason: reasonOf(error) },
      ]);
    }
    this.settle();
  }

  // ---------------------------------------------------------------------------------------------
  // Internals: outputs

  /** A texture arrived or failed; either way it is no longer awaited (MA-208). */
  private settle(): void {
    this.settled += 1;
    this.publishLoading();
  }

  private publishLoading(): void {
    const loading = this.isLoading();
    const progress = this.total === 0 ? null : Math.min(100, Math.floor((this.settled / this.total) * 100));
    this.loadingStore.set({ loading, progress, settled: this.settled, total: this.total });
    if (loading || this.idleWaiters.length === 0) return;
    const waiters = this.idleWaiters;
    this.idleWaiters = [];
    for (const resolve of waiters) resolve();
  }

  private publishSnapshots(): void {
    this.snapshotStore.set([...this.table.values()]);
  }

  private setFailures(failures: readonly TextureFailure[]): void {
    if (failures.length === this.failureStore.value.length) return;
    this.failureStore.set(failures);
  }

  private emitAppearance(): void {
    for (const listener of [...this.appearanceListeners]) listener();
    this.view?.appearanceChanged();
  }

  private report(diagnostic: MaterialDiagnostic): void {
    this.log(diagnostic);
  }
}
