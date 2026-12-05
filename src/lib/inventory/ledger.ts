import 'server-only';
import { prisma } from '@/lib/prisma';
import { addQty, qtyNum, subQty } from '@/lib/quantity';

/**
 * The stock ledger (StockTransaction rows) as quantity in / out of each depot, with a running balance.
 * For one product the running balance is anchored on the actual depot balance: movements recorded before the ledger was
 * complete (old opening stock, dispatches before they were logged) appear as one "not in the ledger" opening line, so
 * the last running balance always equals the stock on hand and any gap is visible instead of hidden.
 */
export interface LedgerRow {
  id: string; date: string; reference: string; type: string; productId: string; sku: string; name: string;
  fromDepot: string | null; toDepot: string | null; qtyIn: number; qtyOut: number; balance: number | null;
  unitCost: number; valueImpact: number; user: string; notes: string;
  /** Currency the product's cost is held in (Product.currency); unit cost and value are in this currency. */
  currency: string;
}

/** `to` is exclusive: pass the start of the day AFTER the last day wanted (see reports/day-bounds). */
/** Signed effect of one movement on a depot (null = all depots together). */
export function effectOn(m: { type: string; quantity: unknown; sourceDepotId: string | null; targetDepotId: string | null }, depotId: string | null): number {
  const q = qtyNum(m.quantity);
  switch (m.type) {
    case 'STOCK_IN': return !depotId || m.targetDepotId === depotId ? q : 0;
    case 'RETURN': return !depotId || (m.targetDepotId ?? m.sourceDepotId) === depotId ? q : 0;
    case 'SALE_DISPATCH': return !depotId || m.sourceDepotId === depotId ? -q : 0;
    case 'STOCK_TRANSFER': return !depotId ? 0 : (m.targetDepotId === depotId ? q : 0) - (m.sourceDepotId === depotId ? q : 0);
    case 'STOCK_ADJUSTMENT': return m.targetDepotId && (!depotId || m.targetDepotId === depotId) ? q : m.sourceDepotId && (!depotId || m.sourceDepotId === depotId) ? -q : 0;
    default: return 0;
  }
}

export async function ledger(opts: { productId?: string; depotId?: string | null; type?: string; from?: Date; to?: Date; q?: string; take?: number; skip?: number }) {
  const depotId = opts.depotId || null;
  const where: any = {};
  if (opts.productId) where.productId = opts.productId;
  if (opts.type) where.type = opts.type;
  if (depotId) where.OR = [{ sourceDepotId: depotId }, { targetDepotId: depotId }];
  if (opts.q) where.AND = [{ OR: [{ productSku: { contains: opts.q, mode: 'insensitive' } }, { productName: { contains: opts.q, mode: 'insensitive' } }, { referenceNumber: { contains: opts.q, mode: 'insensitive' } }] }];
  const dated = { ...where, ...(opts.from || opts.to ? { createdAt: { ...(opts.from ? { gte: opts.from } : {}), ...(opts.to ? { lt: opts.to } : {}) } } : {}) };
  const take = Math.min(500, Math.max(1, opts.take ?? 100)), skip = Math.max(0, opts.skip ?? 0);
  const [rows, total] = await Promise.all([
    prisma.stockTransaction.findMany({ where: dated, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], take, skip }),
    prisma.stockTransaction.count({ where: dated }),
  ]);

  // running balance: only meaningful for one product (in one depot, or all depots together)
  let balanceOf: Map<string, number> | null = null;
  let opening: { unrecorded: number; currentBalance: number; ledgerTotal: number } | null = null;
  if (opts.productId && !opts.type) {
    const all = await prisma.stockTransaction.findMany({ where: { productId: opts.productId, ...(depotId ? { OR: [{ sourceDepotId: depotId }, { targetDepotId: depotId }] } : {}) }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }], select: { id: true, type: true, quantity: true, sourceDepotId: true, targetDepotId: true } });
    const inv = await prisma.depotInventory.findMany({ where: { productId: opts.productId, ...(depotId ? { depotId } : {}) }, select: { quantity: true } });
    const currentBalance = addQty(...inv.map((i) => i.quantity));
    const ledgerTotal = addQty(...all.map((m) => effectOn(m, depotId)));
    const unrecorded = subQty(currentBalance, ledgerTotal);
    opening = { unrecorded, currentBalance, ledgerTotal };
    balanceOf = new Map();
    let bal = unrecorded;
    for (const m of all) { bal = addQty(bal, effectOn(m, depotId)); balanceOf.set(m.id, bal); }
  }

  // each row's money is in its product's own currency (AED for GI sheets, USD for cameras), never an assumed base
  const curOf = new Map((await prisma.product.findMany({ where: { id: { in: Array.from(new Set(rows.map((r) => r.productId))) } }, select: { id: true, currency: true } }))
    .map((p) => [p.id, (p.currency || 'USD').toUpperCase()]));
  const out: LedgerRow[] = rows.map((m) => {
    const e = effectOn(m, depotId);
    // a transfer seen across all depots: show both sides
    const isTransferAll = m.type === 'STOCK_TRANSFER' && !depotId;
    const qtyIn = isTransferAll ? qtyNum(m.quantity) : e > 0 ? e : 0;
    const qtyOut = isTransferAll ? qtyNum(m.quantity) : e < 0 ? -e : 0;
    return {
      id: m.id, date: m.createdAt.toISOString(), reference: m.referenceNumber, type: m.type, productId: m.productId, sku: m.productSku, name: m.productName,
      fromDepot: m.sourceDepotName, toDepot: m.type === 'RETURN' && !m.targetDepotName ? m.sourceDepotName : m.targetDepotName,
      qtyIn, qtyOut, balance: balanceOf?.get(m.id) ?? null, unitCost: m.unitCost, valueImpact: Math.round(e * (m.unitCost || 0) * 100) / 100,
      user: m.createdBy, notes: m.notes || '', currency: curOf.get(m.productId) || 'USD',
    };
  });
  return { rows: out, total, opening };
}

