import 'server-only';
import { prisma } from '@/lib/prisma';
import { addQty, qtyNum, subQty } from '@/lib/quantity';
import { effectOn } from '@/lib/inventory/ledger';
import { REPORT_TIMEZONE, dayEndExclusive, dayStart, isYmd } from '@/lib/reports/day-bounds';

/**
 * Closing Inventory as of a date, reconstructed ONLY from the stock ledger (StockTransaction) - never from today's
 * balances. Uses the same per-depot movement rules as the Stock Ledger page (`effectOn`), so the two cannot disagree:
 *   STOCK_IN / RETURN   into the receiving depot
 *   SALE_DISPATCH       out of the dispatching depot
 *   STOCK_TRANSFER      out of the source AND into the destination (company-wide effect 0, never counted twice)
 *   STOCK_ADJUSTMENT    into / out of its depot
 * Drafts and unposted documents never write ledger rows (stock moves only on posting / dispatch / approval), and a
 * cancelled invoice's dispatch is offset by its own RETURN row, so both are included and net to zero.
 *
 * Valuation follows the ERP's own method, the moving-average unit cost per product (Product.purchasePrice):
 *  - every non-purchase ledger row stamps the moving average that was in force when it was written, so it is a true
 *    historical snapshot of the cost;
 *  - a purchase (STOCK_IN) row carries the landed unit cost of that purchase; the average after it is recomputed with
 *    the same formula postPurchaseInvoice uses: (qtyBefore x avg + qty x cost) / (qtyBefore + qty).
 * The replayed current average is compared with Product.purchasePrice, so a cost that cannot be reproduced is flagged.
 */

export type Ymd = string;
export interface ClosingStockOptions { asOf: Ymd; from?: Ymd; productId?: string; depotId?: string | null; categoryId?: string; q?: string; withCost: boolean }

const MOVE_TYPES = ['STOCK_IN', 'RETURN', 'SALE_DISPATCH', 'STOCK_TRANSFER', 'STOCK_ADJUSTMENT'] as const;
type Breakdown = { purchases: number; returns: number; transfersIn: number; adjustmentsIn: number; dispatches: number; transfersOut: number; adjustmentsOut: number };
const emptyBreakdown = (): Breakdown => ({ purchases: 0, returns: 0, transfersIn: 0, adjustmentsIn: 0, dispatches: 0, transfersOut: 0, adjustmentsOut: 0 });
const BREAK_IN: Record<string, keyof Breakdown> = { STOCK_IN: 'purchases', RETURN: 'returns', STOCK_TRANSFER: 'transfersIn', STOCK_ADJUSTMENT: 'adjustmentsIn' };
const BREAK_OUT: Record<string, keyof Breakdown> = { SALE_DISPATCH: 'dispatches', STOCK_TRANSFER: 'transfersOut', STOCK_ADJUSTMENT: 'adjustmentsOut' };

export interface ClosingRow {
  productId: string; sku: string; name: string; unit: string; categoryId: string; category: string; depotId: string; depot: string;
  opening: number; stockIn: number; stockOut: number; closing: number; breakdown: Breakdown;
  /** moving-average unit cost in force at the end of the as-of date (null when it cannot be established or costs are hidden) */
  unitCost: number | null; value: number | null; currency: string;
  /** today's balance minus everything the ledger records for this product/depot: stock with no dated movement */
  unrecorded: number; currentBalance: number;
  flags: string[];
}
export interface ClosingMovement { date: string; reference: string; type: string; productId: string; sku: string; name: string; depot: string; qtyIn: number; qtyOut: number; balance: number; unitCost: number | null; createdBy: string }

const round2 = (n: number) => Math.round((n + Number.EPSILON * Math.sign(n)) * 100) / 100;
const round4 = (n: number) => Math.round((n + Number.EPSILON * Math.sign(n)) * 10000) / 10000;
const firstOfMonth = (ymd: Ymd) => `${ymd.slice(0, 8)}01`;

export class ReportInputError extends Error {}

