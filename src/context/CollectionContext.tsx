import React, { createContext, useContext, useState, useMemo, useEffect, useRef, useCallback } from 'react';
import initialCards from '../data/cards.json';
import initialDecks from '../data/decks.json';
import { Card, Deck, DeckCardItem, CardRarityInfo } from '../types';
import { soundEffects } from '../services/audio';
import { useAuth } from './AuthContext';
import { 
  syncUserCollectionToFirestore, 
  loadUserCollectionFromFirestore,
  generateSecureShareToken,
  publishSharedCollectionToFirestore,
  revokeSharedCollectionFromFirestore,
  loadSharedCollectionFromFirestore
} from '../services/firebase';
import { loadAndApplySetsMetadata, syncSetsToCloudAndLocal, getCachedSetsList, ensureSetInCatalog, SyncedSetItem } from '../services/tcgSetsService';
import { loadAndApplyRaritiesMetadata, syncRaritiesToCloudAndLocal, getCachedRaritiesList } from '../services/raritiesService';
import { fixMojibake } from '../utils/textSanitizer';
import { getPokemonIdsForCard, matchPokemonIdsByName } from '../utils/nationalPokemonMatcher';

interface FilterState {
  searchQuery: string;
  selectedColor: string;
  selectedSet: string;
  selectedRarity: string;
  selectedCategory: string;
  onlyFoil: boolean;
  onlyOwned: boolean;
  onlyMissing: boolean;
  onlyDuplicates: boolean;
  onlyDeckCards: boolean;
  onlyMainCards: boolean;
  onlyCollection: boolean;
  sortBy: 'number' | 'name' | 'quantity' | 'rarity';
  sortDirection: 'asc' | 'desc';
}

export type CloudSyncStatus = 'idle' | 'syncing' | 'synced' | 'error';

export interface ToastNotification {
  id: number;
  message: string;
  subMessage?: string;
  type: 'success' | 'info';
}

export interface DeckImportOption {
  mode: 'none' | 'existing' | 'new';
  existingDeckId?: string;
  newDeckName?: string;
  newDeckFormat?: 'Standard' | 'Expanded' | 'Casual';
}

interface CollectionContextType {
  cards: Card[];
  decks: Deck[];
  filteredCards: Card[];
  filters: FilterState;
  selectedCard: Card | null;
  selectedDeck: Deck | null;
  notes: Record<string, string>;
  isMuted: boolean;
  syncing: boolean;
  syncStatus: CloudSyncStatus;
  lastSyncedAt: Date | null;
  isReadOnly: boolean;
  sharedOwnerName: string | null;
  sharedCollectionError: boolean;
  activeShareToken: string | null;
  isManagingShare: boolean;
  generateShareLink: () => Promise<string | null>;
  revokeShareLink: () => Promise<boolean>;
  stats: {
    totalOwnedCards: number;
    uniqueCardsCount: number;
    foilCardsCount: number;
    collectionCardsCount: number;
    totalSetsCount: number;
    completionPercentage: number;
  };
  setFilters: React.Dispatch<React.SetStateAction<FilterState>>;
  resetFilters: () => void;
  setSelectedCard: (card: Card | null) => void;
  setSelectedDeck: (deck: Deck | null) => void;
  updateCardQuantity: (cardId: string, delta: number) => void;
  toggleCardCollection: (cardId: string) => { nextInCollection: boolean; removedMain: boolean } | null;
  updateCardNote: (cardId: string, note: string) => void;
  setMuted: (muted: boolean) => void;
  toggleMute: () => void;
  syncToCloud: () => Promise<boolean>;
  isSyncingSets: boolean;
  setsSyncStatus: CloudSyncStatus;
  lastSetsSyncedAt: Date | null;
  totalSyncedSetsCount: number;
  setsVersion: number;
  allSetsList: SyncedSetItem[];
  syncSetsMetadata: () => Promise<{ success: boolean; total: number; error?: string }>;
  allRaritiesList: CardRarityInfo[];
  isSyncingRarities: boolean;
  syncRaritiesMetadata: () => Promise<{ success: boolean; total: number; error?: string }>;
  addNewCard: (card: Partial<Card>) => Card & { isDuplicate?: boolean };
  updateCard: (cardId: string, updatedData: Partial<Card>) => void;
  deleteCard: (cardId: string) => void;
  importCardsFromCsv: (csvContent: string, deckOption?: DeckImportOption) => { added: number; updated: number; deckName?: string };
  createNewDeck: (deck: Partial<Deck>) => Deck;
  updateDeck: (deckId: string, updatedData: Partial<Deck>) => void;
  deleteDeck: (deckId: string) => void;
  addCardToDeck: (deckId: string, card: Card, count?: number) => void;
  removeCardFromDeck: (deckId: string, cardName: string) => void;
  selectDeckCardForPokemon: (pokemonId: number, cardId: string | null) => void;
  toastNotification: ToastNotification | null;
  showToast: (message: string, subMessage?: string, type?: 'success' | 'info') => void;
  dismissToast: () => void;
}

const defaultFilters: FilterState = {
  searchQuery: '',
  selectedColor: 'ALL',
  selectedSet: 'ALL',
  selectedRarity: 'ALL',
  selectedCategory: 'ALL',
  onlyFoil: false,
  onlyOwned: false,
  onlyMissing: false,
  onlyDuplicates: false,
  onlyDeckCards: false,
  onlyMainCards: false,
  onlyCollection: false,
  sortBy: 'number',
  sortDirection: 'asc'
};

const COLOR_MAP: Record<string, { name: string; slug: string; bg: string }> = {
  G: { name: 'Grass', slug: 'grass', bg: '#78C850' },
  R: { name: 'Fire', slug: 'fire', bg: '#F08030' },
  W: { name: 'Water', slug: 'water', bg: '#6890F0' },
  L: { name: 'Lightning', slug: 'lightning', bg: '#F8D030' },
  P: { name: 'Psychic', slug: 'psychic', bg: '#F85888' },
  F: { name: 'Fighting', slug: 'fighting', bg: '#C03028' },
  D: { name: 'Darkness', slug: 'darkness', bg: '#705848' },
  M: { name: 'Metal', slug: 'metal', bg: '#B8B8D0' },
  Y: { name: 'Fairy', slug: 'fairy', bg: '#EE99AC' },
  O: { name: 'Dragon', slug: 'dragon', bg: '#7038F8' },
  N: { name: 'Dragon', slug: 'dragon', bg: '#7038F8' },
  C: { name: 'Colorless', slug: 'colorless', bg: '#A8A878' },
  E: { name: 'Energy', slug: 'energy', bg: '#F59E0B' },
  T: { name: 'Trainer', slug: 'trainer', bg: '#14B8A6' },
  '': { name: 'Trainer', slug: 'trainer', bg: '#14B8A6' }
};

const STORAGE_BUCKET = import.meta.env.VITE_FIREBASE_STORAGE_BUCKET || 'pokedex-tcg-782d5.firebasestorage.app';

const getStorageCardUrl = (filename: string) => 
  `https://firebasestorage.googleapis.com/v0/b/${STORAGE_BUCKET}/o/cards%2F${encodeURIComponent(filename)}?alt=media`;

export const BASIC_ENERGY_CONFIG: Record<string, { code: string; num: string; filename: string; cdn: string }> = {
  'G': { code: 'SVE', num: '1', filename: 'sve_1.png', cdn: 'https://limitlesstcg.nyc3.cdn.digitaloceanspaces.com/tpci/SVE/SVE_001_R_PT.png' },
  'R': { code: 'SVE', num: '2', filename: 'sve_2.png', cdn: 'https://limitlesstcg.nyc3.cdn.digitaloceanspaces.com/tpci/SVE/SVE_002_R_PT.png' },
  'W': { code: 'SVE', num: '3', filename: 'sve_3.png', cdn: 'https://limitlesstcg.nyc3.cdn.digitaloceanspaces.com/tpci/SVE/SVE_003_R_PT.png' },
  'L': { code: 'SVE', num: '4', filename: 'sve_4.png', cdn: 'https://limitlesstcg.nyc3.cdn.digitaloceanspaces.com/tpci/SVE/SVE_004_R_PT.png' },
  'P': { code: 'SVE', num: '5', filename: 'sve_5.png', cdn: 'https://limitlesstcg.nyc3.cdn.digitaloceanspaces.com/tpci/SVE/SVE_005_R_PT.png' },
  'F': { code: 'SVE', num: '6', filename: 'sve_6.png', cdn: 'https://limitlesstcg.nyc3.cdn.digitaloceanspaces.com/tpci/SVE/SVE_006_R_PT.png' },
  'D': { code: 'SVE', num: '7', filename: 'sve_7.png', cdn: 'https://limitlesstcg.nyc3.cdn.digitaloceanspaces.com/tpci/SVE/SVE_007_R_PT.png' },
  'M': { code: 'SVE', num: '8', filename: 'sve_8.png', cdn: 'https://limitlesstcg.nyc3.cdn.digitaloceanspaces.com/tpci/SVE/SVE_008_R_PT.png' },
  'Y': { code: 'SM1', num: '169', filename: 'sm1_169.png', cdn: 'https://images.pokemontcg.io/sm1/169_hires.png' },
};

export const resolveEnergyColor = (
  namePt: string = '', 
  nameEn: string = '', 
  colorCode: string = '', 
  cardNum: string = ''
): string => {
  const normPt = (namePt || '').toLowerCase();
  const normEn = (nameEn || '').toLowerCase();
  const rawColor = (colorCode || '').toUpperCase();
  const normNum = (cardNum || '').toUpperCase();

  // If already a valid basic energy element code (G, R, W, L, P, F, D, M, Y), return it
  if (['G', 'R', 'W', 'L', 'P', 'F', 'D', 'M', 'Y'].includes(rawColor)) {
    return rawColor;
  }

  // Check card number hints for SVE (e.g. SVE001-SVE016)
  if (normNum.includes('SVE001') || normNum.includes('SVE009') || normNum === '1' || normNum === '001' || normNum === '9' || normNum === '009') return 'G';
  if (normNum.includes('SVE002') || normNum.includes('SVE010') || normNum === '2' || normNum === '002' || normNum === '10' || normNum === '010') return 'R';
  if (normNum.includes('SVE003') || normNum.includes('SVE011') || normNum === '3' || normNum === '003' || normNum === '11' || normNum === '011') return 'W';
  if (normNum.includes('SVE004') || normNum.includes('SVE012') || normNum === '4' || normNum === '004' || normNum === '12' || normNum === '012') return 'L';
  if (normNum.includes('SVE005') || normNum.includes('SVE013') || normNum === '5' || normNum === '005' || normNum === '13' || normNum === '013') return 'P';
  if (normNum.includes('SVE006') || normNum.includes('SVE014') || normNum === '6' || normNum === '006' || normNum === '14' || normNum === '014') return 'F';
  if (normNum.includes('SVE007') || normNum.includes('SVE015') || normNum === '7' || normNum === '007' || normNum === '15' || normNum === '015') return 'D';
  if (normNum.includes('SVE008') || normNum.includes('SVE016') || normNum === '8' || normNum === '008' || normNum === '16' || normNum === '016') return 'M';

  // Check by name keywords
  if (normPt.includes('planta') || normPt.includes('grama') || normEn.includes('grass')) return 'G';
  if (normPt.includes('fogo') || normEn.includes('fire')) return 'R';
  if (normPt.includes('água') || normPt.includes('agua') || normEn.includes('water')) return 'W';
  if (normPt.includes('raio') || normPt.includes('elétr') || normPt.includes('eletr') || normEn.includes('lightning')) return 'L';
  if (normPt.includes('psíquic') || normPt.includes('psiquic') || normEn.includes('psychic')) return 'P';
  if (normPt.includes('luta') || normPt.includes('combate') || normEn.includes('fighting')) return 'F';
  if (normPt.includes('escurid') || normPt.includes('noturn') || normPt.includes('sombri') || normEn.includes('dark')) return 'D';
  if (normPt.includes('metal') || normPt.includes('aço') || normPt.includes('aco') || normEn.includes('metal') || normEn.includes('steel')) return 'M';
  if (normPt.includes('fada') || normEn.includes('fairy')) return 'Y';

  return rawColor || 'C';
};

