# Persona 3D

Créateur de personnages 3D de bureau, pensé pour des débutants : un corps paramétrique complet
(MakeHuman, domaine public), un visage reconstruit **à partir de deux photos** par un algorithme
classique — **sans IA, sans réseau, sans service externe** —, une **tenue** (vêtements, chaussures,
chapeaux, lunettes, coiffures, tous recolorables en direct) et un export glTF riggé qui s’ouvre
tel quel dans Blender, Unity, Three.js ou Mixamo.

Les photos ne quittent jamais la machine : l’application bloque toute requête réseau au démarrage,
n’apprend rien et n’enregistre rien sur les personnes (le fichier `.p3d.json` ne contient que des
valeurs de curseurs ; la texture n’existe que dans l’export que vous choisissez de faire).

![Ouverture](docs/captures/01-ouverture.png)

## Installer et lancer

```bash
git clone https://github.com/EmmanuelZerb/persona3d.git
cd persona3d
npm install
npm run dev        # lance l’application (Electron)
```

Pour une version empaquetée : `npm run build` puis `npx electron out/main/index.js`.

## Ce que fait la v1

| Étape | Ce qui se passe à l’écran |
| --- | --- |
| **Corps** | Un personnage neutre en 3D, qu’on tourne à la souris. 11 curseurs principaux (genre, âge, musculature, corpulence, taille, proportions, origines, poitrine) et 257 curseurs de détail groupés par zone (tête, front, sourcils, yeux, nez, joues, bouche, menton, oreilles, cou, torse, bras, mains, jambes, pieds…). Tout change en direct, chaque curseur affiche sa valeur et peut être dédoublé gauche/droite (double-clic sur le point de remise à zéro). La taille en mètres est affichée en permanence. |
| **Apparence** | 18 peaux CC0 (3 âges × 3 origines × 2 sexes), 8 couleurs d’yeux, 12 sourcils, 4 cils. |
| **Photos** | On glisse une photo de face et une de profil. Les repères apparaissent (71 points de face, 15 de profil), chaque point se déplace à la souris ; les points blancs sont ceux que l’algorithme n’a pas pu placer et qu’il faut vérifier. La projection du modèle courant est dessinée en bleu par-dessus la photo : on voit ce que l’ajustement corrige. |
| **Ajustement** | Un bouton calcule les curseurs du visage qui rapprochent le mieux le modèle des repères (voir l’algorithme ci-dessous) et affiche l’erreur avant/après en pixels, ainsi que les curseurs les plus modifiés. « Annuler » revient en arrière. |
| **Texture** | Les photos sont projetées sur l’UV de la tête et fondues dans la peau choisie ; luminosité, teinte, force et bord du fondu se règlent en direct, avec un aperçu de la texture. |
| **Export** | Un fichier `.glb` (mètres, Y en haut, regard vers +Z) avec le squelette « jeu » de 53 os (nommage type Unreal, compatible Unity/Mixamo/Three.js) ou le squelette MakeHuman complet (163 os, visage), les poids de peau, la texture intégrée, et les yeux/sourcils/cils attachés à l’os de la tête. |

| Curseurs (nez élargi) | Repères détectés et projection du modèle (bleu) |
| --- | --- |
| ![Curseurs](docs/captures/02-curseurs.png) | ![Repères](docs/captures/03-reperes.png) |

| Ajustement (erreur avant/après, curseurs modifiés) | Texture projetée et aperçu de la peau |
| --- | --- |
| ![Ajustement](docs/captures/04-ajustement.png) | ![Texture](docs/captures/05-texture.png) |

| Le `.glb` exporté, réouvert dans Blender (53 os, texture intégrée) |
| --- |
| ![Blender](docs/captures/07-blender.png) |

> Les photos de ces captures sont des rendus de personnages MakeHuman (voir `tools/render-test-faces.py`) :
> aucune vraie personne n’apparaît dans ce dépôt. Toutes les captures sont produites par le test de bout en bout.

## Ce que fait la v2

| Étape | Ce qui se passe à l’écran |
| --- | --- |
| **Tenue** | Une section « Tenue » avec des vignettes par catégorie : 12 vêtements (tenues décontractées, costume, tailleur, sport, bleu de travail), 6 paires de chaussures, 6 chapeaux, 10 paires de lunettes, 10 coiffures. Un clic habille, un second déshabille ; les vêtements s’empilent, les chaussures, chapeaux, lunettes et cheveux se remplacent. Chaque élément suit le corps quand les curseurs changent (attache MakeHuman `.mhclo` : trois sommets de référence et un décalage mis à l’échelle). |
| **Corps masqué** | Les sommets du corps couverts par un vêtement (`delete_verts` du `.mhclo`) ne sont plus dessinés : pas de peau qui traverse le tissu. Le bilan affiche le nombre de sommets masqués. L’ordre de rendu suit le `z_depth` MakeHuman. |
| **Matières** | 16 matières alternatives CC0 pour le costume et la tenue décontractée 1 (kaki, chemise rouge…), 38 pour les coiffures (noir, roux, platine, violet…), choisies dans une liste à côté de l’élément porté. |
| **Recoloration** | Pour chaque élément porté : teinte (−180° à 180°), saturation et luminosité, appliquées à la texture en direct pendant le glisser (version réduite) puis en pleine résolution au relâcher ; une option « couleur dominante seulement » limite l’effet à la zone de la teinte principale (masque par proximité de teinte, bord adouci) : on change la couleur d’une chemise sans toucher au jean. Calcul pur dans `src/core/recolor.ts`, testé sur des tableaux de pixels. |
| **Peaux** | 20 peaux CC0 de plus (38 en tout) : variantes eurasiennes, rousses, taches de rousseur, bronzées, combinaisons peintes… |
| **Export** | Les vêtements, chaussures, chapeaux, lunettes et cheveux partent dans le `.glb` : un nœud par élément, lié au même squelette avec les poids de peau hérités du corps (poids du sommet de référence le plus fort de chaque sommet du vêtement), textures recolorées intégrées, faces du corps masquées retirées. Dans Blender, chaque pièce est un objet séparé avec son modificateur Armature. |

