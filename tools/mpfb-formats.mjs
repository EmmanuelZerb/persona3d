// Lecture des formats MakeHuman / MPFB (CC0) : .obj, .target(.gz), .mhclo / .proxy, .mhmat, .mirror.
// Utilisé uniquement par le script de conversion (tools/convert-mpfb.mjs), pas par l'application.
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';

export function readText(file) {
  const buf = fs.readFileSync(file);
  return file.endsWith('.gz') ? zlib.gunzipSync(buf).toString('utf8') : buf.toString('utf8');
}

/** Wavefront OBJ MakeHuman : sommets, UV, faces (quads ou triangles) et groupes. */
export function parseObj(text) {
  const positions = [];
  const uvs = [];
  const faces = []; // [{v:[...], vt:[...]}]
  const groups = []; // [{name, start, end}] en indices de faces
  let current = null;
  for (const raw of text.split('\n')) {
    const line = raw.trim();
    if (!line || line[0] === '#') continue;
    const parts = line.split(/\s+/);
    switch (parts[0]) {
      case 'v':
        positions.push(+parts[1], +parts[2], +parts[3]);
        break;
      case 'vt':
        uvs.push(+parts[1], +parts[2]);
        break;
      case 'g':
        if (current) current.end = faces.length;
        current = { name: parts.slice(1).join(' '), start: faces.length, end: faces.length };
        groups.push(current);
        break;
      case 'f': {
        const v = [];
        const vt = [];
        for (const p of parts.slice(1)) {
          const [vi, ti] = p.split('/');
          v.push(+vi - 1);
          vt.push(ti ? +ti - 1 : -1);
        }
        faces.push({ v, vt });
        break;
      }
      default:
        break;
    }
  }
  if (current) current.end = faces.length;
  return { positions, uvs, faces, groups };
}

/** .target : lignes "index dx dy dz" (déplacements en unités MakeHuman, décimètres). */
export function parseTarget(text) {
  const indices = [];
  const deltas = [];
  for (const raw of text.split('\n')) {
    const line = raw.trim();
    if (!line || line[0] === '#') continue;
    const p = line.split(/\s+/);
    if (p.length < 4) continue;
    indices.push(+p[0]);
    deltas.push(+p[1], +p[2], +p[3]);
  }
  return { indices, deltas };
}

/**
 * .mhclo / .proxy : attache d'un maillage (vêtement, yeux, sourcils…) au corps.
 * Chaque sommet du proxy est "v1 v2 v3 w1 w2 w3 dx dy dz" (3 sommets de référence, poids, décalage)
 * ou un seul entier (sommet de référence unique). Les décalages sont mis à l'échelle par
 * x_scale / y_scale / z_scale = "vA vB ref" → facteur = |coord(vA) - coord(vB)| / ref.
 */
export function parseMhclo(text) {
  const out = { name: '', uuid: '', obj_file: '', material: '', tags: [], scale: {}, zDepth: 50, refs: [], deleteVerts: [] };
  let mode = 'head';
  for (const raw of text.split('\n')) {
    const line = raw.trim();
    if (!line || line[0] === '#') continue;
    const p = line.split(/\s+/);
    if (mode === 'head') {
      switch (p[0]) {
        case 'name': out.name = p.slice(1).join(' '); break;
        case 'uuid': out.uuid = p[1]; break;
        case 'obj_file': out.obj_file = p[1]; break;
        case 'material': out.material = p.slice(1).join(' '); break;
        case 'tag': out.tags.push(p.slice(1).join(' ')); break;
        case 'z_depth': out.zDepth = +p[1]; break;
        case 'x_scale': case 'y_scale': case 'z_scale':
          out.scale[p[0][0]] = { a: +p[1], b: +p[2], ref: +p[3] };
          break;
        case 'verts': mode = 'verts'; break;
        case 'delete_verts': mode = 'delete'; break;
        default: break;
      }
    } else if (mode === 'verts') {
      if (p[0] === 'delete_verts') { mode = 'delete'; continue; }
      if (p[0] === 'material') { out.material = p.slice(1).join(' '); continue; } // certains fichiers placent la matière après « verts »
      if (p.length >= 9) {
        out.refs.push({ v: [+p[0], +p[1], +p[2]], w: [+p[3], +p[4], +p[5]], d: [+p[6], +p[7], +p[8]] });
      } else if (p.length === 1 && /^\d+$/.test(p[0])) {
        out.refs.push({ v: [+p[0], +p[0], +p[0]], w: [1, 0, 0], d: [0, 0, 0] });
      }
    } else if (mode === 'delete') {
      // "a - b" désigne la plage a..b inclusive ; les autres entiers sont isolés
      for (let i = 0; i < p.length; i++) {
        if (!/^\d+$/.test(p[i])) continue;
        const a = +p[i];
        if (p[i + 1] === '-' && /^\d+$/.test(p[i + 2] ?? '')) {
          const b = +p[i + 2];
          for (let v = a; v <= b; v++) out.deleteVerts.push(v);
          i += 2;
        } else out.deleteVerts.push(a);
      }
    }
  }
  out.deleteVerts = [...new Set(out.deleteVerts)].sort((a, b) => a - b);
  return out;
}

