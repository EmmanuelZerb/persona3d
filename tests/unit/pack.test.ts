import { describe, it, expect } from 'vitest';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { readPack, readPackMaybeGz, gunzip, isGzip } from '@core/pack';
// @ts-expect-error module JS de l'outil de conversion
import { writePack } from '../../tools/mpfb-formats.mjs';

describe('pack P3DB', () => {
  const dir = mkdtempSync(join(tmpdir(), 'p3d-'));
  it('écrit puis relit des sections typées', () => {
    const f = join(dir, 'a.p3d');
    writePack(f, { hello: 'monde', n: 3 }, { f: Float32Array.from([1.5, -2]), u: Uint16Array.from([1, 2, 3]), i: Int16Array.from([-7]), big: Uint32Array.from([1 << 20]), s: Int32Array.from([-1]), b: Uint8Array.from([9, 8, 7]) });
    const p = readPack<{ hello: string; n: number }>(new Uint8Array(readFileSync(f)).buffer);
    expect(p.meta.hello).toBe('monde');
    expect(Array.from(p.get<Float32Array>('f'))).toEqual([1.5, -2]);
    expect(Array.from(p.get('u'))).toEqual([1, 2, 3]);
    expect(Array.from(p.get('i'))).toEqual([-7]);
    expect(Array.from(p.get('big'))).toEqual([1 << 20]);
    expect(Array.from(p.get('s'))).toEqual([-1]);
    expect(Array.from(p.get('b'))).toEqual([9, 8, 7]);
    expect(p.sections.size).toBe(6);
    expect(() => p.get('absent')).toThrow(/absente/);
  });
  it('relit un pack gzippé et détecte gzip', async () => {
    const f = join(dir, 'b.p3d.gz');
    writePack(f, { x: 1 }, { v: Float32Array.from([3, 4]) });
    const bytes = new Uint8Array(readFileSync(f));
    expect(isGzip(bytes)).toBe(true);
    expect(isGzip(new Uint8Array([1, 2, 3]))).toBe(false);
    const raw = await gunzip(bytes);
    expect(new TextDecoder().decode(new Uint8Array(raw, 0, 4))).toBe('P3DB');
    const p = await readPackMaybeGz<{ x: number }>(bytes);
    expect(p.meta.x).toBe(1);
    expect(Array.from(p.get('v'))).toEqual([3, 4]);
    const p2 = await readPackMaybeGz(new Uint8Array(raw));
    expect(Array.from(p2.get('v'))).toEqual([3, 4]);
    const p3 = await readPackMaybeGz(raw);
    expect(Array.from(p3.get('v'))).toEqual([3, 4]);
  });
  it('refuse un fichier invalide', () => {
    expect(() => readPack(new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8]).buffer)).toThrow(/invalide/);
  });
});
