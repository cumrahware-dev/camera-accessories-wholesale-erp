import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { guardApi, depotIdFilter } from '@/lib/api-auth';
import { canViewCosts } from '@/lib/rbac';
import { closingStockAsOf } from '@/lib/inventory/ledger';
import { fileResponse, parseFormat, type Cell } from '@/lib/exports/files';
import { writeAudit } from '@/lib/audit';
import { qtyNum } from '@/lib/quantity';

export const dynamic = 'force-dynamic';

const r2 = (n: number) => Math.round(n * 100) / 100;

/**
 * Closing stock on a past date (XLSX / CSV), one row per product per depot - the historical counterpart to
 * /api/inventory/export. ?date=YYYY-MM-DD (required). See lib/inventory/ledger.ts for how the quantity is derived.
 */
export async function GET(req: NextRequest) {
  const auth = await guardApi(req, 'reports.inventory');
  if (!auth.ok) return auth.response;
  const sp = req.nextUrl.searchParams;
  const format = parseFormat(sp.get('format'));
  if (!format) return NextResponse.json({ error: 'format must be xlsx or csv.' }, { status: 400 });

  const dateStr = sp.get('date')?.trim() || '';
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) return NextResponse.json({ error: 'date must be YYYY-MM-DD.' }, { status: 400 });
  const day = new Date(`${dateStr}T00:00:00.000Z`);
  if (isNaN(day.getTime()) || day.getTime() > Date.now()) return NextResponse.json({ error: 'date is not a valid past date.' }, { status: 400 });

  try {
    const scoped = depotIdFilter(auth.user);
    const [products, depots, closingOf] = await Promise.all([
      prisma.product.findMany({ select: { id: true, sku: true, name: true, brand: true, categoryName: true, purchasePrice: true, currency: true } }),
      prisma.depot.findMany({ where: scoped ? { id: scoped } : undefined, select: { id: true, name: true } }),
      closingStockAsOf(day),
    ]);
    const showCost = canViewCosts(auth.user.role);

    type Row = { sku: string; name: string; brand: string; category: string; depot: string; qty: number; cost: number; value: number; currency: string };
    const rows: Row[] = [];
    for (const p of products) {
      const breakdown = closingOf(p.id);
      for (const d of depots) {
        const qty = qtyNum(breakdown[d.id] ?? 0);
        if (qty === 0) continue; // a historical snapshot only lists what was actually on hand that day
        rows.push({ sku: p.sku, name: p.name, brand: p.brand, category: p.categoryName || '', depot: d.name, qty, cost: p.purchasePrice, value: r2(qty * p.purchasePrice), currency: (p.currency || 'USD').toUpperCase() });
      }
    }
    rows.sort((a, b) => a.brand.localeCompare(b.brand) || a.sku.localeCompare(b.sku) || a.depot.localeCompare(b.depot));

    const head = ['SKU', 'Product', 'Brand', 'Category', 'Depot', 'Quantity', ...(showCost ? ['Unit Cost', 'Currency', 'Value'] : [])];
    const cells: Cell[][] = rows.map((r) => [r.sku, r.name, r.brand, r.category, r.depot, r.qty, ...(showCost ? [r.cost, r.currency, r.value] : [])]);
    const valueByCurrency = new Map<string, number>();
    for (const r of rows) valueByCurrency.set(r.currency, (valueByCurrency.get(r.currency) || 0) + r.value);
    const totalQty = rows.reduce((s, r) => s + r.qty, 0);
    const foot: Cell[] = ['Sum total', '', '', '', '', totalQty, ...(showCost ? ['', '', Array.from(valueByCurrency, ([c, v]) => `${c} ${r2(v).toLocaleString()}`).join(' + ') || 0] : [])];

    const depotLabel = scoped ? depots[0]?.name || scoped : 'All depots';
    const note = [
      `Closing stock as of ${dateStr} (end of day) - Depot: ${depotLabel}`,
      'Reconstructed from the stock ledger: today\'s live balance minus every recorded movement dated after this day. Rows with zero quantity on this day are not listed.',
      ...(showCost ? ['Unit cost = the product\'s current purchase cost; historical cost on this date is not tracked separately.'] : []),
    ];

    await writeAudit({ id: auth.user.id, name: auth.user.name, role: auth.user.role }, {
      action: 'DATA_EXPORT', entityType: 'Inventory', entityId: 'closing-stock', entityLabel: `Closing stock as of ${dateStr}`,
      description: `Closing stock report exported (${format.toUpperCase()}, ${rows.length} rows, as of ${dateStr})`,
      metadata: { format, rows: rows.length, date: dateStr, depotId: scoped || null },
    });
    return fileResponse(format, `Closing_Stock_${dateStr}`, [{ name: 'Closing stock', head, rows: cells, foot, note }]);
  } catch (e: any) {
    console.error('[closing stock export] failed:', e?.message);
    return NextResponse.json({ error: 'The closing stock report could not be exported. Please try again.' }, { status: 500 });
  }
}
