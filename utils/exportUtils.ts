import * as XLSX from 'xlsx';
import { calculateAppTaxAndNet, calcBuyValue } from '@/utils/calculations';
import { formatCurrency } from '@/utils/formatters';
import { DesignSystem } from '@/constants/DesignSystem';
import { BRAND_LOGO_DATA_URI } from '@/constants/brandLogoBase64';

export const XLSX_MIME = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

export interface ExportWorkbookInput {
  users: Array<{
    id: string;
    name: string;
    pan_number?: string | null;
    broker?: string | null;
    upi_app?: string | null;
    bank_name?: string | null;
    default_amount_blocked?: number | null;
    archived?: number | null;
  }>;
  ipos: Array<{
    id: string;
    ipo_name?: string | null;
    open_date?: string | null;
    close_date?: string | null;
    listing_date?: string | null;
  }>;
  applications: Array<{
    id: string;
    user_id: string;
    ipo_id: string;
    status: string;
    user_name?: string | null;
    user_broker?: string | null;
    user_pan_number?: string | null;
    user_bank_name?: string | null;
    user_upi_app?: string | null;
    ipo_name?: string | null;
    buy_price: number;
    quantity: number;
    shares_count?: number | null;
    sell_price?: number | null;
    sale_date?: string | null;
    tax?: number | null;
    user_cut?: number | null;
    open_date?: string | null;
  }>;
  bankAccounts: Array<{
    id: string;
    bank_name: string;
    upi_app?: string | null;
    balance?: number | null;
  }>;
}