/**
 * Stock on hand at the end of a given day, per product and per depot - reconstructed by walking the live balance
 * backwards past every recorded movement dated after that day. Never recomputed forward from zero (which would be
 * thrown off by any pre-ledger opening gap, see `ledgerCheck`): today's real balance is the one trustworthy anchor,
 * so historical movements only ever subtract their own effect back off it.
 */
export async function closingStockAsOf(day: Date) {
  const cutoff = new Date(day); // movements on/before `day` already happened; only ones strictly after are reversed
  cutoff.setUTCDate(cutoff.getUTCDate() + 1);
  cutoff.setUTCHours(0, 0, 0, 0);

  const [current, moves, depots] = await Promise.all([
    prisma.depotInventory.findMany({ select: { productId: true, depotId: true, quantity: true } }),
    prisma.stockTransaction.findMany({ where: { createdAt: { gte: cutoff } }, select: { productId: true, type: true, quantity: true, sourceDepotId: true, targetDepotId: true } }),
    prisma.depot.findMany({ select: { id: true } }),
  ]);
  const key = (p: string, d: string) => `${p}|${d}`;
  const closing = new Map<string, number>(current.map((c) => [key(c.productId, c.depotId), qtyNum(c.quantity)]));
  for (const m of moves) {
    for (const d of Array.from(new Set([m.sourceDepotId, m.targetDepotId].filter(Boolean) as string[]))) {
      const k = key(m.productId, d);
      closing.set(k, subQty(closing.get(k) ?? 0, effectOn(m, d)));
    }
  }
  const depotIds = depots.map((d) => d.id);
  /** Per-depot closing quantities for one product (0 for a depot with no activity at or before `day`). */
  return (productId: string) => Object.fromEntries(depotIds.map((d) => [d, closing.get(key(productId, d)) ?? 0]));
}

/** Ledger vs balances for every product/depot: where the stock on hand is not explained by recorded movements. */
export async function ledgerCheck() {
  const [inv, moves] = await Promise.all([
    prisma.depotInventory.findMany({ select: { productId: true, depotId: true, quantity: true, product: { select: { sku: true, name: true, purchasePrice: true } }, depot: { select: { name: true } } } }),
    prisma.stockTransaction.findMany({ select: { productId: true, type: true, quantity: true, sourceDepotId: true, targetDepotId: true } }),
  ]);
  const key = (p: string, d: string) => `${p}|${d}`;
  const sums = new Map<string, number>();
  for (const m of moves) for (const d of Array.from(new Set([m.sourceDepotId, m.targetDepotId].filter(Boolean) as string[]))) {
    const k = key(m.productId, d);
    sums.set(k, addQty(sums.get(k) ?? 0, effectOn(m, d)));
  }
  const rows = inv.map((i) => {
    const ledgerQty = sums.get(key(i.productId, i.depotId)) ?? 0;
    const diff = subQty(i.quantity, ledgerQty);
    return { productId: i.productId, sku: i.product.sku, name: i.product.name, depotId: i.depotId, depotName: i.depot.name, balance: qtyNum(i.quantity), ledger: ledgerQty, unrecorded: diff };
  }).filter((r) => r.unrecorded !== 0);
  return { differences: rows, checked: inv.length };
}

