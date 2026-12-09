import type { Card } from '../types';
import { getSetReleaseYear, SET_OFFICIAL_NAMES_PT } from '../utils/setMetadata';
import { ensureSetInCatalog, getCachedSetsList } from './tcgSetsService';
import nationalPokemonList from '../data/pokemon_national.json';

export interface CardLookupResult {
  id: string;
  namePt: string;
  nameEn: string;
  setCode: string;
  setName: string;
  cardNumber: string;
  totalInSet: string;
  category: 'Pokémon' | 'Trainer' | 'Energy';
  colorCode: string;
  colorName: string;
  rarityCode: string;
  rarityName: string;
  imageUrl: string;
  hp?: number;
  types?: string[];
  isPromo?: boolean;
}

export interface ParsedQuery {
  name: string;
  number?: string;
  total?: string;
  setHint?: string;
  isPromo?: boolean;
}

export interface LookupCardOptions {
  isPromo?: boolean;
  promoSet?: string;
}

const SET_ID_TO_CODE: Record<string, string> = {
  // Celebração de 30 Anos (2026)
  '30th': '30TH',
  '30th-c': '30TH-C',
  '30c': '30TH',

  // Megaevolução (2025-2026)
  'me01': 'ME01', 'me1': 'ME01',
  'me02': 'ME02', 'me2': 'ME02',
  'me02.5': 'ME02.5', 'me2.5': 'ME02.5',
  'me03': 'ME03', 'me3': 'ME03',
  'me04': 'ME04', 'me4': 'ME04',
  'me05': 'ME05', 'me5': 'ME05',
  'me06': 'ME06', 'me6': 'ME06',
  'me07': 'ME07', 'me7': 'ME07',
  'me08': 'ME08', 'me8': 'ME08',
  'me09': 'ME09', 'me9': 'ME09',
  'me10': 'ME10',
  'mee': 'MEE',
  'mep': 'MEP',

  // Promo Sets
  'svp': 'SVP',
  'swshp': 'SWSHP',
  'smp': 'SMP',
  'xyp': 'XYP',
  'bwp': 'BWP',
  'dpp': 'DPP',
  'hgssp': 'HGSSP',
  'np': 'NP',
  'basep': 'PR',
  'miscp': 'MISCP',
  'sve': 'SVE',

  // Scarlet & Violet & SWSH
  'swsh10.5': 'PGO',
  'sv01': 'SVI',
  'sv1': 'SVI',
  'sv02': 'PAL',
  'sv2': 'PAL',
  'sv03': 'OBF',
  'sv3': 'OBF',
  'sv03.5': 'MEW',
  'sv3.5': 'MEW',
  'sv04': 'PAR',
  'sv4': 'PAR',
  'sv04.5': 'PAF',
  'sv4.5': 'PAF',
  'sv05': 'TEF',
  'sv5': 'TEF',
  'sv06': 'TWM',
  'sv6': 'TWM',
  'sv06.5': 'SFA',
  'sv6.5': 'SFA',
  'sv07': 'SCR',
  'sv7': 'SCR',
  'sv08': 'SSP',
  'sv8': 'SSP',
  'sv08.5': 'PRE',
  'sv8.5': 'PRE',
  'sv09': 'JTG',
  'sv9': 'JTG',
  'sv10': 'DRI',
  'dri': 'DRI',
  'sv10.5w': 'WHT',
  'sv10.5b': 'BLK',
  'swsh1': 'SSH',
  'swsh2': 'RCL',
  'swsh3': 'DAA',
  'swsh3.5': 'CPA',
  'swsh4': 'VIV',
  'swsh4.5': 'SHF',
  'swsh5': 'BST',
  'swsh6': 'CRE',
  'swsh7': 'EVS',
  'swsh7.5': 'CEL',
  'swsh8': 'FST',
  'swsh9': 'BRS',
  'swsh10': 'ASR',
  'swsh11': 'LOR',
  'swsh12': 'SIT',
  'swsh12.5': 'CRZ',
  'sm1': 'SUM',
  'sm2': 'GRI',
  'sm3': 'BUS',
  'sm3.5': 'SLG',
  'sm4': 'CIN',
  'sm5': 'UPR',
  'sm6': 'FLI',
  'sm7': 'CES',
  'sm7.5': 'DRM',
  'sm8': 'LOT',
  'sm9': 'TEU',
  'sm10': 'UNB',
  'sm11': 'UNM',
  'sm11.5': 'HIF',
  'sm12': 'CEC'
};

// Reverse mapping: Set Code -> TCGdex Set ID
const SET_CODE_TO_TCGDEX_ID: Record<string, string> = {};
for (const [tcgdexId, code] of Object.entries(SET_ID_TO_CODE)) {
  const upperCode = code.toUpperCase();
  if (!SET_CODE_TO_TCGDEX_ID[upperCode] || tcgdexId.includes('0')) {
    SET_CODE_TO_TCGDEX_ID[upperCode] = tcgdexId;
  }
}

const RARITY_MAP: Record<string, string> = {
  'comum': 'C',
  'common': 'C',
  'incomum': 'U',
  'uncommon': 'U',
  'rara': 'R',
  'rare': 'R',
  'rara holo': 'RH',
  'rare holo': 'RH',
  'ultra rara': 'RU',
  'ultra rare': 'RU',
  'rara holo gx': 'RU',
  'rara holo v': 'RU',
  'rara ultra': 'RU',
  'dupla rara': 'RD',
  'double rare': 'RD',
  'ilustração rara': 'IR',
  'illustration rare': 'IR',
  'ilustração rara especial': 'S',
  'special illustration rare': 'S',
  'hiper rara': 'S',
  'hyper rare': 'S',
  'rara secreta': 'S',
  'secreta rara': 'S',
  'secret rare': 'S',
  'rara futurista': '30th',
  'futuristic rare': '30th',
  'futuristic': '30th',
  'promo': 'R',
  'promocional': 'R',
  'promo rare': 'R',
  'black star promo': 'R'
};

const TYPE_MAP: Record<string, { code: string; name: string }> = {
  'planta': { code: 'G', name: 'Grass' },
  'grama': { code: 'G', name: 'Grass' },
  'grass': { code: 'G', name: 'Grass' },
  'fogo': { code: 'R', name: 'Fire' },
  'fire': { code: 'R', name: 'Fire' },
  'água': { code: 'W', name: 'Water' },
  'agua': { code: 'W', name: 'Water' },
  'water': { code: 'W', name: 'Water' },
  'elétrico': { code: 'L', name: 'Lightning' },
  'eletrico': { code: 'L', name: 'Lightning' },
  'raio': { code: 'L', name: 'Lightning' },
  'raios': { code: 'L', name: 'Lightning' },
  'lightning': { code: 'L', name: 'Lightning' },
  'psíquico': { code: 'P', name: 'Psychic' },
  'psiquico': { code: 'P', name: 'Psychic' },
  'psychic': { code: 'P', name: 'Psychic' },
  'luta': { code: 'F', name: 'Fighting' },
  'lutador': { code: 'F', name: 'Fighting' },
  'combate': { code: 'F', name: 'Fighting' },
  'fighting': { code: 'F', name: 'Fighting' },
  'escuridão': { code: 'D', name: 'Darkness' },
  'escuridao': { code: 'D', name: 'Darkness' },
  'sombrio': { code: 'D', name: 'Darkness' },
  'noturno': { code: 'D', name: 'Darkness' },
  'dark': { code: 'D', name: 'Darkness' },
  'darkness': { code: 'D', name: 'Darkness' },
  'metal': { code: 'M', name: 'Metal' },
  'aço': { code: 'M', name: 'Metal' },
  'aco': { code: 'M', name: 'Metal' },
  'steel': { code: 'M', name: 'Metal' },
  'fada': { code: 'Y', name: 'Fairy' },
  'fairy': { code: 'Y', name: 'Fairy' },
  'dragão': { code: 'O', name: 'Dragon' },
  'dragao': { code: 'O', name: 'Dragon' },
  'dragon': { code: 'O', name: 'Dragon' },
  'incolor': { code: 'C', name: 'Colorless' },
  'colorless': { code: 'C', name: 'Colorless' }
};

