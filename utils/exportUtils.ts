import * as XLSX from 'xlsx';
import { calculateAppTaxAndNet, calcBuyValue } from '@/utils/calculations';
import { formatCurrency } from '@/utils/formatters';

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
): string {
  if (items.length === 0) {
    return `<tr><td colspan="7" class="empty-cell">${escapeHtml(emptyText)}</td></tr>`;
  }
  return items
    .map((app) => {
      const qty = Number(app.quantity || 0);
      const buyVal = calcBuyValue(app.buy_price, qty);
      const { tax, userCut, netPL } = calculateAppTaxAndNet({
        ...app,
        user_name: app.user_name ?? undefined,
      });
      const charges = tax + userCut;
      const netClass = netPL >= 0 ? 'pos' : 'neg';
      const sellOrCur = app.sell_price != null ? formatCurrency(app.sell_price) : '—';
      const netPrefix = netPL > 0 ? '+' : '';
      return `
        <tr>
          <td><strong>${escapeHtml(app.ipo_name || 'IPO')}</strong></td>
          <td>${escapeHtml(app.user_name || '—')}<div class="sub">${escapeHtml(app.user_broker || '')}</div></td>
          <td class="num">${qty}</td>
          <td class="num">${escapeHtml(formatCurrency(buyVal))}</td>
          <td class="num">${escapeHtml(sellOrCur)}</td>
          <td class="num">${escapeHtml(formatCurrency(charges))}</td>
          <td class="num ${netClass}"><strong>${netPrefix}${escapeHtml(formatCurrency(netPL))}</strong></td>
        </tr>`;
    })
    .join('');
}

/**
 * Generates clean, printable HTML for Expo Print PDF generation on Portfolio Report.
 */
export function generatePortfolioReportHtml(input: PortfolioPdfInput): string {
  const soldApps = input.applications.filter((a) => a.status === 'Sold');
  const holdingApps = input.applications.filter((a) => a.status === 'Holding');
  const generatedOn = new Date().toLocaleDateString('en-IN', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  });

  return `<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <style>
    * { box-sizing: border-box; }
    body {
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif;
      color: #0f172a;
      margin: 28px;
      font-size: 12px;
      line-height: 1.45;
    }
    .header {
      display: flex;
      justify-content: space-between;
      align-items: flex-start;
      border-bottom: 2px solid #e2e8f0;
      padding-bottom: 14px;
      margin-bottom: 18px;
    }
    .brand { font-size: 20px; font-weight: 800; letter-spacing: -0.4px; color: #0f172a; }
    .meta { text-align: right; color: #64748b; font-size: 11px; }
    .subtitle { color: #475569; font-size: 12px; margin-top: 3px; }
    .kpi-grid {
      display: flex;
      gap: 10px;
      margin-bottom: 20px;
    }
    .kpi-card {
      flex: 1;
      border: 1px solid #e2e8f0;
      border-radius: 10px;
      padding: 10px 12px;
      background: #f8fafc;
    }
    .kpi-label {
      font-size: 10px;
      text-transform: uppercase;
      letter-spacing: 0.6px;
      color: #64748b;
      font-weight: 700;
      margin-bottom: 4px;
    }
    .kpi-val { font-size: 15px; font-weight: 800; }
    .pos { color: #059669; }
    .neg { color: #dc2626; }
    h2 {
      font-size: 13px;
      font-weight: 700;
      margin: 18px 0 8px 0;
      color: #1e293b;
      text-transform: uppercase;
      letter-spacing: 0.5px;
    }
    table {
      width: 100%;
      border-collapse: collapse;
      margin-bottom: 14px;
      font-size: 11px;
    }
    th {
      text-align: left;
      background: #f1f5f9;
      color: #475569;
      font-weight: 700;
      padding: 8px;
      border-bottom: 1px solid #cbd5e1;
      font-size: 10px;
      text-transform: uppercase;
    }
    td {
      padding: 8px;
      border-bottom: 1px solid #e2e8f0;
      vertical-align: top;
    }
    .num { text-align: right; white-space: nowrap; }
    .sub { color: #64748b; font-size: 10px; margin-top: 1px; }
    .empty-cell { text-align: center; color: #64748b; padding: 14px; }
    .footer {
      margin-top: 22px;
      padding-top: 10px;
      border-top: 1px solid #e2e8f0;
      font-size: 10px;
      color: #64748b;
    }
  </style>
</head>
<body>
  <div class="header">
    <div>
      <div class="brand">IPOVault Portfolio Report</div>
      <div class="subtitle">Period: ${escapeHtml(input.periodLabel)}${input.filterLabel ? ` &bull; Filters: ${escapeHtml(input.filterLabel)}` : ''}</div>
    </div>
    <div class="meta">
      Generated ${escapeHtml(generatedOn)}<br/>
      Sold: ${soldApps.length} &bull; Holding: ${holdingApps.length}
    </div>
  </div>

  <div class="kpi-grid">
    <div class="kpi-card">
      <div class="kpi-label">Net Realized P&amp;L</div>
      <div class="kpi-val ${input.totals.netRealizedProfit >= 0 ? 'pos' : 'neg'}">
        ${input.totals.netRealizedProfit > 0 ? '+' : ''}${escapeHtml(formatCurrency(input.totals.netRealizedProfit))}
      </div>
    </div>
    <div class="kpi-card">
      <div class="kpi-label">Gross P&amp;L</div>
      <div class="kpi-val ${input.totals.grossProfit >= 0 ? 'pos' : 'neg'}">
        ${input.totals.grossProfit > 0 ? '+' : ''}${escapeHtml(formatCurrency(input.totals.grossProfit))}
      </div>
    </div>
    <div class="kpi-card">
      <div class="kpi-label">Charges (Tax + Cut)</div>
      <div class="kpi-val">${escapeHtml(formatCurrency(input.totals.totalCharges))}</div>
    </div>
    <div class="kpi-card">
      <div class="kpi-label">Est. Holding P&amp;L</div>
      <div class="kpi-val ${input.totals.holdingProfit >= 0 ? 'pos' : 'neg'}">
        ${input.totals.holdingProfit > 0 ? '+' : ''}${escapeHtml(formatCurrency(input.totals.holdingProfit))}
      </div>
    </div>
  </div>

  <h2>Realized Gains &amp; Losses (Sold)</h2>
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
      ${buildRowsHtml(soldApps, 'No sold applications for the selected filters.')}
    </tbody>
  </table>

  <h2>Active Holdings</h2>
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
      ${buildRowsHtml(holdingApps, 'No active holdings for the selected filters.')}
    </tbody>
  </table>

  <div class="footer">
    IPOVault is a personal IPO tracking utility. Figures shown are based on user-entered records; verify capital gains and tax calculations before statutory filing.
  </div>
</body>
</html>`;
}
