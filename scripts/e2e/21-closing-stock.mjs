// Stock Ledger export + Closing Inventory as of a date. Movements are created through the real APIs (purchase posting,
// transfer, dispatch, adjustment), then - in this ISOLATED test database only - re-dated into September/October/November
// so the as-of logic, period boundaries and the Dubai day boundary can be checked against hand-computed figures.
import ExcelJS from 'exceljs';
import fs from 'fs';
import { execFileSync } from 'child_process';
import { chromium } from '/opt/node22/lib/node_modules/playwright/index.mjs';
import { BASE, call, login, ok, suite, report } from './lib.mjs';

const U = Date.now().toString(36).toUpperCase();
const S = '/tmp/claude-0/-home-user-camera-accessories-wholesale-erp/506ad094-00d6-53d0-ab12-586cf710e32b/scratchpad';
const psql = (q) => execFileSync('psql', ['-h', 'localhost', '-U', 'postgres', '-d', 'arib_e2e', '-At', '-F', '|', '-c', q], { env: { ...process.env, PGPASSWORD: 'pg' }, stdio: ['ignore', 'pipe', 'pipe'] }).toString().trim();
const admin = await login('admin'), mgr = await login('manager'), erp = await login('erp'), dU = await login('depotUser');
const depots = (await call(admin, 'GET', '/api/purchase-invoices/depots')).j;
const [D1, D2] = depots;
const supR = (await call(admin, 'POST', '/api/suppliers', { name: `Ledger Supply ${U}`, email: `ls${U}@x.test`.toLowerCase() })).j; const sup = supR.supplier || supR;
const cust = (await call(admin, 'POST', '/api/customers', { companyName: `Ledger Cust ${U}`, contactPerson: 'X', email: `lc${U}@x.test`.toLowerCase(), phone: '+971501234567', billingAddress: 'Dubai', shippingAddress: 'Dubai' })).j;
const mk = async (tag, extra = {}) => (await call(admin, 'POST', '/api/products', { sku: `CL${tag}-${U}`, name: `Closing ${tag}`, brand: 'Canon', unit: 'Pcs', sellingPrice: 50, wholesalePrice: 40, purchasePrice: 10, trackSerial: false, useDefaultTax: false, taxRate: 5, ...extra })).j.product;
let pn = 0;
const lastRow = (pid) => psql(`select id from "StockTransaction" where "productId"='${pid}' order by "createdAt" desc, id desc limit 1`);
const dated = [];
const at = (pid, iso) => { const id = lastRow(pid); dated.push([id, iso]); return id; };
const purchase = async (p, depot, qty, cost) => {
  const d = await call(erp, 'POST', '/api/purchase-invoices', { supplierId: sup.id, supplierInvoiceNumber: `CL-${U}-${++pn}`, invoiceDate: '2026-10-01', depotId: depot.id, currency: 'USD', items: [{ productId: p.id, quantity: qty, unitCost: cost, taxRate: 0 }] });
  const r = await call(mgr, 'POST', `/api/purchase-invoices/${d.j.id}/post`, {});
  if (r.s !== 200) console.log('post failed', r.s, JSON.stringify(r.j).slice(0, 160));
};
const adjust = (p, depot, delta) => call(admin, 'POST', '/api/inventory/adjust', { productId: p.id, depotId: depot.id, deltaQty: delta, reason: delta > 0 ? 'FOUND' : 'DAMAGED', notes: 'e2e' });
const transfer = (p, qty, src, dst) => call(admin, 'POST', '/api/inventory/transfers', { sourceDepotId: src.id, destinationDepotId: dst.id, items: [{ productId: p.id, quantity: qty }] });
const ship = async (p, depot, qty) => {
  const i = (await call(admin, 'POST', '/api/invoices', { customerId: cust.id, depotId: depot.id, items: [{ productId: p.id, quantity: qty, unitPrice: 50 }] })).j;
  for (const s of ['issue', 'pick']) await call(admin, 'POST', `/api/invoices/${i.id}/${s}`, {});
  await call(admin, 'POST', `/api/invoices/${i.id}/pack`, { packedBy: 'E2E', packageCount: 1, totalWeightKg: 1 });
  const r = await call(admin, 'POST', `/api/invoices/${i.id}/ship`, { courier: 'DHL_EXPRESS', airwayBillNumber: `CL-${U}-${i.id.slice(-4)}`, weightKg: 1, packageCount: 1 });
  if (r.s !== 200) console.log('ship failed', r.s, JSON.stringify(r.j).slice(0, 160));
  const g = (await call(admin, 'GET', `/api/invoices/${i.id}`)).j; return g.invoice || g;
};

