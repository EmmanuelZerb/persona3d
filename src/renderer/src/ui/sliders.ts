// Panneau des curseurs : groupes (onglets), curseurs bipolaires avec valeur numérique, dédoublage gauche/droite.
import type { Human } from '@core/human';
import type { MacroValues } from '@core/macro';
import { clampSlider, type Slider, type SliderCatalog } from '@core/sliders';

export interface SliderPanel { refresh(): void; showGroup(id: string): void }

const fmt = (v: number): string => (Math.abs(v) < 0.005 ? '0' : v.toFixed(2).replace(/\.?0+$/, ''));

export function buildSliderPanel(root: HTMLElement, tabs: HTMLElement, catalog: SliderCatalog, human: Human, onChange: () => void): SliderPanel {
  const groupEls = new Map<string, HTMLElement>();
  const rows: { slider: Slider; update: () => void }[] = [];
  root.innerHTML = ''; tabs.innerHTML = '';

  const valueOf = (s: Slider): number => {
    if (s.kind === 'macro') return human.macro[s.key as keyof Omit<MacroValues, 'race'>];
    if (s.kind === 'race') return human.macro.race[s.key as keyof MacroValues['race']];
    return human.sliders.get(s.id) ?? s.default;
  };
  const setValue = (s: Slider, v: number, side?: 'L' | 'R'): void => {
    v = clampSlider(s, v);
    if (s.kind === 'macro') human.setMacro(s.key as keyof Omit<MacroValues, 'race'>, v);
    else if (s.kind === 'race') human.setRace(s.key as keyof MacroValues['race'], v);
    else if (side) human.setSlider(s.id + '@' + side, v);
    else { human.clearSlider(s.id); if (v !== s.default) human.setSlider(s.id, v); }
    onChange();
  };

  for (const g of catalog.groups) {
    const tab = document.createElement('button');
    tab.textContent = g.label; tab.dataset.group = g.id;
    tab.addEventListener('click', () => showGroup(g.id));
    tabs.appendChild(tab);
    const el = document.createElement('div');
    el.className = 'group'; el.dataset.group = g.id;
    const h = document.createElement('h3');
    h.innerHTML = `<span>${g.label}</span>`;
    const resetBtn = document.createElement('button'); resetBtn.textContent = 'à zéro'; resetBtn.className = 'ghost'; resetBtn.title = 'Remettre ce groupe à ses valeurs neutres';
    resetBtn.addEventListener('click', () => { for (const s of g.sliders) setValue(s, s.default); refresh(); });
    h.appendChild(resetBtn);
    el.appendChild(h);
    for (const s of g.sliders) {
      const row = document.createElement('div');
      row.className = 'slider'; row.dataset.slider = s.id;
      const poles = s.poles ? `<span class="poles">${s.poles[0]} ◂ ▸ ${s.poles[1]}</span>` : (s.kind === 'simple' || s.kind === 'sided') && s.min < 0 ? '<span class="poles">− ◂ ▸ +</span>' : '';
      row.innerHTML = `<div class="lab"><span>${s.label}</span>${poles}</div>`;
      const range = document.createElement('input'); range.type = 'range'; range.min = String(s.min); range.max = String(s.max); range.step = '0.01'; range.setAttribute('aria-label', s.label);
      const num = document.createElement('input'); num.type = 'number'; num.min = String(s.min); num.max = String(s.max); num.step = '0.01';
      const reset = document.createElement('button'); reset.className = 'reset'; reset.textContent = '·'; reset.title = 'Valeur neutre';
      row.append(range, num, reset);
      let sides: { l: HTMLInputElement; r: HTMLInputElement; box: HTMLElement } | null = null;
      if (s.kind === 'sided') {
        const box = document.createElement('div'); box.className = 'sides'; box.hidden = true;
        const l = document.createElement('input'); l.type = 'range'; l.min = range.min; l.max = range.max; l.step = '0.01'; l.title = 'Côté gauche du personnage';
        const r = document.createElement('input'); r.type = 'range'; r.min = range.min; r.max = range.max; r.step = '0.01'; r.title = 'Côté droit du personnage';
        box.append('G', l, 'D', r);
        row.appendChild(box);
        sides = { l, r, box };
        reset.title = 'Valeur neutre (double-clic : dédoubler gauche/droite)';
        reset.addEventListener('dblclick', () => { box.hidden = !box.hidden; if (!box.hidden) { human.setSlider(s.id + '@L', valueOf(s)); human.setSlider(s.id + '@R', valueOf(s)); human.clearSlider(s.id); onChange(); update(); } });
        l.addEventListener('input', () => { human.setSlider(s.id + '@L', +l.value); onChange(); });
        r.addEventListener('input', () => { human.setSlider(s.id + '@R', +r.value); onChange(); });
      }
      const update = (): void => {
        const v = valueOf(s);
        range.value = String(v); num.value = fmt(v);
        row.classList.toggle('changed', Math.abs(v - s.default) > 1e-4);
        if (sides) {
          const l = human.sliders.get(s.id + '@L'); const r = human.sliders.get(s.id + '@R');
          const split = l !== undefined || r !== undefined;
          sides.box.hidden = !split;
          sides.l.value = String(l ?? v); sides.r.value = String(r ?? v);
        }
      };
      range.addEventListener('input', () => { setValue(s, +range.value); update(); });
      num.addEventListener('change', () => { setValue(s, +num.value); update(); });
      reset.addEventListener('click', () => { setValue(s, s.default); update(); });
      rows.push({ slider: s, update });
      el.appendChild(row);
    }
    groupEls.set(g.id, el);
    root.appendChild(el);
  }

  function showGroup(id: string): void {
    for (const [gid, el] of groupEls) el.hidden = gid !== id;
    for (const b of tabs.querySelectorAll('button')) b.classList.toggle('active', b.dataset.group === id);
  }
  function refresh(): void { for (const r of rows) r.update(); }
  showGroup('macro');
  refresh();
  return { refresh, showGroup };
}