export const isBasicEnergyCard = (
  namePt: string = '',
  nameEn: string = '',
  setCode: string = '',
  cardNum: string = '',
  color: string = ''
): boolean => {
  const normPt = (namePt || '').toLowerCase();
  const normEn = (nameEn || '').toLowerCase();
  const sCode = (setCode || '').toUpperCase();
  const cNum = (cardNum || '').toUpperCase();

  // If explicitly special energy, return false
  const specialKeywords = [
    'borbulhante', 'bubbly', 'fraqueza', 'weakness', 'dupla', 'double',
    'especial', 'special', 'misturada', 'blend', 'prism', 'aurora', 'rainbow',
    'arco-íris', 'turbo', 'captura', 'capture', 'reversal', 'inversão', 'teracristal',
    'jet', 'jato', 'gift', 'presente', 'terapagos', 'boomerang', 'bumerangue',
    'medical', 'medicinal', 'v guard', 'guarda v', 'therapeutic', 'terapêutica',
    'lucky', 'sorte', 'fusion', 'fusão', 'strike', 'golpe', 'speed', 'velocidade',
    'horror', 'heat', 'calor', 'impact', 'twin', 'gêmea', 'coating', 'unit'
  ];
  if (specialKeywords.some(k => normPt.includes(k) || normEn.includes(k))) {
    return false;
  }

  if (sCode === 'BAS' || sCode === 'SVE' || sCode === 'SV-BE') return true;
  if (cNum === 'ENERGIA') return true;
  if (normPt.includes('básica') || normEn.includes('basic energy')) return true;

  const basicNames = [
    'energia de planta', 'energia de grama', 'grass energy',
    'energia de fogo', 'fire energy',
    'energia de água', 'energia de agua', 'water energy',
    'energia de raios', 'energia de raio', 'energia elétrica', 'energia eletrica', 'lightning energy',
    'energia psíquica', 'energia psiquica', 'psychic energy',
    'energia de luta', 'fighting energy',
    'energia de escuridão', 'energia de escuridao', 'darkness energy',
    'energia de metal', 'energia de aço', 'energia de aco', 'metal energy',
    'energia de fada', 'fairy energy'
  ];
  if (basicNames.some(b => normPt.includes(b) || normEn.includes(b))) {
    return true;
  }

  if ((sCode === 'SUM' || sCode === 'SM1') && ['164','165','166','167','168','169','170','171','172'].includes(cNum)) return true;
  if ((sCode === 'SSH' || sCode === 'SWSH1') && ['189','190','191','192','193','194','195','196'].includes(cNum)) return true;

  return false;
};

const TRAINER_KEYWORDS = [
  'cynthia', 'cintia', 'lillie', 'lilian', 'hau', 'bug catcher', 'caca-inseto', 'caça-inseto',
  'mysterious treasure', 'tesouro misterioso', 'switch', 'substituicao', 'substituição',
  'tate & liza', 'tate e liza', 'fan club', 'fa clube', 'fã-clube', 'communication', 'comunicacao', 'comunicação',
  'fisherman', 'pescador', 'recycle system', 'reciclagem de energia', 'u-turn board', 'prancha de fuga',
  'rescue stretcher', 'maca de resgate', 'research', 'pesquisa', 'boss', 'ordens', 'ball', 'bola',
  'candy', 'doce', 'rod', 'vara', 'retrieval', 'recuperacao', 'recuperação', 'escape rope', 'corda',
  'judge', 'juiz', 'marnie', 'guzma', 'acerola', 'volkner', 'welder', 'soldadora', 'crystal', 'cristal',
  'hearth', 'lareira', 'forest', 'floresta', 'plant', 'usina', 'stamp', 'carimbo', 'pokegear', 'pokégear',
  'bike', 'bicicleta', 'radar', 'potion', 'pocao', 'poção', 'pokenav', 'pokénav', 'stretcher', 'elixir',
  'treinador', 'trainer', 'supporter', 'apoiador', 'item', 'estadio', 'estádio', 'ferramenta', 'tool'
];

export const isKnownTrainer = (namePt: string, nameEn: string): boolean => {
  if (!namePt && !nameEn) return false;
  if (isKnownEnergy(namePt, nameEn, '', '', '')) return false;
  return matchPokemonIdsByName(nameEn, namePt).length === 0;
};

export const isKnownEnergy = (namePt: string, nameEn: string, setCode: string, color: string, cardNum: string): boolean => {
  const nPt = (namePt || '').toLowerCase();
  const nEn = (nameEn || '').toLowerCase();
  const sCode = (setCode || '').toUpperCase();
  const cNum = (cardNum || '').toLowerCase();
  return (
    color === 'E' ||
    sCode === 'SVE' ||
    sCode === 'BAS' ||
    sCode === 'SV-BE' ||
    cNum === 'energia' ||
    nPt.includes('energia') ||
    nEn.includes('energy')
  );
};