// ---- A: two depots, every movement type, one movement after the as-of date
const A = await mk('A');
await adjust(A, D2, 10); at(A.id, '2026-09-25T08:00:00Z');                 // before the period: opening
await purchase(A, D1, 100, 10); at(A.id, '2026-10-02T08:00:00Z');          // avg (10x10 + 100x10)/110 = 10
await transfer(A, 30, D1, D2); at(A.id, '2026-10-05T08:00:00Z');
const invA = await ship(A, D1, 20); at(A.id, '2026-10-10T08:00:00Z');
await adjust(A, D2, -5); at(A.id, '2026-10-15T08:00:00Z');
await purchase(A, D1, 50, 16); at(A.id, '2026-10-20T08:00:00Z');           // avg (85x10 + 50x16)/135 = 12.2222
const invA2 = await ship(A, D1, 10); at(A.id, '2026-11-03T08:00:00Z');     // AFTER 31 Oct
// a draft purchase and an unshipped invoice: never stock movements
await call(erp, 'POST', '/api/purchase-invoices', { supplierId: sup.id, supplierInvoiceNumber: `CL-${U}-draft`, invoiceDate: '2026-10-12', depotId: D1.id, currency: 'USD', items: [{ productId: A.id, quantity: 999, unitCost: 1, taxRate: 0 }] });
const draftInv = (await call(admin, 'POST', '/api/invoices', { customerId: cust.id, depotId: D1.id, items: [{ productId: A.id, quantity: 7, unitPrice: 50 }] })).j;
await call(admin, 'POST', `/api/invoices/${draftInv.id}/issue`, {});

// ---- B: the Dubai day boundary (UTC+4)
const B = await mk('B');
await purchase(B, D1, 5, 20); at(B.id, '2026-10-31T19:30:00Z');            // 23:30 Dubai, 31 Oct -> included
await adjust(B, D1, 2); at(B.id, '2026-10-31T20:30:00Z');                  // 00:30 Dubai, 1 Nov -> excluded

// ---- C: stock that never went through the ledger (unrecorded) and a dispatch that takes the ledger negative
const C = await mk('C');
psql(`insert into "DepotInventory" (id,"productId","depotId",quantity,"availableQuantity","allocatedQuantity","updatedAt") values ('di-${U}','${C.id}','${D1.id}',8,8,0,now()) on conflict ("productId","depotId") do update set quantity="DepotInventory".quantity+8, "availableQuantity"="DepotInventory"."availableQuantity"+8`);
psql(`update "Product" set "totalStock"="totalStock"+8 where id='${C.id}'`);
await ship(C, D1, 5); at(C.id, '2026-10-12T08:00:00Z');

// ---- D: an AED-costed product
const Dp = await mk('D', { currency: 'AED', purchasePrice: 36.5 });
await adjust(Dp, D2, 4); at(Dp.id, '2026-10-08T08:00:00Z');

for (const [id, iso] of dated) psql(`update "StockTransaction" set "createdAt"='${iso}' where id='${id}'`);
const rep = async (qs, ck = admin) => call(ck, 'GET', `/api/inventory/closing-stock?${qs}`);
const R = (j, sku, depot) => j.rows.find((r) => r.sku === sku && r.depot === depot);
const P = (j, sku) => j.productTotals.find((r) => r.sku === sku);