| Tenue : vêtement, chaussures, coiffure, lunettes | Matière alternative (cheveux roux) et recoloration du vêtement |
| --- | --- |
| ![Tenue](docs/captures/08-tenue.png) | ![Recoloration](docs/captures/09-recoloration.png) |

| Le `.glb` habillé, réouvert dans Blender (tenue et cheveux skinnés) |
| --- |
| ![Blender tenue](docs/captures/10-blender-tenue.png) |

### Limites connues de la v2

- Les vêtements sont des maillages MakeHuman attachés au corps : sur des morphologies extrêmes (très forte
  corpulence, muscles au maximum), le corps peut ressortir aux bords des manches ou du col. Le masquage
  `delete_verts` règle l’essentiel, pas tout.
- Les coiffures sont des cartes à alpha dessinées par découpe (test d’alpha et *alpha-to-coverage*), sans tri
  de transparence : les mèches ont un bord net plutôt qu’un dégradé.
- Les cartes de normales et d’occlusion des packs ne sont pas reprises (poids du dépôt) ; les matières sont
  réduites à leur texture de couleur.
- La recoloration par « couleur dominante » dépend de la texture : sur une texture déjà grise, aucune zone n’est
  trouvée et rien ne change (c’est indiqué par un réglage sans effet, pas par une erreur).

## Comment marche l’ajustement (sans IA)

