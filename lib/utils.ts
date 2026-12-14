import { type ClassValue, clsx } from "clsx";
import { twMerge } from "tailwind-merge";
import { format, formatDistanceToNow, isAfter } from "date-fns";

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

export function formatCurrency(amount: number): string {
  return new Intl.NumberFormat('en-IN', {
    style: 'currency',
    currency: 'INR',
    maximumFractionDigits: 0,
  }).format(amount);
}

export function formatDistanceKm(km?: number): string {
  if (km == null || !Number.isFinite(km)) return 'Road distance unavailable';
  if (km < 1) {
    return `${Math.round(km * 1000)} m by road`;
  }
  return `${km.toFixed(1)} km by road`;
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