suite('Closing stock as of 31/10/2026 (period 01/10 – 31/10)');
let r = await rep(`asOf=2026-10-31&q=${U}`);
ok(r.s === 200 && r.j.from === '2026-10-01' && r.j.timezone, 'report built; period defaults to the first of the month', `${r.s} ${r.j.error || ''}`);
let a1 = R(r.j, A.sku, D1.name), a2 = R(r.j, A.sku, D2.name);
ok(a1 && a1.opening === 0 && a1.stockIn === 150 && a1.stockOut === 50 && a1.closing === 100, `${D1.name}: opening 0 + IN 150 (purchases) − OUT 50 (transfer 30 + dispatch 20) = 100`, JSON.stringify(a1 && [a1.opening, a1.stockIn, a1.stockOut, a1.closing]));
ok(a2 && a2.opening === 10 && a2.stockIn === 30 && a2.stockOut === 5 && a2.closing === 35, `${D2.name}: opening 10 + IN 30 (transfer) − OUT 5 (adjustment) = 35`, JSON.stringify(a2 && [a2.opening, a2.stockIn, a2.stockOut, a2.closing]));
ok(a1.breakdown.purchases === 150 && a1.breakdown.transfersOut === 30 && a1.breakdown.dispatches === 20 && a2.breakdown.transfersIn === 30 && a2.breakdown.adjustmentsOut === 5, 'movement breakdown by type is right');
ok(a1.unitCost === 12.2222 && a1.value === 1222.22 && a2.value === 427.78, 'valued at the moving-average cost in force on 31 Oct (12.2222), not today\'s', JSON.stringify([a1.unitCost, a1.value, a2.value]));
const pa = P(r.j, A.sku);
ok(pa.opening === 10 && pa.stockIn === 150 && pa.stockOut === 25 && pa.closing === 135 && pa.value === 1650, 'product-wise: transfers left out (company stock unchanged), 10 + 150 − 25 = 135, value 1650.00', JSON.stringify(pa));
ok(a1.closing + a2.closing === pa.closing, 'depot lines add up to the product total');
const nowA = psql(`select string_agg(quantity::text, ',' order by "depotId") from "DepotInventory" where "productId"='${A.id}'`);
ok(a1.closing === 100 && Number(psql(`select quantity from "DepotInventory" where "productId"='${A.id}' and "depotId"='${D1.id}'`)) === 90, `historical (100 in ${D1.name} on 31 Oct), not today's balance (90): the 3 Nov dispatch is excluded`, nowA);
ok(r.j.rows.filter((x) => x.sku === A.sku).every((x) => !x.flags.includes('UNRECONCILED') && !x.flags.includes('COST_UNVERIFIED')), 'A is fully explained by the ledger and its cost replay reproduces the ERP cost');
ok(!r.j.movements.some((m) => m.reference === draftInv.invoiceNumber) && a1.stockIn === 150, 'a draft purchase and an issued-but-unshipped invoice do not move stock');

suite('Day boundary (Asia/Dubai)');
const b1 = R(r.j, B.sku, D1.name);
ok(b1 && b1.closing === 5, 'a purchase at 23:30 Dubai on 31 Oct is in; an adjustment at 00:30 Dubai on 1 Nov is out', JSON.stringify(b1));
const rNov = await rep(`asOf=2026-11-01&from=2026-11-01&q=${U}`);
ok(R(rNov.j, B.sku, D1.name).opening === 5 && R(rNov.j, B.sku, D1.name).stockIn === 2 && R(rNov.j, B.sku, D1.name).closing === 7, 'and it appears on 1 Nov instead: opening 5 + 2 = 7');
ok(R(rNov.j, A.sku, D1.name).opening === 100, `1 Nov opening of A in ${D1.name} = 31 Oct closing (100)`);

suite('Unrecorded and negative stock are flagged, not hidden or invented');
const c1 = R(r.j, C.sku, D1.name);
ok(c1 && c1.closing === -5 && c1.flags.includes('NEGATIVE') && c1.flags.includes('UNRECONCILED') && c1.unrecorded === 8, 'C: ledger alone says −5 (8 units arrived with no dated movement); flagged NEGATIVE + UNRECONCILED, the 8 are not invented into October', JSON.stringify(c1));
ok(r.j.summary.negativeItems >= 1 && r.j.summary.unreconciledItems >= 1 && r.j.limitations.some((l) => /no dated ledger movement/i.test(l)), 'summary counts them and the limitation is stated');

suite('Currencies are never added together');
const d2 = R(r.j, Dp.sku, D2.name);
ok(d2 && d2.currency === 'AED' && d2.unitCost === 36.5 && d2.value === 146, 'AED product valued in AED', JSON.stringify(d2));
ok(r.j.summary.valuation.AED === 146 && r.j.summary.valuation.USD !== undefined, 'valuation is reported per currency', JSON.stringify(r.j.summary.valuation));

suite('Filters');
let f = await rep(`asOf=2026-10-31&q=${U}&depotId=${D2.id}`);
ok(f.j.rows.every((x) => x.depot === D2.name) && P(f.j, A.sku).closing === 35 && P(f.j, A.sku).stockIn === 30, 'depot filter: only that depot; there a transfer counts as stock in');
f = await rep(`asOf=2026-10-31&productId=${A.id}`);
ok(f.j.rows.length === 2 && f.j.rows.every((x) => x.sku === A.sku), 'product filter');
ok((await rep('asOf=31-10-2026')).s === 400 && (await rep('asOf=2026-10-31&from=2026-11-05')).s === 400, 'bad dates are refused with a message');