/** Métadonnées des packs communautaires MPFB (packs/*.json) : licence et auteur par identifiant d'actif. */
export function readPackIndex(packsDir) {
  const index = {};
  for (const f of listFiles(packsDir, '.json')) {
    const j = JSON.parse(fs.readFileSync(f, 'utf8'));
    for (const [id, v] of Object.entries(j)) index[id] = { license: v.license, author: v.author, source: v.source, type: v.type, description: v.description, pack: path.basename(f, '.json') };
  }
  return index;
}

/** .mhmat : paires clé / valeur. */
export function parseMhmat(text) {
  const out = {};
  for (const raw of text.split('\n')) {
    const line = raw.trim();
    if (!line || line[0] === '#' || line.startsWith('//')) continue;
    const p = line.split(/\s+/);
    const key = p[0];
    const val = p.slice(1);
    if (key === 'tag') (out.tags ||= []).push(val.join(' '));
    else if (key === 'shaderConfig' || key === 'shaderParam') (out[key] ||= {})[val[0]] = val.slice(1).join(' ');
    else if (val.length === 1) out[key] = val[0];
    else out[key] = val;
  }
  return out;
}

/** hm08.mirror : "index mirrorIndex l|r|m". */
export function parseMirror(text) {
  const mirror = [];
  const side = [];
  for (const raw of text.split('\n')) {
    const p = raw.trim().split(/\s+/);
    if (p.length < 3) continue;
    mirror[+p[0]] = +p[1];
    side[+p[0]] = p[2];
  }
  return { mirror, side };
}

export function listFiles(dir, ext) {
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir).filter((f) => f.endsWith(ext)).map((f) => path.join(dir, f));
}

/** Conteneur binaire P3DB : en-tête JSON + sections typées alignées sur 4 octets (lu par src/core/pack.ts). */
export function writePack(file, meta, sections) {
  const typeOf = (a) => (a instanceof Float32Array ? 'f32' : a instanceof Uint32Array ? 'u32' : a instanceof Int32Array ? 'i32'
    : a instanceof Uint16Array ? 'u16' : a instanceof Int16Array ? 'i16' : a instanceof Uint8Array ? 'u8' : null);
  let offset = 0;
  const desc = [];
  const blobs = [];
  for (const [name, arr] of Object.entries(sections)) {
    const type = typeOf(arr);
    if (!type) throw new Error('type de section inconnu pour ' + name);
    const bytes = Buffer.from(arr.buffer, arr.byteOffset, arr.byteLength);
    desc.push({ name, type, count: arr.length, offset });
    blobs.push(bytes);
    offset += bytes.length;
    const pad = (4 - (offset % 4)) % 4;
    if (pad) { blobs.push(Buffer.alloc(pad)); offset += pad; }
  }
  const header = Buffer.from(JSON.stringify({ meta, sections: desc }), 'utf8');
  const headPad = (4 - ((8 + header.length) % 4)) % 4;
  const head = Buffer.alloc(8);
  head.write('P3DB', 0, 'ascii');
  head.writeUInt32LE(header.length + headPad, 4);
  const all = Buffer.concat([head, header, Buffer.alloc(headPad, 0x20), ...blobs]);
  fs.writeFileSync(file, file.endsWith('.gz') ? zlib.gzipSync(all, { level: 9 }) : all);
  return all.length;
}
