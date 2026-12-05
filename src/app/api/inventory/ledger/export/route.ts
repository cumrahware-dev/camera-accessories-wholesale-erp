import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { depotIdFilter, guardApi } from '@/lib/api-auth';
import { LEDGER_EXPORT_MAX, ledgerExport } from '@/lib/inventory/ledger';
import { dayEndExclusive, dayStart, isYmd, todayYmd, ymdToDmy } from '@/lib/reports/day-bounds';
import { TYPE_LABEL, ledgerXlsx } from '@/lib/reports/inventory-xlsx';

export const dynamic = 'force-dynamic';
const TYPES = ['STOCK_IN', 'STOCK_TRANSFER', 'STOCK_ADJUSTMENT', 'SALE_DISPATCH', 'RETURN'];

/**
 * Stock Ledger download with the filters of the ledger page (productId, depotId, type, from, to, q).
 * ?format=xlsx returns the Excel file; otherwise JSON (all rows + totals), which the page turns into the PDF so the PDF
 * shows exactly what was fetched.
 */
export async function GET(req: NextRequest) {
  const auth = await guardApi(req, 'inventory.read');
  if (!auth.ok) return auth.response;
  const sp = req.nextUrl.searchParams;
  const depotId = depotIdFilter(auth.user) || sp.get('depotId') || null;
  const from = sp.get('from'), to = sp.get('to');
  if ((from && !isYmd(from)) || (to && !isYmd(to))) return NextResponse.json({ error: 'Dates must be YYYY-MM-DD.' }, { status: 400 });
  if (from && to && from > to) return NextResponse.json({ error: 'The start date is after the end date.' }, { status: 400 });
  const type = TYPES.includes(String(sp.get('type'))) ? String(sp.get('type')) : undefined;
  const productId = sp.get('productId') || undefined, q = sp.get('q')?.trim() || undefined;
  try {
    const data = await ledgerExport({ productId, depotId, type, q, from: from ? dayStart(from) : undefined, to: to ? dayEndExclusive(to) : undefined });
    if (data.tooMany) return NextResponse.json({ error: `${data.total} movements match. Narrow the filters (up to ${LEDGER_EXPORT_MAX} per download).` }, { status: 413 });
    const [product, depot] = await Promise.all([
      productId ? prisma.product.findUnique({ where: { id: productId }, select: { sku: true, name: true } }) : null,
      depotId ? prisma.depot.findUnique({ where: { id: depotId }, select: { name: true } }) : null,
    ]);
    const period = `${from ? ymdToDmy(from) : 'first movement'} – ${to ? ymdToDmy(to) : `${ymdToDmy(todayYmd())} (today)`}`;
    const filters = [
      `Product: ${product ? `${product.sku} – ${product.name}` : 'All products'}`,
      `Depot: ${depot?.name || 'All depots'}`,
      `Movement type: ${type ? TYPE_LABEL[type] : 'All movement types'}`,
      ...(q ? [`Reference / SKU contains: "${q}"`] : []),
    ];
    if (sp.get('format') === 'xlsx') {
      const buf = await ledgerXlsx(data, { period, filters, withCost: true });
      const name = `Stock_Ledger_${from || 'start'}_to_${to || todayYmd()}.xlsx`;
      return new NextResponse(new Uint8Array(buf), { headers: { 'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'Content-Disposition': `attachment; filename="${name}"`, 'Content-Length': String(buf.length), 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff' } });
    }
    return NextResponse.json({ ...data, period, filters }, { headers: { 'Cache-Control': 'no-store' } });
  } catch (e: any) {
    console.error('[ledger export]', e?.message);
    return NextResponse.json({ error: 'The stock ledger export could not be generated.' }, { status: 500 });
  }
}
