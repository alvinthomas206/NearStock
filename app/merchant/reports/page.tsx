'use client';

import { useMerchantModules } from '@/components/merchant/MerchantModulesProvider';

import { useEffect, useState } from 'react';
import { Card } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { useApp } from '@/lib/store';
import { businessDay, formatMoney } from '@/lib/pos';
import { firebaseCommand } from '@/lib/firebase/services';

type Report = {
  totals: { sales: number; totalPaise: number; units: number };
  stock: { products: number; physical: number; held: number; available: number; low: number; out: number; reconciliation: number };
  daily: { day: string; sales: number; totalPaise: number }[];
  products: { productId: string; name: string; units: number; totalPaise: number }[];
};

export default function ReportsPage() {
  const { settings: { enabled } } = useMerchantModules();
  const { stores, user } = useApp();
  const branches = stores.filter((store) => store.ownerId === user?.id && store.status === 'APPROVED' && store.locationType !== 'WAREHOUSE');
  const [selected, setSelected] = useState('');
  const branch = branches.find((store) => store.id === selected) ?? branches[0];
  const storeId = branch?.id;
  const [from, setFrom] = useState(() => businessDay(new Date()).slice(0, 8) + '01');
  const [to, setTo] = useState(() => businessDay(new Date()));
  const [result, setResult] = useState<{ key: string; report?: Report; error?: string }>();
  const valid = Boolean(storeId && from && to && from <= to);
  const key = valid && storeId ? new URLSearchParams({ storeId, from, to }).toString() : '';

  useEffect(() => {
    if (!key) return;
    let active = true;
    firebaseCommand<Report>(`/api/merchant/reports?${key}`).then(
      (report) => { if (active) setResult({ key, report }); },
      (error: unknown) => { if (active) setResult({ key, error: error instanceof Error ? error.message : 'Reports are unavailable.' }); }
    );
    return () => { active = false; };
  }, [key]);

  const report = result?.key === key ? result.report : undefined;
  const peak = Math.max(1, ...(report?.daily.map((item) => item.totalPaise) ?? []));
  return <div className="mx-auto max-w-6xl space-y-5">
    <div><h1 className="text-2xl font-bold sm:text-3xl">Reports</h1>
      <p className="mt-1 text-sm text-slate-600">Review issued sales before returns and check current stock by branch.</p></div>
    <Card className="grid gap-3 sm:grid-cols-3">
      <label className="text-sm font-semibold">Branch<select className="block h-11 w-full rounded-xl border bg-white px-3" value={storeId ?? ''}
        onChange={(event) => setSelected(event.target.value)}>
        {!branches.length && <option value="">No approved branches</option>}
        {branches.map((store) => <option key={store.id} value={store.id}>{store.name}</option>)}
      </select></label>
      <label className="text-sm font-semibold">From<Input type="date" value={from} onChange={(event) => setFrom(event.target.value)} /></label>
      <label className="text-sm font-semibold">Through<Input type="date" value={to} onChange={(event) => setTo(event.target.value)} /></label>
    </Card>
    {!valid && storeId && <p role="status">Select a valid date range.</p>}
    {key && !report && <p role="status">{result?.key === key && result.error ? result.error : 'Loading report…'}</p>}
    {report && <>
      <div className="grid gap-3 sm:grid-cols-3">
        <Card><p className="text-sm text-slate-600">Gross billed sales</p><p className="text-2xl font-bold">{formatMoney(report.totals.totalPaise)}</p></Card>
        <Card><p className="text-sm text-slate-600">Issued invoices</p><p className="text-2xl font-bold">{report.totals.sales}</p></Card>
        <Card><p className="text-sm text-slate-600">Units billed</p><p className="text-2xl font-bold">{report.totals.units}</p></Card>
      </div>
      <Card className="space-y-3">
        <h2 className="text-lg font-bold">Daily sales</h2>
        {!report.daily.length && <p className="text-sm text-slate-600">No sales issued for this period.</p>}
        {report.daily.map((item) => <div key={item.day} className="space-y-1">
          <div className="flex flex-wrap justify-between gap-1 text-sm"><span>{item.day} · {item.sales} {item.sales === 1 ? 'invoice' : 'invoices'}</span><strong>{formatMoney(item.totalPaise)}</strong></div>
          <div aria-hidden="true" className="h-2 rounded-full bg-slate-100"><div className="h-full rounded-full bg-teal-600" style={{ width: `${item.totalPaise / peak * 100}%` }} /></div>
        </div>)}
      </Card>
      {enabled.productReports && <Card className="space-y-3">
        <h2 className="text-lg font-bold">Top products by units billed</h2>
        {report.products.length ? <div className="overflow-x-auto"><table className="w-full text-left text-sm">
          <thead><tr><th scope="col">Product</th><th scope="col">Units</th><th scope="col">Billed</th></tr></thead>
          <tbody>{report.products.map((item) => <tr className="border-t" key={item.productId}>
            <td className="py-2 pr-2">{item.name}</td><td className="pr-2">{item.units}</td><td className="whitespace-nowrap">{formatMoney(item.totalPaise)}</td>
          </tr>)}</tbody>
        </table></div> : <p className="text-sm text-slate-600">No products billed for this period.</p>}
      </Card>}
      <Card className="space-y-3">
        <h2 className="text-lg font-bold">Current stock</h2>
        <dl className="grid grid-cols-2 gap-3 text-sm sm:grid-cols-3">
          {([['Active products', 'products'], ['Physical units', 'physical'], ['Held units', 'held'], ['Available units', 'available'],
            ['Low-stock products', 'low'], ['Out-of-stock products', 'out']] as const).map(([label, field]) =>
            <div key={field}><dt className="text-slate-600">{label}</dt><dd className="text-lg font-bold">{report.stock[field]}</dd></div>)}
        </dl>
        {report.stock.reconciliation > 0 && <p role="status" className="text-sm text-amber-800">{report.stock.reconciliation} stock records require reconciliation and are excluded from unit totals.</p>}
      </Card>
    </>}
  </div>;
}
