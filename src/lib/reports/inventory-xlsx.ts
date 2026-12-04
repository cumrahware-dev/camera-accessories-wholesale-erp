import 'server-only';
import ExcelJS from 'exceljs';
import { fmtInstant, ymdToDmy } from '@/lib/reports/day-bounds';

const NAVY = 'FF005E82', HEAD_FONT = { bold: true, color: { argb: 'FFFFFFFF' } };
const thin = { style: 'thin' as const, color: { argb: 'FFCBD5E1' } };
const box = { top: thin, left: thin, bottom: thin, right: thin };
const QTY = '#,##0.###;[Red]-#,##0.###';
const money = (cur: string) => `"${cur}" #,##0.00;[Red]-"${cur}" #,##0.00`;
const cost = (cur: string) => `"${cur}" #,##0.0000`;
/** text that Excel would read as a formula is written as plain text */
const safe = (v: unknown) => { const s = String(v ?? ''); return /^[=+\-@\t\r]/.test(s) ? `'${s}` : s; };

export const TYPE_LABEL: Record<string, string> = { STOCK_IN: 'Purchase / Stock In', SALE_DISPATCH: 'Sale Dispatch', STOCK_TRANSFER: 'Depot Transfer', STOCK_ADJUSTMENT: 'Stock Adjustment', RETURN: 'Return (cancelled invoice)' };

function titleBlock(ws: ExcelJS.Worksheet, cols: number, title: string, lines: string[]) {
  ws.mergeCells(1, 1, 1, cols);
  const c = ws.getCell(1, 1); c.value = 'ARIB GLOBAL'; c.font = { bold: true, size: 10, color: { argb: 'FF6B7280' } };
  ws.mergeCells(2, 1, 2, cols);
  const t = ws.getCell(2, 1); t.value = title; t.font = { bold: true, size: 15, color: { argb: NAVY } };
  lines.forEach((l, i) => { ws.mergeCells(3 + i, 1, 3 + i, cols); const x = ws.getCell(3 + i, 1); x.value = safe(l); x.font = { size: 9, color: { argb: 'FF374151' } }; });
  return 3 + lines.length + 1; // header row
}
function header(ws: ExcelJS.Worksheet, row: number, heads: string[]) {
  heads.forEach((h, i) => {
    const c = ws.getCell(row, i + 1);
    c.value = h; c.font = HEAD_FONT; c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: NAVY } }; c.border = box;
    c.alignment = { horizontal: 'center', vertical: 'middle', wrapText: true };
  });
  ws.getRow(row).height = 30;
  ws.views = [{ state: 'frozen', ySplit: row }];
  ws.pageSetup.printTitlesRow = `${row}:${row}`;
}
function body(ws: ExcelJS.Worksheet, row: number, values: unknown[], fmts: (string | undefined)[], opts: { bold?: boolean; fill?: string } = {}) {
  values.forEach((v, i) => {
    const c = ws.getCell(row, i + 1);
    c.value = typeof v === 'number' || v === null ? (v as any) : safe(v);
    c.border = box;
    if (fmts[i]) c.numFmt = fmts[i]!;
    c.alignment = { vertical: 'top', horizontal: typeof v === 'number' ? 'right' : 'left', wrapText: false };
    if (opts.bold) c.font = { bold: true };
    if (opts.fill) c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: opts.fill } };
  });
}
const sheet = (wb: ExcelJS.Workbook, name: string, widths: number[]) => {
  const ws = wb.addWorksheet(name, { pageSetup: { orientation: 'landscape', paperSize: 9, fitToPage: true, fitToWidth: 1, fitToHeight: 0, margins: { left: 0.3, right: 0.3, top: 0.4, bottom: 0.5, header: 0.2, footer: 0.2 } } });
  ws.columns = widths.map((w) => ({ width: w }));
  ws.headerFooter.oddFooter = `&LARIB GLOBAL - ${name}&RPage &P of &N`;
  return ws;
};
const valuationText = (v: Record<string, number> | null) => (v ? Object.entries(v).map(([c, n]) => `${c} ${n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`).join(' + ') || '0.00' : 'hidden (no cost permission)');