const TRAINER_TRANSLATIONS_EN_TO_PT: Record<string, string> = {
  'switch': 'Substituição',
  'ultra ball': 'Ultra Bola',
  'poké pad': 'Poké Bloco',
  'poke pad': 'Poké Bloco',
  'professor\'s research': 'Pesquisa de Professores',
  'boss\'s orders': 'Ordens da Chefia',
  'rare candy': 'Doce Raro',
  'energy retrieval': 'Recuperação de Energia',
  'super rod': 'Supervara',
  'nest ball': 'Bola Ninho',
  'buddy-buddy poffin': 'Poffin de Companheirismo',
  'earthen vessel': 'Vaso Terrestre',
  'counter catcher': 'Pegador de Reversão',
  'night stretcher': 'Maca Noturna'
};

const TRAINER_TRANSLATIONS_PT_TO_EN: Record<string, string> = {
  'substituicao': 'Switch',
  'substituição': 'Switch',
  'ultra bola': 'Ultra Ball',
  'poke bloco': 'Poké Pad',
  'poké bloco': 'Poké Pad'
};

function stripAccents(str: string): string {
  return (str || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '');
}

/**
 * Translates known English card names or prefixes (e.g. Alolan, Hisuian) to Portuguese.
 */
function translateNameToPt(nameEn: string): string {
  if (!nameEn) return '';
  const lower = nameEn.toLowerCase().trim();
  if (TRAINER_TRANSLATIONS_EN_TO_PT[lower]) {
    return TRAINER_TRANSLATIONS_EN_TO_PT[lower];
  }

  if (nameEn.startsWith('Alolan ')) {
    return nameEn.replace('Alolan ', '') + ' de Alola';
  }
  if (nameEn.startsWith('Galarian ')) {
    return nameEn.replace('Galarian ', '') + ' de Galar';
  }
  if (nameEn.startsWith('Hisuian ')) {
    return nameEn.replace('Hisuian ', '') + ' de Hisui';
  }
  if (nameEn.startsWith('Paldean ')) {
    return nameEn.replace('Paldean ', '') + ' de Paldea';
  }

  return nameEn;
}

interface SetSearchEntry {
  tcgdexId: string;
  code: string;
  namesNorm: string[];
  officialCards?: number;
}

let cachedLiveSetsEntries: SetSearchEntry[] | null = null;
let liveSetsPromise: Promise<SetSearchEntry[]> | null = null;

/**
 * Builds a comprehensive list of known + dynamically synced sets so queries can match
 * any collection name (e.g., "Reinado Delta", "Delta Reign", "Escuridão Absoluta", "XY Trainer Kit") or code ("ME06").
 */
function buildSetSearchEntries(
  extraSets?: Array<{ id: string; code: string; namePt?: string; nameEn?: string; officialCards?: number }>
): SetSearchEntry[] {
  const map = new Map<string, SetSearchEntry>();

  const addEntry = (tcgdexId: string, code: string, names: (string | undefined)[], officialCards?: number) => {
    const idClean = tcgdexId.trim().toLowerCase();
    const codeClean = code.trim().toUpperCase();
    if (!idClean) return;

    const existing = map.get(idClean) || { tcgdexId: idClean, code: codeClean, namesNorm: [] };
    if (officialCards && !existing.officialCards) {
      existing.officialCards = officialCards;
    }
    for (const n of names) {
      if (!n) continue;
      const norm = stripAccents(n.toLowerCase().trim());
      if (norm.length >= 2 && !existing.namesNorm.includes(norm)) {
        existing.namesNorm.push(norm);
      }
    }
    map.set(idClean, existing);
  };

  // 1. From SET_ID_TO_CODE + SET_OFFICIAL_NAMES_PT
  for (const [id, code] of Object.entries(SET_ID_TO_CODE)) {
    const ptName = SET_OFFICIAL_NAMES_PT[code] || SET_OFFICIAL_NAMES_PT[id.toUpperCase()];
    addEntry(id, code, [ptName, code, id]);
  }

  // 2. Hardcoded English / Portuguese aliases for recent expansions & Trainer Kits
  addEntry('me06', 'ME06', ['Reinado Delta', 'Delta Reign', 'ME06', 'ME6']);
  addEntry('me05', 'ME05', ['Escuridão Absoluta', 'Pitch Black', 'ME05', 'ME5']);
  addEntry('me04', 'ME04', ['Caos Ascendente', 'Chaos Rising', 'ME04', 'ME4']);
  addEntry('me03', 'ME03', ['Equilíbrio Perfeito', 'Perfect Order', 'ME03', 'ME3']);
  addEntry('me02.5', 'ME02.5', ['Heróis Excelsos', 'Ascended Heroes', 'ME02.5', 'ME2.5']);
  addEntry('me02', 'ME02', ['Fogo Fantasmagórico', 'Phantasmal Flames', 'ME02', 'ME2']);
  addEntry('me01', 'ME01', ['Megaevolução', 'Mega Evolution', 'ME01', 'ME1']);
  addEntry('30th', '30TH', ['Celebração de 30 Anos', '30 Anos', '30th']);

  // Trainer Kits aliases (30-card half decks — EN-only on TCGdex)
  addEntry('tk-xy-latio', 'TK-XY-LATIO', ['XY Trainer Kit (Latios)', 'XY Trainer Kit Latios', 'Trainer Kit Latios', 'TK8O', 'tk-xy-latio'], 30);
  addEntry('tk-xy-latia', 'TK-XY-LATIA', ['XY Trainer Kit (Latias)', 'XY Trainer Kit Latias', 'Trainer Kit Latias', 'TK8A', 'tk-xy-latia'], 30);
  addEntry('tk-xy-b', 'TK-XY-B', ['XY Trainer Kit (Bisharp)', 'XY Trainer Kit Bisharp', 'Trainer Kit Bisharp', 'tk-xy-b'], 30);
  addEntry('tk-xy-w', 'TK-XY-W', ['XY Trainer Kit (Wigglytuff)', 'XY Trainer Kit Wigglytuff', 'Trainer Kit Wigglytuff', 'tk-xy-w'], 30);
  addEntry('tk-xy-n', 'TK-XY-N', ['XY Trainer Kit (Noivern)', 'XY Trainer Kit Noivern', 'Trainer Kit Noivern', 'tk-xy-n'], 30);
  addEntry('tk-xy-sy', 'TK-XY-SY', ['XY Trainer Kit (Sylveon)', 'XY Trainer Kit Sylveon', 'Trainer Kit Sylveon', 'tk-xy-sy'], 30);
  addEntry('tk-xy-p', 'TK-XY-P', ['XY Trainer Kit (Pikachu Libre)', 'Trainer Kit Pikachu Libre', 'tk-xy-p'], 30);
  addEntry('tk-xy-su', 'TK-XY-SU', ['XY Trainer Kit (Suicune)', 'Trainer Kit Suicune', 'tk-xy-su'], 30);
  addEntry('tk-sm-l', 'TK-SM-L', ['Sun & Moon Trainer Kit (Lycanroc)', 'Trainer Kit Lycanroc', 'tk-sm-l'], 30);
  addEntry('tk-sm-r', 'TK-SM-R', ['Sun & Moon Trainer Kit (Alolan Raichu)', 'Trainer Kit Alolan Raichu', 'tk-sm-r'], 30);
  addEntry('tk-bw-e', 'TK-BW-E', ['Black & White Trainer Kit (Excadrill)', 'Trainer Kit Excadrill', 'tk-bw-e'], 30);
  addEntry('tk-bw-z', 'TK-BW-Z', ['Black & White Trainer Kit (Zoroark)', 'Trainer Kit Zoroark', 'tk-bw-z'], 30);

  // Promo expansions aliases
  addEntry('mep', 'MEP', ['Megaevolução Promos', 'Mega Evolution Promos', 'MEP Promos', 'MEP']);
  addEntry('svp', 'SVP', ['Escarlate e Violeta Promos', 'Scarlet & Violet Promos', 'SVP Promos', 'SVP']);
  addEntry('swshp', 'SWSHP', ['Espada e Escudo Promos', 'Sword & Shield Promos', 'SWSHP Promos', 'SWSHP']);
  addEntry('smp', 'SMP', ['Sol e Lua Promos', 'Sun & Moon Promos', 'SMP Promos', 'SMP']);
  addEntry('xyp', 'XYP', ['XY Promos', 'XY Black Star Promos', 'XYP Promos', 'XYP']);
  addEntry('bwp', 'BWP', ['Preto e Branco Promos', 'Black & White Promos', 'BWP Promos', 'BWP']);
  addEntry('dpp', 'DPP', ['Diamante e Pérola Promos', 'Diamond & Pearl Promos', 'DPP Promos', 'DPP']);
  addEntry('basep', 'PR', ['Wizards Black Star Promos', 'Promo Antiga', 'BASEP', 'PR']);

  // 3. From getCachedSetsList() (includes dynamically synced TCGdex sets)
  for (const item of getCachedSetsList()) {
    const tcgdexId = SET_CODE_TO_TCGDEX_ID[item.code.toUpperCase()] || item.id.toLowerCase();
    addEntry(tcgdexId, item.code, [item.namePt, item.nameEn, item.code, item.id], item.officialCards || item.totalCards);
  }

  // 4. Extra sets fetched directly from TCGdex
  if (extraSets) {
    for (const s of extraSets) {
      addEntry(s.id, s.code, [s.namePt, s.nameEn, s.code, s.id], s.officialCards);
    }
  }

  return Array.from(map.values());
}

