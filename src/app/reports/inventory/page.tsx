'use client';
import { fetchAllProducts } from '@/lib/fetch-all-products';
import { addQty } from '@/lib/quantity';

import React, { useState, useEffect } from 'react';
import { ExportMenu } from '@/components/exports/ExportMenu';
import Link from 'next/link';
import { Boxes, AlertTriangle, Download } from 'lucide-react';
import { formatMoney, sumByCurrency, formatByCurrency } from '@/lib/utils';
import { Product, Depot } from '@/types/erp';
import { PageHeader } from '@/components/ui/PageHeader';
import { Card } from '@/components/ui/Card';
import { Badge } from '@/components/ui/Badge';
import { Table, TableHeader, TableBody, TableRow, TableHead, TableCell } from '@/components/ui/Table';
import { EmptyState } from '@/components/ui/EmptyState';
import { Select, Input } from '@/components/ui/Input';
import { Button } from '@/components/ui/Button';
import { useToast } from '@/components/ui/Toast';
import { downloadReportPdf } from '@/lib/report-pdf';
import { SkeletonTable } from '@/components/ui/Skeleton';

export default function InventoryReportsPage() {
  const { toast } = useToast();
  const [allProducts, setAllProducts] = useState<Product[]>([]);
  const [depots, setDepots] = useState<Depot[]>([]);
  const [depotId, setDepotId] = useState('ALL');
  const [brand, setBrand] = useState('ALL');
  const [query, setQuery] = useState('');
  const [valuedOnly, setValuedOnly] = useState(true);
  // Each product's stock value is shown in the currency its cost was actually recorded in (see Product.currency).
  const money = (n: number | undefined | null, currency?: string) => formatMoney(n, currency || 'USD');
  const [loading, setLoading] = useState(true);
  const [exporting, setExporting] = useState(false);
  // Empty = live stock. Set = a reconstructed closing-stock snapshot for that day (see the closing-stock API).
  const [asOf, setAsOf] = useState('');
  const todayStr = new Date().toISOString().slice(0, 10);

  const loadDepots = async () => {
    const dres = await fetch('/api/depots').catch(() => null);
    setDepots(dres?.ok ? await dres.json() : []);
  };

  const loadData = async () => {
    setLoading(true);
    try {
      const data = await fetchAllProducts().catch(() => []);
      setAllProducts(Array.isArray(data) ? data : []);
    } catch {
      setAllProducts([]);
    } finally {
      setLoading(false);
    }
  };

  const loadClosingStock = async (date: string) => {
    setLoading(true);
    try {
      const res = await fetch(`/api/reports/inventory/closing-stock?date=${date}`, { cache: 'no-store' });
      const j = await res.json().catch(() => ({}));
      if (!res.ok) { toast({ title: 'Could not load closing stock', description: j.error || 'Please try again.', variant: 'error' }); setAllProducts([]); return; }
      setAllProducts(Array.isArray(j.products) ? j.products : []);
    } catch {
      toast({ title: 'Could not load closing stock', description: 'Network error.', variant: 'error' });
      setAllProducts([]);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadDepots();
  }, []);

  useEffect(() => {
    if (asOf) loadClosingStock(asOf);
    else loadData();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [asOf]);

  const brands = Array.from(new Set(allProducts.map((p) => p.brand).filter(Boolean))).sort();
  // With a depot selected, "stock" means the quantity held in that depot.
  const products = allProducts
    .filter((p) => brand === 'ALL' || p.brand === brand)
    .filter((p) => {
      const q = query.trim().toLowerCase();
      return !q || `${p.name} ${p.sku} ${p.brand}`.toLowerCase().includes(q);
    })
    .map((p) => (depotId === 'ALL' ? p : { ...p, totalStock: p.depotBreakdown?.[depotId] ?? 0 }));

  const lowStock = products.filter((p) => (p.totalStock || 0) <= (p.minStockLevel ?? 0));
  const outOfStock = products.filter((p) => (p.totalStock || 0) === 0);
  // "Overstocked" = holding more than 5x the minimum level, i.e. capital tied up
  // beyond what the reorder threshold implies. Computed from real stock data.
  const overstocked = products.filter(
    (p) => (p.minStockLevel ?? 0) > 0 && (p.totalStock || 0) > (p.minStockLevel ?? 0) * 5
  );

  // Stock is valued at purchase cost, and cost is kept in whichever currency the product was actually bought
  // in (see Product.currency) — totals are summed per currency, never mixed into one assumed-base number.
  const totalValueByCurrency = sumByCurrency(products, (p) => (p.totalStock || 0) * (p.purchasePrice || 0), (p) => p.currency);
  const retailValueByCurrency = sumByCurrency(products, (p) => (p.totalStock || 0) * (p.wholesalePrice || p.sellingPrice || 0), (p) => p.currency);
  const totalUnits = addQty(...products.map((p) => p.totalStock));
  const byBrand = Object.values(
    products.reduce<Record<string, { brand: string; skus: number; units: number; cost: number; retail: number; currency: string }>>((acc, p) => {
      // one row per brand AND currency: a brand with stock in AED and in USD gets two rows, never one mixed sum
      const cur = (p.currency || 'USD').toUpperCase();
      const k = `${p.brand || 'Unbranded'}|${cur}`;
      (acc[k] ||= { brand: p.brand || 'Unbranded', skus: 0, units: 0, cost: 0, retail: 0, currency: cur });
      acc[k].skus += 1;
      acc[k].units = addQty(acc[k].units, p.totalStock);
      acc[k].cost += (p.totalStock || 0) * (p.purchasePrice || 0);
      acc[k].retail += (p.totalStock || 0) * (p.wholesalePrice || p.sellingPrice || 0);
      return acc;
    }, {})
  ).sort((a, b) => b.cost - a.cost);
  const depotLabel = depotId === 'ALL' ? 'All depots' : depots.find((d) => d.id === depotId)?.name || depotId;
  const lineTotal = (p: Product) => (p.totalStock || 0) * (p.purchasePrice || 0);
  // The valuation list: one row per SKU. With the toggle on, items whose stock value is 0 (no stock or no cost) are left out.
  const valuation = [...products]
    .filter((p) => !valuedOnly || lineTotal(p) !== 0)
    .sort((a, b) => (a.brand || '').localeCompare(b.brand || '') || a.sku.localeCompare(b.sku));
  const valuationUnits = addQty(...valuation.map((p) => p.totalStock));
  const valuationTotalByCurrency = sumByCurrency(valuation, lineTotal, (p) => p.currency);
  const statusOf = (p: Product) => ((p.totalStock || 0) === 0 ? 'Out of stock' : (p.totalStock || 0) <= (p.minStockLevel ?? 0) ? 'Low' : 'OK');

  const exportPdf = async () => {
    setExporting(true);
    try {
      const stockRow = (p: Product) => [p.sku, p.name, p.brand, p.totalStock ?? 0, p.minStockLevel ?? 0, money(p.purchasePrice, p.currency), money((p.totalStock || 0) * (p.purchasePrice || 0), p.currency)];
      await downloadReportPdf({
        title: asOf ? `Closing Stock as of ${asOf}` : 'Inventory Report',
        subtitle: asOf
          ? 'Stock on hand at the end of this day, reconstructed from the stock ledger. Valued at the product\'s current purchase cost.'
          : 'Stock valuation at purchase cost, reorder alerts and capital tied up in slow-moving stock.',
        filters: [`Depot: ${depotLabel}`, `Brand: ${brand === 'ALL' ? 'All brands' : brand}`, ...(query ? [`Search: "${query}"`] : [])],
        kpis: [
          { label: 'Stock value (cost)', value: formatByCurrency(totalValueByCurrency) },
          { label: 'Stock value (wholesale)', value: formatByCurrency(retailValueByCurrency) },
          { label: 'Units on hand', value: String(totalUnits) },
          { label: 'Tracked SKUs', value: String(products.length) },
          ...(asOf ? [] : [
            { label: 'Low stock', value: String(lowStock.length) },
            { label: 'Out of stock', value: String(outOfStock.length) },
          ]),
        ],
        sections: [
          {
            title: asOf ? `Closing stock - ${asOf}` : 'Stock valuation',
            note: `Cost = product purchase cost. One row per SKU.${valuedOnly ? ' Items with a stock value of 0 are not listed.' : ''}`,
            head: ['SKU', 'Brand', 'Product description', 'Qty', 'Cost', 'Line total'],
            rows: valuation.map((p) => [p.sku, p.brand, p.name, p.totalStock ?? 0, money(p.purchasePrice, p.currency), money(lineTotal(p), p.currency)]),
            right: [3, 4, 5],
            foot: ['Sum total', '', '', valuationUnits, '', formatByCurrency(valuationTotalByCurrency)],
          },
          { title: 'Valuation by brand', head: ['Brand', 'SKUs', 'Units', 'Cost value', 'Wholesale value'], rows: byBrand.map((b) => [b.brand, b.skus, b.units, money(b.cost, b.currency), money(b.retail, b.currency)]), right: [1, 2, 3, 4], foot: ['Total', products.length, totalUnits, formatByCurrency(totalValueByCurrency), formatByCurrency(retailValueByCurrency)] },
          ...(asOf ? [] : [
            { title: 'Reorder alerts', note: 'On hand at or below the minimum level.', head: ['SKU', 'Product', 'Brand', 'On hand', 'Minimum', 'Unit cost', 'Value'], rows: lowStock.map(stockRow), right: [3, 4, 5, 6] },
            { title: 'Overstocked', note: 'More than 5× the minimum level.', head: ['SKU', 'Product', 'Brand', 'On hand', 'Minimum', 'Unit cost', 'Capital held'], rows: overstocked.map(stockRow), right: [3, 4, 5, 6] },
          ]),
        ],
        landscape: true,
        filename: asOf ? `closing-stock-${asOf}.pdf` : `inventory-report-${new Date().toISOString().slice(0, 10)}.pdf`,
      });
    } catch (e) {
      console.error('PDF export failed', e);
      toast({ title: 'Could not create the PDF', description: 'Please try again.', variant: 'error' });
    } finally {
      setExporting(false);
    }
  };

  return (
    <div className="flex flex-col gap-6 pb-16">
      <PageHeader
        title="Inventory Reports"
        description={asOf ? `Closing stock as of ${asOf} — reconstructed from the stock ledger.` : 'Stock valuation, reorder alerts, and capital tied up in slow-moving stock.'}
        actions={
          <>
            <ExportMenu
              label="Excel / CSV"
              disabled={loading}
              urlFor={(format) => {
                if (asOf) return `/api/reports/inventory/closing-stock/export?${new URLSearchParams({ format, date: asOf }).toString()}`;
                // The same filters as the report on screen.
                const p = new URLSearchParams({ format });
                if (depotId !== 'ALL') p.set('depotId', depotId);
                if (brand !== 'ALL') p.set('brand', brand);
                if (query.trim()) p.set('q', query.trim());
                if (valuedOnly) p.set('valuedOnly', '1');
                return `/api/inventory/export?${p.toString()}`;
              }}
            />
            <Button iconLeft={<Download className="h-4 w-4" />} onClick={exportPdf} loading={exporting} disabled={loading || products.length === 0}>
              Download PDF
            </Button>
          </>
        }
      />

      <Card className="p-4">
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-4">
          <Input
            id="inv-asof" label="Closing stock as of" type="date" max={todayStr} value={asOf}
            onChange={(e) => setAsOf(e.target.value)}
            hint={asOf ? undefined : 'Leave blank for live stock'}
          />
          <Select label="Depot" options={[{ label: 'All depots', value: 'ALL' }, ...depots.map((d) => ({ label: d.name, value: d.id }))]} value={depotId} onChange={(e) => setDepotId(e.target.value)} />
          <Select label="Brand" options={[{ label: 'All brands', value: 'ALL' }, ...brands.map((b) => ({ label: b, value: b }))]} value={brand} onChange={(e) => setBrand(e.target.value)} />
          <Input id="inv-search" label="Search" placeholder="Name, SKU or brand" value={query} onChange={(e) => setQuery(e.target.value)} />
        </div>
        {asOf && (
          <div className="mt-3 flex items-center justify-between gap-2 rounded-lg border border-line-soft bg-surface-muted px-3 py-2 text-xs text-ink-secondary">
            <span>Showing closing stock as of <strong className="text-ink">{asOf}</strong> (end of day), not live stock. Reorder alerts and overstocked lists only apply to today's stock, so they are hidden in this view.</span>
            <Button size="sm" variant="outline" onClick={() => setAsOf('')}>View live stock</Button>
          </div>
        )}
        <label className="mt-3 flex min-h-[44px] cursor-pointer items-center gap-3 text-sm text-ink md:min-h-0">
          <input type="checkbox" className="h-5 w-5 accent-[var(--primary)]" checked={valuedOnly} onChange={(e) => setValuedOnly(e.target.checked)} />
          <span>Only items with a stock value (hide items with zero stock or zero cost) <span className="text-muted">— applies to the valuation list and the PDF</span></span>
        </label>
      </Card>

      <div className={`grid grid-cols-2 lg:grid-cols-3 ${asOf ? 'xl:grid-cols-4' : 'xl:grid-cols-6'} border border-line rounded-2xl divide-x divide-y xl:divide-y-0 divide-line bg-surface overflow-hidden`}>
        <div className="p-4">
          <div className="text-xs uppercase tracking-wider text-muted">Stock Value</div>
          <div className="text-xl sm:text-2xl font-semibold text-ink mt-1.5 break-words">{formatByCurrency(totalValueByCurrency)}</div>
        </div>
        <div className="p-4">
          <div className="text-xs uppercase tracking-wider text-muted">Wholesale Value</div>
          <div className="text-xl sm:text-2xl font-semibold text-ink mt-1.5 break-words">{formatByCurrency(retailValueByCurrency)}</div>
        </div>
        <div className="p-4">
          <div className="text-xs uppercase tracking-wider text-muted">Units On Hand</div>
          <div className="text-2xl font-semibold text-ink mt-1.5">{totalUnits}</div>
        </div>
        <div className="p-4">
          <div className="text-xs uppercase tracking-wider text-muted">Tracked SKUs</div>
          <div className="text-2xl font-semibold text-ink mt-1.5">{products.length}</div>
        </div>
        {!asOf && (
          <>
            <div className="p-4">
              <div className="text-xs uppercase tracking-wider text-muted">Low Stock</div>
              <div className={`text-2xl font-semibold mt-1.5 ${lowStock.length > 0 ? 'text-warning' : 'text-ink'}`}>
                {lowStock.length}
              </div>
            </div>
            <div className="p-4">
              <div className="text-xs uppercase tracking-wider text-muted">Out of Stock</div>
              <div className={`text-2xl font-semibold mt-1.5 ${outOfStock.length > 0 ? 'text-danger' : 'text-ink'}`}>
                {outOfStock.length}
              </div>
            </div>
          </>
        )}
      </div>

      {loading ? (
        <SkeletonTable rows={6} cols={5} />
      ) : products.length === 0 ? (
        <EmptyState
          icon={Boxes}
          title={allProducts.length === 0 ? "No inventory to report on" : "No products match these filters"}
          description="Add products and record stock to see valuation and reorder analysis here."
          action={<Link href="/products" className="text-sm font-medium text-primary hover:underline">Go to Product Catalog</Link>}
        />
      ) : (
        <>
          <section>
            <h2 className="text-xl font-semibold tracking-tight text-ink mb-1">{asOf ? `Closing Stock — ${asOf}` : 'Stock Valuation'}</h2>
            <p className="mb-3 text-xs text-muted">
              {asOf ? `Stock on hand at the end of ${asOf}, reconstructed from the stock ledger. ` : ''}
              One row per SKU, valued at the product&apos;s {asOf ? 'current ' : ''}purchase cost.{valuedOnly ? ' Items with a stock value of 0 are hidden.' : ''}
            </p>
            <Table>
              <TableHeader>
                <TableHead>SKU</TableHead>
                <TableHead>Brand</TableHead>
                <TableHead>Product Description</TableHead>
                <TableHead align="right">Qty</TableHead>
                <TableHead align="right">Cost</TableHead>
                <TableHead align="right">Line Total</TableHead>
              </TableHeader>
              <TableBody>
                {valuation.length === 0 && (
                  <TableRow><TableCell colSpan={6} className="text-center text-muted">No items with a stock value for these filters.</TableCell></TableRow>
                )}
                {valuation.map((p) => (
                  <TableRow key={p.id}>
                    <TableCell className="font-mono text-xs">{p.sku}</TableCell>
                    <TableCell className="text-muted">{p.brand}</TableCell>
                    <TableCell>
                      <Link href={`/products/${p.id}`} className="font-semibold text-ink hover:underline">{p.name}</Link>
                    </TableCell>
                    <TableCell align="right" className="font-mono">{p.totalStock ?? 0}</TableCell>
                    <TableCell align="right" className="font-mono text-muted">{money(p.purchasePrice, p.currency)}</TableCell>
                    <TableCell align="right" className="font-mono font-semibold">{money(lineTotal(p), p.currency)}</TableCell>
                  </TableRow>
                ))}
                {valuation.length > 0 && (
                  <TableRow className="bg-surface font-semibold">
                    <TableCell className="font-semibold">Sum total</TableCell>
                    <TableCell>{null}</TableCell>
                    <TableCell>{null}</TableCell>
                    <TableCell align="right" className="font-mono font-semibold">{valuationUnits}</TableCell>
                    <TableCell>{null}</TableCell>
                    <TableCell align="right" className="font-mono font-bold text-primary">{formatByCurrency(valuationTotalByCurrency)}</TableCell>
                  </TableRow>
                )}
              </TableBody>
            </Table>
          </section>

          <section>
            <h2 className="text-xl font-semibold tracking-tight text-ink mb-3">Valuation by Brand</h2>
            <Table>
              <TableHeader>
                <TableHead>Brand</TableHead>
                <TableHead align="right">SKUs</TableHead>
                <TableHead align="right">Units</TableHead>
                <TableHead align="right">Cost Value</TableHead>
                <TableHead align="right">Wholesale Value</TableHead>
              </TableHeader>
              <TableBody>
                {byBrand.map((b) => (
                  <TableRow key={`${b.brand}|${b.currency}`}>
                    <TableCell className="font-semibold">{b.brand}</TableCell>
                    <TableCell align="right" className="font-mono text-muted">{b.skus}</TableCell>
                    <TableCell align="right" className="font-mono">{b.units}</TableCell>
                    <TableCell align="right" className="font-mono font-semibold">{money(b.cost, b.currency)}</TableCell>
                    <TableCell align="right" className="font-mono text-muted">{money(b.retail, b.currency)}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </section>

          {!asOf && (
          <section>
            <div className="flex items-center gap-2 mb-3">
              <AlertTriangle className="h-4 w-4 text-warning" />
              <h2 className="text-xl font-semibold tracking-tight text-ink">Reorder Alerts</h2>
            </div>
            {lowStock.length === 0 ? (
              <Card className="p-5">
                <p className="text-sm text-muted">
                  Every product is above its minimum stock level. Nothing needs reordering right now.
                </p>
              </Card>
            ) : (
              <>
              <Card className="hidden md:block overflow-hidden p-0 border-0 rounded-none bg-transparent">
                <Table>
                  <TableHeader>
                    <TableHead>Product</TableHead>
                    <TableHead>Brand</TableHead>
                    <TableHead align="right">On Hand</TableHead>
                    <TableHead align="right">Minimum</TableHead>
                    <TableHead align="right">Status</TableHead>
                  </TableHeader>
                  <TableBody>
                    {lowStock.map((p) => (
                      <TableRow key={p.id}>
                        <TableCell>
                          <Link href={`/products/${p.id}`} className="font-semibold text-ink hover:underline">
                            {p.name}
                          </Link>
                          <div className="text-xs text-muted font-mono mt-0.5">{p.sku}</div>
                        </TableCell>
                        <TableCell className="text-muted">{p.brand}</TableCell>
                        <TableCell align="right" className="font-mono font-semibold">{p.totalStock ?? 0}</TableCell>
                        <TableCell align="right" className="font-mono text-muted">{p.minStockLevel ?? 0}</TableCell>
                        <TableCell align="right">
                          <Badge tone={(p.totalStock || 0) === 0 ? 'danger' : 'warning'}>
                            {(p.totalStock || 0) === 0 ? 'Out of stock' : 'Reorder'}
                          </Badge>
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </Card>

              <div className="md:hidden space-y-3">
                {lowStock.map((p) => (
                  <Card key={p.id} className="p-4 space-y-2">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <Link href={`/products/${p.id}`} className="font-semibold text-ink hover:underline text-sm">
                          {p.name}
                        </Link>
                        <div className="text-xs text-muted font-mono mt-0.5">{p.sku} · {p.brand}</div>
                      </div>
                      <Badge tone={(p.totalStock || 0) === 0 ? 'danger' : 'warning'} className="shrink-0">
                        {(p.totalStock || 0) === 0 ? 'Out of stock' : 'Reorder'}
                      </Badge>
                    </div>
                    <div className="flex items-center justify-between text-xs pt-1.5 border-t border-line-soft">
                      <span className="text-muted">On Hand: <span className="font-mono font-semibold text-ink">{p.totalStock ?? 0}</span></span>
                      <span className="text-muted">Minimum: <span className="font-mono text-ink-secondary">{p.minStockLevel ?? 0}</span></span>
                    </div>
                  </Card>
                ))}
              </div>
              </>
            )}
          </section>

          <section>
            <h2 className="text-xl font-semibold tracking-tight text-ink mb-1">Overstocked</h2>
            <p className="text-sm text-muted mb-3">
              Holding more than 5&times; the reorder threshold — capital that may be better deployed elsewhere.
            </p>
            {overstocked.length === 0 ? (
              <Card className="p-5">
                <p className="text-sm text-muted">No products are significantly overstocked.</p>
              </Card>
            ) : (
              <>
              <Card className="hidden md:block overflow-hidden p-0 border-0 rounded-none bg-transparent">
                <Table>
                  <TableHeader>
                    <TableHead>Product</TableHead>
                    <TableHead>Brand</TableHead>
                    <TableHead align="right">On Hand</TableHead>
                    <TableHead align="right">Minimum</TableHead>
                    <TableHead align="right">Capital Held</TableHead>
                  </TableHeader>
                  <TableBody>
                    {overstocked.map((p) => (
                      <TableRow key={p.id}>
                        <TableCell>
                          <Link href={`/products/${p.id}`} className="font-semibold text-ink hover:underline">
                            {p.name}
                          </Link>
                          <div className="text-xs text-muted font-mono mt-0.5">{p.sku}</div>
                        </TableCell>
                        <TableCell className="text-muted">{p.brand}</TableCell>
                        <TableCell align="right" className="font-mono font-semibold">{p.totalStock ?? 0}</TableCell>
                        <TableCell align="right" className="font-mono text-muted">{p.minStockLevel ?? 0}</TableCell>
                        <TableCell align="right" className="font-mono">
                          {money((p.totalStock || 0) * (p.purchasePrice || 0), p.currency)}
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </Card>

              <div className="md:hidden space-y-3">
                {overstocked.map((p) => (
                  <Card key={p.id} className="p-4 space-y-2">
                    <Link href={`/products/${p.id}`} className="font-semibold text-ink hover:underline text-sm">
                      {p.name}
                    </Link>
                    <div className="text-xs text-muted font-mono">{p.sku} · {p.brand}</div>
                    <div className="flex items-center justify-between text-xs pt-1.5 border-t border-line-soft">
                      <span className="text-muted">On Hand: <span className="font-mono font-semibold text-ink">{p.totalStock ?? 0}</span></span>
                      <span className="text-muted">Min: <span className="font-mono text-ink-secondary">{p.minStockLevel ?? 0}</span></span>
                    </div>
                    <div className="flex items-center justify-between text-xs">
                      <span className="text-muted">Capital Held</span>
                      <span className="font-mono font-semibold text-ink">
                        {money((p.totalStock || 0) * (p.purchasePrice || 0), p.currency)}
                      </span>
                    </div>
                  </Card>
                ))}
              </div>
              </>
            )}
          </section>
          )}
        </>
      )}
    </div>
  );
}