/** Stock Ledger download: the filtered movements with running balance and totals. */
export async function ledgerXlsx(data: { rows: any[]; totals: { qtyIn: number; qtyOut: number; value: Record<string, number> } }, meta: { period: string; filters: string[]; withCost: boolean }) {
  const wb = new ExcelJS.Workbook(); wb.creator = 'ARIB Global ERP'; wb.created = new Date();
  const heads = ['Date', 'Reference', 'Movement Type', 'SKU', 'Product Name', 'From Depot', 'To Depot', 'Quantity IN', 'Quantity OUT', 'Unit Cost', 'Movement Value', 'Running Balance', 'Created By'];
  const ws = sheet(wb, 'Stock Ledger', [17, 20, 22, 18, 38, 18, 18, 12, 12, 15, 16, 14, 18]);
  const h = titleBlock(ws, heads.length, 'Stock Ledger', [`Period: ${meta.period}`, `Generated: ${fmtInstant(new Date())}`, `Filters: ${meta.filters.join(' · ') || 'none'}`, 'Running balance: per product (in the selected depot, or all depots together) over its whole history. Across all depots a transfer shows IN and OUT and does not change the balance.']);
  header(ws, h, heads);
  let r = h + 1;
  for (const x of data.rows) {
    body(ws, r++, [fmtInstant(x.date), x.reference, TYPE_LABEL[x.type] || x.type, x.sku, x.name, x.fromDepot || '', x.toDepot || '', x.qtyIn || null, x.qtyOut || null, meta.withCost ? x.unitCost : 'hidden', meta.withCost ? x.value : 'hidden', x.balance, x.user],
      [, , , , , , , QTY, QTY, meta.withCost ? cost(x.currency) : undefined, meta.withCost ? money(x.currency) : undefined, QTY]);
  }
  body(ws, r, ['TOTAL', `${data.rows.length} movement(s)`, '', '', '', '', '', data.totals.qtyIn, data.totals.qtyOut, '', meta.withCost ? valuationText(data.totals.value) : 'hidden', '', ''], [, , , , , , , QTY, QTY], { bold: true, fill: 'FFF1F5F9' });
  ws.autoFilter = { from: { row: h, column: 1 }, to: { row: Math.max(h + 1, r - 1), column: heads.length } };
  return Buffer.from(await wb.xlsx.writeBuffer());
}

