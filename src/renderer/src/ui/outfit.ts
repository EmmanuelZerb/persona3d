// Panneau « Tenue » : vignettes par catégorie (vêtements, chaussures, chapeaux, lunettes, cheveux), éléments portés
// avec matière alternative, recoloration en direct (teinte / saturation / luminosité, zone) et retrait. Aucune fenêtre modale.
import type { Human } from '@core/human';
import { OUTFIT_CATEGORIES, removeItem, toggleItem, updateItem, type OutfitCategory } from '@core/outfit';
import { NEUTRAL_RECOLOR, isNeutral, type Recolor } from '@core/recolor';
import { resourceUrl, type OutfitAsset } from '../assets';

export interface OutfitPanel { refresh(): void; showCategory(c: OutfitCategory): void }
export interface OutfitPanelOptions {
  onChange(): void;                            // ajout, retrait, matière : la tenue est rechargée dans la vue
  onRecolor(id: string, live: boolean): void;  // couleur : live pendant le glisser (aperçu rapide), définitif au relâcher
}

const fmt = (v: number, digits = 2): string => (Math.abs(v) < 0.005 ? '0' : digits ? v.toFixed(digits).replace(/\.?0+$/, '') : v.toFixed(0));

export function buildOutfitPanel(root: HTMLElement, assets: OutfitAsset[], human: Human, opts: OutfitPanelOptions): OutfitPanel {
  const byId = new Map(assets.map((a) => [a.id, a]));
  const infoOf = (id: string): OutfitAsset | undefined => byId.get(id);
  const expanded = new Set<string>(); // éditeurs de couleur ouverts
  let current: OutfitCategory = 'clothes';

  root.innerHTML = '';
  const tabs = document.createElement('nav'); tabs.className = 'tabs'; tabs.id = 'outfit-tabs';
  const grid = document.createElement('div'); grid.className = 'thumb-grid'; grid.id = 'outfit-grid';
  const worn = document.createElement('div'); worn.id = 'outfit-worn';
  const report = document.createElement('div'); report.className = 'report'; report.id = 'outfit-report';
  root.append(tabs, grid, worn, report);

  for (const c of OUTFIT_CATEGORIES) {
    const b = document.createElement('button'); b.dataset.category = c.id; b.textContent = c.label;
    b.addEventListener('click', () => showCategory(c.id));
    tabs.appendChild(b);
  }

  const thumbs = new Map<string, HTMLButtonElement>();
  for (const a of assets) {
    const b = document.createElement('button'); b.className = 'thumb'; b.dataset.id = a.id; b.dataset.category = a.category; b.title = `${a.label} · ${a.author} (${a.license})`;
    const img = document.createElement('img'); img.alt = ''; img.width = 64; img.height = 64;
    if (a.thumb) void resourceUrl(a.thumb).then((u) => { img.src = u; });
    const lab = document.createElement('span'); lab.textContent = a.label;
    b.append(img, lab);
    b.addEventListener('click', () => { human.outfit = toggleItem(human.outfit, { id: a.id, material: null, color: null }, (id) => infoOf(id)); refresh(); opts.onChange(); });
    thumbs.set(a.id, b);
    grid.appendChild(b);
  }

  function colorEditor(id: string, color: Recolor): HTMLElement {
    const box = document.createElement('div'); box.className = 'color-editor';
    const set = (patch: Partial<Recolor>, live: boolean): void => {
      const item = human.outfit.items.find((i) => i.id === id);
      const next = { ...(item?.color ?? NEUTRAL_RECOLOR), ...patch };
      human.outfit = updateItem(human.outfit, id, { color: isNeutral(next) && next.zone === 'all' ? null : next });
      opts.onRecolor(id, live);
    };
    const rows: [keyof Recolor, string, number, number, number][] = [['hue', 'Teinte', -180, 180, 1], ['saturation', 'Saturation', -1, 1, 0.01], ['lightness', 'Luminosité', -1, 1, 0.01]];
    for (const [key, label, min, max, step] of rows) {
      const row = document.createElement('div'); row.className = 'row';
      const l = document.createElement('label'); l.textContent = label;
      const r = document.createElement('input'); r.type = 'range'; r.min = String(min); r.max = String(max); r.step = String(step); r.value = String(color[key]); r.dataset.key = key; r.setAttribute('aria-label', label + ' ' + (infoOf(id)?.label ?? id));
      if (key === 'hue') r.className = 'hue';
      const v = document.createElement('span'); v.className = 'val'; v.textContent = key === 'hue' ? fmt(color.hue, 0) + '°' : fmt(color[key] as number);
      const show = (): void => { v.textContent = key === 'hue' ? fmt(+r.value, 0) + '°' : fmt(+r.value); };
      r.addEventListener('input', () => { show(); set({ [key]: +r.value }, true); });
      r.addEventListener('change', () => { show(); set({ [key]: +r.value }, false); });
      row.append(l, r, v);
      box.appendChild(row);
    }
    const zoneRow = document.createElement('div'); zoneRow.className = 'row';
    const zl = document.createElement('label'); zl.textContent = 'Zone';
    const zone = document.createElement('select'); zone.className = 'zone';
    for (const [val, text] of [['all', 'Toute la texture'], ['dominant', 'Couleur dominante seulement']]) { const o = document.createElement('option'); o.value = val; o.textContent = text; zone.appendChild(o); }
    zone.value = color.zone;
    zone.addEventListener('change', () => set({ zone: zone.value as Recolor['zone'] }, false));
    const reset = document.createElement('button'); reset.className = 'small ghost'; reset.textContent = 'à zéro'; reset.title = 'Couleur d’origine';
    reset.addEventListener('click', () => { human.outfit = updateItem(human.outfit, id, { color: null }); refresh(); opts.onRecolor(id, false); });
    zoneRow.append(zl, zone, reset);
    box.appendChild(zoneRow);
    return box;
  }

  function renderWorn(): void {
    worn.innerHTML = '';
    const items = human.outfit.items;
    if (!items.length) { const p = document.createElement('p'); p.className = 'hint'; p.textContent = 'Aucun élément porté : clique sur une vignette.'; worn.appendChild(p); return; }
    for (const item of items) {
      const a = infoOf(item.id);
      const row = document.createElement('div'); row.className = 'worn-item'; row.dataset.id = item.id;
      const head = document.createElement('div'); head.className = 'worn-head';
      const img = document.createElement('img'); img.className = 'mini'; img.alt = '';
      if (a?.thumb) void resourceUrl(a.thumb).then((u) => { img.src = u; });
      const lab = document.createElement('span'); lab.className = 'worn-label'; lab.textContent = a?.label ?? item.id;
      head.append(img, lab);
      if (a && a.materials.length) {
        const sel = document.createElement('select'); sel.className = 'mat'; sel.title = 'Matière';
        const o0 = document.createElement('option'); o0.value = ''; o0.textContent = 'd’origine'; sel.appendChild(o0);
        for (const m of a.materials) { const o = document.createElement('option'); o.value = m.id; o.textContent = m.label; sel.appendChild(o); }
        sel.value = item.material ?? '';
        sel.addEventListener('change', () => { human.outfit = updateItem(human.outfit, item.id, { material: sel.value || null }); opts.onChange(); });
        head.appendChild(sel);
      }
      const colored = !!item.color && !(isNeutral(item.color) && item.color.zone === 'all');
      const colorBtn = document.createElement('button'); colorBtn.className = 'small color-toggle' + (colored ? ' active' : ''); colorBtn.textContent = 'Couleur'; colorBtn.title = 'Régler teinte, saturation, luminosité';
      colorBtn.addEventListener('click', () => { if (expanded.has(item.id)) expanded.delete(item.id); else expanded.add(item.id); renderWorn(); });
      const rm = document.createElement('button'); rm.className = 'small ghost remove'; rm.textContent = '×'; rm.title = 'Retirer';
      rm.addEventListener('click', () => { human.outfit = removeItem(human.outfit, item.id); expanded.delete(item.id); refresh(); opts.onChange(); });
      head.append(colorBtn, rm);
      row.appendChild(head);
      if (expanded.has(item.id) || colored) row.appendChild(colorEditor(item.id, item.color ?? NEUTRAL_RECOLOR));
      worn.appendChild(row);
    }
  }

  function showCategory(c: OutfitCategory): void {
    current = c;
    for (const b of tabs.querySelectorAll('button')) b.classList.toggle('active', b.dataset.category === c);
    for (const t of thumbs.values()) t.hidden = t.dataset.category !== c;
  }
  function refresh(): void {
    const wornIds = new Set(human.outfit.items.map((i) => i.id));
    for (const [id, t] of thumbs) t.classList.toggle('worn', wornIds.has(id));
    for (const b of tabs.querySelectorAll('button')) {
      const n = human.outfit.items.filter((i) => infoOf(i.id)?.category === b.dataset.category).length;
      const c = OUTFIT_CATEGORIES.find((x) => x.id === b.dataset.category)!;
      b.textContent = n ? `${c.label} · ${n}` : c.label;
    }
    renderWorn();
  }
  showCategory(current);
  refresh();
  return { refresh, showCategory };
}

/** Texte de bilan de la tenue (élément #outfit-report). */
export function outfitReport(items: number, masked: number, hiddenTriangles: number): string {
  return items ? `${items} élément${items > 1 ? 's' : ''} porté${items > 1 ? 's' : ''} · ${masked} sommets du corps masqués (${hiddenTriangles} triangles non dessinés)` : 'Corps nu : aucun sommet masqué.';
}