suite('Stock Ledger export: October, all movement types');
const ex = async (qs) => call(admin, 'GET', `/api/inventory/ledger/export?${qs}`);
let e = await ex(`from=2026-10-01&to=2026-10-31&q=${U}`);
const aRows = e.j.rows.filter((x) => x.sku === A.sku);
ok(e.s === 200 && aRows.length === 5 && aRows.map((x) => x.type).join(',') === 'STOCK_IN,STOCK_TRANSFER,SALE_DISPATCH,STOCK_ADJUSTMENT,STOCK_IN', 'every October movement of A, oldest first; September and November excluded', aRows.map((x) => x.type).join(','));
ok(e.j.rows.some((x) => x.sku === B.sku && x.type === 'STOCK_IN') && !e.j.rows.some((x) => x.sku === B.sku && x.type === 'STOCK_ADJUSTMENT'), 'Dubai day boundary applied to the ledger too');
ok(aRows[aRows.length - 1].balance === 135 && aRows[0].balance === 110, 'running balance after each movement (all depots): 110 … 135', aRows.map((x) => x.balance).join(','));
let one = await ex(`from=2026-10-01&to=2026-10-31&q=${U}&type=STOCK_IN`);
ok(one.j.rows.every((x) => x.type === 'STOCK_IN') && one.j.rows.length === 3, 'Purchase / Stock In filter lists only purchases (A ×2, B ×1)', String(one.j.rows.length));
ok((await rep(`asOf=2026-10-31&q=${U}`)).j.summary.totals.closing === r.j.summary.totals.closing, 'the closing report is unaffected by any ledger type filter (it is a separate report)');
const xl = await call(admin, 'GET', `/api/inventory/ledger/export?from=2026-10-01&to=2026-10-31&q=${U}&format=xlsx`);
const wb = new ExcelJS.Workbook(); await wb.xlsx.load(xl.buf); const ws = wb.worksheets[0];
let hr = 0; ws.eachRow((row, n) => { if (!hr && row.getCell(1).value === 'Date') hr = n; });
const heads = []; for (let c = 1; c <= 13; c++) heads.push(ws.getCell(hr, c).value);
ok(xl.s === 200 && JSON.stringify(heads) === JSON.stringify(['Date', 'Reference', 'Movement Type', 'SKU', 'Product Name', 'From Depot', 'To Depot', 'Quantity IN', 'Quantity OUT', 'Unit Cost', 'Movement Value', 'Running Balance', 'Created By']), 'Excel: the 13 requested columns', JSON.stringify(heads));
const totalRow = hr + e.j.rows.length + 1;
ok(ws.getCell(totalRow, 1).value === 'TOTAL' && ws.getCell(totalRow, 8).value === e.j.totals.qtyIn && ws.getCell(totalRow, 9).value === e.j.totals.qtyOut, 'Excel totals equal the on-screen export totals', `${ws.getCell(totalRow, 8).value} vs ${e.j.totals.qtyIn}`);
ok(String(ws.getCell(3, 1).value).includes('01/10/2026') && String(ws.getCell(5, 1).value).includes('All movement types'), 'title block carries the period and filters');

suite('Closing stock Excel');
const cx = await call(admin, 'GET', `/api/inventory/closing-stock?asOf=2026-10-31&q=${U}&format=xlsx`);
const cwb = new ExcelJS.Workbook(); await cwb.xlsx.load(cx.buf);
ok(cx.s === 200 && cwb.worksheets.map((w) => w.name).join('|') === 'Summary|Product-wise|Depot-wise|Movement Breakdown|Movements', 'five sheets: Summary, Product-wise, Depot-wise, Movement Breakdown, Movements', cwb.worksheets.map((w) => w.name).join('|'));
const dw = cwb.getWorksheet('Depot-wise'); let dt = 0; dw.eachRow((row, n) => { if (row.getCell(1).value === 'TOTAL') dt = n; });
ok(dw.getCell(dt, 7).value === r.j.summary.totals.closing && dw.getCell(dt, 4).value === r.j.summary.totals.opening, 'Excel closing / opening totals equal the screen');
let found = false; dw.eachRow((row) => { if (row.getCell(1).value === A.sku && row.getCell(3).value === D1.name) found = row.getCell(7).value === 100 && row.getCell(9).value === 1222.22; });
ok(found, `Excel row for A / ${D1.name}: 100 units, 1222.22`);

