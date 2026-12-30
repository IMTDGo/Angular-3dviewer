import { normalizeRecord } from './normalize';
import {
  hasMemoryTextures,
  listTextureRefs,
  matchSavedAssignments,
  mergeSavedAssignment,
  prepareAssignmentForStorage,
  toSerializableRecord,
  UnserializableTextureError,
  verifySavedAssignment,
  type MaterialStorage,
} from './storage';
import { TEXTURE_ORIGINS, type MaterialRecord, type PartAssignment } from './types';

const recordOf = (input: unknown): MaterialRecord => normalizeRecord(input).record;
const assignment = (partKey: string, record: MaterialRecord, extra: Partial<PartAssignment> = {}): PartAssignment => ({
  partKey,
  recordId: '',
  record,
  ...extra,
});

/** In-memory storage, as a host without a backend would provide. */
function memoryStorage(): MaterialStorage & { saveCalls: number } {
  const items = new Map<string, PartAssignment>();
  const storage = {
    saveCalls: 0,
    loadAll: async () => [...items.values()],
    save: async (assignments: readonly PartAssignment[]) => {
      storage.saveCalls++;
      return assignments.map((item) => {
        const stored = { ...item, recordId: item.recordId || `rec-${item.partKey}` };
        items.set(item.partKey, stored);
        return stored;
      });
    },
    remove: async (partKey: string) => void items.delete(partKey),
  };
  return storage;
}