function escapeHtml(raw: unknown): string {
  return String(raw ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function appendSheetWithWidths(
  wb: XLSX.WorkBook,
  name: string,
  rows: Record<string, unknown>[],
  widths: number[],
) {
  const ws = XLSX.utils.json_to_sheet(rows);
  ws['!cols'] = widths.map((wch) => ({ wch }));
  XLSX.utils.book_append_sheet(wb, ws, name);
}

/**
 * Generates a single multi-sheet Excel workbook (.xlsx, base64) containing
 * Applications, Accounts, and Banks without raw TPINs or Base64 image blobs.
 */
export function generatePortfolioWorkbookBase64(input: ExportWorkbookInput): string {
  const userMap = new Map(input.users.map((u) => [u.id, u]));
  const ipoMap = new Map(input.ipos.map((i) => [i.id, i]));

  const appRows = input.applications.map((app) => {
    const user = userMap.get(app.user_id);
    const ipo = ipoMap.get(app.ipo_id);
    const qty = Number(app.quantity ?? app.shares_count ?? 0) || 0;
    const buyPrice = Number(app.buy_price ?? 0) || 0;
    const buyValue = calcBuyValue(buyPrice, qty);
    const { tax, userCut, netPL, isSold, isHolding } = calculateAppTaxAndNet({
      status: app.status,
      user_name: app.user_name ?? user?.name ?? '',
      buy_price: buyPrice,
      quantity: qty,
      sell_price: app.sell_price ?? null,
      tax: app.tax ?? null,
      user_cut: app.user_cut ?? null,
    });

    return {
      'IPO Name': app.ipo_name || ipo?.ipo_name || '',
      Applicant: app.user_name || user?.name || '',
      PAN: app.user_pan_number || user?.pan_number || '',
      Broker: app.user_broker || user?.broker || '',
      'UPI App': app.user_upi_app || user?.upi_app || '',
      Bank: app.user_bank_name || user?.bank_name || '',
      Status: app.status || '',
      'Open Date': ipo?.open_date || app.open_date || '',
      'Close Date': ipo?.close_date || '',
      'Listing Date': ipo?.listing_date || '',
      'Buy Price': buyPrice,
      Qty: qty,
      'Buy Value': Math.round(buyValue),
      'Sell Price': app.sell_price ?? '',
      'Sale Date': app.sale_date || '',
      Tax: isSold || isHolding ? Math.round(tax) : 0,
      'User Cut': isSold ? Math.round(userCut) : 0,
      'Net P&L': isSold || isHolding ? Math.round(netPL) : 0,
    };
  });

  const accountRows = input.users.map((u) => ({
    Name: u.name || '',
    PAN: u.pan_number || '',
    Broker: u.broker || '',
    'UPI App': u.upi_app || '',
    'Default Bank': u.bank_name || '',
    'Default Blocked (INR)': Number(u.default_amount_blocked ?? 0) || 0,
    Status: u.archived ? 'Archived' : 'Active',
  }));

  const bankRows = input.bankAccounts.map((b) => ({
    'Bank Name': b.bank_name || '',
    'UPI App': b.upi_app || '',
    'Balance (INR)': Number(b.balance ?? 0) || 0,
  }));

  const wb = XLSX.utils.book_new();
  appendSheetWithWidths(
    wb,
    'Applications',
    appRows.length > 0
      ? appRows
      : [
          {
            'IPO Name': '',
            Applicant: '',
            PAN: '',
            Broker: '',
            'UPI App': '',
            Bank: '',
            Status: '',
            'Open Date': '',
            'Close Date': '',
            'Listing Date': '',
            'Buy Price': '',
            Qty: '',
            'Buy Value': '',
            'Sell Price': '',
            'Sale Date': '',
            Tax: '',
            'User Cut': '',
            'Net P&L': '',
          },
        ],
    [26, 20, 14, 16, 14, 18, 16, 12, 12, 12, 12, 8, 14, 12, 12, 10, 12, 14],
  );
  appendSheetWithWidths(
    wb,
    'Accounts',
    accountRows.length > 0
      ? accountRows
      : [
          {
            Name: '',
            PAN: '',
            Broker: '',
            'UPI App': '',
            'Default Bank': '',
            'Default Blocked (INR)': '',
            Status: '',
          },
        ],
    [22, 14, 16, 14, 20, 20, 12],
  );
  appendSheetWithWidths(
    wb,
    'Banks',
    bankRows.length > 0
      ? bankRows
      : [
          {
            'Bank Name': '',
            'UPI App': '',
            'Balance (INR)': '',
          },
        ],
    [26, 16, 18],
  );

  return XLSX.write(wb, { type: 'base64', bookType: 'xlsx' });
}

export interface PortfolioPdfInput {
  periodLabel: string;
  filterLabel?: string;
  totals: {
    grossProfit: number;
    holdingProfit: number;
    totalTax: number;
    totalUserCut: number;
    totalCharges: number;
    netRealizedProfit: number;
  };
  applications: Array<{
    id: string;
    ipo_name?: string | null;
    user_name?: string | null;
    user_broker?: string | null;
    status: string;
    buy_price: number;
    quantity: number;
    sell_price?: number | null;
    sale_date?: string | null;
    tax?: number | null;
    user_cut?: number | null;
  }>;
}

function buildRowsHtml(
  items: PortfolioPdfInput['applications'],
  emptyText: string,
): { bodyHtml: string; footHtml: string } {
  if (items.length === 0) {
    return {
      bodyHtml: `<tr><td colspan="7" class="empty-cell">${escapeHtml(emptyText)}</td></tr>`,
      footHtml: '',
    };
  }

  let totalQty = 0;
  let totalBuyVal = 0;
  let totalCharges = 0;
  let totalNet = 0;

  const bodyHtml = items
    .map((app) => {
      const qty = Number(app.quantity || 0);
      const buyVal = calcBuyValue(app.buy_price, qty);
      const { tax, userCut, netPL } = calculateAppTaxAndNet({
        ...app,
        user_name: app.user_name ?? undefined,
      });
      const charges = tax + userCut;
      totalQty += qty;
      totalBuyVal += buyVal;
      totalCharges += charges;
      totalNet += netPL;

      const netClass = netPL > 0 ? 'pos' : netPL < 0 ? 'neg' : '';
      const netPct = buyVal > 0 ? (netPL / buyVal) * 100 : 0;
      const sellOrCur = app.sell_price != null ? formatCurrency(app.sell_price) : '—';
      const netPrefix = netPL > 0 ? '+' : '';
      const accountMeta = [app.user_broker, app.sale_date].filter(Boolean).join(' · ');

      return `
        <tr>
          <td><strong>${escapeHtml(app.ipo_name || 'IPO')}</strong></td>
          <td>${escapeHtml(app.user_name || '—')}${accountMeta ? `<div class="sub">${escapeHtml(accountMeta)}</div>` : ''}</td>
          <td class="num">${qty}</td>
          <td class="num">${escapeHtml(formatCurrency(buyVal))}</td>
          <td class="num">${escapeHtml(sellOrCur)}</td>
          <td class="num">${escapeHtml(formatCurrency(charges))}</td>
          <td class="num ${netClass}">
            <strong>${netPrefix}${escapeHtml(formatCurrency(netPL))}</strong>
            <div class="sub">${netPct >= 0 ? '+' : ''}${netPct.toFixed(1)}%</div>
          </td>
        </tr>`;
    })
    .join('');

  const totalNetClass = totalNet > 0 ? 'pos' : totalNet < 0 ? 'neg' : '';
  const totalNetPrefix = totalNet > 0 ? '+' : '';
  const footHtml = `
    <tfoot>
      <tr>
        <td colspan="2">Total (${items.length} ${items.length === 1 ? 'entry' : 'entries'})</td>
        <td class="num">${totalQty}</td>
        <td class="num">${escapeHtml(formatCurrency(totalBuyVal))}</td>
        <td class="num">—</td>
        <td class="num">${escapeHtml(formatCurrency(totalCharges))}</td>
        <td class="num ${totalNetClass}">${totalNetPrefix}${escapeHtml(formatCurrency(totalNet))}</td>
      </tr>
    </tfoot>`;

  return { bodyHtml, footHtml };
}

/**
 * Generates clean, printable HTML for Expo Print PDF generation on Portfolio Report
 * using IPOVault's embedded brand mark and DesignSystem tokens.
 */
export function generatePortfolioReportHtml(input: PortfolioPdfInput): string {
  const soldApps = input.applications.filter((a) => a.status === 'Sold');
  const holdingApps = input.applications.filter((a) => a.status === 'Holding');
  const generatedOn = new Date().toLocaleDateString('en-IN', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  });

  const soldTable = buildRowsHtml(soldApps, 'No sold applications for the selected filters.');
  const holdingTable = buildRowsHtml(holdingApps, 'No active holdings for the selected filters.');

  const rSm = DesignSystem.radius.sm;
  const rMd = DesignSystem.radius.md;

  return `<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>IPOVault Portfolio Report</title>
  <style>
    @page {
      size: A4 portrait;
      margin: 14mm 12mm;
    }
    * { box-sizing: border-box; }
    body {
      font-family: -apple-system, BlinkMacSystemFont, "SF Pro Text", "Segoe UI", Roboto, Helvetica, Arial, sans-serif;
      color: #111827;
      background: #FFFFFF;
      margin: 0;
      padding: 20px 24px;
      font-size: 11.5px;
      line-height: 1.45;
      -webkit-print-color-adjust: exact;
      print-color-adjust: exact;
    }
    .num {
      text-align: right;
      white-space: nowrap;
      font-variant-numeric: tabular-nums;
    }
    .header {
      display: flex;
      justify-content: space-between;
      align-items: center;
      gap: 16px;
      border-bottom: 1.5px solid #111827;
      padding-bottom: 14px;
      margin-bottom: 18px;
    }
    .brand-lockup {
      display: flex;
      align-items: center;
      gap: 12px;
    }
    .logo-frame {
      width: 40px;
      height: 40px;
      border-radius: ${rSm}px;
      border: 1px solid #E5E7EB;
      background: #F8F9FA;
      padding: 5px;
      display: flex;
      align-items: center;
      justify-content: center;
      flex-shrink: 0;
    }
    .logo-img {
      width: 28px;
      height: 28px;
      object-fit: contain;
      display: block;
    }
    .brand-eyebrow {
      font-size: 9.5px;
      font-weight: 700;
      letter-spacing: 0.9px;
      text-transform: uppercase;
      color: #6B7280;
      margin-bottom: 2px;
    }
    .brand {
      font-size: 18px;
      font-weight: 700;
      letter-spacing: -0.35px;
      color: #111827;
      margin: 0;
    }
    .subtitle {
      color: #6B7280;
      font-size: 11px;
      margin-top: 3px;
    }
    .meta {
      text-align: right;
      color: #6B7280;
      font-size: 10.5px;
      line-height: 1.5;
      white-space: nowrap;
    }
    .meta strong {
      color: #111827;
      font-weight: 600;
    }
    .kpi-grid {
      display: flex;
      gap: 10px;
      margin-bottom: 20px;
      page-break-inside: avoid;
      break-inside: avoid;
    }
    .kpi-card {
      flex: 1;
      border: 1px solid #E5E7EB;
      border-radius: ${rMd}px;
      padding: 11px 13px;
      background: #F8F9FA;
    }
    .kpi-card.highlight {
      background: #FFFFFF;
      border-color: #CBD5E1;
    }
    .kpi-label {
      font-size: 9.5px;
      text-transform: uppercase;
      letter-spacing: 0.7px;
      color: #6B7280;
      font-weight: 700;
      margin-bottom: 5px;
    }
    .kpi-val {
      font-size: 15.5px;
      font-weight: 700;
      letter-spacing: -0.3px;
      color: #111827;
      font-variant-numeric: tabular-nums;
    }
    .kpi-sub {
      font-size: 9.5px;
      color: #6B7280;
      margin-top: 3px;
      font-variant-numeric: tabular-nums;
    }
    .pos { color: #059669; }
    .neg { color: #DC2626; }
    .section-block {
      margin-top: 18px;
    }
    .section-head {
      display: flex;
      align-items: baseline;
      justify-content: space-between;
      border-bottom: 1px solid #E5E7EB;
      padding-bottom: 6px;
      margin-bottom: 0;
    }
    h2 {
      font-size: 11px;
      font-weight: 700;
      margin: 0;
      color: #111827;
      text-transform: uppercase;
      letter-spacing: 0.7px;
    }
    .section-count {
      font-size: 10px;
      color: #6B7280;
      font-weight: 500;
    }
    table {
      width: 100%;
      border-collapse: collapse;
      margin-bottom: 6px;
      font-size: 11px;
    }
    thead {
      display: table-header-group;
    }
    tr {
      page-break-inside: avoid;
      break-inside: avoid;
    }
    th {
      text-align: left;
      background: #F1F3F5;
      color: #6B7280;
      font-weight: 700;
      padding: 7px 8px;
      border-bottom: 1px solid #E5E7EB;
      font-size: 9.5px;
      letter-spacing: 0.5px;
      text-transform: uppercase;
    }
    td {
      padding: 8px;
      border-bottom: 1px solid #F1F5F9;
      vertical-align: top;
      color: #111827;
    }
    tbody tr:nth-child(even) td {
      background: #FAFBFC;
    }
    tfoot td {
      padding: 8px;
      border-top: 1px solid #CBD5E1;
      border-bottom: 1px solid #CBD5E1;
      background: #F8F9FA;
      font-weight: 700;
      font-size: 11px;
      color: #111827;
    }
    .sub {
      color: #6B7280;
      font-size: 9.5px;
      margin-top: 1.5px;
      font-weight: 400;
    }
    .empty-cell {
      text-align: center;
      color: #6B7280;
      padding: 16px;
      font-size: 11px;
    }
    .footer {
      margin-top: 24px;
      padding-top: 12px;
      border-top: 1px solid #E5E7EB;
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 14px;
      font-size: 9.5px;
      color: #6B7280;
      page-break-inside: avoid;
      break-inside: avoid;
    }
    .footer-brand {
      display: flex;
      align-items: center;
      gap: 6px;
      font-weight: 700;
      color: #374151;
      white-space: nowrap;
    }
    .footer-logo {
      width: 14px;
      height: 14px;
      object-fit: contain;
    }
  </style>
</head>
<body>
  <div class="header">
    <div class="brand-lockup">
      <div class="logo-frame">
        <img class="logo-img" src="${BRAND_LOGO_DATA_URI}" alt="IPOVault logo" />
      </div>
      <div>
        <div class="brand-eyebrow">STATEMENT OF PERFORMANCE</div>
        <h1 class="brand">IPOVault Portfolio Report</h1>
        <div class="subtitle">Period: ${escapeHtml(input.periodLabel)}${input.filterLabel ? ` &middot; Filters: ${escapeHtml(input.filterLabel)}` : ''}</div>
      </div>
    </div>
    <div class="meta">
      <div>Generated <strong>${escapeHtml(generatedOn)}</strong></div>
      <div>${soldApps.length} Sold &middot; ${holdingApps.length} Holding</div>
    </div>
  </div>

  <div class="kpi-grid">
    <div class="kpi-card highlight">
      <div class="kpi-label">Net Realized P&amp;L</div>
      <div class="kpi-val ${input.totals.netRealizedProfit >= 0 ? 'pos' : 'neg'}">
        ${input.totals.netRealizedProfit > 0 ? '+' : ''}${escapeHtml(formatCurrency(input.totals.netRealizedProfit))}
      </div>
      <div class="kpi-sub">After tax &amp; user cuts</div>
    </div>
    <div class="kpi-card">
      <div class="kpi-label">Gross P&amp;L</div>
      <div class="kpi-val ${input.totals.grossProfit >= 0 ? 'pos' : 'neg'}">
        ${input.totals.grossProfit > 0 ? '+' : ''}${escapeHtml(formatCurrency(input.totals.grossProfit))}
      </div>
      <div class="kpi-sub">Sold + active holdings</div>
    </div>
    <div class="kpi-card">
      <div class="kpi-label">Total Charges</div>
      <div class="kpi-val">${escapeHtml(formatCurrency(input.totals.totalCharges))}</div>
      <div class="kpi-sub">Tax ${escapeHtml(formatCurrency(input.totals.totalTax))} &middot; Cut ${escapeHtml(formatCurrency(input.totals.totalUserCut))}</div>
    </div>
    <div class="kpi-card">
      <div class="kpi-label">Est. Holding P&amp;L</div>
      <div class="kpi-val ${input.totals.holdingProfit >= 0 ? 'pos' : 'neg'}">
        ${input.totals.holdingProfit > 0 ? '+' : ''}${escapeHtml(formatCurrency(input.totals.holdingProfit))}
      </div>
      <div class="kpi-sub">${holdingApps.length} open ${holdingApps.length === 1 ? 'position' : 'positions'}</div>
    </div>
  </div>

  <div class="section-block">
    <div class="section-head">
      <h2>Realized Gains &amp; Losses (Sold)</h2>
      <span class="section-count">${soldApps.length} ${soldApps.length === 1 ? 'entry' : 'entries'}</span>
    </div>
    <table>
      <thead>
        <tr>
          <th>IPO</th>
          <th>Account</th>
          <th class="num">Qty</th>
          <th class="num">Buy Value</th>
          <th class="num">Sell Price</th>
          <th class="num">Charges</th>
          <th class="num">Net P&amp;L</th>
        </tr>
      </thead>
      <tbody>
        ${soldTable.bodyHtml}
      </tbody>
      ${soldTable.footHtml}
    </table>
  </div>

  <div class="section-block">
    <div class="section-head">
      <h2>Active Holdings</h2>
      <span class="section-count">${holdingApps.length} ${holdingApps.length === 1 ? 'position' : 'positions'}</span>
    </div>
    <table>
      <thead>
        <tr>
          <th>IPO</th>
          <th>Account</th>
          <th class="num">Qty</th>
          <th class="num">Buy Value</th>
          <th class="num">Est. Price</th>
          <th class="num">Est. Tax</th>
          <th class="num">Est. Net P&amp;L</th>
        </tr>
      </thead>
      <tbody>
        ${holdingTable.bodyHtml}
      </tbody>
      ${holdingTable.footHtml}
    </table>
  </div>

  <div class="footer">
    <div class="footer-brand">
      <img class="footer-logo" src="${BRAND_LOGO_DATA_URI}" alt="" />
      <span>IPOVault</span>
    </div>
    <div>Personal IPO tracking statement. Figures are based on user-entered records; verify capital gains and tax calculations before statutory filing.</div>
  </div>
</body>
</html>`;
}
