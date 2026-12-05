import * as fs from 'fs';
import * as path from 'path';
import * as XLSX from 'xlsx';
import {
  generatePortfolioReportHtml,
  generatePortfolioWorkbookBase64,
} from '../utils/exportUtils';

let passed = 0;
let failed = 0;

function assert(cond: boolean, message: string) {
  if (cond) {
    console.log(`✓ PASS: ${message}`);
    passed++;
  } else {
    console.error(`✗ FAIL: ${message}`);
    failed++;
  }
}

async function run() {
  console.log('\n===============================================================');
  console.log('EXPORT FORMATS (.XLSX, .JSON & PORTFOLIO .PDF) TESTS');
  console.log('===============================================================\n');

  const workbookBase64 = generatePortfolioWorkbookBase64({
    users: [
      {
        id: 'u-1',
        name: 'Rahul Sharma',
        pan_number: 'ABCDE1234F',
        broker: 'Zerodha',
        upi_app: 'GPay',
        bank_name: 'HDFC Bank',
        default_amount_blocked: 15000,
        archived: 0,
      },
    ],
    ipos: [
      {
        id: 'ipo-1',
        ipo_name: 'Acme Tech',
        open_date: '2026-11-10',
        close_date: '2026-11-12',
        listing_date: '2026-11-18',
      },
    ],
    applications: [
      {
        id: 'app-1',
        user_id: 'u-1',
        ipo_id: 'ipo-1',
        status: 'Sold',
        user_name: 'Rahul Sharma',
        user_broker: 'Zerodha',
        user_bank_name: 'HDFC Bank',
        ipo_name: 'Acme Tech',
        buy_price: 100,
        quantity: 150,
        sell_price: 140,
        sale_date: '2026-11-18',
        tax: 500,
        user_cut: 200,
      },
    ],
    bankAccounts: [
      {
        id: 'b-1',
        bank_name: 'HDFC Bank',
        upi_app: 'GPay',
        balance: 95000,
      },
    ],
  });

  const wb = XLSX.read(workbookBase64, { type: 'base64' });
  assert(
    JSON.stringify(wb.SheetNames) === JSON.stringify(['Applications', 'Accounts', 'Banks']),
    'Workbook contains Applications, Accounts, and Banks sheets in order',
  );

  const appRows = XLSX.utils.sheet_to_json<Record<string, unknown>>(wb.Sheets.Applications);
  assert(appRows.length === 1, 'Applications sheet has 1 exported row');
  assert(appRows[0]['IPO Name'] === 'Acme Tech', 'Applications sheet includes IPO Name');
  assert(appRows[0]['Buy Value'] === 15000, 'Applications sheet computes Buy Value');
  assert(appRows[0]['Net P&L'] === 5300, 'Applications sheet computes Net P&L (6000 - 500 - 200)');
  assert(!('TPIN' in appRows[0]) && !('Avatar URL' in appRows[0]) && !('Logo URL' in appRows[0]), 'Applications sheet omits TPIN and Base64 image blobs');

  const accountRows = XLSX.utils.sheet_to_json<Record<string, unknown>>(wb.Sheets.Accounts);
  assert(accountRows.length === 1 && accountRows[0].PAN === 'ABCDE1234F', 'Accounts sheet exports profile details');
  assert(!('TPIN' in accountRows[0]), 'Accounts sheet omits TPIN');

  const bankRows = XLSX.utils.sheet_to_json<Record<string, unknown>>(wb.Sheets.Banks);
  assert(bankRows.length === 1 && bankRows[0]['Bank Name'] === 'HDFC Bank' && bankRows[0]['Balance (INR)'] === 95000, 'Banks sheet exports bank balances');

  const html = generatePortfolioReportHtml({
    periodLabel: 'This Year',
    filterLabel: 'Rahul <Test>',
    totals: {
      grossProfit: 6000,
      holdingProfit: 1200,
      totalTax: 500,
      totalUserCut: 200,
      totalCharges: 700,
      netRealizedProfit: 5300,
    },
    applications: [
      {
        id: 'app-1',
        ipo_name: 'Acme <Script> Tech',
        user_name: 'Rahul Sharma',
        user_broker: 'Zerodha',
        status: 'Sold',
        buy_price: 100,
        quantity: 150,
        sell_price: 140,
        tax: 500,
        user_cut: 200,
      },
      {
        id: 'app-2',
        ipo_name: 'Nova Labs',
        user_name: 'Rahul Sharma',
        user_broker: 'Zerodha',
        status: 'Holding',
        buy_price: 200,
        quantity: 50,
        sell_price: 224,
      },
    ],
  });

  assert(html.includes('IPOVault Portfolio Report'), 'Portfolio PDF HTML renders report heading');
  assert(html.includes('This Year'), 'Portfolio PDF HTML includes period label');
  assert(html.includes('data:image/png;base64,'), 'Portfolio PDF HTML embeds the IPOVault brand logo');
  assert(html.includes('<tfoot>') && html.includes('Total (1 entry)'), 'Portfolio PDF HTML includes table totals footer');
  assert(html.includes('&lt;Script&gt;') && !html.includes('<Script>'), 'Portfolio PDF HTML escapes HTML characters');
  assert(html.includes('Nova Labs'), 'Portfolio PDF HTML includes active holdings table');

  const backupSrc = fs.readFileSync(path.join(__dirname, '../app/settings-data-backup.tsx'), 'utf8');
  const reportSrc = fs.readFileSync(path.join(__dirname, '../app/portfolio-report.tsx'), 'utf8');
  assert(backupSrc.includes('exportXLSX') && backupSrc.includes('exportJSON') && !backupSrc.includes('exportCSV'), 'Data & Backup uses exportXLSX and exportJSON');
  assert(reportSrc.includes('expo-print') && reportSrc.includes('generatePortfolioReportHtml'), 'Portfolio Report exports PDF via expo-print');

  if (failed > 0) {
    process.exit(1);
  }
  console.log(`\nPASSED: ${passed}/${passed} assertions\n`);
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
