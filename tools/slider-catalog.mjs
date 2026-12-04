// Construit le catalogue des curseurs (resources/sliders.json) à partir de target.json et macro.json
// de MakeHuman, avec des libellés en français.
//
// Un curseur « bipolaire » va de -1 à 1 : négatif → cible « decr/in/down/… », positif → cible opposée.
// Un curseur « simple » va de 0 à 1 (formes de tête, asymétries…). Les curseurs gauche/droite sont
// regroupés en un seul curseur symétrique, dédoublable dans l'interface.

const GROUP_LABELS = {
  macro: 'Principal', head: 'Tête', forehead: 'Front', eyebrows: 'Sourcils', eyes: 'Yeux', nose: 'Nez', cheek: 'Joues', mouth: 'Bouche',
  chin: 'Menton', ears: 'Oreilles', neck: 'Cou', torso: 'Torse', breast: 'Poitrine', stomach: 'Ventre', hip: 'Hanches', buttocks: 'Fessier',
  pelvis: 'Bassin', arms: 'Bras', hands: 'Mains', legs: 'Jambes', feet: 'Pieds', genitals: 'Entrejambe', asym: 'Asymétries', measure: 'Mesures'
};
const FACE_GROUPS = ['head', 'forehead', 'eyebrows', 'eyes', 'nose', 'cheek', 'mouth', 'chin', 'ears', 'neck'];

const WORDS = {
  'scale-horiz': 'largeur', 'scale-vert': 'hauteur', 'scale-depth': 'profondeur', scale: 'taille', 'back-scale-depth': 'profondeur arrière',
  'trans-down-up': 'position haut/bas', 'trans-in-out': 'écartement', 'trans-backward-forward': 'avancée', 'trans-up': 'haut', 'trans-down': 'bas',
  'trans-in': 'vers l’intérieur', 'trans-out': 'vers l’extérieur', 'trans-forward': 'vers l’avant', 'trans-backward': 'vers l’arrière',
  'angle-in-out': 'inclinaison', 'angle-down-up': 'angle', fat: 'graisse', muscle: 'muscle', volume: 'volume', bones: 'ossature', inner: 'intérieur',
  height: 'hauteur', width: 'largeur', length: 'longueur', circ: 'circonférence', diameter: 'diamètre', distance: 'écartement', dist: 'écartement',
  prominent: 'proéminence', prognathism: 'prognathisme', cleft: 'fossette', 'jaw-drop': 'mâchoire tombante', triangle: 'triangulaire',
  lobe: 'lobe', flap: 'décollement', wing: 'repli', 'rot-backward-forward': 'rotation', 'shape-square-round': 'forme carré/rond', 'shape-pointed-triangle': 'forme pointu/triangle',
  nubian: 'bombé', temple: 'tempes', bag: 'poches', 'bag-height': 'hauteur des poches', 'bag-in-out': 'poches (position)', corner1: 'coin externe', corner2: 'coin interne',
  epicanthus: 'épicanthus', eyefold: 'pli de paupière', 'eyefold-angle': 'angle du pli', 'eyefold-concave-convex': 'pli concave/convexe', height1: 'ouverture',
  height2: 'hauteur (bas)', height3: 'hauteur (haut)', push1: 'enfoncement (haut)', push2: 'enfoncement (bas)', 'push1-in-out': 'enfoncement (haut)', 'push2-in-out': 'enfoncement (bas)',
  nostrils: 'narines', 'nostrils-angle': 'angle des narines', 'nostrils-width': 'largeur des narines', flaring: 'évasement', 'curve-concave-convex': 'courbure', hump: 'bosse',
  point: 'pointe', 'point-width': 'largeur de la pointe', width1: 'largeur (base)', width2: 'largeur (milieu)', width3: 'largeur (haut)', septumangle: 'angle de la cloison', 'base-up-down': 'base', compression: 'compression',
  angles: 'commissures', cupidsbow: 'arc de Cupidon', 'cupidsbow-width': 'largeur de l’arc', dimples: 'fossettes', 'laugh-lines': 'rides du sourire', philtrum: 'philtrum',
  lowerlip: 'lèvre inférieure', upperlip: 'lèvre supérieure', ext: 'extrémités', middle: 'milieu', double: 'double menton', vshape: 'forme en V', pectoral: 'pectoraux', dorsi: 'dorsaux',
  'waist-down-up': 'taille (hauteur)', waist: 'taille', navel: 'nombril', pregnant: 'grossesse', tone: 'tonus', bulge: 'bombement', valgus: 'genoux (valgus)', fingers: 'doigts',
  shoulder: 'épaules', upperarm: 'bras', lowerarm: 'avant-bras', upperleg: 'cuisse', lowerleg: 'mollet', upperlegs: 'cuisses', calf: 'mollet', ankle: 'cheville', wrist: 'poignet',
  knee: 'genou', thigh: 'cuisse', napetowaist: 'nuque–taille', waisttohip: 'taille–hanches', underbust: 'sous-poitrine', bust: 'tour de poitrine', hips: 'tour de hanches', 'neck-circ': 'tour de cou',
  nipple: 'mamelon', 'nipple-size': 'taille du mamelon', 'nipple-point': 'pointe du mamelon', firmness: 'fermeté', 'volume-vert': 'volume (vertical)', penis: 'pénis', testicles: 'testicules',
  trans: 'Position', rot: 'Rotation', shape: 'Forme', curve: 'Courbure', greek: 'Nez grec', age: 'Âge', jaw: 'Mâchoire', top: 'Sommet', lowerlegs: 'Mollets', compression: 'Compression', septum: 'Cloison', base: 'Base',
  oval: 'ovale', round: 'rond', rectangular: 'rectangulaire', square: 'carré', diamond: 'losange', triangular: 'triangulaire', invertedtriangular: 'triangle inversé',
  brown: 'sourcil', cheek: 'joue', ear: 'oreille', eye: 'œil', mouth: 'bouche', nose: 'nez', head: 'tête', chin: 'menton', neck: 'cou', torso: 'torse', hip: 'hanche', foot: 'pied', hand: 'main', leg: 'jambe', arm: 'bras', stomach: 'ventre', breast: 'poitrine', forehead: 'front', eyebrows: 'sourcils', buttocks: 'fessier', pelvis: 'bassin'
};
const BIPOLAR_PAIRS = [['decr', 'incr'], ['in', 'out'], ['down', 'up'], ['backward', 'forward'], ['concave', 'convex'], ['less', 'more'], ['square', 'round'], ['pointed', 'triangle'], ['compress', 'uncompress']];
const POLE_LABELS = { compress: 'comprimé', uncompress: 'étiré', decr: '−', incr: '+', in: 'intérieur', out: 'extérieur', down: 'bas', up: 'haut', backward: 'arrière', forward: 'avant', concave: 'concave', convex: 'convexe', less: 'moins', more: 'plus', square: 'carré', round: 'rond', pointed: 'pointu', triangle: 'triangle' };

