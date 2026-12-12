import { initializeApp, getApps, FirebaseApp } from 'firebase/app';
import { 
  getAuth, 
  GoogleAuthProvider, 
  signInWithPopup, 
  signOut as fbSignOut, 
  onAuthStateChanged,
  User as FirebaseUser
} from 'firebase/auth';
import {
  getFirestore,
  initializeFirestore,
  doc,
  setDoc,
  getDoc,
  getDocFromServer,
  deleteDoc,
  onSnapshot,
  Firestore,
  Unsubscribe
} from 'firebase/firestore';
import { getStorage, ref, uploadBytes, getDownloadURL, FirebaseStorage } from 'firebase/storage';

// Configuration read from environment variables (.env)
const env = (typeof import.meta !== 'undefined' && import.meta.env) ? import.meta.env : ({} as Record<string, string>);

const firebaseConfig = {
  apiKey: env.VITE_FIREBASE_API_KEY || 'AIzaSyDemoKeyForPokedexDev123',
  authDomain: env.VITE_FIREBASE_AUTH_DOMAIN || 'pokedex-tcg-master.firebaseapp.com',
  projectId: env.VITE_FIREBASE_PROJECT_ID || 'pokedex-tcg-master',
  storageBucket: env.VITE_FIREBASE_STORAGE_BUCKET || 'pokedex-tcg-master.appspot.com',
  messagingSenderId: env.VITE_FIREBASE_MESSAGING_SENDER_ID || '1234567890',
  appId: env.VITE_FIREBASE_APP_ID || '1:1234567890:web:abcdef123456'
};

// Safe initialization
let app: FirebaseApp;
let auth: ReturnType<typeof getAuth>;
let db: Firestore;
let storage: FirebaseStorage;
let isFirebaseConfigured = false;

try {
  if (!getApps().length) {
    app = initializeApp(firebaseConfig);
  } else {
    app = getApps()[0];
  }
  auth = getAuth(app);
  try {
    db = initializeFirestore(app, {
      ignoreUndefinedProperties: true,
      experimentalAutoDetectLongPolling: true
    });
  } catch {
    db = getFirestore(app);
  }
  storage = getStorage(app);
  isFirebaseConfigured = true;
} catch (err) {
  console.warn('Firebase running in local/offline mode:', err);
}

const googleProvider = new GoogleAuthProvider();
googleProvider.setCustomParameters({
  prompt: 'select_account'
});

/**
 * Returns allowed email addresses defined in .env
 */
export function getAllowedEmails(): string[] {
  const envEmails = env.VITE_ALLOWED_EMAILS || '';
  return envEmails
    .split(',')
    .map((e: string) => e.trim().toLowerCase())
    .filter(Boolean);
}

/**
 * Checks if a given email is whitelisted in .env
 */
export function isEmailAllowed(email: string | null | undefined): boolean {
  if (!email) return false;
  const allowed = getAllowedEmails();
  if (allowed.length === 0) return true; // Open access if no whitelist specified
  return allowed.includes(email.toLowerCase().trim());
}

/**
 * Sign in with Google Popup
 */
export async function loginWithGoogle(): Promise<{ user: FirebaseUser; isAllowed: boolean }> {
  if (!auth) {
    throw new Error('Firebase Auth is not initialized. Check your credentials.');
  }

  const result = await signInWithPopup(auth, googleProvider);
  const user = result.user;
  const allowed = isEmailAllowed(user.email);
  return { user, isAllowed: allowed };
}

/**
 * Sign out current user
 */
export async function logoutUser(): Promise<void> {
  if (auth) {
    await fbSignOut(auth);
  }
}

/**
 * Generates a high-entropy secret token for read-only collection sharing
 */
export function generateSecureShareToken(): string {
  const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
  const randomBytes = new Uint8Array(24);
  if (typeof window !== 'undefined' && window.crypto && window.crypto.getRandomValues) {
    window.crypto.getRandomValues(randomBytes);
  } else {
    for (let i = 0; i < 24; i++) {
      randomBytes[i] = Math.floor(Math.random() * 256);
    }
  }
  let token = 'pkx_';
  for (let i = 0; i < randomBytes.length; i++) {
    token += chars[randomBytes[i] % chars.length];
  }
  return token;
}