/** Closing Inventory download: Summary, Product-wise, Depot-wise, Movement breakdown, Movements. */
export async function closingXlsx(rep: any, filterLines: string[]) {
  const wb = new ExcelJS.Workbook(); wb.creator = 'ARIB Global ERP'; wb.created = new Date();
  const asOf = ymdToDmy(rep.asOf), from = ymdToDmy(rep.from);
  const meta = [`As of: end of ${asOf} (${rep.timezone})`, `Period for opening / IN / OUT: ${from} – ${asOf}`, `Generated: ${fmtInstant(rep.generatedAt)}`, `Filters: ${filterLines.join(' · ') || 'none'}`];
  const s = rep.summary;

  // 1. Summary
  const ws1 = sheet(wb, 'Summary', [42, 40]);
  let r = titleBlock(ws1, 2, 'Closing Inventory Report', meta);
  header(ws1, r, ['Measure', 'Value']); r++;
  const sumRows: [string, unknown, string?][] = [
    ['Total products with stock', s.productsWithStock], ['Total units in stock', s.totalUnits, QTY], ['Total stock valuation', valuationText(s.valuation)],
    ['Number of depots holding stock', s.depots], ['Negative stock items', s.negativeItems], ['Unreconciled items', s.unreconciledItems],
    ['Opening quantity (period start)', s.totals.opening, QTY], ['Total stock IN (depot level)', s.totals.stockIn, QTY], ['Total stock OUT (depot level)', s.totals.stockOut, QTY], ['Closing quantity', s.totals.closing, QTY],
  ];
  for (const [k, v, f] of sumRows) body(ws1, r++, [k, v as any], [undefined, f]);
  r++;
  ws1.getCell(r, 1).value = 'Notes and data limitations'; ws1.getCell(r, 1).font = { bold: true }; r++;
  for (const n of rep.limitations) { ws1.mergeCells(r, 1, r, 2); const c = ws1.getCell(r, 1); c.value = safe(n); c.alignment = { wrapText: true, vertical: 'top' }; c.font = { size: 9 }; ws1.getRow(r).height = Math.min(90, 14 * Math.ceil(String(n).length / 95)); r++; }

  // 2. Product-wise
  const ph = ['SKU', 'Product', 'Category', 'Opening Quantity', 'Total Stock IN', 'Total Stock OUT', 'Closing Quantity', 'Average Unit Cost', 'Closing Stock Value', 'Depots', 'Flags'];
  const ws2 = sheet(wb, 'Product-wise', [18, 38, 18, 14, 14, 14, 14, 16, 18, 8, 26]);
  r = titleBlock(ws2, ph.length, 'Closing Inventory – Product-wise', [...meta, 'All selected depots together; depot-to-depot transfers are excluded from IN/OUT here because they do not change company stock.']);
  header(ws2, r, ph); const p0 = r + 1; r++;
  for (const x of rep.productTotals) body(ws2, r++, [x.sku, x.name, x.category, x.opening, x.stockIn, x.stockOut, x.closing, x.unitCost, x.value, x.depots, x.flags.join(', ')], [, , , QTY, QTY, QTY, QTY, x.unitCost === null ? undefined : cost(x.currency), x.value === null ? undefined : money(x.currency)]);
  body(ws2, r, ['TOTAL', '', '', addCol(rep.productTotals, 'opening'), addCol(rep.productTotals, 'stockIn'), addCol(rep.productTotals, 'stockOut'), addCol(rep.productTotals, 'closing'), '', valuationText(s.valuation), '', ''], [, , , QTY, QTY, QTY, QTY], { bold: true, fill: 'FFF1F5F9' });
  ws2.autoFilter = { from: { row: p0 - 1, column: 1 }, to: { row: Math.max(p0, r - 1), column: ph.length } };

  // 3. Depot-wise (product x depot): the on-screen report
  const dh = ['SKU', 'Product', 'Depot', 'Opening Quantity', 'Total Stock IN', 'Total Stock OUT', 'Closing Quantity', 'Average Unit Cost', 'Closing Stock Value', 'Unrecorded (no date)', 'Flags'];
  const ws3 = sheet(wb, 'Depot-wise', [18, 36, 20, 14, 14, 14, 14, 16, 18, 14, 26]);
  r = titleBlock(ws3, dh.length, 'Closing Inventory – Depot-wise', meta);
  header(ws3, r, dh); const d0 = r + 1; r++;
  for (const x of rep.rows) body(ws3, r++, [x.sku, x.name, x.depot, x.opening, x.stockIn, x.stockOut, x.closing, x.unitCost, x.value, x.unrecorded || null, x.flags.join(', ')], [, , , QTY, QTY, QTY, QTY, x.unitCost === null ? undefined : cost(x.currency), x.value === null ? undefined : money(x.currency), QTY],
    x.flags.includes('NEGATIVE') ? { fill: 'FFFEE2E2' } : x.flags.includes('UNRECONCILED') ? { fill: 'FFFEF3C7' } : {});
  body(ws3, r, ['TOTAL', '', '', s.totals.opening, s.totals.stockIn, s.totals.stockOut, s.totals.closing, '', valuationText(s.valuation), '', ''], [, , , QTY, QTY, QTY, QTY], { bold: true, fill: 'FFF1F5F9' });
  ws3.autoFilter = { from: { row: d0 - 1, column: 1 }, to: { row: Math.max(d0, r - 1), column: dh.length } };

  // 4. Movement breakdown per product/depot, by movement type
  const bh = ['SKU', 'Product', 'Depot', 'Opening', '+ Purchases', '+ Returns', '+ Transfers In', '+ Adjustments', '− Dispatches', '− Transfers Out', '− Adjustments', 'Closing'];
  const ws4 = sheet(wb, 'Movement Breakdown', [18, 34, 20, 12, 12, 12, 13, 13, 13, 14, 13, 12]);
  r = titleBlock(ws4, bh.length, 'Closing Inventory – Movement Breakdown', [...meta, 'Opening + all IN columns − all OUT columns = Closing.']);
  header(ws4, r, bh); r++;
  for (const x of rep.rows) { const b = x.breakdown; body(ws4, r++, [x.sku, x.name, x.depot, x.opening, b.purchases, b.returns, b.transfersIn, b.adjustmentsIn, b.dispatches, b.transfersOut, b.adjustmentsOut, x.closing], [, , , QTY, QTY, QTY, QTY, QTY, QTY, QTY, QTY, QTY]); }

  // 5. Individual movements of the period
  const mh = ['Date', 'Reference', 'Movement Type', 'SKU', 'Product', 'Depot', 'Quantity IN', 'Quantity OUT', 'Balance after', 'Unit Cost', 'Created By'];
  const ws5 = sheet(wb, 'Movements', [17, 20, 24, 18, 34, 20, 12, 12, 13, 15, 18]);
  r = titleBlock(ws5, mh.length, 'Closing Inventory – Movements in the Period', [...meta, 'One line per depot affected: a transfer appears once at the source (OUT) and once at the destination (IN).']);
  header(ws5, r, mh); r++;
  for (const m of rep.movements) body(ws5, r++, [fmtInstant(m.date), m.reference, TYPE_LABEL[m.type] || m.type, m.sku, m.name, m.depot, m.qtyIn || null, m.qtyOut || null, m.balance, m.unitCost, m.createdBy], [, , , , , , QTY, QTY, QTY, '#,##0.0000']);

  return Buffer.from(await wb.xlsx.writeBuffer());
}

function addCol(rows: any[], k: string) { return Math.round(rows.reduce((s, x) => s + Number(x[k] || 0), 0) * 1000) / 1000; }