function frenchLabel(name, group) {
  // name : « nose-scale-horiz-decr-incr », « l-eye-trans-in-out » → libellé sans la partie corporelle et sans les pôles
  let parts = name.split('-').filter((p) => p !== 'l' && p !== 'r');
  const poles = BIPOLAR_PAIRS.find(([a, b]) => parts[parts.length - 2] === a && parts[parts.length - 1] === b);
  if (poles) parts = parts.slice(0, -2);
  if (parts[0] === 'measure') parts = parts.slice(1);
  const bodyParts = ['head', 'nose', 'mouth', 'chin', 'cheek', 'ear', 'eye', 'eyebrows', 'forehead', 'neck', 'torso', 'hip', 'foot', 'hand', 'leg', 'arm', 'stomach', 'breast', 'buttocks', 'pelvis', 'upperarm', 'lowerarm', 'upperleg', 'lowerleg', 'upperlegs', 'brown', 'asym'];
  const prefix = bodyParts.includes(parts[0]) ? parts.shift() : null;
  const tryJoin = (arr) => {
    const out = [];
    let i = 0;
    while (i < arr.length) {
      let found = false;
      for (let len = Math.min(3, arr.length - i); len >= 1; len--) {
        const key = arr.slice(i, i + len).join('-');
        if (WORDS[key]) { out.push(WORDS[key]); i += len; found = true; break; }
      }
      if (!found) { out.push(arr[i]); i++; }
    }
    return out.join(' ');
  };
  let label = tryJoin(parts);
  if (!label) label = WORDS[prefix] || prefix || name;
  else if (prefix && ['upperarm', 'lowerarm', 'upperleg', 'lowerleg', 'upperlegs', 'brown', 'ear', 'eye', 'cheek'].includes(prefix) && !['eyes', 'cheek', 'ears'].includes(group)) label = `${WORDS[prefix]} : ${label}`;
  label = label.charAt(0).toUpperCase() + label.slice(1);
  return label;
}