function sanitizeForFirestore<T>(obj: T): T {
  if (obj === null || obj === undefined) return obj;
  if (Array.isArray(obj)) {
    return obj.map((item) => sanitizeForFirestore(item)) as unknown as T;
  }
  if (typeof obj === 'object') {
    const cleaned: Record<string, any> = {};
    for (const [key, val] of Object.entries(obj as Record<string, any>)) {
      if (val !== undefined) {
        cleaned[key] = sanitizeForFirestore(val);
      }
    }
    return cleaned as T;
  }
  return obj;
}

/**
 * Sync user collection, custom cards, and decks to Cloud Firestore
 * Also updates the public read-only snapshot if a shareToken is active.
 */
export async function syncUserCollectionToFirestore(
  userId: string, 
  data: {
    quantities: Record<string, number>;
    notes: Record<string, string>;
    favorites?: string[];
    decks?: any[];
    cards?: any[];
    deletedCards?: Record<string, string>;
    shareToken?: string | null;
    ownerName?: string;
    clientId?: string;
  }
) {
  if (!db || !userId) return false;
  try {
    const timestamp = new Date().toISOString();
    const { clientId, ...rest } = data;
    const cleanData = sanitizeForFirestore(rest);

    // Guard against Firestore's 1 MiB single-document hard limit:
    // If payload approaches limit, drop redundant `quantities` mirror (cards[] already stores quantity).
    const payloadToWrite: Record<string, any> = {
      ...cleanData,
      ...(clientId ? { lastClientId: clientId } : {}),
      lastUpdated: timestamp
    };
    const approxBytes = new Blob([JSON.stringify(payloadToWrite)]).size;
    if (approxBytes > 750_000 && payloadToWrite.quantities && Array.isArray(payloadToWrite.cards) && payloadToWrite.cards.length > 0) {
      delete payloadToWrite.quantities;
      console.warn(`[Firestore Sync] Payload large (${Math.round(approxBytes / 1024)} KB); omitted redundant quantities map.`);
    }

    const userRef = doc(db, 'users', userId);
    await setDoc(userRef, payloadToWrite, { merge: true });

    if (cleanData.shareToken) {
      try {
        const sharedRef = doc(db, 'shared_collections', cleanData.shareToken);
        const sharedPayload: Record<string, any> = {
          ownerUid: userId,
          ownerName: cleanData.ownerName || 'Treinador Pokémon',
          notes: cleanData.notes,
          ...(cleanData.favorites !== undefined ? { favorites: cleanData.favorites } : {}),
          decks: cleanData.decks || [],
          cards: cleanData.cards || [],
          lastUpdated: timestamp
        };
        if (payloadToWrite.quantities) {
          sharedPayload.quantities = payloadToWrite.quantities;
        }
        await setDoc(sharedRef, sharedPayload, { merge: true });
      } catch (sharedErr) {
        console.warn('Could not mirror update to shared_collections:', sharedErr);
      }
    }
    return true;
  } catch (error: any) {
    console.error('Error syncing to Firestore:', error);
    const msg = String(error?.message || '');
    if (/maximum allowed size|1,048,576|exceeds/i.test(msg)) {
      throw new Error('Limite de tamanho do documento Firestore (1 MB) excedido ao sincronizar.');
    }
    throw error;
  }
}

/**
 * Creates or rotates a share link token and publishes the read-only collection snapshot
 */
