// Writes the sample listing sheet used by the sheet-import tests and the e2e spec:
//   node tests/fixtures/make-listing-sheet.mjs   →  listing-sheet.xlsx + listing-sheet.csv
// Realistic Arnifi listing copy (business setup, visa services, post-setup compliance), the way a
// working sheet looks: a price column formatted as a number, a date column, multi-line highlights, a
// page link typed without https://, one shown as "View page", an empty row, a row still missing its
// product name, and a second "Read me" sheet.
import { writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as XLSX from 'xlsx';

const here = dirname(fileURLToPath(import.meta.url));
const P = 'https://arnifi.com/product-details/';
const HEAD = ['Product name', 'Key line', 'Country', 'Category', 'Authority / Jurisdiction', 'Highlights', 'Page URL', 'Image prompt', 'File name', 'Price (AED)', 'Last updated', 'Notes'];
const BS = 'Business setup', VISA = 'Visa services', POST = 'Post-setup compliance';
const UAE = 'United Arab Emirates', KSA = 'Saudi Arabia';

// [name, key line, country, category, authority, highlights, url, image prompt, file, price, updated (y, m, d), notes]
const ROWS = [
  ['UAE Mainland Company Setup', 'Trade licence in as little as 5 days', UAE, BS, 'Dubai Department of Economy and Tourism (DET)', '100% foreign ownership\nOffice space options\nCorporate bank account support', `${P}uae-mainland-company-setup`, 'Dubai business district at golden hour, glass towers reflecting warm light, seen from a quiet office terrace, no people', 'uae-mainland-company-setup', 12500, [2026, 11, 3], ''],
  ['DMCC Free Zone Company Setup', 'Set up in Jumeirah Lakes Towers', UAE, BS, 'Dubai Multi Commodities Centre (DMCC)', 'Flexi-desk to full office\nMulti-activity licence\nUp to 6 visas', `${P}dmcc-free-zone-company-setup`, 'Jumeirah Lakes Towers across the water at dusk, calm reflections, premium editorial photograph', 'dmcc-company-setup', 15900, [2026, 11, 3], ''],
  ['IFZA Business Licence', 'Flexible packages for growing teams', UAE, BS, 'International Free Zone Authority (IFZA)', 'Licence in 3 to 5 working days\nNo minimum share capital', `${P}ifza-business-licence`, '', 'ifza-business-licence', 11900, [2026, 11, 4], 'Prompt to follow'],
  ['Meydan Free Zone Company Setup', 'Licence and visas from one desk', UAE, BS, 'Meydan Free Zone', 'Dubai address\nVisa eligibility\nRemote setup', `${P}meydan-free-zone-company-setup`, 'Sweeping modern grandstand architecture in soft morning light, wide angle, no horses, no signage', 'meydan-free-zone-setup', 12500, [2026, 11, 4], ''],
  ['ADGM Company Formation', 'A common-law jurisdiction in Abu Dhabi', UAE, BS, 'Abu Dhabi Global Market (ADGM)', 'English common law\nInternational financial centre', `${P}adgm-company-formation`, 'Al Maryah Island towers in Abu Dhabi at blue hour, still water in the foreground', 'adgm-company-formation', 28000, [2026, 11, 5], ''],
  ['RAKEZ Company Setup', 'Cost-effective setup in Ras Al Khaimah', UAE, BS, 'Ras Al Khaimah Economic Zone (RAKEZ)', 'Industrial and commercial licences\nWarehousing options', `${P}rakez-company-setup`, '', 'rakez-company-setup', 9800, [2026, 11, 5], ''],
  ['Saudi Arabia Company Registration', 'Full foreign ownership with a MISA licence', KSA, BS, 'Ministry of Investment (MISA)', 'Commercial registration\nMISA investment licence\nGOSI and ZATCA registration', `${P}saudi-arabia-company-registration`, 'King Abdullah Financial District in Riyadh at blue hour, clean modern lines, no people', 'saudi-company-registration', 45000, [2026, 11, 6], ''],
  ['Ireland Company Setup', 'Fast and efficient setup', 'Ireland', BS, 'Companies Registration Office (CRO)', 'EU market access\n12.5% corporate tax rate\nRegistered office address', 'arnifi.com/product-details/ireland-company-setup', 'Georgian doorway in Dublin with brass details, soft overcast light, no people', 'ireland-company-setup', 6900, [2026, 11, 6], 'URL typed without https'],
  ['UK Limited Company Formation', 'Registered with Companies House in 24 hours', 'United Kingdom', BS, 'Companies House', 'London registered office\nDirector service address', `${P}uk-limited-company-formation`, '', 'uk-limited-company-formation', 3900, [2026, 11, 7], ''],
  ['Singapore Private Limited Company', 'Incorporate with ACRA in 3 days', 'Singapore', BS, 'Accounting and Corporate Regulatory Authority (ACRA)', 'Local nominee director\nCorporate secretary', `${P}singapore-private-limited-company`, 'Marina Bay business district in morning haze, calm and premium, no people', 'singapore-pte-ltd', 8800, [2026, 11, 7], ''],
  [],
  ['', '', 'Oman', BS, '', '', '', '', '', '', [2026, 11, 8], 'TBC: product name waiting on legal'],
  ['UAE Golden Visa', '10-year residency for investors and talent', UAE, VISA, 'Federal Authority for Identity, Citizenship, Customs and Port Security (ICP)', 'Family sponsorship\nNo sponsor needed\nLong-term stay outside the UAE', `${P}uae-golden-visa`, 'A passport and a residency card on a marble desk in soft window light, shallow depth of field, no readable text', 'uae-golden-visa', 9500, [2026, 11, 10], ''],
  ['UAE Investor Visa', 'Residency for company owners', UAE, VISA, 'General Directorate of Residency and Foreigners Affairs (GDRFA)', 'Two-year residency\nSponsor your family', `${P}uae-investor-visa`, '', 'uae-investor-visa', 5200, [2026, 11, 10], ''],
  ['UAE Employment Visa', 'Hire your team; we handle the paperwork', UAE, VISA, 'Ministry of Human Resources and Emiratisation (MoHRE)', 'Work permit\nMedical and Emirates ID\nLabour contract', `${P}uae-employment-visa`, 'Bright co-working space in Dubai with plants and natural light, out-of-focus team in the background', 'uae-employment-visa', 4300, [2026, 11, 11], ''],
  ['Saudi Premium Residency', 'Live and work in KSA without a sponsor', KSA, VISA, 'Premium Residency Center', 'Own property\nRun a business\nFamily residency', `${P}saudi-premium-residency`, '', 'saudi-premium-residency', 105000, [2026, 11, 11], ''],
  ['UAE Corporate Tax Registration', 'Register with the FTA before your deadline', UAE, POST, 'Federal Tax Authority (FTA)', 'TRN in days\nDeadline tracking\nFirst return guidance', `${P}uae-corporate-tax-registration`, 'Calm accountant’s desk with laptop, calculator and neatly stacked papers, morning light, nothing readable', 'uae-corporate-tax-registration', 1500, [2026, 11, 12], ''],
  ['UAE VAT Registration', 'Get your TRN without the back-and-forth', UAE, POST, 'Federal Tax Authority (FTA)', 'Eligibility check\nPortal submission\nTRN certificate', 'View page', '', 'uae-vat-registration', 1500, [2026, 11, 12], 'Link is on the cell'],
  ['Corporate Bank Account Opening', 'Introductions to leading UAE banks', UAE, POST, '', 'Bank shortlist\nDocument pack\nMeeting support', `${P}corporate-bank-account-opening`, 'Quiet private banking lounge with leather chairs and warm light, no logos', 'corporate-bank-account', 2500, [2026, 11, 13], ''],
  ['Saudi Zakat and VAT Filing', 'Monthly and annual returns, filed on time', KSA, POST, 'Zakat, Tax and Customs Authority (ZATCA)', 'Zakat return\nVAT return\nE-invoicing readiness', `${P}saudi-zakat-and-vat-filing`, '', 'saudi-zakat-vat-filing', 3000, [2026, 11, 13], ''],
];

// ---------------------------------------------------------------- xlsx: typed cells, as Excel saves them
const aoa = [HEAD, ...ROWS.map((r) => (r.length ? r.map((v, i) => (i === 10 && Array.isArray(v) ? new Date(Date.UTC(v[0], v[1] - 1, v[2])) : v === '' ? null : v)) : []))];
const ws = XLSX.utils.aoa_to_sheet(aoa, { cellDates: false, UTC: true });
const range = XLSX.utils.decode_range(ws['!ref']);
for (let r = 1; r <= range.e.r; r++) {
  const price = ws[XLSX.utils.encode_cell({ r, c: 9 })];
  if (price?.t === 'n') price.z = '#,##0';
  const date = ws[XLSX.utils.encode_cell({ r, c: 10 })];
  if (date) date.z = 'd mmm yyyy';
  const link = ws[XLSX.utils.encode_cell({ r, c: 6 })];
  if (link?.v === 'View page') link.l = { Target: `${P}uae-vat-registration` };
}
ws['!cols'] = HEAD.map((h) => ({ wch: Math.max(14, h.length + 2) }));
const readme = XLSX.utils.aoa_to_sheet([['How to use this sheet'], ['One row per listing card. Product name is the card heading; Key line is the small line above it.'], ['Image prompt is optional: leave it empty to follow the project brief.']]);
const wb = XLSX.utils.book_new();
XLSX.utils.book_append_sheet(wb, ws, 'Listings');
XLSX.utils.book_append_sheet(wb, readme, 'Read me');
writeFileSync(join(here, 'listing-sheet.xlsx'), XLSX.write(wb, { type: 'buffer', bookType: 'xlsx', compression: true }));

// ---------------------------------------------------------------- csv: what Excel's "CSV UTF-8" writes
const cell = (v) => {
  const s = v === null || v === undefined ? '' : String(v);
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};
const shown = (r) => r.map((v, i) => (i === 9 && typeof v === 'number' ? v.toLocaleString('en') : i === 10 && Array.isArray(v) ? `${v[0]}-${String(v[1]).padStart(2, '0')}-${String(v[2]).padStart(2, '0')}` : v));
const csv = [HEAD, ...ROWS.map((r) => (r.length ? shown(r) : HEAD.map(() => '')))].map((r) => r.map(cell).join(',')).join('\r\n') + '\r\n';
writeFileSync(join(here, 'listing-sheet.csv'), '﻿' + csv);
console.log(`wrote listing-sheet.xlsx and listing-sheet.csv (${ROWS.length} rows)`);
