/* A synthetic 12-page family financial plan, as a PDF written by hand (no library).
   Used by the report-from-sample and saved-reference suites. */
const fs = require('fs');
const os = require('os');
const path = require('path');
const {spawnSync} = require('child_process');

/* A plain PDF, written by hand: 12 pages, headings larger than the text, tables as rows of cells. */
function makePlan(){
  const py = String.raw`
import sys
pages = []
def page(lines):
    pages.append(lines)
H = 'Zzpradhan Family Financial Plan'
def p(*rows):
    out = [(H, 9, 40, 810, False)]
    y = 760
    for r in rows:
        kind = r[0]
        if kind == 'h':
            out.append((r[1], 16, 50, y, True)); y -= 30
        elif kind == 't':
            out.append((r[1], 10, 50, y, False)); y -= 16
        elif kind == 'row':
            xs = [50, 210, 340, 460]
            for i, c in enumerate(r[1]):
                out.append((c, 10, xs[i], y, False))
            y -= 16
    out.append(('Page %d of 12' % (len(pages) + 1), 9, 270, 30, False))
    page(out)
p(('h', 'Comprehensive Financial Plan'), ('t', 'Prepared for Mr. Anil Zzpradhan and family'), ('t', 'Prepared on 01 November 2026'))
p(('h', '1. Executive Summary'), ('t', 'This plan reviews where the Zzpradhan family stands today and what it should do next.'), ('t', 'Net worth is healthy but protection is short of what the family needs.'))
p(('h', '2. Family Details'), ('row', ['Member Name', 'Relation', 'Date of Birth', 'Occupation']), ('row', ['Anil Zzpradhan', 'Self', '01-01-1980', 'Engineer']), ('row', ['Meena Zzpradhan', 'Spouse', '02-02-1982', 'Teacher']))
p(('h', '3. Our Understanding of Your Situation'), ('t', 'Anil works in a large engineering firm and Meena teaches at a local school. They plan to send'), ('t', 'their daughter abroad for studies and want to retire by sixty with the same lifestyle.'), ('t', 'They prefer safety but accept some volatility for long term goals.'))
p(('h', '4. Income'), ('row', ['Source', 'Monthly', 'Annual']), ('row', ['Salary', '1,50,000', '18,00,000']))
p(('h', '5. Expenses'), ('row', ['Particulars', 'Frequency', 'Annual']), ('row', ['Household', 'Monthly', '4,80,000']))
p(('h', '6. Assets'), ('row', ['Asset', 'Category', 'Present Value']), ('row', ['Mutual funds', 'Investments', '20,00,000']))
p(('h', '7. Liabilities'), ('row', ['Loan', 'Outstanding', 'EMI', 'Rate']), ('row', ['Home loan', '30,00,000', '28,000', '8.6%']))
p(('h', '8. Net Worth'), ('t', 'Total assets less liabilities.'))
p(('h', '9. Insurance Review'), ('row', ['Insurer', 'Plan', 'Sum Assured', 'Premium']), ('row', ['LIC', 'Term', '50,00,000', '12,000']))
p(('h', '10. Goals'), ('row', ['Goal', 'Target Year', 'Goal Amount']), ('row', ['Education', '2034', '30,00,000']))
p(('h', '11. Asset Allocation'), ('row', ['Asset Class', 'Current %', 'Recommended %']), ('row', ['Equity', '70', '55']), ('h', '12. Recommendations'), ('t', 'Increase term cover and rebalance towards debt.'), ('h', '13. Disclaimer'), ('t', 'Investments are subject to market risks.'))
def esc(s): return s.replace('\\', '\\\\').replace('(', '\\(').replace(')', '\\)')
objs = []
def add(b): objs.append(b); return len(objs)
cat = add(None); pgs = add(None)
f1 = add(b'<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>')
f2 = add(b'<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold >>')
kids = []
for lines in pages:
    s = ''.join('BT /%s %d Tf %d %d Td (%s) Tj ET\n' % ('F2' if b else 'F1', size, x, y, esc(t)) for t, size, x, y, b in lines).encode('latin-1')
    c = add(b'<< /Length %d >>\nstream\n' % len(s) + s + b'\nendstream')
    kids.append(add(b'<< /Type /Page /Parent %d 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 %d 0 R /F2 %d 0 R >> >> /Contents %d 0 R >>' % (pgs, f1, f2, c)))
objs[cat - 1] = b'<< /Type /Catalog /Pages %d 0 R >>' % pgs
objs[pgs - 1] = b'<< /Type /Pages /Kids [%s] /Count %d >>' % (' '.join('%d 0 R' % k for k in kids).encode(), len(kids))
out = b'%PDF-1.4\n'; offs = []
for i, o in enumerate(objs, 1):
    offs.append(len(out)); out += b'%d 0 obj\n' % i + o + b'\nendobj\n'
x = len(out)
out += b'xref\n0 %d\n0000000000 65535 f \n' % (len(objs) + 1) + b''.join(b'%010d 00000 n \n' % o for o in offs)
out += b'trailer\n<< /Size %d /Root 1 0 R >>\nstartxref\n%d\n%%%%EOF\n' % (len(objs) + 1, x)
open(sys.argv[1], 'wb').write(out)
`;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rfs-'));
  const file = path.join(dir, 'Zzpradhan_Family_Financial_Plan.pdf');
  const r = spawnSync('python3', ['-c', py, file]);
  if(r.status !== 0) throw new Error('could not make the sample: ' + r.stderr);
  return fs.readFileSync(file).toString('base64');
}

module.exports = {makePlan};
