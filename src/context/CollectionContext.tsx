import React, { createContext, useContext, useState, useMemo, useEffect, useRef, useCallback } from 'react';
import initialCards from '../data/cards.json';
import initialDecks from '../data/decks.json';
import { Card, Deck, DeckCardItem, CardRarityInfo } from '../types';
import { soundEffects } from '../services/audio';
import { useAuth } from './AuthContext';
import {
  syncUserCollectionToFirestore,
  loadUserCollectionFromFirestore,
  subscribeUserCollectionFromFirestore,
  generateSecureShareToken,
  publishSharedCollectionToFirestore,
  revokeSharedCollectionFromFirestore,
  loadSharedCollectionFromFirestore,
  subscribeSharedCollectionFromFirestore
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
  syncError: string | null;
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
  toggleCardFoil: (cardId: string) => boolean | null;
  updateCardNote: (cardId: string, note: string) => void;
  setMuted: (muted: boolean) => void;
  toggleMute: () => void;
  syncToCloud: () => Promise<boolean>;
  pullFromCloud: () => Promise<boolean>;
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

  if ((sCode === 'SUM' || sCode === 'SM1') && ['164', '165', '166', '167', '168', '169', '170', '171', '172'].includes(cNum)) return true;
  if ((sCode === 'SSH' || sCode === 'SWSH1') && ['189', '190', '191', '192', '193', '194', '195', '196'].includes(cNum)) return true;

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
  is_foil?: boolean;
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

function isLocalDirtyFlagSet(): boolean {
  try {
    if (typeof window === 'undefined') return false;
    return localStorage.getItem(LOCAL_DIRTY_FLAG_KEY) === 'true';
  } catch {
    return false;
  }
}

function clearLocalSyncOutbox() {
  try {
    if (typeof window === 'undefined') return;
    localStorage.removeItem(LOCAL_ADDED_CARDS_KEY);
    localStorage.removeItem(LOCAL_DELETED_CARDS_KEY);
    localStorage.removeItem(LOCAL_CARD_META_KEY);
    localStorage.removeItem(LOCAL_DIRTY_FLAG_KEY);
  } catch {
    // ignore
  }
}

function pruneDeletedCardsMap(map: Record<string, string>): Record<string, string> {
  const cutoff = Date.now() - 90 * 24 * 60 * 60 * 1000;
  const entries = Object.entries(map)
    .filter(([, ts]) => {
      if (typeof ts !== 'string') return false;
      const ms = new Date(ts).getTime();
      return !isNaN(ms) && ms >= cutoff;
    })
    .sort((a, b) => (b[1] > a[1] ? 1 : -1))
    .slice(0, 300);
  return Object.fromEntries(entries);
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
    const keysToClear = legacyKey === key ? [key, card.id] : [key, card.id];
    for (const k of keysToClear) {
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

function loadLocalDeletedCardsMap(): Record<string, string | boolean> {
  try {
    if (typeof window === 'undefined') return {};
    const raw = localStorage.getItem(LOCAL_DELETED_CARDS_KEY);
    return raw ? JSON.parse(raw) : {};
  } catch {
    return {};
  }
}

function getEffectivePendingDeletedTimestamp(
  deletedMap: Record<string, string | boolean>,
  keys: (string | undefined)[],
  isDirty: boolean
): string | null {
  let latest: string | null = null;
  for (const k of keys) {
    if (!k) continue;
    const val = deletedMap[k];
    if (typeof val === 'string' && val.length > 0) {
      if (!latest || val > latest) latest = val;
    } else if (val === true && isDirty) {
      // Legacy boolean marker from older app version: only honor when device actually has dirty changes
      if (!latest) latest = new Date().toISOString();
    }
  }
  return latest;
}

function markLocalCardDeleted(card: Card, deletedAtIso?: string) {
  try {
    if (typeof window === 'undefined') return;
    const nowIso = deletedAtIso || new Date().toISOString();
    const deleted = loadLocalDeletedCardsMap();
    const canonicalKey = getCardCanonicalKey(card);
    const legacyKey = getCardLegacyKey(card);
    if (canonicalKey) deleted[canonicalKey] = nowIso;
    if (legacyKey && legacyKey === canonicalKey) deleted[legacyKey] = nowIso;
    if (card.id) deleted[card.id] = nowIso;
    localStorage.setItem(LOCAL_DELETED_CARDS_KEY, JSON.stringify(deleted));

    const added = loadLocalAddedCardsMap();
    let changed = false;
    for (const k of [canonicalKey, card.id]) {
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
        if (c.is_foil !== undefined) existing.is_foil = Boolean(c.is_foil);
        existing.updated_at = c.updated_at;
      } else if (!existing.updated_at && !c.updated_at && c.is_foil) {
        existing.is_foil = true;
      }
    } else {
      seenMap.set(key, c);
    }
  }

  let deduped = Array.from(seenMap.values());
  if (!applyLocalMeta) {
    return deduped;
  }

  // Apply only genuine pending local outbox changes on top of initial localStorage state
  const isDirty = isLocalDirtyFlagSet();
  const deletedMap = loadLocalDeletedCardsMap();
  deduped = deduped.filter(c => {
    const cKey = getCardCanonicalKey(c);
    const pendingDelTs = getEffectivePendingDeletedTimestamp(deletedMap, [cKey, c.id], isDirty);
    if (!pendingDelTs) return true;
    const cardTime = c.updated_at ? (new Date(c.updated_at).getTime() || 0) : 0;
    const delTime = new Date(pendingDelTs).getTime() || 0;
    return cardTime > delTime;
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
    const pendingDelTs = getEffectivePendingDeletedTimestamp(deletedMap, [aKey, addedCard.id], isDirty);
    if (pendingDelTs) {
      const addedTime = addedCard.updated_at ? (new Date(addedCard.updated_at).getTime() || 0) : 0;
      const delTime = new Date(pendingDelTs).getTime() || 0;
      if (delTime >= addedTime) continue;
    }
    if (!existingKeys.has(aKey) && !existingKeys.has(addedCard.id)) {
      deduped.unshift(addedCard);
      existingKeys.add(aKey);
      if (addedCard.id) existingKeys.add(addedCard.id);
    }
  }

  const localMetaMap = loadLocalCardMetaMap();

  const merged = deduped.map((c) => {
    const canonicalKey = getCardCanonicalKey(c);
    const legacyKey = getCardLegacyKey(c);
    const meta =
      localMetaMap[canonicalKey] ||
      localMetaMap[c.id] ||
      (legacyKey === canonicalKey ? localMetaMap[legacyKey] : undefined);

    if (meta && meta.updated_at) {
      const metaTime = new Date(meta.updated_at).getTime() || 0;
      const cardTime = c.updated_at ? (new Date(c.updated_at).getTime() || 0) : 0;

      if (metaTime > cardTime) {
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
        if (meta.is_foil !== undefined) {
          nextCard.is_foil = meta.is_foil;
          if (meta.is_foil && !nextCard.extras) {
            nextCard.extras = 'Foil';
          } else if (!meta.is_foil && nextCard.extras?.trim().toLowerCase() === 'foil') {
            nextCard.extras = '';
          }
        }
        if (meta.quantity !== undefined) {
          nextCard.quantity = meta.quantity;
        }
        return nextCard;
      }
    }

    return c;
  });

  return merged;
};

/**
 * Safely merges authoritative Cloud Firestore cards + cloud tombstones with any
 * unsynced local pending outbox operations (additions, edits, deletions).
 * Prevents stale devices from overwriting newer cloud state while ensuring
 * genuine local-only changes (e.g. offline edits or pre-upgrade additions) are preserved and pushed.
 */
function mergeCloudCardsWithLocalPending(
  rawCloudCards: Card[],
  rawCloudDeletedCards: Record<string, string> | undefined,
  options?: { ignoreLocalOutbox?: boolean; localCards?: Card[] }
): {
  mergedCards: Card[];
  mergedDeletedCards: Record<string, string>;
  needsPushBack: boolean;
} {
  const cloudDeletedMap: Record<string, string> = {};
  if (rawCloudDeletedCards && typeof rawCloudDeletedCards === 'object') {
    for (const [k, v] of Object.entries(rawCloudDeletedCards)) {
      if (typeof v === 'string' && v.length > 0) {
        cloudDeletedMap[k] = v;
      }
    }
  }

  // Always normalize cloud cards without applying stale localStorage caches first
  let merged = normalizeCards(rawCloudCards, false);

  if (options?.ignoreLocalOutbox) {
    return {
      mergedCards: merged,
      mergedDeletedCards: pruneDeletedCardsMap(cloudDeletedMap),
      needsPushBack: false
    };
  }

  const isDirty = isLocalDirtyFlagSet();
  const localDeletedMap = loadLocalDeletedCardsMap();
  const localAddedMap = loadLocalAddedCardsMap();
  const localMetaMap = loadLocalCardMetaMap();

  const mergedDeletedCards: Record<string, string> = { ...cloudDeletedMap };
  let needsPushBack = false;

  // 1. Apply genuinely pending local deletions
  merged = merged.filter((c) => {
    const cKey = getCardCanonicalKey(c);
    const pendingDelTs = getEffectivePendingDeletedTimestamp(localDeletedMap, [cKey, c.id], isDirty);
    if (!pendingDelTs) return true;

    const delTime = new Date(pendingDelTs).getTime() || 0;
    const cardTime = c.updated_at ? (new Date(c.updated_at).getTime() || 0) : 0;
    if (delTime >= cardTime) {
      if (cKey) mergedDeletedCards[cKey] = pendingDelTs;
      if (c.id) mergedDeletedCards[c.id] = pendingDelTs;
      needsPushBack = true;
      return false;
    }
    return true;
  });

  // 2. Apply strictly newer pending local metadata edits (quantity, price, main card, collection & foil toggles)
  const localCardsByKey = new Map<string, Card>();
  if (Array.isArray(options?.localCards)) {
    for (const lc of options.localCards) {
      if (!lc) continue;
      const lKey = getCardCanonicalKey(lc);
      if (lKey) localCardsByKey.set(lKey, lc);
      if (lc.id) localCardsByKey.set(lc.id, lc);
    }
  }

  merged = merged.map((c) => {
    const cKey = getCardCanonicalKey(c);
    const legacyKey = getCardLegacyKey(c);
    const meta =
      localMetaMap[cKey] ||
      localMetaMap[c.id] ||
      (legacyKey === cKey ? localMetaMap[legacyKey] : undefined);

    const localMatch = localCardsByKey.get(cKey) || (c.id ? localCardsByKey.get(c.id) : undefined);

    let workingCard = c;
    const cloudTime = c.updated_at ? (new Date(c.updated_at).getTime() || 0) : 0;

    // 2a. Rescue strictly newer edits still present in localCards (e.g. from localStorage before outbox fix)
    if (localMatch && localMatch.updated_at) {
      const localTime = new Date(localMatch.updated_at).getTime() || 0;
      if (localTime > cloudTime) {
        const nextCard: Card = {
          ...workingCard,
          updated_at: localMatch.updated_at
        };
        let changed = false;

        if (Boolean(nextCard.is_collection) !== Boolean(localMatch.is_collection)) {
          nextCard.is_collection = Boolean(localMatch.is_collection);
          changed = true;
        }
        if (Boolean(nextCard.is_deck_card) !== Boolean(localMatch.is_deck_card)) {
          nextCard.is_deck_card = Boolean(localMatch.is_deck_card);
          changed = true;
        }
        if (Boolean(nextCard.is_foil) !== Boolean(localMatch.is_foil)) {
          nextCard.is_foil = Boolean(localMatch.is_foil);
          if (nextCard.is_foil && !nextCard.extras) {
            nextCard.extras = 'Foil';
          } else if (!nextCard.is_foil && nextCard.extras?.trim().toLowerCase() === 'foil') {
            nextCard.extras = '';
          }
          changed = true;
        }
        if (nextCard.quantity !== localMatch.quantity) {
          nextCard.quantity = localMatch.quantity;
          changed = true;
        }
        if (nextCard.price !== localMatch.price) {
          if (localMatch.price === undefined || localMatch.price === null) {
            delete nextCard.price;
          } else {
            nextCard.price = localMatch.price;
          }
          changed = true;
        }
        if (nextCard.price_updated_at !== localMatch.price_updated_at) {
          if (!localMatch.price_updated_at) {
            delete nextCard.price_updated_at;
          } else {
            nextCard.price_updated_at = localMatch.price_updated_at;
          }
          changed = true;
        }

        if (changed) {
          needsPushBack = true;
          workingCard = nextCard;
        }
      }
    }

    // 2b. Apply strictly newer pending localMeta outbox entries on top
    if (meta && meta.updated_at) {
      const metaTime = new Date(meta.updated_at).getTime() || 0;
      const workingTime = workingCard.updated_at ? (new Date(workingCard.updated_at).getTime() || 0) : 0;

      if (metaTime > workingTime) {
        const nextCard: Card = {
          ...workingCard,
          updated_at: meta.updated_at
        };
        let changed = false;

        if (meta.price !== undefined) {
          if (meta.price === null && nextCard.price !== undefined) {
            delete nextCard.price;
            changed = true;
          } else if (meta.price !== null && nextCard.price !== meta.price) {
            nextCard.price = meta.price;
            changed = true;
          }
        }
        if (meta.price_updated_at !== undefined) {
          if (meta.price_updated_at === null && nextCard.price_updated_at !== undefined) {
            delete nextCard.price_updated_at;
            changed = true;
          } else if (meta.price_updated_at !== null && nextCard.price_updated_at !== meta.price_updated_at) {
            nextCard.price_updated_at = meta.price_updated_at;
            changed = true;
          }
        }
        if (meta.is_deck_card !== undefined && Boolean(nextCard.is_deck_card) !== Boolean(meta.is_deck_card)) {
          nextCard.is_deck_card = meta.is_deck_card;
          changed = true;
        }
        if (meta.is_collection !== undefined && Boolean(nextCard.is_collection) !== Boolean(meta.is_collection)) {
          nextCard.is_collection = meta.is_collection;
          changed = true;
        }
        if (meta.is_foil !== undefined && Boolean(nextCard.is_foil) !== Boolean(meta.is_foil)) {
          nextCard.is_foil = meta.is_foil;
          if (meta.is_foil && !nextCard.extras) {
            nextCard.extras = 'Foil';
          } else if (!meta.is_foil && nextCard.extras?.trim().toLowerCase() === 'foil') {
            nextCard.extras = '';
          }
          changed = true;
        }
        if (meta.quantity !== undefined && nextCard.quantity !== meta.quantity) {
          nextCard.quantity = meta.quantity;
          changed = true;
        }

        if (changed) {
          needsPushBack = true;
          workingCard = nextCard;
        }
      }
    }

    return workingCard;
  });

  // 3. Merge pending locally added/updated cards (unless beaten by a newer cloud deletion tombstone)
  const indexByKey = new Map<string, number>();
  merged.forEach((c, idx) => {
    const cKey = getCardCanonicalKey(c);
    if (cKey) indexByKey.set(cKey, idx);
    if (c.id) indexByKey.set(c.id, idx);
  });

  const additionsToPrepend: Card[] = [];

  for (const rawAdded of Object.values(localAddedMap)) {
    if (!rawAdded) continue;
    const [addedCard] = normalizeCards([rawAdded], false);
    if (!addedCard) continue;

    const aKey = getCardCanonicalKey(addedCard);
    const addedTime = addedCard.updated_at ? (new Date(addedCard.updated_at).getTime() || 0) : 0;

    // If deleted locally after being added, skip
    const pendingDelTs = getEffectivePendingDeletedTimestamp(localDeletedMap, [aKey, addedCard.id], isDirty);
    if (pendingDelTs && (new Date(pendingDelTs).getTime() || 0) >= addedTime) {
      continue;
    }

    // If deleted on another device AFTER this card was added, respect the cloud deletion tombstone
    const cloudDelTs = cloudDeletedMap[aKey] || (addedCard.id ? cloudDeletedMap[addedCard.id] : undefined);
    if (cloudDelTs && (new Date(cloudDelTs).getTime() || 0) >= addedTime) {
      continue;
    }

    const existingIdx = indexByKey.get(aKey) ?? (addedCard.id ? indexByKey.get(addedCard.id) : undefined);
    if (existingIdx !== undefined) {
      const cloudCard = merged[existingIdx];
      const cloudTime = cloudCard.updated_at ? (new Date(cloudCard.updated_at).getTime() || 0) : 0;
      if (addedTime > cloudTime) {
        merged[existingIdx] = { ...cloudCard, ...addedCard };
        needsPushBack = true;
      }
    } else {
      additionsToPrepend.push(addedCard);
      if (aKey) indexByKey.set(aKey, -1);
      if (addedCard.id) indexByKey.set(addedCard.id, -1);
      // Clear any older tombstone since this card was re-added
      if (aKey && mergedDeletedCards[aKey]) delete mergedDeletedCards[aKey];
      if (addedCard.id && mergedDeletedCards[addedCard.id]) delete mergedDeletedCards[addedCard.id];
      needsPushBack = true;
    }
  }

  if (additionsToPrepend.length > 0) {
    merged = [...additionsToPrepend, ...merged];
  }

  return {
    mergedCards: merged,
    mergedDeletedCards: pruneDeletedCardsMap(mergedDeletedCards),
    needsPushBack
  };
}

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
  const [syncError, setSyncError] = useState<string | null>(null);
  const [lastSyncedAt, setLastSyncedAt] = useState<Date | null>(null);
  const [isInitializedFromCloud, setIsInitializedFromCloud] = useState<boolean>(false);
  const [localMutationVersion, setLocalMutationVersion] = useState<number>(0);
  const [toastNotification, setToastNotification] = useState<ToastNotification | null>(null);
  const toastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Sync coordination refs (prevent stale closures, overlapping writes & echo loops across devices/PWA)
  const clientIdRef = useRef<string>(`client-${Date.now()}-${Math.random().toString(36).substring(2, 8)}`);
  const cardsRef = useRef<Card[]>(cards);
  const decksRef = useRef<Deck[]>(decks);
  const notesRef = useRef<Record<string, string>>(notes);
  const selectedCardRef = useRef<Card | null>(selectedCard);
  const deletedCardsRef = useRef<Record<string, string>>({});
  const isInitializedFromCloudRef = useRef<boolean>(false);
  const isWritingToCloudRef = useRef<boolean>(false);
  const writeInFlightPromiseRef = useRef<Promise<boolean> | null>(null);
  const localMutationSeqRef = useRef<number>(0);
  const syncedMutationSeqRef = useRef<number>(0);
  const lastAppliedCloudUpdatedMsRef = useRef<number>(0);
  const debounceTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastResumeRefreshRef = useRef<number>(0);

  cardsRef.current = cards;
  decksRef.current = decks;
  notesRef.current = notes;
  selectedCardRef.current = selectedCard;
  isInitializedFromCloudRef.current = isInitializedFromCloud;

  const hasUnsyncedLocalChanges = useCallback(() => {
    return localMutationSeqRef.current > syncedMutationSeqRef.current;
  }, []);

  const markLocalMutation = useCallback(() => {
    localMutationSeqRef.current += 1;
    try {
      if (typeof window !== 'undefined') {
        localStorage.setItem(LOCAL_DIRTY_FLAG_KEY, 'true');
      }
    } catch {
      // ignore
    }
    setLocalMutationVersion(localMutationSeqRef.current);
  }, []);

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
  const activeShareTokenRef = useRef<string | null>(activeShareToken);
  activeShareTokenRef.current = activeShareToken;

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

  // Apply an authoritative Firestore document to local state safely (merging only pending local outbox changes)
  const applyCloudDocument = useCallback((
    data: Record<string, any>,
    options?: { ignoreLocalOutbox?: boolean; forceApply?: boolean }
  ): { mergedCards: Card[]; mergedDeletedCards: Record<string, string>; needsPushBack: boolean } => {
    const incomingUpdatedMs = data.lastUpdated ? (new Date(data.lastUpdated).getTime() || 0) : 0;

    // Never roll state backward to an older/cached cloud snapshot
    if (
      !options?.forceApply &&
      !options?.ignoreLocalOutbox &&
      incomingUpdatedMs > 0 &&
      lastAppliedCloudUpdatedMsRef.current > 0 &&
      incomingUpdatedMs < lastAppliedCloudUpdatedMsRef.current
    ) {
      return {
        mergedCards: cardsRef.current,
        mergedDeletedCards: deletedCardsRef.current,
        needsPushBack: false
      };
    }

    let nextCards: Card[] = cardsRef.current;
    let mergedDeletedCards: Record<string, string> = { ...deletedCardsRef.current };
    let needsPushBack = false;

    if (data.cards && Array.isArray(data.cards) && data.cards.length > 0) {
      const mergeResult = mergeCloudCardsWithLocalPending(
        data.cards as Card[],
        data.deletedCards as Record<string, string> | undefined,
        { ...options, localCards: cardsRef.current }
      );
      nextCards = mergeResult.mergedCards;
      mergedDeletedCards = mergeResult.mergedDeletedCards;
      needsPushBack = mergeResult.needsPushBack;

      cardsRef.current = nextCards;
      setCards(nextCards);

      // Keep currently opened CardDetailModal in sync with cloud updates
      if (selectedCardRef.current) {
        const currentSelected = selectedCardRef.current;
        const currentKey = getCardCanonicalKey(currentSelected);
        const updatedMatch = nextCards.find(
          (c) => c.id === currentSelected.id || (currentKey && getCardCanonicalKey(c) === currentKey)
        );
        if (updatedMatch) {
          selectedCardRef.current = updatedMatch;
          setSelectedCard(updatedMatch);
        }
      }
    } else if (data.quantities) {
      nextCards = normalizeCards(
        cardsRef.current.map((c) => ({
          ...c,
          quantity: data.quantities[c.id] !== undefined ? data.quantities[c.id] : c.quantity
        })),
        false
      );
      cardsRef.current = nextCards;
      setCards(nextCards);
    }

    deletedCardsRef.current = mergedDeletedCards;

    if (data.notes && typeof data.notes === 'object') {
      notesRef.current = data.notes;
      setNotes(data.notes);
    }
    if (data.decks && Array.isArray(data.decks)) {
      const normalizedDecks = data.decks.map(normalizeDeck);
      decksRef.current = normalizedDecks;
      setDecks(normalizedDecks);
    }
    if ('shareToken' in data) {
      const nextToken = data.shareToken || null;
      activeShareTokenRef.current = nextToken;
      setActiveShareToken(nextToken);
    }

    if (incomingUpdatedMs > lastAppliedCloudUpdatedMsRef.current || options?.forceApply) {
      lastAppliedCloudUpdatedMsRef.current = incomingUpdatedMs || Date.now();
    }

    setLastSyncedAt(data.lastUpdated ? new Date(data.lastUpdated) : new Date());
    setSyncStatus('synced');
    setSyncError(null);

    if (options?.ignoreLocalOutbox) {
      syncedMutationSeqRef.current = localMutationSeqRef.current;
      clearLocalSyncOutbox();
    } else if (needsPushBack) {
      // Push merged pending local additions/edits/deletions up to Firestore
      markLocalMutation();
    } else if (!hasUnsyncedLocalChanges() && !isLocalDirtyFlagSet()) {
      // Cloud and local are cleanly aligned — remove any stale legacy outbox entries
      clearLocalSyncOutbox();
    }

    return { mergedCards: nextCards, mergedDeletedCards, needsPushBack };
  }, [markLocalMutation, hasUnsyncedLocalChanges]);

  // Load & subscribe in real time to shared collection when visiting via ?share=TOKEN
  useEffect(() => {
    if (!guestShareToken) {
      setSharedOwnerName(null);
      setSharedCollectionError(false);
      return;
    }

    let isMounted = true;
    setSyncStatus('syncing');
    setSyncing(true);
    setSharedCollectionError(false);

    const applySharedData = (data: Record<string, any> | null) => {
      if (!isMounted) return;
      if (data) {
        setSharedOwnerName(data.ownerName || 'Treinador Pokémon');
        if (data.cards && Array.isArray(data.cards) && data.cards.length > 0) {
          const normalized = normalizeCards(data.cards, false);
          cardsRef.current = normalized;
          setCards(normalized);
        } else if (data.quantities) {
          const baseCards = normalizeCards(initialCards as Card[], false);
          const mapped = baseCards.map(c => ({
            ...c,
            quantity: data.quantities[c.id] !== undefined ? data.quantities[c.id] : c.quantity
          }));
          cardsRef.current = mapped;
          setCards(mapped);
        }
        if (data.notes) setNotes(data.notes);
        if (data.decks && Array.isArray(data.decks)) setDecks(data.decks.map(normalizeDeck));
        setLastSyncedAt(data.lastUpdated ? new Date(data.lastUpdated) : new Date());
        setSyncStatus('synced');
        setSyncError(null);
      } else {
        setSharedCollectionError(true);
        setSyncStatus('error');
      }
      setSyncing(false);
    };

    loadSharedCollectionFromFirestore(guestShareToken)
      .then(applySharedData)
      .catch((err) => {
        console.error('Error loading shared collection:', err);
        if (isMounted) {
          setSharedCollectionError(true);
          setSyncStatus('error');
          setSyncError(err?.message || 'Erro ao carregar coleção compartilhada');
          setSyncing(false);
        }
      });

    const unsubscribe = subscribeSharedCollectionFromFirestore(
      guestShareToken,
      (data) => applySharedData(data),
      (err) => {
        if (isMounted) {
          setSyncStatus('error');
          setSyncError(err?.message || 'Erro na assinatura em tempo real');
        }
      }
    );

    return () => {
      isMounted = false;
      unsubscribe();
    };
  }, [guestShareToken]);

  // Serialized single-flight Firestore flush: guarantees rapid edits never race,
  // never prematurely wipe the local outbox, and always flush the newest state.
  const flushPendingSyncToCloud = useCallback(async (): Promise<boolean> => {
    if (isReadOnly || !isInitializedFromCloudRef.current || !user?.uid || !isAllowed) {
      return false;
    }
    if (writeInFlightPromiseRef.current) {
      return writeInFlightPromiseRef.current;
    }

    const run = (async (): Promise<boolean> => {
      isWritingToCloudRef.current = true;
      setSyncStatus('syncing');
      setSyncing(true);

      try {
        while (localMutationSeqRef.current > syncedMutationSeqRef.current || isLocalDirtyFlagSet()) {
          const targetSeq = localMutationSeqRef.current;
          const currentCards = cardsRef.current;
          const quantities: Record<string, number> = {};
          currentCards.forEach(c => { quantities[c.id] = c.quantity; });
          const ownerName = user.displayName || user.email?.split('@')[0] || 'Treinador Pokémon';

          await syncUserCollectionToFirestore(user.uid, {
            quantities,
            notes: notesRef.current,
            decks: decksRef.current,
            cards: currentCards,
            deletedCards: pruneDeletedCardsMap(deletedCardsRef.current),
            shareToken: activeShareTokenRef.current,
            ownerName,
            clientId: clientIdRef.current
          });

          syncedMutationSeqRef.current = Math.max(syncedMutationSeqRef.current, targetSeq);
          lastAppliedCloudUpdatedMsRef.current = Math.max(lastAppliedCloudUpdatedMsRef.current, Date.now());

          // ONLY clear local outbox if NO newer edits happened while this write was in flight!
          if (localMutationSeqRef.current === targetSeq) {
            clearLocalSyncOutbox();
            break;
          }
          // Otherwise loop immediately to flush the newer edits!
        }

        setSyncStatus('synced');
        setSyncError(null);
        setSyncing(false);
        setLastSyncedAt(new Date());
        return true;
      } catch (err: any) {
        console.error('Auto-sync to Firestore error:', err);
        setSyncStatus('error');
        setSyncError(err?.message || 'Erro ao enviar alterações para o Cloud Firestore');
        setSyncing(false);
        return false;
      } finally {
        isWritingToCloudRef.current = false;
        writeInFlightPromiseRef.current = null;
      }
    })();

    writeInFlightPromiseRef.current = run;
    return run;
  }, [isReadOnly, user?.uid, user?.displayName, user?.email, isAllowed]);

  // Real-time Firestore sync + authoritative initial server load + PWA foreground/background lifecycle
  useEffect(() => {
    if (guestShareToken || !user?.uid || !isAllowed) {
      setIsInitializedFromCloud(false);
      isInitializedFromCloudRef.current = false;
      return;
    }

    let isMounted = true;
    const uid = user.uid;

    async function loadCloudDataFromServer(isInitialBoot: boolean) {
      // Never pull stale cloud data over actively queued local edits (unless initial boot)
      if (!isInitialBoot && (isWritingToCloudRef.current || hasUnsyncedLocalChanges())) {
        await flushPendingSyncToCloud();
        return;
      }

      try {
        if (isInitialBoot) {
          setSyncStatus('syncing');
          setSyncing(true);
        }
        const data = await loadUserCollectionFromFirestore(uid, { fromServer: true });
        if (!isMounted) return;

        if (data) {
          applyCloudDocument(data);
          isInitializedFromCloudRef.current = true;
          setIsInitializedFromCloud(true);
        } else if (isInitialBoot) {
          // Brand-new user (document genuinely does not exist in Firestore)
          const quantities: Record<string, number> = {};
          const normalizedInitial = normalizeCards(initialCards as Card[], false);
          normalizedInitial.forEach((c: any) => { quantities[c.id] = c.quantity || 0; });
          const ownerName = user?.displayName || user?.email?.split('@')[0] || 'Treinador Pokémon';
          isWritingToCloudRef.current = true;
          try {
            await syncUserCollectionToFirestore(uid, {
              quantities,
              notes: {},
              decks: initialDecks as any,
              cards: normalizedInitial as any,
              deletedCards: {},
              ownerName,
              clientId: clientIdRef.current
            });
          } finally {
            isWritingToCloudRef.current = false;
          }
          clearLocalSyncOutbox();
          lastAppliedCloudUpdatedMsRef.current = Date.now();
          setLastSyncedAt(new Date());
          setSyncStatus('synced');
          setSyncError(null);
          isInitializedFromCloudRef.current = true;
          setIsInitializedFromCloud(true);
        }
      } catch (err: any) {
        console.error('Error loading cloud collection:', err);
        if (isMounted) {
          setSyncStatus('error');
          setSyncError(err?.message || 'Erro ao carregar coleção do Cloud Firestore');
        }
        // IMPORTANT: Do NOT set isInitializedFromCloud=true on load error,
        // so auto-sync NEVER overwrites Firestore with stale localStorage data.
      } finally {
        if (isMounted && isInitialBoot) {
          setSyncing(false);
        }
      }
    }

    loadCloudDataFromServer(true);

    // Real-time listener: automatically receives updates from other devices (desktop <-> mobile PWA)
    const unsubscribe = subscribeUserCollectionFromFirestore(
      uid,
      ({ exists, data, fromCache, hasPendingWrites }) => {
        if (!isMounted || !exists || !data) return;
        // Skip local optimistic echo or stale cache when we already have authoritative server data
        if (hasPendingWrites) return;
        if (fromCache && lastAppliedCloudUpdatedMsRef.current > 0) return;

        // If this device is writing or has newer unsynced edits queued, ignore echoes from our own clientId
        if (data.lastClientId === clientIdRef.current && (isWritingToCloudRef.current || hasUnsyncedLocalChanges())) {
          return;
        }
        // If we are actively writing, let the write finish cleanly before applying remote state
        if (isWritingToCloudRef.current) return;

        applyCloudDocument(data);
        if (!isInitializedFromCloudRef.current) {
          isInitializedFromCloudRef.current = true;
          setIsInitializedFromCloud(true);
          setSyncing(false);
        }
      },
      (err) => {
        if (isMounted) {
          setSyncStatus('error');
          setSyncError(err?.message || 'Erro na sincronização em tempo real');
        }
      }
    );

    // PWA & desktop lifecycle handlers:
    // - When going to background (hidden/pagehide), flush any pending debounced edits immediately!
    // - When returning to foreground (visible/focus/pageshow), pull fresh server state (or flush first if dirty).
    const handleVisibilityOrFocus = () => {
      if (document.visibilityState === 'hidden') {
        if (hasUnsyncedLocalChanges() && isInitializedFromCloudRef.current) {
          if (debounceTimerRef.current) {
            clearTimeout(debounceTimerRef.current);
            debounceTimerRef.current = null;
          }
          flushPendingSyncToCloud();
        }
        return;
      }
      const now = Date.now();
      if (now - lastResumeRefreshRef.current < 2000) return;
      lastResumeRefreshRef.current = now;
      loadCloudDataFromServer(false);
    };

    const handlePageHide = () => {
      if (hasUnsyncedLocalChanges() && isInitializedFromCloudRef.current) {
        if (debounceTimerRef.current) {
          clearTimeout(debounceTimerRef.current);
          debounceTimerRef.current = null;
        }
        flushPendingSyncToCloud();
      }
    };

    const handleOnline = () => {
      lastResumeRefreshRef.current = Date.now();
      if (hasUnsyncedLocalChanges() && isInitializedFromCloudRef.current) {
        flushPendingSyncToCloud();
      } else {
        loadCloudDataFromServer(false);
      }
    };

    document.addEventListener('visibilitychange', handleVisibilityOrFocus);
    window.addEventListener('focus', handleVisibilityOrFocus);
    window.addEventListener('pageshow', handleVisibilityOrFocus);
    window.addEventListener('pagehide', handlePageHide);
    window.addEventListener('online', handleOnline);

    // Periodic safety refresh (30s) while visible so mobile PWAs self-sync even if OS suspends WebSockets
    const safetyInterval = setInterval(() => {
      if (!isMounted || document.visibilityState === 'hidden' || isWritingToCloudRef.current) return;
      if (typeof navigator !== 'undefined' && navigator.onLine === false) return;
      if (hasUnsyncedLocalChanges() && isInitializedFromCloudRef.current) {
        flushPendingSyncToCloud();
      } else {
        loadCloudDataFromServer(false);
      }
    }, 30000);

    return () => {
      isMounted = false;
      unsubscribe();
      clearInterval(safetyInterval);
      document.removeEventListener('visibilitychange', handleVisibilityOrFocus);
      window.removeEventListener('focus', handleVisibilityOrFocus);
      window.removeEventListener('pageshow', handleVisibilityOrFocus);
      window.removeEventListener('pagehide', handlePageHide);
      window.removeEventListener('online', handleOnline);
    };
  }, [user?.uid, user?.displayName, user?.email, isAllowed, guestShareToken, applyCloudDocument, flushPendingSyncToCloud, hasUnsyncedLocalChanges]);

  // Automatic self-healing retry whenever syncStatus === 'error' (zero user clicks required)
  useEffect(() => {
    if (isReadOnly || !user?.uid || !isAllowed || syncStatus !== 'error') return;

    const retryTimer = setInterval(async () => {
      if (document.visibilityState === 'hidden' || isWritingToCloudRef.current) return;
      if (typeof navigator !== 'undefined' && navigator.onLine === false) return;

      try {
        if (isInitializedFromCloudRef.current && (hasUnsyncedLocalChanges() || isLocalDirtyFlagSet())) {
          await flushPendingSyncToCloud();
          return;
        }
        const data = await loadUserCollectionFromFirestore(user.uid, { fromServer: true });
        if (data) {
          applyCloudDocument(data);
          isInitializedFromCloudRef.current = true;
          setIsInitializedFromCloud(true);
        }
      } catch {
        // Keep error state and retry on next interval
      }
    }, 10000);

    return () => clearInterval(retryTimer);
  }, [syncStatus, isReadOnly, user?.uid, isAllowed, applyCloudDocument, flushPendingSyncToCloud, hasUnsyncedLocalChanges]);

  // Debounced Push Sync to Firestore — ONLY fires on explicit local mutations (never on passive cloud loads)
  useEffect(() => {
    if (isReadOnly || !isInitializedFromCloud || !user?.uid || !isAllowed || localMutationVersion === 0) return;
    if (!hasUnsyncedLocalChanges()) return;

    setSyncStatus('syncing');
    setSyncing(true);

    if (debounceTimerRef.current) {
      clearTimeout(debounceTimerRef.current);
    }

    debounceTimerRef.current = setTimeout(() => {
      debounceTimerRef.current = null;
      flushPendingSyncToCloud();
    }, 350);

    return () => {
      if (debounceTimerRef.current) {
        clearTimeout(debounceTimerRef.current);
        debounceTimerRef.current = null;
      }
    };
  }, [localMutationVersion, isInitializedFromCloud, user?.uid, isAllowed, isReadOnly, flushPendingSyncToCloud, hasUnsyncedLocalChanges]);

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
    setCards(prev => {
      const next = prev.map(c => {
        if (c.id === cardId) {
          const nextQty = Math.max(0, c.quantity + delta);
          saveLocalCardMeta(c, { quantity: nextQty, updated_at: nowIso });
          return { ...c, quantity: nextQty, updated_at: nowIso };
        }
        return c;
      });
      cardsRef.current = next;
      return next;
    });

    if (selectedCard && selectedCard.id === cardId) {
      setSelectedCard(prev => prev ? { ...prev, quantity: Math.max(0, prev.quantity + delta), updated_at: nowIso } : null);
    }
    markLocalMutation();
  };

  const toggleCardCollection = (cardId: string): { nextInCollection: boolean; removedMain: boolean } | null => {
    if (isReadOnly) return null;
    const targetCard = cardsRef.current.find(c => c.id === cardId);
    if (!targetCard) return null;

    const nextInCollection = !targetCard.is_collection;
    const removedMain = !nextInCollection && Boolean(targetCard.is_deck_card);
    if (nextInCollection) {
      soundEffects.playFoilShine();
    } else {
      soundEffects.playClick();
    }

    const nowIso = new Date().toISOString();
    setCards(prev => {
      const next = prev.map(c => {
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
      });
      cardsRef.current = next;
      return next;
    });

    if (selectedCard && selectedCard.id === cardId) {
      setSelectedCard(prev => prev ? {
        ...prev,
        is_collection: nextInCollection,
        ...(removedMain ? { is_deck_card: false } : {}),
        updated_at: nowIso
      } : null);
    }

    markLocalMutation();
    return { nextInCollection, removedMain };
  };

  const toggleCardFoil = (cardId: string): boolean | null => {
    if (isReadOnly) return null;
    const targetCard = cardsRef.current.find(c => c.id === cardId);
    if (!targetCard) return null;

    const nextIsFoil = !targetCard.is_foil;
    if (nextIsFoil) {
      soundEffects.playFoilShine();
    } else {
      soundEffects.playClick();
    }

    const nowIso = new Date().toISOString();
    const resolveExtras = (currentExtras?: string) => {
      if (nextIsFoil) {
        return currentExtras || 'Foil';
      }
      return currentExtras?.trim().toLowerCase() === 'foil' ? '' : (currentExtras || '');
    };

    setCards(prev => {
      const next = prev.map(c => {
        if (c.id === cardId) {
          const nextCard: Card = {
            ...c,
            is_foil: nextIsFoil,
            extras: resolveExtras(c.extras),
            updated_at: nowIso
          };
          saveLocalCardMeta(nextCard, {
            is_foil: nextIsFoil,
            updated_at: nowIso
          });
          if (nextCard.id?.startsWith('custom-card-')) {
            saveLocalAddedCard(nextCard);
          }
          return nextCard;
        }
        return c;
      });
      cardsRef.current = next;
      return next;
    });

    if (selectedCard && selectedCard.id === cardId) {
      setSelectedCard(prev => prev ? {
        ...prev,
        is_foil: nextIsFoil,
        extras: resolveExtras(prev.extras),
        updated_at: nowIso
      } : null);
    }

    markLocalMutation();
    return nextIsFoil;
  };

  const updateCardNote = (cardId: string, note: string) => {
    if (isReadOnly) return;
    setNotes(prev => {
      const next = {
        ...prev,
        [cardId]: note
      };
      notesRef.current = next;
      return next;
    });
    markLocalMutation();
  };

  const addNewCard = (cardData: Partial<Card>): Card & { isDuplicate?: boolean } => {
    const qtyToAdd = Math.max(1, Number(cardData.quantity) || 1);
    const existingIndex = findExistingCardIndex(cardsRef.current, cardData);

    if (existingIndex >= 0) {
      const existingCard = cardsRef.current[existingIndex];
      if (isReadOnly) {
        return {
          ...existingCard,
          isDuplicate: true
        };
      }

      soundEffects.playScan();
      const nowIso = new Date().toISOString();
      const nextQuantity = existingCard.quantity + qtyToAdd;

      const nextIsFoil = existingCard.is_foil || !!cardData.is_foil;
      const updatedCard: Card = {
        ...existingCard,
        quantity: nextQuantity,
        is_foil: nextIsFoil,
        extras: nextIsFoil ? (existingCard.extras || 'Foil') : existingCard.extras,
        image_url: (cardData.image_url && !existingCard.image_url)
          ? cardData.image_url
          : existingCard.image_url,
        updated_at: nowIso
      };

      const updatedKey = getCardCanonicalKey(updatedCard);
      if (updatedKey && deletedCardsRef.current[updatedKey]) delete deletedCardsRef.current[updatedKey];
      if (updatedCard.id && deletedCardsRef.current[updatedCard.id]) delete deletedCardsRef.current[updatedCard.id];

      saveLocalCardMeta(updatedCard, {
        quantity: nextQuantity,
        is_foil: updatedCard.is_foil,
        updated_at: nowIso
      });
      saveLocalAddedCard(updatedCard);
      setCards(prev => {
        const next = prev.map((c, idx) => (idx === existingIndex ? updatedCard : c));
        cardsRef.current = next;
        return next;
      });

      if (selectedCard && selectedCard.id === existingCard.id) {
        setSelectedCard(updatedCard);
      }

      markLocalMutation();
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
      extras: cardData.extras || (cardData.is_foil ? 'Foil' : ''),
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

    const newKey = getCardCanonicalKey(newCard);
    if (newKey && deletedCardsRef.current[newKey]) delete deletedCardsRef.current[newKey];
    if (newCard.id && deletedCardsRef.current[newCard.id]) delete deletedCardsRef.current[newCard.id];

    saveLocalCardMeta(newCard, {
      quantity: qtyToAdd,
      is_foil: newCard.is_foil,
      updated_at: nowIso
    });
    saveLocalAddedCard(newCard);
    setCards(prev => {
      const next = [newCard, ...prev];
      cardsRef.current = next;
      return next;
    });
    markLocalMutation();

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

      if ('is_foil' in effectiveData) {
        const nextIsFoil = Boolean(effectiveData.is_foil);
        effectiveData.is_foil = nextIsFoil;
        if (!('extras' in effectiveData)) {
          if (nextIsFoil && !card.extras) {
            effectiveData.extras = 'Foil';
          } else if (!nextIsFoil && card.extras?.trim().toLowerCase() === 'foil') {
            effectiveData.extras = '';
          }
        }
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
      if ('is_foil' in effectiveData) {
        metaPatch.is_foil = Boolean(effectiveData.is_foil);
      }
      if ('quantity' in effectiveData && effectiveData.quantity !== undefined) {
        metaPatch.quantity = effectiveData.quantity;
      }

      return { nextCard, metaPatch };
    };

    setCards(prev => {
      const next = prev.map(c => {
        if (c.id === cardId) {
          const { nextCard, metaPatch } = buildUpdatedCard(c);
          saveLocalCardMeta(nextCard, metaPatch);
          if (nextCard.id?.startsWith('custom-card-')) {
            saveLocalAddedCard(nextCard);
          }

          return nextCard;
        }
        return c;
      });
      cardsRef.current = next;
      return next;
    });

    if (selectedCard?.id === cardId) {
      setSelectedCard(prev => {
        if (!prev) return null;
        return buildUpdatedCard(prev).nextCard;
      });
    }
    markLocalMutation();
  };

  const deleteCard = (cardId: string) => {
    if (isReadOnly) return;
    soundEffects.playClick();
    const nowIso = new Date().toISOString();
    setCards(prev => {
      const target = prev.find(c => c.id === cardId);
      if (target) {
        markLocalCardDeleted(target, nowIso);
        const cKey = getCardCanonicalKey(target);
        if (cKey) deletedCardsRef.current[cKey] = nowIso;
        if (target.id) deletedCardsRef.current[target.id] = nowIso;
      }
      const next = prev.filter(c => c.id !== cardId);
      cardsRef.current = next;
      return next;
    });
    if (selectedCard?.id === cardId) {
      setSelectedCard(null);
    }
    markLocalMutation();
  };

  const selectDeckCardForPokemon = (_pokemonId: number, cardId: string | null) => {
    if (isReadOnly || !cardId) return;
    soundEffects.playClick();
    const nowIso = new Date().toISOString();

    setCards(prev => {
      const next = prev.map(c => {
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
      });
      cardsRef.current = next;
      return next;
    });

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
    markLocalMutation();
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
        const nowIso = new Date().toISOString();

        const updatedCard: Card = {
          ...existingCard,
          quantity: existingCard.quantity + qty,
          card_category: category,
          color_slug: colorSlug,
          color_name: colorName,
          color_bg: colorBg,
          image_url: finalImageUrl,
          decks: newDecks,
          updated_at: nowIso
        };
        newCardsList[existingIndex] = updatedCard;
        saveLocalCardMeta(updatedCard, { quantity: updatedCard.quantity, updated_at: nowIso });
        saveLocalAddedCard(updatedCard);
        updated++;
      } else {
        const newCardDecks = targetDeckId ? [targetDeckId] : [];
        const nowIso = new Date().toISOString();
        const createdCard: Card = {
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
          decks: newCardDecks,
          updated_at: nowIso
        };
        newCardsList.push(createdCard);
        saveLocalCardMeta(createdCard, { quantity: qty, updated_at: nowIso });
        saveLocalAddedCard(createdCard);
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
    markLocalMutation();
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
    markLocalMutation();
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
    markLocalMutation();
  };

  const deleteDeck = (deckId: string) => {
    if (isReadOnly) return;
    soundEffects.playClick();
    setDecks(prev => prev.filter(d => d.id !== deckId));
    if (selectedDeck?.id === deckId) {
      setSelectedDeck(decks.find(d => d.id !== deckId) || null);
    }
    markLocalMutation();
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
    markLocalMutation();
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
    markLocalMutation();
  };

  /**
   * Bidirectional safe sync:
   * 1) Pulls the latest document directly from the Firestore server.
   * 2) Merges any unsynced local pending additions/edits/deletions on top of cloud truth.
   * 3) Only pushes back to Firestore if local device actually had pending changes (or doc didn't exist),
   *    preventing a stale device from ever overwriting newer cloud data!
   */
  const syncToCloud = async (): Promise<boolean> => {
    if (isReadOnly || !user?.uid || !isAllowed) return false;
    setSyncing(true);
    setSyncStatus('syncing');
    setSyncError(null);
    soundEffects.playScan();
    try {
      const targetSeq = localMutationSeqRef.current;
      const serverData = await loadUserCollectionFromFirestore(user.uid, { fromServer: true });
      const ownerName = user.displayName || user.email?.split('@')[0] || 'Treinador Pokémon';
      if (serverData && Array.isArray(serverData.cards) && serverData.cards.length > 0) {
        const wasDirty = isLocalDirtyFlagSet() || hasUnsyncedLocalChanges();
        const { mergedCards, mergedDeletedCards, needsPushBack } = mergeCloudCardsWithLocalPending(
          serverData.cards as Card[],
          serverData.deletedCards as Record<string, string> | undefined,
          { localCards: cardsRef.current }
        );

        const nextNotes = wasDirty
          ? { ...(serverData.notes || {}), ...notesRef.current }
          : (serverData.notes && typeof serverData.notes === 'object' ? serverData.notes : notesRef.current);

        const nextDecks = (!wasDirty && Array.isArray(serverData.decks))
          ? serverData.decks.map(normalizeDeck)
          : decksRef.current;

        const nextShareToken = 'shareToken' in serverData ? (serverData.shareToken || null) : activeShareTokenRef.current;

        cardsRef.current = mergedCards;
        setCards(mergedCards);
        deletedCardsRef.current = mergedDeletedCards;
        notesRef.current = nextNotes;
        setNotes(nextNotes);
        decksRef.current = nextDecks;
        setDecks(nextDecks);
        activeShareTokenRef.current = nextShareToken;
        setActiveShareToken(nextShareToken);

        if (needsPushBack || wasDirty) {
          const quantities: Record<string, number> = {};
          mergedCards.forEach(c => { quantities[c.id] = c.quantity; });
          isWritingToCloudRef.current = true;
          try {
            await syncUserCollectionToFirestore(user.uid, {
              quantities,
              notes: nextNotes,
              decks: nextDecks,
              cards: mergedCards,
              deletedCards: mergedDeletedCards,
              shareToken: nextShareToken,
              ownerName,
              clientId: clientIdRef.current
            });
          } finally {
            isWritingToCloudRef.current = false;
          }
          lastAppliedCloudUpdatedMsRef.current = Date.now();
          setLastSyncedAt(new Date());
        } else {
          const serverMs = serverData.lastUpdated ? (new Date(serverData.lastUpdated).getTime() || Date.now()) : Date.now();
          lastAppliedCloudUpdatedMsRef.current = Math.max(lastAppliedCloudUpdatedMsRef.current, serverMs);
          setLastSyncedAt(new Date(serverMs));
        }

        syncedMutationSeqRef.current = Math.max(syncedMutationSeqRef.current, targetSeq);
        if (localMutationSeqRef.current === targetSeq) {
          clearLocalSyncOutbox();
        }
        isInitializedFromCloudRef.current = true;
        setIsInitializedFromCloud(true);
        setSyncStatus('synced');
        setSyncError(null);
        setSyncing(false);
        return true;
      }

      // No existing cloud cards yet: upload current collection
      const currentCards = cardsRef.current;
      const quantities: Record<string, number> = {};
      currentCards.forEach(c => { quantities[c.id] = c.quantity; });
      isWritingToCloudRef.current = true;
      try {
        await syncUserCollectionToFirestore(user.uid, {
          quantities,
          notes: notesRef.current,
          decks: decksRef.current,
          cards: currentCards,
          deletedCards: pruneDeletedCardsMap(deletedCardsRef.current),
          shareToken: activeShareTokenRef.current,
          ownerName,
          clientId: clientIdRef.current
        });
      } finally {
        isWritingToCloudRef.current = false;
      }
      syncedMutationSeqRef.current = Math.max(syncedMutationSeqRef.current, targetSeq);
      lastAppliedCloudUpdatedMsRef.current = Date.now();
      if (localMutationSeqRef.current === targetSeq) {
        clearLocalSyncOutbox();
      }
      isInitializedFromCloudRef.current = true;
      setIsInitializedFromCloud(true);
      setSyncStatus('synced');
      setSyncError(null);
      setLastSyncedAt(new Date());
      setSyncing(false);
      return true;
    } catch (err: any) {
      console.error('Manual sync to Firestore error:', err);
      setSyncStatus('error');
      setSyncError(err?.message || 'Erro ao sincronizar com o Cloud Firestore');
      setSyncing(false);
      return false;
    }
  };

  /**
   * Forces a clean download directly from the Firestore server, discarding any stale local cache
   * so this device (e.g. mobile PWA) mirrors the exact cloud collection state.
   */
  const pullFromCloud = async (): Promise<boolean> => {
    if (isReadOnly || !user?.uid || !isAllowed) return false;
    setSyncing(true);
    setSyncStatus('syncing');
    setSyncError(null);
    soundEffects.playScan();
    try {
      const serverData = await loadUserCollectionFromFirestore(user.uid, { fromServer: true });
      if (serverData) {
        applyCloudDocument(serverData, { ignoreLocalOutbox: true, forceApply: true });
        isInitializedFromCloudRef.current = true;
        setIsInitializedFromCloud(true);
        setSyncing(false);
        soundEffects.playSuccess();
        return true;
      }
      setSyncStatus('error');
      setSyncError('Nenhum dado encontrado na nuvem para esta conta.');
      setSyncing(false);
      return false;
    } catch (err: any) {
      console.error('Error pulling from Firestore:', err);
      setSyncStatus('error');
      setSyncError(err?.message || 'Erro ao baixar coleção da nuvem');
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
        syncError,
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
        toggleCardFoil,
        updateCardNote,
        setMuted,
        toggleMute,
        syncToCloud,
        pullFromCloud,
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
