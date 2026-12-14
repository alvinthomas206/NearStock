'use client';

import React, { createContext, useContext, useState, useEffect } from 'react';
import { onAuthStateChanged } from 'firebase/auth';
import { auth } from './firebase/client';
import {
  UserProfile,
  UserRole,
  Store,
  Product,
  Reservation,
  StockRequest,
  AppNotification,
  LocationCoordinates,
} from './types';
import {
  DEFAULT_LOCATION,
} from './mock-data';
import { validPoint } from './maps';
import {
  firebaseSignIn,
  firebaseSignUp,
  firebaseSignOut,
  firebaseCommand,
  markNotificationReadInFirestore,
  subscribeToProfile,
  subscribeToPrivateStores,
  subscribeToPrivateProducts,
  subscribeToReservations,
  subscribeToNotifications,
  updateStoreProfileInFirestore,
  saveMerchantRegistrationToFirestore,
  updateMerchantStatusInFirestore,
} from './firebase/services';

type InventoryMovement = {
  productId: string;
  requestId: string;
  reason: 'COUNT' | 'RECEIPT' | 'DAMAGE' | 'TRANSFER' | 'RETURN';
  quantity: number;
  expectedOnHand?: number;
  destinationId?: string;
};

interface AppContextType {
  user: UserProfile | null;
  role: UserRole;
  userLocation: LocationCoordinates;
  hasSearchLocation: boolean;
  searchRadius: number;
  savedStoreIds: string[];
  stores: Store[];
  products: Product[];
  catalogStatus: 'loading' | 'ready' | 'error';
  reservations: Reservation[];
  stockRequests: StockRequest[];
  notifications: AppNotification[];
  isLoaded: boolean;
  distanceStatus: 'idle' | 'loading' | 'ready' | 'error';

  // Actions
  login: (email: string, password?: string, role?: UserRole) => Promise<boolean>;
  signup: (data: {
    name: string;
    email: string;
    mobile: string;
    password?: string;
    role: UserRole;
    shopName?: string;
  }) => Promise<boolean>;
  logout: () => void;
  updateLocation: (coords: LocationCoordinates) => void;
  updateSearchRadius: (radius: number) => void;
  toggleSaveStore: (storeId: string) => void;

  // Reservation Actions
  createReservation: (data: {
    productId: string;
    storeId: string;
    quantity: number;
    durationMinutes?: number;
    requestId?: string; // 60 or 120
    documentUrl?: string;
    paymentReference?: string;
  }) => Promise<Reservation>;
  submitPayment: (reservationId: string, paymentReference: string) => Promise<boolean>;
  cancelReservation: (reservationId: string) => Promise<boolean>;
  updateReservationStatus: (
    reservationId: string,
    status: Reservation['status'],
    pickupCode?: string
  ) => Promise<boolean>;

  // Merchant Actions
  addProduct: (product: Partial<Product>, requestId?: string) => Promise<Product>;
  updateProduct: (id: string, updates: Partial<Product>) => Promise<boolean>;
  updateStock: (productId: string, newStock: number, expectedOnHand: number) => Promise<boolean>;
  moveInventory: (data: InventoryMovement) => Promise<void>;
  updateStoreProfile: (storeId: string, updates: Partial<Store>) => Promise<boolean>;
  submitMerchantRegistration: (data: any) => Promise<boolean>;
  updateMerchantStatus: (userId: string, status: any) => Promise<boolean>;

  // Stock Request Actions
  createStockRequest: (data: {
    productName: string;
    quantity: number;
    radiusKm: number;
    notes?: string;
  }) => Promise<StockRequest>;
  submitStockOffer: (data: {
    requestId: string;
    storeId: string;
    price: number;
    availableQuantity: number;
    notes?: string;
  }) => Promise<boolean>;
  acceptStockOffer: (requestId: string, offerId: string) => Promise<Reservation | null>;

  // Notification Actions
  markNotificationRead: (id: string) => void;
  markAllNotificationsRead: () => void;
}

const AppContext = createContext<AppContextType | undefined>(undefined);

const LOCAL_STORAGE_KEY = 'nearstock_state_v2';