1. **Repères de face.** [clmtrackr](https://github.com/auduno/clmtrackr) (MIT) détecte 71 points
   avec un *modèle local contraint* : un modèle statistique de forme (ACP) et des filtres de
   réponse par patch, entraînés une fois pour toutes et embarqués dans la bibliothèque. Il tourne
   dans l’application, sur une copie réduite de la photo, jusqu’à convergence. Si le visage n’est
   pas trouvé, on trace un cadre et la forme moyenne y est posée ; dans tous les cas les points se
   corrigent à la main.
2. **Repères de profil.** Le fond est estimé sur le bord de l’image côté nez ; pour chaque ligne on
   prend le premier pixel qui s’en écarte : c’est la silhouette. Ses extrema (pointe du nez, creux
   sous le nez, lèvres, sillon, menton, racine du nez, front) donnent les repères ; les autres
   (œil, sourcil, oreille) sont estimés par proportions et marqués en blanc.
3. **Correspondance avec le modèle.** Chaque repère est associé à un sommet du maillage hm08.
   Une première association est dérivée géométriquement (`tools/landmarks-hm08.mjs` : marge des
   paupières là où s’attachent les cils, bord supérieur du proxy sourcil, extrema du profil médian,
   ailes du nez, bords des lèvres, silhouette de face par secteur angulaire), puis **calibrée sur des
   rendus MakeHuman** (`tools/calibrate-landmarks.mjs`) : trois personnages synthétiques de
   morphologie connue sont rendus par Blender, qui écrit aussi la position exacte de chaque sommet
   dans l’image ; les repères détectés sur ces rendus sont alors reliés au sommet visible le plus
   proche, en retenant pour chaque repère le sommet le plus cohérent sur les trois sujets
   (`tools/landmarks-calibrated.json`, relu par la conversion).
4. **Moindres carrés.** Les cibles MakeHuman sont linéaires : la position d’un repère est
   `base + Σ sₖ·Δₖ`. On cherche les valeurs de curseurs `sₖ ∈ [−1, 1]` qui minimisent l’écart en
   pixels entre les repères projetés et les repères observés, pour la face (plan x, y) et le profil
   (plan z, y). À chaque itération : une similitude 2D (échelle, rotation, translation) est
   ré-estimée par Procrustes pour chaque photo, puis un pas de Gauss-Newton résout le système
   linéaire régularisé `(JᵀWJ + λI) Δs = JᵀW r − λ s` (Cholesky), avec dérivée dépendant du signe
   pour les curseurs bipolaires (cible « − » ou « + »), et bornes par projection. Le curseur
   « Fidélité ↔ prudence » est `λ`.
5. **Texture.** Pour chaque triangle de la zone du visage, la portion de photo correspondante est
   dessinée sur l’UV (transformation affine triangle → triangle, API Canvas), pondérée par
   l’orientation de la normale (face : n·z ; profil : |n·x|, photo en miroir pour l’autre côté).
   Un masque adouci limite le fondu, la couleur moyenne est égalisée avec la peau choisie.

Tout est déterministe et visible : les repères, la projection du modèle avant/après, l’erreur en
pixels, les curseurs modifiés, la texture produite.

### Limites connues de la v1

- La qualité dépend d’abord des repères : sur une photo nette, de face, bien éclairée, clmtrackr est
  précis ; sinon il faut corriger les points à la main (ils sont faits pour ça). Sur les rendus
  synthétiques du dépôt, le détecteur place mal les yeux et le contour, ce que le test de bout en bout
  corrige comme le ferait l’utilisateur.
- Les curseurs MakeHuman sont redondants (plusieurs élargissent le nez) : l’ajustement trouve une forme,
  pas des valeurs uniques ; le curseur « Fidélité ↔ prudence » règle la liberté qu’on lui laisse.
- La texture ne couvre que l’avant du visage (zone UV « face » de MakeHuman) : les côtés et le crâne
  gardent la peau CC0 choisie, avec un fondu réglable.

## Données et licences

- **Code** : MIT (voir `LICENSE`).
- **MakeHuman** (maillage hm08, 1258 cibles de morphologie, squelettes, peaux, yeux, sourcils, cils,
  vêtements, chaussures, chapeaux, coiffures « système ») : CC0 1.0, publiées par Data Collection AB,
  Joel Palmius et Jonas Hauquier, distribuées avec l’extension [MPFB](https://static.makehumancommunity.org/mpfb.html)
  pour Blender. Converties par `tools/convert-mpfb.mjs` en ressources compactes (`resources/`, voir `resources/CREDITS.md`).
- **Communauté MakeHuman** (lunettes, chapeaux, matières alternatives, peaux supplémentaires) : CC0 1.0,
  licence déclarée par chaque auteur sur makehumancommunity.org et lue dans l’index des packs MPFB
  (`packs/*.json`) ; les auteurs sont listés dans `resources/CREDITS.md`. Les actifs sous une autre licence
  sont ignorés par la conversion.
- **clmtrackr** (détection des repères de face) : MIT, Audun Mathias Øygard. **three.js** : MIT.
  **Electron, Vite, electron-vite, Vitest, Playwright** : MIT.
- Aucun actif sous droit d’auteur n’est embarqué ; les visages de test sont synthétiques.

## Développement

```bash
npm run convert    # régénère resources/ depuis l’installation MPFB de Blender (macOS, sips)
npm run typecheck
npm test           # vitest + couverture (src/core, seuil 80 %)
npm run e2e        # construit l’app et joue le parcours complet dans Electron (Playwright)
```

Le parcours de bout en bout ouvre l’application, règle des curseurs, charge les deux photos de test
(`tests/fixtures/synth_*.png`), détecte, ajuste, projette, exporte `tests/e2e/output/personnage.glb`
et vérifie sa structure ; puis il habille le personnage (vêtement, chaussures, coiffure, lunettes),
change une matière, recolore, exporte `tests/e2e/output/personnage-tenue.glb` et vérifie que chaque
élément est un nœud skinné. `tools/check-glb-blender.py` ouvre ensuite ces fichiers dans Blender et rend
`docs/captures/07-blender.png` et `docs/captures/10-blender-tenue.png` (squelette + textures) :

```bash
/Applications/Blender.app/Contents/MacOS/Blender -b --python tools/check-glb-blender.py -- tests/e2e/output/personnage-tenue.glb docs/captures/10-blender-tenue.png
```

### Architecture

```
src/core/      calcul pur, testé (vitest) : pack.ts (conteneur binaire), basemesh.ts, targets.ts,
               macro.ts, sliders.ts, human.ts, rig.ts, proxy.ts (attache .mhclo, poids de peau hérités),
               outfit.ts (empilement, masque delete_verts), recolor.ts (HSL, zone de teinte), linalg.ts,
               facefit.ts, profile.ts, texture.ts, gltf.ts, landmarks.ts
src/renderer/  interface (DOM + three.js) : viewer.ts, ui/sliders.ts, ui/outfit.ts, ui/photo.ts, detect.ts, main.ts
src/main/      processus Electron (fenêtre, fichiers, blocage réseau) ; src/preload/ pont IPC
tools/         conversion des données MPFB, dérivation des repères, rendu des visages de test, contrôle Blender
resources/     données CC0 converties (≈ 95 Mo : 23 Mo de cibles, 26 Mo de peaux, 30 Mo de textures de tenue)
```

## Feuille de route

- **v1** : corps paramétrique, visage photo, export glTF riggé.
- **v2** (ce dépôt) : vêtements, cheveux, peaux supplémentaires, accessoires, recoloration.
- **v3** : pose à la souris, bibliothèque de poses (assis, debout, marche), import d’animations.
- **v4** : sculpture à la brosse.