export async function closingStock(o: ClosingStockOptions) {
  if (!isYmd(o.asOf)) throw new ReportInputError('As-of date must be a date (YYYY-MM-DD).');
  const fromYmd = o.from && isYmd(o.from) ? o.from : firstOfMonth(o.asOf);
  if (fromYmd > o.asOf) throw new ReportInputError('The period start must not be after the as-of date.');
  const start = dayStart(fromYmd), end = dayEndExclusive(o.asOf);
  const depotFilter = o.depotId || null;

  // products in scope (all statuses: an archived product may still have had stock on that date)
  const pWhere: any = {};
  if (o.productId) pWhere.id = o.productId;
  if (o.categoryId) pWhere.categoryId = o.categoryId;
  if (o.q) pWhere.OR = [{ sku: { contains: o.q, mode: 'insensitive' } }, { name: { contains: o.q, mode: 'insensitive' } }];
  const [products, depots, categories] = await Promise.all([
    prisma.product.findMany({ where: pWhere, select: { id: true, sku: true, name: true, unit: true, currency: true, purchasePrice: true, categoryId: true, category: { select: { name: true } } } }),
    prisma.depot.findMany({ select: { id: true, name: true } }),
    prisma.category.findMany({ select: { id: true, name: true }, orderBy: { name: 'asc' } }),
  ]);
  const depotName = new Map(depots.map((d) => [d.id, d.name]));
  const productIds = products.map((p) => p.id);
  const [moves, balances] = productIds.length
    ? await Promise.all([
        // ALL movements (also after the as-of date): needed for the cost check and the reconciliation with today
        prisma.stockTransaction.findMany({ where: { productId: { in: productIds } }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }], select: { id: true, type: true, productId: true, quantity: true, unitCost: true, sourceDepotId: true, sourceDepotName: true, targetDepotId: true, targetDepotName: true, referenceNumber: true, createdAt: true, createdBy: true } }),
        prisma.depotInventory.findMany({ where: { productId: { in: productIds } }, select: { productId: true, depotId: true, quantity: true } }),
      ])
    : [[], []];

  const byProduct = new Map<string, typeof moves>();
  for (const m of moves) { const a = byProduct.get(m.productId) || []; a.push(m); byProduct.set(m.productId, a); }
  const balanceOf = new Map(balances.map((b) => [`${b.productId}|${b.depotId}`, qtyNum(b.quantity)]));

  const rows: ClosingRow[] = [];
  const movements: ClosingMovement[] = [];
  const productNotes: { sku: string; note: string }[] = [];
  let afterAsOf = 0, lateOpeningRows = 0;

  for (const p of products) {
    const list = byProduct.get(p.id) || [];
    const qty = new Map<string, number>(); // depot -> qty from the ledger
    const ledgerAll = new Map<string, number>(); // depot -> qty from the ENTIRE ledger (for reconciliation)
    const inP = new Map<string, number>(), outP = new Map<string, number>(), brk = new Map<string, Breakdown>();
    let company = 0, avg: number | null = null, costUncertain = false, avgAtEnd: number | null = null, endSnap = false;
    const periodMoves: { m: (typeof list)[number]; depot: string; e: number }[] = [];

    for (const m of list) {
      const inScope = m.createdAt < end;
      if (!inScope && !endSnap) { avgAtEnd = avg; endSnap = true; }
      if (!inScope) afterAsOf++;
      if (m.referenceNumber === 'LEDGER-OPENING' && !inScope) lateOpeningRows++;
      // valuation replay
      if (m.type === 'STOCK_IN') {
        const q = qtyNum(m.quantity), qb = Math.max(0, company);
        if (qb + q > 0) {
          if (avg === null && qb > 0) costUncertain = true;
          avg = avg === null || qb === 0 ? m.unitCost : (qb * avg + q * m.unitCost) / (qb + q);
        }
      } else if (m.unitCost > 0) {
        avg = m.unitCost; // snapshot of the moving average when the row was written
      }
      company = addQty(company, effectOn(m, null));
      const touched = Array.from(new Set([m.sourceDepotId, m.targetDepotId].filter(Boolean) as string[]));
      for (const d of touched) {
        const e = effectOn(m, d);
        if (!e) continue;
        ledgerAll.set(d, addQty(ledgerAll.get(d) ?? 0, e));
        if (!inScope) continue;
        qty.set(d, addQty(qty.get(d) ?? 0, e));
        if (m.createdAt >= start) {
          const b = brk.get(d) || emptyBreakdown();
          if (e > 0) { inP.set(d, addQty(inP.get(d) ?? 0, e)); const k = BREAK_IN[m.type]; if (k) b[k] = addQty(b[k], e); }
          else { outP.set(d, addQty(outP.get(d) ?? 0, -e)); const k = BREAK_OUT[m.type]; if (k) b[k] = addQty(b[k], -e); }
          brk.set(d, b);
          periodMoves.push({ m, depot: d, e });
        }
      }
    }
    if (!endSnap) avgAtEnd = avg;
    // cost check: the replayed average must reproduce the cost the ERP holds today
    const currentAvg = avg;
    const costMismatch = currentAvg !== null && Math.abs(currentAvg - (p.purchasePrice || 0)) > 0.005;
    if (costMismatch) productNotes.push({ sku: p.sku, note: `Replayed moving-average cost ${round4(currentAvg!)} does not match the product's current cost ${p.purchasePrice} (cost was changed outside a ledger movement); the as-of cost may be inexact.` });

    const depotIds = new Set<string>([...Array.from(qty.keys()), ...Array.from(ledgerAll.keys()), ...balances.filter((b) => b.productId === p.id).map((b) => b.depotId)]);
    const runBal = new Map<string, number>();
    for (const d of Array.from(depotIds)) {
      if (depotFilter && d !== depotFilter) continue;
      const closing = qty.get(d) ?? 0, stockIn = inP.get(d) ?? 0, stockOut = outP.get(d) ?? 0;
      const opening = subQty(addQty(closing, stockOut), stockIn);
      const currentBalance = balanceOf.get(`${p.id}|${d}`) ?? 0;
      const unrecorded = subQty(currentBalance, ledgerAll.get(d) ?? 0);
      if (!closing && !stockIn && !stockOut && !opening && !unrecorded) continue;
      const flags: string[] = [];
      if (closing < 0) flags.push('NEGATIVE');
      if (unrecorded !== 0) flags.push('UNRECONCILED');
      if (avgAtEnd === null && closing !== 0) flags.push('NO_COST');
      if (costUncertain || costMismatch) flags.push('COST_UNVERIFIED');
      const unitCost = o.withCost && avgAtEnd !== null ? round4(avgAtEnd) : null;
      rows.push({
        productId: p.id, sku: p.sku, name: p.name, unit: p.unit, categoryId: p.categoryId, category: p.category?.name || '', depotId: d, depot: depotName.get(d) || d,
        opening, stockIn, stockOut, closing, breakdown: brk.get(d) || emptyBreakdown(),
        unitCost, value: unitCost === null ? null : round2(closing * unitCost), currency: (p.currency || 'USD').toUpperCase(),
        unrecorded, currentBalance, flags,
      });
      runBal.set(d, opening);
    }
    for (const x of periodMoves) {
      if (depotFilter && x.depot !== depotFilter) continue;
      const b = addQty(runBal.get(x.depot) ?? 0, x.e);
      runBal.set(x.depot, b);
      movements.push({ date: x.m.createdAt.toISOString(), reference: x.m.referenceNumber, type: x.m.type, productId: p.id, sku: p.sku, name: p.name, depot: depotName.get(x.depot) || x.depot, qtyIn: x.e > 0 ? x.e : 0, qtyOut: x.e < 0 ? -x.e : 0, balance: b, unitCost: o.withCost ? x.m.unitCost : null, createdBy: x.m.createdBy });
    }
  }
  rows.sort((a, b) => a.sku.localeCompare(b.sku) || a.depot.localeCompare(b.depot));
  movements.sort((a, b) => a.date.localeCompare(b.date) || a.sku.localeCompare(b.sku));

  // possible double counting: an invoice dispatched more (net of its returns) than it invoiced
  const doubleDispatch = await findOverDispatched(productIds, end);

  // product-wise (all selected depots together). Without a depot filter a transfer moves stock between two of the
  // depots in the total, so it is left out of IN/OUT here (company-wide effect 0) - never counted twice.
  const byProd = new Map<string, any>();
  for (const r of rows) {
    const x = byProd.get(r.productId) || { productId: r.productId, sku: r.sku, name: r.name, unit: r.unit, category: r.category, currency: r.currency, unitCost: r.unitCost, opening: 0, stockIn: 0, stockOut: 0, closing: 0, value: r.unitCost === null ? null : 0, depots: 0, flags: [] as string[] };
    const tIn = depotFilter ? 0 : r.breakdown.transfersIn, tOut = depotFilter ? 0 : r.breakdown.transfersOut;
    x.opening = addQty(x.opening, r.opening); x.stockIn = addQty(x.stockIn, subQty(r.stockIn, tIn)); x.stockOut = addQty(x.stockOut, subQty(r.stockOut, tOut)); x.closing = addQty(x.closing, r.closing);
    if (x.value !== null && r.value !== null) x.value = round2(x.value + r.value);
    if (r.closing !== 0) x.depots++;
    for (const f of r.flags) if (!x.flags.includes(f)) x.flags.push(f);
    byProd.set(r.productId, x);
  }
  const productTotals = Array.from(byProd.values());

  const valuation: Record<string, number> = {};
  if (o.withCost) for (const r of rows) if (r.value !== null) valuation[r.currency] = round2((valuation[r.currency] ?? 0) + r.value);
  const stockProducts = new Set(rows.filter((r) => r.closing > 0).map((r) => r.productId));
  const summary = {
    productsWithStock: stockProducts.size,
    totalUnits: addQty(...rows.map((r) => r.closing)),
    valuation: o.withCost ? valuation : null,
    depots: new Set(rows.filter((r) => r.closing !== 0).map((r) => r.depotId)).size,
    negativeItems: rows.filter((r) => r.flags.includes('NEGATIVE')).length,
    unreconciledItems: rows.filter((r) => r.flags.includes('UNRECONCILED')).length,
    totals: { opening: addQty(...rows.map((r) => r.opening)), stockIn: addQty(...rows.map((r) => r.stockIn)), stockOut: addQty(...rows.map((r) => r.stockOut)), closing: addQty(...rows.map((r) => r.closing)) },
  };

  const limitations: string[] = [
    `Dates are business days in ${REPORT_TIMEZONE}. Closing = end of ${o.asOf}; the period for Opening/IN/OUT starts ${fromYmd}.`,
    'Each movement is dated when it was posted to stock (purchase posting, dispatch, transfer, adjustment, cancellation return). The ERP stores no separate "effective date" for stock movements.',
    'The ERP has no purchase-return or customer-return document; the only RETURN movements are stock restored when a dispatched invoice is cancelled.',
  ];
  if (afterAsOf) limitations.push(`${afterAsOf} movement(s) posted after ${o.asOf} are excluded from the closing figures.`);
  if (summary.unreconciledItems) limitations.push(`${summary.unreconciledItems} product/depot balance(s) hold stock that no dated ledger movement explains ("Unrecorded"). That stock is NOT included in the historical closing quantity, because the date it arrived is unknown.`);
  if (lateOpeningRows) limitations.push(`${lateOpeningRows} "ledger opening balance" row(s) were recorded after ${o.asOf}; the stock they describe existed earlier but has no earlier date, so it is not in this closing.`);
  for (const d of doubleDispatch) limitations.push(`Possible double count: ${d.reference} dispatched ${d.dispatched} of ${d.sku} (net of returns) against ${d.invoiced} invoiced.`);
  for (const n of productNotes) limitations.push(`${n.sku}: ${n.note}`);

  return {
    asOf: o.asOf, from: fromYmd, timezone: REPORT_TIMEZONE, generatedAt: new Date().toISOString(),
    withCost: o.withCost, rows, productTotals, movements, summary, limitations, doubleDispatch,
    filters: { productId: o.productId || null, depotId: depotFilter, categoryId: o.categoryId || null, q: o.q || null },
    options: { depots: depots.sort((a, b) => a.name.localeCompare(b.name)), categories },
    moveTypes: MOVE_TYPES,
  };
}

