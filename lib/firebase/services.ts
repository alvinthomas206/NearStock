import {
  createUserWithEmailAndPassword,
  signInWithEmailAndPassword,
  signOut,
  updateProfile,
  getIdTokenResult,
  User as FirebaseUser,
} from 'firebase/auth';
import {
  doc,
  getDoc,
  setDoc,
  updateDoc,
  collection,
  getDocs,
  onSnapshot,
  query,
  where,
} from 'firebase/firestore';
import { auth, db } from './client';
import {
  UserProfile,
  UserRole,
  Store,
  Product,
  Reservation,
  StockRequest,
  AppNotification,
  LocationCoordinates,
} from '../types';

// Map Firestore User Doc to UserProfile
export async function fetchUserProfile(uid: string): Promise<UserProfile | null> {
  if (!db) return null;
  try {
    const userDocRef = doc(db, 'users', uid);
    const snap = await getDoc(userDocRef);
    if (snap.exists()) {
      return withoutRegistrationPasswords(snap.data() as UserProfile);
    }
  } catch (error) {
    console.warn('Error fetching Firestore user profile:', error);
  }
  return null;
}

export async function updateCustomerName(name: string) {
  if (!db || !auth?.currentUser) throw new Error('Sign in to edit your profile.');
  const cleaned = name.trim();
  if (!cleaned || cleaned.length > 160) throw new Error('Enter a display name between 1 and 160 characters.');
  await updateDoc(doc(db, 'users', auth.currentUser.uid), { name: cleaned, updatedAt: new Date().toISOString() });
}

// Sign Up with Firebase Auth & Create Firestore User Document
export async function firebaseSignUp(params: {
  name: string;
  email: string;
  mobile: string;
  password: string;
  role: UserRole;
  shopName?: string;
}): Promise<UserProfile> {
  if (!auth || !db) {
    throw new Error('Firebase is unavailable.');
  }

  const userCredential = await createUserWithEmailAndPassword(auth, params.email, params.password);
  const fbUser = userCredential.user;

  // Update display name
  if (params.name) {
    await updateProfile(fbUser, { displayName: params.name });
  }

  const newUserProfile: UserProfile = {
    id: fbUser.uid,
    name: params.name || fbUser.displayName || 'NearStock User',
    email: params.email,
    mobile: params.mobile || '',
    role: params.role === 'MERCHANT' ? 'MERCHANT' : 'CUSTOMER',
    ...(params.role === 'MERCHANT' ? { merchantStatus: 'PENDING' as const } : {}),
    formattedAddress: '',
    searchRadius: 5,
    createdAt: new Date().toISOString(),
  };

  // Persist to Firestore users collection
  await setDoc(doc(db, 'users', fbUser.uid), newUserProfile);

  return newUserProfile;
}

// Sign In with Firebase Auth & Fetch Firestore Profile
export async function firebaseSignIn(email: string, password: string): Promise<UserProfile> {
  if (!auth || !db) {
    throw new Error('Firebase is unavailable.');
  }

  const userCredential = await signInWithEmailAndPassword(auth, email, password);
  const fbUser = userCredential.user;

  let profile = await fetchUserProfile(fbUser.uid);

  if (!profile) {
    // Auto-create missing profile
    profile = {
      id: fbUser.uid,
      name: fbUser.displayName || 'NearStock User',
      email: fbUser.email || email,
      mobile: '',
      role: 'CUSTOMER',
      formattedAddress: '',
      searchRadius: 5,
      createdAt: new Date().toISOString(),
    };
    await setDoc(doc(db, 'users', fbUser.uid), profile);
  }

  return applyVerifiedRole(fbUser, profile);
}

// Sign Out
export async function firebaseSignOut(): Promise<void> {
  if (auth) {
    await signOut(auth);
  }
}

function withoutRegistrationPasswords(profile: UserProfile): UserProfile {
  if (!profile.merchantRegistration) return profile;
  const { password, confirmPassword, ...registration } = profile.merchantRegistration;
  return { ...profile, merchantRegistration: registration };
}

export async function applyVerifiedRole(identity: FirebaseUser, profile: UserProfile): Promise<UserProfile> {
  const token = await getIdTokenResult(identity);
  if (token.claims.admin === true) return { ...profile, role: 'ADMIN' };
  if (profile.role === 'MERCHANT' && db) {
    const review = await getDoc(doc(db, 'merchantReviews', identity.uid));
    return { ...profile, merchantStatus: review.data()?.status ?? 'PENDING' };
  }
  return { ...profile, role: 'CUSTOMER' };
}

