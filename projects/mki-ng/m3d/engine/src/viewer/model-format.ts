/** Format name from a URL or file name: the text after the last period, before any query (VW-73). */
export function formatFromName(name: string): string {
  const query = name.indexOf('?');
  const path = query === -1 ? name : name.slice(0, query);
  return path.slice(path.lastIndexOf('.') + 1).toLowerCase();
}

const GLB_MAGIC = 'glTF';
const FBX_BINARY_MAGIC = 'Kaydara FBX Binary';
const SNIFF_LENGTH = 1024;

function asciiAt(bytes: Uint8Array, text: string): boolean {
  if (bytes.length < text.length) return false;
  for (let i = 0; i < text.length; i++) if (bytes[i] !== text.charCodeAt(i)) return false;
  return true;
}

/** Guesses the format from the first bytes of a file; `null` when nothing matches (VW-367). */
export function sniffFormat(data: ArrayBuffer | Uint8Array): string | null {
  const bytes = data instanceof Uint8Array ? data : new Uint8Array(data);
  if (asciiAt(bytes, GLB_MAGIC)) return 'glb';
  if (asciiAt(bytes, FBX_BINARY_MAGIC)) return 'fbx';
  let head = '';
  const length = Math.min(bytes.length, SNIFF_LENGTH);
  for (let i = 0; i < length; i++) head += String.fromCharCode(bytes[i] as number);
  if (head.includes('FBXHeaderExtension')) return 'fbx';
  if (head.trimStart().startsWith('{')) return 'gltf';
  if (/^v /m.test(head)) return 'obj';
  return null;
}

export interface FormatHints {
  /** Format named by the caller. When given, nothing else is consulted (VW-04). */
  explicit?: string | null;
  /** File name or URL. */
  name?: string | null;
  data?: ArrayBuffer | Uint8Array | null;
}

/**
 * Picks the format of a model (VW-366): an explicit format alone; otherwise the extension, then
 * the leading bytes. Returns `null` when no registered format is found.
 */
export function decideFormat(hints: FormatHints, isRegistered: (format: string) => boolean): string | null {
  if (typeof hints.explicit === 'string' && hints.explicit.length > 0) {
    const explicit = hints.explicit.toLowerCase().replace(/^\./, '');
    return isRegistered(explicit) ? explicit : null;
  }
  if (typeof hints.name === 'string' && hints.name.length > 0) {
    const fromName = formatFromName(hints.name);
    if (isRegistered(fromName)) return fromName;
  }
  if (hints.data) {
    const sniffed = sniffFormat(hints.data);
    if (sniffed !== null && isRegistered(sniffed)) return sniffed;
  }
  return null;
}