export const AppProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [user, setUser] = useState<UserProfile | null>(null);
  const [userLocation, setUserLocation] = useState<LocationCoordinates>(DEFAULT_LOCATION);
  const [hasSearchLocation, setHasSearchLocation] = useState(false);
  const [searchRadius, setSearchRadius] = useState<number>(5);
  const [savedStoreIds, setSavedStoreIds] = useState<string[]>([]);

  const [privateStores, setStores] = useState<Store[]>([]);
  const [privateProducts, setProducts] = useState<Product[]>([]);
  const [reservations, setReservations] = useState<Reservation[]>([]);
  const [stockRequests, setStockRequests] = useState<StockRequest[]>([]);
  const [notifications, setNotifications] = useState<AppNotification[]>([]);
  const [isLoaded, setIsLoaded] = useState(false);

  const [catalogStatus, setCatalogStatus] = useState<'loading' | 'ready' | 'error'>('loading');
  const [catalog, setCatalog] = useState<{ stores: Store[]; products: Product[] }>({ stores: [], products: [] });
  const stores = [...privateStores, ...catalog.stores.filter((store) => !privateStores.some((item) => item.id === store.id))];
  const products = [...privateProducts, ...catalog.products.filter((product) => !privateProducts.some((item) => item.id === product.id))];

  useEffect(() => {
    try {
      const saved = JSON.parse(localStorage.getItem(LOCAL_STORAGE_KEY) ?? '{}');
      if (saved.hasSearchLocation === true && saved.userLocation && validPoint(saved.userLocation.lat, saved.userLocation.lng)) {
        setUserLocation(saved.userLocation);
        setHasSearchLocation(true);
      }
      if (saved.searchRadius) setSearchRadius(saved.searchRadius);
      if (saved.savedStoreIds) setSavedStoreIds(saved.savedStoreIds);
      localStorage.removeItem(LOCAL_STORAGE_KEY);
    } catch (error) {
      console.warn('Could not restore local preferences', error);
    }
  }, []);

  useEffect(() => {
    if (!auth) { setIsLoaded(true); return; }
    let stopProfile = () => {};
    const stopAuth = onAuthStateChanged(auth, (identity) => {
      stopProfile();
      setUser(null);
      setStores([]);
      setProducts([]);
      setReservations([]);
      setStockRequests([]);
      setNotifications([]);
      if (!identity) { setIsLoaded(true); return; }
      stopProfile = subscribeToProfile(identity, (profile) => {
        setUser(profile);
        setIsLoaded(true);
      });
    });
    return () => { stopAuth(); stopProfile(); };
  }, []);

  useEffect(() => {
    let active = true;
    const refresh = async () => {
      try {
        const response = await fetch('/api/catalog', { cache: 'no-store' });
        if (!response.ok) throw new Error('Public catalogue unavailable');
        const data = await response.json();
        if (active) {
          setCatalog({ stores: data.stores, products: data.products.map((product: Product) => ({ ...product, stock: product.stock ?? 0 })) });
          setCatalogStatus('ready');
        }
      } catch (error) {
        if (active) setCatalogStatus('error');
        console.warn(error);
      }
    };
    void refresh();
    const timer = window.setInterval(refresh, 30_000);
    return () => { active = false; window.clearInterval(timer); };
  }, []);

  const principal = user?.id;
  const accessRole = user?.role;
  const merchantApproved = user?.merchantStatus === 'APPROVED';
  useEffect(() => {
    if (!principal || !accessRole) return;
    const stops = [
      ...(accessRole === 'CUSTOMER' ? [subscribeToReservations(setReservations, 'customerId', principal)] : []),
      subscribeToNotifications((rows) => setNotifications(rows), principal),
    ];
    let active = true;
    const refreshRequests = async () => {
      try {
        const result = await firebaseCommand<{ stockRequests: StockRequest[] }>('/api/stock-requests');
        if (active) setStockRequests(result.stockRequests);
      } catch (error) {
        console.warn('Stock requests unavailable', error);
      }
    };
    void refreshRequests();
    const timer = window.setInterval(refreshRequests, 30_000);
    return () => {
      active = false;
      window.clearInterval(timer);
      stops.forEach((stop) => stop());
    };
  }, [principal, accessRole, merchantApproved]);

  useEffect(() => {
    if (!principal || !accessRole || accessRole === 'CUSTOMER') return;
    return subscribeToPrivateStores({ id: principal, role: accessRole }, setStores);
  }, [principal, accessRole]);

  const ownedStoreKey = privateStores.filter((store) => store.ownerId === principal && store.status === 'APPROVED')
    .map((store) => store.id).sort().join(',');
  useEffect(() => {
    if (!ownedStoreKey || !merchantApproved) return;
    const ids = ownedStoreKey.split(',');
    const stopProducts = ids.map((storeId) => subscribeToPrivateProducts(storeId, (rows) =>
      setProducts((previous) => [...previous.filter((product) => product.storeId !== storeId), ...rows])));
    let active = true;
    const refreshBookings = async () => {
      const batches = await Promise.allSettled(ids.map((storeId) => firebaseCommand<{ reservations: Reservation[] }>(
        `/api/reservations?storeId=${encodeURIComponent(storeId)}`
      )));
      if (!active) return;
      const refreshed = ids.filter((_, index) => batches[index].status === 'fulfilled');
      const bookings = batches.flatMap((batch) => batch.status === 'fulfilled' ? batch.value.reservations : []);
      setReservations((previous) => [...previous.filter((record) => !refreshed.includes(record.storeId)), ...bookings]);
    };
    void refreshBookings();
    const timer = window.setInterval(refreshBookings, 15_000);
    return () => {
      active = false;
      window.clearInterval(timer);
      stopProducts.forEach((stop) => stop());
      setProducts([]);
      setReservations([]);
    };
  }, [ownedStoreKey, merchantApproved]);

  useEffect(() => {
    if (!isLoaded) return;
    localStorage.setItem(LOCAL_STORAGE_KEY, JSON.stringify({ userLocation, hasSearchLocation, searchRadius, savedStoreIds }));
  }, [isLoaded, userLocation, hasSearchLocation, searchRadius, savedStoreIds]);

  const routeOrigin = hasSearchLocation ? new URLSearchParams({
    lat: String(userLocation.lat), lng: String(userLocation.lng), routes: 'all',
  }).toString() : '';
  const routeDestinations = JSON.stringify(stores.filter((store) => store.locationVerifiedAt && store.discoverable !== false)
    .map(({ id, lat, lng }) => [id, lat, lng]).sort(([a], [b]) => String(a).localeCompare(String(b))));
  const routeKey = routeOrigin ? routeOrigin + ':' + routeDestinations : '';
  const [roadDistances, setRoadDistances] = useState<{ key: string; distances: Record<string, number>; failed?: boolean }>();
  useEffect(() => {
    if (!routeOrigin || routeDestinations === '[]') return;
    const controller = new AbortController();
    fetch(`/api/stores?${routeOrigin}`, { signal: controller.signal }).then(async (response) => {
      if (!response.ok) throw new Error('Road distances unavailable.');
      const result = await response.json() as { stores: { id: string; distanceKm: number | null }[] };
      if (!controller.signal.aborted) setRoadDistances({
        key: routeKey,
        distances: Object.fromEntries(result.stores.flatMap(({ id, distanceKm }) =>
          typeof distanceKm === 'number' && Number.isFinite(distanceKm) ? [[id, distanceKm]] : [])),
      });
    }).catch(() => {
      if (!controller.signal.aborted) setRoadDistances({ key: routeKey, distances: {}, failed: true });
    });
    return () => controller.abort();
  }, [routeOrigin, routeKey, routeDestinations]);

  const distanceStatus = !routeOrigin || routeDestinations === '[]' ? 'idle' :
    roadDistances?.key !== routeKey ? 'loading' : roadDistances.failed ? 'error' : 'ready';
  const storesWithDistance = stores
    .filter((store) => store.status === 'APPROVED' || !store.status || user?.role === 'MERCHANT' || user?.role === 'ADMIN')
    .map((store) => ({ ...store, distanceKm: roadDistances?.key === routeKey ? roadDistances.distances[store.id] : undefined }));

  const submitMerchantRegistration = async (data: any): Promise<boolean> => {
    const merchantId = auth?.currentUser?.uid;
    if (!merchantId) throw new Error('Sign in to submit the merchant application.');
    const store = await saveMerchantRegistrationToFirestore(data);
    setStores((previous) => [...previous.filter((item) => item.id !== store.id), store]);
    return true;
  };

  const updateMerchantStatus = async (userId: string, status: NonNullable<Store['status']>): Promise<boolean> => {
    await updateMerchantStatusInFirestore(userId, status);
    return true;
  };

  const updateStoreProfile = async (storeId: string, updates: Partial<Store>) => {
    const store = await updateStoreProfileInFirestore(storeId, updates);
    setStores((previous) => previous.some((item) => item.id === storeId)
      ? previous.map((item) => item.id === storeId ? store : item)
      : [...previous, store]);
    return true;
  };

  const login = async (email: string, password?: string, requestedRole?: UserRole): Promise<boolean> => {
    if (!password) {
      throw new Error('Password is required.');
    }

    // Firebase Auth Login
    const loggedUser = await firebaseSignIn(email, password);

    // Requirement 12 & 13: Strict Customer / Merchant Portal Login Separation
    if (requestedRole === 'MERCHANT' && loggedUser.role !== 'MERCHANT' && loggedUser.role !== 'ADMIN') {
      await firebaseSignOut();
      throw new Error('This account is registered as a customer. Please use Customer Login.');
    }

    if (requestedRole === 'CUSTOMER' && loggedUser.role === 'MERCHANT') {
      await firebaseSignOut();
      throw new Error('This account is registered as a merchant. Please use Merchant Login.');
    }

    setUser(loggedUser);
    return true;
  };

  const signup = async (data: {
    name: string;
    email: string;
    mobile: string;
    password?: string;
    role: UserRole;
    shopName?: string;
  }): Promise<boolean> => {
    if (!data.password) {
      throw new Error('Password is required.');
    }
    const newUser = await firebaseSignUp({
      name: data.name,
      email: data.email,
      mobile: data.mobile,
      password: data.password,
      role: data.role,
      shopName: data.shopName,
    });
    setUser(newUser);
    return true;
  };

  const logout = () => {
    firebaseSignOut().catch(() => { });
    setUser(null);

  };

  const updateLocation = (coords: LocationCoordinates) => {
    if (!validPoint(coords.lat, coords.lng)) return;
    setUserLocation(coords);
    setHasSearchLocation(true);
    if (user) {
      setUser({
        ...user,
        locationLat: coords.lat,
        locationLng: coords.lng,
        formattedAddress: coords.formattedAddress,
      });
    }
  };

  const updateSearchRadius = (radius: number) => {
    // Requirement 7 & 24: Max search radius is 100 KM
    const validRadius = Math.min(100, Math.max(1, radius));
    setSearchRadius(validRadius);
    if (user) {
      setUser({ ...user, searchRadius: validRadius });
    }
  };

  const toggleSaveStore = (storeId: string) => {
    setSavedStoreIds((prev) =>
      prev.includes(storeId)
        ? prev.filter((id) => id !== storeId)
        : [...prev, storeId]
    );
  };

  const createReservation = async (data: {
    productId: string;
    storeId: string;
    quantity: number;
    durationMinutes?: number;
    requestId?: string;
    documentUrl?: string;
    paymentReference?: string;
  }): Promise<Reservation> => {
    if (data.documentUrl) throw new Error('Prescription booking requires secure document uploads.');
    const { reservation } = await firebaseCommand<{ reservation: Reservation }>('/api/reservations', 'POST', {
      ...data, requestId: data.requestId ?? crypto.randomUUID(),
    });
    setReservations((previous) => [reservation, ...previous.filter((item) => item.id !== reservation.id)]);
    return reservation;
  };

  const changeReservation = async (reservationId: string, change: { status: Reservation['status']; pickupCode?: string } | { action: 'payment'; paymentReference: string }) => {
    const { reservation } = await firebaseCommand<{ reservation: Reservation }>('/api/reservations', 'PATCH', {
      reservationId, ...change,
    });
    setReservations((previous) => previous.map((item) => item.id === reservationId ? reservation : item));
    return true;
  };

  const submitPayment = (id: string, paymentReference: string) => changeReservation(id, { action: 'payment', paymentReference });
  const cancelReservation = (id: string) => changeReservation(id, { status: 'CANCELLED' });
  const updateReservationStatus = (id: string, status: Reservation['status'], pickupCode?: string) =>
    changeReservation(id, { status, pickupCode }).catch((error: Error) => { window.alert(error.message); return false; });

  const saveInventoryProduct = (product: Product) => {
    setProducts((previous) => [product, ...previous.filter((item) => item.id !== product.id)]);
  };

  const addProduct = async (productData: Partial<Product>, requestId = crypto.randomUUID()): Promise<Product> => {
    const storeId = productData.storeId ?? privateStores.find((store) =>
      store.ownerId === user?.id && store.status === 'APPROVED')?.id;
    const { product } = await firebaseCommand<{ product: Product }>('/api/inventory', 'POST', {
      action: 'create', requestId, storeId, stock: productData.stock ?? 0, product: productData,
    });
    saveInventoryProduct(product);
    return product;
  };

  const updateProduct = async (productId: string, updates: Partial<Product>) => {
    const { product } = await firebaseCommand<{ product: Product }>('/api/inventory', 'POST', {
      action: 'edit', productId, updates,
    });
    saveInventoryProduct(product);
    return true;
  };

  const moveInventory = async (data: InventoryMovement) => {
    const { product } = await firebaseCommand<{ product: Product }>('/api/inventory', 'POST', {
      action: 'stock', ...data,
    });
    saveInventoryProduct(product);
  };

  const updateStock = async (productId: string, newStock: number, expectedOnHand: number) => {
    await moveInventory({ productId, requestId: crypto.randomUUID(), reason: 'COUNT', quantity: newStock, expectedOnHand });
    return true;
  };

  const createStockRequest = async (data: {
    productName: string;
    quantity: number;
    radiusKm: number;
    notes?: string;
  }): Promise<StockRequest> => {
    const { stockRequest } = await firebaseCommand<{ stockRequest: StockRequest }>('/api/stock-requests', 'POST', data);
    setStockRequests((previous) => [stockRequest, ...previous]);
    return stockRequest;
  };

  const submitStockOffer = async (data: {
    requestId: string;
    storeId: string;
    price: number;
    availableQuantity: number;
    notes?: string;
  }): Promise<boolean> => {
    try {
      await firebaseCommand('/api/stock-requests', 'PATCH', data);
      return true;
    } catch (error) {
      window.alert(error instanceof Error ? error.message : 'Offer could not be saved.');
      return false;
    }
  };

  const acceptStockOffer = async (requestId: string, offerId: string): Promise<Reservation | null> => {
    const request = stockRequests.find((item) => item.id === requestId);
    const offer = request?.offers?.find((item) => item.id === offerId);
    if (!request || !offer?.productId) {
      window.alert('This offer needs a current product listing.');
      return null;
    }
    try {
      const { reservation } = await firebaseCommand<{ reservation: Reservation }>('/api/reservations', 'POST', {
        requestId: crypto.randomUUID(), productId: offer.productId, storeId: offer.storeId,
        quantity: Math.min(request.quantity, offer.availableQuantity), offer: { requestId, offerId },
      });
      setReservations((rows) => [reservation, ...rows.filter((item) => item.id !== reservation.id)]);
      setStockRequests((rows) => rows.map((item) => item.id === requestId
        ? { ...item, status: 'MATCHED', acceptedOfferId: offerId, reservationId: reservation.id }
        : item));
      return reservation;
    } catch (error) {
      window.alert(error instanceof Error ? error.message : 'Offer could not be accepted.');
      return null;
    }
  };

  const markNotificationRead = (id: string) => {
    void markNotificationReadInFirestore(id).catch(console.warn);
  };

  const markAllNotificationsRead = () => {
    void Promise.all(notifications.filter((item) => !item.read).map((item) =>
      markNotificationReadInFirestore(item.id))).catch(console.warn);
  };

  return (
    <AppContext.Provider
      value={{
        user,
        role: user?.role || 'CUSTOMER',
        userLocation,
        hasSearchLocation,
        searchRadius,
        savedStoreIds,
        stores: storesWithDistance,
        products,
        catalogStatus,
        reservations,
        stockRequests,
        notifications,
        isLoaded,
        distanceStatus,
        login,
        signup,
        logout,
        updateLocation,
        updateSearchRadius,
        toggleSaveStore,
        createReservation,
        submitPayment,
        cancelReservation,
        updateReservationStatus,
        addProduct,
        updateProduct,
        updateStock,
        moveInventory,
        updateStoreProfile,
        submitMerchantRegistration,
        updateMerchantStatus,
        createStockRequest,
        submitStockOffer,
        acceptStockOffer,
        markNotificationRead,
        markAllNotificationsRead,
      }}
    >
      {children}
    </AppContext.Provider>
  );
};

export const useApp = () => {
  const context = useContext(AppContext);
  if (!context) {
    throw new Error('useApp must be used within an AppProvider');
  }
  return context;
};
