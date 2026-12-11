'use client';

import React, { useState } from 'react';
import Image from 'next/image';
import { useApp } from '@/lib/store';
import { GoogleMapsLinkField } from '@/components/maps/GoogleMapsLinkField';
import { hasVerifiedStorePin, shortMapsLink, type VerifiedMapPin } from '@/lib/maps';
import {
  Store as StoreIcon,
  Phone,
  Clock,
  MapPin,
  Save,
  CheckCircle2,
  ShieldCheck,
  FileText,
  Upload,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Card } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';

export default function MerchantStorePage() {
  const { user, stores } = useApp();
  const foundStore = stores.find((store) => store.id === user?.merchantStoreId && store.ownerId === user?.id) ??
    stores.find((store) => store.ownerId === user?.id && !store.id.startsWith('branch-'));
  if (!foundStore) {
    return <div role="status" className="space-y-2"><h1 className="text-2xl font-bold">Store profile</h1>
      <p className="text-sm text-slate-600">Your store details are loading or have not been set up yet.</p></div>;
  }
  return <StoreProfileForm key={foundStore.id} foundStore={foundStore} />;
}

function StoreProfileForm({ foundStore }: { foundStore: import('@/lib/types').Store }) {
  const { user, updateStoreProfile } = useApp();
  const reg = user?.merchantRegistration;
  // Find store belonging to current merchant, merging signup/registration data
  const merchantStore = {
    id: foundStore.id,
    name: foundStore.name || reg?.shopName || 'Store',
    category: foundStore?.category || reg?.shopCategory || 'Pharmacy',
    description: foundStore?.description || reg?.shopDescription || '',
    image: foundStore?.image || reg?.shopLogoUrl || 'https://images.unsplash.com/photo-1576602976047-174e57a47881?auto=format&fit=crop&q=80&w=600',
    address: foundStore?.address || (reg ? `${reg.buildingNo || ''} ${reg.street || ''}`.trim() : user?.formattedAddress || ''),
    formattedAddress: foundStore?.formattedAddress || (reg ? `${reg.buildingNo || ''}, ${reg.street || ''}, ${reg.locality || ''}, ${reg.city || ''} ${reg.pinCode || ''}` : user?.formattedAddress || 'Bengaluru'),
    phone: foundStore?.phone || reg?.mobile || user?.mobile || '',
    alternateMobile: foundStore?.alternateMobile || reg?.alternateMobile || '',
    googleMapsLink: shortMapsLink(foundStore?.googleMapsLink ?? '') ?? '',
    buildingNo: foundStore?.buildingNo || reg?.buildingNo || '',
    street: foundStore?.street || reg?.street || '',
    locality: foundStore?.locality || reg?.locality || '',
    city: foundStore?.city || reg?.city || 'Bengaluru',
    district: foundStore?.district || reg?.district || '',
    state: foundStore?.state || reg?.state || 'Karnataka',
    pinCode: foundStore?.pinCode || reg?.pinCode || '',
    landmark: foundStore?.landmark || reg?.landmark || '',
    workingDays: foundStore?.workingDays || reg?.workingDays || ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'],
    openingTime: foundStore?.openingTime || reg?.openingTime || '08:00',
    closingTime: foundStore?.closingTime || reg?.closingTime || '22:00',
    openingHours: foundStore?.openingHours || (reg ? `${reg.openingTime || '08:00'} - ${reg.closingTime || '22:00'}` : '08:00 AM - 10:00 PM'),
    weeklyHoliday: foundStore?.weeklyHoliday || reg?.weeklyHoliday || 'Sunday',
    pickupInstructions: foundStore?.pickupInstructions || reg?.pickupInstructions || 'Show 4-digit passcode at counter.',
    gstin: foundStore?.gstin || reg?.gstin || '',
    businessLicenceNo: foundStore?.businessLicenceNo || reg?.businessLicenceNo || '',
    drugLicenceNo: foundStore?.drugLicenceNo || reg?.drugLicenceNo || '',
    drugLicenceExpiry: foundStore?.drugLicenceExpiry || reg?.drugLicenceExpiry || '',
    drugLicenceDocUrl: foundStore?.drugLicenceDocUrl || reg?.drugLicenceDocUrl || '',
    pharmacistName: foundStore?.pharmacistName || reg?.pharmacistName || '',
    pharmacistRegNo: foundStore?.pharmacistRegNo || reg?.pharmacistRegNo || '',
    ownerId: user?.id || '',
    status: foundStore?.status || user?.merchantStatus || 'PENDING',
  };

  // Editable Form State
  const [shopName, setShopName] = useState(merchantStore.name || '');
  const [shopDescription, setShopDescription] = useState(merchantStore.description || '');
  const [shopLogoUrl, setShopLogoUrl] = useState(merchantStore.image || 'https://images.unsplash.com/photo-1576602976047-174e57a47881?auto=format&fit=crop&q=80&w=600');
  const [phone, setPhone] = useState(merchantStore.phone || user?.mobile || '');
  const [alternateMobile, setAlternateMobile] = useState(merchantStore.alternateMobile || '');
  const [address, setAddress] = useState(merchantStore.address || '');
  const [googleMapsLink, setGoogleMapsLink] = useState(merchantStore.googleMapsLink || '');
  
  const [pin, setPin] = useState<VerifiedMapPin | null>(() => hasVerifiedStorePin(foundStore) ? {
    lat: foundStore.lat, lng: foundStore.lng, googleMapsLink: foundStore.googleMapsLink, label: foundStore.name,
  } : null);
  const [saveError, setSaveError] = useState('');

  const [workingDays, setWorkingDays] = useState<string[]>(
    merchantStore.workingDays || ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']
  );
  const [openingTime, setOpeningTime] = useState(merchantStore.openingTime || '08:00');
  const [closingTime, setClosingTime] = useState(merchantStore.closingTime || '22:00');
  const [weeklyHoliday, setWeeklyHoliday] = useState(merchantStore.weeklyHoliday || 'Sunday');
  const [pickupInstructions, setPickupInstructions] = useState(merchantStore.pickupInstructions || 'Show 4-digit passcode at counter.');
  
  const [gstin, setGstin] = useState(merchantStore.gstin || '');
  const [businessLicenceNo, setBusinessLicenceNo] = useState(merchantStore.businessLicenceNo || '');

  // Pharmacy-specific fields
  const [drugLicenceNo, setDrugLicenceNo] = useState(merchantStore.drugLicenceNo || '');
  const [drugLicenceExpiry, setDrugLicenceExpiry] = useState(merchantStore.drugLicenceExpiry || '');
  const [drugLicenceDocUrl, setDrugLicenceDocUrl] = useState(merchantStore.drugLicenceDocUrl || '');
  const [pharmacistName, setPharmacistName] = useState(merchantStore.pharmacistName || '');
  const [pharmacistRegNo, setPharmacistRegNo] = useState(merchantStore.pharmacistRegNo || '');

  const [isSaved, setIsSaved] = useState(false);
  const [isLoading, setIsLoading] = useState(false);

  const handleDayToggle = (day: string) => {
    setIsSaved(false);
    setWorkingDays((prev) =>
      prev.includes(day) ? prev.filter((d) => d !== day) : [...prev, day]
    );
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaveError('');
    const changed = googleMapsLink !== (shortMapsLink(foundStore?.googleMapsLink ?? '') ?? '');
    const needsVerification = changed || Boolean(pin && foundStore && !hasVerifiedStorePin(foundStore));
    if (needsVerification && (!pin || shortMapsLink(googleMapsLink) !== pin.googleMapsLink)) {
      setSaveError('Verify your Google Maps Share link before saving it.');
      return;
    }
    setIsLoading(true);
    try {
      await updateStoreProfile(merchantStore.id, {
        name: shopName,
      description: shopDescription,
      image: shopLogoUrl,
      phone,
      alternateMobile,
      address,
      ...(needsVerification ? { googleMapsLink } : {}),
      workingDays,
      openingTime,
      closingTime,
      openingHours: `${openingTime} - ${closingTime}`,
      weeklyHoliday,
      pickupInstructions,
      gstin,
      businessLicenceNo,
      drugLicenceNo,
      drugLicenceExpiry,
      drugLicenceDocUrl,
      pharmacistName,
      pharmacistRegNo,
      });
      setIsSaved(true);
    } catch (failure) {
      setSaveError(failure instanceof Error ? failure.message : 'Store changes could not be saved.');
      return;
    } finally {
      setIsLoading(false);
    }
  };

  return (
    <div className="space-y-6 max-w-5xl mx-auto pb-12">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900 sm:text-3xl">Edit Store Profile</h1>
          <p className="text-xs text-slate-500">
            Update store information, operating hours, location pin, and pharmacy licence details.
          </p>
        </div>
        <Badge variant="teal" className="bg-brand-navy text-white px-3 py-1">
          {foundStore.discoverable === false ? 'Private store' : merchantStore.status || 'APPROVED'}
        </Badge>
      </div>

      <form onSubmit={handleSubmit} onChangeCapture={() => { setIsSaved(false); setSaveError(''); }} className="space-y-6">
        {/* SECTION 1: STORE IDENTIFICATION & DESCRIPTION */}
        <Card className="space-y-4 p-4 sm:p-6">
          <h3 className="text-base font-extrabold text-slate-900 border-b border-slate-100 pb-2">
            1. Store Identity & Description
          </h3>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label htmlFor="store-name" className="block text-sm font-semibold text-slate-700 mb-1">
                Shop name
              </label>
              <Input
                id="store-name"
                value={shopName}
                onChange={(e) => setShopName(e.target.value)}
                placeholder="e.g. Greenway Pharmacy"
                required
              />
            </div>

            <div>
              <label htmlFor="store-phone" className="block text-sm font-semibold text-slate-700 mb-1">
                Phone number {foundStore.discoverable === false ? '(optional)' : ''}
              </label>
              <Input
                id="store-phone"
                type="tel"
                autoComplete="tel"
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                placeholder="+91 98765 43210"
                required={foundStore.discoverable !== false}
              />
            </div>

            <div>
              <label className="block text-[11px] font-bold text-slate-700 uppercase mb-1">
                Alternate Mobile Number
              </label>
              <Input
                value={alternateMobile}
                onChange={(e) => setAlternateMobile(e.target.value)}
                placeholder="+91 98765 00000"
              />
            </div>

            <div>
              <label className="block text-[11px] font-bold text-slate-700 uppercase mb-1">
                Shop Photo / Logo Image URL
              </label>
              <Input
                value={shopLogoUrl}
                onChange={(e) => setShopLogoUrl(e.target.value)}
                placeholder="https://..."
              />
            </div>
          </div>

          <div>
            <label className="block text-[11px] font-bold text-slate-700 uppercase mb-1">
              Shop Description
            </label>
            <textarea
              value={shopDescription}
              onChange={(e) => setShopDescription(e.target.value)}
              rows={3}
              placeholder="Describe services, emergency stock availability..."
              className="w-full bg-slate-50 border border-slate-200 text-slate-800 text-xs font-medium rounded-xl p-3 focus:outline-none focus:ring-2 focus:ring-brand-teal/40"
            />
          </div>
        </Card>

        {/* SECTION 2: LOCATION & MAP PIN */}
        <Card className="space-y-4 p-4 sm:p-6">
          <h3 className="text-base font-extrabold text-slate-900 border-b border-slate-100 pb-2">
            2. Shop Address & Location Pin
          </h3>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-[11px] font-bold text-slate-700 uppercase mb-1">
                Street Address / Building
              </label>
              <Input
                value={address}
                onChange={(e) => setAddress(e.target.value)}
                placeholder="42 Greenway Avenue"
              />
            </div>

            <GoogleMapsLinkField value={googleMapsLink}
              onChange={(value) => { setIsSaved(false); setPin(null); setGoogleMapsLink(value); }}
              pin={pin} onVerify={(verified) => { setPin(verified); setGoogleMapsLink(verified.googleMapsLink); }} />
          </div>
          {foundStore && !hasVerifiedStorePin(foundStore) && !pin && <p className="text-sm text-amber-800">Add a verified pin before this store can appear in distance and map results.</p>}

        </Card>

        {/* SECTION 3: WORKING HOURS & PICKUP INSTRUCTIONS */}
        <Card className="space-y-4 p-4 sm:p-6">
          <h3 className="text-base font-extrabold text-slate-900 border-b border-slate-100 pb-2">
            3. Business Hours & Pickup Guidelines
          </h3>

          <div>
            <label className="block text-[11px] font-bold text-slate-700 uppercase mb-2">
              Working Days
            </label>
            <div className="flex flex-wrap gap-2">
              {['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'].map((day) => {
                const isChecked = workingDays.includes(day);
                return (
                  <button
                    key={day}
                    type="button"
                    onClick={() => handleDayToggle(day)}
                    className={`px-3 py-1.5 rounded-xl text-xs font-bold transition-all border ${
                      isChecked
                        ? 'bg-brand-teal text-white border-brand-teal shadow-xs'
                        : 'bg-slate-50 text-slate-600 border-slate-200'
                    }`}
                  >
                    {day}
                  </button>
                );
              })}
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div>
              <label className="block text-[11px] font-bold text-slate-700 uppercase mb-1">
                Opening Time
              </label>
              <Input
                type="time"
                value={openingTime}
                onChange={(e) => setOpeningTime(e.target.value)}
              />
            </div>

            <div>
              <label className="block text-[11px] font-bold text-slate-700 uppercase mb-1">
                Closing Time
              </label>
              <Input
                type="time"
                value={closingTime}
                onChange={(e) => setClosingTime(e.target.value)}
              />
            </div>

            <div>
              <label className="block text-[11px] font-bold text-slate-700 uppercase mb-1">
                Weekly Holiday
              </label>
              <Input
                value={weeklyHoliday}
                onChange={(e) => setWeeklyHoliday(e.target.value)}
                placeholder="Sunday"
              />
            </div>
          </div>

          <div>
            <label className="block text-[11px] font-bold text-slate-700 uppercase mb-1">
              Pickup Instructions for Customers
            </label>
            <textarea
              value={pickupInstructions}
              onChange={(e) => setPickupInstructions(e.target.value)}
              rows={2}
              placeholder="Instructions displayed to customers when reserving stock..."
              className="w-full bg-slate-50 border border-slate-200 text-slate-800 text-xs font-medium rounded-xl p-3 focus:outline-none"
            />
          </div>
        </Card>

        {/* SECTION 4: GSTIN & PHARMACY LICENCE INFORMATION */}
        <Card className="space-y-4 p-4 sm:p-6">
          <h3 className="text-base font-extrabold text-slate-900 border-b border-slate-100 pb-2">
            4. Business Registration & Pharmacy Licence Information
          </h3>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-[11px] font-bold text-slate-700 uppercase mb-1">
                GSTIN (GST Number)
              </label>
              <Input
                value={gstin}
                onChange={(e) => setGstin(e.target.value)}
                placeholder="29AAAAA0000A1Z5"
              />
            </div>

            <div>
              <label className="block text-[11px] font-bold text-slate-700 uppercase mb-1">
                Business Registration / Licence No.
              </label>
              <Input
                value={businessLicenceNo}
                onChange={(e) => setBusinessLicenceNo(e.target.value)}
                placeholder="BL-987654321"
              />
            </div>
          </div>

          <div className="bg-emerald-50/80 p-4 rounded-2xl border border-emerald-200 space-y-4 pt-4 mt-2">
            <span className="text-xs font-extrabold text-emerald-900 flex items-center gap-1.5">
              <ShieldCheck className="w-4 h-4 text-emerald-600" />
              Pharmacy Licence & Pharmacist Details
            </span>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="block text-[11px] font-bold text-emerald-900 uppercase mb-1">
                  Drug Licence Number
                </label>
                <Input
                  value={drugLicenceNo}
                  onChange={(e) => setDrugLicenceNo(e.target.value)}
                  placeholder="KA-BL-20B-123456"
                />
              </div>

              <div>
                <label className="block text-[11px] font-bold text-emerald-900 uppercase mb-1">
                  Drug Licence Expiry Date
                </label>
                <Input
                  type="date"
                  value={drugLicenceExpiry}
                  onChange={(e) => setDrugLicenceExpiry(e.target.value)}
                />
              </div>

              <div>
                <label className="block text-[11px] font-bold text-emerald-900 uppercase mb-1">
                  Pharmacist Name
                </label>
                <Input
                  value={pharmacistName}
                  onChange={(e) => setPharmacistName(e.target.value)}
                  placeholder="Pharmacist Name"
                />
              </div>

              <div>
                <label className="block text-[11px] font-bold text-emerald-900 uppercase mb-1">
                  Pharmacist Registration Number
                </label>
                <Input
                  value={pharmacistRegNo}
                  onChange={(e) => setPharmacistRegNo(e.target.value)}
                  placeholder="KSPC-65432"
                />
              </div>
            </div>
          </div>
        </Card>

        {isSaved && <p role="status" className="flex items-center gap-2 rounded-xl border border-teal-200 bg-teal-50 p-3 text-sm font-medium text-teal-900">
          <CheckCircle2 size={18} aria-hidden="true" /> Store profile saved.
        </p>}
        {saveError && <p role="alert" className="rounded-xl border border-rose-200 bg-rose-50 p-3 text-sm text-rose-700">{saveError}</p>}
        <Button
          type="submit"
          variant="teal"
          size="lg"
          isLoading={isLoading}
          className="w-full gap-2 shadow-lg font-black text-sm py-3"
        >
          <Save className="w-5 h-5" />
          <span>Save & Update Store Profile</span>
        </Button>
      </form>
    </div>
  );
}