export const normalizeCardNumber = (num: string | number | undefined | null): string => {
  if (num === undefined || num === null) return '';
  const str = String(num).trim().replace(/^#+/, '').trim();
  const part = str.split('/')[0].trim();
  if (/^\d+$/.test(part)) {
    return part.replace(/^0+/, '') || '0';
  }
  return part.toUpperCase();
};

export const normalizeSetCode = (code: string | undefined | null): string => {
  if (!code) return '';
  const upper = code.trim().toUpperCase();
  if (upper === 'SVI') return 'SV1';
  return upper;
};

export const normalizeCardName = (name: string | undefined | null): string => {
  if (!name) return '';
  return name.trim().toLowerCase().replace(/\s+/g, ' ');
};

export const areCardNamesCompatible = (
  cardA: { name_pt?: string; name_en?: string },
  cardB: { name_pt?: string; name_en?: string }
): boolean => {
  const ptA = normalizeCardName(cardA.name_pt);
  const enA = normalizeCardName(cardA.name_en);
  const ptB = normalizeCardName(cardB.name_pt);
  const enB = normalizeCardName(cardB.name_en);

  if ((!ptA && !enA) || (!ptB && !enB)) return true;
  if (
    (ptA && (ptA === ptB || ptA === enB)) ||
    (enA && (enA === ptB || enA === enB))
  ) {
    return true;
  }

  const idsA = matchPokemonIdsByName(cardA.name_en || '', cardA.name_pt || '');
  const idsB = matchPokemonIdsByName(cardB.name_en || '', cardB.name_pt || '');

  if (idsA.length > 0 && idsB.length > 0) {
    return idsA.some(id => idsB.includes(id));
  }
  if ((idsA.length > 0 && idsB.length === 0) || (idsA.length === 0 && idsB.length > 0)) {
    return false;
  }

  if (ptA && ptB && (ptA.includes(ptB) || ptB.includes(ptA))) return true;
  if (enA && enB && (enA.includes(enB) || enB.includes(enA))) return true;

  return false;
};

export const findExistingCardIndex = (
  list: Card[],
  target: {
    id?: string;
    set_code?: string;
    card_number?: string;
    name_pt?: string;
    name_en?: string;
    color_code?: string;
  }
): number => {
  if (target.id) {
    const idx = list.findIndex(c => c.id === target.id);
    if (idx !== -1) return idx;
  }

  const isBasic = isBasicEnergyCard(
    target.name_pt || '',
    target.name_en || '',
    target.set_code || '',
    target.card_number || '',
    target.color_code || ''
  );

  let targetSet = normalizeSetCode(target.set_code);
  let targetNum = normalizeCardNumber(target.card_number);
  let targetEnergyColor = '';

  if (isBasic) {
    targetEnergyColor = resolveEnergyColor(
      target.name_pt || '',
      target.name_en || '',
      target.color_code || '',
      target.card_number || ''
    );
    if (BASIC_ENERGY_CONFIG[targetEnergyColor]) {
      const meta = BASIC_ENERGY_CONFIG[targetEnergyColor];
      targetSet = meta.code;
      targetNum = normalizeCardNumber(meta.num);
    }
  }

  // Helper to match sets with alias awareness (e.g. CRI <-> ME04, PFL <-> ME02, SVI <-> SV1)
  const isSetEquivalent = (setA: string, setB: string) => {
    if (setA === setB) return true;
    if ((setA === 'ME04' || setA === 'ME4') && setB === 'CRI') return true;
    if ((setB === 'ME04' || setB === 'ME4') && setA === 'CRI') return true;
    if ((setA === 'ME02' || setA === 'ME2') && setB === 'PFL') return true;
    if ((setB === 'ME02' || setB === 'ME2') && setA === 'PFL') return true;
    if ((setA === 'SVI' || setA === 'SV01') && (setB === 'SV1' || setB === 'SVI')) return true;
    return false;
  };

  // 1. Primary check: matching normalized set_code and normalized card_number (and compatible card/Pokémon name)
  if (targetSet && targetNum) {
    const idx = list.findIndex(c => {
      const cSet = normalizeSetCode(c.set_code);
      const cNum = normalizeCardNumber(c.card_number);
      if (!isSetEquivalent(cSet, targetSet) || cNum !== targetNum) return false;
      return areCardNamesCompatible(c, target);
    });
    if (idx !== -1) return idx;
  }

  // 2. Basic Energy fallback: matching energy category and color
  if (isBasic && targetEnergyColor) {
    const idx = list.findIndex(c => {
      const isCardEnergy = c.card_category === 'Energy' || (c.card_category as string) === 'Energia';
      if (!isCardEnergy) return false;
      const cColor = resolveEnergyColor(c.name_pt, c.name_en, c.color_code, c.card_number);
      return cColor === targetEnergyColor;
    });
    if (idx !== -1) return idx;
  }

  // 3. Secondary check: same set_code and matching card name (when card numbers don't conflict)
  if (targetSet) {
    const namePtT = normalizeCardName(target.name_pt);
    const nameEnT = normalizeCardName(target.name_en);

    if (namePtT || nameEnT) {
      const idx = list.findIndex(c => {
        const cSet = normalizeSetCode(c.set_code);
        if (!isSetEquivalent(cSet, targetSet)) return false;

        const namePtC = normalizeCardName(c.name_pt);
        const nameEnC = normalizeCardName(c.name_en);

        const nameMatches =
          (namePtT && (namePtT === namePtC || namePtT === nameEnC)) ||
          (nameEnT && (nameEnT === namePtC || nameEnT === nameEnC));

        if (!nameMatches) return false;

        const cNum = normalizeCardNumber(c.card_number);
        return !cNum || !targetNum || cNum === targetNum;
      });
      if (idx !== -1) return idx;
    }
  }

  return -1;
};

export const normalizeDeck = (rawDeck: Deck): Deck => {
  const cards = (rawDeck.cards || []).map(item => {
    let section = item.section;
    if (isKnownEnergy(item.name, item.name, item.set || '', '', '')) {
      section = 'energies';
    } else if (isKnownTrainer(item.name, item.name)) {
      section = 'trainers';
    }
    let setStr = item.set || '';
    if (setStr.includes('Caos Ascendente - CRI ')) {
      setStr = setStr.replace('Caos Ascendente - CRI ', 'Caos Ascendente - ME04 ');
    }
    if (setStr.includes('Fogo Fantasmagórico - PFL ')) {
      setStr = setStr.replace('Fogo Fantasmagórico - PFL ', 'Fogo Fantasmagórico - ME02 ');
    }
    return { ...item, set: setStr, section };
  });

  const pokeCount = cards.filter(c => c.section === 'pokemon').reduce((a, b) => a + b.count, 0);
  const trainerCount = cards.filter(c => c.section === 'trainers').reduce((a, b) => a + b.count, 0);
  const energyCount = cards.filter(c => c.section === 'energies').reduce((a, b) => a + b.count, 0);

  return {
    ...rawDeck,
    cards,
    stats: {
      pokemon: pokeCount,
      trainers: trainerCount,
      energies: energyCount,
      total: pokeCount + trainerCount + energyCount
    }
  };
};

const HEALED_POKEMON_COLOR_BY_SET_NUM: Record<string, string> = {
  'ME01#101': 'O', // Latios (Dragão)
  'ME01#88': 'D',  // Yveltal (Sombrio)
  'ME01#89': 'D',  // Nickit (Sombrio)
  'ME03#49': 'D',  // Haunter (Sombrio)
  'ME03#50': 'D',  // Gengar (Sombrio)
  'ME05#52': 'D',  // Malamar (Sombrio)
  'ME05#54': 'D',  // Thievul (Sombrio)
  'ME05#57': 'D',  // Maschiff (Sombrio)
  'ME05#58': 'D',  // Mabosstiff (Sombrio)
  'ME05#59': 'D',  // Chi-Yu (Sombrio)
  'ME05#92': 'D',  // Thievul (Sombrio)
  'ME01#68': 'F',  // Sandshrew (Lutador)
  'ME01#69': 'F',  // Sandslash (Lutador)
  'ME01#73': 'F',  // Hariyama (Lutador)
  'ME01#82': 'F',  // Nacli (Lutador)
  'ME03#39': 'F',  // Hippopotas (Lutador)
  'ME03#40': 'F',  // Hippowdon (Lutador)
  'ME03#43': 'F',  // Barbaracle (Lutador)
  'ME04#47': 'F',  // Claydol (Lutador)
  'ME05#42': 'F',  // Mankey (Lutador)
  'ME05#47': 'F',  // Koraidon (Lutador)
  'MEP#68': 'F',   // Makuhita (Lutador)
  'MEP#87': 'F',   // Binacle (Lutador)
};

interface LocalCardMeta {
  price?: number | null;
  price_updated_at?: string | null;
  is_deck_card?: boolean;
  is_collection?: boolean;
  quantity?: number;
  updated_at: string;
}

const LOCAL_CARD_META_KEY = 'pokedex_tcg_card_meta';
const LOCAL_ADDED_CARDS_KEY = 'pokedex_tcg_added_cards';
const LOCAL_DELETED_CARDS_KEY = 'pokedex_tcg_deleted_cards';
const LOCAL_DIRTY_FLAG_KEY = 'pokedex_tcg_local_dirty';

function getCardCanonicalKey(c: { id?: string; set_code?: string; card_number?: string; name_pt?: string; name_en?: string }): string {
  if (c.set_code && c.card_number) {
    const pokeIds = matchPokemonIdsByName(c.name_en || '', c.name_pt || '');
    const pokeSuffix = pokeIds.length > 0 ? `#p${pokeIds.join('-')}` : '';
    return `${normalizeSetCode(c.set_code)}#${normalizeCardNumber(c.card_number)}${pokeSuffix}`;
  }
  return c.id || '';
}

function getCardLegacyKey(c: { id?: string; set_code?: string; card_number?: string }): string {
  if (c.set_code && c.card_number) {
    return `${normalizeSetCode(c.set_code)}#${normalizeCardNumber(c.card_number)}`;
  }
  return c.id || '';
}

function loadLocalAddedCardsMap(): Record<string, Card> {
  try {
    if (typeof window === 'undefined') return {};
    const raw = localStorage.getItem(LOCAL_ADDED_CARDS_KEY);
    return raw ? JSON.parse(raw) : {};
  } catch {
    return {};
  }
}

function saveLocalAddedCard(card: Card) {
  try {
    if (typeof window === 'undefined') return;
    const map = loadLocalAddedCardsMap();
    const key = getCardCanonicalKey(card) || card.id;
    if (key) {
      map[key] = card;
      localStorage.setItem(LOCAL_ADDED_CARDS_KEY, JSON.stringify(map));
    }
    const deleted = loadLocalDeletedCardsMap();
    const legacyKey = getCardLegacyKey(card);
    let delChanged = false;
    for (const k of [key, legacyKey, card.id]) {
      if (k && deleted[k]) {
        delete deleted[k];
        delChanged = true;
      }
    }
    if (delChanged) {
      localStorage.setItem(LOCAL_DELETED_CARDS_KEY, JSON.stringify(deleted));
    }
    localStorage.setItem(LOCAL_DIRTY_FLAG_KEY, 'true');
  } catch {
    // ignore
  }
}

function loadLocalDeletedCardsMap(): Record<string, boolean> {
  try {
    if (typeof window === 'undefined') return {};
    const raw = localStorage.getItem(LOCAL_DELETED_CARDS_KEY);
    return raw ? JSON.parse(raw) : {};
  } catch {
    return {};
  }
}

function markLocalCardDeleted(card: Card) {
  try {
    if (typeof window === 'undefined') return;
    const deleted = loadLocalDeletedCardsMap();
    const canonicalKey = getCardCanonicalKey(card);
    const legacyKey = getCardLegacyKey(card);
    if (canonicalKey) deleted[canonicalKey] = true;
    if (legacyKey) deleted[legacyKey] = true;
    if (card.id) deleted[card.id] = true;
    localStorage.setItem(LOCAL_DELETED_CARDS_KEY, JSON.stringify(deleted));

    const added = loadLocalAddedCardsMap();
    let changed = false;
    for (const k of [canonicalKey, legacyKey, card.id]) {
      if (k && added[k]) {
        delete added[k];
        changed = true;
      }
    }
    if (changed) {
      localStorage.setItem(LOCAL_ADDED_CARDS_KEY, JSON.stringify(added));
    }
    localStorage.setItem(LOCAL_DIRTY_FLAG_KEY, 'true');
  } catch {
    // ignore
  }
}

function loadLocalCardMetaMap(): Record<string, LocalCardMeta> {
  try {
    if (typeof window === 'undefined') return {};
    const raw = localStorage.getItem(LOCAL_CARD_META_KEY);
    return raw ? JSON.parse(raw) : {};
  } catch {
    return {};
  }
}

function saveLocalCardMeta(
  card: { id?: string; set_code?: string; card_number?: string; name_pt?: string; name_en?: string },
  patch: Partial<LocalCardMeta>
) {
  try {
    if (typeof window === 'undefined') return;
    const map = loadLocalCardMetaMap();
    const now = patch.updated_at || new Date().toISOString();
    const canonicalKey = getCardCanonicalKey(card);
    const legacyKey = getCardLegacyKey(card);
    const idKey = card.id || '';

    const updateKey = (k: string) => {
      if (!k) return;
      map[k] = {
        ...(map[k] || {}),
        ...patch,
        updated_at: now
      };
    };

    updateKey(canonicalKey);
    if (legacyKey && legacyKey !== canonicalKey) {
      updateKey(legacyKey);
    }
    if (idKey && idKey !== canonicalKey) {
      updateKey(idKey);
    }
    localStorage.setItem(LOCAL_CARD_META_KEY, JSON.stringify(map));
    localStorage.setItem(LOCAL_DIRTY_FLAG_KEY, 'true');
  } catch {
    // ignore
  }
}

const normalizeCards = (rawCards: Card[], applyLocalMeta: boolean = true): Card[] => {
  const mappedList: Card[] = rawCards.map((rawC): Card => {
    const c = {
      ...rawC,
      name_pt: fixMojibake(rawC.name_pt || ''),
      name_en: fixMojibake(rawC.name_en || rawC.name_pt || ''),
      set_pt: fixMojibake(rawC.set_pt || ''),
      set_en: fixMojibake(rawC.set_en || rawC.set_pt || '')
    };

    // Migrate misclassified CRI cards to ME04 (Caos Ascendente)
    if (c.set_code === 'CRI' && ((c.set_pt && c.set_pt.toLowerCase().includes('caos')) || (c.set_en && c.set_en.toLowerCase().includes('chaos')))) {
      c.set_code = 'ME04';
    }

    // Migrate misclassified PFL cards to ME02 (Fogo Fantasmagórico)
    if (c.set_code === 'PFL' && ((c.set_pt && c.set_pt.toLowerCase().includes('fogo')) || (c.set_en && c.set_en.toLowerCase().includes('phantasmal')))) {
      c.set_code = 'ME02';
    }

    // Heal Dragon 'N' code to 'O' and heal previously mis-mapped Sombrio/Lutador cards
    if (c.color_code === 'N') {
      c.color_code = 'O';
    }
    const canonicalLookupKey = `${normalizeSetCode(c.set_code)}#${normalizeCardNumber(c.card_number)}`;
    if (HEALED_POKEMON_COLOR_BY_SET_NUM[canonicalLookupKey]) {
      c.color_code = HEALED_POKEMON_COLOR_BY_SET_NUM[canonicalLookupKey];
    }

    // Determine standard category using National Dex species verification
    const hasPokemonMatch = matchPokemonIdsByName(c.name_en, c.name_pt).length > 0;
    let category: 'Pokémon' | 'Trainer' | 'Energy' = 'Pokémon';
    
    if (isKnownEnergy(c.name_pt, c.name_en, c.set_code, c.color_code, c.card_number)) {
      category = 'Energy';
    } else if (!hasPokemonMatch) {
      category = 'Trainer';
    } else {
      category = 'Pokémon';
    }

    // Special Energy specific overrides
    if (c.name_en.toLowerCase().includes('bubbly') || ((c.set_code === 'CRI' || c.set_code === 'ME04' || c.set_code === 'ME4') && (c.card_number === '084' || c.card_number === '84'))) {
      return {
        ...c,
        set_code: 'ME04',
        card_number: '084',
        card_category: 'Energy' as const,
        color_slug: 'energy',
        color_code: 'E',
        image_url: getStorageCardUrl('cri_084.png')
      };
    }

    if (c.name_en.toLowerCase().includes('weakness guard') || (c.set_code === 'UNM' && (c.card_number === '213' || c.card_number === '0213'))) {
      return {
        ...c,
        set_code: 'UNM',
        card_number: '213',
        card_category: 'Energy' as const,
        color_slug: 'energy',
        color_code: 'C',
        image_url: getStorageCardUrl('unm_213.png')
      };
    }

    const effectiveColor = resolveEnergyColor(c.name_pt, c.name_en, c.color_code, c.card_number);
    const isBasicEnergy = isBasicEnergyCard(c.name_pt, c.name_en, c.set_code, c.card_number, c.color_code);

    if (isBasicEnergy && BASIC_ENERGY_CONFIG[effectiveColor]) {
      const meta = BASIC_ENERGY_CONFIG[effectiveColor];
      const validFirebaseUrl = c.image_url && c.image_url.includes('firebasestorage.googleapis.com') ? c.image_url : '';
      const finalImage = validFirebaseUrl || (effectiveColor === 'F' ? meta.cdn : getStorageCardUrl(meta.filename));

      return {
        ...c,
        set_code: meta.code,
        card_number: meta.num,
        color_code: effectiveColor,
        color_name: COLOR_MAP[effectiveColor]?.name || c.color_name || 'Energy',
        color_slug: 'energy',
        color_bg: COLOR_MAP[effectiveColor]?.bg || c.color_bg || '#F59E0B',
        image_url: finalImage,
        card_category: 'Energy' as const
      };
    }

    // Resolve standard set code and image_url
    let setCodeUpper = (c.set_code || '').toUpperCase();
    if (setCodeUpper === 'SVI') {
      setCodeUpper = 'SV1';
    }

    let imageUrl = c.image_url;
    // Heal any image_url that was previously corrupted to non-existent svi_*.png back to sv1_*.png
    if (imageUrl && imageUrl.includes('cards%2Fsvi_')) {
      imageUrl = imageUrl.replace('cards%2Fsvi_', 'cards%2Fsv1_');
    }

    // Heal MEP promo cards whose image_url previously fell back to broken pokemontcg.io/mep or missing pkmncards scans
    if (setCodeUpper === 'MEP') {
      const numDigits = (c.card_number || '').replace(/\D/g, '');
      const paddedMepNum = (numDigits || '1').padStart(3, '0');
      if (
        !imageUrl ||
        /pokemontcg\.io\/mep/i.test(imageUrl) ||
        (/pkmncards\.com\/wp-content\/uploads\/mebsp_en_/i.test(imageUrl) && parseInt(numDigits || '0', 10) !== 115)
      ) {
        imageUrl = `https://limitlesstcg.nyc3.cdn.digitaloceanspaces.com/tpci/MEP/MEP_${paddedMepNum}_R_EN.png`;
      }
    }

    const imageFilename = c.image_filename || `${setCodeUpper.toLowerCase()}_${c.card_number}.png`;

    // Only assign default storage URL if imageUrl is truly missing or empty, preserving custom/online scans
    if (!imageUrl) {
      imageUrl = getStorageCardUrl(imageFilename);
    }

    let colorSlug = c.color_slug;
    let colorName = c.color_name;
    let colorBg = c.color_bg;

    if (category === 'Trainer') {
      colorSlug = 'trainer';
      colorName = 'Trainer';
      colorBg = '#14B8A6';
    } else if (category === 'Energy') {
      colorSlug = 'energy';
      colorName = 'Energy';
      colorBg = '#F59E0B';
    } else if (category === 'Pokémon') {
      const mappedColor = COLOR_MAP[c.color_code] || COLOR_MAP['C'];
      if (!colorSlug || colorSlug === 'trainer' || c.color_name === 'Trainer' || HEALED_POKEMON_COLOR_BY_SET_NUM[canonicalLookupKey]) {
        colorSlug = mappedColor.slug;
        colorName = mappedColor.name;
        colorBg = mappedColor.bg;
      }
    }

    return {
      ...c,
      set_code: setCodeUpper || c.set_code,
      image_filename: imageFilename,
      card_category: category,
      color_slug: colorSlug,
      color_name: colorName,
      color_bg: colorBg,
      image_url: imageUrl
    };
  });

  // Deduplicate cards by canonical set_code, card_number and Pokémon species/name to avoid merging different Pokémon
  const seenMap = new Map<string, Card>();
  for (const c of mappedList) {
    const baseKey = getCardCanonicalKey(c) || (c.id || Math.random().toString());
    const existingWithBaseKey = seenMap.get(baseKey);
    const key = (existingWithBaseKey && !areCardNamesCompatible(existingWithBaseKey, c))
      ? `${baseKey}#${normalizeCardName(c.name_pt || c.name_en || c.id)}`
      : baseKey;

    if (seenMap.has(key)) {
      const existing = seenMap.get(key)!;
      existing.quantity = (existing.quantity || 0) + (c.quantity || 0);
      if (Array.isArray(c.decks)) {
        existing.decks = Array.from(new Set([...(existing.decks || []), ...c.decks]));
      }
      if (c.price !== undefined) existing.price = c.price;
      if (c.price_updated_at) existing.price_updated_at = c.price_updated_at;
      if (c.is_deck_card !== undefined) existing.is_deck_card = c.is_deck_card;
      if (c.is_collection !== undefined) existing.is_collection = c.is_collection;
      if (c.updated_at && (!existing.updated_at || c.updated_at > existing.updated_at)) {
        existing.updated_at = c.updated_at;
      }
    } else {
      seenMap.set(key, c);
    }
  }

  let deduped = Array.from(seenMap.values());
  if (!applyLocalMeta) {
    return deduped;
  }

  // Merge in any locally added cards that were not in rawCards (e.g. when rawCards comes from an older Firestore snapshot)
  const deletedMap = loadLocalDeletedCardsMap();
  deduped = deduped.filter(c => {
    const cKey = getCardCanonicalKey(c);
    return !deletedMap[cKey] && !deletedMap[c.id];
  });

  const localAddedMap = loadLocalAddedCardsMap();
  const existingKeys = new Set<string>();
  for (const c of deduped) {
    existingKeys.add(getCardCanonicalKey(c));
    if (c.id) existingKeys.add(c.id);
  }
  for (const addedCard of Object.values(localAddedMap)) {
    if (!addedCard) continue;
    const aKey = getCardCanonicalKey(addedCard);
    if (deletedMap[aKey] || deletedMap[addedCard.id]) continue;
    if (!existingKeys.has(aKey) && !existingKeys.has(addedCard.id)) {
      deduped.unshift(addedCard);
      existingKeys.add(aKey);
      if (addedCard.id) existingKeys.add(addedCard.id);
    }
  }

  const localMetaMap = loadLocalCardMetaMap();
  let metaUpdatedFromCloud = false;

  const merged = deduped.map((c) => {
    const canonicalKey = getCardCanonicalKey(c);
    const legacyKey = getCardLegacyKey(c);
    const meta = localMetaMap[canonicalKey] || localMetaMap[c.id] || localMetaMap[legacyKey];

    if (meta && meta.updated_at) {
      const metaTime = new Date(meta.updated_at).getTime() || 0;
      const cardTime = c.updated_at ? (new Date(c.updated_at).getTime() || 0) : 0;

      if (metaTime >= cardTime) {
        const nextCard: Card = {
          ...c,
          updated_at: meta.updated_at
        };
        if (meta.price !== undefined) {
          if (meta.price === null) {
            delete nextCard.price;
          } else {
            nextCard.price = meta.price;
          }
        }
        if (meta.price_updated_at !== undefined) {
          if (meta.price_updated_at === null) {
            delete nextCard.price_updated_at;
          } else {
            nextCard.price_updated_at = meta.price_updated_at;
          }
        }
        if (meta.is_deck_card !== undefined) {
          nextCard.is_deck_card = meta.is_deck_card;
        }
        if (meta.is_collection !== undefined) {
          nextCard.is_collection = meta.is_collection;
        }
        if (meta.quantity !== undefined) {
          nextCard.quantity = meta.quantity;
        }
        return nextCard;
      }
    }

    // If cloud card has price, is_deck_card or is_collection and is newer than localMeta, persist to localMeta
    if (c.price !== undefined || c.is_deck_card !== undefined || c.is_collection !== undefined || c.updated_at) {
      const entry: LocalCardMeta = {
        ...(meta || {}),
        price: c.price !== undefined ? c.price : meta?.price,
        price_updated_at: c.price_updated_at || meta?.price_updated_at,
        is_deck_card: c.is_deck_card !== undefined ? c.is_deck_card : meta?.is_deck_card,
        is_collection: c.is_collection !== undefined ? c.is_collection : meta?.is_collection,
        updated_at: c.updated_at || meta?.updated_at || new Date().toISOString()
      };
      if (canonicalKey) localMetaMap[canonicalKey] = entry;
      if (c.id) localMetaMap[c.id] = entry;
      metaUpdatedFromCloud = true;
    }

    return c;
  });

  if (metaUpdatedFromCloud) {
    try {
      localStorage.setItem(LOCAL_CARD_META_KEY, JSON.stringify(localMetaMap));
    } catch {
      // ignore
    }
  }

  return merged;
};

const CollectionContext = createContext<CollectionContextType | undefined>(undefined);

export const CollectionProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const { user, isAllowed, guestShareToken } = useAuth();
  const isReadOnly = Boolean(guestShareToken);
  
  const [cards, setCards] = useState<Card[]>(() => {
    const saved = localStorage.getItem('pokedex_tcg_cards');
    const parsed = saved ? JSON.parse(saved) : (initialCards as Card[]);
    return normalizeCards(parsed);
  });

  const [decks, setDecks] = useState<Deck[]>(() => {
    const saved = localStorage.getItem('pokedex_tcg_decks');
    const parsed = saved ? JSON.parse(saved) : (initialDecks as Deck[]);
    return (parsed || []).map(normalizeDeck);
  });

  const [filters, setFilters] = useState<FilterState>(defaultFilters);
  const [selectedCard, setSelectedCard] = useState<Card | null>(null);
  const [selectedDeck, setSelectedDeck] = useState<Deck | null>(decks[0] || null);

  const [notes, setNotes] = useState<Record<string, string>>(() => {
    const saved = localStorage.getItem('pokedex_tcg_notes');
    return saved ? JSON.parse(saved) : {};
  });

  const [isMuted, setIsMuted] = useState<boolean>(() => {
    try {
      if (typeof window !== 'undefined') {
        const stored = localStorage.getItem('pokedex_muted');
        if (stored !== null) {
          return stored === 'true';
        }
      }
    } catch {
      // ignore
    }
    return soundEffects.getIsMuted();
  });
  const [syncing, setSyncing] = useState<boolean>(false);
  const [syncStatus, setSyncStatus] = useState<CloudSyncStatus>('idle');
  const [lastSyncedAt, setLastSyncedAt] = useState<Date | null>(null);
  const [isInitializedFromCloud, setIsInitializedFromCloud] = useState<boolean>(false);
  const [toastNotification, setToastNotification] = useState<ToastNotification | null>(null);
  const toastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const showToast = useCallback((message: string, subMessage?: string, type: 'success' | 'info' = 'success') => {
    if (toastTimerRef.current) {
      clearTimeout(toastTimerRef.current);
    }
    setToastNotification({
      id: Date.now(),
      message,
      subMessage,
      type
    });
    toastTimerRef.current = setTimeout(() => {
      setToastNotification(null);
    }, 4500);
  }, []);

  const dismissToast = useCallback(() => {
    if (toastTimerRef.current) {
      clearTimeout(toastTimerRef.current);
    }
    setToastNotification(null);
  }, []);

  // Sharing & Read-Only Visitor State
  const [sharedOwnerName, setSharedOwnerName] = useState<string | null>(null);
  const [sharedCollectionError, setSharedCollectionError] = useState<boolean>(false);
  const [activeShareToken, setActiveShareToken] = useState<string | null>(null);
  const [isManagingShare, setIsManagingShare] = useState<boolean>(false);

  // Dynamic TCG Sets metadata sync state
  const [isSyncingSets, setIsSyncingSets] = useState<boolean>(false);
  const [setsSyncStatus, setSetsSyncStatus] = useState<CloudSyncStatus>('idle');
  const [lastSetsSyncedAt, setLastSetsSyncedAt] = useState<Date | null>(null);
  const [totalSyncedSetsCount, setTotalSyncedSetsCount] = useState<number>(0);
  const [setsVersion, setSetsVersion] = useState<number>(0);

  // Initialize sets metadata from localStorage / Cloud Firestore
  useEffect(() => {
    loadAndApplySetsMetadata().then(res => {
      if (res.lastSyncedAt) {
        setLastSetsSyncedAt(new Date(res.lastSyncedAt));
      }
      if (res.total) {
        setTotalSyncedSetsCount(res.total);
      }
      setSetsVersion(v => v + 1);
    }).catch(err => {
      console.warn('Could not load sets metadata:', err);
    });
  }, []);

  const allSetsList = useMemo(() => {
    return getCachedSetsList();
  }, [setsVersion]);

  const syncSetsMetadata = async (): Promise<{ success: boolean; total: number; error?: string }> => {
    if (isReadOnly) return { success: false, total: 0, error: 'Read-only visitor mode' };
    setIsSyncingSets(true);
    setSetsSyncStatus('syncing');
    soundEffects.playScan();
    try {
      const res = await syncSetsToCloudAndLocal();
      if (res.success) {
        setLastSetsSyncedAt(new Date(res.lastSyncedAt));
        setTotalSyncedSetsCount(res.total);
        setSetsSyncStatus('synced');
        setSetsVersion(v => v + 1);
        soundEffects.playSuccess();
        setTimeout(() => setSetsSyncStatus('idle'), 4000);
        return { success: true, total: res.total };
      } else {
        setSetsSyncStatus('error');
        setTimeout(() => setSetsSyncStatus('idle'), 4000);
        return { success: false, total: 0, error: 'Falha ao sincronizar coleções' };
      }
    } catch (err: any) {
      console.error('Error syncing sets metadata:', err);
      setSetsSyncStatus('error');
      setTimeout(() => setSetsSyncStatus('idle'), 4000);
      return { success: false, total: 0, error: err?.message || 'Erro ao consultar API de coleções' };
    } finally {
      setIsSyncingSets(false);
    }
  };

  // Dynamic Card Rarities metadata sync state
  const [isSyncingRarities, setIsSyncingRarities] = useState<boolean>(false);
  const [raritiesVersion, setRaritiesVersion] = useState<number>(0);

  // Initialize rarities metadata from localStorage / Cloud Firestore
  useEffect(() => {
    loadAndApplyRaritiesMetadata().then(() => {
      setRaritiesVersion(v => v + 1);
    }).catch(err => {
      console.warn('Could not load rarities metadata:', err);
    });
  }, []);

  const allRaritiesList = useMemo(() => {
    return getCachedRaritiesList();
  }, [raritiesVersion]);

  const syncRaritiesMetadata = async (): Promise<{ success: boolean; total: number; error?: string }> => {
    if (isReadOnly) return { success: false, total: 0, error: 'Read-only visitor mode' };
    setIsSyncingRarities(true);
    soundEffects.playScan();
    try {
      const res = await syncRaritiesToCloudAndLocal();
      setRaritiesVersion(v => v + 1);
      soundEffects.playSuccess();
      return { success: true, total: res.total };
    } catch (err: any) {
      console.error('Failed to sync rarities metadata:', err);
      soundEffects.playAlert();
      return { success: false, total: 0, error: err?.message || 'Falha ao sincronizar raridades' };
    } finally {
      setIsSyncingRarities(false);
    }
  };

  // Local storage persistence (skip in read-only visitor mode so local storage is never polluted)
  useEffect(() => {
    if (isReadOnly) return;
    localStorage.setItem('pokedex_tcg_cards', JSON.stringify(cards));
  }, [cards, isReadOnly]);

  useEffect(() => {
    if (isReadOnly) return;
    localStorage.setItem('pokedex_tcg_decks', JSON.stringify(decks));
  }, [decks, isReadOnly]);

  useEffect(() => {
    if (isReadOnly) return;
    localStorage.setItem('pokedex_tcg_notes', JSON.stringify(notes));
  }, [notes, isReadOnly]);

  // Load shared collection when visiting via ?share=TOKEN
  useEffect(() => {
    if (!guestShareToken) {
      setSharedOwnerName(null);
      setSharedCollectionError(false);
      return;
    }

    let isMounted = true;

    async function loadSharedData() {
      try {
        setSyncStatus('syncing');
        setSyncing(true);
        setSharedCollectionError(false);
        const data = await loadSharedCollectionFromFirestore(guestShareToken!);
        if (!isMounted) return;

        if (data) {
          setSharedOwnerName(data.ownerName || 'Treinador Pokémon');
          if (data.cards && Array.isArray(data.cards) && data.cards.length > 0) {
            setCards(normalizeCards(data.cards, false));
          } else if (data.quantities) {
            const baseCards = normalizeCards(initialCards as Card[], false);
            setCards(baseCards.map(c => ({
              ...c,
              quantity: data.quantities[c.id] !== undefined ? data.quantities[c.id] : c.quantity
            })));
          }
          if (data.notes) setNotes(data.notes);
          if (data.decks && Array.isArray(data.decks)) setDecks(data.decks.map(normalizeDeck));
          setLastSyncedAt(data.lastUpdated ? new Date(data.lastUpdated) : new Date());
          setSyncStatus('synced');
        } else {
          setSharedCollectionError(true);
          setSyncStatus('error');
        }
      } catch (err) {
        console.error('Error loading shared collection:', err);
        if (isMounted) {
          setSharedCollectionError(true);
          setSyncStatus('error');
        }
      } finally {
        if (isMounted) {
          setSyncing(false);
        }
      }
    }

    loadSharedData();

    return () => {
      isMounted = false;
    };
  }, [guestShareToken]);

  // Load from Firestore on authenticated owner login (when not in guestShareToken mode)
  useEffect(() => {
    if (guestShareToken || !user?.uid || !isAllowed) {
      setIsInitializedFromCloud(false);
      return;
    }

    let isMounted = true;

    async function loadCloudData() {
      try {
        setSyncStatus('syncing');
        setSyncing(true);
        const data = await loadUserCollectionFromFirestore(user!.uid);
        
        if (!isMounted) return;

        if (data) {
          if (data.cards && Array.isArray(data.cards) && data.cards.length > 0) {
            // Merge cloud cards with any newer in-session or localStorage edits
            setCards(prev => {
              const prevByKey = new Map<string, Card>();
              for (const p of prev) {
                prevByKey.set(getCardCanonicalKey(p), p);
                if (p.id) prevByKey.set(p.id, p);
              }

              const cloudKeys = new Set<string>();
              const normalizedCloud = normalizeCards(data.cards, true).map(cloudCard => {
                const cKey = getCardCanonicalKey(cloudCard);
                cloudKeys.add(cKey);
                if (cloudCard.id) cloudKeys.add(cloudCard.id);

                const localMatch = prevByKey.get(cKey) || prevByKey.get(cloudCard.id);
                if (!localMatch) return cloudCard;

                const localTime = localMatch.updated_at ? (new Date(localMatch.updated_at).getTime() || 0) : 0;
                const cloudTime = cloudCard.updated_at ? (new Date(cloudCard.updated_at).getTime() || 0) : 0;

                if (localTime > cloudTime) {
                  const mergedCard: Card = {
                    ...cloudCard,
                    is_deck_card: localMatch.is_deck_card,
                    is_collection: localMatch.is_collection,
                    quantity: localMatch.quantity,
                    updated_at: localMatch.updated_at
                  };
                  if (localMatch.price !== undefined && localMatch.price !== null) {
                    mergedCard.price = localMatch.price;
                  } else {
                    delete mergedCard.price;
                  }
                  if (localMatch.price_updated_at) {
                    mergedCard.price_updated_at = localMatch.price_updated_at;
                  } else {
                    delete mergedCard.price_updated_at;
                  }
                  return mergedCard;
                }
                return cloudCard;
              });

              // Preserve any cards present in local `prev` that were not yet in Firestore `data.cards`
              const deletedMap = loadLocalDeletedCardsMap();
              const localOnlyCards: Card[] = [];
              for (const localCard of prev) {
                const lKey = getCardCanonicalKey(localCard);
                if (deletedMap[lKey] || deletedMap[localCard.id]) continue;
                if (!cloudKeys.has(lKey) && !cloudKeys.has(localCard.id)) {
                  if (localCard.id?.startsWith('custom-card-') || localCard.updated_at || (localCard.quantity || 0) > 0) {
                    localOnlyCards.push(localCard);
                    cloudKeys.add(lKey);
                    if (localCard.id) cloudKeys.add(localCard.id);
                  }
                }
              }

              return localOnlyCards.length > 0 ? [...localOnlyCards, ...normalizedCloud] : normalizedCloud;
            });
          } else if (data.quantities) {
            setCards(prev => normalizeCards(prev.map(c => ({
              ...c,
              quantity: data.quantities[c.id] !== undefined ? data.quantities[c.id] : c.quantity
            })), true));
          }
          if (data.notes) setNotes(data.notes);
          if (data.decks && Array.isArray(data.decks)) setDecks(data.decks.map(normalizeDeck));
          setActiveShareToken(data.shareToken || null);
          setLastSyncedAt(data.lastUpdated ? new Date(data.lastUpdated) : new Date());
          setSyncStatus('synced');
        } else {
          // New user first time: persist initial state so Firestore document is created immediately
          const quantities: Record<string, number> = {};
          const normalizedInitial = normalizeCards(initialCards as Card[]);
          normalizedInitial.forEach((c: any) => { quantities[c.id] = c.quantity || 0; });
          await syncUserCollectionToFirestore(user!.uid, {
            quantities,
            notes: {},
            decks: initialDecks as any,
            cards: normalizedInitial as any
          });
          setLastSyncedAt(new Date());
          setSyncStatus('synced');
        }
      } catch (err) {
        console.error('Error loading cloud collection:', err);
        setSyncStatus('error');
      } finally {
        if (isMounted) {
          setSyncing(false);
          setIsInitializedFromCloud(true);
        }
      }
    }

    loadCloudData();

    return () => {
      isMounted = false;
    };
  }, [user?.uid, isAllowed, guestShareToken]);

  // Continuous Automatic Debounced Sync to Firestore (Real-Time Background Sync)
  useEffect(() => {
    if (isReadOnly || !isInitializedFromCloud || !user?.uid || !isAllowed) return;

    setSyncStatus('syncing');
    setSyncing(true);

    const timer = setTimeout(async () => {
      try {
        const quantities: Record<string, number> = {};
        cards.forEach(c => { quantities[c.id] = c.quantity; });
        const ownerName = user.displayName || user.email?.split('@')[0] || 'Treinador Pokémon';
        
        await syncUserCollectionToFirestore(user.uid, {
          quantities,
          notes,
          decks,
          cards,
          shareToken: activeShareToken,
          ownerName
        });

        try {
          localStorage.removeItem(LOCAL_DIRTY_FLAG_KEY);
        } catch {
          // ignore
        }

        setSyncStatus('synced');
        setSyncing(false);
        setLastSyncedAt(new Date());
      } catch (err) {
        console.error('Auto-sync to Firestore error:', err);
        setSyncStatus('error');
        setSyncing(false);
      }
    }, 350);

    return () => clearTimeout(timer);
  }, [cards, notes, decks, isInitializedFromCloud, user?.uid, user?.displayName, user?.email, isAllowed, isReadOnly, activeShareToken]);

  const setMuted = (muted: boolean) => {
    setIsMuted(muted);
    soundEffects.setMuted(muted);
    if (!muted) soundEffects.playClick();
  };

  const toggleMute = () => {
    setMuted(!isMuted);
  };

  const updateCardQuantity = (cardId: string, delta: number) => {
    if (isReadOnly) return;
    soundEffects.playClick();
    const nowIso = new Date().toISOString();
    setCards(prev => prev.map(c => {
      if (c.id === cardId) {
        const nextQty = Math.max(0, c.quantity + delta);
        saveLocalCardMeta(c, { quantity: nextQty, updated_at: nowIso });
        return { ...c, quantity: nextQty, updated_at: nowIso };
      }
      return c;
    }));

    if (selectedCard && selectedCard.id === cardId) {
      setSelectedCard(prev => prev ? { ...prev, quantity: Math.max(0, prev.quantity + delta), updated_at: nowIso } : null);
    }
  };

  const toggleCardCollection = (cardId: string): { nextInCollection: boolean; removedMain: boolean } | null => {
    if (isReadOnly) return null;
    const targetCard = cards.find(c => c.id === cardId);
    if (!targetCard) return null;

    const nextInCollection = !targetCard.is_collection;
    const removedMain = !nextInCollection && Boolean(targetCard.is_deck_card);
    if (nextInCollection) {
      soundEffects.playFoilShine();
    } else {
      soundEffects.playClick();
    }

    const nowIso = new Date().toISOString();
    setCards(prev => prev.map(c => {
      if (c.id === cardId) {
        const nextMain = removedMain ? false : c.is_deck_card;
        const nextCard: Card = {
          ...c,
          is_collection: nextInCollection,
          ...(removedMain ? { is_deck_card: false } : {}),
          updated_at: nowIso
        };
        saveLocalCardMeta(nextCard, {
          is_collection: nextInCollection,
          ...(removedMain ? { is_deck_card: nextMain } : {}),
          updated_at: nowIso
        });
        if (nextCard.id?.startsWith('custom-card-')) {
          saveLocalAddedCard(nextCard);
        }
        return nextCard;
      }
      return c;
    }));

    if (selectedCard && selectedCard.id === cardId) {
      setSelectedCard(prev => prev ? {
        ...prev,
        is_collection: nextInCollection,
        ...(removedMain ? { is_deck_card: false } : {}),
        updated_at: nowIso
      } : null);
    }

    return { nextInCollection, removedMain };
  };

  const updateCardNote = (cardId: string, note: string) => {
    if (isReadOnly) return;
    setNotes(prev => ({
      ...prev,
      [cardId]: note
    }));
  };

  const addNewCard = (cardData: Partial<Card>): Card & { isDuplicate?: boolean } => {
    const qtyToAdd = Math.max(1, Number(cardData.quantity) || 1);
    const existingIndex = findExistingCardIndex(cards, cardData);

    if (existingIndex >= 0) {
      const existingCard = cards[existingIndex];
      if (isReadOnly) {
        return {
          ...existingCard,
          isDuplicate: true
        };
      }

      soundEffects.playScan();
      const nowIso = new Date().toISOString();
      const nextQuantity = existingCard.quantity + qtyToAdd;

      const updatedCard: Card = {
        ...existingCard,
        quantity: nextQuantity,
        is_foil: existingCard.is_foil || !!cardData.is_foil,
        image_url: (cardData.image_url && !existingCard.image_url) 
          ? cardData.image_url 
          : existingCard.image_url,
        updated_at: nowIso
      };

      saveLocalCardMeta(updatedCard, { quantity: nextQuantity, updated_at: nowIso });
      saveLocalAddedCard(updatedCard);
      setCards(prev => prev.map((c, idx) => (idx === existingIndex ? updatedCard : c)));

      if (selectedCard && selectedCard.id === existingCard.id) {
        setSelectedCard(updatedCard);
      }

      soundEffects.playSuccess();

      return {
        ...updatedCard,
        isDuplicate: true
      };
    }

    const nowIso = new Date().toISOString();
    const newId = `custom-card-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`;
    const colorInfo = COLOR_MAP[cardData.color_code || ''] || COLOR_MAP[''];
    
    const newCard: Card = {
      id: newId,
      name_pt: cardData.name_pt || 'New Card',
      name_en: cardData.name_en || cardData.name_pt || 'New Card',
      set_pt: cardData.set_pt || 'Custom Collection',
      set_en: cardData.set_en || 'Custom Set',
      set_code: (cardData.set_code || 'CUS').toUpperCase(),
      card_number: cardData.card_number || '1',
      total_in_set: cardData.total_in_set || '100',
      quantity: qtyToAdd,
      quality: cardData.quality || 'NM',
      language: cardData.language || 'EN',
      rarity_code: cardData.rarity_code || 'C',
      rarity_name: cardData.rarity_name || 'Common',
      color_code: cardData.color_code || '',
      color_name: colorInfo.name,
      color_slug: colorInfo.slug,
      color_bg: colorInfo.bg,
      card_category: cardData.card_category || (colorInfo.name === 'Trainer' ? 'Trainer' : colorInfo.name === 'Energy' ? 'Energy' : 'Pokémon'),
      is_foil: !!cardData.is_foil,
      extras: cardData.extras || '',
      comment: cardData.comment || '',
      image_url: cardData.image_url || '',
      local_image: '',
      decks: [],
      updated_at: nowIso
    };

    if (isReadOnly) {
      return {
        ...newCard,
        isDuplicate: false
      };
    }
    soundEffects.playScan();

    saveLocalCardMeta(newCard, { quantity: qtyToAdd, updated_at: nowIso });
    saveLocalAddedCard(newCard);
    setCards(prev => [newCard, ...prev]);

    if (newCard.set_code) {
      const addedToCatalog = ensureSetInCatalog(newCard.set_code, newCard.set_pt || newCard.set_en);
      if (addedToCatalog) {
        setSetsVersion(v => v + 1);
      }
    }

    return {
      ...newCard,
      isDuplicate: false
    };
  };

  const updateCard = (cardId: string, updatedData: Partial<Card>) => {
    if (isReadOnly) return;
    soundEffects.playClick();
    const nowIso = new Date().toISOString();

    const buildUpdatedCard = (card: Card): { nextCard: Card; metaPatch: Partial<LocalCardMeta> } => {
      const effectiveData: Partial<Card> = { ...updatedData };
      // All main cards automatically belong to the main collection
      if (effectiveData.is_deck_card === true) {
        effectiveData.is_collection = true;
      } else if (effectiveData.is_collection === false && effectiveData.is_deck_card === undefined && card.is_deck_card) {
        effectiveData.is_deck_card = false;
      }

      const nextCard: Card = {
        ...card,
        ...effectiveData,
        updated_at: nowIso
      };
      if ('price' in effectiveData && effectiveData.price === undefined) {
        delete nextCard.price;
      }
      if ('price_updated_at' in effectiveData && effectiveData.price_updated_at === undefined) {
        delete nextCard.price_updated_at;
      }

      const metaPatch: Partial<LocalCardMeta> = { updated_at: nowIso };
      if ('price' in effectiveData) {
        metaPatch.price = effectiveData.price === undefined ? null : effectiveData.price;
      }
      if ('price_updated_at' in effectiveData) {
        metaPatch.price_updated_at = effectiveData.price_updated_at === undefined ? null : effectiveData.price_updated_at;
      }
      if ('is_deck_card' in effectiveData) {
        metaPatch.is_deck_card = Boolean(effectiveData.is_deck_card);
      }
      if ('is_collection' in effectiveData) {
        metaPatch.is_collection = Boolean(effectiveData.is_collection);
      }
      if ('quantity' in effectiveData && effectiveData.quantity !== undefined) {
        metaPatch.quantity = effectiveData.quantity;
      }

      return { nextCard, metaPatch };
    };

    setCards(prev => prev.map(c => {
      if (c.id === cardId) {
        const { nextCard, metaPatch } = buildUpdatedCard(c);
        saveLocalCardMeta(nextCard, metaPatch);
        if (nextCard.id?.startsWith('custom-card-')) {
          saveLocalAddedCard(nextCard);
        }

        return nextCard;
      }
      return c;
    }));

    if (selectedCard?.id === cardId) {
      setSelectedCard(prev => {
        if (!prev) return null;
        return buildUpdatedCard(prev).nextCard;
      });
    }
  };

  const deleteCard = (cardId: string) => {
    if (isReadOnly) return;
    soundEffects.playClick();
    setCards(prev => {
      const target = prev.find(c => c.id === cardId);
      if (target) {
        markLocalCardDeleted(target);
      }
      return prev.filter(c => c.id !== cardId);
    });
    if (selectedCard?.id === cardId) {
      setSelectedCard(null);
    }
  };

  const selectDeckCardForPokemon = (_pokemonId: number, cardId: string | null) => {
    if (isReadOnly || !cardId) return;
    soundEffects.playClick();
    const nowIso = new Date().toISOString();

    setCards(prev => prev.map(c => {
      if (c.id === cardId) {
        const nextMain = !c.is_deck_card;
        const nextCard: Card = {
          ...c,
          is_deck_card: nextMain,
          ...(nextMain ? { is_collection: true } : {}),
          updated_at: nowIso
        };
        saveLocalCardMeta(nextCard, {
          is_deck_card: nextMain,
          ...(nextMain ? { is_collection: true } : {}),
          updated_at: nowIso
        });
        if (nextCard.id?.startsWith('custom-card-')) {
          saveLocalAddedCard(nextCard);
        }
        return nextCard;
      }
      return c;
    }));

    if (selectedCard && selectedCard.id === cardId) {
      setSelectedCard(prev => {
        if (!prev) return null;
        const nextMain = !prev.is_deck_card;
        return {
          ...prev,
          is_deck_card: nextMain,
          ...(nextMain ? { is_collection: true } : {}),
          updated_at: nowIso
        };
      });
    }
  };

  const importCardsFromCsv = (
    csvContent: string, 
    deckOption?: DeckImportOption
  ): { added: number; updated: number; deckName?: string } => {
    if (isReadOnly) return { added: 0, updated: 0 };
    soundEffects.playScan();
    const sanitizedCsv = fixMojibake(csvContent);
    const lines = sanitizedCsv.replace(/\r\n/g, '\n').replace(/\r/g, '\n').split('\n').filter(l => l.trim().length > 0);
    if (lines.length <= 1) return { added: 0, updated: 0 };

    let added = 0;
    let updated = 0;

    const newCardsList = [...cards];
    const importedDeckItems: DeckCardItem[] = [];

    // Helper for robust CSV parsing with quotes support
    const parseCsvLine = (line: string): string[] => {
      const parts: string[] = [];
      let current = '';
      let inQuotes = false;
      for (let j = 0; j < line.length; j++) {
        const char = line[j];
        if (char === '"') {
          inQuotes = !inQuotes;
        } else if (char === ',' && !inQuotes) {
          parts.push(current.trim().replace(/^"|"$/g, ''));
          current = '';
        } else {
          current += char;
        }
      }
      parts.push(current.trim().replace(/^"|"$/g, ''));
      return parts;
    };

    const targetDeckId = 
      deckOption?.mode === 'new' 
        ? `deck-${Date.now()}` 
        : (deckOption?.mode === 'existing' ? deckOption.existingDeckId : undefined);

    for (let i = 1; i < lines.length; i++) {
      const parts = parseCsvLine(lines[i]);
      if (parts.length < 4) continue;

      const setPt = parts[0] || 'Imported Set';
      const setEn = parts[1] || setPt;
      const setCode = (parts[2] || 'IMP').toUpperCase();
      const cardPt = parts[3] || 'Card';
      const cardEn = parts[4] || cardPt;
      const qty = parseInt(parts[5] || '1') || 1;
      const quality = parts[6] || 'NM';
      const lang = parts[7] || 'PT';
      const rarity = parts[8] || 'C';
      const color = (parts[9] || '').toUpperCase();
      const extras = parts[10] || '';
      const cardNum = parts[11] || `${i}`;
      const comment = parts[12] || '';
      const totalInSet = parts[13] || '100';

      const isBasicEnergy = isBasicEnergyCard(cardPt, cardEn, setCode, cardNum, color);
      const effectiveColor = isBasicEnergy 
        ? resolveEnergyColor(cardPt, cardEn, color, cardNum) 
        : (color || 'C');

      const colorInfo = COLOR_MAP[effectiveColor] || COLOR_MAP[color] || COLOR_MAP[''];
      
      let finalSetCode = setCode;
      let finalCardNum = cardNum;
      let finalImageUrl = getStorageCardUrl(`${setCode.toLowerCase()}_${cardNum}.png`);

      if (isBasicEnergy && BASIC_ENERGY_CONFIG[effectiveColor]) {
        const meta = BASIC_ENERGY_CONFIG[effectiveColor];
        finalSetCode = meta.code;
        finalCardNum = meta.num;
        finalImageUrl = effectiveColor === 'F' ? meta.cdn : getStorageCardUrl(meta.filename);
      }

      const isEnergy = isBasicEnergy || isKnownEnergy(cardPt, cardEn, setCode, color, cardNum);
      const isTrainer = !isEnergy && (isKnownTrainer(cardPt, cardEn) || colorInfo.name === 'Trainer' || !color);
      const category: 'Pokémon' | 'Trainer' | 'Energy' = isEnergy ? 'Energy' : isTrainer ? 'Trainer' : 'Pokémon';

      const section: 'pokemon' | 'trainers' | 'energies' = 
        category === 'Trainer' ? 'trainers' : category === 'Energy' ? 'energies' : 'pokemon';

      let colorSlug = colorInfo.slug;
      let colorName = colorInfo.name;
      let colorBg = colorInfo.bg;

      if (category === 'Trainer') {
        colorSlug = 'trainer';
        colorName = 'Trainer';
        colorBg = '#14B8A6';
      } else if (category === 'Energy') {
        colorSlug = 'energy';
        colorName = 'Energy';
        colorBg = '#F59E0B';
      }

      // Record for deck assignment
      importedDeckItems.push({
        name: cardEn || cardPt,
        set: finalSetCode,
        count: qty,
        owned: qty,
        section
      });

      const existingIndex = findExistingCardIndex(newCardsList, {
        set_code: finalSetCode,
        card_number: finalCardNum,
        name_pt: cardPt,
        name_en: cardEn,
        color_code: effectiveColor
      });

      if (existingIndex >= 0) {
        const existingCard = newCardsList[existingIndex];
        const newDecks = targetDeckId && !existingCard.decks.includes(targetDeckId)
          ? [...existingCard.decks, targetDeckId]
          : existingCard.decks;

        newCardsList[existingIndex] = {
          ...existingCard,
          quantity: existingCard.quantity + qty,
          card_category: category,
          color_slug: colorSlug,
          color_name: colorName,
          color_bg: colorBg,
          image_url: finalImageUrl,
          decks: newDecks
        };
        updated++;
      } else {
        const newCardDecks = targetDeckId ? [targetDeckId] : [];
        newCardsList.push({
          id: `imp-${finalSetCode.toLowerCase()}-${finalCardNum}-${Date.now()}-${i}`,
          name_pt: cardPt,
          name_en: cardEn,
          set_pt: setPt,
          set_en: setEn,
          set_code: finalSetCode,
          card_number: finalCardNum,
          total_in_set: totalInSet,
          quantity: qty,
          quality: quality,
          language: lang,
          rarity_code: rarity,
          rarity_name: rarity,
          color_code: color,
          color_name: colorName,
          color_slug: colorSlug,
          color_bg: colorBg,
          card_category: category,
          is_foil: extras.toLowerCase().includes('foil') || extras.toLowerCase().includes('holo'),
          extras: extras,
          comment: comment,
          image_url: finalImageUrl,
          local_image: '',
          decks: newCardDecks
        });
        added++;
      }

      if (finalSetCode) {
        ensureSetInCatalog(finalSetCode, setPt || setEn);
      }
    }

    setSetsVersion(v => v + 1);

    // Process Deck creation or update
    let resultingDeckName: string | undefined = undefined;

    // Group deck items by name
    const consolidatedDeckCards: DeckCardItem[] = [];
    importedDeckItems.forEach(item => {
      const existing = consolidatedDeckCards.find(c => c.name.toLowerCase() === item.name.toLowerCase());
      if (existing) {
        existing.count += item.count;
      } else {
        consolidatedDeckCards.push({ ...item });
      }
    });

    if (deckOption?.mode === 'new' && deckOption.newDeckName?.trim() && targetDeckId) {
      const pokeCount = consolidatedDeckCards.filter(c => c.section === 'pokemon').reduce((a, b) => a + b.count, 0);
      const trainerCount = consolidatedDeckCards.filter(c => c.section === 'trainers').reduce((a, b) => a + b.count, 0);
      const energyCount = consolidatedDeckCards.filter(c => c.section === 'energies').reduce((a, b) => a + b.count, 0);
      const totalCount = pokeCount + trainerCount + energyCount;

      const createdDeck: Deck = {
        id: targetDeckId,
        name: deckOption.newDeckName.trim(),
        format: deckOption.newDeckFormat || 'Standard',
        format_slug: (deckOption.newDeckFormat?.toLowerCase() || 'standard') as any,
        archetype: 'Custom Imported',
        badge_color: 'bg-red-600',
        accent_color: '#EF4444',
        summary: `Tournament deck imported with ${totalCount} cards.`,
        win_condition: 'Configure your custom deck strategy in the deck builder.',
        stats: { pokemon: pokeCount, trainers: trainerCount, energies: energyCount, total: totalCount },
        energy_breakdown: { owned: `${energyCount}`, needed: 'Standard', missing_count: 0 },
        cards: consolidatedDeckCards,
        strategy_guide: {
          opening: { title: '1. Opening Plan', steps: ['Setup Active Basic Pokémon and bench engine.'] },
          midgame: { title: '2. Midgame Plan', steps: ['Attach Energy and attack opponent active Pokémon.'] },
          lategame: { title: '3. Endgame Plan', steps: ['Close out remaining Prize Cards.'] }
        },
        prize_trade_tip: 'Aim for a solid prize trade advantage.'
      };

      setDecks(prev => [createdDeck, ...prev]);
      setSelectedDeck(createdDeck);
      resultingDeckName = createdDeck.name;
    } else if (deckOption?.mode === 'existing' && deckOption.existingDeckId) {
      const existingDeck = decks.find(d => d.id === deckOption.existingDeckId);
      if (existingDeck) {
        setDecks(prev => prev.map(d => {
          if (d.id !== deckOption.existingDeckId) return d;
          const merged = [...d.cards];
          consolidatedDeckCards.forEach(item => {
            const foundIdx = merged.findIndex(c => c.name.toLowerCase() === item.name.toLowerCase());
            if (foundIdx >= 0) {
              merged[foundIdx] = {
                ...merged[foundIdx],
                count: merged[foundIdx].count + item.count
              };
            } else {
              merged.push({ ...item });
            }
          });
          const pokeCount = merged.filter(c => c.section === 'pokemon').reduce((a, b) => a + b.count, 0);
          const trainerCount = merged.filter(c => c.section === 'trainers').reduce((a, b) => a + b.count, 0);
          const energyCount = merged.filter(c => c.section === 'energies').reduce((a, b) => a + b.count, 0);
          return {
            ...d,
            cards: merged,
            stats: { pokemon: pokeCount, trainers: trainerCount, energies: energyCount, total: pokeCount + trainerCount + energyCount }
          };
        }));
        resultingDeckName = existingDeck.name;
      }
    }

    setCards(newCardsList);
    return { added, updated, deckName: resultingDeckName };
  };

  const createNewDeck = (deckData: Partial<Deck>): Deck => {
    const newId = `custom-deck-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`;
    
    const newDeck: Deck = {
      id: newId,
      name: deckData.name || 'New Custom Deck',
      format: deckData.format || 'Standard',
      format_slug: (deckData.format_slug || 'standard') as 'expanded' | 'casual' | 'standard',
      archetype: deckData.archetype || 'Custom Rogue',
      badge_color: deckData.badge_color || 'bg-blue-600',
      accent_color: deckData.accent_color || 'border-blue-500',
      summary: deckData.summary || 'Custom strategic deck build.',
      win_condition: deckData.win_condition || 'Take all 6 prize cards.',
      stats: deckData.stats || { pokemon: 0, trainers: 0, energies: 0, total: 0 },
      energy_breakdown: deckData.energy_breakdown || { owned: '0/0', needed: '0', missing_count: 0 },
      cards: deckData.cards || [],
      strategy_guide: deckData.strategy_guide || {
        opening: { title: 'Early Game', steps: ['Setup Active Basic Pokémon and bench engine.'] },
        midgame: { title: 'Mid Game', steps: ['Attach Energy and attack opponent active Pokémon.'] },
        lategame: { title: 'End Game', steps: ['Close out remaining Prize Cards.'] }
      },
      prize_trade_tip: deckData.prize_trade_tip || 'Manage your prize race efficiently.'
    };

    if (isReadOnly) return newDeck;
    soundEffects.playScan();

    setDecks(prev => [newDeck, ...prev]);
    setSelectedDeck(newDeck);
    return newDeck;
  };

  const updateDeck = (deckId: string, updatedData: Partial<Deck>) => {
    if (isReadOnly) return;
    soundEffects.playScan();
    setDecks(prev => prev.map(d => {
      if (d.id !== deckId) return d;
      const updated: Deck = {
        ...d,
        ...updatedData,
        strategy_guide: updatedData.strategy_guide ? {
          opening: {
            title: updatedData.strategy_guide.opening?.title ?? d.strategy_guide.opening.title,
            steps: updatedData.strategy_guide.opening?.steps ?? d.strategy_guide.opening.steps
          },
          midgame: {
            title: updatedData.strategy_guide.midgame?.title ?? d.strategy_guide.midgame.title,
            steps: updatedData.strategy_guide.midgame?.steps ?? d.strategy_guide.midgame.steps
          },
          lategame: {
            title: updatedData.strategy_guide.lategame?.title ?? d.strategy_guide.lategame.title,
            steps: updatedData.strategy_guide.lategame?.steps ?? d.strategy_guide.lategame.steps
          }
        } : d.strategy_guide,
        format_slug: updatedData.format 
          ? (updatedData.format.toLowerCase() as 'standard' | 'expanded' | 'casual') 
          : d.format_slug
      };
      const normalized = normalizeDeck(updated);
      if (selectedDeck?.id === deckId) {
        setSelectedDeck(normalized);
      }
      return normalized;
    }));
  };

  const deleteDeck = (deckId: string) => {
    if (isReadOnly) return;
    soundEffects.playClick();
    setDecks(prev => prev.filter(d => d.id !== deckId));
    if (selectedDeck?.id === deckId) {
      setSelectedDeck(decks.find(d => d.id !== deckId) || null);
    }
  };

  const addCardToDeck = (deckId: string, card: Card, count: number = 1) => {
    if (isReadOnly) return;
    soundEffects.playClick();
    setDecks(prev => prev.map(d => {
      if (d.id !== deckId) return d;

      const existingIndex = d.cards.findIndex(item => item.name === card.name_pt || item.name === card.name_en);
      let updatedCards = [...d.cards];

      const section: 'pokemon' | 'trainers' | 'energies' = 
        card.card_category === 'Trainer' ? 'trainers' : 
        card.card_category === 'Energy' ? 'energies' : 'pokemon';

      if (existingIndex >= 0) {
        const currentCount = updatedCards[existingIndex].count;
        updatedCards[existingIndex] = {
          ...updatedCards[existingIndex],
          count: currentCount + count,
          owned: card.quantity
        };
      } else {
        updatedCards.push({
          name: card.name_pt,
          set: card.set_code,
          count: count,
          owned: card.quantity,
          section
        });
      }

      const updated = {
        ...d,
        cards: updatedCards
      };

      if (selectedDeck?.id === deckId) {
        setSelectedDeck(updated);
      }

      return updated;
    }));
  };

  const removeCardFromDeck = (deckId: string, cardName: string) => {
    if (isReadOnly) return;
    soundEffects.playClick();
    setDecks(prev => prev.map(d => {
      if (d.id !== deckId) return d;

      const updatedCards = d.cards.filter(item => item.name !== cardName);
      const updated = {
        ...d,
        cards: updatedCards
      };

      if (selectedDeck?.id === deckId) {
        setSelectedDeck(updated);
      }

      return updated;
    }));
  };

  const syncToCloud = async (): Promise<boolean> => {
    if (isReadOnly || !user?.uid) return false;
    setSyncing(true);
    setSyncStatus('syncing');
    soundEffects.playScan();
    try {
      const quantities: Record<string, number> = {};
      cards.forEach(c => { quantities[c.id] = c.quantity; });
      const ownerName = user.displayName || user.email?.split('@')[0] || 'Treinador Pokémon';
      await syncUserCollectionToFirestore(user.uid, {
        quantities,
        notes,
        decks,
        cards,
        shareToken: activeShareToken,
        ownerName
      });
      setSyncStatus('synced');
      setLastSyncedAt(new Date());
      setSyncing(false);
      return true;
    } catch (err) {
      console.error('Manual sync to Firestore error:', err);
      setSyncStatus('error');
      setSyncing(false);
      return false;
    }
  };

  const generateShareLink = async (): Promise<string | null> => {
    if (isReadOnly || !user?.uid || !isAllowed) return null;
    setIsManagingShare(true);
    soundEffects.playScan();
    try {
      const newToken = generateSecureShareToken();
      const quantities: Record<string, number> = {};
      cards.forEach(c => { quantities[c.id] = c.quantity; });
      const ownerName = user.displayName || user.email?.split('@')[0] || 'Treinador Pokémon';

      await publishSharedCollectionToFirestore(
        user.uid,
        ownerName,
        newToken,
        activeShareToken,
        {
          quantities,
          notes,
          decks,
          cards
        }
      );

      setActiveShareToken(newToken);
      soundEffects.playSuccess();
      return newToken;
    } catch (err) {
      console.error('Error generating share link:', err);
      soundEffects.playAlert();
      return null;
    } finally {
      setIsManagingShare(false);
    }
  };

  const revokeShareLink = async (): Promise<boolean> => {
    if (isReadOnly || !user?.uid || !isAllowed || !activeShareToken) return false;
    setIsManagingShare(true);
    soundEffects.playClick();
    try {
      await revokeSharedCollectionFromFirestore(user.uid, activeShareToken);
      setActiveShareToken(null);
      return true;
    } catch (err) {
      console.error('Error revoking share link:', err);
      soundEffects.playAlert();
      return false;
    } finally {
      setIsManagingShare(false);
    }
  };

  const resetFilters = () => {
    soundEffects.playClick();
    setFilters(defaultFilters);
  };

  // Calculated statistics
  const stats = useMemo(() => {
    const totalOwned = cards.reduce((acc, c) => acc + c.quantity, 0);
    const uniqueCount = cards.filter(c => c.quantity > 0).length;
    const foilCount = cards.filter(c => c.is_foil && c.quantity > 0).length;
    const collectionCount = cards.filter(c => Boolean(c.is_collection)).length;
    const sets = new Set(cards.map(c => c.set_code).filter(Boolean));
    const completion = cards.length > 0 ? Math.round((uniqueCount / cards.length) * 100) : 0;

    return {
      totalOwnedCards: totalOwned,
      uniqueCardsCount: uniqueCount,
      foilCardsCount: foilCount,
      collectionCardsCount: collectionCount,
      totalSetsCount: sets.size,
      completionPercentage: completion
    };
  }, [cards]);

  // Filtered & sorted cards
  const filteredCards = useMemo(() => {
    let result = [...cards];

    // Text query
    if (filters.searchQuery.trim()) {
      const q = filters.searchQuery.toLowerCase().trim();
      result = result.filter(c => 
        c.name_pt.toLowerCase().includes(q) ||
        c.name_en.toLowerCase().includes(q) ||
        c.card_number.toLowerCase().includes(q) ||
        c.set_code.toLowerCase().includes(q) ||
        c.set_pt.toLowerCase().includes(q) ||
        c.comment.toLowerCase().includes(q) ||
        (notes[c.id] && notes[c.id].toLowerCase().includes(q))
      );
    }

    // Set / Collection Filter
    if (filters.selectedSet !== 'ALL') {
      result = result.filter(c => (c.set_code || '').trim().toUpperCase() === filters.selectedSet.trim().toUpperCase());
    }

    // Category Filter (All / Pokémon / Trainer / Energy)
    if (filters.selectedCategory !== 'ALL') {
      const targetCat = filters.selectedCategory.toLowerCase();
      if (targetCat === 'energy' || targetCat === 'energia') {
        result = result.filter(c => 
          c.card_category === 'Energy' || 
          (c.card_category as string) === 'Energia' ||
          c.color_code === 'E' ||
          c.color_slug === 'energy' ||
          c.set_code === 'SVE' ||
          c.set_code === 'BAS' ||
          c.name_pt.toLowerCase().includes('energia')
        );
      } else if (targetCat === 'trainer' || targetCat === 'treinador') {
        result = result.filter(c => 
          c.card_category === 'Trainer' || 
          (c.card_category as string) === 'Treinador' ||
          c.color_slug === 'trainer' ||
          !c.color_code
        );
      } else if (targetCat === 'pokémon' || targetCat === 'pokemon') {
        result = result.filter(c => 
          (c.card_category === 'Pokémon' || (c.card_category as string) === 'Pokemon') &&
          c.color_slug !== 'trainer' &&
          c.color_slug !== 'energy' &&
          c.color_code !== 'E'
        );
      }
    }

    // Type / Color Filter (Elemental Types, Trainer, Energy)
    if (filters.selectedColor !== 'ALL') {
      if (filters.selectedColor === 'energy') {
        result = result.filter(c => 
          c.card_category === 'Energy' || 
          (c.card_category as string) === 'Energia' ||
          c.color_code === 'E' || 
          c.color_slug === 'energy' ||
          c.set_code === 'SVE' ||
          c.set_code === 'BAS' ||
          c.name_pt.toLowerCase().includes('energia') ||
          c.name_en.toLowerCase().includes('energy')
        );
      } else if (filters.selectedColor === 'trainer') {
        result = result.filter(c => 
          c.card_category === 'Trainer' || 
          (c.card_category as string) === 'Treinador' ||
          c.color_slug === 'trainer' || 
          !c.color_code
        );
      } else {
        result = result.filter(c => 
          c.color_slug === filters.selectedColor || 
          (c.color_code && c.color_code.toLowerCase() === filters.selectedColor.toLowerCase())
        );
      }
    }

    // Rarity Filter
    if (filters.selectedRarity !== 'ALL') {
      result = result.filter(c => (c.rarity_code || '').trim().toUpperCase() === filters.selectedRarity.trim().toUpperCase());
    }

    // Boolean flags
    if (filters.onlyFoil) {
      result = result.filter(c => c.is_foil);
    }
    if (filters.onlyOwned) {
      result = result.filter(c => c.quantity > 0);
    }
    if (filters.onlyMissing) {
      result = result.filter(c => c.quantity === 0);
    }
    if (filters.onlyDuplicates) {
      result = result.filter(c => (c.quantity || 0) > 1);
    }
    if (filters.onlyDeckCards) {
      result = result.filter(c => c.decks && c.decks.length > 0);
    }
    if (filters.onlyMainCards) {
      result = result.filter(c => Boolean(c.is_deck_card));
    }
    if (filters.onlyCollection) {
      result = result.filter(c => Boolean(c.is_collection));
    }

    // Sorting
    result.sort((a, b) => {
      let comparison = 0;
      if (filters.sortBy === 'number') {
        const numA = parseInt(a.card_number.replace(/\D/g, '')) || 0;
        const numB = parseInt(b.card_number.replace(/\D/g, '')) || 0;
        comparison = numA - numB;
      } else if (filters.sortBy === 'name') {
        comparison = a.name_pt.localeCompare(b.name_pt);
      } else if (filters.sortBy === 'quantity') {
        comparison = a.quantity - b.quantity;
      } else if (filters.sortBy === 'rarity') {
        comparison = a.rarity_code.localeCompare(b.rarity_code);
      }

      return filters.sortDirection === 'asc' ? comparison : -comparison;
    });

    return result;
  }, [cards, filters, notes]);

  return (
    <CollectionContext.Provider
      value={{
        cards,
        decks,
        filteredCards,
        filters,
        selectedCard,
        selectedDeck,
        notes,
        isMuted,
        syncing,
        syncStatus,
        lastSyncedAt,
        isReadOnly,
        sharedOwnerName,
        sharedCollectionError,
        activeShareToken,
        isManagingShare,
        generateShareLink,
        revokeShareLink,
        stats,
        setFilters,
        resetFilters,
        setSelectedCard,
        setSelectedDeck,
        updateCardQuantity,
        toggleCardCollection,
        updateCardNote,
        setMuted,
        toggleMute,
        syncToCloud,
        isSyncingSets,
        setsSyncStatus,
        lastSetsSyncedAt,
        totalSyncedSetsCount,
        setsVersion,
        allSetsList,
        syncSetsMetadata,
        allRaritiesList,
        isSyncingRarities,
        syncRaritiesMetadata,
        addNewCard,
        updateCard,
        deleteCard,
        importCardsFromCsv,
        createNewDeck,
        updateDeck,
        deleteDeck,
        addCardToDeck,
        removeCardFromDeck,
        selectDeckCardForPokemon,
        toastNotification,
        showToast,
        dismissToast
      }}
    >
      {children}
    </CollectionContext.Provider>
  );
};

export const useCollection = () => {
  const context = useContext(CollectionContext);
  if (!context) {
    throw new Error('useCollection must be used within a CollectionProvider');
  }
  return context;
};