/**
 * Ensures we have the latest sets list from TCGdex API in memory (including brand-new sets
 * and English-only sets such as Trainer Kits like tk-xy-latio).
 */
async function getLiveSetSearchEntries(): Promise<SetSearchEntry[]> {
  if (cachedLiveSetsEntries) return cachedLiveSetsEntries;
  if (liveSetsPromise) return liveSetsPromise;

  liveSetsPromise = (async () => {
    try {
      const [ptRes, enRes] = await Promise.all([
        fetch('https://api.tcgdex.net/v2/pt/sets').then(r => r.ok ? r.json() : []).catch(() => []),
        fetch('https://api.tcgdex.net/v2/en/sets').then(r => r.ok ? r.json() : []).catch(() => [])
      ]);

      const enMap: Record<string, { name: string; officialCards?: number }> = {};
      if (Array.isArray(enRes)) {
        for (const s of enRes) {
          if (s?.id) {
            const idLower = String(s.id).toLowerCase();
            enMap[idLower] = {
              name: String(s.name || s.id),
              officialCards: s.cardCount?.official || s.cardCount?.total
            };
          }
        }
      }

      const extra: Array<{ id: string; code: string; namePt?: string; nameEn?: string; officialCards?: number }> = [];
      const seenIds = new Set<string>();

      if (Array.isArray(ptRes)) {
        for (const s of ptRes) {
          if (!s?.id) continue;
          const idLower = String(s.id).toLowerCase();
          seenIds.add(idLower);
          const code = SET_ID_TO_CODE[idLower] || String(s.id).toUpperCase();
          const namePt = String(s.name || code);
          const nameEn = enMap[idLower]?.name || namePt;
          const officialCards = s.cardCount?.official || s.cardCount?.total || enMap[idLower]?.officialCards;
          extra.push({ id: idLower, code, namePt, nameEn, officialCards });
          ensureSetInCatalog(code, namePt);
        }
      }

      // Also include EN-only sets (such as Trainer Kits: tk-xy-latio, tk-xy-latia, etc.)
      if (Array.isArray(enRes)) {
        for (const s of enRes) {
          if (!s?.id) continue;
          const idLower = String(s.id).toLowerCase();
          if (seenIds.has(idLower)) continue;
          seenIds.add(idLower);
          const code = SET_ID_TO_CODE[idLower] || String(s.id).toUpperCase();
          const nameEn = String(s.name || code);
          const officialCards = s.cardCount?.official || s.cardCount?.total;
          extra.push({ id: idLower, code, namePt: nameEn, nameEn, officialCards });
        }
      }

      cachedLiveSetsEntries = buildSetSearchEntries(extra);
      return cachedLiveSetsEntries;
    } catch (_) {
      return buildSetSearchEntries();
    } finally {
      liveSetsPromise = null;
    }
  })();

  return liveSetsPromise;
}

/**
 * Extracts a set hint from the query if the user typed a collection name or set code
 * (e.g., "Magmortar Reinado Delta", "Magmortar ME06 21", "Reinado Delta").
 */