suite('Access');
ok((await call(null, 'GET', '/api/inventory/closing-stock?asOf=2026-10-31')).s === 401 && (await call(null, 'GET', '/api/inventory/ledger/export')).s === 401, 'anonymous refused');
const dr = await rep(`asOf=2026-10-31&q=${U}`, dU);
ok(dr.s === 200 ? dr.j.rows.every((x) => x.unitCost === null && x.value === null) || dr.j.withCost : dr.s === 403, 'a user without cost permission gets quantities only (no cost / value)', String(dr.s));
const er = await rep(`asOf=2026-10-31&q=${U}`, erp);
ok(er.s === 200, 'ERP user can open the report', String(er.s));

suite('Screen, Excel and PDF agree');
const br = await chromium.launch(); const ctx = await br.newContext({ viewport: { width: 1500, height: 1500 }, acceptDownloads: true });
const [cn, cv] = admin.split('='); await ctx.addCookies([{ name: cn, value: cv, url: BASE }]);
const pg = await ctx.newPage(); const errs = []; pg.on('pageerror', (x) => errs.push(x.message));
await pg.goto(`${BASE}/inventory/closing-stock?asOf=2026-10-31&q=${U}`, { waitUntil: 'load' }); await pg.waitForSelector('[data-testid="closing-total"]', { timeout: 30000 });
const tot = (await pg.locator('[data-testid="closing-total"]').innerText()).replace(/\s+/g, ' ');
ok(tot.includes(String(r.j.summary.totals.closing)), 'screen total closing = API', tot);
await pg.screenshot({ path: `${S}/closing-stock-report.png`, fullPage: true });
const [pdfDl] = await Promise.all([pg.waitForEvent('download', { timeout: 30000 }), pg.locator('[data-testid="closing-pdf"]').click()]);
const pdfPath = `${S}/closing-${U}.pdf`; await pdfDl.saveAs(pdfPath);
const pdfText = execFileSync('pdftotext', ['-layout', pdfPath, '-']).toString();
ok(fs.readFileSync(pdfPath).subarray(0, 5).toString() === '%PDF-' && /Closing Inventory Report/.test(pdfText) && /ARIB GLOBAL/.test(pdfText) && /Page 1 of/.test(pdfText), 'PDF: company, title, page numbers');
ok(pdfText.includes('1,222.22') && pdfText.includes('31/10/2026'), 'PDF carries the same values and the as-of date');
await pg.locator('[data-testid="card-negative"]').click(); await pg.waitForTimeout(400);
ok((await pg.locator('[data-testid="closing-row"]').count()) === r.j.rows.filter((x) => x.flags.includes('NEGATIVE')).length, 'clicking "Negative stock items" filters the table');
await pg.goto(`${BASE}/inventory/ledger`, { waitUntil: 'load' }); await pg.waitForTimeout(2500);
await pg.fill('input[aria-label="From"]', '2026-10-01'); await pg.fill('input[aria-label="To"]', '2026-10-31'); await pg.fill('input[aria-label="Search reference or SKU"]', U); await pg.waitForTimeout(2000);
await pg.screenshot({ path: `${S}/stock-ledger-export.png`, fullPage: false });
const [xDl] = await Promise.all([pg.waitForEvent('download', { timeout: 30000 }), pg.locator('[data-testid="ledger-export-xlsx"]').click()]);
ok(/Stock_Ledger_2026-10-01_to_2026-10-31\.xlsx/.test(xDl.suggestedFilename()), 'ledger Export Excel uses the on-screen filters', xDl.suggestedFilename());
const [pDl] = await Promise.all([pg.waitForEvent('download', { timeout: 30000 }), pg.locator('[data-testid="ledger-export-pdf"]').click()]);
const lp = `${S}/ledger-${U}.pdf`; await pDl.saveAs(lp);
const lt = execFileSync('pdftotext', ['-layout', lp, '-']).toString();
ok(/Stock Ledger/.test(lt) && lt.includes(A.sku) && /Page 1 of/.test(lt) && lt.includes('TOTAL'), 'ledger PDF: rows, totals, page numbers');
ok(errs.length === 0, 'no page errors', errs.join(' | '));
await br.close();

suite('Nothing was changed by the reports');
const before = psql(`select count(*)||'/'||coalesce(sum(quantity),0) from "StockTransaction"`);
await rep(`asOf=2026-10-31`); await ex('from=2026-10-01&to=2026-10-31');
ok(psql(`select count(*)||'/'||coalesce(sum(quantity),0) from "StockTransaction"`) === before, 'no stock movement written or changed');
console.log(`refs: A=${A.sku} invoices ${invA.invoiceNumber}, ${invA2.invoiceNumber}; B=${B.sku}; C=${C.sku}; D=${Dp.sku}`);
report(process.env.E2E_OUT);