export async function publishSharedCollectionToFirestore(
  userId: string,
  ownerName: string,
  newToken: string,
  previousToken: string | null,
  data: {
    quantities: Record<string, number>;
    notes: Record<string, string>;
    favorites?: string[];
    decks: any[];
    cards: any[];
  }
): Promise<boolean> {
  if (!db || !userId || !newToken) return false;
  try {
    if (previousToken && previousToken !== newToken) {
      try {
        await deleteDoc(doc(db, 'shared_collections', previousToken));
      } catch (e) {
        console.warn('Could not delete previous share token doc:', e);
      }
    }

    const timestamp = new Date().toISOString();
    const cleanData = sanitizeForFirestore(data);
    const sharedRef = doc(db, 'shared_collections', newToken);
    await setDoc(sharedRef, {
      ownerUid: userId,
      ownerName: ownerName || 'Treinador Pokémon',
      quantities: cleanData.quantities,
      notes: cleanData.notes,
      ...(cleanData.favorites !== undefined ? { favorites: cleanData.favorites } : {}),
      decks: cleanData.decks,
      cards: cleanData.cards,
      lastUpdated: timestamp
    });

    const userRef = doc(db, 'users', userId);
    await setDoc(userRef, {
      shareToken: newToken,
      lastUpdated: timestamp
    }, { merge: true });

    return true;
  } catch (error) {
    console.error('Error publishing shared collection:', error);
    throw error;
  }
}

/**
 * Revokes an active share token and removes the shared collection snapshot from Firestore
 */
export async function revokeSharedCollectionFromFirestore(
  userId: string,
  shareToken: string
): Promise<boolean> {
  if (!db || !userId || !shareToken) return false;
  try {
    await deleteDoc(doc(db, 'shared_collections', shareToken));
    const userRef = doc(db, 'users', userId);
    await setDoc(userRef, {
      shareToken: null,
      lastUpdated: new Date().toISOString()
    }, { merge: true });
    return true;
  } catch (error) {
    console.error('Error revoking shared collection:', error);
    throw error;
  }
}

/**
 * Loads a shared collection snapshot by its secret token (Read-Only Visitor Mode)
 */
export async function loadSharedCollectionFromFirestore(shareToken: string) {
  if (!db || !shareToken) return null;
  try {
    const sharedRef = doc(db, 'shared_collections', shareToken);
    const snap = await getDocFromServer(sharedRef).catch(() => getDoc(sharedRef));
    if (snap.exists()) {
      return snap.data();
    }
    return null;
  } catch (error) {
    console.error('Error loading shared collection from Firestore:', error);
    return null;
  }
}

/**
 * Real-time subscription to a shared collection snapshot (Read-Only Visitor Mode)
 */
export function subscribeSharedCollectionFromFirestore(
  shareToken: string,
  onData: (data: Record<string, any> | null) => void,
  onError?: (error: Error) => void
): Unsubscribe {
  if (!db || !shareToken) return () => {};
  const sharedRef = doc(db, 'shared_collections', shareToken);
  return onSnapshot(
    sharedRef,
    (snap) => {
      onData(snap.exists() ? snap.data() : null);
    },
    (error) => {
      console.error('Shared collection onSnapshot error:', error);
      if (onError) onError(error);
    }
  );
}

/**
 * Load user collection and custom decks from Cloud Firestore.
 * Throws on network/permission errors so callers never mistake a transient failure
 * for a brand-new user with an empty cloud document.
 */
export async function loadUserCollectionFromFirestore(
  userId: string,
  options?: { fromServer?: boolean }
) {
  if (!db || !userId) return null;
  const userRef = doc(db, 'users', userId);
  let snap;
  if (options?.fromServer) {
    try {
      snap = await getDocFromServer(userRef);
    } catch (err: any) {
      const code = err?.code || '';
      if (code === 'unavailable' || code === 'failed-precondition') {
        snap = await getDoc(userRef);
      } else {
        throw err;
      }
    }
  } else {
    snap = await getDoc(userRef);
  }
  if (snap.exists()) {
    return snap.data();
  }
  return null;
}

/**
 * Real-time subscription to the authenticated user's Cloud Firestore collection document.
 * Ensures changes from desktop/mobile/PWA devices stay synchronized automatically.
 */
