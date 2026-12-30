import { classifyTextureRef, isMemoryImage, type MemoryImagePredicate } from './texture-ref';
import { normalizeRecord, type NormalizeOptions } from './normalize';
import {
  TEXTURE_CHANNEL_NAMES,
  type AbortSignalLike,
  type MaterialLayer,
  type MaterialRecord,
  type PartAssignment,
  type TextureChannelName,
  type TextureKeyRef,
  type TextureRef,
} from './types';
import { cloneValue, isPlainObject, type Dict } from './util';

/** Where a texture reference sits inside a record. Layers are addressed by id (MD-09). */
export interface TextureLocation {
  layerId: string;
  slot: TextureChannelName | 'mask';
}

/** Turns an in-memory texture into a reference that can be serialized (MD-41). */
export type TextureSerializer = (
  texture: object,
  location: TextureLocation,
) => Promise<string | TextureKeyRef> | string | TextureKeyRef;

/**
 * Host-provided persistence for part assignments (MD-102). The package never assumes where data
 * is stored. `save` takes one or more assignments per call and returns what was actually stored,
 * matched to the sent assignments by part key.
 */
export interface MaterialStorage {
  loadAll(signal?: AbortSignalLike): Promise<PartAssignment[]>;
  save(assignments: readonly PartAssignment[], signal?: AbortSignalLike): Promise<PartAssignment[]>;
  remove(partKey: string, signal?: AbortSignalLike): Promise<void>;
  serializeTexture?: TextureSerializer;
}

export interface LocatedTextureRef extends TextureLocation {
  ref: TextureRef;
}

/** Every texture reference of a record: channel textures and upper-layer masks. */
export function listTextureRefs(record: MaterialRecord): LocatedTextureRef[] {
  const refs: LocatedTextureRef[] = [];
  for (const layer of record.layers) {
    for (const slot of TEXTURE_CHANNEL_NAMES) {
      const texture = layer.channels[slot]?.texture;
      if (texture !== undefined && texture !== null) refs.push({ layerId: layer.id, slot, ref: texture });
    }
    if (layer.mask !== undefined && layer.mask !== null) refs.push({ layerId: layer.id, slot: 'mask', ref: layer.mask });
  }
  return refs;
}

export function hasMemoryTextures(record: MaterialRecord, isMemory: MemoryImagePredicate = isMemoryImage): boolean {
  return listTextureRefs(record).some((entry) => classifyTextureRef(entry.ref, isMemory) === 'memory');
}

/** Thrown when a record still holds in-memory textures and nothing can convert them (MD-41). */
export class UnserializableTextureError extends Error {
  constructor(readonly locations: readonly TextureLocation[]) {
    super(
      'The record holds in-memory textures that cannot be serialized: ' +
        locations.map((location) => `${location.layerId}/${location.slot}`).join(', ') +
        '. Provide a texture serializer.',
    );
    this.name = 'UnserializableTextureError';
  }
}

/**
 * Returns a copy of the record that can be written as JSON (MD-01, MD-41). In-memory textures are
 * passed to `serialize`, which decides what they become. By default nothing is embedded: scalars,
 * colors, settings and references are output as they are (MD-44); a caller that wants textures
 * embedded passes a serializer that returns data URLs.
 *
 * @throws UnserializableTextureError when in-memory textures exist and no serializer is given.
 */
export async function toSerializableRecord(
  record: MaterialRecord,
  serialize?: TextureSerializer,
  isMemory: MemoryImagePredicate = isMemoryImage,
): Promise<MaterialRecord> {
  const copy = cloneValue(record);
  const pending = listTextureRefs(copy).filter((entry) => classifyTextureRef(entry.ref, isMemory) === 'memory');
  if (pending.length === 0) return copy;
  if (serialize === undefined) {
    throw new UnserializableTextureError(pending.map(({ layerId, slot }) => ({ layerId, slot })));
  }
  for (const entry of pending) {
    const converted = await serialize(entry.ref as object, { layerId: entry.layerId, slot: entry.slot });
    const layer = copy.layers.find((candidate) => candidate.id === entry.layerId) as MaterialLayer;
    if (entry.slot === 'mask') layer.mask = converted;
    else (layer.channels[entry.slot] as { texture?: TextureRef }).texture = converted;
  }
  return copy;
}