export function subscribeToProfile(identity: FirebaseUser, onUpdate: (profile: UserProfile | null) => void) {
  if (!db) return () => {};
  let revision = 0;
  const unsubscribe = onSnapshot(doc(db, 'users', identity.uid), async (snapshot) => {
    const current = ++revision;
    try {
      const profile = snapshot.exists()
        ? await applyVerifiedRole(identity, withoutRegistrationPasswords(snapshot.data() as UserProfile))
        : null;
      if (current === revision) onUpdate(profile);
    } catch {
      if (current === revision) onUpdate(null);
    }
  }, () => {
    revision++;
    onUpdate(null);
  });
  return () => { revision++; unsubscribe(); };
}

export function subscribeToPrivateStores(user: Pick<UserProfile, 'id' | 'role'>, onUpdate: (stores: Store[]) => void) {
  if (!db) return () => {};
  const stores = collection(db, 'stores');
  const scope = user.role === 'ADMIN' ? stores : query(stores, where('ownerId', '==', user.id));
  return onSnapshot(scope, (snap) => onUpdate(snap.docs.map((doc) => ({ ...doc.data(), id: doc.id } as Store))),
    (error) => console.warn('Merchant stores unavailable', error));
}

export function subscribeToPrivateProducts(storeId: string, onUpdate: (products: Product[]) => void) {
  if (!db) return () => {};
  return onSnapshot(query(collection(db, 'products'), where('storeId', '==', storeId)),
    (snap) => onUpdate(snap.docs.map((doc) => ({ ...doc.data(), id: doc.id } as Product))),
    (error) => console.warn('Merchant products unavailable', error));
}

export async function firebaseCommand<T>(url: string, method = 'GET', body?: unknown): Promise<T> {
  const token = await auth?.currentUser?.getIdToken();
  if (!token) throw new Error('Sign in to continue.');
  const response = await fetch(url, {
    method, cache: 'no-store',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const result = await response.json();
  if (!response.ok) throw new Error(result.error || 'Request failed.');
  return result as T;
}

export function subscribeToReservations(
  onUpdate: (reservations: Reservation[]) => void,
  field: 'customerId' | 'storeId',
  id: string
) {
  if (!db) return () => {};
  const q = query(collection(db, 'reservations'), where(field, '==', id));

  return onSnapshot(
    q,
    (snap) => {
      const reservations = snap.docs.map((doc) => ({ id: doc.id, ...doc.data() } as Reservation));
      onUpdate(reservations);
    },
    (err) => console.warn('Reservations Firestore snapshot error:', err)
  );
}

export function subscribeToNotifications(
  onUpdate: (notifs: AppNotification[]) => void,
  userId: string
) {
  if (!db || !userId) return () => { };
  const notifsCol = collection(db, 'notifications');
  const q = query(notifsCol, where('userId', '==', userId));

  return onSnapshot(
    q,
    (snap) => {
      const notifs = snap.docs.map((doc) => ({ id: doc.id, ...doc.data() } as AppNotification));
      onUpdate(notifs);
    },
    (err) => console.warn('Notifications Firestore snapshot error:', err)
  );
}

// Firestore Database Mutations
export async function markNotificationReadInFirestore(id: string): Promise<void> {
  if (!db) return;
  await updateDoc(doc(db, 'notifications', id), { read: true });
}

export async function updateStoreProfileInFirestore(storeId: string, updates: Partial<Store>): Promise<Store> {
  const { store } = await firebaseCommand<{ store: Store }>('/api/merchant/store-profile', 'PATCH', { storeId, updates });
  return store;
}

export async function saveMerchantRegistrationToFirestore(data: Record<string, unknown>): Promise<Store> {
  const { password, confirmPassword, ...registration } = data;
  const { store } = await firebaseCommand<{ store: Store }>('/api/merchant/registration', 'POST', registration);
  return store;
}

export async function updateMerchantStatusInFirestore(
  userId: string,
  status: NonNullable<Store['status']>
): Promise<void> {
  await firebaseCommand('/api/admin/merchants', 'POST', { userId, status });
}
