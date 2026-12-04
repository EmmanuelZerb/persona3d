// Tenue : empilement de vêtements, chaussures, chapeaux, lunettes et d'une coiffure sur le corps.
// Calcul pur : masque des sommets du corps couverts (delete_verts), triangles visibles, ordre de rendu (z_depth).
import type { RenderMesh } from './basemesh';
import type { Recolor } from './recolor';

export type OutfitCategory = 'clothes' | 'shoes' | 'hat' | 'glasses' | 'hair';
export const OUTFIT_CATEGORIES: { id: OutfitCategory; label: string; exclusive: boolean }[] = [
  { id: 'clothes', label: 'Vêtements', exclusive: false },
  { id: 'shoes', label: 'Chaussures', exclusive: true },
  { id: 'hat', label: 'Chapeaux', exclusive: true },
  { id: 'glasses', label: 'Lunettes', exclusive: true },
  { id: 'hair', label: 'Cheveux', exclusive: true }
];

export interface OutfitItem {
  id: string;                 // identifiant de l'actif (assets.json : clothes[] ou hair[])
  material?: string | null;   // matière alternative (id) ou null = texture de base
  color?: Recolor | null;     // recoloration, null = aucune
}
export interface Outfit { items: OutfitItem[] }
export const EMPTY_OUTFIT: Outfit = { items: [] };

export interface OutfitAssetInfo { id: string; category: OutfitCategory; zDepth: number }

/** Ajoute ou retire un élément ; dans une catégorie exclusive (cheveux, chaussures…), le nouvel élément remplace l'ancien. */
export function toggleItem(outfit: Outfit, item: OutfitItem, infoOf: (id: string) => OutfitAssetInfo | undefined): Outfit {
  if (outfit.items.some((i) => i.id === item.id)) return { items: outfit.items.filter((i) => i.id !== item.id) };
  const info = infoOf(item.id);
  const cat = OUTFIT_CATEGORIES.find((c) => c.id === info?.category);
  const kept = cat?.exclusive ? outfit.items.filter((i) => infoOf(i.id)?.category !== info!.category) : outfit.items;
  return { items: [...kept, { ...item }] };
}

export function removeItem(outfit: Outfit, id: string): Outfit {
  return { items: outfit.items.filter((i) => i.id !== id) };
}

export function updateItem(outfit: Outfit, id: string, patch: Partial<OutfitItem>): Outfit {
  return { items: outfit.items.map((i) => (i.id === id ? { ...i, ...patch } : i)) };
}

/** Ordre de rendu : du plus profond (z_depth petit) au plus en surface ; à z_depth égal, l'ordre d'habillage. */
export function sortByDepth<T extends { zDepth: number }>(items: T[]): T[] {
  return items.map((it, k) => ({ it, k })).sort((a, b) => a.it.zDepth - b.it.zDepth || a.k - b.k).map((x) => x.it);
}

/** Masque des sommets du corps couverts par au moins un élément (1 = masqué). */
export function deleteMask(deleteLists: ArrayLike<number>[], vertexCount: number): Uint8Array {
  const mask = new Uint8Array(vertexCount);
  for (const list of deleteLists) for (let i = 0; i < list.length; i++) { const v = list[i]; if (v < vertexCount) mask[v] = 1; }
  return mask;
}

/**
 * Triangles du maillage de rendu dont la face d'origine n'est pas masquée. Une face est cachée dès qu'un de ses
 * sommets est couvert (comme le modificateur de masque de MPFB) : le vêtement recouvre le bord, rien ne dépasse.
 */
export function visibleTriangles(mesh: RenderMesh, quads: Uint32Array, mask: Uint8Array | null): Uint32Array {
  if (!mask) return mesh.triangles;
  const out: number[] = [];
  const tri = mesh.triangles;
  for (let t = 0; t < mesh.faceOfTriangle.length; t++) {
    const f = mesh.faceOfTriangle[t];
    if (mask[quads[f * 4]] || mask[quads[f * 4 + 1]] || mask[quads[f * 4 + 2]] || mask[quads[f * 4 + 3]]) continue;
    out.push(tri[t * 3], tri[t * 3 + 1], tri[t * 3 + 2]);
  }
  return Uint32Array.from(out);
}

/** Nombre de sommets masqués (pour l'affichage). */
export function countMasked(mask: Uint8Array): number {
  let n = 0;
  for (let i = 0; i < mask.length; i++) n += mask[i];
  return n;
}