async function findOverDispatched(productIds: string[], end: Date) {
  if (!productIds.length) return [];
  const rows = await prisma.stockTransaction.findMany({ where: { productId: { in: productIds }, type: { in: ['SALE_DISPATCH', 'RETURN'] }, createdAt: { lt: end } }, select: { type: true, productId: true, productSku: true, referenceNumber: true, quantity: true } });
  const net = new Map<string, { sku: string; ref: string; productId: string; q: number }>();
  for (const r of rows) {
    const k = `${r.referenceNumber}|${r.productId}`;
    const x = net.get(k) || { sku: r.productSku, ref: r.referenceNumber, productId: r.productId, q: 0 };
    x.q = r.type === 'SALE_DISPATCH' ? addQty(x.q, r.quantity) : subQty(x.q, r.quantity);
    net.set(k, x);
  }
  const refs = Array.from(new Set(Array.from(net.values()).map((x) => x.ref)));
  if (!refs.length) return [];
  const items = await prisma.invoiceItem.findMany({ where: { invoice: { invoiceNumber: { in: refs } }, productId: { in: productIds } }, select: { productId: true, quantity: true, invoice: { select: { invoiceNumber: true } } } });
  const invoiced = new Map<string, number>();
  for (const i of items) { const k = `${i.invoice.invoiceNumber}|${i.productId}`; invoiced.set(k, addQty(invoiced.get(k) ?? 0, i.quantity)); }
  const out: { reference: string; sku: string; dispatched: number; invoiced: number }[] = [];
  for (const [k, x] of Array.from(net.entries())) {
    if (!invoiced.has(k)) continue; // not an invoice reference (or the invoice no longer exists)
    if (x.q > (invoiced.get(k) ?? 0)) out.push({ reference: x.ref, sku: x.sku, dispatched: x.q, invoiced: invoiced.get(k)! });
  }
  return out;
}
