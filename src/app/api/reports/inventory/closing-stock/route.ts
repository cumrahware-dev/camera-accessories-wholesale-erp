import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { guardApi, sanitizeProductForRole, depotIdFilter } from '@/lib/api-auth';
import { closingStockAsOf } from '@/lib/inventory/ledger';
import { addQty } from '@/lib/quantity';

export const dynamic = 'force-dynamic';

/**
 * Closing stock on a past date, in the same shape the live /api/products list uses (Product[] with totalStock /
 * depotBreakdown), so the Inventory Reports page and its exports can reuse the same rendering code for a historical
 * snapshot as for today's live stock. ?date=YYYY-MM-DD (required). See lib/inventory/ledger.ts for how it is derived.
 */
export async function GET(req: NextRequest) {
  const auth = await guardApi(req, 'reports.inventory');
  if (!auth.ok) return auth.response;

  const dateStr = req.nextUrl.searchParams.get('date')?.trim() || '';
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) return NextResponse.json({ error: 'date must be YYYY-MM-DD.' }, { status: 400 });
  const day = new Date(`${dateStr}T00:00:00.000Z`);
  if (isNaN(day.getTime())) return NextResponse.json({ error: 'date is not a valid date.' }, { status: 400 });
  if (day.getTime() > Date.now()) return NextResponse.json({ error: 'date cannot be in the future.' }, { status: 400 });

  try {
    const depotFilter = depotIdFilter(auth.user);
    const [products, closingOf] = await Promise.all([
      prisma.product.findMany({
        select: {
          id: true, sku: true, name: true, brand: true, model: true, categoryId: true, categoryName: true, subcategory: true,
          description: true, barcode: true, trackSerial: true, unit: true, purchasePrice: true, sellingPrice: true, wholesalePrice: true,
          currency: true, taxRate: true, useDefaultTax: true, minStockLevel: true, status: true, createdAt: true, updatedAt: true,
          category: { select: { name: true } },
        },
        orderBy: { createdAt: 'desc' },
      }),
      closingStockAsOf(day),
    ]);

    const products_ = products.map((product) => {
      const fullBreakdown = closingOf(product.id);
      const depotBreakdown = depotFilter ? { [depotFilter]: fullBreakdown[depotFilter] ?? 0 } : fullBreakdown;
      const totalStock = addQty(...Object.values(depotBreakdown));
      return sanitizeProductForRole({
        id: product.id, sku: product.sku, name: product.name, brand: product.brand, model: product.model || '',
        categoryId: product.categoryId, categoryName: product.category?.name || product.categoryName || 'General Optics',
        subcategory: product.subcategory || '', description: product.description || '', imageUrl: '/placeholder-product.svg',
        barcode: product.barcode, trackSerial: product.trackSerial, unit: product.unit, purchasePrice: product.purchasePrice,
        sellingPrice: product.sellingPrice, wholesalePrice: product.wholesalePrice, currency: product.currency, taxRate: product.taxRate,
        useDefaultTax: product.useDefaultTax, minStockLevel: product.minStockLevel, status: product.status as 'ACTIVE' | 'ARCHIVED',
        totalStock, depotBreakdown, createdAt: product.createdAt.toISOString(), updatedAt: product.updatedAt.toISOString(),
      }, auth.user.role);
    });

    return NextResponse.json({ asOf: dateStr, products: products_ }, { headers: { 'Cache-Control': 'no-store' } });
  } catch (e: any) {
    console.error('[closing stock] failed:', e?.message);
    return NextResponse.json({ error: 'The closing stock report could not be generated. Please try again.' }, { status: 500 });
  }
}