export function buildSliderCatalog(targetJson, macroJson, targetNames) {
  const have = new Set(targetNames);
  const groups = [];
  // --- macro
  groups.push({
    id: 'macro', label: GROUP_LABELS.macro, face: false, sliders: [
      { id: 'macro.gender', label: 'Genre', kind: 'macro', key: 'gender', min: 0, max: 1, default: 0.5, poles: ['Féminin', 'Masculin'] },
      { id: 'macro.age', label: 'Âge', kind: 'macro', key: 'age', min: 0, max: 1, default: 0.5, poles: ['Bébé', 'Âgé'], marks: { 0: '1 an', 0.1875: '11 ans', 0.5: '25 ans', 1: '90 ans' } },
      { id: 'macro.muscle', label: 'Musculature', kind: 'macro', key: 'muscle', min: 0, max: 1, default: 0.5, poles: ['Peu', 'Très'] },
      { id: 'macro.weight', label: 'Corpulence', kind: 'macro', key: 'weight', min: 0, max: 1, default: 0.5, poles: ['Mince', 'Fort'] },
      { id: 'macro.height', label: 'Taille', kind: 'macro', key: 'height', min: 0, max: 1, default: 0.5, poles: ['Petit', 'Grand'] },
      { id: 'macro.proportions', label: 'Proportions', kind: 'macro', key: 'proportions', min: 0, max: 1, default: 0.5, poles: ['Singulières', 'Idéales'] },
      { id: 'macro.caucasian', label: 'Origine européenne', kind: 'race', key: 'caucasian', min: 0, max: 1, default: 1 / 3 },
      { id: 'macro.african', label: 'Origine africaine', kind: 'race', key: 'african', min: 0, max: 1, default: 1 / 3 },
      { id: 'macro.asian', label: 'Origine asiatique', kind: 'race', key: 'asian', min: 0, max: 1, default: 1 / 3 },
      { id: 'macro.cupsize', label: 'Poitrine (bonnet)', kind: 'macro', key: 'cupsize', min: 0, max: 1, default: 0.5, poles: ['A', 'D'] },
      { id: 'macro.firmness', label: 'Poitrine (fermeté)', kind: 'macro', key: 'firmness', min: 0, max: 1, default: 0.5 }
    ]
  });
  void macroJson;
  // --- micro (target.json)
  for (const [group, def] of Object.entries(targetJson)) {
    if (!def || !def.categories || !def.categories.length) continue;
    const sliders = [];
    for (const cat of def.categories) {
      const o = cat.opposites || {};
      const t = (n) => (n && have.has(`${group}/${n}`) ? `${group}/${n}` : null);
      const label = frenchLabel(cat.name, group);
      if (!cat.opposites) {
        // cible unique (forme de tête, asymétrie…) : curseur simple 0..1
        const only = (cat.targets || []).map(t).filter(Boolean);
        if (only.length === 1) sliders.push({ id: `${group}.${cat.name}`, label, kind: 'simple', min: 0, max: 1, default: 0, neg: null, pos: only[0], poles: null });
        else if (only.length === 2 && only.some((n) => /\/l-/.test(n))) sliders.push({ id: `${group}.${cat.name}`, label, kind: 'sided', min: 0, max: 1, default: 0, neg: { left: null, right: null }, pos: { left: only.find((n) => /\/l-/.test(n)), right: only.find((n) => /\/r-/.test(n)) }, poles: null });
        continue;
      }
      if (cat.has_left_and_right) {
        const neg = { left: t(o['negative-left']), right: t(o['negative-right']) };
        const pos = { left: t(o['positive-left']), right: t(o['positive-right']) };
        const bipolar = !!(neg.left || neg.right);
        sliders.push({ id: `${group}.${cat.name}`, label, kind: 'sided', min: bipolar ? -1 : 0, max: 1, default: 0, neg, pos, poles: polesOf(cat.name) });
      } else {
        const neg = t(o['negative-unsided']);
        const pos = t(o['positive-unsided']);
        if (!neg && !pos) continue;
        sliders.push({ id: `${group}.${cat.name}`, label, kind: 'simple', min: neg ? -1 : 0, max: 1, default: 0, neg, pos, poles: polesOf(cat.name) });
      }
    }
    if (sliders.length) groups.push({ id: group, label: GROUP_LABELS[group] || group, face: FACE_GROUPS.includes(group), sliders });
  }
  const order = ['macro', ...FACE_GROUPS, 'torso', 'breast', 'stomach', 'hip', 'buttocks', 'pelvis', 'arms', 'hands', 'legs', 'feet', 'genitals', 'asym', 'measure'];
  groups.sort((a, b) => order.indexOf(a.id) - order.indexOf(b.id));
  return { groups };
}

function polesOf(name) {
  const parts = name.split('-');
  const pair = BIPOLAR_PAIRS.find(([a, b]) => parts[parts.length - 2] === a && parts[parts.length - 1] === b);
  return pair ? [POLE_LABELS[pair[0]], POLE_LABELS[pair[1]]] : null;
}