export interface LedgerExportFilters { productId?: string; depotId?: string | null; type?: string; from?: Date; to?: Date; q?: string }
export const LEDGER_EXPORT_MAX = 20000;

/**
 * Every ledger row matching the filters (no paging), oldest first, for the Excel / PDF download. Same filters and the
 * same direction rules as the on-screen ledger. The running balance is kept per product (in the selected depot, or all
 * depots together) over the product's WHOLE history - not only the filtered rows - and anchored exactly like the
 * screen: stock on hand that no movement explains is the opening, so the last balance equals the stock on hand.
 */
export async function ledgerExport(f: LedgerExportFilters) {
  const depotId = f.depotId || null;
  const where: any = {};
  if (f.productId) where.productId = f.productId;
  if (f.type) where.type = f.type;
  if (depotId) where.OR = [{ sourceDepotId: depotId }, { targetDepotId: depotId }];
  if (f.q) where.AND = [{ OR: [{ productSku: { contains: f.q, mode: 'insensitive' } }, { productName: { contains: f.q, mode: 'insensitive' } }, { referenceNumber: { contains: f.q, mode: 'insensitive' } }] }];
  if (f.from || f.to) where.createdAt = { ...(f.from ? { gte: f.from } : {}), ...(f.to ? { lt: f.to } : {}) };
  const total = await prisma.stockTransaction.count({ where });
  if (total > LEDGER_EXPORT_MAX) return { tooMany: true as const, total };
  const rows = await prisma.stockTransaction.findMany({ where, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] });

  const productIds = Array.from(new Set(rows.map((r) => r.productId)));
  const [history, inv, products] = await Promise.all([
    prisma.stockTransaction.findMany({ where: { productId: { in: productIds }, ...(depotId ? { OR: [{ sourceDepotId: depotId }, { targetDepotId: depotId }] } : {}) }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }], select: { id: true, productId: true, type: true, quantity: true, sourceDepotId: true, targetDepotId: true } }),
    prisma.depotInventory.findMany({ where: { productId: { in: productIds }, ...(depotId ? { depotId } : {}) }, select: { productId: true, quantity: true } }),
    prisma.product.findMany({ where: { id: { in: productIds } }, select: { id: true, currency: true, unit: true } }),
  ]);
  const onHand = new Map<string, number>();
  for (const i of inv) onHand.set(i.productId, addQty(onHand.get(i.productId) ?? 0, i.quantity));
  const ledgerTotal = new Map<string, number>();
  for (const m of history) ledgerTotal.set(m.productId, addQty(ledgerTotal.get(m.productId) ?? 0, effectOn(m, depotId)));
  const bal = new Map<string, number>(), balanceAfter = new Map<string, number>();
  for (const id of productIds) bal.set(id, subQty(onHand.get(id) ?? 0, ledgerTotal.get(id) ?? 0));
  for (const m of history) { const b = addQty(bal.get(m.productId) ?? 0, effectOn(m, depotId)); bal.set(m.productId, b); balanceAfter.set(m.id, b); }
  const cur = new Map(products.map((p) => [p.id, (p.currency || 'USD').toUpperCase()]));
  const unit = new Map(products.map((p) => [p.id, p.unit]));

  const out = rows.map((m) => {
    const e = effectOn(m, depotId);
    const transferAll = m.type === 'STOCK_TRANSFER' && !depotId;
    return {
      id: m.id, date: m.createdAt.toISOString(), reference: m.referenceNumber, type: m.type, sku: m.productSku, name: m.productName, unit: unit.get(m.productId) || '',
      fromDepot: m.sourceDepotName, toDepot: m.type === 'RETURN' && !m.targetDepotName ? m.sourceDepotName : m.targetDepotName,
      qtyIn: transferAll ? qtyNum(m.quantity) : e > 0 ? e : 0, qtyOut: transferAll ? qtyNum(m.quantity) : e < 0 ? -e : 0,
      unitCost: m.unitCost, value: Math.round(e * (m.unitCost || 0) * 100) / 100, balance: balanceAfter.get(m.id) ?? null,
      currency: cur.get(m.productId) || 'USD', user: m.createdBy, notes: m.notes || '',
    };
  });
  const value: Record<string, number> = {};
  for (const r of out) value[r.currency] = Math.round(((value[r.currency] ?? 0) + r.value) * 100) / 100;
  return { tooMany: false as const, total, rows: out, totals: { qtyIn: addQty(...out.map((r) => r.qtyIn)), qtyOut: addQty(...out.map((r) => r.qtyOut)), value } };
}
