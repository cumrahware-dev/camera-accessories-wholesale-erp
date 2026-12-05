import { NextRequest, NextResponse } from 'next/server';
import { depotIdFilter, guardApi } from '@/lib/api-auth';
import { hasPermission } from '@/lib/rbac';
import { ReportInputError, closingStock } from '@/lib/inventory/closing-stock';
import { closingXlsx } from '@/lib/reports/inventory-xlsx';
import { prisma } from '@/lib/prisma';

export const dynamic = 'force-dynamic';

/**
 * Closing Inventory as of a date (?asOf=YYYY-MM-DD, optional from, productId, depotId, categoryId, q), rebuilt from the
 * stock ledger. Quantities need inventory.read; unit cost and valuation also need products.view_cost.
 * ?format=xlsx returns the Excel workbook built from the same result the screen shows.
 */
export async function GET(req: NextRequest) {
  const auth = await guardApi(req, 'inventory.read');
  if (!auth.ok) return auth.response;
  const sp = req.nextUrl.searchParams;
  const depotId = depotIdFilter(auth.user) || sp.get('depotId') || null;
  const withCost = hasPermission(auth.user.role, 'products.view_cost');
  try {
    const rep = await closingStock({ asOf: String(sp.get('asOf') || ''), from: sp.get('from') || undefined, productId: sp.get('productId') || undefined, depotId, categoryId: sp.get('categoryId') || undefined, q: sp.get('q')?.trim() || undefined, withCost });
    if (depotIdFilter(auth.user)) rep.options.depots = rep.options.depots.filter((d) => d.id === depotId);
    if (sp.get('format') === 'xlsx') {
      const p = rep.filters.productId ? await prisma.product.findUnique({ where: { id: rep.filters.productId }, select: { sku: true } }) : null;
      const lines = [
        `Product: ${p?.sku || 'All products'}`,
        `Depot: ${rep.options.depots.find((d) => d.id === depotId)?.name || 'All depots'}`,
        `Category: ${rep.options.categories.find((c) => c.id === rep.filters.categoryId)?.name || 'All categories'}`,
        ...(rep.filters.q ? [`Search: "${rep.filters.q}"`] : []),
      ];
      const buf = await closingXlsx(rep, lines);
      return new NextResponse(new Uint8Array(buf), { headers: { 'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'Content-Disposition': `attachment; filename="Closing_Inventory_${rep.asOf}.xlsx"`, 'Content-Length': String(buf.length), 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff' } });
    }
    return NextResponse.json(rep, { headers: { 'Cache-Control': 'no-store' } });
  } catch (e: any) {
    if (e instanceof ReportInputError) return NextResponse.json({ error: e.message }, { status: 400 });
    console.error('[closing stock]', e?.message);
    return NextResponse.json({ error: 'The closing stock report could not be generated.' }, { status: 500 });
  }
}
