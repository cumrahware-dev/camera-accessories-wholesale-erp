'use client';
import React, { Suspense, useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { Boxes, Layers, Wallet, Warehouse, AlertTriangle, Scale } from 'lucide-react';
import { PageHeader } from '@/components/ui/PageHeader';
import { Card } from '@/components/ui/Card';
import { Button } from '@/components/ui/Button';
import { Badge } from '@/components/ui/Badge';
import { KPICard } from '@/components/ui/KPICard';
import { Table, TableHeader, TableBody, TableRow, TableHead, TableCell } from '@/components/ui/Table';
import { EmptyState, ErrorState } from '@/components/ui/EmptyState';
import { SkeletonKPIRow, SkeletonTable } from '@/components/ui/Skeleton';
import { useToast } from '@/components/ui/Toast';
import { formatMoney } from '@/lib/utils';
import { formatQty } from '@/lib/quantity';
import { fetchAllProducts } from '@/lib/fetch-all-products';
import { downloadReportPdf } from '@/lib/report-pdf';

const sel = 'h-10 rounded-lg border border-line bg-white px-3 text-sm';
const FLAG: Record<string, { label: string; tone: any; help: string }> = {
  NEGATIVE: { label: 'Negative', tone: 'danger', help: 'The ledger takes this depot below zero on that date.' },
  UNRECONCILED: { label: 'Unreconciled', tone: 'warning', help: 'Stock on hand today that no dated movement explains; it is not in this closing.' },
  NO_COST: { label: 'No cost', tone: 'warning', help: 'No cost recorded for this product up to the date.' },
  COST_UNVERIFIED: { label: 'Cost unverified', tone: 'warning', help: 'The replayed moving-average cost does not reproduce the cost the ERP holds.' },
};
type Focus = '' | 'stock' | 'negative' | 'unreconciled';

/** "YYYY-MM-DD" of the last day of the month `back` months before today (local calendar). */
function monthEnd(back: number) { const d = new Date(); const e = new Date(d.getFullYear(), d.getMonth() - back + 1, 0); return `${e.getFullYear()}-${String(e.getMonth() + 1).padStart(2, '0')}-${String(e.getDate()).padStart(2, '0')}`; }
const today = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
const dmy = (ymd: string) => ymd.split('-').reverse().join('/');
const valuation = (v: Record<string, number> | null | undefined) => (!v ? '—' : Object.entries(v).map(([c, n]) => formatMoney(n, c)).join(' + ') || formatMoney(0, 'USD'));

function ClosingInner() {
  const sp = useSearchParams();
  const router = useRouter();
  const { toast } = useToast();
  const [f, setF] = useState({ asOf: sp.get('asOf') || monthEnd(1), from: sp.get('from') || '', productId: sp.get('productId') || '', depotId: sp.get('depotId') || '', categoryId: sp.get('categoryId') || '', q: sp.get('q') || '' });
  const [view, setView] = useState<'depot' | 'product'>('depot');
  const [focus, setFocus] = useState<Focus>('');
  const [products, setProducts] = useState<any[]>([]);
  const [data, setData] = useState<any>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [exporting, setExporting] = useState<'' | 'xlsx' | 'pdf'>('');

  useEffect(() => { fetchAllProducts().then(setProducts).catch(() => {}); }, []);
  const params = useCallback((extra: Record<string, string> = {}) => { const p = new URLSearchParams(); Object.entries({ ...f, ...extra }).forEach(([k, v]) => v && p.set(k, v)); return p; }, [f]);
  const load = useCallback(() => {
    if (!f.asOf) return;
    setLoading(true); setError(null);
    router.replace(`/inventory/closing-stock?${params()}`, { scroll: false });
    fetch(`/api/inventory/closing-stock?${params()}`, { cache: 'no-store' })
      .then(async (r) => { const j = await r.json(); if (!r.ok) throw new Error(j.error || 'The report could not be generated.'); setData(j); })
      .catch((e) => { setError(e.message); setData(null); })
      .finally(() => setLoading(false));
  }, [f, params, router]);
  useEffect(() => { const t = setTimeout(load, f.q ? 350 : 0); return () => clearTimeout(t); }, [load, f.q]);
  const set = (k: keyof typeof f, v: string) => setF({ ...f, [k]: v });

  const pick = (rows: any[]) => rows.filter((r) => focus === '' ? true : focus === 'stock' ? r.closing > 0 : focus === 'negative' ? r.flags.includes('NEGATIVE') : r.flags.includes('UNRECONCILED'));
  const rows = useMemo(() => (data ? pick(view === 'depot' ? data.rows : data.productTotals) : []), [data, view, focus]); // eslint-disable-line react-hooks/exhaustive-deps
  const s = data?.summary;
  const showCost = !!data?.withCost;

  const exportXlsx = async () => {
    setExporting('xlsx');
    try {
      const r = await fetch(`/api/inventory/closing-stock?${params({ format: 'xlsx' })}`, { cache: 'no-store' });
      if (!r.ok) { const j = await r.json().catch(() => ({})); throw new Error(j.error || 'The export failed.'); }
      const url = URL.createObjectURL(await r.blob());
      const a = document.createElement('a'); a.href = url; a.download = `Closing_Inventory_${f.asOf}.xlsx`; a.click(); setTimeout(() => URL.revokeObjectURL(url), 5000);
      toast({ title: 'Excel downloaded', variant: 'success' });
    } catch (e: any) { toast({ title: 'Export failed', description: e.message, variant: 'error' }); } finally { setExporting(''); }
  };
  /** The PDF is drawn from the data on screen, so its figures are the screen's figures. */
  const exportPdf = async () => {
    if (!data) return;
    setExporting('pdf');
    try {
      const q = (v: number) => formatQty(v);
      const depotName = data.options.depots.find((d: any) => d.id === f.depotId)?.name;
      await downloadReportPdf({
        title: 'Closing Inventory Report', subtitle: `As of end of ${dmy(data.asOf)} · period ${dmy(data.from)} – ${dmy(data.asOf)} · ${data.timezone}`, landscape: true, fontSize: 7,
        filters: [`Product: ${products.find((p) => p.id === f.productId)?.sku || 'All'}`, `Depot: ${depotName || 'All depots'}`, `Category: ${data.options.categories.find((c: any) => c.id === f.categoryId)?.name || 'All'}`, ...(f.q ? [`Search: ${f.q}`] : [])],
        filename: `Closing_Inventory_${data.asOf}`,
        kpis: [{ label: 'Products with stock', value: String(s.productsWithStock) }, { label: 'Units in stock', value: q(s.totalUnits) }, { label: 'Stock valuation', value: showCost ? valuation(s.valuation) : 'Restricted' }, { label: 'Depots', value: String(s.depots) }, { label: 'Negative items', value: String(s.negativeItems) }, { label: 'Unreconciled', value: String(s.unreconciledItems) }],
        sections: [
          {
            title: 'Product and depot closing stock',
            head: ['SKU', 'Product', 'Depot', 'Opening', 'Stock IN', 'Stock OUT', 'Closing', 'Avg unit cost', 'Closing value', 'Flags'], right: [3, 4, 5, 6, 7, 8],
            rows: data.rows.map((r: any) => [r.sku, r.name, r.depot, q(r.opening), q(r.stockIn), q(r.stockOut), q(r.closing), r.unitCost === null ? '—' : formatMoney(r.unitCost, r.currency), r.value === null ? '—' : formatMoney(r.value, r.currency), r.flags.map((x: string) => FLAG[x]?.label || x).join(', ')]),
            foot: ['TOTAL', '', '', q(s.totals.opening), q(s.totals.stockIn), q(s.totals.stockOut), q(s.totals.closing), '', showCost ? valuation(s.valuation) : '—', ''],
          },
          { title: 'Notes and data limitations', head: ['#', 'Note'], rows: data.limitations.map((n: string, i: number) => [i + 1, n]) },
        ],
      });
      toast({ title: 'PDF downloaded', variant: 'success' });
    } catch (e: any) { toast({ title: 'Export failed', description: e.message, variant: 'error' }); } finally { setExporting(''); }
  };

  const card = (key: Focus, el: React.ReactNode) => (
    <button type="button" onClick={() => setFocus(focus === key ? '' : key)} className={`text-left rounded-2xl ${focus === key && key ? 'ring-2 ring-brand-600' : ''}`} data-testid={`card-${key || 'none'}`}>{el}</button>
  );

  return (
    <div className="flex flex-col gap-6 pb-16">
      <PageHeader breadcrumbs={[{ label: 'Inventory', href: '/inventory' }, { label: 'Closing Stock Report' }]} title="Closing Stock Report"
        description="Stock on hand at the end of a chosen date, rebuilt from the stock ledger (not today's balances): opening, stock in, stock out and closing per product and depot, valued at the ERP's moving-average cost."
        actions={<div className="flex flex-wrap gap-2">
          <Link href="/inventory/ledger"><Button variant="outline">Stock Ledger</Button></Link>
          <Button variant="outline" loading={exporting === 'xlsx'} disabled={!data || !!exporting} onClick={exportXlsx} data-testid="closing-xlsx">Download Excel</Button>
          <Button variant="outline" loading={exporting === 'pdf'} disabled={!data || !!exporting} onClick={exportPdf} data-testid="closing-pdf">Download PDF</Button>
        </div>} />

      <Card className="p-4 space-y-3" data-testid="closing-filters">
        <div className="flex flex-wrap items-end gap-3">
          <label className="text-xs font-semibold text-ink-secondary">As-of date (end of day)<input aria-label="As-of date" type="date" className={`${sel} mt-1 block`} value={f.asOf} max={today()} onChange={(e) => e.target.value && set('asOf', e.target.value)} /></label>
          <label className="text-xs font-semibold text-ink-secondary">Period start (for opening / IN / OUT)<input aria-label="Period start" type="date" className={`${sel} mt-1 block`} value={f.from} max={f.asOf} onChange={(e) => set('from', e.target.value)} /></label>
          <div className="flex flex-wrap gap-1.5 pb-1">
            {[[monthEnd(1), 'End of last month'], [monthEnd(2), 'End of month before'], [today(), 'Today']].map(([v, l]) => (
              <button key={l} type="button" onClick={() => setF({ ...f, asOf: v, from: '' })} className={`rounded-full border px-3 py-1 text-xs ${f.asOf === v ? 'border-brand-600 bg-brand-50 font-semibold' : 'border-line'}`}>{l} ({dmy(v)})</button>
            ))}
          </div>
        </div>
        <div className="flex flex-wrap gap-2">
          <select aria-label="Product" className={`${sel} min-w-64`} value={f.productId} onChange={(e) => set('productId', e.target.value)}>
            <option value="">All products</option>
            {products.map((p) => <option key={p.id} value={p.id}>{p.sku} — {p.name}</option>)}
          </select>
          <select aria-label="Depot" className={sel} value={f.depotId} onChange={(e) => set('depotId', e.target.value)}>
            <option value="">All depots</option>
            {(data?.options.depots || []).map((d: any) => <option key={d.id} value={d.id}>{d.name}</option>)}
          </select>
          <select aria-label="Category" className={sel} value={f.categoryId} onChange={(e) => set('categoryId', e.target.value)}>
            <option value="">All categories</option>
            {(data?.options.categories || []).map((c: any) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </select>
          <input aria-label="Search SKU or product" placeholder="Search SKU or product name" className={`${sel} min-w-56`} value={f.q} onChange={(e) => set('q', e.target.value)} />
        </div>
        <p className="text-xs text-muted">Closing = Opening + Stock IN − Stock OUT. The period runs from the period start (default: first day of the as-of month) to the end of the as-of date. Movements after the as-of date are excluded.</p>
      </Card>

      {loading && !data ? <SkeletonKPIRow count={6} /> : s && (
        <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6" data-testid="closing-summary">
          {card('stock', <KPICard label="Products with stock" value={s.productsWithStock} icon={Boxes} helperText="Click to show only stocked lines" />)}
          {card('', <KPICard label="Total units in stock" value={formatQty(s.totalUnits)} icon={Layers} />)}
          {card('', <KPICard label="Total stock valuation" value={showCost ? <span className="text-base">{valuation(s.valuation)}</span> : 'Restricted'} icon={Wallet} helperText={showCost ? 'Per currency, never combined' : 'Needs cost permission'} />)}
          {card('', <KPICard label="Depots holding stock" value={s.depots} icon={Warehouse} />)}
          {card('negative', <KPICard label="Negative stock items" value={s.negativeItems} icon={AlertTriangle} tone={s.negativeItems ? 'danger' : 'neutral'} helperText="Click to filter" />)}
          {card('unreconciled', <KPICard label="Unreconciled items" value={s.unreconciledItems} icon={Scale} tone={s.unreconciledItems ? 'warning' : 'neutral'} helperText="Click to filter" />)}
        </div>
      )}

      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="inline-flex rounded-lg border border-line p-0.5 text-sm" role="tablist">
          {(['depot', 'product'] as const).map((v) => <button key={v} type="button" role="tab" aria-selected={view === v} onClick={() => setView(v)} className={`rounded-md px-3 py-1.5 ${view === v ? 'bg-ink text-white' : 'text-ink-secondary'}`}>{v === 'depot' ? 'Product × depot' : 'Product-wise (all depots)'}</button>)}
        </div>
        {focus && <button type="button" className="text-xs underline" onClick={() => setFocus('')}>Clear card filter ({focus})</button>}
      </div>

      {error ? <ErrorState description={error} action={<Button onClick={load}>Try again</Button>} /> : !data ? <SkeletonTable rows={8} cols={9} /> : rows.length === 0 ? (
        <EmptyState title="No stock lines" description={`Nothing was in stock or moved for these filters up to ${dmy(data.asOf)}.`} />
      ) : (
        <Card className={`overflow-x-auto p-0 ${loading ? 'opacity-60' : ''}`} data-testid="closing-table">
          <Table>
            <TableHeader sticky>
              <TableHead>SKU</TableHead><TableHead>Product</TableHead><TableHead>{view === 'depot' ? 'Depot' : 'Depots'}</TableHead>
              <TableHead align="right">Opening Qty</TableHead><TableHead align="right">Total Stock IN</TableHead><TableHead align="right">Total Stock OUT</TableHead><TableHead align="right">Closing Qty</TableHead>
              <TableHead align="right">Avg Unit Cost</TableHead><TableHead align="right">Closing Value</TableHead><TableHead>Status</TableHead>
            </TableHeader>
            <TableBody>
              {rows.map((r: any) => (
                <TableRow key={`${r.productId}-${r.depotId || 'all'}`} data-testid="closing-row">
                  <TableCell className="font-mono text-xs">{r.sku}</TableCell>
                  <TableCell className="text-xs">{r.name}<div className="text-muted">{r.category}</div></TableCell>
                  <TableCell className="text-xs">{view === 'depot' ? r.depot : r.depots}</TableCell>
                  <TableCell align="right" className="font-mono">{formatQty(r.opening)}</TableCell>
                  <TableCell align="right" className="font-mono text-success"><span title={view === 'depot' ? `Purchases ${r.breakdown.purchases} · Returns ${r.breakdown.returns} · Transfers in ${r.breakdown.transfersIn} · Adjustments ${r.breakdown.adjustmentsIn}` : 'Transfers between depots excluded'}>{formatQty(r.stockIn)}</span></TableCell>
                  <TableCell align="right" className="font-mono text-danger"><span title={view === 'depot' ? `Dispatches ${r.breakdown.dispatches} · Transfers out ${r.breakdown.transfersOut} · Adjustments ${r.breakdown.adjustmentsOut}` : 'Transfers between depots excluded'}>{formatQty(r.stockOut)}</span></TableCell>
                  <TableCell align="right" className={`font-mono font-semibold ${r.closing < 0 ? 'text-danger' : ''}`}>{formatQty(r.closing)} <span className="text-xs font-normal text-muted">{r.unit}</span></TableCell>
                  <TableCell align="right" className="font-mono text-xs">{r.unitCost === null ? '—' : formatMoney(r.unitCost, r.currency)}</TableCell>
                  <TableCell align="right" className="font-mono text-xs">{r.value === null ? '—' : formatMoney(r.value, r.currency)}</TableCell>
                  <TableCell className="text-xs">
                    <div className="flex flex-wrap gap-1">{r.flags.length === 0 ? <Badge tone="success">OK</Badge> : r.flags.map((x: string) => <Badge key={x} tone={FLAG[x]?.tone} title={FLAG[x]?.help}>{FLAG[x]?.label || x}</Badge>)}</div>
                    {view === 'depot' && r.unrecorded !== 0 && <div className="mt-1 text-warning">{formatQty(r.unrecorded)} not in ledger</div>}
                  </TableCell>
                </TableRow>
              ))}
              {!focus && (
                <TableRow className="bg-surface-muted font-semibold" data-testid="closing-total">
                  <TableCell colSpan={3}>Total ({rows.length} line{rows.length === 1 ? '' : 's'})</TableCell>
                  <TableCell align="right" className="font-mono">{formatQty(view === 'depot' ? s.totals.opening : rows.reduce((a: number, r: any) => a + r.opening, 0))}</TableCell>
                  <TableCell align="right" className="font-mono">{formatQty(view === 'depot' ? s.totals.stockIn : rows.reduce((a: number, r: any) => a + r.stockIn, 0))}</TableCell>
                  <TableCell align="right" className="font-mono">{formatQty(view === 'depot' ? s.totals.stockOut : rows.reduce((a: number, r: any) => a + r.stockOut, 0))}</TableCell>
                  <TableCell align="right" className="font-mono">{formatQty(s.totals.closing)}</TableCell>
                  <TableCell>{null}</TableCell>
                  <TableCell align="right" className="font-mono text-xs">{showCost ? valuation(s.valuation) : '—'}</TableCell>
                  <TableCell>{null}</TableCell>
                </TableRow>
              )}
            </TableBody>
          </Table>
        </Card>
      )}

      {data?.limitations?.length > 0 && (
        <Card className="p-4 text-xs space-y-1" data-testid="closing-limitations">
          <h3 className="text-xs font-bold uppercase tracking-wider text-muted">How this was calculated · data limitations</h3>
          <ul className="list-disc space-y-1 pl-4 text-ink-secondary">{data.limitations.map((n: string, i: number) => <li key={i}>{n}</li>)}</ul>
        </Card>
      )}
    </div>
  );
}

export default function ClosingStockPage() {
  return <Suspense fallback={<SkeletonTable rows={8} cols={9} />}><ClosingInner /></Suspense>;
}
