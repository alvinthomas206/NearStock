import { type ClassValue, clsx } from "clsx";
import { twMerge } from "tailwind-merge";
import { format, formatDistanceToNow, isAfter } from "date-fns";
import { validPoint } from './maps';

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

/**
 * Calculates distance between two geographic coordinates in kilometers (Haversine Formula)
 */
export function calculateDistance(
  lat1: number,
  lon1: number,
  lat2: number,
  lon2: number
): number {
  if (!validPoint(lat1, lon1) || !validPoint(lat2, lon2)) return Infinity;
  const R = 6371; // Radius of the Earth in km
  const dLat = (lat2 - lat1) * (Math.PI / 180);
  const dLon = (lon2 - lon1) * (Math.PI / 180);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(lat1 * (Math.PI / 180)) *
    Math.cos(lat2 * (Math.PI / 180)) *
    Math.sin(dLon / 2) *
    Math.sin(dLon / 2);
  const clamped = Math.min(1, Math.max(0, a));
  return R * 2 * Math.atan2(Math.sqrt(clamped), Math.sqrt(1 - clamped));
}

export function formatCurrency(amount: number): string {
  return new Intl.NumberFormat('en-IN', {
    style: 'currency',
    currency: 'INR',
    maximumFractionDigits: 0,
  }).format(amount);
}

export function formatDistanceKm(km?: number): string {
  if (km == null || !Number.isFinite(km)) return 'Distance unavailable';
  if (km < 1) {
    return `${Math.round(km * 1000)} m straight-line`;
  }
  return `${km.toFixed(1)} km straight-line`;
}

export function generatePickupCode(): string {
  const num = Math.floor(1000 + Math.random() * 9000);
  return `NS-${num}`;
}

export function formatRelativeTime(dateString: string): string {
  try {
    const date = new Date(dateString);
    return formatDistanceToNow(date, { addSuffix: true });
  } catch {
    return 'recently';
  }
}

export function formatDateTime(dateString: string): string {
  try {
    const date = new Date(dateString);
    return format(date, 'PPP p');
  } catch {
    return dateString;
  }
}

export function formatPaiseToRupees(paise: number): string {
  const rupees = (paise || 0) / 100;
  if (rupees % 1 === 0) {
    return `₹${rupees.toLocaleString('en-IN')}`;
  }
  return `₹${rupees.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

/**
 * Authoritative Server-side Reservation Fee Calculation
 * Requirement 1: 1% of product total
 * Requirement 2: 60 mins -> ₹0; 120 mins -> ₹10 (1000 paise)
 * Stored as integer paise
 */
export function calculateReservationFeeDetails(
  unitPriceRupees: number,
  quantity: number,
  durationMinutes: number = 60
) {
  const qty = Math.max(1, quantity);
  const productSubtotalPaise = Math.round(unitPriceRupees * 100) * qty;
  const reservationFeePaise = Math.round(productSubtotalPaise * 0.01);
  const extraReservationTimeFeePaise = durationMinutes > 60 ? 1000 : 0;
  const amountPayableNowPaise = reservationFeePaise + extraReservationTimeFeePaise;
  const amountPayableAtStorePaise = productSubtotalPaise;

  return {
    productSubtotalPaise,
    reservationFeePaise,
    reservationDurationMinutes: durationMinutes,
    extraReservationTimeFeePaise,
    amountPayableNowPaise,
    amountPayableAtStorePaise,
  };
}

export function getRemainingTimeDisplay(isoExpiryString: string): {
  remainingText: string;
  isExpired: boolean;
  minutesLeft: number;
} {
  try {
    const expiry = new Date(isoExpiryString).getTime();
    const now = Date.now();
    const diffMs = expiry - now;

    if (diffMs <= 0) {
      return { remainingText: 'Expired', isExpired: true, minutesLeft: 0 };
    }

    const totalSeconds = Math.floor(diffMs / 1000);
    const hours = Math.floor(totalSeconds / 3600);
    const minutes = Math.floor((totalSeconds % 3600) / 60);
    const seconds = totalSeconds % 60;

    let text = '';
    if (hours > 0) {
      text = `${hours}h ${minutes}m ${seconds}s`;
    } else {
      text = `${minutes}m ${seconds}s`;
    }

    return {
      remainingText: text,
      isExpired: false,
      minutesLeft: Math.ceil(diffMs / 60000),
    };
  } catch {
    return { remainingText: 'Expired', isExpired: true, minutesLeft: 0 };
  }
}

export function isExpired(isoExpiryString: string): boolean {
  try {
    const expiry = new Date(isoExpiryString);
    return !isAfter(expiry, new Date());
  } catch {
    return false;
  }
}