function extractSetHintFromQuery(
  rawInput: string,
  entries: SetSearchEntry[]
): { cleanedInput: string; setHint?: string } {
  let trimmed = rawInput.trim();
  if (!trimmed) return { cleanedInput: '' };

  if (/\b(30th|30 anos|30ano|trinta anos)\b/i.test(trimmed)) {
    return {
      cleanedInput: trimmed.replace(/\b(30th|30 anos|30ano|trinta anos)\b/gi, '').trim(),
      setHint: '30th'
    };
  }

  const normInput = stripAccents(trimmed.toLowerCase());

  // 1. Check multi-word or long set names first (sorted longest first so "Reinado Delta" matches before "Delta")
  const namedCandidates: Array<{ phrase: string; tcgdexId: string }> = [];
  for (const entry of entries) {
    for (const nameNorm of entry.namesNorm) {
      if (nameNorm.length >= 4 && !/^[a-z0-9.]+$/.test(nameNorm)) {
        namedCandidates.push({ phrase: nameNorm, tcgdexId: entry.tcgdexId });
      }
    }
  }
  namedCandidates.sort((a, b) => b.phrase.length - a.phrase.length);

  for (const cand of namedCandidates) {
    const idx = normInput.indexOf(cand.phrase);
    if (idx !== -1) {
      const before = trimmed.slice(0, idx).trim();
      const after = trimmed.slice(idx + cand.phrase.length).trim();
      const cleaned = `${before} ${after}`.replace(/^[-–—•,\s]+|[-–—•,\s]+$/g, '').trim();
      return { cleanedInput: cleaned, setHint: cand.tcgdexId };
    }
  }

  // 2. Check explicit set code tokens (e.g. ME06, ME6, ME05, SV09, SVI, PAL, OBF, DRI, PRE)
  const tokens = trimmed.split(/\s+/);
  for (let i = 0; i < tokens.length; i++) {
    const tokClean = tokens[i].replace(/^[#(]+|[)]+$/g, '').toLowerCase();
    // Match ME01..ME99, SV01..SV99, SWSH1..SWSH12, or known 3-letter set codes
    const matchedEntry = entries.find(
      e =>
        e.tcgdexId === tokClean ||
        e.code.toLowerCase() === tokClean ||
        `me0${tokClean.replace(/^me/, '')}` === e.tcgdexId
    );
    if (matchedEntry && (tokens.length > 1 || /^(me|sv|swsh)\d/i.test(tokClean) || tokClean.length >= 3)) {
      // Avoid treating a Pokémon name like "Mew" as set code MEW if it's the only word
      if (tokClean === 'mew' && tokens.length === 1) continue;
      const remaining = [...tokens.slice(0, i), ...tokens.slice(i + 1)].join(' ').trim();
      return { cleanedInput: remaining, setHint: matchedEntry.tcgdexId };
    }
  }

  return { cleanedInput: trimmed };
}

/**
 * Parses user search query string into card name, card number, total in set, and set hint.
 */
export function parseCardQuery(input: string, customEntries?: SetSearchEntry[]): ParsedQuery {
  let isPromo = false;
  let text = input.trim();

  // 1. Detect and strip promo keywords so the Pokémon name is cleanly isolated
  if (/\b(promo|promos|promocional|promocionais|black star|bsp)\b/i.test(text)) {
    isPromo = true;
    text = text.replace(/\b(promo|promos|promocional|promocionais|black star|bsp)\b/gi, ' ').replace(/\s+/g, ' ').trim();
  }

  const entries = customEntries || buildSetSearchEntries();
  const { cleanedInput, setHint } = extractSetHintFromQuery(text, entries);

  // If setHint is a known promo collection, mark as promo
  if (setHint && ['mep', 'svp', 'swshp', 'smp', 'xyp', 'bwp', 'dpp', 'basep', 'pr'].includes(setHint.toLowerCase())) {
    isPromo = true;
  }

  const trimmed = cleanedInput.trim();

  if (!trimmed) {
    return { name: '', setHint, isPromo };
  }

  // Only a number left (e.g. when query was "Reinado Delta 21" or "ME06 021/103")
  const onlySlashNum = trimmed.match(/^#?(\d+)\s*\/\s*(\d+)$/);
  if (onlySlashNum) {
    return {
      name: '',
      number: onlySlashNum[1],
      total: onlySlashNum[2],
      setHint,
      isPromo
    };
  }
  const onlyNum = trimmed.match(/^#?(\d+)$/);
  if (onlyNum) {
    return {
      name: '',
      number: onlyNum[1],
      setHint,
      isPromo
    };
  }

  // Format: "Charizard 10/125", "Charizard 081/182", or "Solrock (26/30)"
  const slashMatch = trimmed.match(/^(.*?)\s*\(?\s*#?(\d+)\s*\/\s*(\d+)\s*\)?\s*$/i);
  if (slashMatch) {
    return {
      name: slashMatch[1].trim(),
      number: slashMatch[2].trim(),
      total: slashMatch[3].trim(),
      setHint,
      isPromo
    };
  }

  // Format: "10/125 Charizard" or "(26/30) Solrock"
  const prefixSlashMatch = trimmed.match(/^\(?\s*#?(\d+)\s*\/\s*(\d+)\s*\)?\s+(.*?)$/i);
  if (prefixSlashMatch) {
    return {
      name: prefixSlashMatch[3].trim(),
      number: prefixSlashMatch[1].trim(),
      total: prefixSlashMatch[2].trim(),
      setHint,
      isPromo
    };
  }

  // Format: "Charizard 10", "Charizard #10", or "Solrock (26)"
  const numberMatch = trimmed.match(/^(.*?)\s*\(?\s*#?(\d+)\s*\)?\s*$/i);
  if (numberMatch && numberMatch[1].trim().length > 0) {
    return {
      name: numberMatch[1].trim(),
      number: numberMatch[2].trim(),
      setHint,
      isPromo
    };
  }

  // Format: "115 Spritzee"
  const prefixNumMatch = trimmed.match(/^#?(\d+)\s+(.*?)$/i);
  if (prefixNumMatch && prefixNumMatch[2].trim().length > 0) {
    return {
      name: prefixNumMatch[2].trim(),
      number: prefixNumMatch[1].trim(),
      setHint,
      isPromo
    };
  }

  return { name: trimmed, setHint, isPromo };
}

const COMMON_TYPOS: Record<string, string> = {
  'slopoke': 'slowpoke',
  'pikashu': 'pikachu',
  'charzard': 'charizard',
  'blastoyse': 'blastoise',
  'blastois': 'blastoise',
  'venasaur': 'venusaur',
  'mewtwoo': 'mewtwo',
  'rayquasa': 'rayquaza',
  'eeve': 'eevee',
  'snorlax': 'snorlax',
  'dragonaite': 'dragonite',
  'necrozma': 'necrozma',
  'mimikiu': 'mimikyu',
  'lucario': 'lucario',
  'gardevoir': 'gardevoir'
};

/**
 * Extracts the best available high-resolution card image URL from a TCGdex card detail object.
 * Supports TCGdex direct assets, TCGPlayer root/pricing/variant product IDs (used by new sets like ME06 Reinado Delta),
 * and pokemontcg.io fallback for older expansions.
 */
export function extractBestCardImageUrl(detail: any): string {
  if (!detail) return '';

  // Tier 0: Direct full image URL already present (e.g. from pkmncards or custom promo image)
  if (typeof detail.imageUrl === 'string' && detail.imageUrl.startsWith('http')) {
    return detail.imageUrl;
  }
  if (typeof detail.image === 'string' && detail.image.startsWith('http') && (detail.image.endsWith('.jpg') || detail.image.endsWith('.png') || detail.image.endsWith('.webp'))) {
    return detail.image;
  }

  // Tier 1: Direct TCGdex asset scan
  if (detail.image) {
    return `${detail.image}/high.png`;
  }

  // Tier 2: TCGPlayer product scan from root `thirdParty.tcgplayer`, `pricing.tcgplayer`, or `variants_detailed`
  let tcgplayerId: number | string | undefined = detail.thirdParty?.tcgplayer;

  if (!tcgplayerId && detail.pricing?.tcgplayer) {
    const tcp = detail.pricing.tcgplayer;
    tcgplayerId =
      tcp.holofoil?.productId ||
      tcp.normal?.productId ||
      tcp['reverse-holofoil']?.productId ||
      tcp['1st-edition-holofoil']?.productId;
  }

  if (!tcgplayerId && Array.isArray(detail.variants_detailed)) {
    for (const v of detail.variants_detailed) {
      if (v?.thirdParty?.tcgplayer) {
        tcgplayerId = v.thirdParty.tcgplayer;
        break;
      }
      if (v?.pricing?.tcgplayer) {
        const vtcp = v.pricing.tcgplayer;
        tcgplayerId =
          vtcp.holofoil?.productId ||
          vtcp.normal?.productId ||
          vtcp['reverse-holofoil']?.productId ||
          vtcp['1st-edition-holofoil']?.productId;
        if (tcgplayerId) break;
      }
    }
  }

  if (tcgplayerId) {
    return `https://tcgplayer-cdn.tcgplayer.com/product/${tcgplayerId}_in_1000x1000.jpg`;
  }

  const setIdLower = String(detail.set?.id || '').toLowerCase();

  // Tier 2.5: Limitless TCG official high-res scans for MEP promos (e.g. First Partner starters Chespin 058, Fennekin 059, Froakie 060, Spritzee 115)
  if (setIdLower === 'mep' && detail.localId) {
    const numDigits = String(detail.localId).replace(/\D/g, '');
    if (numDigits) {
      const paddedNum = numDigits.padStart(3, '0');
      return `https://limitlesstcg.nyc3.cdn.digitaloceanspaces.com/tpci/MEP/MEP_${paddedNum}_R_EN.png`;
    }
  }

  // Tier 3: pokemontcg.io standard scan (only for sets that exist on pokemontcg.io, not ME/MEP/MEE/30th/tk-*)
  if (
    setIdLower &&
    detail.localId &&
    !setIdLower.startsWith('me0') &&
    !setIdLower.startsWith('30th') &&
    !setIdLower.startsWith('tk-') &&
    setIdLower !== 'mep' &&
    setIdLower !== 'mee'
  ) {
    const cleanNum = String(detail.localId).replace(/^0+/, '') || '1';
    return `https://images.pokemontcg.io/${setIdLower}/${cleanNum}.png`;
  }

  return '';
}

/**
 * Trainer Kit cards (e.g. XY Trainer Kit: Latios — Solrock 26/30) are reprints of main-set cards
 * and usually do not have hosted scans on assets.tcgdex.net or images.pokemontcg.io.
 * Resolves the exact matching reprint artwork from TCGdex (matching attacks, illustrator, HP, and era).
 */
async function findReprintImageForTrainerKit(detail: any): Promise<string> {
  const setIdLower = String(detail?.set?.id || '').toLowerCase();
  const cardName = String(detail?.name || '').trim();
  if (!cardName) return '';

  // Extract era prefix (tk-xy-latio -> xy, tk-sm-l -> sm, tk-bw-e -> bw, tk-hs-* -> hgss, tk-dp-* -> dp, tk-ex-* -> ex)
  let eraPrefix = '';
  if (setIdLower.startsWith('tk-xy-')) eraPrefix = 'xy';
  else if (setIdLower.startsWith('tk-sm-')) eraPrefix = 'sm';
  else if (setIdLower.startsWith('tk-bw-')) eraPrefix = 'bw';
  else if (setIdLower.startsWith('tk-hs-')) eraPrefix = 'hgss';
  else if (setIdLower.startsWith('tk-dp-')) eraPrefix = 'dp';
  else if (setIdLower.startsWith('tk-ex-')) eraPrefix = 'ex';

  try {
    const [ptList, enList] = await Promise.all([
      fetch(`https://api.tcgdex.net/v2/pt/cards?name=${encodeURIComponent(cardName)}`).then(r => r.ok ? r.json() : []).catch(() => []),
      fetch(`https://api.tcgdex.net/v2/en/cards?name=${encodeURIComponent(cardName)}`).then(r => r.ok ? r.json() : []).catch(() => [])
    ]);

    const byId = new Map<string, { id: string; image: string; isPt: boolean }>();
    if (Array.isArray(ptList)) {
      for (const c of ptList) {
        if (c?.id && c?.image && !String(c.id).toLowerCase().startsWith('tk-')) {
          byId.set(String(c.id), { id: String(c.id), image: String(c.image), isPt: true });
        }
      }
    }
    if (Array.isArray(enList)) {
      for (const c of enList) {
        if (c?.id && c?.image && !String(c.id).toLowerCase().startsWith('tk-') && !byId.has(String(c.id))) {
          byId.set(String(c.id), { id: String(c.id), image: String(c.image), isPt: false });
        }
      }
    }

    const candidates = Array.from(byId.values());
    if (candidates.length === 0) return '';

    // Prioritize same-era candidates first (e.g. xy5-83 for XY Trainer Kit Solrock 26/30)
    const eraCandidates = eraPrefix
      ? candidates.filter(c => c.id.toLowerCase().startsWith(eraPrefix))
      : [];
    const inspectPool = (eraCandidates.length > 0 ? eraCandidates : candidates).slice(0, 6);

    const targetAttacks = new Set(
      (Array.isArray(detail.attacks) ? detail.attacks : [])
        .map((a: any) => String(a?.name || '').toLowerCase().trim())
        .filter(Boolean)
    );
    const targetIllustrator = String(detail.illustrator || '').toLowerCase().trim();
    const targetHp = detail.hp ? Number(detail.hp) : 0;

    let bestUrl = '';
    let bestScore = -1;

    const details = await Promise.all(
      inspectPool.map(async (cand) => {
        const d = await fetch(`https://api.tcgdex.net/v2/en/cards/${encodeURIComponent(cand.id)}`)
          .then(r => r.ok ? r.json() : null)
          .catch(() => null);
        return { cand, d };
      })
    );

    for (const { cand, d } of details) {
      let score = eraPrefix && cand.id.toLowerCase().startsWith(eraPrefix) ? 2 : 0;
      if (cand.isPt) score += 1;

      if (d) {
        if (targetHp && Number(d.hp) === targetHp) score += 3;
        if (targetIllustrator && String(d.illustrator || '').toLowerCase().trim() === targetIllustrator) {
          score += 5;
        }
        if (targetAttacks.size > 0 && Array.isArray(d.attacks)) {
          for (const atk of d.attacks) {
            const atkName = String(atk?.name || '').toLowerCase().trim();
            if (atkName && targetAttacks.has(atkName)) score += 10;
          }
        }
      }

      if (score > bestScore) {
        bestScore = score;
        bestUrl = `${cand.image}/high.png`;
      }
    }

    return bestUrl || `${inspectPool[0].image}/high.png`;
  } catch {
    return '';
  }
}

/**
 * Extracts the TCGdex set ID prefix from a card ID (handles multi-hyphen IDs like "tk-xy-latio-26" or "30th-c-1").
 */
function extractSetIdFromCardId(cardId: string): string {
  const idLower = (cardId || '').toLowerCase();
  const lastDashIdx = idLower.lastIndexOf('-');
  return lastDashIdx > 0 ? idLower.slice(0, lastDashIdx) : idLower;
}

/**
 * Assigns a numeric priority score to a candidate card ID so newest expansions
 * (e.g. 2026 Megaevolução ME06 Reinado Delta, ME05, 30TH, SV10, SV09) appear first.
 */
function getCandidateRecencyScore(cardId: string): number {
  const setPrefix = extractSetIdFromCardId(cardId);

  // Trainer Kits (tk-sm-*, tk-xy-*, tk-bw-*, tk-hs-*, tk-dp-*, tk-ex-*)
  if (setPrefix.startsWith('tk-sm-')) return 201750;
  if (setPrefix.startsWith('tk-xy-')) return 201550;
  if (setPrefix.startsWith('tk-bw-')) return 201150;
  if (setPrefix.startsWith('tk-hs-')) return 201050;
  if (setPrefix.startsWith('tk-dp-')) return 200750;
  if (setPrefix.startsWith('tk-ex-')) return 200450;

  // Direct ME series (me06 > me05 > me04 > ...)
  const meMatch = setPrefix.match(/^me0?(\d+(?:\.\d+)?)$/);
  if (meMatch) {
    return 202600 + Math.round(parseFloat(meMatch[1]) * 10);
  }
  if (setPrefix.startsWith('30th')) {
    return 202605;
  }
  if (setPrefix === 'mep') {
    return 202604;
  }
  if (setPrefix === 'svp') {
    return 202490;
  }
  if (setPrefix === 'swshp') {
    return 202290;
  }
  if (setPrefix === 'smp') {
    return 201990;
  }
  if (setPrefix === 'xyp') {
    return 201690;
  }

  // Direct SV series (sv10 > sv09 > sv08.5 > ...)
  const svMatch = setPrefix.match(/^sv0?(\d+(?:\.\d+)?)/);
  if (svMatch) {
    return 202400 + Math.round(parseFloat(svMatch[1]) * 10);
  }

  // Direct SWSH series
  const swshMatch = setPrefix.match(/^swsh0?(\d+(?:\.\d+)?)/);
  if (swshMatch) {
    return 202100 + Math.round(parseFloat(swshMatch[1]) * 10);
  }

  const mappedCode = SET_ID_TO_CODE[setPrefix] || setPrefix.toUpperCase();
  const year = getSetReleaseYear(mappedCode);
  if (year) {
    return year * 100;
  }

  // De-prioritize TCG Pocket digital sets (A1, A2, B1, etc.) below physical sets
  if (/^[ab]\d/i.test(setPrefix)) {
    return 199000;
  }

  return 200000;
}

/**
 * Fetches full PT + EN details for a TCGdex card ID and converts to CardLookupResult.
 */
async function fetchCardDetailById(cardId: string, fallbackNumber?: string, fallbackTotal?: string): Promise<CardLookupResult | null> {
  try {
    let detail: any = null;
    let namePt = '';
    let nameEn = '';

    const [ptRes, enRes] = await Promise.all([
      fetch(`https://api.tcgdex.net/v2/pt/cards/${encodeURIComponent(cardId)}`).catch(() => null),
      fetch(`https://api.tcgdex.net/v2/en/cards/${encodeURIComponent(cardId)}`).catch(() => null)
    ]);

    if (ptRes && ptRes.ok) {
      try {
        detail = await ptRes.json();
        if (detail?.name) namePt = detail.name;
      } catch (_) {}
    }

    if (enRes && enRes.ok) {
      try {
        const enDetail = await enRes.json();
        if (enDetail?.name) nameEn = enDetail.name;
        if (!detail) {
          detail = enDetail;
        } else {
          // Merge thirdParty/pricing/image/variants_detailed from EN if missing in PT
          if (!detail.image && enDetail.image) detail.image = enDetail.image;
          if (!detail.thirdParty && enDetail.thirdParty) detail.thirdParty = enDetail.thirdParty;
          if ((!detail.pricing || !detail.pricing.tcgplayer) && enDetail.pricing) {
            detail.pricing = { ...(detail.pricing || {}), ...enDetail.pricing };
          }
          if ((!detail.variants_detailed || detail.variants_detailed.length === 0) && enDetail.variants_detailed) {
            detail.variants_detailed = enDetail.variants_detailed;
          }
        }
      } catch (_) {}
    }

    if (!detail) return null;

    if (!nameEn) nameEn = namePt || detail.name || '';
    if (!namePt || namePt === nameEn) {
      namePt = translateNameToPt(nameEn);
    }

    const setIdLower = (detail.set?.id || '').toLowerCase();
    const setCode = SET_ID_TO_CODE[setIdLower] || (detail.set?.id || 'IMP').toUpperCase();

    let setName = SET_OFFICIAL_NAMES_PT[setCode] || detail.set?.name || 'Pokémon TCG';
    if (setIdLower === '30th' || setCode === '30TH') {
      setName = 'Celebração de 30 Anos';
    } else if (setIdLower === '30th-c' || setCode === '30TH-C') {
      setName = 'Coleção Clássica de 30 Anos';
    } else if (setIdLower === 'mep' || setCode === 'MEP') {
      setName = 'Megaevolução Promos';
    } else if (setIdLower === 'svp' || setCode === 'SVP') {
      setName = 'Escarlate e Violeta Promos';
    } else if (setIdLower === 'swshp' || setCode === 'SWSHP') {
      setName = 'Espada e Escudo Promos';
    } else if (setIdLower === 'smp' || setCode === 'SMP') {
      setName = 'Sol e Lua Promos';
    } else if (setIdLower === 'xyp' || setCode === 'XYP') {
      setName = 'XY Promos';
    }

    // Automatically register any newly discovered set in the app's set catalog
    ensureSetInCatalog(setCode, setName);

    const primaryTypeStr = (detail.types && detail.types[0]) ? detail.types[0].toLowerCase() : '';
    const typeInfo = TYPE_MAP[primaryTypeStr] || { code: 'C', name: 'Colorless' };

    let category: 'Pokémon' | 'Trainer' | 'Energy' = 'Pokémon';
    let colorCode = typeInfo.code;
    let colorName = typeInfo.name;

    if (detail.category === 'Treinador' || detail.category === 'Trainer') {
      category = 'Trainer';
      colorCode = '';
      colorName = 'Trainer';
    } else if (detail.category === 'Energia' || detail.category === 'Energy') {
      category = 'Energy';
      colorCode = typeInfo.code || 'E';
      colorName = typeInfo.name || 'Energy';
    }

    const isPromo = Boolean(
      detail.isPromo ||
      ['mep', 'svp', 'swshp', 'smp', 'xyp', 'bwp', 'dpp', 'basep', 'pr'].includes(setIdLower) ||
      ['MEP', 'SVP', 'SWSHP', 'SMP', 'XYP', 'BWP', 'DPP', 'PR'].includes(setCode) ||
      detail.rarity?.toLowerCase().includes('promo') ||
      detail.variants?.wPromo
    );

    const rarityLower = (detail.rarity || '').toLowerCase();
    const rarityCode = isPromo && (!detail.rarity || RARITY_MAP[rarityLower] === 'C')
      ? 'R'
      : (RARITY_MAP[rarityLower] || 'C');

    const totalOfficial = isPromo
      ? 'Promo'
      : (detail.set?.cardCount?.official ? String(detail.set.cardCount.official) : (fallbackTotal || '100'));

    let imageUrl = extractBestCardImageUrl(detail);
    if (!imageUrl && setIdLower.startsWith('tk-')) {
      imageUrl = await findReprintImageForTrainerKit(detail);
    }

    let rarityName = detail.rarity || (isPromo ? 'Promo' : 'Comum');
    if (rarityLower === 'futuristic rare') {
      rarityName = 'Rara Futurista';
    } else if (rarityLower === 'illustration rare') {
      rarityName = 'Ilustração Rara';
    } else if (rarityLower === 'special illustration rare') {
      rarityName = 'Ilustração Rara Especial';
    } else if (rarityLower === 'double rare') {
      rarityName = 'Dupla Rara';
    } else if (rarityLower === 'ultra rare') {
      rarityName = 'Ultra Rara';
    } else if (rarityLower === 'common') {
      rarityName = isPromo ? 'Promo' : 'Comum';
    } else if (rarityLower === 'uncommon') {
      rarityName = 'Incomum';
    } else if (rarityLower === 'rare') {
      rarityName = isPromo ? 'Promo' : 'Rara';
    } else if (isPromo && !detail.rarity) {
      rarityName = 'Promo';
    }

    return {
      id: detail.id,
      namePt: namePt || detail.name,
      nameEn: nameEn || detail.name,
      setCode,
      setName,
      cardNumber: detail.localId || fallbackNumber || '1',
      totalInSet: totalOfficial,
      category,
      colorCode,
      colorName,
      rarityCode,
      rarityName,
      imageUrl,
      hp: detail.hp,
      types: detail.types,
      isPromo
    };
  } catch (err) {
    console.warn('Error fetching card detail for', cardId, err);
    return null;
  }
}

const promoSetCardsCache = new Map<string, any[]>();

/**
 * Retrieves and caches the card list for a promotional expansion from TCGdex.
 */
async function getPromoSetCards(setId: string): Promise<any[]> {
  const cleanId = setId.toLowerCase().trim();
  if (promoSetCardsCache.has(cleanId)) {
    return promoSetCardsCache.get(cleanId)!;
  }
  try {
    const [ptRes, enRes] = await Promise.all([
      fetch(`https://api.tcgdex.net/v2/pt/sets/${encodeURIComponent(cleanId)}`).catch(() => null),
      fetch(`https://api.tcgdex.net/v2/en/sets/${encodeURIComponent(cleanId)}`).catch(() => null)
    ]);
    const setData = (ptRes?.ok ? await ptRes.json().catch(() => null) : null) ||
                    (enRes?.ok ? await enRes.json().catch(() => null) : null);
    const cards = Array.isArray(setData?.cards) ? setData.cards : [];
    promoSetCardsCache.set(cleanId, cards);
    return cards;
  } catch (_) {
    return [];
  }
}

/**
 * Synthesizes a promotional card (e.g. Spritzee 115 MEP, or brand-new blister / booster promos)
 * when a promo card has not yet been indexed in TCGdex or when searched by number.
 */
function synthesizePromoCard(
  name: string,
  number: string,
  preferredPromoSet?: string
): CardLookupResult | null {
  if (!name && !number) return null;
  const cleanNum = (number || '1').replace(/^0+/, '') || '1';
  const normName = stripAccents((COMMON_TYPOS[name.toLowerCase()] || name).toLowerCase().trim());

  // Look up Pokémon in national dex dataset
  const natPoke = nationalPokemonList.find(p => {
    const pName = stripAccents((p.name || '').toLowerCase());
    return pName === normName || pName.includes(normName) || normName.includes(pName);
  });

  const resolvedName = natPoke ? natPoke.name : (name || `Promo #${cleanNum}`);
  const ptName = translateNameToPt(resolvedName);

  // Preferred promo set
  let targetSetId = (preferredPromoSet || '').toLowerCase();
  if (!targetSetId || targetSetId === 'auto') {
    targetSetId = 'mep';
  }

  const setCode = SET_ID_TO_CODE[targetSetId] || targetSetId.toUpperCase();
  const setName = SET_OFFICIAL_NAMES_PT[setCode] || 'Megaevolução Promos';

  // Determine type and energy color
  let colorCode = 'C';
  let colorName = 'Colorless';
  let types: string[] = [];

  if (natPoke && Array.isArray(natPoke.types) && natPoke.types.length > 0) {
    const primaryType = natPoke.types[0].toLowerCase();
    if (primaryType === 'fairy') {
      // In modern Pokémon TCG, Fairy cards are printed with Psychic type
      colorCode = 'P';
      colorName = 'Psychic';
      types = ['Psychic'];
    } else {
      const tInfo = TYPE_MAP[primaryType];
      if (tInfo) {
        colorCode = tInfo.code;
        colorName = tInfo.name;
        types = [tInfo.name];
      }
    }
  }

  // Determine high-resolution image URL
  let imageUrl = '';
  if (setCode === 'MEP' || targetSetId === 'mep') {
    const paddedNum = cleanNum.replace(/\D/g, '').padStart(3, '0');
    imageUrl = `https://limitlesstcg.nyc3.cdn.digitaloceanspaces.com/tpci/MEP/MEP_${paddedNum}_R_EN.png`;
  } else if (setCode === 'SVP' || targetSetId === 'svp') {
    imageUrl = `https://assets.tcgdex.net/en/sv/svp/${cleanNum.padStart(3, '0')}/high.png`;
  } else if (setCode === 'SWSHP' || targetSetId === 'swshp') {
    imageUrl = `https://assets.tcgdex.net/en/swsh/swshp/SWSH${cleanNum.padStart(3, '0')}/high.png`;
  } else if (natPoke?.artwork_url) {
    imageUrl = natPoke.artwork_url;
  }

  return {
    id: `${targetSetId}-${cleanNum}`,
    namePt: ptName,
    nameEn: resolvedName,
    setCode,
    setName,
    cardNumber: cleanNum,
    totalInSet: 'Promo',
    category: 'Pokémon',
    colorCode,
    colorName,
    rarityCode: 'R',
    rarityName: 'Promo',
    imageUrl,
    hp: 70,
    types,
    isPromo: true
  };
}

/**
 * Queries TCGdex API (Portuguese first, merged with English fallback, plus direct set lookup)
 * to retrieve and format card candidates, automatically discovering new expansions like Reinado Delta (ME06)
 * and promotional sets (MEP, SVP, SWSHP, SMP, XYP).
 */
export async function lookupCardOnline(query: string, options?: LookupCardOptions): Promise<CardLookupResult[]> {
  const liveEntries = await getLiveSetSearchEntries();
  const parsed = parseCardQuery(query, liveEntries);

  const isPromoMode = Boolean(options?.isPromo || parsed.isPromo);
  if (options?.promoSet) {
    parsed.setHint = options.promoSet;
  }

  if (!parsed.name && !parsed.setHint && !parsed.number) return [];

  try {
    const seenIds = new Set<string>();
    const candidatesList: any[] = [];

    // Case 0: If Promo Mode is active (either via options or detected in query),
    // target promo expansions directly so promo cards are prioritized and found easily!
    if (isPromoMode) {
      const targetPromoSets = options?.promoSet
        ? [options.promoSet]
        : (parsed.setHint && ['mep', 'svp', 'swshp', 'smp', 'xyp', 'bwp', 'dpp', 'basep', 'pr'].includes(parsed.setHint.toLowerCase())
            ? [parsed.setHint]
            : ['mep', 'svp', 'swshp', 'smp', 'xyp']);

      for (const pSet of targetPromoSets) {
        const promoCards = await getPromoSetCards(pSet);
        if (promoCards.length > 0) {
          const searchNameNorm = stripAccents((COMMON_TYPOS[parsed.name.toLowerCase()] || parsed.name).toLowerCase().trim());
          for (const c of promoCards) {
            if (!c?.id) continue;
            const cardNameNorm = stripAccents(String(c.name || '').toLowerCase());
            const matchesName = !searchNameNorm || cardNameNorm.includes(searchNameNorm);
            const matchesNum = !parsed.number || (c.localId && (c.localId === parsed.number || c.localId.replace(/^0+/, '') === parsed.number.replace(/^0+/, '')));
            const shouldInclude = searchNameNorm ? (matchesName && matchesNum) : matchesNum;
            if (shouldInclude && !seenIds.has(c.id)) {
              candidatesList.push(c);
              seenIds.add(c.id);
            }
          }
        }
      }
    }

    // Case 1: If a setHint was detected (e.g., "Reinado Delta", "ME06", "Magmortar Reinado Delta"),
    // fetch that set's card list directly so even brand-new sets or set-only searches work reliably!
    if (parsed.setHint) {
      const [setPtRes, setEnRes] = await Promise.all([
        fetch(`https://api.tcgdex.net/v2/pt/sets/${encodeURIComponent(parsed.setHint)}`).catch(() => null),
        fetch(`https://api.tcgdex.net/v2/en/sets/${encodeURIComponent(parsed.setHint)}`).catch(() => null)
      ]);

      const setData = (setPtRes?.ok ? await setPtRes.json().catch(() => null) : null) ||
                      (setEnRes?.ok ? await setEnRes.json().catch(() => null) : null);

      if (setData?.cards && Array.isArray(setData.cards)) {
        const searchNameNorm = stripAccents((COMMON_TYPOS[parsed.name.toLowerCase()] || parsed.name).toLowerCase().trim());
        for (const c of setData.cards) {
          if (!c?.id) continue;
          const cardNameNorm = stripAccents(String(c.name || '').toLowerCase());
          const matchesName = !searchNameNorm || cardNameNorm.includes(searchNameNorm);
          if (matchesName && !seenIds.has(c.id)) {
            candidatesList.push(c);
            seenIds.add(c.id);
          }
        }
      }
    }

    // Case 2: Query Portuguese and English card endpoints by name
    if (parsed.name) {
      const rawNameLower = parsed.name.toLowerCase().trim();
      const searchName = COMMON_TYPOS[rawNameLower] || parsed.name;
      const englishSearchName = TRAINER_TRANSLATIONS_PT_TO_EN[rawNameLower] || searchName;

      const [ptRes, enRes] = await Promise.all([
        fetch(`https://api.tcgdex.net/v2/pt/cards?name=${encodeURIComponent(searchName)}`).catch(() => null),
        fetch(`https://api.tcgdex.net/v2/en/cards?name=${encodeURIComponent(englishSearchName)}`).catch(() => null)
      ]);

      let ptList: any[] = [];
      let enList: any[] = [];

      if (ptRes && ptRes.ok) {
        try {
          ptList = await ptRes.json();
        } catch (_) {}
      }
      if (enRes && enRes.ok) {
        try {
          enList = await enRes.json();
        } catch (_) {}
      }

      if (Array.isArray(ptList)) {
        for (const c of ptList) {
          if (c && c.id && !seenIds.has(c.id)) {
            candidatesList.push(c);
            seenIds.add(c.id);
          }
        }
      }

      if (Array.isArray(enList)) {
        for (const c of enList) {
          if (c && c.id && !seenIds.has(c.id)) {
            candidatesList.push(c);
            seenIds.add(c.id);
          }
        }
      }
    }

    // If candidates list is empty but promo mode is on with name and number (e.g. Spritzee 115 MEP)
    if (candidatesList.length === 0 && isPromoMode && parsed.name && parsed.number) {
      const synth = synthesizePromoCard(parsed.name, parsed.number, options?.promoSet || parsed.setHint);
      if (synth) {
        return [synth];
      }
      return [];
    }

    if (candidatesList.length === 0 && !(parsed.number && parsed.total)) return [];

    // Sort all candidates by recency (newest sets like ME06 Reinado Delta, MEP, SVP first!)
    candidatesList.sort((a, b) => getCandidateRecencyScore(b.id) - getCandidateRecencyScore(a.id));

    let filtered = candidatesList;

    if (parsed.setHint) {
      const hintLower = parsed.setHint.toLowerCase();
      const hintMatches = filtered.filter(c => {
        const cardId = (c.id || '').toLowerCase();
        return cardId.startsWith(`${hintLower}-`) || cardId.startsWith(hintLower);
      });
      if (hintMatches.length > 0) {
        filtered = [...hintMatches, ...filtered.filter(c => !hintMatches.includes(c))];
      }
    }

    if (parsed.number) {
      const targetClean = parsed.number.replace(/^0+/, '') || '1';
      const targetTotalNum = parsed.total ? parseInt(parsed.total.replace(/^0+/, ''), 10) : NaN;
      const matchingTotalSetIds = !isNaN(targetTotalNum)
        ? new Set(liveEntries.filter(e => e.officialCards === targetTotalNum).map(e => e.tcgdexId))
        : null;

      const exactNumMatches = filtered.filter(c => {
        const cClean = (c.localId || '').replace(/^0+/, '') || '1';
        return cClean === targetClean;
      });

      if (exactNumMatches.length > 0) {
        // If user also specified totalInSet (e.g. "Solrock 26/30"), prioritize sets with matching officialCards BEFORE slicing to top 12
        const prioritizedExact = matchingTotalSetIds && matchingTotalSetIds.size > 0
          ? [
              ...exactNumMatches.filter(c => matchingTotalSetIds.has(extractSetIdFromCardId(c.id))),
              ...exactNumMatches.filter(c => !matchingTotalSetIds.has(extractSetIdFromCardId(c.id)))
            ]
          : exactNumMatches;
        const otherMatches = filtered.filter(c => !exactNumMatches.includes(c));
        filtered = [...prioritizedExact, ...otherMatches];
      } else {
        const nearMatches = filtered.filter(c => {
          const cNum = parseInt((c.localId || '').replace(/\D/g, ''), 10);
          const targetNum = parseInt(targetClean, 10);
          return !isNaN(cNum) && !isNaN(targetNum) && Math.abs(cNum - targetNum) <= 2;
        });
        if (nearMatches.length > 0) {
          filtered = [...nearMatches, ...filtered.filter(c => !nearMatches.includes(c))];
        }
      }
    }

    // Fetch details for top 12 candidates concurrently
    const topCandidates = filtered.slice(0, 12);

    const detailedResults = await Promise.all(
      topCandidates.map(brief => fetchCardDetailById(brief.id, parsed.number, parsed.total))
    );

    const validResults = detailedResults.filter((r): r is CardLookupResult => r !== null);

    // Fallback for sets whose cards aren't returned by /cards?name= (e.g. Trainer Kits like Solrock 26/30 in tk-xy-latio):
    // When user specifies name + number/total (e.g. "26/30") and no result matched that total, query matching-total sets directly!
    if (parsed.number && parsed.total) {
      const cleanTargetNum = parsed.number.replace(/^0+/, '') || '1';
      const cleanTotal = parsed.total.replace(/^0+/, '');
      const targetTotalNum = parseInt(cleanTotal, 10);
      const alreadyHasExactNumAndTotal = validResults.some(
        r => r.cardNumber.replace(/^0+/, '') === cleanTargetNum && r.totalInSet.replace(/^0+/, '') === cleanTotal
      );

      if (!alreadyHasExactNumAndTotal && !isNaN(targetTotalNum)) {
        const candidateSetsByTotal = liveEntries
          .filter(e => e.officialCards === targetTotalNum)
          .slice(0, 16);

        if (candidateSetsByTotal.length > 0) {
          const directChecks = await Promise.all(
            candidateSetsByTotal.map(e => fetchCardDetailById(`${e.tcgdexId}-${cleanTargetNum}`, parsed.number, parsed.total))
          );
          const searchNameNorm = stripAccents((COMMON_TYPOS[parsed.name.toLowerCase()] || parsed.name).toLowerCase().trim());

          for (const hit of directChecks) {
            if (!hit) continue;
            const hitPtNorm = stripAccents((hit.namePt || '').toLowerCase());
            const hitEnNorm = stripAccents((hit.nameEn || '').toLowerCase());
            const nameOk = !searchNameNorm || hitPtNorm.includes(searchNameNorm) || hitEnNorm.includes(searchNameNorm);
            if (nameOk && !validResults.some(r => r.id === hit.id)) {
              validResults.unshift(hit);
            }
          }
        }
      }
    }

    // If promo mode is active and an exact promo card with the target number and name wasn't found in TCGdex
    // (such as Spritzee 115 from MEP), synthesize the promo card and place it at the front!
    if (isPromoMode && parsed.name && parsed.number) {
      const cleanTargetNum = parsed.number.replace(/^0+/, '');
      const searchNameNorm = stripAccents((COMMON_TYPOS[parsed.name.toLowerCase()] || parsed.name).toLowerCase().trim());
      const hasExactPromoMatch = validResults.some(r =>
        r.isPromo &&
        r.cardNumber.replace(/^0+/, '') === cleanTargetNum &&
        (stripAccents((r.namePt || '').toLowerCase()).includes(searchNameNorm) || stripAccents((r.nameEn || '').toLowerCase()).includes(searchNameNorm))
      );
      if (!hasExactPromoMatch) {
        const synth = synthesizePromoCard(parsed.name, parsed.number, options?.promoSet || parsed.setHint);
        if (synth) {
          validResults.unshift(synth);
        }
      }
    }

    // If promo mode is active, prioritize all promo cards
    if (isPromoMode) {
      validResults.sort((a, b) => {
        const aPromo = a.isPromo || a.setCode.endsWith('P') ? 1 : 0;
        const bPromo = b.isPromo || b.setCode.endsWith('P') ? 1 : 0;
        return bPromo - aPromo;
      });
    }

    // If totalInSet was specified in query (e.g. "Magmortar 21/103"), prioritize exact totalInSet matches
    if (parsed.total) {
      const cleanTotal = parsed.total.replace(/^0+/, '');
      validResults.sort((a, b) => {
        const aMatchesTotal = a.totalInSet.replace(/^0+/, '') === cleanTotal ? 1 : 0;
        const bMatchesTotal = b.totalInSet.replace(/^0+/, '') === cleanTotal ? 1 : 0;
        return bMatchesTotal - aMatchesTotal;
      });
    }

    return validResults;
  } catch (error) {
    console.error('Failed to lookup card online:', error);
    return [];
  }
}

const DYNAMIC_IMAGE_CACHE_KEY = 'pokedex_tcg_resolved_images_v3';
const memoryImageCache = new Map<string, string>();
const inFlightImageLookups = new Map<string, Promise<string | null>>();

function getCachedDynamicImage(cacheKey: string): string | null {
  if (memoryImageCache.has(cacheKey)) {
    return memoryImageCache.get(cacheKey) || null;
  }
  try {
    const raw = localStorage.getItem(DYNAMIC_IMAGE_CACHE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      const cachedUrl = parsed?.[cacheKey];
      if (
        typeof cachedUrl === 'string' &&
        cachedUrl &&
        !/pokemontcg\.io\/(me0?\d|mep|mee|30th|tk-)/i.test(cachedUrl) &&
        !/assets\.tcgdex\.net\/[^/]+\/tk\//i.test(cachedUrl)
      ) {
        memoryImageCache.set(cacheKey, cachedUrl);
        return cachedUrl;
      }
    }
  } catch (_) {}
  return null;
}

function saveCachedDynamicImage(cacheKey: string, imageUrl: string) {
  memoryImageCache.set(cacheKey, imageUrl);
  try {
    const raw = localStorage.getItem(DYNAMIC_IMAGE_CACHE_KEY);
    const parsed = raw ? JSON.parse(raw) : {};
    parsed[cacheKey] = imageUrl;
    localStorage.setItem(DYNAMIC_IMAGE_CACHE_KEY, JSON.stringify(parsed));
  } catch (_) {}
}

/**
 * Dynamically resolves a working card scan URL from TCGdex / TCGPlayer for cards in the collection
 * whose static image URLs failed to load (e.g. cards from brand-new sets like Reinado Delta / ME06).
 */
export async function resolveDynamicCardImage(card: Pick<Card, 'id' | 'name_pt' | 'name_en' | 'set_code' | 'set_pt' | 'set_en' | 'card_number'>): Promise<string | null> {
  const cleanSet = (card.set_code || '').trim().toUpperCase();
  const cleanNum = (card.card_number || '').trim();
  const name = (card.name_pt || card.name_en || '').trim();
  const cacheKey = `${cleanSet}_${cleanNum}_${name}`.toLowerCase();

  const cached = getCachedDynamicImage(cacheKey);
  if (cached) return cached;

  if (inFlightImageLookups.has(cacheKey)) {
    return inFlightImageLookups.get(cacheKey)!;
  }

  const promise = (async (): Promise<string | null> => {
    try {
      const entries = await getLiveSetSearchEntries();
      const numDigits = cleanNum.replace(/\D/g, '') || '1';
      const paddedNum = numDigits.padStart(3, '0');
      const unpaddedNum = numDigits.replace(/^0+/, '') || '1';

      // 1. Resolve TCGdex set ID from set_code, set_pt, or set_en
      let tcgdexSetId = SET_CODE_TO_TCGDEX_ID[cleanSet];
      if (!tcgdexSetId) {
        const hintFromSet = extractSetHintFromQuery(`${cleanSet} ${card.set_pt || ''} ${card.set_en || ''}`, entries);
        if (hintFromSet.setHint) {
          tcgdexSetId = hintFromSet.setHint;
        } else if (/^ME\d/i.test(cleanSet)) {
          tcgdexSetId = cleanSet.toLowerCase().replace(/^me(\d)$/, 'me0$1');
        } else if (/^TK-/i.test(cleanSet)) {
          tcgdexSetId = cleanSet.toLowerCase();
        }
      }

      // 2. Try direct TCGdex card detail lookup by ID (e.g. me06-021 or tk-xy-latio-26)
      if (tcgdexSetId) {
        const candidateNums = tcgdexSetId.startsWith('tk-')
          ? [unpaddedNum, paddedNum]
          : [paddedNum, unpaddedNum];
        for (const candidateNum of candidateNums) {
          const directId = `${tcgdexSetId}-${candidateNum}`;
          const res = await fetchCardDetailById(directId, cleanNum);
          if (res?.imageUrl) {
            saveCachedDynamicImage(cacheKey, res.imageUrl);
            return res.imageUrl;
          }
        }
      }

      // 2.1 For MEP promos not yet indexed with images on TCGdex, use Limitless TCG official high-res scan
      if (cleanSet === 'MEP' || tcgdexSetId === 'mep') {
        const mepUrl = `https://limitlesstcg.nyc3.cdn.digitaloceanspaces.com/tpci/MEP/MEP_${paddedNum}_R_EN.png`;
        saveCachedDynamicImage(cacheKey, mepUrl);
        return mepUrl;
      }

      // 3. Fallback: search by card name + number (+ set hint if known)
      if (name) {
        const queryWithSet = `${name} ${cleanNum} ${tcgdexSetId || card.set_pt || ''}`.trim();
        let results = await lookupCardOnline(queryWithSet);
        if (results.length === 0) {
          results = await lookupCardOnline(`${name} ${cleanNum}`.trim());
        }
        if (results.length === 0) {
          results = await lookupCardOnline(name);
        }

        const withImage = results.find(r => Boolean(r.imageUrl));
        if (withImage?.imageUrl) {
          saveCachedDynamicImage(cacheKey, withImage.imageUrl);
          return withImage.imageUrl;
        }
      }

      return null;
    } catch (_) {
      return null;
    } finally {
      inFlightImageLookups.delete(cacheKey);
    }
  })();

  inFlightImageLookups.set(cacheKey, promise);
  return promise;
}
