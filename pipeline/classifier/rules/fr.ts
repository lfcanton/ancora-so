/** French rules (row D10a). Matched on the folded form: `conceptrice` stays, `ingénieur` is `ingenieur`, `d'` keeps its apostrophe. */
import { amb, exc, inc, productPhraseRows, NOT_UI_AFTER, UXUI, WORD } from './build.ts';
import type { RuleRow } from '../types.ts';

const DSG = '(?:concepteurs?|conceptrices?|designers?|designeuses?)';

export const FR_RULES: readonly RuleRow[] = [
  ...productPhraseRows('fr', 'product', 'concepteur-produit', `${DSG} (?:de |du )?produits?|design (?:de |du )?produits?`, ['Concepteur produit', 'Designer Produit', 'Conceptrice de produits', 'Responsable design produit'], ['Concepteur produit digital', 'Conceptrice de produit numérique', 'Designer produit UX', 'Designer produit (H/F) - App mobile']),
  inc('fr', 'uxui', 'concepteur-ux', `${DSG} ${UXUI}|${DSG} (?:d')?(?:interfaces?|experiences?(?: utilisateurs?)?)|design (?:d')?(?:ux|ui|interfaces?|experience utilisateur)`, ['Concepteur UX', 'Designer UX/UI', "Concepteur d'interface", "Designer d'expérience utilisateur"]),
  inc('fr', 'interaction', 'concepteur-interaction', `${DSG} (?:d')?interactions?|design d'interactions?`, ["Concepteur d'interaction", 'Designer interaction']),
  inc('fr', 'research', 'chercheur-ux', 'chercheu(?:r|se|rs|ses) (?:ux|utilisateurs?)|recherche utilisateurs?', ['Chercheur UX', 'Chercheuse utilisateurs', 'Recherche utilisateurs']),
  inc('fr', 'content', 'concepteur-contenu', `${DSG} (?:de )?contenus?|redact(?:eur|rice) ux`, ['Concepteur de contenu', 'Rédactrice UX']),
  inc('fr', 'systems', 'systeme-de-design', 'systemes? de design', ['Chef de projet système de design', 'Systèmes de design'], { no: ['Système designer'] }),
  inc('fr', 'service', 'concepteur-service', `${DSG} (?:de )?services?|design de services?`, ['Concepteur de service', 'Designer de services']),

  amb('fr', 'designeuse', 'designeuses?', ['Designeuse', 'Designeuse senior']),
  amb('fr', 'concepteur', 'concepteurs?|conceptrices?', ['Concepteur', 'Conceptrice senior'], { note: 'a bare concepteur: any kind of designer, never a role by itself' }),
  amb('fr', 'creatif', 'creati(?:f|fs|ve|ves)', ['Directeur Créatif', 'Créative'], { no: ['Créativité'] }),
  amb('fr', 'chercheur', 'chercheu(?:r|se|rs|ses)', ['Chercheur', 'Chercheuse']),

  exc('fr', 'engineering', 'ingenieur', 'ingenieure?s?|ingenierie|developpeu(?:r|se|rs|ses)|programmeu(?:r|se|rs|ses)', ['Ingénieur logiciel', 'Développeuse Front', 'Ingénieure R&D'], { no: ['Développementiel'] }),
  exc('fr', 'sales', 'ventes', 'ventes?|commercial(?:e|es|aux)?|vendeu(?:r|se|rs|ses)', ['Responsable des ventes', 'Commercial B2B', 'Vendeuse'], { no: ['Commercialisation'] }),
  exc('fr', 'marketing', 'marketing', 'communication|reseaux sociaux|community manager', ['Responsable communication', 'Chargé de communication', 'Community Manager'], { no: ['Marketplace'] }),
  exc('fr', 'recruiting', 'recruteur', 'recruteu(?:r|se|rs|ses)|recrutement', ['Recruteuse IT', 'Chargé de recrutement'], { no: ['Recrue'] }),
  exc('fr', 'graphic', 'graphiste', 'graphistes?|infographistes?|graphiques?', ['Graphiste', 'Infographiste 3D', 'Designer graphique'], { no: ['Graphite'] }),
  exc('fr', 'brand', 'marque', 'marques?', ['Responsable marque', 'Directrice des marques'], { no: ['Marquer'] }),
  exc('fr', 'motion-art', 'animation', `animation|animateu(?:r|rs)|illustrat(?:eur|rice)s?|photograph${WORD}`, ['Designer animation', 'Animateur 3D', 'Illustratrice', 'Photographe'], { no: ['Emotion'] }),
  exc('fr', 'physical', 'industriel', `industriel(?:le)?s?|interieurs?|mode|textile|bijou${WORD}|mobilier|mecanique|electri${WORD}|electronique|architectes?|cao|dao|automobile`, ['Designer industriel', "Designer d'intérieur", 'Styliste mode', 'Dessinateur CAO'], { no: ['Moderne'] }),
  exc('fr', 'admin', 'comptable', `comptab${WORD}|finances?|financier(?:e|s|es)?|juridique|juriste|avocat(?:e|s|es)?|administrati(?:f|fs|ve|ves)|ressources humaines|paie`, ['Comptable', 'Juriste', 'Assistante administrative'], { no: ['Paiement'] }),
  exc('fr', 'game', 'jeux', 'jeux? video|jeu video|jeux', ['Game Designer jeux vidéo', 'Concepteur de jeux'], { no: ['Jeunesse'] }),

  // ---- exclude: a design phrase names the subject or the audience of ANOTHER job, or the title says the product is physical (D10a-1, D10a-2) ----
  exc('fr', 'engineering', 'logiciel', 'logiciels?|informatique', ["Concepteur logiciel UX", "Responsable informatique"], { no: ["Logicielle Lead"] }),
  exc('fr', 'quality', 'qualite', 'qualite|testeu(?:r|se|rs|ses)', ["Technicien qualité UX/UI", "Testeur logiciel (H/F)"], { no: ["Qualifie Lead"] }),
  exc('fr', 'analytics', 'business-intelligence', 'analyste (?:de )?(?:donnees|bi|metier)|decisionnel', ["Analyste BI", "Analyste métier", "Analyste données, Design System"], { no: ["Analystes Lead"] }),
  exc('fr', 'people', 'talents', 'talents?|people operations', ["Responsable talents, Design produit", "Talent Partner"], { no: ["Talentueux Lead"] }),
  exc('fr', 'assistant', 'assistant', 'assistantes?|assistants? (?:de|du|des|d\')|secretaires?|coordinat(?:eur|rice)s? (?:d\')?equipes?', ["Assistant du Concepteur produit", "Assistante de direction", "Coordinatrice d'équipe design produit"], { no: ["Assistance Lead"] }),
  exc('fr', 'customer', 'service-client', 'service client|relation client|support client|succes client|onboarding client|charge(?:e|s|es)? de comptes?|gestionnaire de comptes?', ["Responsable service client, UX", "Chargé de compte Design produit"], { no: ["Clientele Lead"] }),
  exc('fr', 'education', 'formateur', 'formateu(?:r|rs|se|ses)|enseignant(?:e|s|es)?|professeu(?:r|rs|re)|instructeu(?:r|rs|rice|rices)|ateliers?|formation|cours|bootcamps?|mentor(?:s|e|es)?|facilitateu(?:r|rs|rice|rices)', ["Formateur UX/UI", "Professeure design produit", "Animateur d'atelier design", "Mentor UX"], { no: ["Coursier Lead", "Formations Lead"] }),
  exc('fr', 'study', 'participant', 'participant(?:e|s|es)?|medecins?|docteurs?|cliniques?', ["Participant étude UX", "Médecin, Recherche utilisateurs"], { no: ["Participation Lead"] }),
  exc('fr', 'records', 'gestion-documentaire', 'gestion documentaire|records management|archivistes?', ["Architecte de l'information, Gestion documentaire", "Archiviste"], { no: ["Gestionnaire Lead"] }),
  exc('fr', 'physical-evidence', 'preuve-physique', `physiques?|electromenager|hydrauliques?|pneumatiques?|cuisines?|cnc|usinage|soudure|outillage|serrurerie|vannes?|luminaires?|eclairage|assemblage|(?<!(?:ui|ux|design|systeme) )composants?${NOT_UI_AFTER}|tolerie|plastiques?|injection|velos?|bicyclettes?|meubles?|machines?|grues?|moulages?|moules?`, ["Concepteur de produits - Serrurerie", "Concepteur produit physique", "Concepteur produit - Usinage CNC", "Designer produit électroménager", "Concepteur de produit - Composants", "Concepteur de produits – Vélos", "Concepteur produit - Meubles", "Concepteur de produits - Machines", "Concepteur produit - Grues", "Concepteur produit - Moulage"], { no: ["Physiquement Lead"] }),
];
