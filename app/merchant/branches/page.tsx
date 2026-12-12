'use client';

import { useMerchantModules } from '@/components/merchant/MerchantModulesProvider';

import { useRef, useState } from 'react';
import { Card } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { useApp } from '@/lib/store';
import { GoogleMapsLinkField } from '@/components/maps/GoogleMapsLinkField';
import type { VerifiedMapPin } from '@/lib/maps';
import { firebaseCommand } from '@/lib/firebase/services';

export default function BranchesPage() {
  const { settings: { enabled } } = useMerchantModules();
  const { user, stores } = useApp();
  const [link, setLink] = useState('');
  const [pin, setPin] = useState<VerifiedMapPin | null>(null);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<{ text: string; error: boolean }>();
  const request = useRef<{ key: string; id: string }>(undefined);
  const branches = stores.filter((store) => store.ownerId === user?.id);
  async function add(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!pin) { setStatus({ text: 'Verify the branch pin before saving.', error: true }); return; }
    const form = event.currentTarget;
    const data = new FormData(form);
    const branch = {
      name: data.get('name'), address: data.get('address'),
      googleMapsLink: pin.googleMapsLink, discoverable: data.has('discoverable'), locationType: data.get('locationType'),
    };
    const key = JSON.stringify(branch);
    if (request.current?.key !== key) request.current = { key, id: crypto.randomUUID() };
    setBusy(true);
    setStatus(undefined);
    try {
      await firebaseCommand('/api/branches', 'POST', { ...branch, requestId: request.current.id });
      setStatus({ text: 'Branch created.', error: false });
      request.current = undefined;
      form.reset();
      setPin(null);
      setLink('');
    } catch (error) {
      setStatus({ text: error instanceof Error ? error.message : 'Branch could not be created.', error: true });
    } finally { setBusy(false); }
  }
  return (
    <div className="max-w-4xl space-y-5">
      <header><h1 className="text-3xl font-bold tracking-tight">Branches</h1><p className="mt-1 text-sm text-slate-600">Manage stores and private warehouses.</p></header>
      <div className="grid gap-4 sm:grid-cols-2">{branches.map((branch) => (
        <Card key={branch.id}>
          <p className="font-semibold">{branch.name}</p><p className="text-sm text-slate-600">{branch.formattedAddress}</p>
          <p className="mt-2 text-sm text-slate-600">{branch.locationType === 'WAREHOUSE' ? 'Private warehouse' : branch.discoverable === false ? 'Private store' : 'Listed store'}</p>
        </Card>
      ))}</div>
      {(enabled.branches || enabled.warehouse) && <Card>
        <h2 className="mb-4 font-bold">Add branch</h2>
        <form onSubmit={add} className="grid gap-4 sm:grid-cols-2">
          <label className="space-y-1 text-sm font-semibold">Branch name<Input required name="name" maxLength={150} /></label>
          <label className="space-y-1 text-sm font-semibold">Address<Input required name="address" maxLength={300} /></label>
          <div className="sm:col-span-2"><GoogleMapsLinkField value={link} pin={pin}
            onChange={(value) => { setPin(null); setLink(value); }} onVerify={setPin} /></div>
          <label className="space-y-1 text-sm font-semibold">Location type
            <select name="locationType" className="h-11 w-full rounded-xl border border-slate-200 px-3">
              {enabled.branches && <option value="STORE">Store</option>}{enabled.warehouse && <option value="WAREHOUSE">Private warehouse</option>}
            </select>
          </label>
          <label className="flex items-center gap-2 text-sm"><input type="checkbox" name="discoverable" /> List this store in customer search</label>
          {status && <p role={status.error ? 'alert' : 'status'} className="sm:col-span-2 text-sm">{status.text}</p>}
          <Button type="submit" variant="teal" isLoading={busy}>Add branch</Button>
        </form>
      </Card>}
    </div>
  );
}
