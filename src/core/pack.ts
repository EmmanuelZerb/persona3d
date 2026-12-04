// Lecture du conteneur binaire P3DB écrit par tools/mpfb-formats.mjs (writePack) :
//   'P3DB' | u32 longueur de l'en-tête | en-tête JSON { meta, sections:[{name,type,count,offset}] } | sections alignées sur 4 octets

export type PackArray = Float32Array | Uint32Array | Int32Array | Uint16Array | Int16Array | Uint8Array;

export interface Pack<M = Record<string, unknown>> {
  meta: M;
  sections: Map<string, PackArray>;
  get<T extends PackArray = PackArray>(name: string): T;
}

const CTORS = {
  f32: Float32Array, u32: Uint32Array, i32: Int32Array, u16: Uint16Array, i16: Int16Array, u8: Uint8Array
} as const;

export function readPack<M = Record<string, unknown>>(buffer: ArrayBuffer): Pack<M> {
  const view = new DataView(buffer);
  const magic = String.fromCharCode(view.getUint8(0), view.getUint8(1), view.getUint8(2), view.getUint8(3));
  if (magic !== 'P3DB') throw new Error('Fichier de ressources invalide (magic ' + magic + ')');
  const headerLen = view.getUint32(4, true);
  const headerText = new TextDecoder().decode(new Uint8Array(buffer, 8, headerLen)).replace(/[\0 ]+$/, ''); // rembourrage d'alignement
  const header = JSON.parse(headerText) as { meta: M; sections: { name: string; type: keyof typeof CTORS; count: number; offset: number }[] };
  const base = 8 + headerLen;
  const sections = new Map<string, PackArray>();
  for (const s of header.sections) {
    const ctor = CTORS[s.type];
    if (!ctor) throw new Error('Type de section inconnu : ' + s.type);
    const start = base + s.offset;
    // copie pour garantir l'alignement quel que soit l'offset dans le buffer source
    const bytes = buffer.slice(start, start + s.count * ctor.BYTES_PER_ELEMENT);
    sections.set(s.name, new ctor(bytes) as PackArray);
  }
  return {
    meta: header.meta,
    sections,
    get<T extends PackArray = PackArray>(name: string): T {
      const a = sections.get(name);
      if (!a) throw new Error('Section absente : ' + name);
      return a as T;
    }
  };
}

/** Décompresse un flux gzip (DecompressionStream : Chromium et Node ≥ 18). */
export async function gunzip(data: ArrayBuffer | Uint8Array): Promise<ArrayBuffer> {
  const ds = new DecompressionStream('gzip');
  const bytes = data instanceof Uint8Array ? data : new Uint8Array(data);
  const stream = new Blob([bytes as BlobPart]).stream().pipeThrough(ds);
  return await new Response(stream).arrayBuffer();
}

export function isGzip(data: ArrayBuffer | Uint8Array): boolean {
  const b = data instanceof Uint8Array ? data : new Uint8Array(data);
  return b.length > 2 && b[0] === 0x1f && b[1] === 0x8b;
}

export async function readPackMaybeGz<M = Record<string, unknown>>(data: ArrayBuffer | Uint8Array): Promise<Pack<M>> {
  const buf = isGzip(data) ? await gunzip(data) : data instanceof Uint8Array ? data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength) : data;
  return readPack<M>(buf as ArrayBuffer);
}