export function subscribeUserCollectionFromFirestore(
  userId: string,
  onData: (payload: {
    exists: boolean;
    data: Record<string, any> | null;
    fromCache: boolean;
    hasPendingWrites: boolean;
  }) => void,
  onError?: (error: Error) => void
): Unsubscribe {
  if (!db || !userId) return () => {};
  const userRef = doc(db, 'users', userId);
  return onSnapshot(
    userRef,
    (snap) => {
      onData({
        exists: snap.exists(),
        data: snap.exists() ? snap.data() : null,
        fromCache: snap.metadata.fromCache,
        hasPendingWrites: snap.metadata.hasPendingWrites
      });
    },
    (error) => {
      console.error('User collection onSnapshot error:', error);
      if (onError) onError(error);
    }
  );
}

/**
 * Uploads a card image file (Blob/File) directly to Firebase Storage and returns the download URL
 */
export async function uploadCardImageToStorage(fileOrBlob: Blob | File, filename: string): Promise<string> {
  if (!storage) {
    throw new Error('Firebase Storage is not initialized');
  }

  const cleanFilename = filename.toLowerCase().replace(/[^a-z0-9_.-]/g, '_');
  const storageRef = ref(storage, `cards/${cleanFilename}`);
  
  const snapshot = await uploadBytes(storageRef, fileOrBlob, {
    contentType: fileOrBlob.type || 'image/png',
    cacheControl: 'public, max-age=31536000'
  });

  const downloadUrl = await getDownloadURL(snapshot.ref);
  return downloadUrl;
}

/**
 * Downloads an image from an external URL and uploads it to Firebase Storage
 */
export async function downloadAndUploadImageToStorage(externalUrl: string, filename: string): Promise<string> {
  try {
    const response = await fetch(externalUrl);
    if (!response.ok) throw new Error(`Failed to fetch image: ${response.statusText}`);
    const blob = await response.blob();
    return await uploadCardImageToStorage(blob, filename);
  } catch (err) {
    console.warn(`Could not upload external image to storage, keeping original URL:`, err);
    return externalUrl;
  }
}

/**
 * Syncs global sets metadata to Cloud Firestore under settings/sets_metadata
 */
export async function syncSetsMetadataToFirestore(data: any): Promise<boolean> {
  if (!db) return false;
  try {
    const settingsRef = doc(db, 'settings', 'sets_metadata');
    await setDoc(settingsRef, {
      ...data,
      lastUpdated: new Date().toISOString()
    }, { merge: true });
    return true;
  } catch (error) {
    console.error('Error syncing sets metadata to Firestore:', error);
    return false;
  }
}

/**
 * Loads global sets metadata from Cloud Firestore under settings/sets_metadata
 */
export async function loadSetsMetadataFromFirestore(): Promise<any | null> {
  if (!db) return null;
  try {
    const settingsRef = doc(db, 'settings', 'sets_metadata');
    const snap = await getDoc(settingsRef);
    if (snap.exists()) {
      return snap.data();
    }
    return null;
  } catch (error) {
    console.warn('Could not load sets metadata from Firestore (offline or uninitialized):', error);
    return null;
  }
}

/**
 * Syncs global rarities metadata to Cloud Firestore under settings/rarities_metadata
 */
export async function syncRaritiesMetadataToFirestore(data: any): Promise<boolean> {
  if (!db) return false;
  try {
    const settingsRef = doc(db, 'settings', 'rarities_metadata');
    await setDoc(settingsRef, {
      ...data,
      lastUpdated: new Date().toISOString()
    }, { merge: true });
    return true;
  } catch (error) {
    console.error('Error syncing rarities metadata to Firestore:', error);
    return false;
  }
}

/**
 * Loads global rarities metadata from Cloud Firestore under settings/rarities_metadata
 */
export async function loadRaritiesMetadataFromFirestore(): Promise<any | null> {
  if (!db) return null;
  try {
    const settingsRef = doc(db, 'settings', 'rarities_metadata');
    const snap = await getDoc(settingsRef);
    if (snap.exists()) {
      return snap.data();
    }
    return null;
  } catch (error) {
    console.warn('Could not load rarities metadata from Firestore (offline or uninitialized):', error);
    return null;
  }
}

export { auth, db, storage, isFirebaseConfigured, onAuthStateChanged };
