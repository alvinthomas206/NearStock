'use client';

import { useEffect, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { useMerchantModules } from '@/components/merchant/MerchantModulesProvider';
import { DEFAULT_HOLD_MINUTES, HOLD_OPTIONS, WORKING_MODULES, moduleFlags, moduleGroups, modules, requiredModules, type Module } from '@/lib/merchant-modules';

export default function MerchantSettingsPage() {
  const { settings, loaded, error, save } = useMerchantModules();
  const [draft, setDraft] = useState(settings);
  const [status, setStatus] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => setDraft(settings), [settings]);
  const changed = JSON.stringify(draft) !== JSON.stringify(settings);

  function toggle(module: Module) {
    const enabled = { ...draft.enabled };
    if (enabled[module]) {
      const dependants = modules.filter((item) => enabled[item] && requiredModules(item).includes(module));
      if (dependants.length) {
        setStatus(`Disable ${dependants.map((item) => WORKING_MODULES[item][0]).join(', ')} first.`);
        return;
      }
      if (!window.confirm(`Disable ${WORKING_MODULES[module][0]}? Existing records will remain available.`)) return;
      enabled[module] = false;
    } else {
      const missing = requiredModules(module).filter((item) => !enabled[item]);
      if (missing.length && !window.confirm(`Also enable ${missing.map((item) => WORKING_MODULES[item][0]).join(', ')}?`)) return;
      for (const item of missing) enabled[item] = true;
      enabled[module] = true;
    }
    setStatus('');
    setDraft({ ...draft, enabled });
  }

  function preset(label: string, selected?: readonly Module[], resetBooking = false) {
    if (!window.confirm(`Apply ${label} to the draft? Review the changes before saving.`)) return;
    const active = selected ? [...new Set(selected.flatMap((item) => [item, ...requiredModules(item)]))] : undefined;
    setDraft({ ...draft, enabled: moduleFlags(active),
      ...(resetBooking ? { preBooking: true, holdMinutes: DEFAULT_HOLD_MINUTES } : {}) });
    setStatus('');
  }

  return <form className="max-w-4xl space-y-5" onSubmit={async (event) => {
    event.preventDefault();
    setBusy(true);
    setStatus('');
    try { await save(draft); setStatus('Settings saved.'); }
    catch (failure) { setStatus(failure instanceof Error ? failure.message : 'Could not save settings.'); }
    finally { setBusy(false); }
  }}>
    <div><h1 className="text-2xl font-bold sm:text-3xl">Merchant Settings</h1>
      <p className="text-sm text-slate-600">Business settings apply to all your branches.</p></div>
    {error && <p role="alert" className="text-rose-700">{error}</p>}
    {!loaded && !error && <p role="status">Loading business settings…</p>}
    <fieldset disabled={!loaded || busy} className="space-y-4">
      <Card className="space-y-4">
        <h2 className="font-bold">Pre-booking & reservation hold duration</h2>
        <label className="flex items-center gap-3 text-sm"><input type="checkbox" checked={draft.preBooking}
          onChange={(event) => setDraft({ ...draft, preBooking: event.target.checked })} /> Accept new customer reservations</label>
        <label className="block text-sm font-medium">Customer pickup window
          <select value={draft.holdMinutes} className="mt-1 block h-11 w-full rounded-xl border bg-white px-3 sm:max-w-xs"
            onChange={(event) => setDraft({ ...draft, holdMinutes: Number(event.target.value) })}>
            {HOLD_OPTIONS.map((minutes) => <option key={minutes} value={minutes}>{minutes === 120 ? '2 hours (default)' : `${minutes} minutes`}</option>)}
          </select>
        </label>
        <p className="text-sm text-slate-600">The pickup window starts when you confirm a new reservation. Existing reservations keep their original window.</p>
      </Card>
      <Card className="space-y-4">
        <div><h2 className="font-bold">Module management</h2><p className="text-sm text-slate-600">Change which actions staff can use. Historical records remain available.</p></div>
        <div className="flex flex-wrap gap-2">
          <Button type="button" size="sm" variant="outline" onClick={() => preset('Basic Shop', ['stockIn','stockOut','purchases','reports'])}>Basic Shop</Button>
          <Button type="button" size="sm" variant="outline" onClick={() => preset('Retail Shop', ['pos','gst','barcode','returns','stockIn','stockOut','adjustment','purchaseRegister','grn','customers','cash','upi','card','reports','productReports'])}>Retail Shop</Button>
          <Button type="button" size="sm" variant="outline" onClick={() => preset('Complete Business')}>Complete Business</Button>
          <Button type="button" size="sm" variant="outline" onClick={() => preset('all optional modules')}>Enable all optional modules</Button>
          <Button type="button" size="sm" variant="outline" onClick={() => preset('no optional modules', [])}>Disable all optional modules</Button>
          <Button type="button" size="sm" variant="outline" onClick={() => preset('recommended settings', undefined, true)}>Reset to recommended</Button>
        </div>
        {moduleGroups.map((group) => <details key={group.title} className="rounded-xl border border-slate-200 p-3">
          <summary className="cursor-pointer text-sm font-semibold">{group.title}</summary>
          <div className="mt-3 divide-y divide-slate-100">
            {group.active.map((module) => {
              const [name, description] = WORKING_MODULES[module];
              const requires = requiredModules(module);
              return <label key={module} className="flex items-start justify-between gap-4 py-3 text-sm">
                <span><strong>{name}</strong><span className="block text-slate-600">{description}</span>
                  {requires.length > 0 && <span className="block text-xs text-slate-600">Requires {requires.map((item) => WORKING_MODULES[item][0]).join(', ')}</span>}
                </span>
                <span className="flex shrink-0 items-center gap-2"><input type="checkbox" role="switch" checked={draft.enabled[module]} onChange={() => toggle(module)} aria-label={name} />{draft.enabled[module] ? 'On' : 'Off'}</span>
              </label>;
            })}
            {group.planned.map((name) => <p key={name} className="flex justify-between gap-3 py-2 text-sm text-slate-600"><span>{name}</span><span>Planned</span></p>)}
          </div>
        </details>)}
      </Card>
    </fieldset>
    {status && <p role="status" className="text-sm text-slate-700">{status}</p>}
    <Button type="submit" variant="teal" disabled={!loaded || busy || !changed} isLoading={busy}>Save changes</Button>
  </form>;
}