/** The record handed to storage is always a complete, normalized record (MD-103). */
export function prepareAssignmentForStorage(assignment: PartAssignment, options: NormalizeOptions = {}): PartAssignment {
  const { record, ...rest } = assignment;
  return { ...cloneValue(rest), record: normalizeRecord(record, options).record } as PartAssignment;
}

export interface SavedPair {
  sent: PartAssignment;
  /** `null` when storage returned nothing for this part key. */
  returned: PartAssignment | null;
}

/** Pairs what was sent with what storage returned, by part key (MD-102). */
export function matchSavedAssignments(
  sent: readonly PartAssignment[],
  returned: readonly unknown[] | null | undefined,
): SavedPair[] {
  const byKey = new Map<string, PartAssignment>();
  for (const item of returned ?? []) {
    if (isPlainObject(item) && typeof item['partKey'] === 'string') byKey.set(item['partKey'], item as PartAssignment);
  }
  return sent.map((assignment) => ({ sent: assignment, returned: byKey.get(assignment.partKey) ?? null }));
}

/**
 * Merges what storage returned with the local assignment (MD-104). The returned data wins; the
 * local data fills gaps: a returned layer without a source id takes it from the local layer with
 * the same id, and a missing part key or record is taken from the local assignment.
 */
export function mergeSavedAssignment(local: PartAssignment, returned: unknown): PartAssignment {
  if (!isPlainObject(returned)) return cloneValue(local);
  const merged = cloneValue(returned) as Dict;
  if (typeof merged['partKey'] !== 'string' || merged['partKey'].length === 0) merged['partKey'] = local.partKey;
  if (typeof merged['recordId'] !== 'string') merged['recordId'] = local.recordId;
  const record = merged['record'];
  if (!isPlainObject(record) || !Array.isArray(record['layers'])) {
    merged['record'] = cloneValue(local.record);
    return merged as PartAssignment;
  }
  const localById = new Map(local.record.layers.map((layer) => [layer.id, layer]));
  for (const layer of record['layers'] as unknown[]) {
    if (!isPlainObject(layer)) continue;
    const sourceId = layer['sourceId'];
    if (typeof sourceId === 'string' && sourceId.length > 0) continue;
    const match = typeof layer['id'] === 'string' ? localById.get(layer['id']) : undefined;
    if (match !== undefined && match.sourceId.length > 0) layer['sourceId'] = match.sourceId;
  }
  return merged as PartAssignment;
}

export interface SaveIssue {
  kind: 'layerCount' | 'missingMask';
  layerId?: string;
  message: string;
}

export interface SaveVerification {
  ok: boolean;
  issues: SaveIssue[];
}

/**
 * Checks that storage kept what was sent (MD-105): the same number of layers, and a mask on every
 * upper layer that was sent with one. When this fails the user must be told the save is incomplete.
 */
export function verifySavedAssignment(sent: PartAssignment, returned: unknown): SaveVerification {
  const issues: SaveIssue[] = [];
  const record = isPlainObject(returned) ? returned['record'] : undefined;
  const layers = isPlainObject(record) && Array.isArray(record['layers']) ? (record['layers'] as unknown[]) : [];
  if (layers.length !== sent.record.layers.length) {
    issues.push({
      kind: 'layerCount',
      message: `Sent ${sent.record.layers.length} layers, storage returned ${layers.length}.`,
    });
  }
  sent.record.layers.forEach((layer, index) => {
    if (index === 0 || layer.mask === undefined || layer.mask === null) return;
    const match = layers.find((candidate) => isPlainObject(candidate) && candidate['id'] === layer.id);
    const mask = isPlainObject(match) ? match['mask'] : undefined;
    if (mask === undefined || mask === null) {
      issues.push({ kind: 'missingMask', layerId: layer.id, message: `Layer ${layer.id} lost its mask.` });
    }
  });
  return { ok: issues.length === 0, issues };
}
