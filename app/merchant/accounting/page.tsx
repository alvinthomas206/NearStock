'use client';

import { useMerchantModules } from '@/components/merchant/MerchantModulesProvider';

import { useEffect, useState, type FormEvent } from 'react';
import { Card } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { firebaseCommand } from '@/lib/firebase/services';
import { useApp } from '@/lib/store';
import { businessDay, formatMoney, parsePaise } from '@/lib/pos';
import { accounts, expenseAccounts, type summarize } from '@/lib/accounting';

type Report = ReturnType<typeof summarize>;
const initialExpense = { account: expenseAccounts[0] as string, amount: '', reference: '', method: 'CASH' };
const selectClass = 'h-11 w-full rounded-xl border border-slate-200 bg-white px-3 text-sm';
const today = () => businessDay(new Date());

export default function AccountingPage() {
  const { settings: { enabled } } = useMerchantModules();
  const { stores, user } = useApp();
  const branches = stores.filter((store) => store.ownerId === user?.id && store.status === 'APPROVED');
  const [selected, setSelected] = useState('');
  const storeId = branches.find((branch) => branch.id === selected)?.id ?? branches[0]?.id;
  const [from, setFrom] = useState(() => today().slice(0, 8) + '01');
  const [to, setTo] = useState(today);
  const [selectedTab, setTab] = useState<'trial' | 'journal' | 'gst'>('trial');
  const tabs = ([['trial','Trial balance activity','trial'],['journal','Journal','journal'],['gst','GST summary','gstReports']] as const)
    .filter(([, , feature]) => enabled[feature]);
  const tab = tabs.find(([key]) => key === selectedTab)?.[0] ?? tabs[0]?.[0];
  const [report, setReport] = useState<Report>();
  const [reportError, setReportError] = useState('');
  const [revision, setRevision] = useState(0);
  const [fields, setFields] = useState(initialExpense);
  const [day, setDay] = useState(today);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState('');
  const [attempt, setAttempt] = useState<{ key: string; id: string }>();

  useEffect(() => {
    if (!storeId || !from || !to || from > to) return;
    let active = true;
    setReport(undefined);
    setReportError('');
    const args = new URLSearchParams({ storeId, from, to });
    firebaseCommand<Report>(`/api/merchant/accounting?${args}`).then((result) => {
      if (active) setReport(result);
    }, (error: unknown) => {
      if (active) setReportError(error instanceof Error ? error.message : 'Could not load accounting.');
    });
    return () => { active = false; };
  }, [storeId, from, to, revision]);

  async function recordExpense(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || !storeId) return;
    const amount = parsePaise(fields.amount);
    if (!amount) {
      setStatus('Enter a positive expense amount.');
      return;
    }
    const payload = { ...fields, storeId, day, amount };
    const key = JSON.stringify(payload);
    const id = attempt?.key === key ? attempt.id : crypto.randomUUID();
    setAttempt({ key, id });
    setBusy(true);
    setStatus('');
    try {
      await firebaseCommand('/api/merchant/accounting', 'POST', { ...payload, requestId: id });
      setAttempt(undefined);
      setFields(initialExpense);
      setStatus('Expense recorded.');
      setRevision((value) => value + 1);
    } catch (error) {
      setStatus(error instanceof Error ? error.message : 'Could not record this expense.');
    } finally {
      setBusy(false);
    }
  }

  function exportGst() {
    if (!report) return;
    const rows = ['Type,Taxable INR,CGST INR,SGST INR,IGST INR'];
    for (const direction of ['sales', 'purchases'] as const) {
      const { taxable, cgst, sgst, igst } = report.gst[direction];
      rows.push([direction, ...[taxable, cgst, sgst, igst].map((value) => (value / 100).toFixed(2))].join(','));
    }
    const url = URL.createObjectURL(new Blob([rows.join('\r\n')], { type: 'text/csv;charset=utf-8' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = `gst-summary-${from}-${to}.csv`;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  const validRange = Boolean(from && to && from <= to);
  return (
    <div className="mx-auto max-w-6xl space-y-5">
      <div>
        <h1 className="text-2xl font-bold sm:text-3xl">Accounting</h1>
        <p className="mt-1 text-sm text-slate-600">Review branch transactions, record expenses, and export recorded GST totals.</p>
      </div>
      <Card className="grid gap-3 sm:grid-cols-3">
        <label className="text-sm font-medium">Branch
          <select className={selectClass} value={storeId ?? ''} onChange={(event) => { setSelected(event.target.value); setStatus(''); }}>
            {!branches.length && <option value="">No approved branches</option>}
            {branches.map((branch) => <option key={branch.id} value={branch.id}>{branch.name}</option>)}
          </select>
        </label>
        <label className="text-sm font-medium">From<Input type="date" value={from} onChange={(event) => setFrom(event.target.value)} /></label>
        <label className="text-sm font-medium">Through<Input type="date" value={to} onChange={(event) => setTo(event.target.value)} /></label>
      </Card>
      {enabled.expenses && <Card>
        <form onSubmit={recordExpense} className="space-y-3">
          <h2 className="text-lg font-bold">Record an expense</h2>
          <fieldset disabled={busy || !storeId} className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
            <label className="text-sm font-medium">Date<Input type="date" max={today()} required value={day} onChange={(event) => setDay(event.target.value)} /></label>
            <label className="text-sm font-medium">Category<select className={selectClass} value={fields.account}
              onChange={(event) => setFields({ ...fields, account: event.target.value })}>
              {expenseAccounts.map((id) => <option key={id} value={id}>{accounts[id]}</option>)}
            </select></label>
            <label className="text-sm font-medium">Amount (₹)<Input inputMode="decimal" required value={fields.amount}
              onChange={(event) => setFields({ ...fields, amount: event.target.value })} /></label>
            <label className="text-sm font-medium">Paid from<select className={selectClass} value={fields.method}
              onChange={(event) => setFields({ ...fields, method: event.target.value })}>
              <option value="CASH">Cash</option><option value="BANK">Bank</option>
            </select></label>
            <label className="text-sm font-medium">Reference<Input required minLength={3} maxLength={160} value={fields.reference}
              onChange={(event) => setFields({ ...fields, reference: event.target.value })} /></label>
          </fieldset>
          <div className="flex flex-wrap items-center gap-3">
            <Button type="submit" variant="teal" disabled={!storeId} isLoading={busy}>Record expense</Button>
            {status && <p role="status" className="text-sm text-slate-700">{status}</p>}
          </div>
        </form>
      </Card>}
      <Card className="space-y-4">
        <div className="flex flex-wrap gap-2" aria-label="Accounting report">
          {tabs.map(([value, label]) =>
            <Button key={value} variant={tab === value ? 'teal' : 'outline'} aria-pressed={tab === value} onClick={() => setTab(value)}>{label}</Button>)}
        </div>
        {!validRange ? <p role="status" className="text-sm text-slate-700">Select a valid date range.</p> :
          reportError ? <p role="alert" className="text-sm text-rose-700">{reportError}</p> :
          storeId && !report ? <p role="status" className="text-sm text-slate-600">Loading report…</p> : null}
        {validRange && report && !reportError && <div className="overflow-x-auto">
          {tab === 'trial' && <table className="w-full text-left text-sm">
            <thead><tr><th scope="col">Account</th><th scope="col">Debit</th><th scope="col">Credit</th></tr></thead>
            <tbody>{report.trial.map((row) => <tr key={row.account} className="border-t border-slate-100">
              <td className="py-2 pr-3">{row.account} · {row.name}</td><td className="pr-3">{formatMoney(row.debit)}</td><td>{formatMoney(row.credit)}</td>
            </tr>)}</tbody>
          </table>}
          {tab === 'journal' && (report.journal.length ? <table className="w-full text-left text-sm">
            <thead><tr><th scope="col">Date</th><th scope="col">Source</th><th scope="col">Account</th><th scope="col">Debit</th><th scope="col">Credit</th></tr></thead>
            <tbody>{report.journal.flatMap((item) => item.lines.map((line, index) => <tr key={`${item.id}:${index}`} className="border-t border-slate-100">
              <td className="whitespace-nowrap py-2 pr-3">{item.day}</td><td className="pr-3">{item.kind} · {item.reference}</td>
              <td className="pr-3">{accounts[line.account]}</td><td className="pr-3">{formatMoney(line.debit)}</td><td>{formatMoney(line.credit)}</td>
            </tr>))}</tbody>
          </table> : <p className="text-sm text-slate-600">No entries in this period.</p>)}
          {tab === 'gst' && <div className="min-w-96 space-y-3">
            <p className="text-sm text-slate-600">Totals reflect taxes recorded on sales, supplier bills, and credits with a recorded tax breakdown.</p>
            {report.journal.some((item) => item.kind === 'Purchase return pending tax reconciliation') &&
              <p className="text-sm text-amber-800">Older purchase returns in this period need tax reconciliation.</p>}
            <table className="w-full text-left text-sm">
              <thead><tr><th scope="col">Source</th><th scope="col">Taxable value</th><th scope="col">CGST</th><th scope="col">SGST</th><th scope="col">IGST</th></tr></thead>
              <tbody>{(['sales', 'purchases'] as const).map((key) => <tr key={key} className="border-t border-slate-100">
                <td className="py-2 pr-3 capitalize">{key}</td>
                {(['taxable', 'cgst', 'sgst', 'igst'] as const).map((tax) => <td key={tax} className="pr-3">{formatMoney(report.gst[key][tax])}</td>)}
              </tr>)}</tbody>
            </table>
            <Button variant="outline" onClick={exportGst}>Download GST summary</Button>
          </div>}
        </div>}
      </Card>
    </div>
  );
}