describe('storage', () => {
  it('MD-102 the storage interface saves several assignments in one call, removes one, loads all', async () => {
    const storage = memoryStorage();
    const sent = [assignment('Upper', recordOf({})), assignment('Sole', recordOf({})), assignment('Sole#2', recordOf({}))];
    const returned = await storage.save(sent);
    expect(storage.saveCalls).toBe(1);
    const pairs = matchSavedAssignments(sent, [...returned].reverse());
    expect(pairs.map((pair) => pair.returned!.recordId)).toEqual(['rec-Upper', 'rec-Sole', 'rec-Sole#2']);
    await storage.remove('Sole');
    expect((await storage.loadAll()).map((item) => item.partKey)).toEqual(['Upper', 'Sole#2']);
    expect(matchSavedAssignments(sent, [returned[0]])[1]!.returned).toBeNull();
    expect(matchSavedAssignments(sent, null).every((pair) => pair.returned === null)).toBeTrue();
  });

  it('MD-103 what goes to storage is a complete normalized record', () => {
    const raw = { partKey: 'Sole', recordId: 'r1', note: 'keep', record: { channels: { roughness: { value: 4 } } } };
    const prepared = prepareAssignmentForStorage(raw as never);
    expect(prepared.partKey).toBe('Sole');
    expect(prepared['note']).toBe('keep');
    expect(prepared.record.version).toBe(1);
    expect(prepared.record.layers[0]!.channels.roughness!.value).toBe(1);
    expect(normalizeRecord(prepared.record).fixes).toEqual([]);
  });

  it('MD-104 merges by layer id: the returned data wins and local data fills gaps (scenario 42)', () => {
    const local = assignment(
      'Sole',
      recordOf({ layers: [{ id: 'base', sourceId: 's-base' }, { id: 'a', sourceId: 's-a' }, { id: 'b', sourceId: 's-b' }] }),
      { recordId: 'local-id' },
    );
    const returned = {
      recordId: 'server-id',
      record: recordOf({ layers: [{ id: 'base' }, { id: 'b', mix: 0.5 }, { id: 'a' }] }),
    };
    const merged = mergeSavedAssignment(local, returned);
    expect(merged.partKey).toBe('Sole');
    expect(merged.recordId).toBe('server-id');
    expect(merged.record.layers.map((layer) => layer.id)).toEqual(['base', 'b', 'a']);
    expect(merged.record.layers.map((layer) => layer.sourceId)).toEqual(['s-base', 's-b', 's-a']);
    expect(merged.record.layers[1]!.mix).toBe(0.5);
    expect(returned.record.layers[1]!.sourceId).toBe('');
  });

  it('MD-104 keeps a returned source id, does not fill an unknown layer, falls back to the local data', () => {
    const local = assignment('Sole', recordOf({ layers: [{ id: 'base', sourceId: 's-base' }, { id: 'a', sourceId: 's-a' }] }));
    const returned = { partKey: '', record: recordOf({ layers: [{ id: 'base', sourceId: 'other' }, { id: 'new' }] }) };
    const merged = mergeSavedAssignment(local, returned);
    expect(merged.partKey).toBe('Sole');
    expect(merged.record.layers.map((layer) => layer.sourceId)).toEqual(['other', '']);
    expect(mergeSavedAssignment(local, undefined)).toEqual(local);
    expect(mergeSavedAssignment(local, undefined)).not.toBe(local);
    expect(mergeSavedAssignment(local, { partKey: 'Sole' }).record).toEqual(local.record);
  });

  it('MD-105 detects a save that lost layers or masks', () => {
    const sent = assignment('Sole', recordOf({ layers: [{ id: 'base' }, { id: 'a', mask: 'a.png' }, { id: 'b' }] }));
    expect(verifySavedAssignment(sent, sent)).toEqual({ ok: true, issues: [] });
    const reordered = { record: recordOf({ layers: [{ id: 'base' }, { id: 'b' }, { id: 'a', mask: 'stored/a.png' }] }) };
    expect(verifySavedAssignment(sent, reordered).ok).toBeTrue();
    const fewer = { record: recordOf({ layers: [{ id: 'base' }, { id: 'a', mask: 'a.png' }] }) };
    expect(verifySavedAssignment(sent, fewer).issues.map((issue) => issue.kind)).toEqual(['layerCount']);
    const noMask = { record: recordOf({ layers: [{ id: 'base' }, { id: 'a' }, { id: 'b' }] }) };
    expect(verifySavedAssignment(sent, noMask).issues).toEqual([
      jasmine.objectContaining({ kind: 'missingMask', layerId: 'a' }),
    ]);
    expect(verifySavedAssignment(sent, null).ok).toBeFalse();
  });

  it('MD-41 in-memory textures are converted through the provided callback before serializing', async () => {
    const image = new Blob(['x']);
    const mask = new File(['m'], 'mask.png');
    const record = recordOf({
      layers: [
        { channels: { baseColor: { texture: image }, normal: { texture: 'n.png' } } },
        { id: 'top', mask, channels: { roughness: { texture: { key: 'r' } } } },
      ],
    });
    expect(hasMemoryTextures(record)).toBeTrue();
    expect(listTextureRefs(record).map((entry) => `${entry.layerId}/${entry.slot}`)).toEqual([
      'base/baseColor',
      'base/normal',
      'top/roughness',
      'top/mask',
    ]);
    const seen: string[] = [];
    const serializable = await toSerializableRecord(record, async (texture, location) => {
      seen.push(`${location.layerId}/${location.slot}`);
      return texture === mask ? { key: 'uploads/mask' } : 'https://cdn.example/uploaded.png';
    });
    expect(seen).toEqual(['base/baseColor', 'top/mask']);
    expect(serializable.layers[0]!.channels.baseColor!.texture).toBe('https://cdn.example/uploaded.png');
    expect(serializable.layers[1]!.mask).toEqual({ key: 'uploads/mask' });
    expect(hasMemoryTextures(serializable)).toBeFalse();
    expect(JSON.parse(JSON.stringify(serializable))).toEqual(serializable);
    expect(record.layers[0]!.channels.baseColor!.texture).toBe(image);
    await expectAsync(toSerializableRecord(record)).toBeRejectedWithError(UnserializableTextureError, /base\/baseColor, top\/mask/);
  });

  it('MD-44 nothing is embedded by default; a caller may ask for data URLs', async () => {
    const record = recordOf({ layers: [{ channels: { baseColor: { texture: 'https://cdn.example/a.png' }, roughness: { value: 0.3 } } }] });
    const plain = await toSerializableRecord(record);
    expect(plain).toEqual(record);
    expect(plain).not.toBe(record);
    expect(JSON.stringify(plain)).not.toContain('data:');
    const withImage = recordOf({ layers: [{ channels: { baseColor: { texture: new Blob(['x']) } } }] });
    const embedded = await toSerializableRecord(withImage, () => 'data:image/png;base64,eA==');
    expect(embedded.layers[0]!.channels.baseColor!.texture).toBe('data:image/png;base64,eA==');
  });

  it('MD-117 texture origin is editing state with three values and never part of a record', () => {
    expect([...TEXTURE_ORIGINS]).toEqual(['loaded', 'uploaded', 'generated']);
    const record = recordOf({ layers: [{ channels: { normal: { texture: new Blob(['x']) }, roughness: { texture: 'r.png' } } }] });
    expect(JSON.stringify(record)).not.toMatch(/loaded|uploaded|generated/);
    expect(Object.keys(record.layers[0]!.channels.normal!).sort()).toEqual(['texture', 'value']);
  });
});
