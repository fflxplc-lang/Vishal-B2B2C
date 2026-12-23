/* =====================================================================
   MULTI ASSETS

   The multi-asset back office (MF, Stocks, PMS, AIF, Bonds, LAS, Other),
   brought into BOSS from the firm's "Assets Management and Review System".
   What it does is what that system did:

     · An upload matrix: every platform under its category, each with an
       AUM file and a SIP file (Excel or PDF), sent Client Wise (one
       client) or Platform Wise (a bulk file of many clients).
     · Nothing is overwritten. Each upload is the next version (v2, v3…)
       of its platform + category; the screens read the newest version of
       each client + category + platform, and the exact same file twice is
       skipped. Removing a version brings the one before it back.
     · Dashboards: the whole book, a category, a platform, a client — and
       a SIPs page whose every SIP opens its own details.
     · LAS (loans against securities) is shown on its own and is never
       added to AUM.
     · Every dashboard downloads an Excel report.

   And one thing it could not do on its own: what is uploaded here is
   BOSS's data, so it is matched to BOSS's clients (PAN first, then the
   name) and written through to the stores every other screen already
   reads — platformHoldings and platformSips. The client's Portfolio tab,
   Portfolio Review, the Main Dashboard's book AUM and the monthly AUM
   ledger all show it without knowing it came from here.

   Storage. An upload's description lives in `assetUploads`. Its rows live
   under a key of their own, `assetRows.<upload id>`, written once and
   never rewritten: a month of platform-wise files is tens of thousands of
   rows, and one store holding all of them would soon pass what one write
   may carry. The keys are loaded into DB like any store, so a full backup
   carries them.

   This file is loaded before BOSS and only defines things; nothing in it
   runs until BOSS calls it.
   ===================================================================== */

const MA_PRODUCTS = ['MF','Stocks','PMS','AIF','Bonds','Insurance','LAS','Other'];
const MA_PRODUCT_LABEL = {MF:'Mutual Funds', Stocks:'Stocks', PMS:'PMS', AIF:'AIF', Bonds:'Bonds', Insurance:'Insurance (ULIP / life policies)',
  LAS:'LAS (loans against securities)', Other:'Other'};
const MA_LOANS = 'LAS';
const MA_UNASSIGNED = 'Unassigned';
/* The platforms from the firm's Multi Asset System Workflow sheet. More
   are added from the Upload page and kept in config. */
const MA_DEFAULT_PLATFORMS = [
  ['MF', ['Finowise','Freedomlifex','NJ','Anand Rathi','Motilal Oswal','CAMS','KFintech']],
  ['Stocks', ['Motilal Oswal','Omni Science','Piper Serica','Philip Capital']],
  ['PMS', ['NJ','Omni Science','AMETRA']],
  ['AIF', ['Piper Serica']],
  ['Bonds', ['Philip Capital']],
  ['Insurance', ['Bajaj Life']],
  ['LAS', ['Volt Money']],
  ['Other', ['GIFT CITY']],
];
/* The asset class a row takes when its file gives none that is recognised. */
const MA_DEFAULT_ASSET = {MF:'Mutual Fund', Stocks:'Equity', PMS:'PMS', AIF:'AIF', Bonds:'Debt', Insurance:'Insurance', LAS:'Loan', Other:'Other'};
const MA_HOLDING_FIELDS = ['dup_ok','client_id','asset_class','category','security_name','isin','identifier','quantity',
  'avg_cost','invested','current_price','current_value','gain_loss','return_pct','xirr','as_of','start_date','end_date','level','portfolio_xirr'];
const MA_SIP_FIELDS = ['dup_ok','client_id','asset_class','security_name','isin','identifier','sip_amount','monthly_amount',
  'frequency','sip_day','start_date','end_date','status','live','as_of'];
const MA_NUMERIC = new Set(['quantity','avg_cost','invested','current_price','current_value','gain_loss','return_pct',
  'xirr','sip_amount','monthly_amount']);
const MA_KEEP_OBJECTS = ['sleeves', 'extra', 'src'];
const MA_MAX_BYTES = 8 * 1024 * 1024;
const MA_KEEP_FILE_BYTES = 3 * 1024 * 1024;     // originals up to this size are kept for download
const MA_KIND_LABEL = {aum:'AUM', sip:'SIP'};
const MA_PAN = /^[A-Z]{5}[0-9]{4}[A-Z]$/;

/* What the module is holding while it runs. */
const MA = {cache:null, picked:{}, uploadType:'platform', clientName:'', snapDate:'', busy:false, createClients:true, overwrite:false, rm:'', noRmRm:'',
  msg:'', result:null, addOpen:false, sipLive:true, sipQ:'', sipProduct:'', sipPlatform:'', clientQ:'',
  histQ:''};

const maKey = s => String(s == null ? '' : s).trim().split(/\s+/).filter(Boolean).join(' ').toLowerCase();
const maTidy = s => String(s == null ? '' : s).trim().split(/\s+/).filter(Boolean).join(' ');
const maNum = v => (v === null || v === undefined || v === '' || !isFinite(Number(v))) ? null : Number(v);
const maRound = (n, d) => Math.round(n * Math.pow(10, d)) / Math.pow(10, d);
const maRowsKey = id => 'assetRows.' + id;
const maFileKey = id => 'assetFile.' + id;
function maIsRowsKey(k){ return /^assetRows\./.test(String(k || '')); }
function maToday(){ return new Date(Date.now() + 5.5 * 3600e3).toISOString().slice(0, 10); }
function maPanOf(v){ const p = String(v || '').replace(/\s+/g, '').toUpperCase(); return MA_PAN.test(p) ? p : null; }

/* =====================================================================
   READING A FILE

   The firm's extractor, unchanged in what it recognises: every sheet or
   PDF page is scanned for a header row whose cells match the synonyms
   below, and the rows under it become holdings (an AUM file) or SIP
   registrations (a SIP file). Excel is read by BOSS's own reader
   (workbookSheets: .xlsx, .xls, the HTML ".xls" platforms send, CSV), and
   a PDF by pdf.js, which is loaded only when a PDF is chosen.
   ===================================================================== */
const MaExtract = (function(){
  const AUM_FIELDS = ['client_name','client_id','pan','mobile','email','dob','branch','rm_name','associate','asset_class','category','security_name','isin','identifier','quantity',
    'avg_cost','invested','current_price','current_value','gain_loss','return_pct','xirr','as_of','start_date','end_date','level','collateral_value'];
  const CLIENT_SYNONYMS = {
    client_name: ['client name','client','investor name','investor','customer name','customer',
      'account holder','account holder name','holder name','first holder','first holder name',
      'applicant name','name of investor','name of client','beneficiary name'],
    client_id: ['client id','client code','ucc','account no','account number',
      'investor id','customer id','dp id','bo id','demat account'],
  };
  /* The client's own details, which fill in the BOSS client record. */
  const DETAIL_SYNONYMS = {
    pan: ['pan','pan no','pan number','pan card','pan card no','investor pan','client pan','first holder pan'],
    mobile: ['mobile','mobile no','mobile number','phone','phone no','phone number','contact no','contact number','cell no'],
    email: ['email','email id','email address','e mail','e mail id','mail id'],
    dob: ['dob','date of birth','birth date'],
    branch: ['branch','branch name'],
    rm_name: ['rm name','relationship manager','relationship manager name'],
    associate: ['associate name','associate','sub broker','sub broker name'],
  };
  const DETAIL_FIELDS = Object.keys(DETAIL_SYNONYMS);
  const AUM_SYNONYMS = Object.assign({
    client_name: CLIENT_SYNONYMS.client_name,
    client_id: CLIENT_SYNONYMS.client_id,
    category: ['asset class','asset type','category','sub category','instrument type','type',
      'product','product type','product category'],
    security_name: ['security name','security','scheme name','scheme','fund name','fund',
      'stock name','stock','instrument','scrip name','scrip','company name','company',
      'holding','holdings','description','particulars','name','asset name','investment','strategy',
      'strategy name','portfolio name','bond name'],
    isin: ['isin','isin code','isin no'],
    identifier: ['symbol','ticker','scrip code','trading symbol','folio no','folio number','folio','code'],
    quantity: ['quantity','qty','units','balance units','no of shares','shares','holding qty',
      'available qty','closing units','unit balance','quantity available',
      /* broker holding statements (Mangal Keshav "Client Holding As on"): the quantity column is "Total Holding" */
      'total holding','total holdings','holding quantity','total qty','total quantity','net holding','free holding','holding units'],
    avg_cost: ['avg cost','average cost','avg price','average price','buy price','purchase price',
      'cost price','avg nav','average nav','purchase nav','avg buy price','average buy price','avg cost price',
      'buy avg','buy average','avg buy','average buy','buy avg price','buy avg rate','avg buy rate'],
    invested: ['invested amount','invested value','invested','investment amount','investment value',
      'amount invested','cost value','total cost','purchase value','buy value','book value',
      'cost of acquisition','cost','inv cost','investment cost','purchase cost'],
    current_price: ['nav price','current price','ltp','market price','current nav','nav','last price','cmp',
      'close price','closing price','price','closing nav','latest nav','latest price','rate','closing rate','market rate'],
    current_value: ['holding value','holding val','holdings value','total holding value','current value','market value','present value','valuation','current amount',
      'closing value','mkt value','value','current market value','market val','total value',
      'closing balance','curr value','cur value','outstanding','outstanding amount','loan outstanding',
      'principal outstanding','loan amount','nav value'],
    gain_loss: ['gain loss','gain','p l','pnl','unrealised p l','unrealized p l','unrealised gain',
      'unrealized gain','profit loss','returns','absolute return','notional gain','net gain','overall gain',
      'notional pnl','notional p l','notional profit loss','unrealised pnl','unrealized pnl'],
    /* what a broker lends against the holding (after its VAR margin / haircut): collateral, never the holding's value */
    collateral_value: ['value after var','value after haircut','value after hair cut','net value after var','collateral value',
      'pledge value','pledged value','margin value','var value','haircut value'],
    return_pct: ['gain %','return %','returns %','p l %','pnl %','change %','% change',
      'abs return %','absolute return %','net chg %','% gain','abs ret %'],
    xirr: ['xirr','xirr %','cagr','cagr %','annualised return','annualized return','irr'],
    as_of: ['as on','as of','valuation date','nav date','date','price date'],
    start_date: ['start date','investment date','invested date','inv date','date of investment','purchase date',
      'buy date','first purchase date','first investment date','allotment date','open date','inception date'],
    end_date: ['end date','maturity date','maturity','redemption date','close date','closing date','expiry date',
      'lock in date','lock in end date','exit date'],
  }, DETAIL_SYNONYMS);
  const AUM_IGNORE = new Set(['realised gain','realized gain','realised p l','realized p l','realised gain loss',
    'dividend','dividend amount','sch wgt %','weight %','weightage %','avg days','holding days','sip date',
    'var %','var','var margin','var percentage','var margin %','haircut %','haircut','elm %','elm']);
  const AUM_NUMERIC = new Set(['quantity','avg_cost','invested','current_price','current_value','gain_loss','return_pct','xirr','collateral_value']);

  const SIP_FIELDS = ['client_name','client_id','pan','mobile','email','dob','branch','rm_name','associate','asset_class','security_name','isin','identifier','sip_amount',
    'frequency','sip_day','start_date','end_date','status','as_of'];
  const SIP_SYNONYMS = Object.assign({
    client_name: CLIENT_SYNONYMS.client_name,
    client_id: CLIENT_SYNONYMS.client_id,
    security_name: ['scheme name','scheme','fund name','fund','security name','security','instrument',
      'product name','particulars','name','stock name','strategy','strategy name','plan name'],
    isin: ['isin','isin code','isin no'],
    identifier: ['folio no','folio number','folio','sip reg no','sip registration no','registration no',
      'reg no','sip id','sip no','umrn','mandate id'],
    sip_amount: ['sip amount','amount','installment amount','instalment amount','sip installment',
      'sip instalment','monthly sip','sip value','sip amt','installment amt','investment amount','sip'],
    frequency: ['frequency','sip frequency','freq','periodicity','installment frequency'],
    sip_day: ['sip date','sip day','installment day','instalment day','debit date','deduction date',
      'sip debit day','installment date','debit day','ecs date','ecs day'],
    start_date: ['start date','sip start date','from date','registration date','reg date','start','sip start'],
    end_date: ['end date','sip end date','to date','end','expiry date','sip end','cease date'],
    status: ['status','sip status','state','registration status'],
    as_of: ['as on','as of','report date'],
  }, DETAIL_SYNONYMS);
  const SIP_NUMERIC = new Set(['sip_amount']);
  const SIP_IGNORE = new Set(['no of installments','installments','total installments','pending installments',
    'installments paid','units','nav','current value','market value']);
  const MONTHLY_FACTOR = {daily:21, weekly:52/12, fortnightly:26/12, monthly:1, quarterly:1/3,
    'half yearly':1/6, yearly:1/12, annual:1/12};

  function normFrequency(f){
    const s = String(f || '').toLowerCase();
    if(!s) return 'Monthly';
    if(/daily|day/.test(s)) return 'Daily';
    if(/fortnight|bi-?week/.test(s)) return 'Fortnightly';
    if(/week/.test(s)) return 'Weekly';
    if(/quarter/.test(s)) return 'Quarterly';
    if(/half|semi/.test(s)) return 'Half Yearly';
    if(/year|annual/.test(s)) return 'Yearly';
    return 'Monthly';
  }
  const todayIso = () => new Date().toISOString().slice(0, 10);
  const round = (n, d) => Math.round(n * Math.pow(10, d)) / Math.pow(10, d);
  const blank = c => c === null || c === undefined || String(c).trim() === '';

  function completeSip(rec){
    rec.frequency = normFrequency(rec.frequency);
    if(rec.sip_day !== null && rec.sip_day !== undefined){
      const d = /^\d{4}-\d{2}-(\d{2})/.exec(String(rec.sip_day));
      const n = d ? Number(d[1]) : parseNumber(rec.sip_day);
      rec.sip_day = n && n >= 1 && n <= 31 ? Math.round(n) : null;
    }
    const st = String(rec.status || '').toLowerCase();
    if(/cease|cancel|stop|inactive|terminat|closed|expired|reject|fail|pause|discontinu|matured/.test(st)) rec.live = false;
    else if(/active|live|registered|running|approved|success|ongoing|confirmed/.test(st)) rec.live = true;
    else rec.live = !(rec.end_date && /^\d{4}-\d{2}-\d{2}$/.test(rec.end_date) && rec.end_date < todayIso());
    if(!rec.status) rec.status = rec.live ? 'Active' : 'Ended';
    const f = MONTHLY_FACTOR[rec.frequency.toLowerCase()];
    rec.monthly_amount = rec.sip_amount !== null ? round(rec.sip_amount * (f === undefined ? 1 : f), 2) : null;
    rec.asset_class = inferAssetClass(rec.security_name, rec.isin, rec.identifier, null);
    if(!rec.security_name) rec.security_name = rec.identifier || rec.isin;
    return rec;
  }

  const PROFILES = {
    aum: {fields: AUM_FIELDS, synonyms: AUM_SYNONYMS, ignore: AUM_IGNORE, numeric: AUM_NUMERIC,
      dates: new Set(['as_of','start_date','end_date','dob']),
      nameFields: ['security_name','identifier','isin'], amountFields: ['quantity','current_value','invested','current_price'],
      requiredAny: ['quantity','current_value','invested'], special: true, complete: null},
    sip: {fields: SIP_FIELDS, synonyms: SIP_SYNONYMS, ignore: SIP_IGNORE, numeric: SIP_NUMERIC,
      dates: new Set(['as_of','start_date','end_date','dob']),
      nameFields: ['security_name','identifier','isin'], amountFields: ['sip_amount'],
      requiredAny: ['sip_amount'], special: false, complete: completeSip},
  };
  let P = PROFILES.aum;
  /* Reading SIPs out of an AUM statement nobody called a SIP file asks for
     more: a column that only a SIP table has (a frequency, a SIP day, or
     "SIP" in its heading). Otherwise a holdings table with an "Invested
     Amount" column would come back as one SIP per scheme. */
  let STRICT = false;
  /* Column names the firm has taught it (Upload page › Column names):
     a heading, exactly as a file spells it, and the field it is. */
  let CUSTOM = new Map();
  /* "STP Grand Total:", "SIP Total" — a section's own total line, not an investment (14-12-2026). */
  const TOTAL_ROW = /^((stp|swp|sip|scheme|folio|category|portfolio|client|investor)\s+)?(grand\s+)?(sub\s*)?total\b|^net\s+total|^overall/i;
  /* A transfer table is not a list of SIPs or holdings (14-12-2026): Finowise's Current Portfolio has an
     "STP Summary" (Folio | From Scheme Name | To Scheme Name | … | Frequency | Amount) below the holdings.
     Its "Scheme Name", "Frequency" and "Amount" made it look like a SIP table, so each STP came in as a
     SIP of the From scheme and the "STP Grand Total:" line as another. */
  const TRANSFER_HEAD = /^(from|to|source|target|destination)\s+(scheme|fund|plan)\b/;
  const TRANSFER_TITLE = /^\s*(stp|swp|systematic\s+transfer|systematic\s+withdrawal)\b/i;
  const CLIENT_HEADING = /^(?:client|investor|customer|account\s+holder|holder)(?:\s*name)?\s*[:\-–]\s*(.+?)(?:\s+(?:pan|client\s*(?:id|code)|ucc)(?:\s*no)?\s*[:\-–]\s*([A-Z0-9]+))?\s*$/i;
  const NAME_PAN = /^(?:(?:client|investor|customer)?\s*name\s*[:\-–]\s*)?([A-Za-z][A-Za-z .'&-]{1,80}?)\s*\(\s*([A-Z]{5}[0-9]{4}[A-Z])\s*\)\s*$/;
  const SECTION_END = /\b(transactions?|txn|trxn|realised|realized|redeemed|redemptions?|past|closed|sold|switch(es)?|capital gains?|dividend history|stp|swp|cash ?flows?|sip details|sip summary|systematic)\b/i;
  const TXN_HEADER = /\b(transaction|txn|trxn|tran(s)? type|purchase type|redemption|switch in|switch out)\b/;
  const reEsc = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

  function norm(text){
    let s = String(text == null ? '' : text).toLowerCase().replace(/&/g, ' ').replace(/\//g, ' ').replace(/\n/g, ' ');
    s = s.indexOf('%') >= 0 ? s.replace(/[()]/g, ' ') : s.replace(/\(.*?\)/g, ' ');
    s = s.replace(/[^a-z0-9% ]+/g, ' ').replace(/\b(pct|percent|percentage)\b/g, '%');
    return s.split(/\s+/).filter(Boolean).join(' ');
  }
  const EXACT_ONLY = new Set(['rate', 'var']);
  function matchField(header){
    const h = norm(header);
    if(!h || h.length > 60) return null;
    if(CUSTOM.has(h)) return CUSTOM.get(h);
    if(P.ignore.has(h)) return null;
    if(P.special){
      if(/\b(xirr|cagr)\b/.test(h)) return 'xirr';
      if(h.indexOf('%') >= 0 && /gain|return|ret|rtn|p l|pnl|chg|change/.test(h) && !/annuali[sz]ed/.test(h)) return 'return_pct';
    }
    let best = null, bestScore = 0;
    Object.keys(P.synonyms).forEach(field=>{
      P.synonyms[field].forEach(syn=>{
        let score;
        if(h === syn) score = 100 + syn.length;
        else if(EXACT_ONLY.has(syn)) return;          /* "rate" is a price only as a whole header, never inside "Coupon Rate" */
        else if(new RegExp('(^|\\s)' + reEsc(syn) + '(\\s|$)').test(h)) score = syn.length;
        else return;
        if(score > bestScore){ best = field; bestScore = score; }
      });
    });
    if(P.special && best === 'return_pct' && h.indexOf('%') < 0 && h.indexOf('xirr') < 0) best = 'gain_loss';
    return best;
  }
  function parseNumber(value){
    if(value === null || value === undefined || typeof value === 'boolean') return null;
    if(typeof value === 'number') return isFinite(value) ? value : null;
    let s = String(value).trim();
    if(!s || ['-','--','—','NA','N/A','nil'].indexOf(s) >= 0) return null;
    const negative = (s.charAt(0) === '(' && s.slice(-1) === ')') || (s.slice(-1) === '-' && s.length > 1);
    s = s.replace(/\(\s*\d{1,2}[-/.][A-Za-z0-9]{1,9}[-/.]\d{2,4}\s*\)/g, ' ').trim();
    // A date is not a number, however many digits it has.
    if(/^\d{4}-\d{2}-\d{2}$/.test(s) || /^\d{1,2}[-/][A-Za-z0-9]{1,9}[-/]\d{2,4}$/.test(s)) return null;
    s = s.replace(/\b(rs|inr|usd|cr|dr)\b\.?/gi, '').replace(/−/g, '-').replace(/[^\d.\-eE]/g, '');
    if(!s || s === '-' || s === '.') return null;
    const num = Number(s);
    if(!isFinite(num)) return null;
    return negative ? -Math.abs(num) : num;
  }
  const MONTHS = {jan:1,feb:2,mar:3,apr:4,may:5,jun:6,jul:7,aug:8,sep:9,oct:10,nov:11,dec:12};
  const pad = n => String(n).padStart(2, '0');
  function parseDate(value){
    const s = String(value == null ? '' : value).trim();
    if(!s) return null;
    let m = /^(\d{4})-(\d{2})-(\d{2})/.exec(s);
    if(m) return m[1] + '-' + m[2] + '-' + m[3];
    m = /^(\d{1,2})[-/. ]([A-Za-z]{3,9}|\d{1,2})[-/. ](\d{2,4})$/.exec(s);
    if(m){
      const mon = /\d/.test(m[2]) ? Number(m[2]) : MONTHS[m[2].slice(0, 3).toLowerCase()];
      let year = Number(m[3]);
      if(year < 100) year += 2000;
      if(mon) return year + '-' + pad(mon) + '-' + pad(Number(m[1]));
    }
    /* A bare Excel day count, from a cell the workbook did not style as a date. */
    if(/^\d{5}(\.\d+)?$/.test(s) && Number(s) > 20000 && Number(s) < 80000 && typeof xlsxSerialToDate === 'function')
      return xlsxSerialToDate(Math.floor(Number(s)));
    return s;
  }
  function inferAssetClass(name, isin, symbol, category){
    const n = ((name || '') + ' ' + (symbol || '')).toLowerCase();
    const i = (isin || '').toUpperCase();
    const sym = (symbol || '').toUpperCase();
    const c = (category || '').toLowerCase();
    if(/\bsgb|sovereign gold|gold bond/.test(n)) return 'Gold';
    if(/\betf\b|bees\b/.test(n) || c.indexOf('etf') >= 0) return 'ETF';
    if(/^INF[A-Z0-9]{9}$/.test(i) || /\b(fund|scheme|growth|idcw|dividend plan|direct plan|regular plan)\b/.test(n)) return 'Mutual Fund';
    if(/\b(bond|debenture|ncd|g-sec|gsec|t-bill|treasury)\b/.test(n)) return 'Debt';
    if(/\b(fd|fixed deposit)\b/.test(n) || /fixed deposit|\bfd\b/.test(c)) return 'Fixed Deposit';
    if(/\bpms\b|portfolio management/.test(c)) return 'PMS';
    if(/\baif\b|alternative investment/.test(c)) return 'AIF';
    if(/insurance|ulip/.test(c) || /\bulip\b/.test(n)) return 'Insurance';
    if(/\bnps\b|national pension/.test(c + ' ' + n)) return 'NPS';
    if(/bond|debt|debenture|ncd/.test(c) && c.indexOf('fund') < 0) return 'Debt';
    if(/\b(equity|stock|share)s?\b/.test(c) && c.indexOf('fund') < 0 && c.indexOf('mutual') < 0) return 'Equity';
    if(c.indexOf('mutual') >= 0 || c.indexOf('fund') >= 0) return 'Mutual Fund';
    if(/^INE[A-Z0-9]{9}$/.test(i) || /^[A-Z&-]{2,20}$/.test(sym || '-')) return 'Equity';
    return category ? String(category).trim().replace(/\b\w/g, ch=>ch.toUpperCase()) : 'Unclassified';
  }
  function findHeader(rows, maxScan){
    const scan = maxScan || (P.special ? 40 : 400);
    let best = null;
    let title = '';
    rows.slice(0, scan).forEach((row, idx)=>{
      /* the section title right above this row ("STP Summary", "SIP Summary"): a lone text cell */
      const filled = row.filter(c=>!blank(c));
      if(!filled.length) return;
      const above = title;
      title = filled.length === 1 && typeof filled[0] === 'string' && parseNumber(filled[0]) === null ? filled[0] : '';
      if(title) return;
      if(row.some(c=>typeof c === 'string' && TRANSFER_HEAD.test(norm(c))) || TRANSFER_TITLE.test(above)) return;
      const mapping = {}, used = new Set();
      row.forEach((cell, col)=>{
        const field = matchField(cell);
        if(field && !used.has(field)){ mapping[col] = field; used.add(field); }
      });
      const hasName = P.nameFields.some(f=>used.has(f));
      const hasAmount = P.amountFields.some(f=>used.has(f));
      const saysSip = used.has('frequency') || used.has('sip_day') || row.some(c=>/\bsip\b|instal/.test(norm(c)));
      /* A holdings table (current value, units, NAV) whose only "amount" is
         the money invested is not a list of SIPs: read as one, every holding
         became a SIP of its invested amount (NJ, 19-11-2026). */
      const holdingLike = row.some(c=>/current value|market value|no of unit|bal units|^units$|^nav$|cur nav/.test(norm(c)));
      const sipLike = P !== PROFILES.sip || saysSip || (!STRICT && !holdingLike);
      if(hasName && hasAmount && sipLike && Object.keys(mapping).length >= 2
         && (!best || Object.keys(mapping).length > Object.keys(best.mapping).length)){
        best = {index: idx, mapping};
      }
    });
    return best;
  }
  function readHeading(row, ctx){
    const cells = row.filter(c=>!blank(c)).map(c=>String(c).trim());
    const m = CLIENT_HEADING.exec(cells.join(' ')) || (cells.length && NAME_PAN.exec(cells[0].split(/\n/)[0].trim()));
    if(!m) return false;
    ctx.client = m[1].trim();
    ctx.clientId = m[2] || null;
    return true;
  }
  const SUMMARY_LABEL = 'All schemes (investor total)';
  function summaryMapping(row, mapping){
    if(P !== PROFILES.aum) return mapping;
    const fields = Object.values(mapping);
    const nameCol = Object.keys(mapping).find(c=>mapping[c] === 'security_name');
    const head = nameCol !== undefined ? norm(row[nameCol]) : '';
    const investorWise = nameCol !== undefined && (fields.indexOf('client_id') >= 0 || fields.indexOf('pan') >= 0) && fields.indexOf('client_name') < 0
      && /^(name|investor|investor name|client|client name|customer name)$/.test(head)
      && !['isin','identifier','quantity'].some(f=>fields.indexOf(f) >= 0);
    if(!investorWise) return mapping;
    const m = Object.assign({}, mapping, {[nameCol]: 'client_name'});
    Object.defineProperty(m, 'summary', {value: true});
    return m;
  }
  const isText = c => typeof c === 'string' && parseNumber(c) === null && !/^\d{4}-\d{2}-\d{2}$/.test(c.trim());
  function rowsToHoldings(rows, mapping, start, ctx){
    ctx = ctx || {};
    const holdings = [];
    for(const row of rows.slice(start)){
      if(row.every(blank)) continue;
      if(readHeading(row, ctx)) continue;
      const texts = row.filter(c=>!blank(c));
      if(texts.length <= 2 && texts.every(c=>typeof c === 'string' && parseNumber(c) === null) && SECTION_END.test(texts.join(' '))) break;
      const fieldCells = row.filter(c=>typeof c === 'string' && matchField(c)).length;
      if(fieldCells >= 3 && !row.some(c=>!blank(c) && !isText(c))){
        if(row.some(c=>typeof c === 'string' && TXN_HEADER.test(norm(c)))) break;
        const next = findHeader([row]);
        if(next){ mapping = summaryMapping(row, next.mapping); continue; }
        break;
      }
      const rec = {};
      P.fields.forEach(f=>{ rec[f] = null; });
      Object.keys(mapping).forEach(col=>{
        const field = mapping[col];
        const val = row[col];
        if(blank(val)) return;
        if(P.numeric.has(field)) rec[field] = parseNumber(val);
        else if(P.dates.has(field)) rec[field] = parseDate(val);
        else rec[field] = String(val).split(/\s+/).filter(Boolean).join(' ');
      });
      if(mapping.summary){
        if(!rec.client_name || row.some(c=>typeof c === 'string' && TOTAL_ROW.test(c.trim()))) continue;
        rec.level = 'summary'; rec.security_name = SUMMARY_LABEL;
      }
      let label = rec.security_name || rec.identifier || rec.isin || '';
      /* A client and an amount with the scheme or strategy left blank is
         still that client's money: it is kept, under a placeholder the
         upload renames to the platform and category ("NJ PMS"). Dropping it
         reported "no holdings" for a file full of them. */
      if(!label && P === PROFILES.aum && rec.client_name && !TOTAL_ROW.test(String(rec.client_name))
         && (rec.current_value !== null || rec.invested !== null)){
        rec.security_name = label = MA_UNNAMED_HOLDING;
      }
      if(!label || TOTAL_ROW.test(label) || P.synonyms.security_name.indexOf(norm(label)) >= 0) continue;
      if(!P.requiredAny.some(f=>rec[f] !== null)) continue;
      if(!rec.client_name && ctx.client){
        rec.client_name = ctx.client;
        rec.client_id = rec.client_id || ctx.clientId;
      }
      holdings.push(P.complete(rec));
    }
    return holdings;
  }
  function complete(rec){
    const q = rec.quantity;
    if(rec.invested === null && q !== null && rec.avg_cost !== null) rec.invested = round(q * rec.avg_cost, 2);
    /* no cost column, but the statement's own P&L ("Notional PNL"): what was put in is the holding's value less that gain */
    if(rec.invested === null && rec.current_value === null && q !== null && rec.current_price !== null && rec.gain_loss !== null)
      rec.current_value = round(q * rec.current_price, 2);
    if(rec.invested === null && rec.current_value !== null && rec.gain_loss !== null) rec.invested = round(rec.current_value - rec.gain_loss, 2);
    if(rec.current_value === null && q !== null && rec.current_price !== null) rec.current_value = round(q * rec.current_price, 2);
    if(rec.avg_cost === null && q && rec.invested !== null) rec.avg_cost = round(rec.invested / q, 4);
    if(rec.current_price === null && q && rec.current_value !== null) rec.current_price = round(rec.current_value / q, 4);
    if(rec.gain_loss === null && rec.current_value !== null && rec.invested !== null) rec.gain_loss = round(rec.current_value - rec.invested, 2);
    if(rec.return_pct === null && rec.gain_loss !== null && rec.invested) rec.return_pct = round(rec.gain_loss / rec.invested * 100, 2);
    rec.asset_class = inferAssetClass(rec.security_name, rec.isin, rec.identifier, rec.category);
    if(!rec.security_name) rec.security_name = rec.identifier || rec.isin;
    return rec;
  }
  PROFILES.aum.complete = complete;
  function tablesToHoldings(tables){
    let holdings = [];
    const ctx = {};
    for(const rows of tables){
      if(!rows.length) continue;
      const found = findHeader(rows);
      if(!found) continue;
      const mapping = summaryMapping(rows[found.index], found.mapping);
      rows.slice(0, found.index).forEach(r=>readHeading(r, ctx));
      holdings = holdings.concat(rowsToHoldings(rows, mapping, found.index + 1, ctx));
    }
    return holdings;
  }
  function reportDate(texts){
    /* "As on", "As of", and the run-together "Ason" of some broker statements ("Client Holding Ason 28/11/2026") */
    const re = /(?:as\s*on|as\s+of|as\s+at|statement\s+date|valuation\s+date|report\s+date|holding\s+date)[:\s]*(\d{1,2}[-/. ][A-Za-z0-9]{2,9}[-/. ]\d{2,4}|\d{4}-\d{2}-\d{2})/i;
    for(const t of texts){ const m = re.exec(t); if(m) return parseDate(m[1]); }
    return null;
  }
  function applyReportDate(rows, date){ if(date) rows.forEach(h=>{ h.as_of = h.as_of || date; }); }

  /* Excel, and everything else BOSS's reader opens. Its cells are strings
     with the holes of a sparse sheet; they are made dense here so a blank
     cell is a null, as the extractor expects. */
  async function extractExcel(file){
    const book = await workbookSheets(file);
    const tables = [], headerText = [], notes = [];
    let read = 0;
    book.sheets.forEach(s=>{
      if(/transaction|txn/i.test(s.name || '')) return;
      read++;
      const rows = (s.rows || []).map(r=>Array.from(r || [], v=>(v === undefined || v === '') ? null : v));
      tables.push(rows);
      rows.slice(0, 15).forEach(r=>headerText.push(r.filter(c=>!blank(c)).join(' ')));
    });
    const holdings = tablesToHoldings(tables);
    applyReportDate(holdings, reportDate(headerText));
    if(read > 1) notes.push(read + ' sheets scanned');
    return {holdings, notes};
  }

  /* PDFs have no tables, only positioned text: words are grouped into lines
     by their height on the page, and into cells where the gap between
     words is large. */
  function pageLines(items){
    const words = items.filter(it=>it.str && it.str.trim())
      .map(it=>({text: it.str, x: it.transform[4], y: it.transform[5], w: it.width, h: Math.abs(it.transform[3]) || 8}));
    words.sort((a, b)=>b.y - a.y || a.x - b.x);
    const lines = [];
    for(const w of words){
      const line = lines.find(l=>Math.abs(l.y - w.y) <= Math.max(2, w.h * 0.4));
      if(line) line.words.push(w); else lines.push({y: w.y, words: [w]});
    }
    return lines.map(l=>{
      l.words.sort((a, b)=>a.x - b.x);
      const cells = [];
      for(const w of l.words){
        const prev = cells[cells.length - 1];
        const gap = prev ? w.x - prev.x1 : Infinity;
        if(prev && gap < w.h * 0.9){
          prev.text += (gap > w.h * 0.15 ? ' ' : '') + w.text;
          prev.x1 = w.x + w.w;
        } else cells.push({text: w.text, x0: w.x, x1: w.x + w.w});
      }
      cells.forEach(c=>{ c.text = c.text.trim(); });
      cells.y = l.y; cells.h = Math.max(...l.words.map(w=>w.h));
      return cells;
    });
  }
  /* A holding whose name wraps onto two or three lines prints its figures
     on one of them and its name on another, a line above or below. Those
     halves are put back together; a name-only line with no figures near it
     is a wrapped tail and is dropped. */
  function joinWrapped(rows, mapping){
    const fieldCol = f => Object.keys(mapping).find(k=>mapping[k] === f);
    const nameCol = fieldCol('security_name');
    const valCols = ['current_value', 'invested', 'quantity'].map(fieldCol).filter(x=>x !== undefined);
    if(nameCol === undefined || !valCols.length) return rows.map(r=>r.row);
    const nameOf = r => String(r.row[nameCol] == null ? '' : r.row[nameCol]).replace(/^\d{1,3}\s+/, '').trim();
    const hasName = r => /[A-Za-z]{2,}/.test(nameOf(r));
    const hasVal = r => valCols.some(i=>parseNumber(r.row[i]) !== null);
    const near = (a, b) => a && b && Math.abs(a.y - b.y) <= 3 * Math.max(a.h || 8, b.h || 8);
    const out = [];
    let pendVal = null, pendName = null;
    rows.forEach(r=>{
      // A Total line is never half of a holding.
      if(r.row.some(c=>/^(grand\s+|sub\s*)?total\b/i.test(String(c == null ? '' : c).trim()))){ out.push(r.row); pendVal = pendName = null; return; }
      const n = hasName(r), v = hasVal(r);
      // "1 Coal India Limited": the serial number printed under "Sr." is not part of the name.
      if(n && v){ const row = r.row.slice(); row[nameCol] = nameOf(r); out.push(row); pendVal = pendName = null; return; }
      if(v){
        if(near(pendName, r)){ const row = r.row.slice(); row[nameCol] = nameOf(pendName); out.push(row); pendName = null; }
        else pendVal = r;
        return;
      }
      if(n){
        if(near(pendVal, r)){ const row = pendVal.row.slice(); row[nameCol] = nameOf(r); out.push(row); pendVal = null; }
        else pendName = r;
        return;
      }
      out.push(r.row);
    });
    return out;
  }
  function alignToColumns(cells, columns){
    const row = new Array(columns.length).fill(null);
    /* A page laid out in two halves (a sector table beside the holdings)
       puts both on one line: text wholly outside the table's own width
       belongs to the other half and is left out. */
    const left = Math.min(...columns.map(c=>c.x0)), right = Math.max(...columns.map(c=>c.x1));
    const pad = Math.max(24, (right - left) * 0.08);
    for(const c of cells){
      if(c.x1 < left - pad || c.x0 > right + pad) continue;
      let bestCol = -1, bestScore = -Infinity;
      columns.forEach((col, i)=>{
        const overlap = Math.min(c.x1, col.x1) - Math.max(c.x0, col.x0);
        const dist = Math.abs((c.x0 + c.x1) / 2 - (col.x0 + col.x1) / 2);
        const score = overlap > 0 ? 1000 + overlap : -dist;
        if(score > bestScore){ bestScore = score; bestCol = i; }
      });
      /* Two figures under one heading — "Mkt Value %Assets" printed as a
         single caption — are two columns, not one number: 22,815 and
         1.14% must not run together into 228151.14. The first is kept. */
      const isFig = t => /^[(\-−]?[₹$]?\s*[\d,]+(\.\d+)?\s*%?\)?$/.test(String(t).trim());
      if(row[bestCol] !== null && isFig(row[bestCol]) && isFig(c.text)) continue;
      row[bestCol] = row[bestCol] === null ? c.text : row[bestCol] + ' ' + c.text;
    }
    return row;
  }
  async function extractPdf(buffer, password){
    const lib = await maLoadPdfJs();
    /* Text is all that is read. isEvalSupported off keeps pdf.js from ever
       compiling a font program, which text extraction has no use for. */
    const pdf = await lib.getDocument({data: new Uint8Array(buffer), password: password || undefined,
      isEvalSupported: false}).promise;
    const notes = [], texts = [];
    let columns = null, mapping = null, holdings = [], block = [];
    const ctx = {};
    const flush = () => {
      if(block.length && mapping) holdings = holdings.concat(rowsToHoldings(joinWrapped(block, mapping), mapping, 0, ctx));
      block = [];
    };
    for(let p = 1; p <= pdf.numPages; p++){
      const page = await pdf.getPage(p);
      const content = await page.getTextContent();
      const lines = pageLines(content.items);
      texts.push(lines.map(cells=>cells.map(c=>c.text).join(' ')).join('\n'));
      for(const cells of lines){
        const raw = cells.map(c=>c.text);
        const header = findHeader([raw]);
        if(header){ flush(); columns = cells; mapping = header.mapping; }
        else if(!readHeading(raw, ctx) && columns) block.push({row: alignToColumns(cells, columns), y: cells.y, h: cells.h});
      }
      flush();
    }
    if(!texts.some(t=>t.trim())) notes.push('PDF has no text layer (scanned image); holdings could not be read');
    applyReportDate(holdings, reportDate(texts.slice(0, 2)));
    return {holdings, notes};
  }

  /* Every page's text as pdf.js gives it — each word with where it sits —
     and as lines of cells, for the readers of statements whose layout is
     known (MaStatements). */
  async function pdfPages(buffer, password){
    const lib = await maLoadPdfJs();
    const pdf = await lib.getDocument({data: new Uint8Array(buffer), password: password || undefined,
      isEvalSupported: false}).promise;
    const pages = [];
    for(let p = 1; p <= pdf.numPages; p++){
      const content = await (await pdf.getPage(p)).getTextContent();
      const items = content.items.filter(it=>it.str && it.str.trim())
        .map(it=>({text: it.str.trim(), x: it.transform[4], y: it.transform[5], w: it.width, h: Math.abs(it.transform[3]) || 8}));
      pages.push({items, lines: pageLines(content.items)});
    }
    return pages;
  }
  /* kind: 'aum' (holdings) or 'sip' (SIP registrations). */
  async function extract(file, buffer, format, password, kind, strict){
    P = PROFILES[kind] || PROFILES.aum;
    STRICT = !!strict;
    CUSTOM = new Map();
    maColumnNames().forEach(c=>{
      if((c.kind === 'both' || c.kind === (P === PROFILES.sip ? 'sip' : 'aum')) && P.fields.indexOf(c.field) >= 0) CUSTOM.set(norm(c.heading), c.field);
    });
    return format === 'pdf' ? extractPdf(buffer, password) : extractExcel(file);
  }
  function matchFieldFor(header, kind){ P = PROFILES[kind || 'aum']; CUSTOM = new Map(); return matchField(header); }
  return {extract, pdfPages, matchField: matchFieldFor, parseNumber, parseDate, inferAssetClass, completeSip, norm,
    fields: {aum: AUM_FIELDS, sip: SIP_FIELDS, details: DETAIL_FIELDS}};
})();

let _maPdf = null;
function maLoadPdfJs(){
  const have = window.pdfjsLib || window['pdfjs-dist/build/pdf'];
  if(have) return Promise.resolve(have);
  if(_maPdf) return _maPdf;
  _maPdf = new Promise((resolve, reject)=>{
    const s = document.createElement('script');
    s.src = '/lib/pdfjs/pdf.min.js';
    s.onload = ()=>{
      const lib = window.pdfjsLib || window['pdfjs-dist/build/pdf'];
      if(!lib){ _maPdf = null; reject(new Error('The PDF reader did not start.')); return; }
      lib.GlobalWorkerOptions.workerSrc = '/lib/pdfjs/pdf.worker.min.js';
      resolve(lib);
    };
    s.onerror = ()=>{ _maPdf = null; reject(new Error('The PDF reader could not be loaded.')); };
    document.head.appendChild(s);
  });
  return _maPdf;
}

/* =====================================================================
   STATEMENTS WHOSE LAYOUT IS KNOWN

   A PMS or advisory statement is a client's portfolio account, not a list
   of schemes they chose: what they put in is a figure for the whole
   account (Contribution, Net) and what it is worth is another (Portfolio
   Value, Current Strategy Value). Read stock by stock, as the general PDF
   reader does, the account came in with no amount invested — so the
   review showed its whole value as gain — and without the cash, debt and
   dividends that are part of its value. On the Ametra factsheet a name
   that wraps onto two lines also sent each value one stock down.

   So these are read as the platform lays them out: one line per account,
   with the statement's own invested, value, gain, inception date and
   returns, and the holdings and sector split kept on that line. The
   general reader still takes every other PDF.
   ===================================================================== */
const MaStatements = (function(){
  const num = t => MaExtract.parseNumber(t);
  const isNum = t => /^[(\-−]?[₹]?\s*[\d,]+(\.\d+)?\)?$/.test(String(t || '').trim());
  const isPct = t => /^-?\d+(\.\d+)?\s*%$/.test(String(t || '').trim());
  const date = t => { const d = typeof impDate === 'function' ? impDate(String(t || '').trim()) : MaExtract.parseDate(t); return d || null; };
  const round2 = n => Math.round(n * 100) / 100;
  const textOf = page => page.lines.map(l=>l.map(c=>c.text).join(' ')).join('\n');
  /* The cell that matches, and the one after it on the same line. */
  function cellAfter(page, re, opts){
    opts = opts || {};
    for(const line of page.lines){
      for(let i = 0; i < line.length; i++){
        const m = re.exec(line[i].text);
        if(!m) continue;
        if(opts.x0 !== undefined && line[i].x0 > opts.x0) continue;
        const inCell = (m[1] || '').trim();
        if(inCell) return {text: inCell, line, i};
        for(let j = i + 1; j < line.length; j++){
          if(opts.before !== undefined && line[j].x0 >= opts.before) break;
          if(/^\*+$/.test(line[j].text) || (opts.numeric && !isNum(line[j].text))) continue;
          return {text: line[j].text.replace(/\*+$/, '').trim(), line, i: j};
        }
      }
    }
    return null;
  }
  function joinParts(parts){
    return parts.reduce((s, p)=>!s ? p : /-$/.test(s) ? s + p : s + ' ' + p, '').replace(/\s+/g, ' ').trim();
  }

  /* ---- Ametra: one PMS account per page ---- */
  function ametraPage(page){
    const txt = textOf(page);
    if(!/AMETRA INVESTMENT MANAGERS/i.test(txt) || !/Portfolio Summary/i.test(txt)) return null;
    /* The holdings heading, from the words themselves: Sr. · Security ·
       Sector, on one line, in the right-hand column. */
    const secIt = page.items.find(it=>/^Security$/i.test(it.text));
    const sectorIt = secIt && page.items.filter(it=>/^Sector$/i.test(it.text) && Math.abs(it.y - secIt.y) < 2 && it.x > secIt.x)
      .sort((a, b)=>a.x - b.x)[0];
    if(!secIt || !sectorIt) return null;
    const srIt = page.items.filter(it=>/^Sr\.?$/i.test(it.text) && Math.abs(it.y - secIt.y) < 2 && it.x < secIt.x).sort((a, b)=>b.x - a.x)[0];
    const split = (srIt ? srIt.x : secIt.x - 18) - 2;
    const left = {before: split};
    const field = re => { const c = cellAfter(page, re, left); return c ? c.text : ''; };
    const account = field(/^Account:\s*(.*)$/i);
    const parts = account.split(/\s+-\s+/);
    const accountNo = (parts[0] || '').trim();
    const code = parts.length > 2 ? parts[parts.length - 1].trim() : '';
    const name = (parts.length > 2 ? parts.slice(1, -1) : parts.slice(1)).join(' - ').trim();
    const amount = re => { const c = cellAfter(page, re, Object.assign({numeric: true}, left)); return c ? num(c.text) : null; };
    const contribution = amount(/^Contribution$/i), withdrawal = amount(/^Withdrawal$/i);
    const profit = amount(/^Profit\s*\/\s*Loss$/i), value = amount(/^Portfolio Value\b.*$/i);
    const asOf = date((/As of:\s*([\d\/.\-]+)/i.exec(txt) || [])[1]);
    /* TWRR: the Portfolio line, then the benchmark's (its name can wrap). */
    const perf = page.lines.findIndex(l=>l.some(c=>/^Performance\s*\(TWRR\)/i.test(c.text) && c.x0 < split));
    const pctsOf = l => l.filter(c=>c.x0 < split && (isPct(c.text) || c.text === '-')).map(c=>c.text === '-' ? null : num(c.text));
    let twrr = null, bench = null;
    if(perf >= 0){
      /* The holdings on the right share these lines, so only the left
         column is read, and a benchmark name that wraps ("NSE Multi Asset"
         / "Index 2") is put back together from the lines round it. */
      const leftText = l => l.filter(c=>c.x0 < split && !isPct(c.text) && c.text !== '-').map(c=>c.text);
      for(let k = perf + 1; k < Math.min(page.lines.length, perf + 30); k++){
        const l = page.lines[k];
        if(leftText(l).some(t=>/returns are after/i.test(t))) break;
        const p = pctsOf(l);
        if(p.length < 4) continue;
        const label = joinParts(leftText(l));
        const v = {m1: p[0], m3: p[1], y1: p[2], sinceInception: p[3]};
        if(!twrr && /^Portfolio$/i.test(label)){ twrr = v; continue; }
        if(twrr && !bench){
          const near = d => { const x = page.lines[k + d]; return x && !pctsOf(x).length ? leftText(x).filter(t=>!/^(1m|3m|1y|since|\d\d\/\d\d\/\d\d)$/i.test(t)) : []; };
          bench = Object.assign({name: joinParts((label ? [] : near(-1)).concat([label], near(1).length === 1 ? near(1) : []).filter(Boolean))}, v);
          break;
        }
      }
    }
    /* Sector allocation: sr · sector · %, a long sector wrapping on to the next line. */
    const sectors = [];
    const secHead = page.lines.findIndex(l=>l.some(c=>/^Sector Allocation$/i.test(c.text) && c.x0 < split));
    if(secHead >= 0){
      for(let k = secHead + 1; k < page.lines.length; k++){
        const l = page.lines[k].filter(c=>c.x0 < split);
        if(!l.length) continue;
        if(l.some(c=>/^Total$/i.test(c.text))) break;
        if(l.some(c=>/^Sr\.?$/i.test(c.text))) continue;
        const pct = l.length && isPct(l[l.length - 1].text) ? num(l[l.length - 1].text) : null;
        const words = l.filter(c=>!isPct(c.text)).map(c=>c.text).filter((t, i)=>!(i === 0 && /^\d{1,3}$/.test(t)));
        if(pct !== null) sectors.push({sector: joinParts(words), pct});
        else if(sectors.length && words.length) sectors[sectors.length - 1].sector = joinParts([sectors[sectors.length - 1].sector].concat(words));
      }
    }
    /* Holdings, from the words themselves. Each line has a serial number
       printed half-way down its row; the values sit at the top of the row
       and the name and sector wrap around the middle, so a value is matched
       to its row by order and a word by the serial nearest it. */
    const holdings = [];
    const hy = secIt.y;
    const right = page.items.filter(it=>it.x >= split - 1 && it.y < hy - 1);
    const totalIt = right.filter(it=>/^Total$/i.test(it.text)).sort((a, b)=>b.y - a.y)[0];
    const body = right.filter(it=>!totalIt || it.y > totalIt.y + 1);
    const xSec = secIt.x, xSector = sectorIt.x;
    const serials = [], vals = [], pcts = [], words = [];
    body.forEach(it=>{
      const t = it.text;
      if(it.x < xSec - 1 && /^\d{1,3}$/.test(t)) serials.push(it);
      else if(it.x >= xSector - 1 && isPct(t)) pcts.push(it);
      else if(it.x >= xSector - 1 && isNum(t)) vals.push(it);
      else if(it.x < xSec - 1 && /^(\d{1,3})\s+(.+)$/.test(t)){
        const m = /^(\d{1,3})\s+(.+)$/.exec(t);
        serials.push(Object.assign({}, it, {text: m[1]}));
        words.push(Object.assign({}, it, {text: m[2], x: xSec}));
      }
      else words.push(it);
    });
    const top = (a, b) => b.y - a.y;
    serials.sort(top); vals.sort(top); pcts.sort(top);
    serials.forEach((s, i)=>holdings.push({sr: Number(s.text), y: s.y, vy: null, name: [], sector: [], value: null, pct: null}));
    const nearest = it => holdings.reduce((best, h)=>!best || Math.abs(h.y - it.y) < Math.abs(best.y - it.y) ? h : best, null);
    if(vals.length === holdings.length) vals.forEach((v, i)=>{ holdings[i].value = num(v.text); holdings[i].vy = v.y; });
    else vals.forEach(v=>{ const h = nearest(v); if(h && h.value === null){ h.value = num(v.text); h.vy = v.y; } });
    if(pcts.length === holdings.length) pcts.forEach((v, i)=>{ holdings[i].pct = num(v.text); });
    /* A sector starts on its row's value line and runs down from there, so a
       sector word belongs to the last row whose value is at or above it. */
    const sectorRow = w => {
      let h = null;
      holdings.forEach(x=>{ if(x.vy !== null && x.vy >= w.y - 1.5 && (!h || x.vy < h.vy)) h = x; });
      return h || nearest(w);
    };
    words.sort((a, b)=>top(a, b) || a.x - b.x).forEach(w=>{
      const h = w.x >= xSector - 1 ? sectorRow(w) : nearest(w); if(!h) return;
      (w.x >= xSector - 1 ? h.sector : h.name).push(w.text);
    });
    /* A name printed so close to its sector that the two came as one word
       ("… 25Mar2028 Fixed Income"): the sector is taken back off the end. */
    const known = sectors.map(x=>x.sector).filter(Boolean).sort((a, b)=>b.length - a.length);
    holdings.forEach(h=>{
      if(h.sector.length) return;
      const nm = joinParts(h.name);
      const k = known.find(x=>nm.toLowerCase().endsWith(' ' + x.toLowerCase()));
      if(k){ h.name = [nm.slice(0, nm.length - k.length).trim()]; h.sector = [k]; }
    });
    const list = holdings.map(h=>({sr: h.sr, security: joinParts(h.name), sector: joinParts(h.sector), value: h.value, pct: h.pct}))
      .filter(h=>h.security || h.value !== null);
    const strategy = field(/^Strategy:\s*(.*)$/i);
    if(!accountNo && !name) return null;
    const invested = contribution !== null ? round2(contribution - (withdrawal || 0)) : null;
    const gain = value !== null && invested !== null ? round2(value - invested) : profit;
    return {client_name: name, client_id: accountNo || null, security_name: strategy || 'Ametra PMS', identifier: accountNo || null,
      category: 'PMS', asset_class: 'PMS', invested, current_value: value, gain_loss: gain,
      return_pct: invested ? round2(gain / invested * 100) : null, xirr: null,
      start_date: date(field(/^Inception Date:\s*(.*)$/i)), as_of: asOf,
      extra: {format: 'ametra_pms', platformClientCode: accountNo, distributorCode: code, strategy,
        portfolioManager: field(/^Portfolio Manager:\s*(.*)$/i), contribution, withdrawal, profitLoss: profit,
        twrr, benchmark: bench, sectors, holdings: list,
        holdingsTotal: round2(list.reduce((n, h)=>n + (h.value || 0), 0))}};
  }
  function ametra(pages){
    if(!pages.some(p=>/AMETRA INVESTMENT MANAGERS/i.test(textOf(p)))) return null;
    const rows = pages.map(ametraPage).filter(Boolean);
    if(!rows.length) return null;
    const notes = ['Read as the Ametra PMS factsheet: ' + rows.length + ' account' + (rows.length === 1 ? '' : 's') + ' ('
      + rows.map(r=>r.security_name + ' ' + (r.identifier || '')).join(', ') + '), each with what was put in, what it is worth and its holdings'];
    rows.forEach(r=>{
      const h = r.extra.holdings;
      if(h.length && h.some(x=>x.value === null)) notes.push(r.identifier + ': ' + h.filter(x=>x.value === null).length + ' holding(s) without a value');
    });
    if(rows[0].as_of) notes.push('as on ' + fmtDate(rows[0].as_of));
    return {id: 'ametra_pms', label: 'Ametra PMS factsheet', rows, notes};
  }

  /* ---- PhillipCapital Cosmos: one advisory account ---- */
  function philip(pages){
    const all = pages.map(textOf).join('\n');
    if(!/PhillipCapital|Phillip\s*Capital/i.test(all) || !/Current Strategy Value/i.test(all)) return null;
    const p1 = pages.find(p=>/Current Strategy Value/i.test(textOf(p)));
    const f = re => { const c = cellAfter(p1, re); return c ? c.text : ''; };
    const amt = re => { const c = cellAfter(p1, re, {numeric: true}); return c ? num(c.text) : null; };
    const name = f(/^Name\s*:?\s*(.*)$/i).replace(/\*+/g, '').trim();
    const accountNo = f(/^Number\s*:?\s*(.*)$/i).replace(/\*+/g, '').trim();
    const initial = amt(/^Initial\s*:?$/i), additions = amt(/^Additions\s*:?$/i), withdrawals = amt(/^Withdrawals\s*:?$/i);
    const net = amt(/^Net\s*:?$/i);
    const value = amt(/^Current Strategy Value/i), gainStated = amt(/^Total Gain\s*\/\s*Loss/i);
    const invested = net !== null ? net : (initial !== null ? round2(initial + (additions || 0) - (withdrawals || 0)) : null);
    const pctAfter = re => { const c = cellAfter(p1, re); return c ? num(String(c.text).replace(/\*/g, '')) : null; };
    const holdings = [];
    pages.forEach(p=>p.lines.forEach(l=>{
      const iIsin = l.findIndex(c=>/^IN[A-Z0-9]{10}$/.test(c.text));
      if(iIsin < 1) return;
      const before = l.slice(0, iIsin).map(c=>c.text), after = l.slice(iIsin + 1).map(c=>c.text).filter(isNum);
      if(after.length < 2) return;
      let sr = null, symbol = '', scrip = '';
      if(before.length >= 3){ sr = before[0]; symbol = before[1]; scrip = before.slice(2).join(' '); }
      else if(before.length === 2){ const m = /^(\d+)\s+(\S+)$/.exec(before[0]); if(m){ sr = m[1]; symbol = m[2]; } else symbol = before[0]; scrip = before[1]; }
      else scrip = before[0];
      holdings.push({sr: Number(sr) || null, symbol, scrip, isin: l[iIsin].text, qty: num(after[0]),
        rate: after.length >= 3 ? num(after[after.length - 2]) : null, value: num(after[after.length - 1])});
    }));
    if(!name && !accountNo) return null;
    const gain = value !== null && invested !== null ? round2(value - invested) : gainStated;
    const row = {client_name: name, client_id: accountNo || null, security_name: 'COSMOS Investment Advisory', identifier: accountNo || null,
      category: 'Advisory portfolio', asset_class: 'Equity', invested, current_value: value, gain_loss: gain,
      return_pct: invested ? round2(gain / invested * 100) : null, xirr: null,
      start_date: date(f(/^Activation Date\s*:?$/i)), as_of: date(f(/^Report Date\b\s*:?$/i)),
      extra: {format: 'philip_cosmos', platformClientCode: accountNo, plan: f(/^Plan\s*:?$/i), initial, additions, withdrawals, net,
        stocksValue: amt(/^Valuation of Stocks$/i), debtValue: amt(/^Value of Debt Instrument$/i), cash: amt(/^Cash$/i),
        dividend: amt(/^Dividend$/i), gainStated, twrr: pctAfter(/^Portfolio Performance/i),
        benchmark: f(/^Benchmark\s*:$/i), benchmarkTwrr: pctAfter(/^Benchmark Performance/i), holdings,
        holdingsTotal: round2(holdings.reduce((n, h)=>n + (h.value || 0), 0))}};
    const notes = ['Read as the PhillipCapital COSMOS Investment Advisory report for ' + (name || accountNo) + ' (' + accountNo + '): '
      + money(invested || 0) + ' invested, ' + money(value || 0) + ' current strategy value — ' + holdings.length + ' stocks plus debt, cash and dividends'];
    if(row.extra.stocksValue !== null && Math.abs(row.extra.holdingsTotal - row.extra.stocksValue) > 1)
      notes.push('the stock lines add up to ' + money(row.extra.holdingsTotal) + ', not the ' + money(row.extra.stocksValue) + ' the report gives');
    if(gainStated !== null && gain !== null && Math.abs(gainStated - gain) > 1)
      notes.push('the report states a gain of ' + money(gainStated) + '; value less net invested is ' + money(gain));
    if(row.as_of) notes.push('as on ' + fmtDate(row.as_of));
    return {id: 'philip_cosmos', label: 'PhillipCapital COSMOS report', rows: [row], notes};
  }

  async function read(buffer, password){
    const pages = await MaExtract.pdfPages(buffer, password);
    return ametra(pages) || philip(pages);
  }
  return {read};
})();

/* =====================================================================
   THE PLATFORMS, THE UPLOADS AND THEIR ROWS
   ===================================================================== */
function maPlatforms(opts){
  if(typeof itSyncCategories === 'function') itSyncCategories();
  const all = maPlatformsAll();
  if(opts && opts.all) return all;
  /* A platform, or a whole category, switched off in Setup › Import templates leaves the upload pages; its data stays. */
  return all.filter(p=>!p.inactive && (typeof itCategoryActive !== 'function' || itCategoryActive(p.product)));
}
function maPlatformsAll(){
  const cfg = (typeof DB !== 'undefined' && DB.config && DB.config.assetPlatforms) || null;

  const out = [];
  MA_DEFAULT_PLATFORMS.forEach(([product, names])=>names.forEach(name=>out.push({id: maKey(product + ' ' + name).replace(/\s+/g, '-'), name, product})));
  if(!(Array.isArray(cfg) && cfg.length)) return out;
  /* A platform list saved from the Upload page is the defaults plus what the firm added (nothing
     can be removed), so a default it lacks was added to BOSS later — Mutual Funds · Motilal Oswal
     (25-11-2026) — and is shown after the saved ones. */
  const have = new Set(cfg.map(p=>p && p.id));
  return cfg.concat(out.filter(p=>!have.has(p.id)));
}
function maUploads(){ return (DB.assetUploads || []).filter(u=>u && !u.deletedAt); }
function maRowsOf(u){ const v = DB[maRowsKey(u.id)]; return Array.isArray(v) ? v : []; }

/* Every upload's rows into DB, under the upload's own key. Called by
   loadAll(); only the keys not already held are fetched. */
async function maLoadRows(){
  const ups = maUploads();
  const want = new Set(ups.map(u=>maRowsKey(u.id)));
  Object.keys(DB).forEach(k=>{ if(maIsRowsKey(k) && !want.has(k)) delete DB[k]; });
  const missing = ups.filter(u=>!Array.isArray(DB[maRowsKey(u.id)]));
  for(let i = 0; i < missing.length; i += 8){
    await Promise.all(missing.slice(i, i + 8).map(async u=>{ DB[maRowsKey(u.id)] = await sget(maRowsKey(u.id), []); }));
  }
  MA.cache = null;
}

/* ---- which BOSS client a row belongs to ------------------------------
   The client's own record when the row can be tied to one — by the client
   the upload was made for, then PAN, then name (only when one client has
   it). A row that matches nobody is still somebody: it is kept under its
   PAN, or under its name, and shows on these screens as it was uploaded. */
function maClientIndex(){
  const clients = (DB.clients || []).filter(c=>c && !c.deletedAt);
  const byId = new Map(clients.map(c=>[c.id, c]));
  /* A row uploaded against a client since merged into another is that other client. */
  if(typeof cmRedirects === 'function'){
    const to = cmRedirects();
    Object.keys(to).forEach(old=>{ if(!byId.has(old) && byId.has(to[old])) byId.set(old, byId.get(to[old])); });
  }
  return Object.assign(impClientIndex(clients), {byId});
}
function maResolver(allRows){
  const idx = maClientIndex();
  /* A name that was only ever seen with one PAN is that PAN. */
  const pansOfName = new Map();
  allRows.forEach(r=>{
    const p = maPanOf(r.pan || r.client_id);
    const n = maKey(r.client_name);
    if(p && n){ if(!pansOfName.has(n)) pansOfName.set(n, new Set()); pansOfName.get(n).add(p); }
  });
  const memo = new Map();
  return r=>{
    const pan = maPanOf(r.pan || r.client_id);
    const memoKey = (r.cid || '') + '|' + (pan || '') + '|' + maKey(r.client_name);
    if(memo.has(memoKey)) return memo.get(memoKey);
    let out = null;
    const hit = c => ({ck: 'c:' + c.id, clientId: c.id, name: c.cmsName || r.client_name || MA_UNASSIGNED, pan: maPanOf(c.pan) || pan});
    if(r.cid && idx.byId.has(r.cid)) out = hit(idx.byId.get(r.cid));
    if(!out && pan){ const h = idx.byPan.get(pan) || []; if(h.length === 1) out = hit(h[0]); }
    const nm = maKey(r.client_name);
    if(!out && nm && nm !== maKey(MA_UNASSIGNED) && !pan){
      const h = idx.byName.get(nm) || []; if(h.length === 1) out = hit(h[0]);
    }
    if(!out){
      let p = pan;
      if(!p && nm && pansOfName.has(nm) && pansOfName.get(nm).size === 1) p = Array.from(pansOfName.get(nm))[0];
      if(p){
        const h = idx.byPan.get(p) || [];
        out = h.length === 1 ? hit(h[0]) : {ck: 'p:' + p, clientId: '', name: maTidy(r.client_name) || MA_UNASSIGNED, pan: p};
      } else out = {ck: 'n:' + (nm || maKey(MA_UNASSIGNED)), clientId: '', name: maTidy(r.client_name) || MA_UNASSIGNED, pan: null};
    }
    memo.set(memoKey, out);
    return out;
  };
}

/* =====================================================================
   WHAT THE SCREENS SHOW: THE NEWEST VERSION OF EACH

   The firm's rule, as the original system's views had it:
     · a holding is one client + category + platform (MF: any platform,
       because two platforms report the same folio) + identifier + ISIN or
       name, and the newest upload holding it wins;
     · an investor-total row (a report with no schemes) counts only when
       no scheme rows exist for that client + category + platform;
     · a SIP is the same rule as a holding.
   ===================================================================== */
/* (03-12-2026) The plan and the option stay in the key. "HSBC Value Fund Reg Gr" and "HSBC Value Fund Reg
   IDCW" on one folio are two schemes, not one written two ways; nor are Regular and Direct. The words are
   still taken out of the name so "Reg Gr" and "Regular Plan - Growth Option" match, and put back as a tag:
   r/d for the plan, g/i/b for growth, IDCW (dividend, payout, reinvestment) or bonus. */
function maPlanTag(n){
  const s = ' ' + String(n || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ') + ' ';
  const plan = /\s(dir|direct)\s/.test(s) ? 'd' : 'r';
  const opt = /idcw|\s(div|dividend|dividends|payout|reinvest|reinvestment)\s|income distribution/.test(s) ? 'i'
    : /\sbonus\s/.test(s) ? 'b' : 'g';
  return '~' + plan + opt;
}
/* A scheme's name without the words platforms spell differently — plus its plan and option. */
function maSchemeKey(n){
  const base = maKey(String(n || '').toLowerCase().replace(/\(\s*sip[^)]*\)/g, ' ').replace(/[^a-z0-9 ]+/g, ' ')
    .replace(/\b(fund|scheme|plan|option|reg|regular|dir|direct|gr|growth|idcw|div|dividend|payout|reinvestment|the|of|and)\b/g, ' ')).replace(/\s+/g, '');
  return base ? base + maPlanTag(n) : '';
}
function maState(){
  const c = MA.cache;
  if(c && c.uploadsRef === DB.assetUploads && c.clientsRef === DB.clients && c.nUp === (DB.assetUploads || []).length
     && c.nCl === (DB.clients || []).length && Date.now() - c.at < 1500) return c;
  const ups = maUploads();
  const all = [];
  ups.forEach(u=>maRowsOf(u).forEach(r=>{
    Object.defineProperty(r, '_u', {value: u, enumerable: false, writable: true, configurable: true});
    all.push(r);
  }));
  /* A holding from a file that gave only the scheme code takes the name a
     later CAMS / KFintech file taught (maRtaLearn) — shown, never rewritten. */
  const rtaNames = typeof maRtaNames === 'function' ? maRtaNames() : {};
  all.forEach(r=>{ const x = r.extra; if(x && x.codeOnly && x.schemeCode && rtaNames[String(x.schemeCode).toUpperCase()]) r.security_name = rtaNames[String(x.schemeCode).toUpperCase()]; });
  const who = maResolver(all);
  all.forEach(r=>{
    const w = who(r);
    Object.defineProperty(r, '_c', {value: w, enumerable: false, writable: true, configurable: true});
  });
  const holdRows = all.filter(r=>r._u.kind !== 'sip');
  const sipRows = all.filter(r=>r._u.kind === 'sip');
  const idKey = r => r._c.ck + '|' + r.product + '|' + (r.product === 'MF' ? '' : r.platform_key) + '|'
    + String(r.identifier || '').toLowerCase() + '|' + (String(r.isin || '').toUpperCase() || String(r.security_name || '').toLowerCase());
  const newest = (rows, keyOf) => {
    const best = new Map();
    rows.forEach(r=>{ const k = keyOf(r), s = r._u.seq || 0; if(!best.has(k) || s > best.get(k)) best.set(k, s); });
    return rows.filter(r=>(r._u.seq || 0) === best.get(keyOf(r)));
  };
  /* A holding removed by hand is a newer row marked removed: it wins the
     "newest" contest for its holding, and then shows as nothing. */
  /* The same holding or SIP written two ways — one file gave the ISIN and
     "Multi - Asset … Regular Plan - Growth Option", another no ISIN and
     "Multi Asset … Reg Plan Gr" — on the same folio is one, not two: the
     newest stands. A SIP is the same only with the same start and amount
     too, because one folio can carry two SIPs in a scheme (17-11-2026). */
  const sameAs = (rows, extra) => {
    const best = new Map();
    /* A row imported as a duplicate on purpose ("Import duplicate rows too") is its own entry. */
    const keyOf = r => { if(r.dup_ok) return null; const f = maKey(r.identifier); if(!f) return null; const n = maSchemeKey(r.security_name); if(!n) return null;
      return r._c.ck + '|' + r.product + '|' + f + '|' + n + (extra ? '|' + extra(r) : ''); };
    rows.forEach(r=>{ const k = keyOf(r); if(k === null) return; const s = r._u.seq || 0; if(!best.has(k) || s > best.get(k).s) best.set(k, {s, r}); });
    return rows.filter(r=>{ const k = keyOf(r); return k === null || best.get(k).r === r; });
  };
  /* The newest of each holding first, a closing or removed row included, so it also stands for the same holding written another way. */
  const detailAll = sameAs(newest(holdRows.filter(r=>r.level !== 'summary'), idKey));
  /* A registrar's (CAMS / KFintech) AUM report is its whole book for a fund house on its date: a
     holding seen only in an older report of the same registrar and fund house is no longer held. */
  const rtaKey = r => { const x = r.extra || {}; if(!x.rta || x.format !== 'rta_aum') return null;
    return x.rta + '|' + String(x.amc || String(x.schemeCode || '').replace(/\d.*$/, '') || '').toUpperCase(); };
  /* Only a report date written in the file says which report is the newest; a file with none
     (CAMS WBR9C) is compared by the day it was uploaded and never makes a dated report look old. */
  const rtaDate = r => String(r.as_of || String(r._u.at || '').slice(0, 10) || '');
  const rtaLatest = new Map();
  holdRows.forEach(r=>{ const k = rtaKey(r); if(!k || !r.as_of) return; const d = String(r.as_of); if(!rtaLatest.has(k) || d > rtaLatest.get(k)) rtaLatest.set(k, d); });
  const staleRta = detailAll.filter(r=>!r.removed && rtaKey(r) && rtaLatest.has(rtaKey(r)) && rtaDate(r) < rtaLatest.get(rtaKey(r)));
  const staleSet = new Set(staleRta);
  const detail = detailAll.filter(r=>!r.removed && !staleSet.has(r));
  const scopeKey = r => r._c.ck + '|' + r.product + '|' + r.platform_key;
  const withDetail = new Set(detail.map(scopeKey));
  const summary = newest(holdRows.filter(r=>r.level === 'summary'), scopeKey).filter(r=>!withDetail.has(scopeKey(r)) && !r.removed);
  const holdings = detail.concat(summary);
  const sips = sameAs(newest(sipRows, idKey).filter(r=>!r.removed), r=>String(r.start_date || '') + '|' + String(r.sip_amount || ''));
  const cur = new Set(holdings.concat(sips).map(r=>r._u.id));
  /* A registrar file whose every folio counts through another file read for the same holdings (WBR9 and
     WBR9C carry the same folios) is in use too — its details went into the clients — not "Earlier". */
  const heldKey = r => r._c.ck + '|' + maKey(r.identifier) + '|' + maSchemeKey(r.security_name);
  const counted = new Set(holdings.filter(r=>r.extra && r.extra.rta).map(heldKey));
  const byUp = new Map();
  holdRows.forEach(r=>{ if(!r.extra || !r.extra.rta || r.closed) return; const k = r._u.id; if(!byUp.has(k)) byUp.set(k, []); byUp.get(k).push(r); });
  byUp.forEach((rows, id)=>{ if(!cur.has(id) && rows.length && rows.every(r=>counted.has(heldKey(r)))) cur.add(id); });
  MA.cache = {uploadsRef: DB.assetUploads, clientsRef: DB.clients, nUp: (DB.assetUploads || []).length,
    nCl: (DB.clients || []).length, at: Date.now(), all, holdings, sips, currentUploads: cur, staleRta, rtaLatest};
  return MA.cache;
}
function maInvalidate(){ MA.cache = null; }
/* RECONCILE WITH THE REGISTRAR: what BOSS counts for CAMS / KFintech against the
   newest reports, and the holdings of older reports that no longer count. */
function maRtaReconcile(){
  const s = maState(), out = {};
  const add = (rta) => out[rta] = out[rta] || {rta, counted: 0, countedValue: 0, clients: new Set(), stale: [], staleValue: 0, dates: new Set(), closed: 0, files: new Set(), amcs: {}};
  /* By fund house too: a CAMS file is often one fund house's, and its own total is to be compared with that fund house's line. */
  const amcOf = x => { const c = String(x.amc || String(x.schemeCode || '').replace(/\d.*$/, '') || '').toUpperCase(); return (typeof MA_CAMS_AMC !== 'undefined' && MA_CAMS_AMC[c]) || c || '—'; };
  s.holdings.forEach(r=>{ const x = r.extra || {}; if(!x.rta || x.format !== 'rta_aum') return; const o = add(x.rta); o.counted++; o.countedValue += Number(r.current_value) || 0;
    const a = o.amcs[amcOf(x)] = o.amcs[amcOf(x)] || {amc: amcOf(x), value: 0, holdings: 0, date: ''}; a.value += Number(r.current_value) || 0; a.holdings++; if((r.as_of || '') > a.date) a.date = r.as_of || '';
    if(r._c.clientId) o.clients.add(r._c.clientId); if(r.as_of) o.dates.add(r.as_of); o.files.add(r._u.file || ''); });
  (s.staleRta || []).forEach(r=>{ const o = add(r.extra.rta); o.stale.push(r); o.staleValue += Number(r.current_value) || 0; });
  s.all.forEach(r=>{ const x = r.extra || {}; if(x.rta && x.format === 'rta_aum' && r.closed) add(x.rta).closed++; });
  /* What the dashboard is adding up now (the book as last written). */
  const book = {};
  (DB.platformHoldings || []).filter(h=>h && !h.deletedAt).forEach(h=>{ const pl = typeof impPlatformLabel === 'function' ? impPlatformLabel(h.platform) : h.platform; book[pl] = (book[pl] || 0) + (Number(h.current) || 0); });
  return Object.values(out).map(o=>Object.assign(o, {amcs: Object.values(o.amcs).sort((a, b)=>b.value - a.value), clients: o.clients.size, dates: Array.from(o.dates).sort(), files: Array.from(o.files).filter(Boolean), book: book[o.rta] || 0}));
}
function maRtaReconcileHtml(){
  let list = [];
  try { list = maRtaReconcile(); } catch(e){ return ''; }
  if(!list.length) return '';
  return `<div class="card" id="maRtaRecon"><div class="section-title" style="margin-top:0">Reconcile with the registrar</div>
    <div class="small-note" style="margin:0 0 6px">The registrars’ AUM reports, as BOSS counts them. A folio at zero in the newest report closes that holding, and a holding found only in an older report of the same registrar and fund house is no longer counted. Your Excel total of the newest file should equal <b>Counted now</b>.</div>
    <div class="table-wrap"><table><thead><tr><th>Registrar</th><th>Report date(s)</th><th>Counted now</th><th>Holdings / clients</th><th>No longer counted (older reports)</th><th>Closed by a zero balance</th><th>On the dashboard</th></tr></thead><tbody>
    ${list.map(o=>`<tr><td><b>${esc(o.rta)}</b></td><td class="small-note">${esc(o.dates.slice(-3).map(d=>fmtDate(d)).join(', ') || '—')}</td>
      <td><b>${money(o.countedValue)}</b></td><td>${o.counted} / ${o.clients}</td>
      <td>${o.stale.length ? `${money(o.staleValue)} in ${o.stale.length} holding${o.stale.length === 1 ? '' : 's'} <a href="#" onclick="maRtaStaleList('${esc(o.rta)}');return false">see them</a>` : '—'}</td>
      <td>${o.closed || '—'}</td>
      <td>${Math.round(o.book) === Math.round(o.countedValue) ? money(o.book) + ' ✓' : `<span class="badge warn">${money(o.book)}</span> <button class="btn sm" onclick="maRtaApplyNow()">Bring the dashboard in line</button>`}</td></tr>
      ${o.amcs.length > 1 ? `<tr><td></td><td colspan="6" class="small-note">By fund house (compare one fund house’s file with its line): ${o.amcs.map(a=>`<b>${esc(a.amc)}</b> ${money(a.value)} · ${a.holdings} holding${a.holdings === 1 ? '' : 's'}${a.date ? ', ' + esc(fmtDate(a.date)) : ''}`).join(' &nbsp;·&nbsp; ')}</td></tr>` : ''}`).join('')}
    </tbody></table></div></div>`;
}
function maRtaStaleList(rta){
  const o = maRtaReconcile().find(x=>x.rta === rta); if(!o) return;
  openModal('Not in the latest ' + esc(rta) + ' report', `<div class="small-note" style="margin-top:0">These holdings appear only in older ${esc(rta)} reports, so they are no longer counted. Upload the newer report if one is missing, or leave them out of the total.</div>
    <div class="table-wrap" style="max-height:420px;overflow:auto"><table><thead><tr><th>Client</th><th>Folio</th><th>Scheme</th><th>Value then</th><th>Report date</th><th>File</th></tr></thead><tbody>
    ${o.stale.slice().sort((a, b)=>(Number(b.current_value) || 0) - (Number(a.current_value) || 0)).slice(0, 500).map(r=>`<tr><td>${esc(r.client_name || '')}</td><td>${esc(r.identifier || '')}</td><td>${esc(r.security_name || '')}</td>
      <td>${money(Number(r.current_value) || 0)}</td><td>${esc(r.as_of ? fmtDate(r.as_of) : '—')}</td><td class="small-note">${esc(r._u.file || '')}</td></tr>`).join('')}</tbody></table></div>`,
    `<button class="btn primary" onclick="closeModal()">Close</button>`, {wide: true});
}
/* Rewrite the book from what the registrars' newest reports say (holdings already imported). */
async function maRtaApplyNow(){
  if(!confirm('Rewrite the CAMS / KFintech holdings on the dashboard from the newest reports? Holdings only in older reports, and folios at zero, stop counting. Nothing is deleted — the older reports stay in the history.')) return;
  maInvalidate();
  await maSyncCrm({});
  if(typeof render === 'function') render();
}

/* Who may see which client. A row tied to a BOSS client follows that
   client's visibility, the same as everywhere else in BOSS; a row tied to
   nobody is seen by those who may upload. This mirrors the role hierarchy,
   which BOSS enforces in the browser — it is not a security boundary. */
function maCanUpload(){ return can('CMS','edit') || canAdmin('manageModuleSettings'); }
function maVisibleFilter(){
  if(isAdmin()) return ()=>true;
  const vis = new Set(visibleRecords(DB.clients || [], c=>c.rmName, c=>c.branch).map(c=>c.id));
  const loose = maCanUpload();
  return r => r._c.clientId ? vis.has(r._c.clientId) : loose;
}
function maView(){
  const s = maState(), ok = maVisibleFilter();
  return {holdings: s.holdings.filter(ok), sips: s.sips.filter(ok), all: s.all.filter(ok), currentUploads: s.currentUploads};
}

/* ---- the sums every dashboard draws ---------------------------------- */
function maSums(holdings, sips){
  const inv = holdings.filter(h=>h.product !== MA_LOANS), loans = holdings.filter(h=>h.product === MA_LOANS);
  const t = {holdings: inv.length, invested: 0, current_value: 0, gain_loss: 0, as_of: '', xirrW: 0, xirrBase: 0,
    loans: 0, loan_rows: loans.length, sips: sips.length, live_sips: 0, sip_monthly: 0};
  /* A report that states no gain per holding (NJ's valuation report, for
     one) still has one: current value less invested. And a report that
     states the portfolio's own return on its total line is taken at its
     word for its holdings, rather than averaged from the schemes' returns
     (17-11-2026: ₹7,82,065 of gain showed as ₹0, and 10.44% as 11.39%). */
  const byReport = new Map();
  inv.forEach(h=>{
    t.invested += h.invested || 0; t.current_value += h.current_value || 0;
    t.gain_loss += (h.gain_loss !== null && h.gain_loss !== undefined && h.gain_loss !== '') ? (Number(h.gain_loss) || 0)
      : (h.current_value !== null && h.current_value !== undefined && h.invested !== null && h.invested !== undefined ? (h.current_value || 0) - (h.invested || 0) : 0);
    const d = h.as_of || (h._u && h._u.snapshotDate) || '';
    if(/^\d{4}-\d{2}-\d{2}$/.test(d) && d > t.as_of) t.as_of = d;
    if(h.portfolio_xirr !== null && h.portfolio_xirr !== undefined && h._u){
      const g = byReport.get(h._u.id) || {x: h.portfolio_xirr, base: 0}; g.base += h.current_value || 0; byReport.set(h._u.id, g);
    } else if(h.xirr !== null && h.xirr !== undefined){ t.xirrW += h.xirr * (h.current_value || 0); t.xirrBase += h.current_value || 0; }
  });
  byReport.forEach(g=>{ t.xirrW += g.x * g.base; t.xirrBase += g.base; });
  loans.forEach(h=>{ t.loans += h.current_value || 0; });
  sips.forEach(s=>{ if(s.live){ t.live_sips++; t.sip_monthly += s.monthly_amount || 0; } });
  t.xirr = t.xirrBase ? t.xirrW / t.xirrBase : null;
  t.return_pct = t.invested ? t.gain_loss / t.invested * 100 : null;
  const people = new Set(holdings.concat(sips).map(r=>r._c.ck));
  const plats = new Set(holdings.concat(sips).map(r=>r.platform_key));
  t.clients = people.size; t.platforms = plats.size;
  t.files = new Set(holdings.concat(sips).map(r=>r._u.id)).size;
  return t;
}
/* Grouped sums: by category, platform, client, asset class. */
function maGroup(holdings, sips, keyOf, labelOf){
  const m = new Map();
  const add = (r, isSip) => {
    const k = keyOf(r);
    if(!m.has(k)) m.set(k, {key: k, label: labelOf(r), h: [], s: []});
    m.get(k)[isSip ? 's' : 'h'].push(r);
  };
  holdings.forEach(r=>add(r, false)); sips.forEach(r=>add(r, true));
  return Array.from(m.values()).map(g=>Object.assign(g, maSums(g.h, g.s), {
    loanValue: g.h.filter(r=>r.product === MA_LOANS).reduce((n, r)=>n + (r.current_value || 0), 0),
    products: Array.from(new Set(g.h.concat(g.s).map(r=>r.product))),
    platformNames: Array.from(new Set(g.h.concat(g.s).map(r=>r.platform))),
  })).sort((a, b)=>b.current_value - a.current_value || b.sip_monthly - a.sip_monthly || b.loanValue - a.loanValue);
}

/* =====================================================================
   AN UPLOAD

   The original system's createUpload, here. Same rules:
     · the exact same file again for the same scope is refused;
     · a client whose rows match what the screens already show for this
       platform + category is left as it is — only clients whose data
       changed get the new rows;
     · anything else is the next version, kept beside the earlier ones.
   ===================================================================== */
function maCleanRow(src, fields){
  const r = {};
  fields.forEach(f=>{
    const v = src[f];
    if(f === 'live') r[f] = v !== false;
    else if(f === 'sip_day') r[f] = v !== null && v !== '' && v !== undefined && Number.isInteger(Number(v)) ? Number(v) : null;
    else r[f] = MA_NUMERIC.has(f) ? maNum(v) : (v === null || v === undefined || v === '') ? null : String(v).slice(0, 300);
  });
  return r;
}
function maSnapshotDate(given, rows){
  if(/^\d{4}-\d{2}-\d{2}$/.test(given || '')) return given;
  const counts = {};
  rows.forEach(r=>{ if(/^\d{4}-\d{2}-\d{2}$/.test(r.as_of || '')) counts[r.as_of] = (counts[r.as_of] || 0) + 1; });
  const best = Object.entries(counts).sort((a, b)=>b[1] - a[1] || (a[0] < b[0] ? 1 : -1))[0];
  return best ? best[0] : maToday();
}
async function maSha256(buffer){
  try {
    const d = await crypto.subtle.digest('SHA-256', buffer);
    return Array.from(new Uint8Array(d)).map(b=>b.toString(16).padStart(2, '0')).join('');
  } catch(e){ return null; }
}
function maBufToB64(buf){
  const u8 = new Uint8Array(buf); let s = '';
  for(let i = 0; i < u8.length; i += 0x8000) s += String.fromCharCode.apply(null, u8.subarray(i, i + 0x8000));
  return btoa(s);
}

/* body: {uploadType, clientName, clientId, platform, product, kind, batchId, snapshotDate,
          file, format, size, sha256, status, notes, rows, buffer} */
async function maCreateUpload(body){
  const uploadType = body.uploadType === 'client' ? 'client' : 'platform';
  const kind = body.kind === 'sip' ? 'sip' : 'aum';
  const prod = MA_PRODUCTS.indexOf(body.product) >= 0 ? body.product : 'Other';
  const platform = maTidy(body.platform);
  const clientName = uploadType === 'client' ? maTidy(body.clientName) : '';
  if(!platform) throw new Error('Choose the investment platform.');
  if(uploadType === 'client' && !clientName) throw new Error('Enter the client name.');
  const sameScope = u => u.uploadType === uploadType && maKey(u.clientName) === maKey(clientName)
    && maKey(u.platform) === maKey(platform) && u.product === prod && u.kind === kind;
  const scoped = maUploads().filter(sameScope);
  if(body.sha256){
    // An earlier upload of this file that found nothing in it does not stop it being read again.
    const dup = scoped.find(u=>u.sha256 === body.sha256 && (u.rowsCount || 0) > 0);
    if(dup) return {skipped: true, message: 'Already uploaded as version ' + dup.version + ' ("' + dup.file
      + '", data as of ' + fmtDate(dup.snapshotDate) + ').'};
  }
  const fields = kind === 'sip' ? MA_SIP_FIELDS : MA_HOLDING_FIELDS;
  const state = maState();
  const input = Array.isArray(body.rows) ? body.rows.slice(0, 40000) : [];

  /* A PAN gives a name to rows whose file names nobody, from the file
     itself first and then from what is already uploaded. */
  const inFile = new Map();
  input.forEach(h=>{ const p = maPanOf(h.pan || h.client_id); if(p && maTidy(h.client_name) && !inFile.has(p)) inFile.set(p, maTidy(h.client_name)); });
  const known = new Map();
  state.all.forEach(r=>{ const p = maPanOf(r.pan || r.client_id); if(p && !known.has(p) && r._c.name !== MA_UNASSIGNED) known.set(p, r._c.name); });
  const whoIs = h => { const p = maPanOf(h.pan || h.client_id); return maTidy(h.client_name) || (p && (inFile.get(p) || known.get(p))) || ''; };

  let source = input;
  if(uploadType === 'client'){
    /* A file holding several clients keeps only this client's rows. */
    const people = new Set(source.map(h=>maKey(whoIs(h))).filter(Boolean));
    if(people.size > 1){
      const client = body.clientId ? (DB.clients || []).find(c=>c.id === body.clientId) : null;
      const pan = client ? maPanOf(client.pan) : null;
      source = source.filter(h=>maKey(whoIs(h)) === maKey(clientName) || (pan && maPanOf(h.pan || h.client_id) === pan));
      if(!source.length) throw new Error('This file holds ' + people.size + ' clients and none of them is ' + clientName
        + '. Upload it Platform Wise instead.');
    }
  }
  let rows = source.map(h=>{
    const name = uploadType === 'client' ? clientName : (whoIs(h) || MA_UNASSIGNED);
    const r = Object.assign({client_name: name, pan: maPanOf(h.pan || h.client_id), cid: uploadType === 'client' ? (body.clientId || h.cid || '') : (h.cid || ''),
      platform, platform_key: maKey(platform), product: prod}, maCleanRow(h, fields));
    /* A known platform report carries more than the common fields: its
       sleeves, the rest of its columns, and the source row verbatim. */
    MA_KEEP_OBJECTS.forEach(k=>{ if(h[k] && typeof h[k] === 'object') r[k] = h[k]; });
    /* A registrar's zero balance closes the holding (maRtaLayout): kept as such, never as a holding. */
    if(h.closed){ r.removed = true; r.closed = true; }
    if(!r.asset_class || r.asset_class === 'Unclassified' || (prod !== 'MF' && r.asset_class === 'Mutual Fund') || prod === MA_LOANS)
      r.asset_class = MA_DEFAULT_ASSET[prod];
    return r;
  });

  /* Clients whose rows are what the screens already show for this platform
     + category are left as they are. */
  const who = maResolver(state.all.concat(rows));
  rows.forEach(r=>Object.defineProperty(r, '_c', {value: who(r), enumerable: false, writable: true, configurable: true}));
  const sig = list => list.map(r=>JSON.stringify(fields.filter(f=>f !== 'as_of')
    .map(f=>typeof r[f] === 'number' ? Math.round(r[f] * 100) / 100 : (r[f] === undefined ? null : r[f]))
    .concat([r.sleeves || null, r.extra || null]))).sort().join('\n');
  const curList = kind === 'sip' ? state.sips : state.holdings;
  const byClient = (list) => { const m = new Map(); list.forEach(r=>{ const k = r._c.ck; if(!m.has(k)) m.set(k, []); m.get(k).push(r); }); return m; };
  const before = byClient(curList.filter(r=>r.platform_key === maKey(platform) && r.product === prod));
  const after = byClient(rows);
  const unchanged = new Set();
  after.forEach((list, k)=>{ if(before.has(k) && sig(before.get(k)) === sig(list)) unchanged.add(k); });
  const unchangedClients = unchanged.size;
  rows = rows.filter(r=>!unchanged.has(r._c.ck));
  if(!rows.length && input.length) return {skipped: true, unchanged: true, unchangedClients,
    message: 'Nothing changed: the dashboard already has this data.'};
  const people = new Set(rows.filter(r=>r.client_name !== MA_UNASSIGNED && !r.closed).map(r=>r._c.ck));
  const matched = new Set(rows.filter(r=>r._c.clientId).map(r=>r._c.clientId));
  const unmatched = Array.from(new Set(rows.filter(r=>!r._c.clientId).map(r=>r._c.name)));
  const snap = maSnapshotDate(body.snapshotDate, rows);
  const prev = scoped.reduce((n, u)=>Math.max(n, u.version || 0), 0);
  const seq = (DB.assetUploads || []).reduce((n, u)=>Math.max(n, u.seq || 0), 0) + 1;
  const up = {id: uid('MAU'), seq, uploadType, clientName, clientId: uploadType === 'client' ? (body.clientId || '') : '',
    platform, product: prod, kind, version: prev + 1, snapshotDate: snap, batchId: body.batchId || '',
    file: String(body.file || '').split(/[\\/]/).pop().slice(0, 200), format: body.format || '', size: Number(body.size) || 0,
    sha256: body.sha256 || null, status: body.status || 'Processed', notes: String(body.notes || '').slice(0, 1000),
    rowsCount: rows.filter(r=>!r.closed).length, closedCount: rows.filter(r=>r.closed).length || undefined, clientsCount: people.size, matchedClients: matched.size, unmatched: unmatched.slice(0, 200),
    unchangedClients, hasFile: false, at: new Date().toISOString(), by: currentUser};
  /* Rows first, under their own key: an upload whose rows did not land
     must not be listed as though they had. */
  const clean = rows.map(r=>{ const o = {}; Object.keys(r).forEach(k=>{ if(r[k] !== null && r[k] !== undefined) o[k] = r[k]; }); return o; });
  DB[maRowsKey(up.id)] = clean;
  const wrote = await sset(maRowsKey(up.id), clean);
  if(wrote === false){ delete DB[maRowsKey(up.id)]; throw new Error('The rows could not be saved.'); }
  if(body.buffer && body.buffer.byteLength && body.buffer.byteLength <= MA_KEEP_FILE_BYTES){
    try {
      await sset(maFileKey(up.id), {name: up.file, type: body.fileType || '', b64: maBufToB64(body.buffer)});
      up.hasFile = true;
    } catch(e){ /* the rows are what matter; the original is a convenience */ }
  }
  DB.assetUploads = (DB.assetUploads || []).concat([up]);
  await save('assetUploads');
  maInvalidate();
  return {upload: up, isNew: prev === 0, version: prev + 1, snapshotDate: snap, rowsCount: rows.filter(r=>!r.closed).length,
    clientsCount: people.size, matchedClients: matched.size, unmatched, unchangedClients};
}

/* Removing an upload. Its rows go with it, and whatever it had replaced
   is what the screens show again. */
/* The import history keeps its line for a removed upload, marked removed (who and when), so the
   client's page stops listing it and the record of what happened stays (24-11-2026). */
async function maMarkHistoryRemoved(ids){
  const set = new Set(ids), at = new Date().toISOString();
  let n = 0;
  (DB.importHistory || []).forEach(h=>{ if(h && h.uploadId && set.has(h.uploadId) && !h.uploadRemovedAt){ h.uploadRemovedAt = at; h.uploadRemovedBy = currentUser; n++; } });
  if(n) await save('importHistory');
  return n;
}
/* Removing uploads without asking (the caller has asked): the import history's Delete uses it for every
   upload a deleted import brought in (15-12-2026). Returns what was removed. */
async function maRemoveUploadsNow(ids){
  const set = new Set(ids || []);
  const gone = (DB.assetUploads || []).filter(x=>x && set.has(x.id));
  if(!gone.length) return [];
  DB.assetUploads = (DB.assetUploads || []).filter(x=>!(x && set.has(x.id)));
  await save('assetUploads');
  await maMarkHistoryRemoved(gone.map(u=>u.id));
  for(const u of gone){ delete DB[maRowsKey(u.id)]; await sdel(maRowsKey(u.id)); if(u.hasFile) await sdel(maFileKey(u.id)); }
  maInvalidate();
  for(const u of gone) await logAudit('Import', u.id, 'Multi-asset upload removed', [
    {field:'Upload', oldValue: u.platform + ' · ' + u.product + ' · ' + MA_KIND_LABEL[u.kind] + ' v' + u.version + ' · ' + u.file, newValue: ''}]);
  return gone;
}
async function maRemoveUpload(id){
  if(!maCanUpload()){ alert('You do not have permission to remove uploads.'); return; }
  const u = (DB.assetUploads || []).find(x=>x.id === id);
  if(!u) return;
  const live = maState().currentUploads.has(id);
  if(!confirm('Remove ' + u.platform + ' · ' + u.product + ' · ' + MA_KIND_LABEL[u.kind] + ' version ' + u.version
    + ' ("' + u.file + '")?\n\n' + (live ? 'It is in use now; the version before it comes back on every screen.'
      : 'It is not the version in use, so nothing on the screens changes.') + '\n\nThis cannot be undone.')) return;
  DB.assetUploads = (DB.assetUploads || []).filter(x=>x.id !== id);
  await save('assetUploads');
  await maMarkHistoryRemoved([id]);
  delete DB[maRowsKey(id)];
  await sdel(maRowsKey(id));
  if(u.hasFile) await sdel(maFileKey(id));
  maInvalidate();
  await logAudit('Import', id, 'Multi-asset upload removed', [
    {field:'Upload', oldValue: u.platform + ' · ' + u.product + ' · ' + MA_KIND_LABEL[u.kind] + ' v' + u.version + ' · ' + u.file, newValue: ''}]);
  await maSyncCrm();
  render();
}
async function maDownloadOriginal(id){
  const f = await sget(maFileKey(id), null);
  if(!f || !f.b64){ alert('The original file was not kept for this upload.'); return; }
  const bin = atob(f.b64), u8 = new Uint8Array(bin.length);
  for(let i = 0; i < bin.length; i++) u8[i] = bin.charCodeAt(i);
  const url = URL.createObjectURL(new Blob([u8], {type: f.type || 'application/octet-stream'}));
  const a = document.createElement('a'); a.href = url; a.download = f.name || 'upload'; a.click();
  setTimeout(()=>URL.revokeObjectURL(url), 4000);
}
async function maResetAll(){
  if(!isAdmin()){ alert('Only an ' + ADMIN_ROLE + ' can reset the multi-asset data.'); return; }
  const typed = prompt('This deletes every uploaded file and every imported holding and SIP for all clients, '
    + 'including those from the old platform import. Clients and the platform list are kept. '
    + 'It cannot be undone.\n\nType DELETE to confirm.');
  if(typed !== 'DELETE' && typed !== 'RESET') return;
  const ups = (DB.assetUploads || []).slice();
  const nH = (DB.platformHoldings || []).length, nS = (DB.platformSips || []).length;
  /* Emptying these lists is the point, so the saves say so (X-CRM-Bulk).
     Without it the server's guard against a page that failed to load
     refuses to empty a list of five or more, the screen shows nothing, and
     everything comes back on the next reload. */
  ssetBulkWrite = true;
  try {
    DB.assetUploads = [];
    await save('assetUploads');
    await maMarkHistoryRemoved(ups.map(u=>u.id));
    for(const u of ups){ delete DB[maRowsKey(u.id)]; await sdel(maRowsKey(u.id)); if(u.hasFile) await sdel(maFileKey(u.id)); }
    DB.platformHoldings = []; DB.platformSips = [];
    await save('platformHoldings'); await save('platformSips');
  } finally { ssetBulkWrite = false; }
  const at = new Date().toISOString();
  (DB.importBatches || []).forEach(b=>{ if(!b.removedAt){ b.removedAt = at; b.removedBy = currentUser; } });
  await save('importBatches');
  maInvalidate();
  await logAudit('Import', 'multiasset', 'All imported data deleted', [{field:'Uploads deleted', oldValue: String(ups.length), newValue: '0'},
    {field:'Imported holding lines', oldValue: String(nH), newValue: '0'}, {field:'Imported SIP lines', oldValue: String(nS), newValue: '0'}]);
  await maSyncCrm();
  render();
}

/* =====================================================================
   INTO THE REST OF BOSS

   The newest figures of every client this module could tie to a BOSS
   client are written to the two stores the rest of BOSS reads:

     platformHoldings  one line per client + platform + category, with the
                       asset classes as its sleeves (LAS is not written:
                       a loan is never AUM);
     platformSips      one line per live SIP.

   Each line carries source 'multiasset' and a key beginning 'ma|', so the
   lines are rebuilt from scratch every time and nothing the platform
   import wizard wrote is ever touched — with one exception. The wizard
   already reads Finowise, Anand Rathi and NJ mutual fund reports; if both
   doors have been used for the same client and platform, the newer one
   wins and the older is set aside (deletedAt, maShadowed), so the same
   money is never counted twice. Set aside, not deleted: when the newer
   one goes, the older comes back.
   ===================================================================== */
/* The Main Dashboard cuts AUM by Equity, Debt, Hybrid and Others; a line's
   sleeves are named that way so its Product cut reads as it always has. */
function maBucket(r){
  const a = String(r.asset_class || '');
  if(a === 'Equity' || a === 'Debt') return a;
  if(a === 'Mutual Fund' && typeof mdProductBucket === 'function')
    return mdProductBucket({productCategory: (r.category || '') + ' ' + (r.security_name || '')});
  return 'Others';
}
function maLegacyPlatformId(name){
  const p = (typeof IMPORT_PLATFORMS !== 'undefined' ? IMPORT_PLATFORMS : []).find(x=>maKey(x.label) === maKey(name));
  return p ? p.id : null;
}
/* ONLY WHAT THE CHANGE TOUCHED (25-11-2026). Reported: importing one client's Motilal Oswal
   statement stopped on "This save would permanently remove 31 records from platformHoldings".
   This rebuilt every client's portfolio lines from the upload rows this browser holds, and a line
   whose upload's rows were not in hand (uploaded by a colleague after this page loaded, or not
   fetched) came out as nothing — so saving it deleted other clients' lines. Now:
     · the rows of every upload are fetched first (maLoadRows: only the ones not yet held);
     · a change for one client (Client-Wise Import, a hand edit, deleting a client's imported
       data) rebuilds that client's lines only — opts.clientIds — and an upload rebuilds the
       clients it holds — opts.uploadIds; every other client's lines are left exactly as they are;
     · a line is dropped only when its upload is gone or that upload's rows, in hand, no longer
       give it — never because the rows were not loaded. */
async function maSyncCrm(opts){
  opts = opts || {};
  try { if(typeof maLoadRows === 'function') await maLoadRows(); } catch(e){}
  maInvalidate();
  const s = maState();
  let scope = null;
  if(Array.isArray(opts.clientIds) && opts.clientIds.length) scope = new Set(opts.clientIds.filter(Boolean));
  if(Array.isArray(opts.uploadIds) && opts.uploadIds.length){
    const ids = new Set(opts.uploadIds);
    scope = scope || new Set();
    s.all.forEach(r=>{ if(r._u && ids.has(r._u.id) && r._c.clientId) scope.add(r._c.clientId); });
    /* A registrar's file also speaks for the clients missing from it: everyone with a holding from that registrar is re-checked. */
    const rtas = new Set(s.all.filter(r=>r._u && ids.has(r._u.id) && r.extra && r.extra.rta).map(r=>r.extra.rta));
    if(rtas.size) s.all.forEach(r=>{ if(r.extra && rtas.has(r.extra.rta) && r._c.clientId) scope.add(r._c.clientId); });
  }
  const inScope = h => !scope || scope.has(h.clientId);
  const rowsUnknown = id => { const u = (DB.assetUploads || []).find(x=>x && x.id === id); if(!u || u.deletedAt) return false;
    const v = DB[maRowsKey(id)]; return !(Array.isArray(v) && v.length); };
  const keepOld = (fresh, old) => {
    const out = fresh.filter(inScope);
    const have = new Set(out.map(x=>x.key));
    old.forEach((h, k)=>{ if(have.has(k)) return; if(!inScope(h) || rowsUnknown(h.batchId)){ out.push(h); have.add(k); } });
    return out;
  };
  const now = new Date().toISOString();
  const latestAt = new Map();          // clientId|legacyPlatform → newest upload time for MF
  const stamp = (cid, plat, at) => { const k = cid + '|' + plat; if(!latestAt.has(k) || at > latestAt.get(k)) latestAt.set(k, at); };
  s.holdings.concat(s.sips).forEach(r=>{
    if(!r._c.clientId || r.product !== 'MF') return;
    const lp = maLegacyPlatformId(r.platform);
    if(lp) stamp(r._c.clientId, lp, r._u.at);
  });
  /* Which door is newer, per client and legacy platform. */
  const legacyAt = new Map();
  (DB.platformHoldings || []).concat(DB.platformSips || []).forEach(h=>{
    if(!h || h.source === 'multiasset' || !h.clientId) return;
    if(h.deletedAt && !h.maShadowed) return;
    const k = h.clientId + '|' + h.platform, at = String(h.asOf || '');
    if(!legacyAt.has(k) || at > legacyAt.get(k)) legacyAt.set(k, at);
  });
  const maWins = (cid, lp) => { const k = cid + '|' + lp; return latestAt.has(k) && (!legacyAt.has(k) || latestAt.get(k) > legacyAt.get(k)); };
  const legacyWins = (cid, platformName, product) => {
    if(product !== 'MF') return false;
    const lp = maLegacyPlatformId(platformName);
    return !!(lp && legacyAt.has(cid + '|' + lp) && !maWins(cid, lp));
  };

  /* ---- AUM lines ---- */
  const groups = new Map();
  s.holdings.forEach(r=>{
    if(!r._c.clientId || r.product === MA_LOANS) return;
    if(legacyWins(r._c.clientId, r.platform, r.product)) return;
    const k = 'ma|' + r.platform_key + '|' + r.product + '|' + r._c.clientId;
    if(!groups.has(k)) groups.set(k, []);
    groups.get(k).push(r);
  });
  const oldH = new Map((DB.platformHoldings || []).filter(h=>h && h.source === 'multiasset').map(h=>[h.key, h]));
  const freshH = [];
  groups.forEach((rows, key)=>{
    const t = maSums(rows, []);
    const sleeves = {};
    rows.forEach(r=>{
      const n = maBucket(r);
      const sl = sleeves[n] = sleeves[n] || {invested: 0, current: 0, w: 0, x: 0};
      sl.invested += r.invested || 0; sl.current += r.current_value || 0;
      if(r.xirr !== null && r.xirr !== undefined){ sl.x += r.xirr * (r.current_value || 0); sl.w += r.current_value || 0; }
    });
    Object.keys(sleeves).forEach(n=>{ const sl = sleeves[n]; sleeves[n] = {invested: maRound(sl.invested, 2), current: maRound(sl.current, 2),
      xirr: sl.w ? maRound(sl.x / sl.w, 2) : ''}; });
    const newestU = rows.reduce((a, r)=>(!a || (r._u.seq || 0) > (a.seq || 0)) ? r._u : a, null);
    const was = oldH.get(key);
    /* A known platform report (Finowise, Anand Rathi, NJ) has one total
       row per client with its own sleeves and columns: those are written
       as the report gave them, exactly as the old import wrote them. */
    const one = rows.length === 1 && rows[0].level === 'summary' ? rows[0] : null;
    const own = one && one.sleeves && Object.keys(one.sleeves).length ? one.sleeves : null;
    freshH.push(Object.assign({}, one && one.extra || {}, one && one.src ? {src: one.src} : {}, {id: was ? was.id : uid('PHD'), key, clientId: rows[0]._c.clientId, platform: rows[0].platform,
      product: rows[0].product, report: 'AUM', format: 'multiasset', source: 'multiasset',
      invested: maRound(t.invested, 2), current: maRound(t.current_value, 2), xirr: t.xirr === null ? '' : maRound(t.xirr, 2),
      sleeves: own || sleeves, schemes: rows.filter(r=>r.level !== 'summary').length,
      reportAsOn: t.as_of || newestU.snapshotDate || '', asOf: newestU.at, file: newestU.file, batchId: newestU.id,
      importedBy: newestU.by, firstSeenAt: was ? was.firstSeenAt : now,
      prev: was && (was.current !== maRound(t.current_value, 2)) ? {invested: was.invested, current: was.current, xirr: was.xirr, asOf: was.asOf} : (was ? was.prev : undefined)}));
  });
  /* ---- SIP lines (live ones only: an ended SIP is not part of the SIP book) ---- */
  const oldS = new Map((DB.platformSips || []).filter(x=>x && x.source === 'multiasset').map(x=>[x.key, x]));
  const freshS = [];
  s.sips.forEach(r=>{
    if(!r._c.clientId || !r.live) return;
    if(legacyWins(r._c.clientId, r.platform, r.product)) return;
    let key = 'ma|' + r.platform_key + '|' + r.product + '|' + r._c.clientId + '|' + String(r.identifier || '').toLowerCase()
      + '|' + (String(r.isin || '').toUpperCase() || String(r.security_name || '').toLowerCase());
    /* A second SIP in the same scheme and folio is its own SIP, told apart
       by when it started and the day it is debited. */
    if(freshS.some(x=>x.key === key)) key += '|' + (r.start_date || '') + '|' + (r.sip_day || '') + '|' + (r.sip_amount || '');
    // The same line twice in the file is still two lines: both are counted.
    if(freshS.some(x=>x.key === key)){ let n = 2; while(freshS.some(x=>x.key === key + '#' + n)) n++; key += '#' + n; }
    const was = oldS.get(key);
    freshS.push(Object.assign({}, r.extra || {}, r.src ? {src: r.src} : {}, {id: was ? was.id : uid('PSP'), key, clientId: r._c.clientId, platform: r.platform, product: r.product,
      report: 'SIP', format: 'multiasset', source: 'multiasset', schemeName: r.security_name || '', folio: r.identifier || '',
      isin: r.isin || '', amount: r.sip_amount, monthlyAmount: r.monthly_amount, frequency: r.frequency || '',
      sipDate: r.sip_day, startDate: r.start_date || '', endDate: r.end_date || '', status: r.status || '',
      reportAsOn: r._u.snapshotDate || '', asOf: r._u.at, file: r._u.file, batchId: r._u.id, importedBy: r._u.by,
      firstSeenAt: was ? was.firstSeenAt : now}));
  });
  /* ---- the wizard's lines for the same client and platform ---- */
  let shadowChanged = false;
  const shade = list => list.forEach(h=>{
    if(!h || h.source === 'multiasset' || !h.clientId || !inScope(h)) return;
    const beaten = maWins(h.clientId, h.platform);
    if(beaten && !h.deletedAt){ h.deletedAt = now; h.maShadowed = true; shadowChanged = true; }
    else if(!beaten && h.maShadowed){ delete h.deletedAt; delete h.maShadowed; shadowChanged = true; }
  });
  const legacyH = (DB.platformHoldings || []).filter(h=>h && h.source !== 'multiasset');
  const legacyS = (DB.platformSips || []).filter(x=>x && x.source !== 'multiasset');
  shade(legacyH); shade(legacyS);
  /* A line set aside by a hand entry (manualShadowed) is the same line: the
     setting aside is re-applied on save, so it is not a change of the upload's. */
  const sigOf = list => JSON.stringify(list.map(x=>Object.assign({}, x, {firstSeenAt: '', id: ''},
    x.manualShadowed ? {deletedAt: undefined, manualShadowed: undefined} : {})).sort((a, b)=>a.key < b.key ? -1 : 1));
  const finalH = keepOld(freshH, oldH), finalS = keepOld(freshS, oldS);
  freshH.length = 0; finalH.forEach(x=>freshH.push(x));
  freshS.length = 0; finalS.forEach(x=>freshS.push(x));
  const hChanged = shadowChanged || sigOf(Array.from(oldH.values())) !== sigOf(freshH);
  const sChanged = shadowChanged || sigOf(Array.from(oldS.values())) !== sigOf(freshS);
  if(hChanged){ DB.platformHoldings = legacyH.concat(freshH); await save('platformHoldings'); }
  if(sChanged){ DB.platformSips = legacyS.concat(freshS); await save('platformSips'); }
  /* The book's monthly line, as the platform import records it. */
  if((hChanged || sChanged) && !opts.noLedger && typeof aumLedgerRecord === 'function')
    await aumLedgerRecord(opts.asOn || '', opts.batchId || '');
  return {holdings: freshH.length, sips: freshS.length, changed: hChanged || sChanged};
}

/* =====================================================================
   SCREENS
   ===================================================================== */
function maStyle(){
  if(document.getElementById('maStyle')) return '';
  const s = document.createElement('style');
  s.id = 'maStyle';
  s.textContent = `
    .ma-cards{display:grid;grid-template-columns:repeat(auto-fill,minmax(200px,1fr));gap:10px;margin:8px 0 14px}
    .ma-rta-drop{border:2px dashed var(--line);border-radius:12px;padding:20px 16px;text-align:center;cursor:pointer}
    .ma-rta-drop:hover,.ma-rta-drop.drag{border-color:var(--navy-2);background:var(--gold-light)}
    .ma-card{border:1px solid var(--line);border-radius:10px;padding:10px 12px;background:var(--card);cursor:pointer}
    .ma-card:hover{border-color:var(--navy)}
    .ma-card .t{font-weight:700;font-size:13px}.ma-card .v{font-size:18px;font-weight:700;margin:4px 0}
    .ma-card .d{font-size:12px;color:var(--muted)}
    .ma-crumbs{font-size:12px;color:var(--muted);margin-bottom:8px}.ma-crumbs a{cursor:pointer;color:var(--navy)}
    .ma-alloc{display:flex;flex-direction:column;gap:6px}.ma-alloc-row{display:grid;grid-template-columns:150px 1fr 110px 54px;gap:8px;align-items:center;font-size:12px}
    .ma-bar{height:9px;border-radius:5px;background:var(--line);overflow:hidden}.ma-bar i{display:block;height:100%;background:var(--teal,var(--navy))}
    .ma-matrix td{vertical-align:middle}.ma-matrix input[type=file]{max-width:210px;font-size:12px}
    .ma-tpl{margin-top:3px;font-size:11.5px}.ma-tpl a{color:var(--info);text-decoration:none}.ma-tpl a:hover{text-decoration:underline}
    .ma-chip{display:inline-block;font-size:10px;padding:1px 6px;border-radius:8px;background:var(--line);margin-left:4px}
    .ma-seg{display:inline-flex;border:1px solid var(--line);border-radius:8px;overflow:hidden}
    .ma-seg button{border:0;background:transparent;padding:8px 14px;cursor:pointer;text-align:left}
    .ma-seg button.on{background:var(--navy);color:#fff}.ma-seg small{display:block;font-size:11px;opacity:.8}
    .ma-link{cursor:pointer;color:var(--navy);font-weight:600}
    @media (max-width:640px){.ma-alloc-row{grid-template-columns:90px 1fr 80px 44px}}
  `;
  document.head.appendChild(s);
  return '';
}
const maPct = n => (n === null || n === undefined || n === '' || !isFinite(Number(n))) ? '—' : (Math.round(Number(n) * 100) / 100) + '%';
const maMoney = n => (n === null || n === undefined) ? '—' : money(n);
const maDate = d => d ? fmtDate(d) : '—';
/* Everything here lives inside Setup › Platform Import Mapping, as its
   sections: Upload files, Uploaded data, SIPs and Column mapping. */
function maNav(section){ window._impMapSection = section; navigate('settings', 'importmaps'); }
function maGo(route){ window._maRoute = route || {page: 'home'}; maNav('data'); }
function maOpenClient(ck){ maGo({page: 'client', ck}); }
function maCrumbs(parts){
  return `<div class="ma-crumbs">${parts.map(([label, onclick])=>onclick ? `<a onclick="${onclick}">${esc(label)}</a>` : `<b>${esc(label)}</b>`).join(' › ')}</div>`;
}
function maKpis(t){
  return kpiCards([
    {label: 'Current value (AUM)', value: money(t.current_value)},
    {label: 'Invested', value: money(t.invested)},
    {label: 'Gain', html: `<span style="color:var(--${t.gain_loss >= 0 ? 'ok' : 'danger'})">${money(t.gain_loss)}</span>`
      + (t.return_pct === null ? '' : ` <small>${maPct(t.return_pct)}</small>`)},
    {label: 'XIRR', value: maPct(t.xirr)},
    {label: 'Monthly SIP', value: money(t.sip_monthly) + (t.live_sips ? ' · ' + t.live_sips + ' live' : ''),
      onclick: "maNav('sips')"},
    {label: 'Loans (LAS, not in AUM)', value: money(t.loans)},
  ]);
}
function maAllocHtml(holdings, total){
  const g = maGroup(holdings.filter(h=>h.product !== MA_LOANS), [], h=>h.asset_class || 'Unclassified', h=>h.asset_class || 'Unclassified');
  if(!g.length || !total) return '';
  return `<div class="section-title">Asset allocation</div><div class="ma-alloc">${g.map(a=>{
    const p = a.current_value / total * 100;
    return `<div class="ma-alloc-row"><span>${esc(a.label)}</span><span class="ma-bar"><i style="width:${Math.max(0, Math.min(100, p)).toFixed(1)}%"></i></span>
      <span class="se-r">${money(a.current_value)}</span><span class="se-r">${p.toFixed(1)}%</span></div>`;
  }).join('')}</div>`;
}
function maClientsTable(holdings, sips, opts){
  opts = opts || {};
  const q = maKey(MA.clientQ);
  let rows = maGroup(holdings, sips, r=>r._c.ck, r=>r._c.name);
  if(q) rows = rows.filter(r=>maKey(r.label).indexOf(q) >= 0);
  const shown = rows.slice(0, 300);
  return `<div class="list-searchrow"><input class="search list-search" id="maClientSearch" placeholder="Search clients" value="${esc(MA.clientQ)}"
      oninput="MA.clientQ=this.value; render()"><span class="small-note" style="margin:0">${rows.length} client${rows.length === 1 ? '' : 's'}${rows.length > shown.length ? ', the first ' + shown.length + ' shown' : ''}</span></div>
    ${repTable([{t: 'Client'}, {t: 'In BOSS'}, {t: 'Categories'}, {t: 'Platforms'}, {t: 'Invested', r: 1}, {t: 'Current value', r: 1},
      {t: 'Gain', r: 1}, {t: 'XIRR', r: 1}, {t: 'Monthly SIP', r: 1}, {t: 'Loans', r: 1}],
      shown.map(r=>{
        const one = (r.h[0] || r.s[0])._c;
        return `<tr class="row-clickable" onclick="maOpenClient('${jsq(r.key)}')"><td><b>${esc(r.label)}</b>${one.pan ? `<div class="small-note" style="margin:2px 0 0">${esc(bossMaskSafe(one.pan))}</div>` : ''}</td>
        <td>${one.clientId ? '<span class="badge ok">Matched</span>' : '<span class="badge muted">Not in BOSS</span>'}</td>
        <td>${r.products.map(p=>`<span class="ma-chip">${esc(p)}</span>`).join('')}</td>
        <td class="small-note">${esc(r.platformNames.join(', '))}</td>
        <td class="se-r">${money(r.invested)}</td><td class="se-r">${money(r.current_value)}</td>
        <td class="se-r ${r.gain_loss < 0 ? 'md-down' : ''}">${money(r.gain_loss)}</td><td class="se-r">${maPct(r.xirr)}</td>
        <td class="se-r">${r.sip_monthly ? money(r.sip_monthly) : '—'}</td><td class="se-r">${r.loanValue ? money(r.loanValue) : '—'}</td></tr>`;
      }), opts.empty || 'No client data here yet.')}`;
}
function bossMaskSafe(p){ return typeof bossMask === 'function' ? bossMask(p, 4) : p; }
function maEmptyHtml(){
  return `<div class="card"><div class="section-title" style="margin-top:0">No investment data yet</div>
    <div class="small-note">Upload AUM and SIP files for any platform and category from
      <a class="cell-link" href="javascript:void(0)" onclick="maNav('upload')">Platform Import Mapping › Upload files</a>. What is read is matched to BOSS's
      clients by PAN, then by name, and shows on their Portfolio tab, in Portfolio Review and in the book AUM.</div></div>`;
}

/* ---- the Dashboard: home, a category or platform, a client ---------- */
function viewAssets(){
  maStyle();
  if(!can('CMS','view')) return permissionWall('CMS');
  const r = window._maRoute || {page: 'home'};
  if(r.page === 'client') return maClientPage(r.ck);
  if(r.page === 'scope') return maScopePage(r);
  return maHomePage();
}
function maHomePage(){
  const v = maView();
  if(!v.holdings.length && !v.sips.length) return maEmptyHtml();
  const t = maSums(v.holdings, v.sips);
  const products = maGroup(v.holdings, v.sips, r=>r.product, r=>r.product)
    .sort((a, b)=>MA_PRODUCTS.indexOf(a.key) - MA_PRODUCTS.indexOf(b.key));
  const plats = maGroup(v.holdings, v.sips, r=>r.platform_key, r=>r.platform);
  const recent = maUploads().slice().sort((a, b)=>(b.seq || 0) - (a.seq || 0)).slice(0, 8);
  return `
    ${moduleHeader({title: 'All platforms', subtitle: t.clients + ' clients · ' + t.platforms + ' platforms · ' + t.files + ' files in use · as at ' + maDate(t.as_of),
      actions: [maCanUpload() ? {label: 'Upload files', icon: '⬆', onclick: "maNav('upload')"} : null,
        {label: 'Download Excel', icon: '⤓', onclick: "maExportXlsx({}, 'All clients')"}]})}
    ${maKpis(t)}
    <div class="section-title">Categories</div>
    <div class="ma-cards">${products.map(p=>`<div class="ma-card" onclick="maGo({page:'scope', product:'${jsq(p.key)}'})">
      <div class="t">${esc(MA_PRODUCT_LABEL[p.key] || p.key)}</div>
      <div class="v">${money(p.key === MA_LOANS ? p.loanValue : p.current_value)}</div>
      <div class="d">${p.clients} client${p.clients === 1 ? '' : 's'} · ${p.platforms} platform${p.platforms === 1 ? '' : 's'}${p.sip_monthly ? ' · SIP ' + money(p.sip_monthly) + '/mo' : ''}${p.key === MA_LOANS ? ' · not in AUM' : ''}</div></div>`).join('')}</div>
    <div class="section-title">Platforms</div>
    <div class="ma-cards">${plats.map(p=>`<div class="ma-card" onclick="maGo({page:'scope', platform:'${jsq(p.label)}'})">
      <div class="t">${esc(p.label)}</div><div class="v">${money(p.current_value || p.loanValue)}</div>
      <div class="d">${p.products.join(', ')} · ${p.clients} client${p.clients === 1 ? '' : 's'}${p.loanValue ? (p.current_value ? ' · loans ' + money(p.loanValue) : ' · loans, not in AUM') : ''}</div></div>`).join('')}</div>
    <div class="card">${maAllocHtml(v.holdings, t.current_value)}</div>
    <div class="card"><div class="section-title" style="margin-top:0">Recent updates</div>
      ${repTable([{t: 'When'}, {t: 'Platform'}, {t: 'Category'}, {t: 'File'}, {t: 'Version'}, {t: 'Data as of'}, {t: 'Rows', r: 1}],
        recent.map(u=>`<tr><td>${esc(fmtDate(u.at))}</td><td>${esc(u.platform)}</td><td>${esc(u.product)} · ${MA_KIND_LABEL[u.kind]}</td>
          <td class="small-note">${esc(u.file)}${u.uploadType === 'client' ? ' · for ' + esc(u.clientName) : ''}</td><td>v${u.version}</td>
          <td>${maDate(u.snapshotDate)}</td><td class="se-r">${u.rowsCount}</td></tr>`), 'No uploads yet.')}</div>
    <div class="card"><div class="section-title" style="margin-top:0">Clients</div>${maClientsTable(v.holdings, v.sips)}</div>`;
}
function maScopePage(r){
  const v = maView();
  const pk = r.platform ? maKey(r.platform) : '';
  const inScope = x => (!pk || x.platform_key === pk) && (!r.product || x.product === r.product);
  const h = v.holdings.filter(inScope), s = v.sips.filter(inScope);
  const title = r.platform && r.product ? r.platform + ' · ' + r.product : (r.platform || (MA_PRODUCT_LABEL[r.product] || r.product));
  const crumbs = maCrumbs([['All platforms', "maGo({page:'home'})"]].concat(
    r.platform && r.product ? [[r.platform, `maGo({page:'scope', platform:'${esc(r.platform)}'})`], [r.product]] : [[title]]));
  if(!h.length && !s.length) return crumbs + `<div class="card"><div class="small-note">No data uploaded here yet.</div></div>`;
  const t = maSums(h, s);
  const split = r.platform && !r.product
    ? maGroup(h, s, x=>x.product, x=>x.product).sort((a, b)=>MA_PRODUCTS.indexOf(a.key) - MA_PRODUCTS.indexOf(b.key))
    : (!r.platform ? maGroup(h, s, x=>x.platform_key, x=>x.platform) : []);
  const history = maUploads().filter(u=>(!pk || maKey(u.platform) === pk) && (!r.product || u.product === r.product))
    .sort((a, b)=>(b.seq || 0) - (a.seq || 0));
  return `${crumbs}
    ${moduleHeader({title, subtitle: t.clients + ' clients · ' + t.holdings + ' holdings' + (t.sips ? ' · ' + t.sips + ' SIPs' : '') + ' · as at ' + maDate(t.as_of),
      actions: [{label: 'Download Excel', icon: '⤓', onclick: `maExportXlsx({platform:'${esc(r.platform || '')}', product:'${esc(r.product || '')}'}, '${esc(title)}')`}]})}
    ${maKpis(t)}
    ${split.length ? `<div class="card"><div class="section-title" style="margin-top:0">${r.platform ? 'By category' : 'By platform'}</div>
      ${repTable([{t: r.platform ? 'Category' : 'Platform'}, {t: 'Clients', r: 1}, {t: 'Invested', r: 1}, {t: 'Current value', r: 1}, {t: 'Gain', r: 1},
        {t: 'XIRR', r: 1}, {t: 'Monthly SIP', r: 1}, {t: 'Loans', r: 1}],
        split.map(g=>`<tr class="row-clickable" onclick="maGo({page:'scope', platform:'${jsq(r.platform || g.label)}', product:'${jsq(r.product || g.key)}'})">
          <td><b>${esc(g.label)}</b></td><td class="se-r">${g.clients}</td><td class="se-r">${money(g.invested)}</td><td class="se-r">${money(g.current_value)}</td>
          <td class="se-r">${money(g.gain_loss)}</td><td class="se-r">${maPct(g.xirr)}</td><td class="se-r">${g.sip_monthly ? money(g.sip_monthly) : '—'}</td>
          <td class="se-r">${g.loanValue ? money(g.loanValue) : '—'}</td></tr>`))}</div>` : ''}
    <div class="card">${maAllocHtml(h, t.current_value)}</div>
    <div class="card"><div class="section-title" style="margin-top:0">Clients</div>${maClientsTable(h, s)}</div>
    <div class="card"><div class="section-title" style="margin-top:0">Update history</div>${maHistoryTable(history)}</div>`;
}
function maClientPage(ck){
  const v = maView();
  const h = v.holdings.filter(r=>r._c.ck === ck), s = v.sips.filter(r=>r._c.ck === ck);
  const allMine = v.all.filter(r=>r._c.ck === ck);
  const one = (h[0] || s[0] || allMine[0] || {})._c;
  const crumbs = maCrumbs([['All platforms', "maGo({page:'home'})"], [one ? one.name : 'Client']]);
  if(!one) return crumbs + `<div class="card"><div class="small-note">No data for this client yet.</div></div>`;
  const t = maSums(h, s);
  const pp = maGroup(h, s, r=>r.platform_key + '|' + r.product, r=>r.platform);
  const loans = h.filter(r=>r.product === MA_LOANS);
  const schemes = h.filter(r=>r.product !== MA_LOANS)
    .sort((a, b)=>MA_PRODUCTS.indexOf(a.product) - MA_PRODUCTS.indexOf(b.product) || a.platform.localeCompare(b.platform) || (b.current_value || 0) - (a.current_value || 0));
  const myUploads = Array.from(new Set(allMine.map(r=>r._u))).sort((a, b)=>(b.seq || 0) - (a.seq || 0));
  const curIds = new Set(h.concat(s).map(r=>r._u.id));
  return `${crumbs}
    ${moduleHeader({title: one.name, subtitle: (one.pan ? 'PAN ' + bossMaskSafe(one.pan) + ' · ' : '') + t.holdings + ' holdings · ' + t.sips + ' SIPs · as at ' + maDate(t.as_of),
      actions: [one.clientId ? {label: 'Open the client', icon: '👤', onclick: `navigate('cms','${esc(one.clientId)}')`} : null,
        {label: 'Download Excel', icon: '⤓', onclick: `maExportXlsx({ck:'${esc(ck)}'}, '${esc(one.name).replace(/'/g, '')}')`}]})}
    ${one.clientId ? '' : `<div class="small-note" style="margin-top:0">This client is not in BOSS yet — no client record carries this PAN or name, so the figures stay here and are not added to a BOSS client's portfolio.</div>`}
    ${maKpis(t)}
    <div class="card"><div class="section-title" style="margin-top:0">Category &amp; platform</div>
      ${repTable([{t: 'Platform'}, {t: 'Category'}, {t: 'Version'}, {t: 'Data as of'}, {t: 'Invested', r: 1}, {t: 'Current value', r: 1}, {t: 'Gain', r: 1},
        {t: 'XIRR', r: 1}, {t: 'Monthly SIP', r: 1}],
        pp.map(g=>{
          const u = g.h.concat(g.s).reduce((a, r)=>(!a || (r._u.seq || 0) > (a.seq || 0)) ? r._u : a, null);
          const prod = (g.h[0] || g.s[0]).product;
          return `<tr><td><b>${esc(g.label)}</b></td><td>${esc(prod)}</td><td>v${u.version}</td><td>${maDate(u.snapshotDate)}</td>
            <td class="se-r">${prod === MA_LOANS ? '—' : money(g.invested)}</td><td class="se-r">${money(prod === MA_LOANS ? g.loanValue : g.current_value)}${prod === MA_LOANS ? ' <span class="ma-chip">loan</span>' : ''}</td>
            <td class="se-r">${prod === MA_LOANS ? '—' : money(g.gain_loss)}</td><td class="se-r">${maPct(g.xirr)}</td><td class="se-r">${g.sip_monthly ? money(g.sip_monthly) : '—'}</td></tr>`;
        }))}</div>
    <div class="card">${maAllocHtml(h, t.current_value)}</div>
    <div class="card"><div class="section-title" style="margin-top:0">Scheme-wise investment details</div>${maHoldingsTable(schemes)}</div>
    ${s.length ? `<div class="card"><div class="section-title" style="margin-top:0">SIP details</div>${maSipTable(s, {noClient: true})}</div>` : ''}
    ${loans.length ? `<div class="card"><div class="section-title" style="margin-top:0">Loans against securities (not in AUM)</div>
      ${repTable([{t: 'Platform'}, {t: 'Loan / facility'}, {t: 'Outstanding', r: 1}, {t: 'As of'}],
        loans.map(l=>`<tr><td>${esc(l.platform)}</td><td>${esc(l.security_name || '—')}</td><td class="se-r">${money(l.current_value)}</td><td>${maDate(l.as_of || l._u.snapshotDate)}</td></tr>`))}</div>` : ''}
    <div class="card"><div class="section-title" style="margin-top:0">Update history</div>
      <div class="small-note" style="margin-top:0">Every upload with this client's data is kept. The latest version of each platform + category is used above.</div>
      ${repTable([{t: 'Uploaded'}, {t: 'Platform'}, {t: 'Category'}, {t: 'File'}, {t: 'Version'}, {t: 'Data as of'}, {t: 'Rows', r: 1}, {t: 'In use'}],
        myUploads.map(u=>`<tr><td>${esc(fmtDate(u.at))}</td><td>${esc(u.platform)}</td><td>${esc(u.product)} · ${MA_KIND_LABEL[u.kind]}</td>
          <td class="small-note">${esc(u.file)}</td><td>v${u.version}</td><td>${maDate(u.snapshotDate)}</td>
          <td class="se-r">${allMine.filter(r=>r._u === u).length}</td><td>${curIds.has(u.id) ? '<span class="badge ok">In use</span>' : '<span class="badge muted">Earlier</span>'}</td></tr>`))}</div>`;
}
function maHoldingsTable(rows, opts){
  opts = opts || {};
  return repTable([opts.client ? {t: 'Client'} : null, {t: 'Category'}, {t: 'Platform'}, {t: 'Scheme / security'}, {t: 'Asset class'}, {t: 'Folio / code'},
      {t: 'Units', r: 1}, {t: 'Invested', r: 1}, {t: 'Current value', r: 1}, {t: 'Gain', r: 1}, {t: 'Return', r: 1}, {t: 'XIRR', r: 1}, opts.editable ? {t: ''} : null].filter(Boolean),
    rows.map(r=>`<tr>${opts.client ? `<td>${esc(r._c.name)}</td>` : ''}<td>${esc(r.product)}</td><td>${esc(r.platform)}</td>
      <td><b>${esc(r.security_name || '—')}</b>${r.isin ? `<div class="small-note" style="margin:2px 0 0">${esc(r.isin)}</div>` : ''}${r.manual ? `<div class="small-note" style="margin:2px 0 0">entered by hand · ${esc(teamName(r._u.by))} · ${esc(maDate(String(r._u.at).slice(0, 10)))}</div>` : ''}</td>
      <td>${esc(r.asset_class || '—')}</td><td>${esc(r.identifier || '—')}</td>
      <td class="se-r">${r.quantity === null || r.quantity === undefined ? '—' : maRound(r.quantity, 3).toLocaleString(numberLocale())}</td>
      <td class="se-r">${maMoney(r.invested)}</td><td class="se-r">${maMoney(r.current_value)}</td>
      <td class="se-r ${(r.gain_loss || 0) < 0 ? 'md-down' : ''}">${maMoney(r.gain_loss)}</td><td class="se-r">${maPct(r.return_pct)}</td><td class="se-r">${maPct(r.xirr)}</td>
      ${opts.editable ? `<td><div class="row" style="gap:4px;flex-wrap:nowrap"><button class="btn ghost sm" onclick="maOpenEdit('${jsq(opts.clientId)}','aum','${jsq(maRowRef(r))}')">Edit</button>
        <button class="btn ghost sm" style="color:var(--danger)" onclick="maRemoveHolding('${jsq(opts.clientId)}','${jsq(maRowRef(r))}')">Remove</button></div></td>` : ''}</tr>`),
    'No holdings.');
}
function maRowRef(r){ return r._u.id + ':' + maRowsOf(r._u).indexOf(r); }
function maRowByRef(ref){
  const [uid_, i] = String(ref || '').split(':');
  const u = maUploads().find(x=>x.id === uid_);
  return u ? maRowsOf(u)[Number(i)] || null : null;
}
function maSipId(r){ return r._u.id + ':' + maRowsOf(r._u).indexOf(r); }
function maSipTable(rows, opts){
  opts = opts || {};
  return repTable([opts.noClient ? null : {t: 'Client'}, {t: 'Platform'}, {t: 'Category'}, {t: 'Scheme'}, {t: 'SIP amount', r: 1}, {t: 'Frequency'},
      {t: 'Monthly', r: 1}, {t: 'SIP day', r: 1}, {t: 'Start'}, {t: 'End'}, {t: 'Status'}, opts.editable ? {t: ''} : null].filter(Boolean),
    rows.map(r=>`<tr class="row-clickable" onclick="maOpenSip('${jsq(maSipId(r))}')">${opts.noClient ? '' : `<td><b>${esc(r._c.name)}</b></td>`}
      <td>${esc(r.platform)}</td><td>${esc(r.product)}</td><td>${esc(r.security_name || '—')}${r.identifier ? `<div class="small-note" style="margin:2px 0 0">${esc(r.identifier)}</div>` : ''}</td>
      <td class="se-r">${maMoney(r.sip_amount)}</td><td>${esc(r.frequency || '—')}</td><td class="se-r">${maMoney(r.monthly_amount)}</td>
      <td class="se-r">${r.sip_day || '—'}</td><td>${maDate(r.start_date)}</td><td>${maDate(r.end_date)}</td>
      <td>${r.live ? `<span class="badge ok">${esc(r.status || 'Active')}</span>` : `<span class="badge muted">${esc(r.status || 'Ended')}</span>`}</td>
      ${opts.editable ? `<td onclick="event.stopPropagation()"><div class="row" style="gap:4px;flex-wrap:nowrap"><button class="btn ghost sm" onclick="maOpenEdit('${jsq(opts.clientId)}','sip','${jsq(maRowRef(r))}')">Edit</button>
        <button class="btn ghost sm" style="color:var(--danger)" onclick="maRemoveHolding('${jsq(opts.clientId)}','${jsq(maRowRef(r))}')">Remove</button></div></td>` : ''}</tr>`),
    'No SIPs.');
}

/* ---- SIPs ------------------------------------------------------------ */
function viewAssetSips(){
  maStyle();
  if(!can('CMS','view')) return permissionWall('CMS');
  const v = maView();
  const q = maKey(MA.sipQ);
  let rows = v.sips.filter(s=>(!MA.sipLive || s.live) && (!MA.sipProduct || s.product === MA.sipProduct)
    && (!MA.sipPlatform || s.platform_key === MA.sipPlatform)
    && (!q || maKey(s._c.name + ' ' + (s.security_name || '') + ' ' + (s.identifier || '')).indexOf(q) >= 0));
  rows = rows.sort((a, b)=>(b.monthly_amount || 0) - (a.monthly_amount || 0) || a._c.name.localeCompare(b._c.name));
  const t = maSums([], rows);
  const plats = Array.from(new Map(v.sips.map(s=>[s.platform_key, s.platform])).entries());
  return `
    ${moduleHeader({title: '🔁 SIPs', subtitle: rows.length + ' SIP' + (rows.length === 1 ? '' : 's') + ' · ' + money(t.sip_monthly) + ' a month live',
      actions: [{label: 'Download Excel', icon: '⤓', onclick: "maExportXlsx({sipsOnly:true}, 'SIPs')"}]})}
    <div class="list-searchrow">
      <input class="search list-search" id="maSipSearch" placeholder="Search client, scheme or folio" value="${esc(MA.sipQ)}" oninput="MA.sipQ=this.value; render()">
      <select class="list-sort" onchange="MA.sipLive=this.value==='live'; render()">
        <option value="live" ${MA.sipLive ? 'selected' : ''}>Live SIPs</option><option value="all" ${MA.sipLive ? '' : 'selected'}>All SIPs</option></select>
      <select class="list-sort" onchange="MA.sipProduct=this.value; render()"><option value="">Every category</option>
        ${MA_PRODUCTS.map(p=>`<option value="${p}" ${MA.sipProduct === p ? 'selected' : ''}>${esc(p)}</option>`).join('')}</select>
      <select class="list-sort" onchange="MA.sipPlatform=this.value; render()"><option value="">Every platform</option>
        ${plats.map(([k, n])=>`<option value="${esc(k)}" ${MA.sipPlatform === k ? 'selected' : ''}>${esc(n)}</option>`).join('')}</select>
    </div>
    ${v.sips.length ? maSipTable(rows.slice(0, 1000)) : maEmptyHtml()}
    ${rows.length > 1000 ? `<div class="small-note">The first 1000 are shown; narrow the search, or download the Excel for all of them.</div>` : ''}`;
}
const MA_STEP_MONTHS = {Monthly: 1, Quarterly: 3, 'Half Yearly': 6, Yearly: 12};
function maAddMonths(iso, n){
  const [y, m, d] = iso.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1 + n, 1));
  const last = new Date(Date.UTC(dt.getUTCFullYear(), dt.getUTCMonth() + 1, 0)).getUTCDate();
  dt.setUTCDate(Math.min(d, last));
  return dt.toISOString().slice(0, 10);
}
/* Installments so far, installments left and the next due date, worked
   out from the dates and the frequency. Estimates: the files do not list
   the actual debits. */
function maSchedule(s, today){
  today = today || maToday();
  const step = MA_STEP_MONTHS[s.frequency];
  if(!step || !/^\d{4}-\d{2}-\d{2}$/.test(s.start_date || '')) return null;
  const end = /^\d{4}-\d{2}-\d{2}$/.test(s.end_date || '') ? s.end_date : null;
  let paid = 0, next = null, cur = s.start_date;
  for(let i = 0; i < 1200; i++){
    if(end && cur > end) break;
    if(cur > today){ next = cur; break; }
    paid++;
    cur = maAddMonths(s.start_date, step * (i + 1));
  }
  let total = null;
  if(end){ total = 0; for(let i = 0; i < 1200 && maAddMonths(s.start_date, step * i) <= end; i++) total++; }
  return {paid, total, remaining: total === null ? null : Math.max(total - paid, 0), next_due: s.live ? next : null,
    invested_estimate: s.sip_amount ? paid * s.sip_amount : null};
}
function maOpenSip(ref){
  const [uid_, idx] = String(ref).split(':');
  const u = maUploads().find(x=>x.id === uid_);
  const s = u ? maRowsOf(u)[Number(idx)] : null;
  if(!s){ alert('That SIP is no longer on file.'); return; }
  maState();
  const st = maState(), cur = new Set(st.sips);
  const same = r => r._c.ck === s._c.ck && ((s.isin && r.isin === s.isin) || (s.identifier && r.identifier === s.identifier)
    || maKey(r.security_name) === maKey(s.security_name));
  const history = st.all.filter(r=>r._u.kind === 'sip' && r.platform_key === s.platform_key && r.product === s.product && same(r))
    .sort((a, b)=>(b._u.seq || 0) - (a._u.seq || 0));
  const holding = st.holdings.filter(same);
  const others = st.sips.filter(r=>r._c.ck === s._c.ck && r !== s);
  const sch = maSchedule(s);
  const line = (l, v) => `<div class="rms-insight-row"><label>${esc(l)}</label><div>${v}</div></div>`;
  openModal(esc(s.security_name || 'SIP'), `
    <div class="small-note" style="margin-top:0">${esc(s._c.name)} · ${esc(s.platform)} · ${esc(s.product)} · ${cur.has(s) ? 'the version in use' : 'an earlier version'}</div>
    <div class="rms-insight">
      ${line('SIP amount', maMoney(s.sip_amount))}${line('Frequency', esc(s.frequency || '—'))}
      ${line('Monthly equivalent', maMoney(s.monthly_amount))}${line('SIP day', s.sip_day || '—')}
      ${line('Status', s.live ? `<span class="badge ok">${esc(s.status || 'Active')}</span>` : `<span class="badge muted">${esc(s.status || 'Ended')}</span>`)}
      ${line('Folio / registration', esc(s.identifier || '—'))}${line('ISIN', esc(s.isin || '—'))}
      ${line('Start · end', maDate(s.start_date) + ' → ' + maDate(s.end_date))}
      ${sch ? line('Installments so far', sch.paid + (sch.total !== null ? ' of ' + sch.total + ' (' + sch.remaining + ' left)' : '')) : ''}
      ${sch && sch.next_due ? line('Next installment', maDate(sch.next_due)) : ''}
      ${sch && sch.invested_estimate ? line('Invested through this SIP (estimate)', money(sch.invested_estimate)) : ''}
      ${line('Source', esc(s._u.file) + ' · v' + s._u.version + ' · data as of ' + maDate(s._u.snapshotDate))}
    </div>
    ${holding.length ? `<div class="section-title">Current holding in this scheme</div>${maHoldingsTable(holding)}` : ''}
    ${history.length > 1 ? `<div class="section-title">How this SIP changed across uploads</div>
      ${repTable([{t: 'Version'}, {t: 'Data as of'}, {t: 'Amount', r: 1}, {t: 'Monthly', r: 1}, {t: 'Frequency'}, {t: 'Status'}],
        history.map(r=>`<tr><td>v${r._u.version}${cur.has(r) ? ' <span class="ma-chip">in use</span>' : ''}</td><td>${maDate(r._u.snapshotDate)}</td>
          <td class="se-r">${maMoney(r.sip_amount)}</td><td class="se-r">${maMoney(r.monthly_amount)}</td><td>${esc(r.frequency || '—')}</td><td>${esc(r.status || '—')}</td></tr>`))}` : ''}
    ${others.length ? `<div class="section-title">Other SIPs of ${esc(s._c.name)}</div>${maSipTable(others, {noClient: true})}` : ''}
  `, `<button class="btn" onclick="closeModal()">Close</button>`);
}

/* ---- Upload (the Admin Panel) --------------------------------------- */
function maLastUpload(p, kind){
  return maUploads().filter(u=>maKey(u.platform) === maKey(p.name) && u.product === p.product && u.kind === kind
    && u.uploadType === MA.uploadType && (MA.uploadType !== 'client' || maKey(u.clientName) === maKey(MA.clientName)))
    .sort((a, b)=>(b.seq || 0) - (a.seq || 0))[0] || null;
}
function maHistoryTable(list, opts){
  opts = opts || {};
  const cur = maState().currentUploads;
  const mayRemove = maCanUpload();
  return repTable([{t: 'Uploaded'}, {t: 'Type'}, {t: 'Platform'}, {t: 'Category'}, {t: 'File'}, {t: 'Version'}, {t: 'Data as of'},
      {t: 'Rows', r: 1}, {t: 'Clients', r: 1}, {t: 'In use'}, mayRemove ? {t: ''} : null].filter(Boolean),
    list.map(u=>`<tr><td>${esc(fmtDate(u.at))}<div class="small-note" style="margin:2px 0 0">${esc(teamName(u.by))}</div></td>
      <td>${u.uploadType === 'client' ? 'Client Wise<div class="small-note" style="margin:2px 0 0">' + esc(u.clientName) + '</div>' : 'Platform Wise'}</td>
      <td>${esc(u.platform)}</td><td>${esc(u.product)} · ${MA_KIND_LABEL[u.kind]}</td>
      <td class="small-note">${u.hasFile ? `<a class="cell-link" href="javascript:void(0)" onclick="maDownloadOriginal('${jsq(u.id)}')">${esc(u.file)}</a>` : esc(u.file)}
        ${u.notes ? `<div>${esc(u.notes)}</div>` : ''}${u.unmatched && u.unmatched.length ? `<div>Not in BOSS: ${esc(u.unmatched.slice(0, 6).join(', '))}${u.unmatched.length > 6 ? ' and ' + (u.unmatched.length - 6) + ' more' : ''}</div>` : ''}</td>
      <td>v${u.version}</td><td>${maDate(u.snapshotDate)}</td><td class="se-r">${u.rowsCount}</td><td class="se-r">${u.clientsCount}</td>
      <td>${cur.has(u.id) ? '<span class="badge ok">In use</span>' : '<span class="badge muted">Earlier</span>'}</td>
      ${mayRemove ? `<td><button class="btn sm ghost" onclick="maRemoveUpload('${jsq(u.id)}')">Remove</button></td>` : ''}</tr>`),
    opts.empty || 'No uploads yet.');
}
function viewAssetUpload(){
  maStyle();
  if(!maCanUpload()) return permissionWall('CMS');
  const plats = maPlatforms();
  const nPicked = Object.keys(MA.picked).filter(k=>MA.picked[k]).length;
  const clientNames = (DB.clients || []).filter(c=>!c.deletedAt && c.cmsName).map(c=>c.cmsName).sort();
  const hq = maKey(MA.histQ);
  const hist = maUploads().slice().sort((a, b)=>(b.seq || 0) - (a.seq || 0))
    .filter(u=>!hq || maKey([u.platform, u.product, u.file, u.clientName].join(' ')).indexOf(hq) >= 0);
  return `
    ${moduleHeader({title: 'Upload platform files', subtitle: 'AUM and SIP files for every platform and category (MF, Stocks, PMS, AIF, Bonds, LAS, Other), Excel, CSV, dBase or PDF'})}
    <div class="card" id="maRtaHelp" style="border-left:3px solid var(--accent,#4c6ef5)">
      <div class="section-title" style="margin-top:0">CAMS and KFintech mailback reports</div>
      <div class="small-note" style="margin:0">Upload the registrars' files exactly as they are mailed — no editing. Under <b>MF · CAMS</b> or <b>MF · KFintech</b>:
        the <b>folio-wise AUM / unit balance</b> report as the AUM file (KFintech <b>MFSD203</b>, CAMS unit-balance report) and the <b>SIP registration</b>
        report as the SIP file (KFintech <b>MFSD230</b>, CAMS <b>WBR49</b>). CSV and CAMS's <b>.dbf</b> files are read directly, up to 100 MB.
        Each folio becomes a holding (units, NAV, value, ISIN) on the right client — matched by PAN, then folio, then name — and the client's PAN, e-mail,
        mobile and address are filled in. STP / SWP lines are not SIPs and are left out; transaction reports (MFSD201, WBR2) are recognised and not added,
        so nothing is counted twice. A file put in the wrong column is filed as what it is.</div></div>
    <div class="card">
      <div class="section-title" style="margin-top:0">1. Upload type</div>
      <div class="ma-seg" role="tablist">
        <button type="button" class="${MA.uploadType === 'client' ? 'on' : ''}" onclick="MA.uploadType='client'; render()"><b>Client Wise</b><small>Files for one client</small></button>
        <button type="button" class="${MA.uploadType === 'platform' ? 'on' : ''}" onclick="MA.uploadType='platform'; render()"><b>Platform Wise</b><small>Bulk files with many clients</small></button>
      </div>
      <div class="form-grid" style="margin-top:12px">
        ${MA.uploadType === 'client' ? `<div class="field"><label>Client name <span class="req">*</span></label>
          <input type="text" id="maClientName" list="maClientList" value="${esc(MA.clientName)}" placeholder="A BOSS client, or a name" autocomplete="off"
            onchange="MA.clientName=this.value; render()">
          <datalist id="maClientList">${clientNames.slice(0, 3000).map(n=>`<option value="${esc(n)}">`).join('')}</datalist>
          <div class="small-note" style="margin:4px 0 0">${maClientFromName(MA.clientName) ? 'Matched to the BOSS client of that name.' : (MA.clientName ? (MA.createClients ? 'No BOSS client has this name yet; one is added when you upload.' : 'No BOSS client has this name; the data stays on the upload screens until one is added.') : '')}</div></div>` : ''}
        <div class="field"><label>Data as of <span class="small-note">(optional)</span></label>
          <input type="date" id="maSnapDate" value="${esc(MA.snapDate)}" onchange="MA.snapDate=this.value">
          <div class="small-note" style="margin:4px 0 0">Leave blank to use the date in each file, or today.</div></div>
        <div class="field"><label>File password <span class="small-note">(only for locked PDF or Excel files)</span></label>
          <input type="password" id="maPdfPassword" autocomplete="off" placeholder="Optional">
          <div class="small-note" style="margin:4px 0 0">Used to open the file in this browser, never sent or stored.</div></div>
      </div>
      <div class="ma-opts" style="margin-top:10px;display:flex;gap:18px;flex-wrap:wrap">
        <label class="row" style="gap:6px"><input type="checkbox" id="maCreateClients" ${MA.createClients ? 'checked' : ''} onchange="MA.createClients=this.checked; render()">
          Add clients that aren't in BOSS yet</label>
        <label class="row" style="gap:6px"><input type="checkbox" id="maOverwrite" ${MA.overwrite ? 'checked' : ''} onchange="MA.overwrite=this.checked">
          Overwrite client details already filled in (PAN, mobile, email, date of birth, branch, RM, associate)</label>
      </div>
      <div class="field" style="margin:10px 0 0;max-width:420px"><label>RM for clients without one</label>
        <select id="maRm" onchange="MA.rm=this.value">${maRmOptionsHtml(MA.rm, 'None \u2014 use the RM named in the file')}</select>
        <div class="small-note" style="margin:4px 0 0">Clients added or matched by the upload who have no RM yet are mapped to this person,
          who is told in BOSS and finds them in their CMS list. An RM named in the file is used first.</div></div>
      <div class="small-note" style="margin:6px 0 0">Everything uploaded goes into BOSS itself: the client record, the client's Portfolio tab,
        the Main Dashboard's Live AUM and Live SIP, Portfolio Review and the reports. Blank client details are always filled in from the file.</div>
    </div>
    ${typeof rtamCardHtml === 'function' ? rtamCardHtml() : ''}
    ${maRtaCardHtml()}
    <div class="card">
      <div class="between"><div class="section-title" style="margin:0">2. Choose files <span class="small-note">AUM and SIP file for each platform</span></div>
        <button class="btn sm" onclick="MA.addOpen=!MA.addOpen; render()">+ Add platform</button></div>
      ${MA.addOpen ? `<div class="row" style="gap:8px;margin:10px 0;flex-wrap:wrap">
        <input type="text" id="maNewPlatform" placeholder="Platform name" maxlength="80">
        <select id="maNewProduct">${MA_PRODUCTS.map(p=>`<option value="${p}">${esc(p)}</option>`).join('')}</select>
        <button class="btn sm primary" onclick="maAddPlatform()">Add</button></div>` : ''}
      <div class="table-wrap"><table class="ma-matrix"><thead><tr><th>Category</th><th>Platform</th><th>AUM file</th><th>SIP file</th>
        <th>Last update ${MA.uploadType === 'client' ? (MA.clientName ? 'for ' + esc(MA.clientName) : '') : '(bulk files)'}</th></tr></thead>
      <tbody>${plats.map(p=>{
        const la = maLastUpload(p, 'aum'), ls = maLastUpload(p, 'sip');
        const last = [la, ls].filter(Boolean).sort((a, b)=>(b.seq || 0) - (a.seq || 0))[0];
        const fileCell = kind => `<input type="file" accept=".xlsx,.xls,.csv,.txt,.tsv,.dbf,.pdf" data-ma="${esc(p.id)}:${kind}" onchange="maPick(this)" ${MA.busy ? 'disabled' : ''}>
          ${MA.picked[p.id + ':' + kind] ? `<div class="small-note" style="margin:2px 0 0">${esc(MA.picked[p.id + ':' + kind].name)}</div>` : ''}
          <div class="ma-tpl"><a href="javascript:void 0" data-tpl="${esc(p.id)}:${kind}" onclick="maDownloadTemplate('${jsq(p.id)}', '${kind}')"
            title="An Excel sheet laid out as this file should be, with sample rows and a guide to every column">⬇ Sample template</a>${
            kind === 'aum' && maKey(p.product + ' ' + p.name) === 'mf nj' ? ` · <a href="javascript:void 0" data-tpl="${esc(p.id)}:folio"
            onclick="maDownloadTemplate('${jsq(p.id)}', 'aum', 'nj_folio')" title="NJ's Folio Detail report fills in the client records; it goes in this same AUM column">Folio Detail</a>` : ''}</div>`;
        return `<tr><td>${esc(p.product)}</td><td><b>${esc(p.name)}</b></td><td>${fileCell('aum')}</td><td>${fileCell('sip')}</td>
          <td class="small-note">${last ? 'v' + last.version + ' · ' + esc(fmtDate(last.at)) + ' · data as of ' + maDate(last.snapshotDate) : '—'}</td></tr>`;
      }).join('')}</tbody></table></div>
      <div class="between" style="margin-top:10px">
        <span class="small-note" id="maUploadMsg" style="margin:0">${esc(MA.msg || (nPicked ? nPicked + ' file' + (nPicked === 1 ? '' : 's') + ' chosen' : ''))}</span>
        <div class="row" style="gap:8px"><button class="btn" onclick="MA.picked={}; MA.msg=''; render()" ${MA.busy ? 'disabled' : ''}>Clear</button>
          <button class="btn primary" id="maUploadAll" onclick="maUploadAll()" ${MA.busy || !nPicked ? 'disabled' : ''}>${MA.busy ? 'Uploading…' : 'Upload All'}</button></div>
      </div>
    </div>
    ${maColumnNamesHtml()}
    ${maNoRmHtml()}
    <div class="card" id="maImported">
      <div class="between"><div class="section-title" style="margin:0">Imported data</div>
        <span class="small-note" style="margin:0">Remove one upload below, an old import here, or everything at once.</span></div>
      ${maLegacyImportsHtml()}
    </div>
    <div class="card">
      <div class="between"><div class="section-title" style="margin:0">Update history</div>
        <span class="small-note" style="margin:0">Every upload is kept. The screens use the latest version of each platform + category.</span></div>
      <div class="list-searchrow"><input class="search list-search" id="maHistSearch" placeholder="Search uploads" value="${esc(MA.histQ)}" oninput="MA.histQ=this.value; render()"></div>
      ${maHistoryTable(hist.slice(0, 300))}
    </div>
    ${isAdmin() ? `<div class="card" style="border-left:3px solid var(--danger)">
      <div class="between"><div><div class="section-title" style="margin:0">Delete all imported data</div>
        <div class="small-note" style="margin:4px 0 0">Deletes every uploaded file and every imported holding and SIP, including those from the old platform import,
          so the Main Dashboard and the client pages go back to the BOSS ledger. Clients, their details and the platform list are kept. This can't be undone.</div></div>
        <button class="btn danger" onclick="maResetAll()">Delete all imported data</button></div></div>` : ''}`;
}
/* WHO WORKS THE IMPORTED CLIENTS.

   A client an upload added is a CMS client like any other, and is worked
   by its RM. Those still without one are listed here and mapped to an RM
   in one go; the RM is told and finds them in their own CMS list. */
function maRmChoices(){ return typeof activeTeam === 'function' ? activeTeam() : (DB.team || []); }
function maRmOptionsHtml(sel, none){
  return `<option value="">${esc(none)}</option>` + maRmChoices().map(t=>
    `<option value="${esc(t.id)}" ${t.id === sel ? 'selected' : ''}>${esc(t.name)}${t.role ? ' \u00b7 ' + esc(roleOf(t)) : ''}</option>`).join('');
}
function maClientsWithoutRm(){
  const imported = new Set((DB.platformHoldings || []).concat(DB.platformSips || []).filter(x=>x && !x.deletedAt && x.clientId).map(x=>x.clientId));
  return (DB.clients || []).filter(c=>c && !c.deletedAt && !c.rmName
    && (imported.has(c.id) || /^Platform upload/.test(c.createdVia || '')));
}
function maNoRmHtml(){
  if(!can('CMS', 'assign')) return '';
  const list = maClientsWithoutRm();
  if(!list.length) return '';
  return `<div class="card" id="maNoRm" style="border-left:3px solid var(--warn)">
    <div class="between"><div><div class="section-title" style="margin:0">Imported clients without an RM <span class="small-note">${list.length}</span></div>
      <div class="small-note" style="margin:4px 0 0">${esc(list.slice(0, 8).map(c=>c.cmsName || clientCode(c)).join(', '))}${list.length > 8 ? ' and ' + (list.length - 8) + ' more' : ''}.
        Nobody is working them until they have an RM.</div></div>
      <div class="row" style="gap:8px"><select id="maNoRmRm" onchange="MA.noRmRm=this.value">${maRmOptionsHtml(MA.noRmRm, 'Choose an RM')}</select>
        <button class="btn primary" onclick="maAssignRm()">Map to RM</button></div></div>
  </div>`;
}
async function maAssignRm(ids, rm){
  if(!can('CMS', 'assign')){ alert('You do not have Assign permission on CMS.'); return; }
  rm = rm || MA.noRmRm || ((document.getElementById('maNoRmRm') || {}).value || '');
  if(!rm || !maRmChoices().some(t=>t.id === rm)){ alert('Choose the RM first.'); return; }
  const list = ids ? (DB.clients || []).filter(c=>ids.indexOf(c.id) >= 0 && !c.deletedAt) : maClientsWithoutRm();
  if(!list.length) return;
  list.forEach(c=>{ c.rmName = rm; c.modifiedBy = currentUser; c.modifiedAt = new Date().toISOString(); });
  await save('clients');
  for(const c of list) await logAudit('CMS', c.id, 'RM mapped', [{field: 'rmName', oldValue: '', newValue: teamName(rm)}]);
  await maTellRms({[rm]: list.map(c=>c.cmsName || '')}, 'imported data');
  MA.noRmRm = '';
  render();
  return list.length;
}
async function maTellRms(assigned, from){
  for(const rm of Object.keys(assigned || {})){
    const names = assigned[rm];
    if(!rm || rm === currentUser || !names.length || typeof notifyUser !== 'function') continue;
    await notifyUser(rm, {kind: 'cms-rm-mapped', view: 'cms', title: names.length === 1 ? 'Client mapped to you: ' + names[0] : names.length + ' clients mapped to you',
      body: 'From ' + from + ' by ' + teamName(currentUser) + '. ' + names.slice(0, 6).join(', ') + (names.length > 6 ? ' and ' + (names.length - 6) + ' more' : '') + '. They are in your CMS list.'});
  }
}
/* The old platform import (before uploads were the one door) left
   holdings and SIPs of its own, one batch per file. Each batch can be
   taken out here: the lines it wrote go, and BOSS reads the ledger, or a
   newer upload, for those clients again. */
function maLegacyLines(batchId){
  const mine = x => x && x.source !== 'multiasset' && x.batchId === batchId;
  return {h: (DB.platformHoldings || []).filter(mine), s: (DB.platformSips || []).filter(mine)};
}
function maLegacyImportsHtml(){
  const batches = (DB.importBatches || []).filter(b=>!b.removedAt).map(b=>Object.assign({b}, maLegacyLines(b.id)))
    .filter(x=>x.h.length || x.s.length).sort((a, b)=>String(b.b.at).localeCompare(String(a.b.at)));
  if(!batches.length) return '<div class="small-note">No data from the old platform import is left. Uploaded files are listed under Update history, each with Remove.</div>';
  const may = maCanUpload();
  return `<div class="small-note" style="margin-top:4px">From the old platform import (Finowise, Anand Rathi, NJ reports):</div>
    <div class="table-wrap"><table><thead><tr><th>Imported</th><th>Report</th><th>File</th><th class="se-r">Holdings</th><th class="se-r">SIPs</th><th class="se-r">Value</th>${may ? '<th></th>' : ''}</tr></thead>
    <tbody>${batches.map(x=>`<tr><td>${esc(fmtDate(String(x.b.at).slice(0, 10)))}<div class="small-note" style="margin:2px 0 0">${esc(teamName(x.b.by))}</div></td>
      <td>${esc(typeof impPlatformLabel === 'function' ? impPlatformLabel(x.b.platform) : x.b.platform)} · ${esc(x.b.report || '')}</td><td class="small-note">${esc(x.b.file || '')}</td>
      <td class="se-r">${x.h.length}</td><td class="se-r">${x.s.length}</td>
      <td class="se-r">${money(x.h.filter(h=>!h.deletedAt).reduce((n, h)=>n + (Number(h.current) || 0), 0) + x.s.filter(v=>!v.deletedAt).reduce((n, v)=>n + (Number(v.monthlyAmount || v.amount) || 0), 0))}</td>
      ${may ? `<td><button class="btn sm ghost" onclick="maRemoveLegacyBatch('${jsq(x.b.id)}')">Delete</button></td>` : ''}</tr>`).join('')}</tbody></table></div>`;
}
async function maRemoveLegacyBatch(id){
  if(!maCanUpload()){ alert('You do not have permission to delete imported data.'); return; }
  const b = (DB.importBatches || []).find(x=>x.id === id);
  if(!b) return;
  const l = maLegacyLines(id);
  if(!confirm('Delete what "' + (b.file || id) + '" imported: ' + l.h.length + ' holding line' + (l.h.length === 1 ? '' : 's') + ' and '
    + l.s.length + ' SIP line' + (l.s.length === 1 ? '' : 's') + '?\n\nThe clients stay. This cannot be undone.')) return;
  const gone = new Set(l.h.concat(l.s));
  DB.platformHoldings = (DB.platformHoldings || []).filter(x=>!gone.has(x));
  DB.platformSips = (DB.platformSips || []).filter(x=>!gone.has(x));
  if(l.h.length) await save('platformHoldings');
  if(l.s.length) await save('platformSips');
  b.removedAt = new Date().toISOString(); b.removedBy = currentUser;
  await save('importBatches');
  await logAudit('Import', id, 'Imported data deleted', [{field: 'Batch', oldValue: (b.file || id) + ' · ' + l.h.length + ' holdings, ' + l.s.length + ' SIPs', newValue: ''}]);
  await maSyncCrm();
  render();
}
function maClientFromName(name){
  const n = maKey(name);
  if(!n) return null;
  const hits = (DB.clients || []).filter(c=>!c.deletedAt && maKey(c.cmsName) === n);
  return hits.length === 1 ? hits[0] : null;
}
function maPick(input){
  const [pid, kind] = String(input.getAttribute('data-ma')).split(':');
  const f = input.files && input.files[0];
  if(f) MA.picked[pid + ':' + kind] = f; else delete MA.picked[pid + ':' + kind];
  MA.msg = '';
  const n = Object.keys(MA.picked).length;
  const m = document.getElementById('maUploadMsg'); if(m) m.textContent = n ? n + ' file' + (n === 1 ? '' : 's') + ' chosen' : '';
  const b = document.getElementById('maUploadAll'); if(b) b.disabled = !n;
}
async function maAddPlatform(){
  const name = maTidy((document.getElementById('maNewPlatform') || {}).value).slice(0, 80);
  const product = (document.getElementById('maNewProduct') || {}).value;
  if(!name){ alert('Enter the platform name.'); return; }
  const list = maPlatforms({all: true}).slice();
  if(list.some(p=>maKey(p.name) === maKey(name) && p.product === product)){ alert(name + ' is already listed under ' + product + '.'); return; }
  list.push({id: maKey(product + ' ' + name).replace(/\s+/g, '-') + '-' + Date.now().toString(36), name, product});
  list.sort((a, b)=>MA_PRODUCTS.indexOf(a.product) - MA_PRODUCTS.indexOf(b.product));
  DB.config.assetPlatforms = list;
  await save('config');
  await logAudit('Settings', 'assetPlatforms', 'Multi-asset platform added', [{field: product, oldValue: '', newValue: name}]);
  MA.addOpen = false;
  render();
}
/* =====================================================================
   THE PLATFORM REPORTS BOSS KNOWS COLUMN BY COLUMN

   Finowise, Anand Rathi and NJ send AUM and SIP reports whose every
   column has a place in BOSS (IMPORT_FORMATS): the client's PAN, mobile
   and RM, each sleeve of the AUM, the SIP's folio and dates. When an
   uploaded Excel file is one of them it is read that way — the same
   reading, checks and client matching the old import ran — and turned
   into rows here, so there is one door for every file.
   ===================================================================== */
function maLooseHead(h){ return String(h == null ? '' : h).toLowerCase().replace(/[^a-z0-9]/g, ''); }
/* REPORTS THAT ARE NOT HOLDINGS.

   Two kinds of platform file look like an AUM report and must not be read
   as one. A summary — NJ's Group Wise AUM (the Investor Wise figures added
   up by family) or Finowise's Branch Wise AUM (one line per branch) — is
   the same money again, so adding it would count it twice; it is named
   and left out. NJ's Folio Detail report carries no values at all, only
   who each investor is, so it fills in the client records and nothing
   else. */
const MA_DETAILS_ONLY = 'Client details only';
/* A holding whose file left its scheme / strategy name blank. */
const MA_UNNAMED_HOLDING = '(not named in the file)';
function maSpecialLayout(read, heads, kind){
  const has = h => heads.has(maLooseHead(h));
  if(kind === 'aum' && has('Group') && has('Partner/Employee') && !has('Investor') && (has('TOTAL') || has('EQUITY')))
    return {fmt: {id: 'nj_group', label: 'NJ — Group Wise AUM Report'}, rows: [], failed: 0, notes: ['This is NJ\u2019s Group Wise AUM report: '
      + 'the Investor Wise figures added up by family group. It is not added, so nothing is counted twice \u2014 upload the NJ Investor Wise AUM report for these clients']};
  if(has('Branch Name') && read.headers.filter(h=>/^[A-Za-z]{3}-\d{4}$/.test(String(h).trim())).length >= 2)
    return {fmt: {id: 'branch_summary', label: 'Branch Wise AUM Report'}, rows: [], failed: 0, notes: ['This is a Branch Wise AUM summary: '
      + 'one total per branch per month, with no clients in it. It is not added, so nothing is counted twice \u2014 the client-wise AUM reports make up these totals']};
  if(has('Folio No') && has('Investor Name') && has('First Holder PAN')){
    const col = h => read.headers.findIndex(x=>maLooseHead(x) === maLooseHead(h));
    const C = {name: col('Investor Name'), group: col('Group'), pan: col('First Holder PAN'), dob: col('First holder DOB'),
      mobile: col('Mobile No'), email: col('Email'), street: col('Address'), city: col('City'), zip: col('Pin code'), state: col('State'),
      accNo: col('Bank Ac No.'), bank: col('Bank_Name'), bbranch: col('Bank Branch'), ifsc: col('IFSC Code'), rm: col('Partner/ Employee')};
    const val = (r, i) => { const v = i < 0 ? '' : String(r[i] == null ? '' : r[i]).trim(); return v === '-' ? '' : v; };
    const TYPES = {pan: 'pan', dob: 'date', mobile: 'mobile', email: 'email', mailingStreet: 'text', mailingCity: 'text',
      mailingZip: 'text', mailingState: 'text', accNo: 'text', bankName: 'text', branchName: 'text', ifsc: 'text'};
    const rows = [];
    read.rows.forEach(r=>{
      const name = val(r, C.name);
      if(!name) return;
      const raw = {pan: val(r, C.pan).toUpperCase(), dob: val(r, C.dob), mobile: val(r, C.mobile), email: val(r, C.email),
        mailingStreet: val(r, C.street), mailingCity: val(r, C.city), mailingZip: val(r, C.zip), mailingState: val(r, C.state),
        accNo: val(r, C.accNo), bankName: val(r, C.bank), branchName: val(r, C.bbranch), ifsc: val(r, C.ifsc).toUpperCase()};
      const cd = {};
      Object.keys(raw).forEach(k=>{
        if(!raw[k]) return;
        const cell = typeof impCell === 'function' ? impCell(TYPES[k], raw[k]) : {v: raw[k]};
        if(!cell.err && cell.v !== '' && cell.v !== null && cell.v !== undefined) cd[k] = cell.v;
      });
      rows.push({client_name: impNormName(name), pan: cd.pan || null, cd, level: 'details'});
    });
    const people = new Set(rows.map(h=>h.pan || maKey(h.client_name))).size;
    return {fmt: {id: 'nj_folio', label: 'NJ — Folio Detail Report'}, rows, failed: 0, detailsOnly: true,
      notes: ['Read as the NJ Folio Detail report: ' + rows.length + ' folios of ' + people + ' investors. It carries no values, so it fills in the '
        + 'client records (PAN, date of birth, mobile, email, address, bank) and adds no holdings']};
  }
  return null;
}
/* =====================================================================
   RTA MAILBACK REPORTS — CAMS AND KFINTECH

   The registrars' own reports, exactly as they are mailed: KFintech's CSVs
   (MFSD203 folio-wise AUM, MFSD230 SIP/STP registrations, MFSD201
   transactions) and CAMS's dBase files (WBR49 SIP/STP registrations, the
   folio-wise AUM / unit-balance reports, WBR2 transactions, the investor
   master). They are recognised by their columns, not their file names, so
   a report CAMS or KFintech renames still lands.

     AUM          one holding per folio and scheme: units, NAV, value, ISIN,
                  the investor's PAN, e-mail, mobile and address. Zero
                  balances are left out.
     SIP          one registration per line. STP and SWP lines are not SIPs
                  and are left out; a ceased or ended SIP is kept but not
                  counted in Live SIP. KFintech's SIP file carries no PAN,
                  so its folio is matched to the client who holds that
                  folio, then the name.
     Investor     who each investor is — fills in the client records, adds
     master       no money.
     Transactions not holdings: refused with the reason, so the same money
                  is never counted twice.
   ===================================================================== */
const MA_RTA_COLS = {
  name: ['investorname','invname','investor','firstholdername','name','invname1','holdername'],
  pan: ['pan','pan1','panno','pannumber','itpanno1','firstholderpan','panno1','pan1no','panpekrn'],
  dob: ['invdob','dob','dateofbirth'],
  email: ['email','emailid','email1','emailaddress'],
  mobile: ['mobileno','mobile','mobno','mobilenumber','mobileno1','phonemobile'],
  addr: ['address1','address2','address3','add1','add2','add3','addr1','addr2','addr3'],
  city: ['city'], pin: ['pincode','pin','pinno'], state: ['state','investorstate'],
  folio: ['folionumber','foliono','folio','foliochk','acno'],
  scheme: ['funddescription','schdesc','scheme','schname','schemename','schemedescription','schemedesc'],
  code: ['productcode','prodcode','productco','product','schemecode','schcode','schemecod'],
  amc: ['fund','amccode','amc'],
  units: ['balance','closbal','closingbalance','unitbal','balunits','closingunits','unitsbal','balanceunits','unitbalance','units'],
  nav: ['nav','navvalue','latestnav','closingnav'],
  value: ['aum','rupeebal','curvalue','currentvalue','marketvalue','mktvalue','valuation','closingvalue','aumvalue'],
  isin: ['schemeisin','isin','isinno','isincode'],
  asOn: ['reportdate','repdate','navdate','asondate'],
  arn: ['agentcode','brokcode','brokercode','agent','arncode'],
  amount: ['amount','autoamoun','autoamount','sipamount','instalmentamount','installmentamount'],
  trtype: ['trtype','auttrntyp','autotrntyp'],
  freq: ['freq','periodicit','periodicity','frequency'],
  start: ['startdate','fromdate'],
  end: ['enddate','todate'],
  cease: ['ceasedate','ceaseddate','cessationdate'],
  regNo: ['ihno','autotrno','sipregno','regno'],
  regDate: ['regdate'],
  day: ['periodday','sipday'],
  pending: ['pendinst'],
  installments: ['instalno','installments','totalinstallments'],
  target: ['stpinscheme','targetsch'],
  subArn: ['subarnco','subbrokerarncode','subbroker'],
  euin: ['euin'],
  txnNo: ['transactionnumber','trxnno','usrtrxno','transactionid'],
};
/* CAMS's AMC letters, for a holding whose file gives only the scheme code. */
const MA_CAMS_AMC = {B:'Aditya Birla Sun Life', D:'DSP', F:'Franklin Templeton', G:'Bandhan', H:'HDFC', K:'Kotak', L:'SBI', P:'ICICI Prudential',
  PP:'PPFAS', Y:'WhiteOak Capital', IF:'360 ONE', T:'Tata', O:'HSBC', Q:'Quant'};
/* Scheme names the registrars' files have told BOSS, by scheme code — so a
   file that gives only the code (CAMS's investor master) still names the
   fund. Learnt from every CAMS / KFintech file that carries both. */
function maRtaNames(){ return (DB.config && DB.config.rtaSchemeNames) || {}; }
function maRtaLearn(pairs){
  const known = maRtaNames();
  let n = 0;
  pairs.forEach(([code, name])=>{ if(code && name && known[code] !== name){ known[code] = name; n++; } });
  if(!n) return 0;
  DB.config.rtaSchemeNames = known;
  if(typeof save === 'function') save('config');
  return n;
}
const MA_RTA_FREQ = {OM:'Monthly', M:'Monthly', OW:'Weekly', W:'Weekly', OQ:'Quarterly', Q:'Quarterly', OD:'Daily', D:'Daily',
  OF:'Fortnightly', F:'Fortnightly', OB:'Fortnightly', OH:'Half Yearly', H:'Half Yearly', OY:'Yearly', Y:'Yearly'};
function maRtaState(v){
  const s = maTidy(v);
  if(!s) return '';
  const list = typeof INDIA_STATES_UTS !== 'undefined' ? INDIA_STATES_UTS : [];
  const hit = list.find(x=>maKey(x) === maKey(s)) || list.find(x=>maKey(x).replace(/\s/g, '') === maKey(s).replace(/\s/g, ''));
  return hit || '';
}
/* The state a PIN belongs to, when the file names none (KFintech's AUM
   report gives the city and PIN only): the firm's own PIN list first, then
   the postal circles whose first two digits fall in one state alone. A PIN
   whose prefix is shared by two states is left blank rather than guessed. */
const MA_PIN_STATE = {11:'Delhi', 12:'Haryana', 13:'Haryana', 14:'Punjab', 15:'Punjab', 17:'Himachal Pradesh', 20:'Uttar Pradesh', 21:'Uttar Pradesh',
  22:'Uttar Pradesh', 23:'Uttar Pradesh', 27:'Uttar Pradesh', 28:'Uttar Pradesh', 30:'Rajasthan', 31:'Rajasthan', 32:'Rajasthan', 33:'Rajasthan', 34:'Rajasthan',
  36:'Gujarat', 37:'Gujarat', 38:'Gujarat', 39:'Gujarat', 41:'Maharashtra', 42:'Maharashtra', 43:'Maharashtra', 44:'Maharashtra', 45:'Madhya Pradesh',
  46:'Madhya Pradesh', 47:'Madhya Pradesh', 48:'Madhya Pradesh', 49:'Chhattisgarh', 50:'Telangana', 51:'Andhra Pradesh', 52:'Andhra Pradesh', 53:'Andhra Pradesh',
  56:'Karnataka', 57:'Karnataka', 58:'Karnataka', 59:'Karnataka', 60:'Tamil Nadu', 61:'Tamil Nadu', 62:'Tamil Nadu', 63:'Tamil Nadu', 64:'Tamil Nadu',
  67:'Kerala', 68:'Kerala', 69:'Kerala', 70:'West Bengal', 71:'West Bengal', 72:'West Bengal', 75:'Odisha', 76:'Odisha', 77:'Odisha', 78:'Assam',
  80:'Bihar', 82:'Jharkhand', 83:'Jharkhand', 84:'Bihar', 85:'Bihar'};
function maRtaStateForPin(pin){
  const own = typeof stateForPin === 'function' ? stateForPin(pin) : '';
  if(own) return maRtaState(own) || '';
  const d = String(pin || '').replace(/\D/g, '');
  if(d.length !== 6) return '';
  if(/^(400|401|402)/.test(d)) return maRtaState('Maharashtra');       // Mumbai, Thane, Raigad; 403 is Goa
  if(/^(73[0-6]|73[89])/.test(d)) return maRtaState('West Bengal');     // 737 is Sikkim
  return maRtaState(MA_PIN_STATE[d.slice(0, 2)] || '');
}
/* RTAs write names in capitals; a client BOSS creates from one is written
   the way a person would write it. */
function maRtaName(v){
  const s = impNormName(v);
  return s && s === s.toUpperCase() && /[A-Z]{2}/.test(s) ? s.toLowerCase().replace(/(^|[\s.'(\-])([a-z])/g, (m, a, b)=>a + b.toUpperCase()) : s;
}
function maRtaLayout(read, heads, kind){
  const H = read.headers.map(maLooseHead);
  const col = key => { for(const a of MA_RTA_COLS[key]){ const i = H.indexOf(a); if(i >= 0) return i; } return -1; };
  const C = {};
  Object.keys(MA_RTA_COLS).forEach(k=>{ if(k !== 'addr') C[k] = col(k); });
  C.addr = MA_RTA_COLS.addr.map(a=>H.indexOf(a)).filter(i=>i >= 0);
  const has = k => C[k] >= 0;
  /* Only a registrar's own report: a dBase file, CAMS's dBase field names,
     or at least two of the column names only KFintech uses. A platform's
     SIP report with "Folio No", "Scheme" and "Amount" is not one. */
  const KFIN = ['productcode','prodcode','acno','invname','schdesc','trtype','ihno','funddescription','schemeisin','agentcode','instalno','pendinst','paidinst','transactionhead','pout code'];
  const camsNames = read.headers.filter(h=>/^(INV_NAME|FOLIO_NO|AUT_TRNTYP|AUTO_AMOUN|AUTO_TRNO|RUPEE_BAL|CLOS_BAL|TRXNNO|TRXNTYPE|PRODCODE|SCH_NAME|REP_DATE|PERIODICIT|FROM_DATE|TO_DATE)$/.test(String(h || '').trim())).length;
  const kfinNames = KFIN.filter(k=>H.includes(k)).length;
  if(read.kind !== 'dbf' && camsNames < 2 && kfinNames < 2) return null;
  // CAMS writes dBase field names (INV_NAME, FOLIO_NO…); KFintech writes words (Investor Name, Acno, InvName).
  const cams = read.kind === 'dbf' || read.headers.some(h=>/^(INV_NAME|FOLIO_NO|AUT_TRNTYP|AUTO_AMOUN|RUPEE_BAL|CLOS_BAL|TRXNNO|TRXNTYPE)$/i.test(String(h || '').trim()));
  const rta = cams ? 'CAMS' : 'KFintech';
  const val = (r, i) => { const v = i < 0 ? '' : String(r[i] == null ? '' : r[i]).trim(); return /^[-–—]+$/.test(v) ? '' : v; };
  const num = (r, i) => { const v = val(r, i); if(!v) return null; const n = Number(v.replace(/[,₹\s]/g, '')); return isFinite(n) ? n : null; };
  const date = (r, i) => { const v = val(r, i); if(!v) return ''; const d = typeof impDate === 'function' ? impDate(v) : v; return d || ''; };
  // CAMS's investor master also carries the bank the folio pays into.
  const bank = {ac: H.indexOf('acno') !== C.folio ? H.indexOf('acno') : -1, name: H.indexOf('bankname'), branch: H.indexOf('branch'), ifsc: H.indexOf('ifsccode')};
  const details = r => {
    const cd = {};
    const put = (k, type, raw) => { if(!raw) return; const c = impCell(type, raw); if(!c.err && c.v !== '' && c.v !== null && c.v !== undefined) cd[k] = c.v; };
    put('pan', 'pan', val(r, C.pan).toUpperCase());
    put('email', 'email', val(r, C.email));
    put('mobile', 'mobile', val(r, C.mobile));
    const street = C.addr.map(i=>val(r, i)).filter(x=>x && x !== '.').join(', ').replace(/\s+/g, ' ').slice(0, 250);
    if(street) cd.mailingStreet = street;
    const city = maTidy(val(r, C.city));
    if(city) cd.mailingCity = city === city.toUpperCase() ? maRtaName(city) : city;
    const pin = val(r, C.pin).replace(/\D/g, '');
    if(/^\d{6}$/.test(pin)) cd.mailingZip = pin;
    const st = maRtaState(val(r, C.state)) || (cd.mailingZip ? maRtaStateForPin(cd.mailingZip) : '');
    if(st){ cd.mailingState = st; cd.mailingCountry = 'India'; }
    put('dob', 'date', val(r, C.dob));
    if(cams && bank.ac >= 0){
      put('accNo', 'text', val(r, bank.ac).replace(/\s/g, ''));
      put('bankName', 'text', val(r, bank.name));
      put('branchName', 'text', val(r, bank.branch));
      put('ifsc', 'text', val(r, bank.ifsc).toUpperCase());
    }
    return cd;
  };
  const isTxn = has('txnNo') && (has('amount') || has('units'));
  const isSip = !isTxn && has('amount') && has('folio') && has('scheme') && (has('start') || has('freq')) && (has('trtype') || has('freq')) && !has('value');
  const isAum = !isTxn && !isSip && has('folio') && (has('scheme') || has('code')) && has('units') && (has('value') || has('nav')) && has('name');
  const isMaster = !isTxn && !isSip && !isAum && has('folio') && has('name') && (has('pan') || has('email') || has('mobile') || C.addr.length) && !has('amount') && !has('units');
  if(!isTxn && !isSip && !isAum && !isMaster) return null;
  const code = cams ? '' : (isAum ? ' (MFSD203)' : isSip ? ' (MFSD230)' : isTxn ? ' (MFSD201)' : '');
  const learnt = has('code') && has('scheme') ? maRtaLearn(read.rows.map(r=>[val(r, C.code).toUpperCase(), maTidy(val(r, C.scheme))])) : 0;
  if(isTxn) return {fmt: {id: 'rta_txn', label: rta + ' — Transaction report' + code}, rows: [], failed: 0, refused: true,
    notes: [(learnt ? learnt + ' scheme name' + (learnt === 1 ? '' : 's') + ' learnt from it, for reports that give only the scheme code. ' : '')
      + 'This is a ' + rta + ' transaction report' + code + ' (' + read.rows.length + ' transactions). Transactions are not holdings, so they are not '
      + 'added — that would count the same money again. Live AUM comes from the folio-wise AUM report (KFintech MFSD203, CAMS unit-balance / AUM report) '
      + 'and Live SIP from the SIP registration report (KFintech MFSD230, CAMS WBR49)']};
  // Folios BOSS already knows, so a file with no PAN still finds its client.
  const folioOwner = new Map();
  try {
    maState().holdings.concat(maState().sips).forEach(x=>{
      if(!x.identifier || !x._c || !x._c.clientId) return;
      const k = String(x.identifier).trim();
      if(!folioOwner.has(k)) folioOwner.set(k, x._c.clientId); else if(folioOwner.get(k) !== x._c.clientId) folioOwner.set(k, '');
    });
  } catch(e){ /* nothing uploaded yet */ }
  const rows = [], notes = [];
  let zero = 0, noName = 0, fileTotal = 0;
  const unnamedCodes = new Set();
  const left = {};
  let asOn = '';
  read.rows.forEach(r=>{
    const name = maRtaName(val(r, C.name));
    const folio = val(r, C.folio);
    if(!name && !folio) return;
    if(!name){ noName++; return; }
    const cd = details(r);
    const pan = cd.pan || null;
    let scheme = maTidy(val(r, C.scheme));
    if(!scheme && has('code')){
      const sc = val(r, C.code).toUpperCase();
      scheme = maRtaNames()[sc] || '';
      if(!scheme && sc){
        const amc = MA_CAMS_AMC[(val(r, C.amc) || sc.replace(/\d.*$/, '')).toUpperCase()];
        scheme = (amc ? amc + ' — ' : (rta + ' ')) + 'scheme ' + sc;
        unnamedCodes.add(sc);
      }
    }
    const base = {client_name: name, pan, client_id: pan, cd, identifier: folio || null, security_name: scheme || MA_UNNAMED_HOLDING};
    if(!pan && folio && folioOwner.get(folio)) base.cid = folioOwner.get(folio);
    if(isMaster){ rows.push({client_name: name, pan, cd, cid: base.cid, level: 'details'}); return; }
    const extra = {format: 'rta_' + (isAum ? 'aum' : 'sip'), rta, folio, amc: val(r, C.amc), schemeCode: val(r, C.code).toUpperCase(), arn: val(r, C.arn),
      codeOnly: !has('scheme') || undefined};
    Object.keys(extra).forEach(k=>{ if(!extra[k]) delete extra[k]; });
    if(isAum){
      const units = num(r, C.units), nav = num(r, C.nav);
      let value = num(r, C.value);
      if(value === null && units !== null && nav !== null) value = units * nav;
      const d = date(r, C.asOn);
      if(d && d > asOn) asOn = d;
      fileTotal += value > 0 ? value : 0;
      /* A zero balance is the registrar saying the folio is now empty: it closes
         the holding, so a value from an earlier file stops counting (it used to
         be left out, and the earlier value went on counting). */
      if(!(value > 0) && !(units > 0)){ zero++; rows.push(Object.assign(base, {quantity: 0, current_price: nav, current_value: 0, isin: val(r, C.isin) || null,
        as_of: d || null, asset_class: 'Mutual Fund', extra, removed: true, closed: true})); return; }
      rows.push(Object.assign(base, {quantity: units, current_price: nav, current_value: value === null ? null : maRound(value, 2),
        isin: val(r, C.isin) || null, as_of: d || null, asset_class: 'Mutual Fund', extra}));
      return;
    }
    // SIP: only SIPs. STP / SWP registrations move money between schemes or out; they are not SIPs.
    const t = val(r, C.trtype).toUpperCase();
    const type = !t || t === 'SIP' || t === 'P' || t === 'ISIP' || t === 'XSIP' ? 'SIP' : /^(STP|SO|SI|S)$/.test(t) ? 'STP' : /^(SWP|R|RO)$/.test(t) ? 'SWP' : t;
    if(type !== 'SIP'){ left[type] = (left[type] || 0) + 1; return; }
    const f = val(r, C.freq).toUpperCase();
    const start = date(r, C.start), end = date(r, C.end), cease = date(r, C.cease);
    const today = maToday();
    const status = cease && cease <= today ? 'Ceased' : (end && end < today) ? 'Ended' : 'Active';
    const dayRaw = num(r, C.day);
    const rec = Object.assign(base, {sip_amount: num(r, C.amount), frequency: MA_RTA_FREQ[f] || val(r, C.freq) || 'Monthly',
      sip_day: dayRaw && dayRaw >= 1 && dayRaw <= 31 ? dayRaw : (start ? Number(start.slice(8, 10)) : null),
      start_date: start || null, end_date: cease && cease < (end || '9999') ? cease : (end || null), status, isin: null,
      extra: Object.assign(extra, {sipRegNo: val(r, C.regNo) || undefined, regDate: date(r, C.regDate) || undefined,
        installments: num(r, C.installments) || undefined, pendingInstallments: num(r, C.pending) === null ? undefined : num(r, C.pending),
        euin: val(r, C.euin) || undefined, subArn: val(r, C.subArn) || undefined})});
    Object.keys(rec.extra).forEach(k=>{ if(rec.extra[k] === undefined || rec.extra[k] === '') delete rec.extra[k]; });
    MaExtract.completeSip(rec);
    rows.push(rec);
  });
  if(isAum && asOn) rows.forEach(x=>{ if(!x.as_of) x.as_of = asOn; });
  const open = rows.filter(x=>!x.closed);
  const people = new Set(open.map(x=>x.pan || x.cid || maKey(x.client_name))).size;
  if(isMaster){
    notes.push('Read as the ' + rta + ' investor master: ' + rows.length + ' folios of ' + people + ' investors. It carries no values, so it fills in the '
      + 'client records (PAN, mobile, e-mail, address) and adds no holdings');
    return {fmt: {id: 'rta_master', label: rta + ' — Investor master'}, rows, failed: noName, detailsOnly: true, kind, notes};
  }
  const label = rta + ' — ' + (isAum ? 'Folio-wise AUM' : 'SIP registrations') + code;
  notes.push('Read as the ' + label + ': ' + open.length + (isAum ? ' holdings' : ' SIPs') + ' of ' + people + ' investors'
    + (isAum && asOn ? ', as on ' + fmtDate(asOn) : ''));
  if(isAum){ const tot = open.reduce((n, x)=>n + (Number(x.current_value) || 0), 0);
    notes.push('total value ' + money(tot) + (Math.round(tot) !== Math.round(fileTotal) ? ' (the file’s own total is ' + money(fileTotal) + ')' : ' — the same as the file’s own total')); }
  if(isSip){
    const live = rows.filter(x=>x.live);
    notes.push(live.length + ' live, adding ' + money(live.reduce((n, x)=>n + (Number(x.monthly_amount) || 0), 0)) + ' a month to Live SIP');
    const ended = rows.length - live.length;
    if(ended) notes.push(ended + ' ceased or ended SIP' + (ended === 1 ? '' : 's') + ' kept on the record but not counted in Live SIP');
    const lt = Object.keys(left);
    if(lt.length) notes.push(lt.map(k=>left[k] + ' ' + k).join(', ') + ' registration' + (lt.reduce((n, k)=>n + left[k], 0) === 1 ? '' : 's')
      + ' left out — they are not SIPs');
    const viaFolio = rows.filter(x=>x.cid && !x.pan).length;
    if(viaFolio) notes.push(viaFolio + ' SIP' + (viaFolio === 1 ? '' : 's') + ' matched to their client by folio number (the file carries no PAN)');
  }
  if(zero) notes.push(zero + ' folio' + (zero === 1 ? '' : 's') + ' with a zero balance: each closes that holding, so a value from an earlier file no longer counts');
  if(isAum) notes.push('A holding of an earlier ' + rta + ' file that is not in this one (for the same fund house) stops counting from this report date — see “Reconcile with the registrar” on the upload page');
  if(learnt) notes.push(learnt + ' scheme name' + (learnt === 1 ? '' : 's') + ' learnt for reports that give only the code');
  if(unnamedCodes.size) notes.push(unnamedCodes.size + ' scheme code' + (unnamedCodes.size === 1 ? '' : 's') + ' had no name in this file and none learnt yet, so '
    + (unnamedCodes.size === 1 ? 'it is' : 'they are') + ' shown by AMC and code (e.g. “' + Array.from(unnamedCodes).slice(0, 3).join(', ')
    + '”). and counted under Others. Upload a CAMS file that names its schemes (WBR2 transactions, WBR49 SIPs) and the names, and the Equity / Debt split, appear by themselves');
  if(noName) notes.push(noName + ' line' + (noName === 1 ? '' : 's') + ' with no investor name left out');
  return {fmt: {id: 'rta_' + (isAum ? 'aum' : 'sip'), label}, rows, failed: noName, kind: isAum ? 'aum' : 'sip', notes};
}
/* NJ's "Scheme Wise Summary - Valuation Report" — one investor's mutual
   funds, a row per scheme (changes 17-11-2026, item 8). Above the table:
   the investor's address, e-mail and mobile in the first two columns, their
   relationship handler's in the next two; the report date in the title; the
   investor's name on the "Investor" line under the headings. */
/* NJ'S SIP VALUATION REPORT (19-11-2026) — the SIP report, read on its own
   map: Investor, Scheme, Folio No, Start / End / Cease Date, Frequency, SIP
   Installment Amount. Only SIP fields are taken; its invested and current
   values are the AUM report's business and are never read from here. A
   ceased SIP comes in as ceased, not counted. */
async function maNjSipReport(file){
  if(typeof workbookSheets !== 'function') return null;
  let book; try { book = await workbookSheets(file); } catch(e){ return null; }
  const P = MaExtract;
  for(const sh of (book.sheets || [])){
    const rows = (sh.rows || []).map(r=>Array.from(r || [], v=>v === undefined || v === null ? '' : String(v).replace(/\s+/g, ' ').trim()));
    const hi = rows.findIndex(r=>r.some(c=>/^sip installment amount$/i.test(c)) && r.some(c=>/^scheme$/i.test(c)));
    if(hi < 0) continue;
    const title = rows.slice(0, hi).map(r=>r.join(' ')).join(' ');
    if(!/sip\s*valuation\s*report/i.test(title) && !rows[hi].some(c=>/^cease date$/i.test(c))) continue;
    const H = rows[hi].map(c=>c.toLowerCase());
    const col = rx => H.findIndex(h=>rx.test(h));
    const C = {investor: col(/^investor$/), scheme: col(/^scheme$/), folio: col(/^folio/), start: col(/^start date$/), end: col(/^end date$/),
      cease: col(/^cease date$/), freq: col(/^frequency$/), amt: col(/^sip installment amount$/), last: col(/latest installment date/)};
    const per = {monthly: 1, quarterly: 1 / 3, weekly: 52 / 12, fortnightly: 26 / 12, daily: 21, yearly: 1 / 12, annual: 1 / 12, 'half yearly': 1 / 6};
    const out = [];
    /* A SECOND SIP IN THE SAME SCHEME (05-12-2026). Reported: "I uploaded this NJ SIP report, it only shows
       55,000" — the report had 19 SIPs, 75,000 a month, and 14 were read. NJ prints a further SIP on the same
       scheme and folio (a step-up registered later) on the row under the first with Sr No, Investor, Scheme
       and Folio left blank — merged cells — and a row with no scheme was passed over. Those cells are now
       taken from the row above when a row carries an SIP of its own (an amount, a start date). */
    let above = null, reportCount = null;
    for(let i = hi + 1; i < rows.length; i++){
      const r = rows[i];
      if(/^total/i.test(r[0]) || /^note/i.test(r[0])){ const m = String(r[0]).match(/no\.?\s*of\s*sip\s*:?\s*(\d+)/i); if(m) reportCount = Number(m[1]); break; }
      let scheme = C.scheme >= 0 ? r[C.scheme] : '';
      if(!scheme && above && C.amt >= 0 && P.parseNumber(r[C.amt]) && (C.start < 0 || r[C.start])){
        ['investor', 'scheme', 'folio'].forEach(k=>{ if(C[k] >= 0 && !r[C[k]]) r[C[k]] = above[C[k]]; });
        scheme = r[C.scheme];
      }
      if(!scheme) continue;
      above = r;
      const cell = k => C[k] >= 0 ? r[C[k]] : '';
      const date = k => { const v = cell(k); return v && v !== '-' ? P.parseDate(v) : null; };
      const amt = P.parseNumber(cell('amt'));
      const freq = cell('freq') || 'Monthly';
      const ceased = date('cease');
      const last = date('last'), start = date('start');
      const day = (last || start) ? Number(String(last || start).slice(8, 10)) || null : null;
      out.push({client_name: cell('investor') || null, asset_class: 'Mutual Fund', security_name: scheme, identifier: cell('folio') || null,
        sip_amount: amt, frequency: freq, sip_day: day, start_date: start, end_date: ceased || date('end'),
        status: ceased ? 'Ceased' : 'Active', live: !ceased,
        monthly_amount: amt === null ? null : Math.round(amt * (per[freq.toLowerCase()] || 1) * 100) / 100});
    }
    const live = out.filter(x=>x.live);
    const notes = ['Read as NJ’s SIP Valuation Report: ' + out.length + ' SIP' + (out.length === 1 ? '' : 's') + ', ' + live.length + ' live (' +
      live.reduce((n, x)=>n + (x.monthly_amount || 0), 0).toLocaleString('en-IN') + ' a month)' + (out.length - live.length ? ', ' + (out.length - live.length) + ' ceased' : '') + '. SIP figures only — nothing from it goes into AUM.'];
    /* the report says how many SIPs it holds: a different count read is said, never passed over */
    if(reportCount !== null && reportCount !== out.length)
      notes.push('Check this file: the report says it holds ' + reportCount + ' SIPs, and ' + out.length + ' could be read from it.');
    return {rows: out, notes, reportCount};
  }
  return null;
}
async function maNjValuation(file){
  if(typeof workbookSheets !== 'function') return null;
  let book; try { book = await workbookSheets(file); } catch(e){ return null; }
  const P = MaExtract;
  for(const sh of (book.sheets || [])){
    const rows = (sh.rows || []).map(r=>Array.from(r || [], v=>v === undefined || v === null ? '' : String(v).trim()));
    const title = rows.slice(0, 3).map(r=>r.join(' ')).join(' ');
    if(!/scheme\s*wise/i.test(title) || !/valuation\s*report/i.test(title)) continue;
    const hi = rows.findIndex(r=>r.some(c=>/^scheme$/i.test(c)) && r.some(c=>/current\s*value/i.test(c)));
    if(hi < 0){ const tx = maNjValuationTxn(rows, title); if(tx) return tx; continue; }
    const H = rows[hi].map(c=>c.toLowerCase());
    const col = rx => H.findIndex(h=>rx.test(h));
    const C = {scheme: col(/^scheme$/), sub: col(/sub\s*type/), amount: col(/^amount/), units: col(/no\.?\s*of\s*unit|units/), value: col(/^current\s*value/),
      ann: col(/annuali[sz]ed/), abs: col(/abs\.?\s*return/)};
    const dm = /as\s*on\s*date\s*:?\s*(\d{1,2}[-\/.]\d{1,2}[-\/.]\d{2,4}|\d{1,2}[-\s][A-Za-z]{3}[-\s]\d{2,4})/i.exec(title);
    const asOf = dm ? P.parseDate(dm[1]) : null;
    let name = '', mobile = '', email = '';
    rows.slice(0, hi).forEach(r=>{
      if(/^mobile$/i.test(r[0]) && /\d{10}/.test(String(r[1]).replace(/\D/g, ''))) mobile = String(r[1]).replace(/\D/g, '').slice(-10);
      if(/^e-?mail$/i.test(r[0]) && /@/.test(r[1])) email = r[1];
    });
    const out = [];
    let portfolioXirr = null;
    for(let i = hi + 1; i < rows.length; i++){
      const r = rows[i];
      if(/^investor$/i.test(r[0])){ const nm = r.slice(1).find(c=>c); if(nm && !/^all$/i.test(nm)) name = nm; continue; }
      if(/grand\s*total|^total$/i.test(r[0])){ if(C.ann >= 0) portfolioXirr = P.parseNumber(r[C.ann]); break; }
      if(/^return\s*:|current value of your/i.test(r[0])) break;
      const scheme = C.scheme >= 0 ? r[C.scheme] : '';
      if(!scheme) continue;
      const num = k => C[k] >= 0 ? P.parseNumber(r[C[k]]) : null;
      const sub = C.sub >= 0 ? r[C.sub] : '';
      const cd = {}; if(mobile) cd.mobile = mobile; if(email) cd.email = email;
      out.push({client_name: name || null, security_name: scheme, category: sub || null, invested: num('amount'), quantity: num('units'),
        current_value: num('value'), xirr: num('ann'), return_pct: num('abs'), as_of: asOf, cd,
        asset_class: P.inferAssetClass(scheme, null, null, sub)});
    }
    out.forEach(h=>{
      if(!h.client_name) h.client_name = name || null;
      if(h.current_value !== null && h.invested !== null) h.gain_loss = Math.round((h.current_value - h.invested) * 100) / 100;
      if(portfolioXirr !== null) h.portfolio_xirr = portfolioXirr;
    });
    /* "Investor ALL": the report is for the investor in the header (the
       first line, above "Address"), not for somebody called All. */
    if(!name){ const top = rows.slice(1, 6).map(r=>r[0]).find(c=>c && !/^(address|city|pincode|e-?mail|mobile)$/i.test(c)); if(top) out.forEach(h=>{ h.client_name = top; }); name = top || ''; }
    if(!out.length) continue;
    const inv = out.reduce((n, h)=>n + (h.invested || 0), 0), cur = out.reduce((n, h)=>n + (h.current_value || 0), 0);
    return {fmt: {id: 'nj_valuation', label: 'NJ — Scheme Wise Valuation Report'}, rows: out, failed: 0,
      notes: ['Read as NJ’s Scheme Wise Valuation Report for ' + (name || 'the investor') + ': ' + out.length + ' schemes, '
        + money(inv) + ' invested, ' + money(cur) + ' current value' + (asOf ? ', as on ' + fmtDate(asOf) : '')]};
  }
  return null;
}
/* NJ — SCHEME WISE VALUATION REPORT, TRANSACTION BY TRANSACTION (07-12-2026).
   The other shape of NJ's valuation report ("Scheme Wise - Valuation Report", not "… Summary"):
   no Scheme column. Each scheme is a heading line of its own, then one line per purchase
   (Sr. No., Investor, UCC, ISIN, Folio No, Date, Sub Type = the transaction type, Amount, units,
   Current Value…), then that scheme's "Sub Total". Read as one holding per scheme: the heading's
   name, the lines' ISIN and folio(s), and the Sub Total's own amount, units and current value
   (the lines added up only when a scheme has no Sub Total). Before this the generic reader took
   the Folio No column ("*1234567", NJ's mark for a dematerialised folio) for the scheme name and
   made a holding of every purchase. */
function maNjValuationTxn(rows, title){
  const P = MaExtract;
  const hi = rows.findIndex(r=>/^sr\.?\s*no/i.test(r[0] || '') && r.some(c=>/^folio/i.test(c)) && r.some(c=>/current\s*value/i.test(c)));
  if(hi < 0) return null;
  const H = rows[hi].map(c=>c.toLowerCase());
  const col = rx => H.findIndex(h=>rx.test(h));
  const C = {investor: col(/^investor/), isin: col(/^isin/), folio: col(/^folio/), amount: col(/^amount/), units: col(/no\.?\s*of\s*unit|^units?$/),
    value: col(/^current\s*value/), ann: col(/annuali[sz]ed/), abs: col(/abs\.?\s*return/)};
  if(C.value < 0) return null;
  const dm = /as\s*on\s*date\s*:?\s*(\d{1,2}[-\/.]\d{1,2}[-\/.]\d{2,4}|\d{1,2}[-\s][A-Za-z]{3}[-\s]\d{2,4})/i.exec(title);
  const asOf = dm ? P.parseDate(dm[1]) : null;
  let mobile = '', email = '';
  rows.slice(0, hi).forEach(r=>{
    if(/^mobile$/i.test(r[0]) && /\d{10}/.test(String(r[1]).replace(/\D/g, ''))) mobile = String(r[1]).replace(/\D/g, '').slice(-10);
    if(/^e-?mail$/i.test(r[0]) && /@/.test(r[1])) email = r[1];
  });
  const top = rows.slice(1, 6).map(r=>r[0]).find(c=>c && !/^(address|city|pincode|phone|e-?mail|mobile)$/i.test(c) && !/valuation\s*report/i.test(c)) || '';
  const num = (r, k) => C[k] >= 0 ? P.parseNumber(r[C[k]]) : null;
  const out = [];
  let cur = null, portfolioXirr = null;
  const emit = (sub) => {
    if(!cur || !cur.lines) { cur = null; return; }
    const sum = k => cur.sum[k];
    const h = {client_name: cur.investor || top || null, security_name: cur.scheme, isin: cur.isin || null,
      identifier: [...cur.folios].join(', ') || null, invested: sub ? num(sub, 'amount') : sum('amount'), quantity: sub ? num(sub, 'units') : sum('units'),
      current_value: sub ? num(sub, 'value') : sum('value'), xirr: sub ? num(sub, 'ann') : null, return_pct: sub ? num(sub, 'abs') : null,
      as_of: asOf, asset_class: P.inferAssetClass(cur.scheme, null, null, null)};
    const cd = {}; if(mobile) cd.mobile = mobile; if(email) cd.email = email; h.cd = cd;
    if(h.current_value !== null && h.invested !== null) h.gain_loss = Math.round((h.current_value - h.invested) * 100) / 100;
    out.push(h); cur = null;
  };
  for(let i = hi + 1; i < rows.length; i++){
    const r = rows[i], first = r[0] || '', filled = r.filter(c=>c !== '');
    if(/^grand\s*total/i.test(first)){ emit(null); if(C.ann >= 0) portfolioXirr = P.parseNumber(r[C.ann]); break; }
    if(/^sub\s*total/i.test(first)){ emit(r); continue; }
    if(/^return\s*:|^current value of your|^note\b/i.test(first)) continue;
    if(filled.length === 1 && first && !/^\d+$/.test(first)){ emit(null); cur = {scheme: first, isin: '', investor: '', folios: new Set(), lines: 0, sum: {amount: 0, units: 0, value: 0}}; continue; }
    if(!cur || !/^\d+$/.test(first)) continue;
    cur.lines++;
    if(!cur.isin && C.isin >= 0 && /^INF[A-Z0-9]{9}$/i.test(r[C.isin])) cur.isin = r[C.isin].toUpperCase();
    if(!cur.investor && C.investor >= 0 && r[C.investor]) cur.investor = r[C.investor];
    if(C.folio >= 0 && r[C.folio]) cur.folios.add(String(r[C.folio]).replace(/^\*/, ''));
    ['amount', 'units', 'value'].forEach(k=>{ const v = num(r, k); if(v !== null) cur.sum[k] += v; });
  }
  emit(null);
  if(!out.length) return null;
  if(portfolioXirr !== null) out.forEach(h=>{ h.portfolio_xirr = portfolioXirr; });
  const name = out[0].client_name || 'the investor';
  const inv = out.reduce((n, h)=>n + (h.invested || 0), 0), val = out.reduce((n, h)=>n + (h.current_value || 0), 0);
  return {fmt: {id: 'nj_valuation', label: 'NJ — Scheme Wise Valuation Report (transaction-wise)'}, rows: out, failed: 0,
    notes: ['Read as NJ’s Scheme Wise Valuation Report (transaction-wise) for ' + name + ': ' + out.length + ' schemes, '
      + money(inv) + ' invested, ' + money(val) + ' current value' + (asOf ? ', as on ' + fmtDate(asOf) : '')]};
}
/* OMNISCIENCE — DETAILED PORTFOLIO REPORT (24-11-2026).
   Every Omniscience product (Stocks and PMS) is uploaded as Omniscience's own Detailed Portfolio
   Report: one client per sheet (a workbook may carry several), the investor in the title block
   (name, address, e-mail | Tel), each strategy with its OFIN Code and Date of Investment, the
   holdings by asset class, and an Investment Summary at the foot. The client's figures are the
   summary's own: Invested = "Total Cost of Investment", Current value = "Current Value of
   Investment" — not the holdings added up (the holdings' cost is the cost of what is held now,
   after years of buying and selling). The holdings, asset-class totals and the summary are kept
   on the line. */
async function maOmniDetailed(file){
  if(typeof workbookSheets !== 'function') return null;
  let book; try { book = await workbookSheets(file); } catch(e){ return null; }
  const P = MaExtract;
  const round2 = n => Math.round(n * 100) / 100;
  const out = [], notes = [];
  for(const sh of (book.sheets || [])){
    const rows = (sh.rows || []).map(r=>Array.from(r || [], v=>v === undefined || v === null ? '' : String(v).trim()));
    const flat = rows.map(r=>r.join(' '));
    if(!flat.some(t=>/Detailed\s+Portfolio\s+Report/i.test(t)) || !flat.some(t=>/OFIN\s*Code/i.test(t))) continue;
    /* the summary's own cells, not a sentence that mentions them (a guide sheet does) */
    if(!rows.some(r=>r.some(c=>/^Current\s+Value\s+of\s+Investment$/i.test(c))) && !rows.some(r=>r.some(c=>/^Asset\s+Class$/i.test(c)))) continue;
    if(!rows.some(r=>r.some(c=>/^OFIN\s*Code\s*:/i.test(c)))) continue;
    /* the title block: the cells above the first OFIN line, one line each */
    const ofinAt = flat.findIndex(t=>/OFIN\s*Code/i.test(t));
    const lines = [];
    rows.slice(0, ofinAt).forEach(r=>r.forEach(c=>String(c).split(/\r?\n/).forEach(x=>{ x = x.trim(); if(x) lines.push(x); })));
    const firm = lines.findIndex(x=>/omni\s*science|omniscience/i.test(x));
    const asOfLine = lines.find(x=>/^As\s+on\b/i.test(x)) || '';
    const asOf = P.parseDate(asOfLine.replace(/^As\s+on\s*/i, '').trim()) || null;
    const contact = lines.find(x=>/@/.test(x) || /\bTel\b/i.test(x)) || '';
    const email = ((/[\w.+\-]+@[\w\-]+(\.[\w\-]+)+/.exec(contact) || [])[0] || '').toLowerCase();
    const tel = String((/Tel\s*:?\s*([+\d\s\-]+)/i.exec(contact) || [])[1] || '').replace(/\D/g, '').slice(-10);
    const skip = x => /^(Detailed\s+Portfolio\s+Report|As\s+on\b|Amount\s+in)/i.test(x) || /@/.test(x) || /\bTel\b/i.test(x) || /^[()₹]+$/.test(x) || /omni\s*science|omniscience/i.test(x);
    const after = lines.slice(firm >= 0 ? firm + 1 : 0).filter(x=>!skip(x));
    const name = (after[0] || sh.name || '').replace(/\s+/g, ' ').trim();
    const address = after[1] && !/^(Omni|Asset Class)/i.test(after[1]) ? after[1] : '';
    const pin = (/Pin\s*-?\s*:?\s*(\d{6})/i.exec(address) || [])[1] || '';
    /* the strategies: the name on the line above each OFIN line */
    const schemes = [];
    flat.forEach((t, i)=>{
      const m = /OFIN\s*Code\s*:?\s*([A-Z0-9\-]+)/i.exec(t);
      if(!m) return;
      const dm = /Date\s+of\s+Investment\s*:?\s*([0-9A-Za-z\-\/ ]+?\d{4})/i.exec(t);
      let nm = '';
      for(let k = i - 1; k >= 0 && k >= i - 4; k--){ const cells = rows[k].filter(Boolean); if(cells.length === 1 && !/Detailed|Amount\s+in/i.test(cells[0])){ nm = cells[0]; break; } }
      schemes.push({name: nm, ofin: m[1], since: dm ? P.parseDate(dm[1].trim()) : null});
    });
    /* the holdings, by asset class */
    const hi = rows.findIndex(r=>r.some(c=>/^Asset\s+Class$/i.test(c)) && r.some(c=>/^Market\s+Value$/i.test(c)));
    const holdings = [], classes = {};
    let grand = null;
    if(hi >= 0){
      const H = rows[hi];
      const col = rx => H.findIndex(c=>rx.test(c));
      const C = {cls: col(/^Asset\s+Class$/i), desc: col(/^Item\s+Description$/i), isin: col(/^ISIN$/i), qty: col(/^Quantity$/i), unit: col(/^Unit\s+Cost$/i),
        cost: col(/^Total\s+Cost$/i), price: col(/^Market\s+Price$/i), value: col(/^Market\s+Value$/i), gain: col(/^Unrealized\s+Gain$/i), pct: col(/^Holding\s*%$/i)};
      const num = (r, k) => C[k] >= 0 && r[C[k]] !== '' ? P.parseNumber(r[C[k]]) : null;
      let group = '';
      for(let i = hi + 1; i < rows.length; i++){
        const r = rows[i], first = C.cls >= 0 ? r[C.cls] : '';
        if(/^Grand\s+Total/i.test(first)){ grand = {cost: num(r, 'cost'), value: num(r, 'value')}; break; }
        if(/^Total\s*:?$/i.test(first)){ if(group) classes[group] = {cost: num(r, 'cost'), value: num(r, 'value')}; continue; }
        if(!first) continue;
        if(num(r, 'cost') === null && num(r, 'value') === null){ group = first; continue; }
        holdings.push({assetClass: group, symbol: first, name: C.desc >= 0 ? r[C.desc] : '', isin: C.isin >= 0 ? r[C.isin] : '',
          qty: num(r, 'qty'), unitCost: num(r, 'unit'), cost: num(r, 'cost'), price: num(r, 'price'), value: num(r, 'value'), gain: num(r, 'gain'), pct: num(r, 'pct')});
      }
    }
    /* the Investment Summary and the Investable Surplus: label, then its amount */
    const summary = {};
    const footFrom = Math.max(0, rows.findIndex(r=>r.some(c=>/^Grand\s+Total/i.test(c))) + 1);
    rows.slice(footFrom).forEach(r=>{
      const i = r.findIndex(c=>c && !/^[\d.,()\-\s]+$/.test(c));
      if(i < 0) return;
      const amt = r.slice(i + 1).find(c=>c !== '' && /^[(\-]?[\d,]+(\.\d+)?\)?$/.test(c));
      if(amt !== undefined && r.slice(0, i).every(c=>!c)) summary[r[i].replace(/\s+/g, ' ').trim()] = P.parseNumber(amt);
    });
    const pick = rx => { const k = Object.keys(summary).find(x=>rx.test(x)); return k === undefined ? null : summary[k]; };
    const invested = pick(/^Total\s+Cost\s+of\s+Investment$/i);
    const current = pick(/^Current\s+Value\s+of\s+Investment$/i);
    const inv = invested !== null ? invested : (grand ? grand.cost : null);
    const cur = current !== null ? current : (grand ? grand.value : null);
    const gain = inv !== null && cur !== null ? round2(cur - inv) : null;
    const strategy = schemes.map(x=>x.name).filter(Boolean).join(' + ') || 'Omniscience portfolio';
    const cd = {}; if(tel) cd.mobile = tel; if(email) cd.email = email; if(pin) cd.mailingZip = pin;
    out.push({client_name: name || null, client_id: (schemes[0] || {}).ofin || null, security_name: strategy, identifier: (schemes[0] || {}).ofin || null,
      asset_class: 'Equity', invested: inv, current_value: cur, gain_loss: gain, return_pct: inv ? round2(gain / inv * 100) : null, xirr: null,
      start_date: (schemes[0] || {}).since || null, as_of: asOf, cd,
      extra: {format: 'omni_detailed', platformClientCode: (schemes[0] || {}).ofin || '', schemes, address, assetClasses: classes, summary,
        holdings, holdingsCost: grand ? grand.cost : null, holdingsValue: grand ? grand.value : null}});
    notes.push('Read as Omniscience’s Detailed Portfolio Report for ' + (name || sh.name) + ' (' + strategy + (schemes[0] ? ', OFIN ' + schemes[0].ofin : '') + '): '
      + money(inv || 0) + ' total cost of investment, ' + money(cur || 0) + ' current value of investment — ' + holdings.length + ' holdings'
      + (Object.keys(classes).length ? ' in ' + Object.keys(classes).join(', ') : '') + (asOf ? ', as on ' + fmtDate(asOf) : ''));
    if(invested === null || current === null) notes.push((name || sh.name) + ': the Investment Summary was not found, so the Grand Total line was used');
  }
  if(!out.length) return null;
  return {fmt: {id: 'omni_detailed', label: 'Omniscience — Detailed Portfolio Report'}, rows: out, failed: 0, notes};
}
/* MOTILAL OSWAL — MODEL PORTFOLIO CLIENT STATEMENT (24-11-2026).
   Motilal Oswal's client statement for a model portfolio (RS Alpha Bluechip and the like) is a
   workbook of two sheets: "Client Summary", a row per client (Client Code, Client Name, Model
   Portfolio, As On Date, Investment Start Date, Total Investment Value, Net Investment, Withdrawal,
   Dividend Paid, Current Portfolio Value, Cash Remaining, P&L …), and "Holdings", a row per stock.
   Each client is one line: Invested = Net Investment (what went in less what was withdrawn; the
   statement's own Absolute Gain/Loss is worked from it), Current value = Current Portfolio Value
   (stocks and the cash remaining). The stocks are kept on the line, not added a second time. */
async function maMoModelPortfolio(file){
  if(typeof workbookSheets !== 'function') return null;
  let book; try { book = await workbookSheets(file); } catch(e){ return null; }
  const P = MaExtract;
  const round2 = n => Math.round(n * 100) / 100;
  const cellsOf = sh => (sh.rows || []).map(r=>Array.from(r || [], v=>v === undefined || v === null ? '' : (v instanceof Date ? v.toISOString().slice(0, 10) : String(v).trim())));
  const head = (rows, rx) => rows.findIndex(r=>rx.every(x=>r.some(c=>x.test(c))));
  const dateOf = v => {
    const t = String(v || '').trim();
    if(!t) return null;
    if(/^\d{4,5}(\.\d+)?$/.test(t)){ const d = new Date(Date.UTC(1899, 11, 30) + Math.round(Number(t)) * 86400000); return d.toISOString().slice(0, 10); }
    if(/^\d{4}-\d{2}-\d{2}/.test(t)) return t.slice(0, 10);
    return P.parseDate(t) || null;
  };
  const numOf = v => { const t = String(v || '').trim(); if(!t || /^#/.test(t)) return null; const n = P.parseNumber(t); return n === null || isNaN(n) ? null : n; };
  let sum = null, hold = null;
  for(const sh of (book.sheets || [])){
    const rows = cellsOf(sh);
    const hs = head(rows, [/^Client\s*Code$/i, /^Client\s*Name$/i, /^Model\s*Portfolio$/i, /^Current\s*Portfolio\s*Value$/i]);
    if(hs >= 0 && !sum) sum = {rows, at: hs};
    const hh = head(rows, [/^Client\s*Code$/i, /^Stock\s*Name$/i, /^Market\s*Value/i]);
    if(hh >= 0 && !hold) hold = {rows, at: hh};
  }
  if(!sum) return null;
  const col = (H, rx) => H.findIndex(c=>rx.test(c));
  const H = sum.rows[sum.at];
  const C = {code: col(H, /^Client\s*Code$/i), name: col(H, /^Client\s*Name$/i), branch: col(H, /^Branch/i), status: col(H, /^Status$/i), model: col(H, /^Model\s*Portfolio$/i),
    asOn: col(H, /^As\s*On\s*Date$/i), type: col(H, /^Investment\s*Type$/i), start: col(H, /^Investment\s*Start\s*Date$/i), modelKind: col(H, /^Model$/i), bench: col(H, /^Benchmark$/i),
    total: col(H, /^Total\s*Investment\s*Value$/i), net: col(H, /^Net\s*Investment$/i), wd: col(H, /^Withdrawal$/i), div: col(H, /^Dividend\s*Paid$/i), cur: col(H, /^Current\s*Portfolio\s*Value$/i),
    cash: col(H, /^Cash\s*Remaining$/i), buy: col(H, /^Total\s*Equity\s*Buy\s*Value$/i), mkt: col(H, /^Total\s*Equity\s*Market\s*Value$/i), upl: col(H, /^Unrealised\s*P&L$/i),
    rpl: col(H, /^Realised\s*P&L$/i), gain: col(H, /^Absolute\s*Gain/i), ret: col(H, /^Absolute\s*Return/i), n: col(H, /^No\.?\s*of\s*Holdings$/i)};
  const g = (r, k) => C[k] >= 0 ? r[C[k]] : '';
  const stocks = {};
  if(hold){
    const HH = hold.rows[hold.at];
    const D = {code: col(HH, /^Client\s*Code$/i), stock: col(HH, /^Stock\s*Name$/i), qty: col(HH, /^Qty|^Quantity/i), bp: col(HH, /^Buy\s*Price/i), bv: col(HH, /^Buy\s*Value/i),
      mp: col(HH, /^Market\s*Price/i), mv: col(HH, /^Market\s*Value/i), pl: col(HH, /^Unrealised\s*P&L/i), w: col(HH, /^Weight/i)};
    hold.rows.slice(hold.at + 1).forEach(r=>{
      const code = D.code >= 0 ? r[D.code] : '';
      if(!code || /^total$/i.test(code) || !(D.stock >= 0 && r[D.stock])) return;
      const n = k => D[k] >= 0 ? numOf(r[D[k]]) : null;
      (stocks[code] = stocks[code] || []).push({stock: r[D.stock], qty: n('qty'), buyPrice: n('bp'), buyValue: n('bv'), price: n('mp'), value: n('mv'), pl: n('pl'), weight: n('w')});
    });
  }
  const out = [];
  sum.rows.slice(sum.at + 1).forEach(r=>{
    const code = g(r, 'code'), name = g(r, 'name');
    if(!name || /^total$/i.test(code)) return;
    const net = numOf(g(r, 'net')), total = numOf(g(r, 'total')), wd = numOf(g(r, 'wd'));
    const inv = net !== null ? net : (total !== null ? round2(total - (wd || 0)) : null);
    const cur = numOf(g(r, 'cur'));
    const gain = inv !== null && cur !== null ? round2(cur - inv) : numOf(g(r, 'gain'));
    const model = g(r, 'model') || 'Motilal Oswal model portfolio';
    const list = stocks[code] || [];
    out.push({client_name: name, client_id: code || null, security_name: model, identifier: code || null, category: 'Model portfolio', asset_class: 'Equity',
      invested: inv, current_value: cur, gain_loss: gain, return_pct: inv ? round2(gain / inv * 100) : null, xirr: null,
      start_date: dateOf(g(r, 'start')), as_of: dateOf(g(r, 'asOn')), status: g(r, 'status') || '',
      extra: {format: 'mo_model_portfolio', platformClientCode: code, branch: g(r, 'branch'), investmentType: g(r, 'type'), model: g(r, 'modelKind'), benchmark: g(r, 'bench'),
        totalInvestment: total, netInvestment: net, withdrawal: wd, dividendPaid: numOf(g(r, 'div')), cashRemaining: numOf(g(r, 'cash')),
        equityBuyValue: numOf(g(r, 'buy')), equityMarketValue: numOf(g(r, 'mkt')), unrealisedPL: numOf(g(r, 'upl')), realisedPL: numOf(g(r, 'rpl')),
        absoluteGain: numOf(g(r, 'gain')), absoluteReturn: numOf(g(r, 'ret')), holdingsCount: numOf(g(r, 'n')), holdings: list}});
  });
  if(!out.length) return null;
  const notes = out.map(h=>'Read as Motilal Oswal’s model portfolio statement for ' + h.client_name + ' (' + (h.identifier || '—') + ', ' + h.security_name + '): '
    + money(h.invested || 0) + ' net investment, ' + money(h.current_value || 0) + ' current portfolio value — ' + h.extra.holdings.length + ' stocks'
    + (h.as_of ? ', as on ' + fmtDate(h.as_of) : ''));
  return {fmt: {id: 'mo_model_portfolio', label: 'Motilal Oswal — Model Portfolio statement'}, rows: out, failed: 0, notes};
}
/* PIPER SERICA — AIF STATEMENT OF ACCOUNT (24-11-2026).
   Piper Serica's statement for an investor's folio: "Client Summary" (a row per folio: Folio No,
   Investor Name, Fund, Class of Units, Date of Agreement, Statement Date, Commitment, Called-Up,
   Received, Amount Invested, Current Valuation, Cash Balance incl. Liquid Fund, Total Value incl.
   Cash), "Investment Details" (a row per scheme / portfolio company), "Transaction Summary" (money
   received, fees, taxes) and "Unallocated Details". Each folio comes in as two lines:
     · the fund's investments — Invested = Amount Invested, Current value = Current Valuation;
     · its cash — the Cash Balance incl. Liquid Fund, at that amount on both sides —
   so the client's total is the statement's Total Value incl. Cash, and the gain is the schemes'
   own. A summary cell left blank (the statement's formulas often carry no saved value) is worked
   out from the schemes. The schemes and the transactions are kept on the line. */
async function maPiperSoa(file){
  if(typeof workbookSheets !== 'function') return null;
  let book; try { book = await workbookSheets(file); } catch(e){ return null; }
  const P = MaExtract;
  const round2 = n => Math.round(n * 100) / 100;
  const cellsOf = sh => (sh.rows || []).map(r=>Array.from(r || [], v=>v === undefined || v === null ? '' : (v instanceof Date ? v.toISOString().slice(0, 10) : String(v).trim())));
  const head = (rows, rx) => rows.findIndex(r=>rx.every(x=>r.some(c=>x.test(c))));
  const dateOf = v => {
    const t = String(v || '').trim();
    if(!t) return null;
    if(/^\d{4,5}(\.\d+)?$/.test(t)){ const d = new Date(Date.UTC(1899, 11, 30) + Math.round(Number(t)) * 86400000); return d.toISOString().slice(0, 10); }
    if(/^\d{4}-\d{2}-\d{2}/.test(t)) return t.slice(0, 10);
    return P.parseDate(t) || null;
  };
  const numOf = v => { const t = String(v || '').trim(); if(!t || /^#/.test(t)) return null; const n = P.parseNumber(t); return n === null || isNaN(n) ? null : n; };
  const col = (H, rx) => H.findIndex(c=>rx.test(c));
  let sum = null, det = null, txn = null, una = null;
  for(const sh of (book.sheets || [])){
    const rows = cellsOf(sh);
    let at;
    if(!sum && (at = head(rows, [/^Folio\s*No$/i, /^Investor\s*Name$/i, /^Fund$/i, /^Commitment/i])) >= 0) sum = {rows, at};
    else if(!det && (at = head(rows, [/^Folio\s*No$/i, /^Scheme\s*Name$/i, /^Current\s*Valuation/i])) >= 0) det = {rows, at};
    else if((at = head(rows, [/^Folio\s*No$/i, /^Transaction\s*Type$/i, /^Amount/i])) >= 0){
      if(!txn && /transaction/i.test(sh.name || '') ) txn = {rows, at};
      else if(!una && /unallocated/i.test(sh.name || '')) una = {rows, at};
      else if(!txn) txn = {rows, at};
    }
  }
  if(!sum) return null;
  const H = sum.rows[sum.at];
  const C = {folio: col(H, /^Folio\s*No$/i), name: col(H, /^Investor\s*Name$/i), fund: col(H, /^Fund$/i), sebi: col(H, /^SEBI/i), cls: col(H, /^Class\s*of\s*Units$/i),
    agreed: col(H, /^Date\s*of\s*Agreement$/i), dcode: col(H, /^Distributor\s*Code$/i), dname: col(H, /^Distributor\s*Name$/i), asOn: col(H, /^Statement\s*Date$/i),
    commit: col(H, /^Commitment/i), called: col(H, /^Called-?\s*Up/i), uncalled: col(H, /^Uncalled/i), recd: col(H, /^Received/i), notRecd: col(H, /^Not\s*Received/i),
    repaid: col(H, /^Repaid/i), inv: col(H, /^Amount\s*Invested/i), val: col(H, /^Current\s*Valuation/i), gain: col(H, /^Unrealised\s*Gain/i),
    cash: col(H, /^Cash\s*Balance/i), total: col(H, /^Total\s*Value/i)};
  const g = (r, k) => C[k] >= 0 ? r[C[k]] : '';
  const schemes = {}, txns = {}, unalloc = {};
  if(det){
    const D0 = det.rows[det.at];
    const D = {folio: col(D0, /^Folio\s*No$/i), sr: col(D0, /^Sr\.?\s*No$/i), name: col(D0, /^Scheme\s*Name$/i), commit: col(D0, /^Capital\s*Commitment/i), alloc: col(D0, /^Allocation/i),
      inv: col(D0, /^Amount\s*Invested/i), fv: col(D0, /^Face\s*Value/i), units: col(D0, /^No\.?\s*of\s*Units$/i), nav: col(D0, /^Current\s*NAV/i), val: col(D0, /^Current\s*Valuation/i),
      gain: col(D0, /^Gain/i), chg: col(D0, /^Change/i)};
    det.rows.slice(det.at + 1).forEach(r=>{
      const f = D.folio >= 0 ? r[D.folio] : '';
      if(!f || /^total$/i.test(f) || !(D.name >= 0 && r[D.name])) return;
      const n = k => D[k] >= 0 ? numOf(r[D[k]]) : null;
      const x = {sr: n('sr'), scheme: r[D.name], commitment: n('commit'), allocation: n('alloc'), invested: n('inv'), faceValue: n('fv'), units: n('units'), nav: n('nav'), value: n('val'), gain: n('gain'), change: n('chg')};
      if(x.value === null && x.units !== null && x.nav !== null) x.value = round2(x.units * x.nav);
      if(x.gain === null && x.value !== null && x.invested !== null) x.gain = round2(x.value - x.invested);
      (schemes[f] = schemes[f] || []).push(x);
    });
  }
  const readTx = (src, into) => {
    if(!src) return;
    const T0 = src.rows[src.at];
    const T = {folio: col(T0, /^Folio\s*No$/i), type: col(T0, /^Transaction\s*Type$/i), amt: col(T0, /^Amount/i)};
    src.rows.slice(src.at + 1).forEach(r=>{
      const f = r[T.folio];
      if(!f || /^total$/i.test(f) || !r[T.type]) return;
      (into[f] = into[f] || []).push({type: r[T.type], amount: numOf(r[T.amt])});
    });
  };
  readTx(txn, txns); readTx(una, unalloc);
  const out = [], notes = [];
  sum.rows.slice(sum.at + 1).forEach(r=>{
    const folio = g(r, 'folio'), name = g(r, 'name');
    if(!name || /^total$/i.test(folio)) return;
    const list = schemes[folio] || [];
    const add = k => list.length ? round2(list.reduce((n, x)=>n + (x[k] || 0), 0)) : null;
    const invStated = numOf(g(r, 'inv')), valStated = numOf(g(r, 'val'));
    const inv = invStated !== null ? invStated : add('invested');
    const val = valStated !== null ? valStated : add('value');
    const tx = txns[folio] || [];
    const cashTx = tx.find(x=>/^cash\s*balance/i.test(x.type));
    const cash = numOf(g(r, 'cash')) !== null ? numOf(g(r, 'cash')) : (cashTx ? cashTx.amount : null);
    const total = numOf(g(r, 'total')) !== null ? numOf(g(r, 'total')) : (val !== null ? round2(val + (cash || 0)) : null);
    const fund = g(r, 'fund') || 'Piper Serica AIF';
    const cls = g(r, 'cls');
    const asOf = dateOf(g(r, 'asOn')), start = dateOf(g(r, 'agreed'));
    const gain = inv !== null && val !== null ? round2(val - inv) : numOf(g(r, 'gain'));
    const extra = {format: 'piper_soa', platformClientCode: folio, fund, sebiRegNo: g(r, 'sebi'), classOfUnits: cls, distributorCode: g(r, 'dcode'), distributorName: g(r, 'dname'),
      commitment: numOf(g(r, 'commit')), calledUp: numOf(g(r, 'called')), uncalled: numOf(g(r, 'uncalled')), received: numOf(g(r, 'recd')), notReceived: numOf(g(r, 'notRecd')),
      repaid: numOf(g(r, 'repaid')), cashBalance: cash, totalValueInclCash: total, schemes: list, transactions: tx, unallocated: unalloc[folio] || [],
      worked: {invested: invStated === null && inv !== null, value: valStated === null && val !== null}};
    out.push({client_name: name, client_id: folio || null, security_name: fund + (cls ? ' — ' + cls : ''), identifier: folio || null, category: 'AIF', asset_class: 'Alternative',
      invested: inv, current_value: val, gain_loss: gain, return_pct: inv ? round2(gain / inv * 100) : null, xirr: null, start_date: start, as_of: asOf, extra});
    if(cash){
      out.push({client_name: name, client_id: folio || null, security_name: fund + ' — Cash balance incl. liquid fund', identifier: folio ? folio + '-CASH' : null, category: 'AIF',
        asset_class: 'Cash', invested: cash, current_value: cash, gain_loss: 0, return_pct: 0, xirr: null, start_date: start, as_of: asOf,
        extra: {format: 'piper_soa', platformClientCode: folio, fund, part: 'cash'}});
    }
    notes.push('Read as Piper Serica’s statement of account for ' + name + ' (folio ' + (folio || '—') + ', ' + fund + (cls ? ' ' + cls : '') + '): '
      + list.length + ' schemes, ' + money(inv || 0) + ' invested, ' + money(val || 0) + ' current valuation'
      + (cash ? ', plus ' + money(cash) + ' cash balance' : '') + ' — total ' + money(total || 0) + (asOf ? ', as on ' + fmtDate(asOf) : ''));
    if(extra.worked.invested || extra.worked.value) notes.push(name + ': the summary’s ' + [extra.worked.invested ? 'Amount Invested' : '', extra.worked.value ? 'Current Valuation' : ''].filter(Boolean).join(' and ')
      + ' was blank, so it is the schemes added up');
  });
  if(!out.length) return null;
  return {fmt: {id: 'piper_soa', label: 'Piper Serica — AIF Statement of Account'}, rows: out, failed: 0, notes};
}
/* MOTILAL OSWAL — "HOLDING — ALL ASSET" (25-11-2026).
   Motilal Oswal's holdings summary for one client: a title ("Holding--All Asset"), then
   Client Equity Code/UCID/Name (e.g. FNOW1230/6938994/Anita Jimmy Moos), Partner Name, SB
   Name/Mobile No, Report Generation Date, and a table of Asset Class · Invested Value · Current
   Value · Unrealised Gain/Loss · % · % Of Portfolio, ending in a Total line. Each asset class is
   the client's total in it (MF → their mutual funds on Motilal Oswal): one investor-total line
   each, at its Invested Value and Current Value. A total line gives way by itself when the same
   client's schemes are uploaded one by one later. */
async function maMoAllAsset(file){
  if(typeof workbookSheets !== 'function') return null;
  let book; try { book = await workbookSheets(file); } catch(e){ return null; }
  const P = MaExtract;
  const round2 = n => Math.round(n * 100) / 100;
  const numOf = v => { const t = String(v == null ? '' : v).trim(); if(!t || /^#/.test(t)) return null; const n = P.parseNumber(t); return n === null || isNaN(n) ? null : n; };
  const dateOf = v => { const t = String(v || '').trim(); if(!t) return null; if(/^\d{4}-\d{2}-\d{2}/.test(t)) return t.slice(0, 10);
    if(/^\d{4,5}(\.\d+)?$/.test(t)) return new Date(Date.UTC(1899, 11, 30) + Math.round(Number(t)) * 86400000).toISOString().slice(0, 10); return P.parseDate(t) || null; };
  const CLASS = {mf: ['Mutual Fund', 'Mutual Funds'], equity: ['Equity', 'Equity'], stocks: ['Equity', 'Stocks'], bonds: ['Debt', 'Bonds'], debt: ['Debt', 'Debt'],
    pms: ['PMS', 'PMS'], aif: ['AIF', 'AIF'], fd: ['Debt', 'Fixed Deposits'], gold: ['Gold', 'Gold'], etf: ['Equity', 'ETFs']};
  const out = [], notes = [];
  for(const sh of (book.sheets || [])){
    const rows = (sh.rows || []).map(r=>Array.from(r || [], v=>v === undefined || v === null ? '' : (v instanceof Date ? v.toISOString().slice(0, 10) : String(v).trim())));
    const hi = rows.findIndex(r=>r.some(c=>/^Asset\s*Class$/i.test(c)) && r.some(c=>/^Invested\s*Value$/i.test(c)) && r.some(c=>/^Current\s*Value$/i.test(c)));
    if(hi < 0) continue;
    const top = rows.slice(0, hi);
    if(!top.some(r=>r.some(c=>/Holding\s*-*\s*All\s*Asset/i.test(c))) && !top.some(r=>r.some(c=>/Client\s*Equity\s*Code/i.test(c)))) continue;
    const field = rx => { for(const r of top){ const i = r.findIndex(c=>rx.test(c)); if(i >= 0){ const v = r.slice(i + 1).find(c=>c !== ''); if(v !== undefined) return v; } } return ''; };
    const idLine = field(/^Client\s*Equity\s*Code/i);
    const parts = String(idLine).split('/').map(x=>x.trim());
    const code = parts[0] || '', ucid = parts[1] || '', name = parts.slice(2).join('/').trim() || '';
    const sb = String(field(/^SB\s*Name/i));
    const mobile = (sb.match(/(\d{10})\D*$/) || [])[1] || '';
    const asOf = dateOf(field(/^Report\s*Generation\s*Date/i));
    const partner = field(/^Partner\s*Name/i);
    const H = rows[hi];
    const col = rx => H.findIndex(c=>rx.test(c));
    const C = {cls: col(/^Asset\s*Class$/i), inv: col(/^Invested\s*Value$/i), cur: col(/^Current\s*Value$/i), gain: col(/^Unrealised\s*Gain\/?Loss$/i),
      pct: col(/^Unrealised\s*Gain\/?Loss\s*%$/i), share: col(/^%\s*Of\s*Portfolio$/i)};
    const lines = [];
    let total = null;
    rows.slice(hi + 1).forEach(r=>{
      const cls = r[C.cls] || '';
      if(!cls) return;
      const vals = {inv: numOf(r[C.inv]), cur: numOf(r[C.cur]), gain: C.gain >= 0 ? numOf(r[C.gain]) : null, pct: C.pct >= 0 ? numOf(r[C.pct]) : null, share: C.share >= 0 ? numOf(r[C.share]) : null};
      if(/^(grand\s*)?total$/i.test(cls)){ total = vals; return; }
      if(vals.inv === null && vals.cur === null) return;
      lines.push({cls, ...vals});
    });
    lines.forEach(l=>{
      const k = CLASS[maKey(l.cls).replace(/\s+/g, '')] || [l.cls, l.cls];
      const gain = l.inv !== null && l.cur !== null ? round2(l.cur - l.inv) : l.gain;
      /* The mobile on the SB line is the sub-broker's, not the client's: kept, never written on the client. */
      out.push({client_name: name || null, client_id: code || null, level: 'summary', security_name: 'All schemes (investor total)' + (lines.length > 1 ? ' — ' + k[1] : ''),
        identifier: code || null, asset_class: k[0], category: k[1], invested: l.inv, current_value: l.cur, gain_loss: gain,
        return_pct: l.inv ? round2(gain / l.inv * 100) : l.pct, xirr: null, as_of: asOf,
        extra: {format: 'mo_all_asset', platformClientCode: code, ucid, partner, subBroker: sb, subBrokerMobile: mobile, assetClassLabel: l.cls, unrealisedGain: l.gain, unrealisedPct: l.pct,
          portfolioShare: l.share, total}});
    });
    if(lines.length) notes.push('Read as Motilal Oswal’s Holding — All Asset report for ' + (name || code) + ' (' + code + (ucid ? ', UCID ' + ucid : '') + '): '
      + lines.map(l=>l.cls + ' ' + money(l.inv || 0) + ' invested → ' + money(l.cur || 0)).join('; ') + (asOf ? ', as on ' + fmtDate(asOf) : ''));
  }
  if(!out.length) return null;
  return {fmt: {id: 'mo_all_asset', label: 'Motilal Oswal — Holding (All Asset)'}, rows: out, failed: 0, notes};
}
/* INSURANCE — A POLICY STATEMENT (ULIP), e.g. BAJAJ LIFE (26-11-2026).
   An insurer's statement for one or more policies: "Client Summary" (a row per policy: Policy
   No, Policy Holder / Life Assured, Joint Life Assured, Insurer, Plan Name, Policy Status, Start /
   End / Next Due Date, Policy Term, Premium Paying Term, Payment Frequency, Life Insurance Cover,
   Premium Amount, Annual Premium, Total Premium Paid, Fund Value As On, Total Equity / Debt /
   Fund Value, Gain/Loss, Nominee, Rider/Coverage, Mobile, Email) and "Fund Value" (a row per fund
   the policy is invested in: Fund Name, Asset Class, Total Premium Paid, Fund Value, Percentage).
   The values come from Fund Value — each fund a line: Invested = its Total Premium Paid, Current
   value = its Fund Value; everything else about the policy from Client Summary, kept on each line.
   A policy without fund lines comes in as one line at Total Premium Paid → Total Fund Value. */
async function maInsuranceStatement(file){
  if(typeof workbookSheets !== 'function') return null;
  let book; try { book = await workbookSheets(file); } catch(e){ return null; }
  const P = MaExtract;
  const round2 = n => Math.round(n * 100) / 100;
  const cellsOf = sh => (sh.rows || []).map(r=>Array.from(r || [], v=>v === undefined || v === null ? '' : (v instanceof Date ? v.toISOString().slice(0, 10) : String(v).trim())));
  const head = (rows, rx) => rows.findIndex(r=>rx.every(x=>r.some(c=>x.test(c))));
  const numOf = v => { const t = String(v == null ? '' : v).trim(); if(!t || /^#|^--?$/.test(t)) return null; const n = P.parseNumber(t); return n === null || isNaN(n) ? null : n; };
  const dateOf = v => { const t = String(v || '').trim(); if(!t || /^--?$/.test(t)) return null; if(/^\d{4}-\d{2}-\d{2}/.test(t)) return t.slice(0, 10);
    if(/^\d{4,5}(\.\d+)?$/.test(t)) return new Date(Date.UTC(1899, 11, 30) + Math.round(Number(t)) * 86400000).toISOString().slice(0, 10); return P.parseDate(t) || null; };
  const col = (H, rx) => H.findIndex(c=>rx.test(c));
  let sum = null, funds = null;
  for(const sh of (book.sheets || [])){
    const rows = cellsOf(sh); let at;
    if(!sum && (at = head(rows, [/^Policy\s*No/i, /^Plan\s*Name$/i, /Fund\s*Value/i])) >= 0) sum = {rows, at};
    else if(!funds && (at = head(rows, [/^Policy\s*No/i, /^Fund\s*Name$/i, /^Fund\s*Value/i])) >= 0) funds = {rows, at};
  }
  if(!sum) return null;
  const H = sum.rows[sum.at];
  const C = {pol: col(H, /^Policy\s*No/i), holder: col(H, /^Policy\s*Holder/i), joint: col(H, /^Joint\s*Life/i), insurer: col(H, /^Insurer$/i), plan: col(H, /^Plan\s*Name$/i),
    status: col(H, /^Policy\s*Status$/i), start: col(H, /^Policy\s*Start/i), end: col(H, /^Policy\s*End/i), due: col(H, /^Next\s*Due/i), term: col(H, /^Policy\s*Term/i),
    ppt: col(H, /^Premium\s*Paying\s*Term/i), freq: col(H, /^Payment\s*Frequency$/i), mode: col(H, /Mode\s*of\s*Payment/i), dispatch: col(H, /Dispatch/i),
    cover: col(H, /Insurance\s*Cover|Sum\s*Assured/i), prem: col(H, /^Premium\s*Amount/i), annual: col(H, /^Annual\s*Premium/i), paid: col(H, /^Total\s*Premium\s*Paid/i),
    adv: col(H, /^Advance|Suspense/i), asOn: col(H, /^Fund\s*Value\s*As\s*On$/i), eq: col(H, /^Total\s*Equity/i), debt: col(H, /^Total\s*Debt/i),
    fv: col(H, /^Total\s*Fund\s*Value/i), gain: col(H, /^Gain\/?Loss\s*vs/i), gainPct: col(H, /^Gain\/?Loss\s*%$/i), nominee: col(H, /^Nominee$/i),
    rider: col(H, /^Rider/i), stp: col(H, /Systematic\s*Transfer/i), mobile: col(H, /^Mobile$/i), email: col(H, /^E-?mail$/i)};
  const g = (r, k) => C[k] >= 0 ? r[C[k]] : '';
  const fundsOf = {};
  if(funds){
    const F0 = funds.rows[funds.at];
    const F = {pol: col(F0, /^Policy\s*No/i), name: col(F0, /^Fund\s*Name$/i), cls: col(F0, /^Asset\s*Class$/i), paid: col(F0, /^Total\s*Premium\s*Paid/i),
      fv: col(F0, /^Fund\s*Value\s*\(|^Fund\s*Value$/i), pct: col(F0, /^Percentage$/i), asOn: col(F0, /As\s*On/i)};
    funds.rows.slice(funds.at + 1).forEach(r=>{
      const pol = F.pol >= 0 ? r[F.pol] : '';
      if(!pol || /^total$/i.test(pol) || !(F.name >= 0 && r[F.name])) return;
      (fundsOf[pol] = fundsOf[pol] || []).push({name: r[F.name], cls: F.cls >= 0 ? r[F.cls] : '', paid: F.paid >= 0 ? numOf(r[F.paid]) : null,
        value: F.fv >= 0 ? numOf(r[F.fv]) : null, pct: F.pct >= 0 ? numOf(r[F.pct]) : null, asOn: F.asOn >= 0 ? dateOf(r[F.asOn]) : null});
    });
  }
  const out = [], notes = [];
  sum.rows.slice(sum.at + 1).forEach(r=>{
    const pol = g(r, 'pol'), holder = g(r, 'holder');
    if(!pol || !holder || /^total$/i.test(pol)) return;
    const insurer = g(r, 'insurer'), plan = g(r, 'plan');
    const asOf = dateOf(g(r, 'asOn'));
    const policy = {policyNo: pol, insurer, planName: plan, jointLifeAssured: g(r, 'joint'), status: g(r, 'status'), startDate: dateOf(g(r, 'start')), endDate: dateOf(g(r, 'end')),
      nextDueDate: dateOf(g(r, 'due')), policyTerm: numOf(g(r, 'term')), premiumPayingTerm: numOf(g(r, 'ppt')), paymentFrequency: g(r, 'freq'), modeOfPayment: g(r, 'mode'),
      dispatchStatus: g(r, 'dispatch'), lifeCover: numOf(g(r, 'cover')), premium: numOf(g(r, 'prem')), annualPremium: numOf(g(r, 'annual')), totalPremiumPaid: numOf(g(r, 'paid')),
      advance: numOf(g(r, 'adv')), equity: numOf(g(r, 'eq')), debt: numOf(g(r, 'debt')), totalFundValue: numOf(g(r, 'fv')), gainVsPremium: numOf(g(r, 'gain')),
      gainPct: numOf(g(r, 'gainPct')), nominee: g(r, 'nominee'), rider: g(r, 'rider'), stp: g(r, 'stp')};
    const cd = {};
    const mob = String(g(r, 'mobile')).replace(/\D/g, '').slice(-10); if(mob.length === 10) cd.mobile = mob;
    const em = String(g(r, 'email')).trim(); if(/@/.test(em)) cd.email = em.toLowerCase();
    const extra = {format: 'ins_policy', platformClientCode: pol, policy};
    const base = {client_name: holder, client_id: pol, identifier: pol, category: 'Insurance' + (plan ? ' — ' + plan : ''), xirr: null,
      start_date: policy.startDate, end_date: policy.endDate, as_of: asOf, status: policy.status, cd};
    const list = fundsOf[pol] || [];
    if(list.length){
      list.forEach(f=>{
        const gain = f.paid !== null && f.value !== null ? round2(f.value - f.paid) : null;
        out.push(Object.assign({}, base, {security_name: f.name, asset_class: /debt|bond|income|liquid|money/i.test(f.cls) ? 'Debt' : /equity/i.test(f.cls) ? 'Equity' : (f.cls || 'Insurance'),
          invested: f.paid, current_value: f.value, gain_loss: gain, return_pct: f.paid ? round2(gain / f.paid * 100) : null, as_of: f.asOn || asOf,
          extra: Object.assign({}, extra, {fund: {name: f.name, assetClass: f.cls, share: f.pct}})}));
      });
    } else {
      const inv = policy.totalPremiumPaid, cur = policy.totalFundValue;
      const gain = inv !== null && cur !== null ? round2(cur - inv) : policy.gainVsPremium;
      out.push(Object.assign({}, base, {security_name: plan || 'Insurance policy', asset_class: 'Insurance', invested: inv, current_value: cur, gain_loss: gain,
        return_pct: inv ? round2(gain / inv * 100) : null, extra}));
    }
    const inv = list.length ? list.reduce((n, f)=>n + (f.paid || 0), 0) : policy.totalPremiumPaid, cur = list.length ? list.reduce((n, f)=>n + (f.value || 0), 0) : policy.totalFundValue;
    notes.push('Read as ' + (insurer || 'the insurer') + '’s policy statement for ' + holder + ' (policy ' + pol + (plan ? ', ' + plan : '') + '): '
      + (list.length ? list.length + ' fund' + (list.length === 1 ? '' : 's') + ', ' : '') + money(inv || 0) + ' premium paid, ' + money(cur || 0) + ' fund value'
      + (policy.lifeCover ? ', life cover ' + money(policy.lifeCover) : '') + (asOf ? ', as on ' + fmtDate(asOf) : ''));
  });
  if(!out.length) return null;
  return {fmt: {id: 'ins_policy', label: 'Insurance — policy statement'}, rows: out, failed: 0, notes};
}
function maInsTplBook(c2, asOn){
  const d = maTplDate(asOn);
  const SH = ['Policy No', 'Policy Holder / Life Assured', 'Joint Life Assured', 'Insurer', 'Plan Name', 'Policy Status', 'Policy Start Date', 'Policy End Date', 'Next Due Date',
    'Policy Term (Yrs)', 'Premium Paying Term (Yrs)', 'Payment Frequency', 'Latest Mode of Payment', 'Policy Dispatch Status', 'Life Insurance Cover (₹)', 'Premium Amount (₹)',
    'Annual Premium (₹)', 'Total Premium Paid (₹)', 'Advance/Suspense (₹)', 'Fund Value As On', 'Total Equity (₹)', 'Total Debt (₹)', 'Total Fund Value (₹)',
    'Gain/Loss vs Premium Paid (₹)', 'Gain/Loss %', 'Nominee', 'Rider/Coverage', 'Systematic Transfer Plan', 'Mobile', 'Email'];
  const people = [MA_TPL_C1].concat(c2 ? [MA_TPL_C2] : []);
  const pol = (i) => '000000000' + (i + 1);
  const sum = [SH].concat(people.map((c, i)=>{ const paid = 250000 * (i + 1), eq = Math.round(paid * 1.08), dbt = i ? Math.round(paid * 0.05) : 0, fv = eq + dbt;
    return [pol(i), c.name, '', 'Bajaj Life', 'SAMPLE ULIP PLAN', 'ISSUED', '30-03-2026', '27-03-2046', '28-03-2027', 20, 10, 'Yearly', 'NACH', '--', paid * 10, paid, paid, paid, 0, d,
      eq, dbt, fv, fv - paid, Math.round((fv - paid) / paid * 1e6) / 1e6, 'Nominee Name', '', 'No data', c.mobile, c.email]; }));
  const fundRows = [['Policy No', 'Policy Holder', 'Fund Value As On', 'Fund Name', 'Asset Class', 'Total Premium Paid (₹)', 'Fund Value (₹)', 'Percentage']];
  people.forEach((c, i)=>{ const paid = 250000 * (i + 1), eq = Math.round(paid * 1.08);
    if(i === 0) fundRows.push([pol(i), c.name, d, 'SAMPLE EQUITY INDEX FUND', 'Equity', paid, eq, 1]);
    else { const dbt = Math.round(paid * 0.05); fundRows.push([pol(i), c.name, d, 'SAMPLE EQUITY GROWTH FUND', 'Equity', paid * 0.9, eq, Math.round(eq / (eq + dbt) * 1e4) / 1e4],
      [pol(i), c.name, d, 'SAMPLE BOND FUND', 'Debt', paid * 0.1, dbt, Math.round(dbt / (eq + dbt) * 1e4) / 1e4]); } });
  return {sum, fundRows};
}
function maInsGuide(say){
  say('This is the insurer’s policy statement (as Bajaj Life issues it): a Client Summary sheet, a row per policy, and a Fund Value sheet, a row per fund the policy is invested in. The statement downloaded from the insurer can be uploaded as it comes.');
  say('');
  say('WHAT BOSS READS');
  say('Values — from the Fund Value sheet: each fund is a line, INVESTED = its Total Premium Paid (₹), CURRENT VALUE = its Fund Value (₹), with its Asset Class and Fund Value As On.');
  say('Everything else — from Client Summary, matched by Policy No: Policy Holder / Life Assured (whose policy it is), Joint Life Assured, Insurer, Plan Name, Policy Status, Start / End / Next Due Date, Policy and Premium Paying Term, Payment Frequency, Life Insurance Cover, Premium and Annual Premium, Total Equity / Debt / Fund Value, Gain/Loss, Nominee, Rider/Coverage. Mobile and Email fill in the client.');
  say('A policy with no Fund Value lines comes in as one line: Total Premium Paid → Total Fund Value.');
  say('A client can hold several policies: a statement updates the policy with its Policy No and leaves the others as they are.');
}
async function maKnownLayout(file, kind){
  /* A template the firm set up in Setup › Import templates comes first: it is their own word on this layout. */
  if(typeof itRead === 'function'){
    const tp = await itRead(file, kind, Object.assign({}, window._maReadHint || {}, window._itForce || {}));
    if(tp) return tp;
  }
  /* Each built-in reader can be switched off in Setup › Import Management
     (import-management.js): a file of its layout is then refused with the
     reason, rather than half-read by the generic finder. */
  const imG = id => { if(typeof imGuard === 'function') imGuard(id); };
  /* A CAMS or KFintech report chosen in the matrix is read as what it is. */
  const hintRta = (window._maReadHint || {}).platform;
  const isRta = hintRta && Object.values(MA_RTA).some(n=>maKey(n) === maKey(hintRta));
  /* Both builds learnt the registrars' files: this project's reader (maRtaLayout, which also
     learns scheme names, fills DOB and bank details and closes folios at zero) is asked first,
     the FreedomLifex one (maRtaReport) for whatever it does not know. */
  if(isRta && typeof IMPORT_FORMATS !== 'undefined' && typeof impReadFile === 'function'){
    let read0 = null;
    try { read0 = await impReadFile(file); } catch(e){ read0 = null; }
    if(read0){
      const ours = maRtaLayout(read0, new Set(read0.headers.filter(Boolean).map(maLooseHead)), kind);
      if(ours) return ours;
    }
  }
  const rta = isRta ? await maRtaReport(file) : null;
  if(rta){
    if(rta.refuse || rta.kind === 'details') return rta;
    if(rta.kind !== kind) return {fmt: rta.fmt, rows: [], failed: 0, notes: ['This is the ' + rta.fmt.label + ' — upload it as ' + MA_KIND_LABEL[rta.kind] + '; nothing from it goes into ' + MA_KIND_LABEL[kind]]};
    return rta;
  }
  const ins = await maInsuranceStatement(file);
  if(ins) imG('ins_policy');
  if(ins) return kind === 'sip'
    ? {fmt: ins.fmt, rows: [], failed: 0, notes: ['This is an insurance policy statement — it carries no SIPs. Upload it as AUM.']}
    : ins;
  const moAll = await maMoAllAsset(file);
  if(moAll) imG('mo_all_asset');
  if(moAll) return kind === 'sip'
    ? {fmt: moAll.fmt, rows: [], failed: 0, notes: ['This is Motilal Oswal’s Holding — All Asset report — it carries no SIPs. Upload it as AUM.']}
    : moAll;
  const ps = await maPiperSoa(file);
  if(ps) imG('piper_soa');
  if(ps) return kind === 'sip'
    ? {fmt: ps.fmt, rows: [], failed: 0, notes: ['This is Piper Serica’s statement of account — it carries no SIPs. Upload it as AUM.']}
    : ps;
  const mo = await maMoModelPortfolio(file);
  if(mo) imG('mo_model_portfolio');
  if(mo) return kind === 'sip'
    ? {fmt: mo.fmt, rows: [], failed: 0, notes: ['This is Motilal Oswal’s model portfolio statement — it carries no SIPs. Upload it as AUM.']}
    : mo;
  const omni = await maOmniDetailed(file);
  if(omni) imG('omni_detailed');
  if(omni) return kind === 'sip'
    ? {fmt: omni.fmt, rows: [], failed: 0, notes: ['This is Omniscience’s Detailed Portfolio Report — it carries no SIPs. Upload it as AUM.']}
    : omni;
  if(kind !== 'sip'){ const nj = await maNjValuation(file); if(nj){ imG('nj_valuation'); return nj; } }
  if(typeof IMPORT_FORMATS === 'undefined' || typeof impReadFile !== 'function') return null;
  let read;
  try { read = await impReadFile(file); } catch(e){ return null; }
  const heads = new Set(read.headers.filter(Boolean).map(maLooseHead));
  const rtaRead = maRtaLayout(read, heads, kind);
  if(rtaRead) return rtaRead;
  const special = maSpecialLayout(read, heads, kind);
  if(special){ imG('nj_special'); return special; }
  let best = null;
  IMPORT_FORMATS.filter(f=>f.report === (kind === 'sip' ? 'SIP' : 'AUM')).forEach(fmt=>{
    if(typeof imOn === 'function' && !imOn('fmt_' + fmt.id)) return;   // switched off: not offered
    const map = impMapFor(fmt.id);
    const named = Object.keys(map).filter(src=>map[src]);
    const hit = named.filter(src=>heads.has(maLooseHead(src))).length;
    const ratio = named.length ? hit / named.length : 0;
    if(hit >= 3 && ratio >= 0.6 && (!best || ratio > best.ratio)) best = {fmt, map, ratio};
  });
  if(!best) return null;
  const was = typeof impWiz === 'undefined' ? null : impWiz;
  const w = Object.assign(impBlank(), {format: best.fmt.id, platform: best.fmt.platform, file: file.name, sheet: read.sheet,
    headers: read.headers, rows: read.rows, asOn: read.asOn || '', map: Object.assign({}, best.map)});
  impSuggestColumns(w);
  const merged = best.fmt.report === 'AUM' ? maMergeSameInvestor(w, best.fmt) : 0;
  let a;
  try { impWiz = w; a = impAnalyse(); } finally { impWiz = was; }
  if(!a) return null;
  const SUMMARY = 'All schemes (investor total)';
  const out = [];
  /* Nothing in the file is left out for being a duplicate (the firm asked
     for its figures exactly as the platform gives them). A line repeating a
     client already in the file is kept and added to them; a line whose name
     fits two BOSS records goes to the older of the two, and says so. Only
     blank lines and lines that cannot be read are left out. */
  const SOFT = /is already on row|pick one by hand|two client records carry PAN|clients are called/;
  const byIdAll = new Map((DB.clients || []).map(c=>[c.id, c]));
  const softened = [];
  a.rows.forEach(r=>{
    if(r.ok || !r.errs.length || !r.errs.every(e=>SOFT.test(e))) return;
    if(r.errs.some(e=>/is required and this row is blank/.test(e))) return;
    const cands = ((r.match && r.match.candidates) || []).map(id=>byIdAll.get(id)).filter(Boolean)
      .sort((x, y)=>String(x.createdAt || '').localeCompare(String(y.createdAt || '')));
    if(!r.clientId && cands.length){ r.clientId = cands[0].id; softened.push((r.clientName || cands[0].cmsName) + ' \u2192 ' + (cands[0].cmsName || '') + ' (' + (typeof clientCode === 'function' ? clientCode(cands[0]) : cands[0].id) + ')'); }
    r.ok = true; r.errs = [];
  });
  a.rows.forEach(r=>{
    if(!r.ok) return;
    const name = r.clientName || impNormName(r.ident.name || r.client.cmsName || '');
    const pan = r.client.pan || (IMP_PAN_RE.test(impNormPan(r.ident.pan || '')) ? impNormPan(r.ident.pan) : '');
    const base = {client_name: name, pan: pan || null, client_id: r.aum.platformClientCode || r.sip.platformClientId || pan || null,
      cid: r.clientId || '', cd: r.client, src: r.src};
    if(best.fmt.report === 'AUM'){
      const aum = Object.assign({}, r.aum), sleeves = aum.s || {};
      delete aum.s;
      const num = v => (v === '' || v === undefined) ? null : v;
      const rec = Object.assign(base, {level: 'summary', security_name: SUMMARY, invested: num(aum.invested),
        current_value: num(aum.current), xirr: num(aum.xirr), as_of: read.asOn || null, sleeves});
      if(rec.current_value === null){
        const sum = Object.values(sleeves).reduce((n, x)=>n + (Number(x && x.current) || 0), 0);
        if(sum) rec.current_value = sum;
      }
      if(rec.invested !== null && rec.current_value !== null) rec.gain_loss = maRound(rec.current_value - rec.invested, 2);
      delete aum.invested; delete aum.current; delete aum.xirr;
      rec.extra = Object.assign(aum, {format: best.fmt.id});
      out.push(rec);
    } else {
      const sip = Object.assign({}, r.sip);
      const rec = Object.assign(base, {security_name: sip.schemeName || '', identifier: sip.folio || sip.sipNo || null,
        isin: sip.isin || null, sip_amount: sip.amount === '' || sip.amount === undefined ? null : sip.amount,
        frequency: sip.frequency || '', sip_day: sip.sipDate || null, start_date: sip.startDate || null,
        end_date: sip.endDate || null, status: sip.status || '', as_of: read.asOn || null});
      MaExtract.completeSip(rec);
      if(sip.monthlyAmount !== '' && sip.monthlyAmount !== undefined) rec.monthly_amount = sip.monthlyAmount;
      ['schemeName', 'folio', 'isin', 'amount', 'monthlyAmount', 'frequency', 'sipDate', 'startDate', 'endDate', 'status'].forEach(k=>{ delete sip[k]; });
      rec.extra = Object.assign(sip, {format: best.fmt.id});
      out.push(rec);
    }
  });
  /* Blank lines, a second heading row and the Total / Count lines at the
     foot are not rows anyone meant to import, and are not reported as such. */
  const blankLine = r => r.errs.some(e=>/is required and this row is blank/.test(e))
    && r.errs.every(e=>/is required and this row is blank|is already on row/.test(e));
  const bad = a.rows.filter(r=>!r.ok && !blankLine(r));
  const notes = ['Read as the ' + best.fmt.label];
  if(softened.length) notes.push(softened.length + ' line' + (softened.length === 1 ? '' : 's') + ' whose name fits more than one BOSS client went to the older record: '
    + softened.slice(0, 6).join(', ') + (softened.length > 6 ? ' and ' + (softened.length - 6) + ' more' : ''));
  if(merged) notes.push(merged + ' row' + (merged === 1 ? '' : 's') + ' of an investor already in the file (same PAN, or same name and mobile) added to their total');
  if(read.asOn) notes.push('as on ' + fmtDate(read.asOn));
  (w.guessed || []).forEach(g=>notes.push('the column "' + g.header + '" was read as ' + g.forCol));
  if(bad.length) notes.push(bad.length + ' row' + (bad.length === 1 ? '' : 's') + ' not imported: '
    + bad.slice(0, 5).map(r=>'row ' + r.n + ' (' + r.errs.join('; ') + ')').join(', ') + (bad.length > 5 ? ' and more' : ''));
  /* What the file holds against what was taken in, so a gap is explained
     rather than found later on the dashboard. */
  if(best.fmt.report === 'AUM'){
    const valueOf = r => { const v = Number(r.aum && r.aum.current); if(isFinite(v) && v) return v;
      return Object.values((r.aum && r.aum.s) || {}).reduce((n, x)=>n + (Number(x && x.current) || 0), 0); };
    const held = bad.map(r=>({n: r.n, name: r.clientName || impNormName((r.ident && r.ident.name) || ''), value: valueOf(r), why: r.errs.join('; ')}))
      .filter(x=>x.value);
    const heldSum = held.reduce((n, x)=>n + x.value, 0);
    const took = out.reduce((n, x)=>n + (Number(x.current_value) || 0), 0);
    if(heldSum) notes.push('Held back ' + money(heldSum) + ' of ' + money(took + heldSum) + ' in the file: '
      + held.slice(0, 8).map(x=>x.name + ' ' + money(x.value) + ' (' + x.why.replace(/ — pick one by hand.*$/, '') + ')').join(', ') + (held.length > 8 ? ' and ' + (held.length - 8) + ' more' : ''));
    return {fmt: best.fmt, rows: out, notes, failed: bad.length, held, fileTotal: took + heldSum};
  }
  return {fmt: best.fmt, rows: out, notes, failed: bad.length};
}
/* The same investor on two lines of one AUM report — a proprietorship
   filed under its owner's PAN, or a person listed twice — is one investor
   with two amounts, not a duplicate to throw away. Lines with the same PAN,
   or with no PAN and the same name and mobile (or no mobile), are added
   together before the report is read. Two people who merely share a name
   and have different mobiles are left apart, and held for a person. */
function maMergeSameInvestor(w, fmt){
  const col = target => { const src = Object.keys(w.map).find(k=>w.map[k] === target); if(!src) return -1;
    return w.headers.findIndex(h=>maLooseHead(h) === maLooseHead(src)); };
  const iName = col('client.cmsName'), iPan = col('client.pan'), iMob = col('client.mobile');
  if(iName < 0) return 0;
  const money = new Set();
  Object.keys(w.map).forEach(src=>{
    const spec = fmt.cols.find(c=>c.src === src) || {};
    const t = w.map[src];
    if(spec.t === 'money' && /^aum\./.test(t)){ const i = w.headers.findIndex(h=>maLooseHead(h) === maLooseHead(src)); if(i >= 0) money.add(i); }
  });
  const cell = (r, i) => i < 0 ? '' : String(r[i] == null ? '' : r[i]).trim();
  const num = v => { const n = Number(String(v).replace(/[,₹\s]/g, '')); return isFinite(n) ? n : 0; };
  const keep = [], seen = new Map();
  let merged = 0;
  w.rows.forEach(r=>{
    const pan = cell(r, iPan).toUpperCase(), name = impNormKey(cell(r, iName)), mob = cell(r, iMob).replace(/\D/g, '').slice(-10);
    const k = /^[A-Z]{5}\d{4}[A-Z]$/.test(pan) ? 'p:' + pan : (name ? 'n:' + name : '');
    const first = k ? seen.get(k) : null;
    if(first && (k.charAt(0) === 'p' || !mob || !first.mob || first.mob === mob)){
      money.forEach(i=>{ first.row[i] = String(num(first.row[i]) + num(r[i])); });
      if(!first.mob && mob) first.mob = mob;
      merged++;
      return;
    }
    const row = r.slice();
    keep.push(row);
    if(k && !first) seen.set(k, {row, mob});
  });
  if(merged) w.rows = keep;
  return merged;
}

/* =====================================================================
   THE CLIENT RECORD

   What a file says about the client themselves — PAN, mobile, email,
   date of birth, branch, RM, associate — goes onto the BOSS client. A
   blank is filled; something already there is changed only when
   "Overwrite client details" is ticked. A client the file names and BOSS
   does not have is added (unless that box is unticked), so their money
   counts on every screen rather than sitting only in the upload.
   ===================================================================== */
const MA_DETAIL_TO_CLIENT = {pan: ['pan', 'pan'], mobile: ['mobile', 'mobile'], email: ['email', 'email'], dob: ['dob', 'date'],
  branch: ['branch', 'text'], rm_name: ['rmName', 'team'], associate: ['associateName', 'text']};
function maClientDetails(h){
  if(h.cd && typeof h.cd === 'object') return Object.assign({}, h.cd);
  const out = {};
  Object.keys(MA_DETAIL_TO_CLIENT).forEach(f=>{
    const v = f === 'pan' ? (maPanOf(h.pan) || maPanOf(h.client_id)) : h[f];
    if(v === null || v === undefined || String(v).trim() === '') return;
    const [to, type] = MA_DETAIL_TO_CLIENT[f];
    const cell = impCell(type, v);
    if(!cell.err && cell.v !== '' && cell.v !== null && cell.v !== undefined) out[to] = cell.v;
  });
  return out;
}
async function maApplyClients(rows, ctx){
  const res = {created: [], updated: 0, assigned: {}};
  if(!rows.length) return res;
  const live = (DB.clients || []).filter(c=>c && !c.deletedAt);
  const idx = impClientIndex(live);
  const byId = new Map(live.map(c=>[c.id, c]));
  const now = new Date().toISOString();
  let touched = false;
  const groups = new Map();
  rows.forEach(h=>{
    const name = maTidy(h.client_name);
    const pan = maPanOf(h.pan) || maPanOf(h.client_id);
    const mob = String((h.cd && h.cd.mobile) || h.mobile || '').replace(/\D/g, '').slice(-10);
    const k = ctx.clientId ? 'c:' + ctx.clientId : ctx.clientName ? 'cw' : h.cid ? 'c:' + h.cid : (pan ? 'p:' + pan : 'n:' + maKey(name) + (mob ? '|' + mob : ''));
    if(!groups.has(k)) groups.set(k, {name, pan, rows: [], details: {}, cid: h.cid || ''});
    const g = groups.get(k);
    g.rows.push(h);
    if(!g.name) g.name = name;
    if(!g.cid && h.cid) g.cid = h.cid;
    if(!g.code && h.client_id && !maPanOf(h.client_id)) g.code = String(h.client_id);
    const d = maClientDetails(h);
    Object.keys(d).forEach(f=>{ if(g.details[f] === undefined) g.details[f] = d[f]; });
  });
  /* A Client Wise file that turns out to hold several people: only its
     rows are kept later, so nobody else's mobile or PAN is copied over. */
  if(ctx.clientName && new Set(rows.map(h=>maPanOf(h.pan) || maPanOf(h.client_id) || maKey(h.client_name)).filter(Boolean)).size > 1)
    groups.forEach(g=>{ g.details = {}; });
  if(typeof autoSuspend === 'function') autoSuspend();
  if(typeof auditSuspend === 'function') auditSuspend();
  try {
    for(const g of groups.values()){
      let client = null;
      if(ctx.clientId) client = byId.get(ctx.clientId) || null;
      else if(g.cid && byId.has(g.cid)) client = byId.get(g.cid);
      else {
        const m = impMatchClient({pan: g.pan || '', name: ctx.clientName || g.name, mobile: ctx.clientName ? '' : (g.details.mobile || ''), code: ctx.clientName ? '' : g.code}, live, idx);
        if(m.clientId) client = byId.get(m.clientId) || null;
        else if(m.how === 'ambiguous'){
          /* Two records fit. The money still counts: it goes to the older
             record, and the note on the upload says so. */
          const c0 = (m.candidates || []).map(id=>byId.get(id)).filter(Boolean)
            .sort((x, y)=>String(x.createdAt || '').localeCompare(String(y.createdAt || '')))[0];
          if(!c0) continue;
          client = c0;
          (res.toOlder = res.toOlder || []).push((ctx.clientName || g.name) + ' \u2192 ' + (typeof clientCode === 'function' ? clientCode(c0) : c0.id));
        }
        else if(m.how !== 'new') continue;
      }
      const fresh = !client;
      if(!client){
        const name = ctx.clientName || g.name;
        if(!ctx.create || !name || maKey(name) === maKey(MA_UNASSIGNED)) continue;
        client = {id: uid('CMS'), cmsName: name, createdAt: now, createdBy: currentUser,
          createdVia: (ctx.via || 'Platform upload') + ' · ' + ctx.platform};
        /* added by the registrar mail import, with nobody watching: listed for an admin to look over */
        if(ctx.via) client.registrarReview = {at: now, file: ctx.file || '', platform: ctx.platform};
        initState('CMS', client);
        DB.clients.push(client);
        live.push(client); byId.set(client.id, client);
        const p = maPanOf(g.pan);
        if(p){ if(!idx.byPan.has(p)) idx.byPan.set(p, []); idx.byPan.get(p).push(client); }
        const nk = impNormKey(name);
        if(!idx.byName.has(nk)) idx.byName.set(nk, []);
        idx.byName.get(nk).push(client);
        if(p && !g.details.pan) g.details.pan = p;
        res.created.push(name);
        touched = true;
        await logAudit('CMS', client.id, 'Created by platform upload', [{field: 'Source', oldValue: '', newValue: ctx.platform + ' · ' + ctx.file}]);
      }
      const changes = [];
      Object.keys(g.details).forEach(k=>{
        if(k === 'cmsName' && fresh) return;
        const was = client[k];
        const blank = was === undefined || was === null || String(was).trim() === '';
        if(!blank && !ctx.overwrite) return;
        if(String(was == null ? '' : was) === String(g.details[k])) return;
        changes.push({field: k, oldValue: String(was == null ? '' : was), newValue: String(g.details[k])});
        client[k] = g.details[k];
      });
      /* Somebody has to work the client: the RM the file names, or else the
         one picked on the upload page for clients that have none. */
      if(!client.rmName && ctx.rm && maRmChoices().some(t=>t.id === ctx.rm)){
        client.rmName = ctx.rm;
        changes.push({field: 'rmName', oldValue: '', newValue: teamName(ctx.rm)});
      }
      if(client.rmName && changes.some(x=>x.field === 'rmName'))
        (res.assigned[client.rmName] = res.assigned[client.rmName] || []).push(client.cmsName || '');
      if(changes.length){
        touched = true;
        if(!fresh){ res.updated++; await logAudit('CMS', client.id, 'Updated by platform upload', changes); }
      }
      g.rows.forEach(h=>{ h.cid = client.id; });
    }
    if(touched) await save('clients');
  } finally {
    if(typeof autoResume === 'function') autoResume();
    if(typeof auditResume === 'function') await auditResume();
  }
  return res;
}

/* =====================================================================
   COLUMN NAMES

   The reader knows the usual names of every column. A platform that
   calls one something else is taught it here, once: the heading as the
   file spells it and the field it is. Saved in config.assetColumnNames.
   ===================================================================== */
const MA_FIELD_LABEL = {client_name: 'Client name', client_id: 'Client code / ID', pan: 'PAN', mobile: 'Mobile', email: 'Email',
  dob: 'Date of birth', branch: 'Branch', rm_name: 'RM name', associate: 'Associate name', category: 'Category / asset type',
  security_name: 'Scheme / security name', isin: 'ISIN', identifier: 'Folio / symbol / SIP no', quantity: 'Units / quantity',
  avg_cost: 'Average cost', invested: 'Invested amount', current_price: 'Current price / NAV', current_value: 'Current value',
  gain_loss: 'Gain / loss', return_pct: 'Return %', xirr: 'XIRR', as_of: 'Valuation date', start_date: 'Start date',
  end_date: 'End / maturity date', level: '', asset_class: '', sip_amount: 'SIP amount', frequency: 'SIP frequency',
  sip_day: 'SIP day', status: 'SIP status'};
function maColumnNames(){
  const v = typeof DB !== 'undefined' && DB.config && DB.config.assetColumnNames;
  return Array.isArray(v) ? v.filter(c=>c && c.heading && c.field) : [];
}
function maColumnFieldOptions(){
  const seen = new Set(), out = [];
  ['aum', 'sip'].forEach(k=>MaExtract.fields[k].forEach(f=>{ if(MA_FIELD_LABEL[f] && !seen.has(f)){ seen.add(f); out.push(f); } }));
  return out;
}
async function maAddColumnName(){
  const heading = maTidy((document.getElementById('maColHeading') || {}).value).slice(0, 80);
  const field = (document.getElementById('maColField') || {}).value;
  const kind = (document.getElementById('maColKind') || {}).value || 'both';
  if(!heading){ alert('Type the column heading as it appears in the file.'); return; }
  if(!MA_FIELD_LABEL[field]){ alert('Choose what the column holds.'); return; }
  if(kind !== 'both' && MaExtract.fields[kind].indexOf(field) < 0){ alert(MA_FIELD_LABEL[field] + ' is not read from ' + kind.toUpperCase() + ' files.'); return; }
  const n = MaExtract.norm(heading);
  const list = maColumnNames().filter(c=>!(MaExtract.norm(c.heading) === n && (c.kind === kind || kind === 'both' || c.kind === 'both')));
  list.push({heading, field, kind, at: new Date().toISOString(), by: currentUser});
  DB.config.assetColumnNames = list;
  await save('config');
  await logAudit('Settings', 'assetColumnNames', 'Upload column name added', [{field: heading, oldValue: '', newValue: MA_FIELD_LABEL[field] + ' (' + kind + ')'}]);
  render();
}
async function maRemoveColumnName(i){
  const list = maColumnNames();
  const c = list[i]; if(!c) return;
  list.splice(i, 1);
  DB.config.assetColumnNames = list;
  await save('config');
  await logAudit('Settings', 'assetColumnNames', 'Upload column name removed', [{field: c.heading, oldValue: MA_FIELD_LABEL[c.field] || c.field, newValue: ''}]);
  render();
}
function maColumnNamesHtml(){
  const list = maColumnNames();
  const kinds = {both: 'AUM and SIP files', aum: 'AUM files', sip: 'SIP files'};
  return `<div class="card" id="maColumnNames">
    <div class="section-title" style="margin-top:0">Column names</div>
    <div class="small-note" style="margin-top:0">Every file is read by its column headings: the usual names for each field are known already,
      and the Finowise, Anand Rathi and NJ reports are read column by column. If a platform calls a column something else, add the heading
      here exactly as the file spells it and say what it holds. Every later upload reads it that way.</div>
    ${list.length ? `<div class="table-wrap" style="margin-top:8px"><table><thead><tr><th>Heading in the file</th><th>Read as</th><th>In</th><th></th></tr></thead>
      <tbody>${list.map((c, i)=>`<tr><td><b>${esc(c.heading)}</b></td><td>${esc(MA_FIELD_LABEL[c.field] || c.field)}</td><td>${esc(kinds[c.kind] || kinds.both)}</td>
        <td><button class="btn sm ghost" onclick="maRemoveColumnName(${i})">Remove</button></td></tr>`).join('')}</tbody></table></div>` : ''}
    <div class="row" style="gap:8px;margin-top:10px;flex-wrap:wrap">
      <input type="text" id="maColHeading" placeholder="Heading, e.g. Mkt Val (Rs)" maxlength="80">
      <select id="maColField">${maColumnFieldOptions().map(f=>`<option value="${f}">${esc(MA_FIELD_LABEL[f])}</option>`).join('')}</select>
      <select id="maColKind">${Object.keys(kinds).map(k=>`<option value="${k}">${esc(kinds[k])}</option>`).join('')}</select>
      <button class="btn sm primary" onclick="maAddColumnName()">Add column name</button>
    </div>
  </div>`;
}
/* =====================================================================
   SAMPLE UPLOAD TEMPLATES

   Every row of the upload matrix offers a template for its AUM file and
   its SIP file: a workbook laid out exactly as that platform's own report
   is — the same title lines, the same "As on" / "Report Date" line, the
   same heading rows (NJ's two-row AUM(₹) heading, Anand Rathi's banner
   over its sleeves, Omni Science's Capital In › Cash · Stock · Total) and
   the same column names — with two sample clients filled in, and a second
   sheet saying what each column is and how to write it. A platform BOSS
   has no report layout for gets a plain table for its category, in
   headings the reader already knows.

   Every template is read back by the same reader as an upload (the
   platform-templates suite does that for each one), so following the
   template is following what the reader expects.

   The guide is one sentence per row on purpose: a sheet of single cells
   never looks like a table, so the data sheet is the one read even if the
   guide is left in the workbook.
   ===================================================================== */
const MA_TEMPLATE_KNOWN = {
  'mf finowise': {aum: 'finowise_aum', sip: 'finowise_sip'},
  'mf nj': {aum: 'nj_aum', sip: 'nj_sip'},
  'mf anand rathi': {aum: 'ar_aum'},
  'stocks motilal oswal': {aum: 'mo_aum'},
  'stocks omni science': {aum: 'omni_detailed'},
  'pms omni science': {aum: 'omni_detailed'},
};
/* Statements BOSS reads straight from the platform's PDF. */
const MA_TEMPLATE_PDF = {
  'stocks philip capital': 'PhillipCapital’s COSMOS monthly report (PDF) is read as it is — upload the PDF itself. Use this sheet only for holdings you keep in Excel.',
  'pms ametra': 'Ametra’s portfolio factsheet (PDF) is read as it is, one account per page — upload the PDF itself. Use this sheet only for accounts you keep in Excel.',
};
function maTplDate(iso){ const d = String(iso || maToday()); return d.slice(8, 10) + '-' + d.slice(5, 7) + '-' + d.slice(0, 4); }
/* Sample PANs no real investor holds, so a template uploaded unedited can
   never land on somebody's account by PAN. */
const MA_TPL_C1 = {name: 'Sample Client One', pan: 'ZZZPZ9999Z', mobile: '9876543210', email: 'client.one@example.com', dob: '15-06-1980'};
const MA_TPL_C2 = {name: 'Sample Client Two', pan: 'ZZZPZ9998Y', mobile: '9123456780', email: 'client.two@example.com', dob: '02-11-1975'};
/* The platforms' own layouts. rows: the lines above and including the
   heading; data: the sample records, cell for cell; bold: the heading rows. */
function maTplKnown(id, asOn){
  const d = maTplDate(asOn);
  const month = new Date((asOn || maToday()) + 'T00:00:00').toLocaleDateString('en-IN', {month: 'short', year: 'numeric'}).replace(' ', '-');
  const pad = at => { const r = []; Object.keys(at).forEach(k=>{ r[Number(k)] = at[k]; }); for(let i = 0; i < r.length; i++) if(r[i] === undefined) r[i] = ''; return r; };
  const L = {
    finowise_aum: {head: [['Finowise Freedom LLP'], ['Investor Wise AUM Report (' + month + ')'], ['Report Date: ' + d],
        ['Name', 'PAN', 'Branch', 'RM Name', 'Associate Name', 'Inv. Cost', 'Current Value', 'XIRR', 'Mobile']], bold: [0, 1, 2, 3],
      data: [[MA_TPL_C1.name, MA_TPL_C1.pan, 'Varanasi', '', 'Ravi Sharma', 250000, 312500, 14.2, MA_TPL_C1.mobile],
             [MA_TPL_C2.name, MA_TPL_C2.pan, 'Varanasi', '', '', 600000, 655000, 9.8, MA_TPL_C2.mobile]]},
    finowise_sip: {head: [['Finowise Freedom LLP'], ['Active SIP (RM Name: All)'], ['Report Date: ' + d],
        ['Investor Name', 'PAN Number', 'Mobile', 'Branch', 'RM Name', 'Associate Name', 'Folio', 'Scheme Name', 'Reg Date', 'Start Date', 'End Date',
         'SIP Date', 'Frequency', 'SIP Amount', 'Monthly Amount', 'Inv. Cost', 'Current Value', 'XIRR(%)', 'Client ID', 'ISIN No', 'RTA Code']], bold: [0, 1, 2, 3],
      data: [[MA_TPL_C1.name, MA_TPL_C1.pan, MA_TPL_C1.mobile, 'Varanasi', '', 'Ravi Sharma', '1234567890', 'Parag Parikh Flexi Cap Fund - Direct Growth',
              '01-01-2024', '10-01-2024', '10-12-2099', 10, 'Monthly', 5000, 5000, 110000, 132000, 15.1, 'FW1001', 'INF879O01027', 'CAMS'],
             [MA_TPL_C2.name, MA_TPL_C2.pan, MA_TPL_C2.mobile, 'Varanasi', '', '', '9988776655', 'HDFC Balanced Advantage Fund - Direct Growth',
              '15-03-2023', '05-04-2023', '05-03-2033', 5, 'Monthly', 10000, 10000, 310000, 362000, 11.4, 'FW1002', 'INF179K01UT0', 'CAMS']]},
    nj_aum: {head: [['Investor Wise AUM Report ( As On ' + d + ' )'], ['Sr. No.', 'Partner/Employee', 'Group', 'Investor', 'AUM(₹)', '', '', '', '', ''],
        ['', '', '', '', 'EQUITY', 'DEBT', 'HYBRID', 'PHYSICAL ASSETS', 'OTHERS', 'TOTAL']], bold: [0, 1, 2],
      data: [[1, 'Partner Name', 'Sample Group', MA_TPL_C1.name, 180000, 40000, 30000, 0, 0, 250000],
             [2, 'Partner Name', 'Sample Group', MA_TPL_C2.name, 400000, 150000, 50000, 25000, 0, 625000]]},
    nj_sip: {head: [['Live SIP Detail Report |  As on ' + d],
        ['Sr. No.', 'Partner/Employee', 'Group', 'Investor', 'Folio No', 'Scheme', 'Start Date', 'End Date', 'Amount(₹)', 'Frequency',
         'Monthly SIP Amount', 'Total No. of Installments', 'SIP Type', 'SIP No.', 'Base SIP No.', 'Top-Up Start Date', 'Registered Top-Up Amt.']], bold: [0, 1],
      data: [[1, 'Partner Name', 'Sample Group', MA_TPL_C1.name, '12345678/90', 'HDFC Flexi Cap Fund - Growth', '05-01-2024', '05-12-2099', 5000, 'Monthly',
              5000, 912, 'Normal', 'SIP1001', '', '', ''],
             [2, 'Partner Name', 'Sample Group', MA_TPL_C2.name, '98765432/10', 'SBI Small Cap Fund - Growth', '10-06-2023', '10-05-2028', 3000, 'Monthly',
              3000, 60, 'Top-Up', 'SIP1002', 'SIP0900', '10-06-2024', 500]]},
    nj_folio: {head: [['Folio Detail Report( As on' + d + ')'],
        ['Sr No', 'AMC', 'Folio No', 'Partner/ Employee', 'Group', 'Investor Name', 'First Holder PAN', 'First holder DOB', 'TAX_STATUS', 'Address', 'City',
         'Pin code', 'State', 'Country', 'Mobile No', 'Email', 'Phone_Off', 'Phone_Res', 'Occupation', 'Mode of Holding', 'Bank Ac No.', 'Bank_Name',
         'Bank Branch', 'IFSC Code', '1st Nominee Name', 'Relation with Investor', '1st Nominee %']], bold: [0, 1],
      data: [[1, 'HDFC Mutual Fund', '12345678/90', 'Partner Name', 'Sample Group', MA_TPL_C1.name, MA_TPL_C1.pan, MA_TPL_C1.dob, 'Individual',
              '12 MG Road', 'Varanasi', '221001', 'Uttar Pradesh', 'India', MA_TPL_C1.mobile, MA_TPL_C1.email, '', '', 'Service', 'Single',
              '123456789012', 'HDFC Bank', 'Sigra', 'HDFC0001234', 'Nominee Name', 'Spouse', 100],
             [2, 'SBI Mutual Fund', '98765432/10', 'Partner Name', 'Sample Group', MA_TPL_C2.name, MA_TPL_C2.pan, MA_TPL_C2.dob, 'Individual',
              '45 Civil Lines', 'Prayagraj', '211001', 'Uttar Pradesh', 'India', MA_TPL_C2.mobile, MA_TPL_C2.email, '', '', 'Business', 'Single',
              '987654321098', 'State Bank of India', 'Civil Lines', 'SBIN0000123', 'Nominee Name', 'Son', 100]]},
    ar_aum: {head: [pad({0: 'Since inception to ' + d, 10: 'Strategy Set by the client while onboarding', 15: 'Equity MF', 18: 'Debt MF',
          21: 'Non PP Structured Product', 24: 'Wealth + Portfolio', 29: 'Short Term Portfolio', 32: 'Tax Portfolio'}),
        ['Client Code', 'Client Full Name', 'Mobile Number', 'Email Address', 'DOB', 'PAN', 'Rm Code', 'Rm Name', 'BDM Name', 'Account Open Date',
         'Current Wealth', 'Annual Savings', 'Strategy Years', 'WS Equity Allocation Per', 'ARTarget Wealth', 'Equity Investment', 'Equity Current Value',
         'Equity Xirr', 'Debt Investment Value', 'Debt Current Value', 'Debt Xirr', 'SP Investment', 'SP Current Value', 'SP XIRR', 'WealthPlus Investment',
         'WealthPlus Current Value', 'WealthPlus XIRR', 'MF Allocation', 'SP Allocation', 'Cash Investment', 'Cash Current Value', 'Cash XIRR',
         'Tax Investment', 'Tax Current Value', 'Tax XIRR', 'Total Investment', 'Total Current Value', 'Total XIRR', 'SIP Executed last month',
         'Nach Mandate Status', 'Realized Gain', 'Unrealized Gain', 'Total Portfolio Return', 'App Install Status', 'Last Purchase Date',
         'Long Term Non AR Equity Holdings Current Value', '% of Total_Portfolio']], bold: [0, 1],
      data: [['AR10001', MA_TPL_C1.name, MA_TPL_C1.mobile, MA_TPL_C1.email, MA_TPL_C1.dob, MA_TPL_C1.pan, 'RM01', '', 'BDM Name', '10-06-2022',
              5000000, 600000, 10, 60, 20000000, 1000000, 1300000, 12.5, 500000, 540000, 7.1, 200000, 230000, 9, 0, 0, 0, 70, 30, 10000, 10000, 0,
              0, 0, 0, 1710000, 2080000, 11.2, 25000, 'Active', 50000, 320000, 21.6, 'Yes', '01-09-2026', 0, 60],
             ['AR10002', MA_TPL_C2.name, MA_TPL_C2.mobile, MA_TPL_C2.email, MA_TPL_C2.dob, MA_TPL_C2.pan, 'RM01', '', 'BDM Name', '15-01-2023',
              3000000, 400000, 8, 50, 10000000, 600000, 690000, 10.4, 400000, 424000, 6.8, 0, 0, 0, 0, 0, 0, 100, 0, 0, 0, 0,
              0, 0, 0, 1000000, 1114000, 9.1, 15000, 'Active', 20000, 94000, 11.4, 'No', '20-08-2026', 0, 40]]},
    mo_aum: {head: [['Client Name', 'Client Code', 'Sub Broker Code', 'Total AUM', 'Cash', 'Mutual Fund', 'FD', 'Bonds', 'PMS', 'Real Estate', 'AIF', 'PE', 'IAP', 'ledger']],
      bold: [0],
      data: [[MA_TPL_C1.name, 'MO10001', 'SB01', 905000, 600000, 200000, 0, 100000, 0, 0, 0, 0, 0, 5000],
             [MA_TPL_C2.name, 'MO10002', 'SB01', 1540000, 900000, 0, 0, 0, 640000, 0, 0, 0, 0, 0]]},
    omni_pms: {head: [pad({1: 'Fund Activity Report\nFor the period ' + d + ' To ' + d}), [], [],
        pad({11: 'Capital IN', 18: 'Capital Out', 22: 'AUM'}),
        pad({1: 'OFIN Code', 3: 'Client Name', 6: 'Scheme Name', 7: 'Status', 8: 'Date of Investment', 9: 'Distributor', 10: 'Opening NAV',
          11: 'Initial Investment', 14: 'Additional Investment', 18: 'Capital Withdrawal', 22: 'Closing NAV'}),
        pad({1: 'OFINCode', 6: 'PMS', 11: 'Cash', 12: 'Stock', 13: 'Total', 14: 'Cash', 15: 'Stock', 16: 'Total', 17: 'Grand Total',
          18: 'Cash', 19: 'Stock', 20: 'Total'})], bold: [0, 3, 4, 5],
      data: [pad({1: 'OFIN0001', 3: MA_TPL_C1.name, 6: 'Omni Science Value Strategy', 7: 'Active', 8: '15-01-2025', 9: 'Finowise', 10: 1600000,
               11: 0, 12: 0, 13: 0, 14: 50000, 15: 0, 16: 50000, 17: 50000, 18: 0, 19: 0, 20: 0, 22: 1650000}),
             pad({1: 'OFIN0002', 3: MA_TPL_C2.name, 6: 'Omni Science Value Strategy', 7: 'Active', 8: '01-02-2026', 9: 'Finowise', 10: 900000,
               11: 0, 12: 0, 13: 0, 14: 0, 15: 0, 16: 0, 17: 0, 18: 100000, 19: 0, 20: 100000, 22: 810000})]},
  };
  return L[id] || null;
}
/* A plain table for a platform with no report layout of its own: one per
   category, the headings the reader knows, the sample in that category's
   terms. [heading, type, what it is] */
const MA_TPL_GENERIC = {
  MF: {cols: [['Client Name', 'name', 1], ['PAN', 'pan'], ['Mobile', 'mobile'], ['Scheme Name', 'text', 1], ['ISIN', 'isin'], ['Folio No', 'text'],
      ['Category', 'text'], ['Units', 'num'], ['Avg NAV', 'num'], ['Invested Amount', 'money'], ['Current NAV', 'num'], ['Current Value', 'money', 1], ['XIRR', 'pct']],
    data: [[MA_TPL_C1.name, MA_TPL_C1.pan, MA_TPL_C1.mobile, 'Parag Parikh Flexi Cap Fund - Direct Growth', 'INF879O01027', '1234567890', 'Equity - Flexi Cap', 1520.35, 65.78, 100000, 82.21, 124990, 15.2],
           [MA_TPL_C1.name, MA_TPL_C1.pan, MA_TPL_C1.mobile, 'HDFC Corporate Bond Fund - Direct Growth', 'INF179K01XQ0', '1234567891', 'Debt - Corporate Bond', 1650.2, 30.3, 50000, 32.45, 53549, 7.6],
           [MA_TPL_C2.name, MA_TPL_C2.pan, MA_TPL_C2.mobile, 'SBI Small Cap Fund - Direct Growth', 'INF200K01T51', '9988776655', 'Equity - Small Cap', 410.5, 146.16, 60000, 172.4, 70770, 18.1]]},
  Stocks: {cols: [['Client Name', 'name', 1], ['PAN', 'pan'], ['Stock Name', 'text', 1], ['ISIN', 'isin'], ['Symbol', 'text'], ['Qty', 'num', 1],
      ['Avg Price', 'num'], ['Invested Amount', 'money'], ['LTP', 'num'], ['Market Value', 'money', 1]],
    data: [[MA_TPL_C1.name, MA_TPL_C1.pan, 'Infosys Ltd', 'INE009A01021', 'INFY', 100, 1420.5, 142050, 1503.2, 150320],
           [MA_TPL_C1.name, MA_TPL_C1.pan, 'HDFC Bank Ltd', 'INE040A01034', 'HDFCBANK', 50, 1560, 78000, 1640.75, 82037.5],
           [MA_TPL_C2.name, MA_TPL_C2.pan, 'Larsen & Toubro Ltd', 'INE018A01030', 'LT', 25, 3400, 85000, 3766.4, 94160]]},
  PMS: {cols: [['Client Name', 'name', 1], ['PAN', 'pan'], ['Account No', 'text'], ['Strategy Name', 'text', 1], ['Inception Date', 'date'],
      ['Invested Amount', 'money', 1], ['Current Value', 'money', 1], ['XIRR', 'pct']],
    data: [[MA_TPL_C1.name, MA_TPL_C1.pan, 'PMS0001', 'Sample Multi Cap Strategy', '16-04-2025', 5000000, 5420000, 12.4],
           [MA_TPL_C2.name, MA_TPL_C2.pan, 'PMS0002', 'Sample Factor Income Strategy', '01-10-2025', 2500000, 2561000, 4.9]]},
  AIF: {cols: [['Client Name', 'name', 1], ['PAN', 'pan'], ['Fund Name', 'text', 1], ['Category', 'text'], ['Investment Date', 'date'],
      ['Invested Amount', 'money', 1], ['Current Value', 'money', 1], ['XIRR', 'pct']],
    data: [[MA_TPL_C1.name, MA_TPL_C1.pan, 'Sample Long Short Fund', 'Category III AIF', '10-01-2025', 10000000, 11250000, 13.1],
           [MA_TPL_C2.name, MA_TPL_C2.pan, 'Sample Private Credit Fund', 'Category II AIF', '20-07-2025', 5000000, 5310000, 9.4]]},
  Bonds: {cols: [['Client Name', 'name', 1], ['PAN', 'pan'], ['Bond Name', 'text', 1], ['ISIN', 'isin'], ['Qty', 'num'],
      ['Invested Amount', 'money', 1], ['Current Value', 'money', 1], ['Maturity Date', 'date']],
    data: [[MA_TPL_C1.name, MA_TPL_C1.pan, '7.91% Sample Finance NCD 2027', 'INE000A07001', 200, 200000, 203400, '07-10-2027'],
           [MA_TPL_C2.name, MA_TPL_C2.pan, '8.50% Sample Infra Bond 2029', 'INE000B07002', 500, 500000, 498750, '06-03-2029']]},
  LAS: {cols: [['Client Name', 'name', 1], ['PAN', 'pan'], ['Particulars', 'text', 1], ['Loan Outstanding', 'money', 1], ['Start Date', 'date'], ['End Date', 'date']],
    data: [[MA_TPL_C1.name, MA_TPL_C1.pan, 'Loan against mutual funds', 350000, '01-04-2026', '31-03-2027'],
           [MA_TPL_C2.name, MA_TPL_C2.pan, 'Loan against shares', 800000, '15-06-2026', '14-06-2027']]},
  Other: {cols: [['Client Name', 'name', 1], ['PAN', 'pan'], ['Description', 'text', 1], ['Category', 'text'], ['Invested Amount', 'money'],
      ['Current Value', 'money', 1], ['Start Date', 'date'], ['Maturity Date', 'date']],
    data: [[MA_TPL_C1.name, MA_TPL_C1.pan, 'GIFT City US Equity Fund', 'GIFT City', 1000000, 1085000, '05-02-2026', ''],
           [MA_TPL_C2.name, MA_TPL_C2.pan, 'Sample Fixed Deposit', 'Fixed Deposit', 500000, 518000, '01-01-2026', '01-01-2027']]},
};
const MA_TPL_GENERIC_SIP = {cols: [['Client Name', 'name', 1], ['PAN', 'pan'], ['Scheme Name', 'text', 1], ['ISIN', 'isin'], ['Folio No', 'text'],
    ['SIP Amount', 'money', 1], ['Frequency', 'freq', 1], ['SIP Date', 'day'], ['Start Date', 'date'], ['End Date', 'date'], ['Status', 'status']],
  data: [[MA_TPL_C1.name, MA_TPL_C1.pan, 'Parag Parikh Flexi Cap Fund - Direct Growth', 'INF879O01027', '1234567890', 5000, 'Monthly', 10, '10-01-2024', '10-12-2099', 'Active'],
         [MA_TPL_C2.name, MA_TPL_C2.pan, 'SBI Small Cap Fund - Direct Growth', 'INF200K01T51', '9988776655', 3000, 'Monthly', 5, '05-06-2023', '05-05-2028', 'Active']]};
const MA_TPL_TYPE_NOTE = {
  name: 'the investor’s full name as the platform has it', pan: '10 characters, five letters, four digits, a letter (ABCDE1234F) — the surest way to match a client',
  mobile: '10 digits', email: 'an email address', date: 'a date, written DD-MM-YYYY', money: 'rupees, digits only (no ₹ or commas needed)',
  pct: 'a percentage as a number (12.5 for 12.5%)', int: 'a whole number', num: 'a number', isin: '12 characters (INE… for shares and bonds, INF… for mutual funds)',
  team: 'the RM’s name exactly as in BOSS › Team Members, or left blank', text: 'text', freq: 'Monthly, Quarterly, Half Yearly, Yearly, Weekly or Daily',
  day: 'the day of the month the SIP is debited, 1–31', status: 'Active, or Ceased / Cancelled for one that has stopped',
};
/* What the template for this platform row and file is: sheets, file name,
   and the number of sample records the reader should find in it. */
/* Omniscience's Detailed Portfolio Report for one sample client, laid out as Omniscience prints it. */
function maOmniTplRows(c, asOn, n){
  const dt = new Date((asOn || maToday()) + 'T00:00:00');
  const mon = String(dt.getDate()).padStart(2, '0') + '-' + dt.toLocaleDateString('en-GB', {month: 'short'}) + '-' + dt.getFullYear();
  const pad = at => { const r = []; Object.keys(at).forEach(k=>{ r[Number(k)] = at[k]; }); for(let i = 0; i < r.length; i++) if(r[i] === undefined) r[i] = ''; return r; };
  const k = n === 2 ? 0.6 : 1;
  const st = [['RELIANCE', 'RELIANCE INDUSTRIES LTD', 'INE002A01018', 400, 2400, 1450], ['HDFCBANK', 'HDFC BANK LTD', 'INE040A01034', 600, 1500, 1800],
    ['ITC', 'ITC LTD', 'INE154A01025', 1500, 380, 420]].map(x=>[x[0], x[1], x[2], Math.round(x[3] * k), x[4], x[5]]);
  const lines = st.map(x=>({sym: x[0], name: x[1], isin: x[2], qty: x[3], unit: x[4], cost: x[3] * x[4], price: x[5], value: x[3] * x[5]}));
  const eqCost = lines.reduce((t, x)=>t + x.cost, 0), eqVal = lines.reduce((t, x)=>t + x.value, 0);
  const bank = Math.round(50000 * k), fee = -Math.round(12000 * k);
  const cost = eqCost + bank + fee, value = eqVal + bank + fee;
  const totalCost = Math.round(cost * 0.8), held = value;
  const row = (sym, name, isin, qty, unit, tc, price, mv) => pad({6: sym, 8: name, 11: isin, 13: qty, 14: unit, 15: tc, 16: price, 19: mv, 21: mv - tc, 24: Math.round(mv / held * 1e6) / 1e6});
  return [
    pad({7: 'Omniscience Investment Adviser\n' + c.name + '\n12, Sample Housing Society, Varanasi, Uttar Pradesh, India, Pin- 221001\n'
      + c.email.toUpperCase() + ' | Tel: ' + c.mobile + ' \nDetailed Portfolio Report\nAs on  ' + mon}), [], [], pad({25: 'Amount in('}), pad({30: ')'}), [], [], [],
    pad({2: 'Omni Supreme Fundamental'}), pad({17: 'OFIN Code : ' + (n === 2 ? '00000002' : '00000001') + '   Date of Investment : 15-Jan-2019'}), [], [], [],
    pad({6: 'Asset Class', 8: 'Item Description', 11: 'ISIN', 13: 'Quantity', 14: 'Unit Cost', 15: 'Total Cost', 16: 'Market Price', 19: 'Market Value', 21: 'Unrealized Gain', 24: 'Holding %', 26: '% Gain To Cost'}),
    pad({6: 'Equity'})].concat(lines.map(x=>row(x.sym, x.name, x.isin, x.qty, x.unit, x.cost, x.price, x.value))).concat([
    pad({6: 'Total :', 15: eqCost, 19: eqVal, 21: eqVal - eqCost}),
    pad({6: 'Bank Balance'}), pad({6: 'BALANCE WITH BANKS', 15: bank, 19: bank, 21: 0}), pad({6: 'Total :', 15: bank, 19: bank, 21: 0}),
    pad({6: 'Accruals'}), pad({6: 'MANAGEMENT FEES PAYABLE', 15: fee, 19: fee}), pad({6: 'Total :', 15: fee, 19: fee}),
    pad({6: 'Grand Total :', 15: cost, 19: value}), [],
    pad({6: 'Investment Summary', 9: 'Amount'}), pad({6: 'Cost of Current Portfolio', 9: cost}), pad({6: 'Realized Gain / (Loss) on Investment', 9: cost - totalCost}),
    pad({6: 'MTM on Derivatives Trades', 9: 0}), pad({6: 'Total Cost of Investment', 9: totalCost}), pad({6: 'Current Value of Investment', 9: value})]);
}
function maOmniTplGuide(say, p){
  say('This is Omniscience’s own “Detailed Portfolio Report” — the report downloaded from Omniscience for a client can be uploaded exactly as it comes. One client per sheet; a workbook with several clients’ sheets is read sheet by sheet.');
  say('');
  say('WHAT BOSS READS');
  say('The client — the name on the second line of the title block, and the e-mail and Tel on the contact line (how the client is matched when there is no PAN).');
  say('The date — “As on” in the title block.');
  say('The strategy — the name above each “OFIN Code … Date of Investment” line; the OFIN Code is the account number and the Date of Investment its start.');
  say('Invested — “Total Cost of Investment” in the Investment Summary at the foot (not the holdings’ Total Cost added up).');
  say('Current value — “Current Value of Investment” in the Investment Summary.');
  say('The holdings, by asset class (Equity, Exchange Traded Fund, Bank Balance, Accruals …), are kept with the client’s line for reference and are not added to AUM a second time.');
}
function maTemplateBook(p, kind, opts){
  opts = opts || {};
  const key = maKey(p.product + ' ' + p.name);
  const kindLabel = MA_KIND_LABEL[kind];
  const fmtId = opts.layout || (MA_TEMPLATE_KNOWN[key] || {})[kind];
  const known = fmtId && fmtId !== 'omni_detailed' ? maTplKnown(fmtId, opts.asOn) : null;
  const guide = [[p.name + ' · ' + (MA_PRODUCT_LABEL[p.product] || p.product) + ' · ' + kindLabel + ' upload template']];
  const say = t => guide.push([t]);
  if(p.product === 'Insurance' && kind !== 'sip'){
    const t = maInsTplBook(true, opts.asOn);
    maInsGuide(say);
    say('');
    say('BEFORE YOU UPLOAD');
    say('1. Replace the sample policies (Sample Client One, Sample Client Two) with your own. Uploaded as they are, they would be added as two clients.');
    say('2. Choose the file in the ' + kindLabel + ' file column of the ' + (MA_PRODUCT_LABEL[p.product] || p.product) + ' · ' + p.name + ' row and press Upload All.');
    const safe = s => String(s).replace(/[^\w\- ]+/g, '').trim().replace(/\s+/g, '_');
    return {sheets: [{name: 'Client Summary', rows: t.sum, boldRows: [0], autoWidth: true}, {name: 'Fund Value', rows: t.fundRows, boldRows: [0], autoWidth: true},
      {name: 'How to fill', rows: guide, boldRows: [0]}], file: safe(p.name + ' Insurance ' + kindLabel + ' policy statement template') + '.xlsx', samples: 3, layout: 'ins_policy'};
  }
  if(fmtId === 'omni_detailed'){
    maOmniTplGuide(say, p);
    say('');
    say('BEFORE YOU UPLOAD');
    say('1. Replace the two sample sheets (Sample Client One, Sample Client Two) with your clients’ reports. Uploaded as they are, they would be added as two clients.');
    say('2. Choose the file in the ' + kindLabel + ' file column of the ' + (MA_PRODUCT_LABEL[p.product] || p.product) + ' · ' + p.name + ' row and press Upload All.');
    const safe = s => String(s).replace(/[^\w\- ]+/g, '').trim().replace(/\s+/g, '_');
    return {sheets: [{name: MA_TPL_C1.name, rows: maOmniTplRows(MA_TPL_C1, opts.asOn, 1), boldRows: [0, 8, 13], autoWidth: true},
        {name: MA_TPL_C2.name, rows: maOmniTplRows(MA_TPL_C2, opts.asOn, 2), boldRows: [0, 8, 13], autoWidth: true}, {name: 'How to fill', rows: guide, boldRows: [0]}],
      file: safe(p.name + ' ' + p.product + ' ' + kindLabel + ' Detailed Portfolio template') + '.xlsx', samples: 2, layout: fmtId};
  }
  let rows, bold, samples;
  if(known){
    rows = known.head.concat(known.data); bold = known.bold; samples = known.data.length;
    const fmt = fmtId === 'nj_folio' ? null : impFormat(fmtId);
    say('This is laid out exactly as ' + p.name + '’s own ' + (fmt ? fmt.label.replace(/^.*?—\s*/, '') : 'Folio Detail report') + ' is: the same title lines, heading rows and column names. A report downloaded from ' + p.name + ' can be uploaded as it is; this sheet shows the shape it must have.');
    if(fmt && fmt.note) say(fmt.note);
    say('');
    say('THE COLUMNS');
    if(fmt) fmt.cols.forEach(c=>{
      const to = impMapFor(fmt.id)[c.src];
      say(c.src + (c.req ? ' (required)' : '') + ' — ' + (MA_TPL_TYPE_NOTE[c.t] || 'text')
        + (to ? '' : '. Kept with the upload but not read into BOSS') + (c.review ? '. ' + c.review : ''));
    });
    else say('Investor Name, First Holder PAN, First holder DOB, Mobile No, Email, Address, City, Pin code, State and the bank columns fill in the client record. The report carries no values, so it adds no holdings.');
  } else {
    const g = kind === 'sip' ? MA_TPL_GENERIC_SIP : (MA_TPL_GENERIC[p.product] || MA_TPL_GENERIC.Other);
    const title = p.name + ' ' + (MA_PRODUCT_LABEL[p.product] || p.product) + ' ' + (kind === 'sip' ? 'SIP Report' : 'Holdings Report') + ' | As on ' + maTplDate(opts.asOn);
    rows = [[title], g.cols.map(c=>c[0])].concat(g.data); bold = [0, 1]; samples = g.data.length;
    if(MA_TEMPLATE_PDF[key]) say(MA_TEMPLATE_PDF[key]);
    say('BOSS has no report layout of ' + p.name + '’s own for this file, so this is the general ' + (kind === 'sip' ? 'SIP' : MA_PRODUCT_LABEL[p.product] || p.product)
      + ' table. Any file whose headings read like these is understood — the names below are the surest.');
    say('');
    say('THE COLUMNS');
    g.cols.forEach(c=>say(c[0] + (c[2] ? ' (required)' : '') + ' — ' + MA_TPL_TYPE_NOTE[c[1]]));
    if(kind !== 'sip' && p.product === MA_LOANS) say('A loan is shown on its own and is never added to AUM.');
  }
  say('');
  say('BEFORE YOU UPLOAD');
  say('1. Replace the sample rows (Sample Client One, Sample Client Two) with your own. Uploaded as they are, they would be added as two clients.');
  say('2. Keep the heading rows and column names as they are. Extra columns are kept with the upload but not read.');
  say('3. Keep the date line at the top ("As on", "Report Date" or "For the period … To") — it is the date the figures are true of, and the upload is filed under it. Or set Data as of on the upload page.');
  say('4. One row per ' + (kind === 'sip' ? 'SIP registration' : known && fmtId !== 'nj_folio' && impFormat(fmtId) && /AUM/.test(impFormat(fmtId).report) ? 'client account' : 'holding') + '. Clients are matched on PAN first, then name.');
  say('5. Choose the file in the ' + kindLabel + ' file column of the ' + (MA_PRODUCT_LABEL[p.product] || p.product) + ' · ' + p.name + ' row and press Upload All.');
  const safe = s => String(s).replace(/[^\w\- ]+/g, '').trim().replace(/\s+/g, '_');
  return {sheets: [{name: kindLabel + ' data', rows, boldRows: bold, autoWidth: true}, {name: 'How to fill', rows: guide, boldRows: [0]}],
    file: safe(p.name + ' ' + p.product + ' ' + kindLabel + (fmtId === 'nj_folio' ? ' Folio Detail' : '') + ' template') + '.xlsx', samples, layout: fmtId || 'generic'};
}
/* =====================================================================
   CLIENT-WISE IMPORT TEMPLATES (17-11-2026)

   The templates above are the platforms' bulk reports: one row per client,
   every client of the firm. A client's own statement is the other shape —
   one client, a row per scheme — so the Client-Wise Import has templates of
   its own, one per platform and report:

     · Finowise MF holdings: the Finowise "Current Portfolio" statement, as
       the platform issues it (the layout the firm uploads for a client);
     · Finowise MF SIP: Finowise's Active SIP report for one investor;
     · every other platform: that category's table, for one investor.

   The sample investor's PAN is one no real person holds, so a template
   uploaded unedited is never filed against the client it was opened for.
   ===================================================================== */
const MA_CLIENT_TPL_ROWS = {
  MF: [['Parag Parikh Flexi Cap Fund - Direct Growth', '1234567890', 'INF879O01027', 'Equity - Flexi Cap', 1520.35, 65.78, 100000, 82.21, 124990],
       ['HDFC Corporate Bond Fund - Direct Growth', '1234567891', 'INF179K01XQ0', 'Debt - Corporate Bond', 1650.2, 30.3, 50000, 32.45, 53549],
       ['SBI Small Cap Fund - Direct Growth', '9988776655', 'INF200K01T51', 'Equity - Small Cap', 410.5, 146.16, 60000, 172.4, 70770]],
};
function maClientTemplateBook(p, kind, opts){
  opts = opts || {};
  const key = maKey(p.product + ' ' + p.name);
  const c = MA_TPL_C1;
  const asOn = opts.asOn || maToday();
  const d = maTplDate(asOn);
  const mon = new Date(asOn + 'T00:00:00').toLocaleDateString('en-GB', {day: '2-digit', month: 'short', year: 'numeric'}).replace(/ /g, '-');
  const guide = [[p.name + ' · ' + (MA_PRODUCT_LABEL[p.product] || p.product) + ' · ' + (kind === 'sip' ? 'SIP registrations' : 'Holdings') + ' — Client-Wise Import template']];
  const say = t => guide.push([t]);
  let rows, bold, samples, layout;
  if(kind !== 'sip' && key === 'mf finowise'){
    layout = 'finowise_client_portfolio';
    const head = ['Scheme Name', 'Folio No', 'Start Date', 'Units', 'Average\nNAV', 'Inv.\nCost', 'Dividend', 'Latest\nNAV/Date', 'Current\nValue',
      'Unrealised\nGain/Loss', 'Realised\nGain/Loss', 'Scheme\nWeight(%)', 'Avg \nDays', 'Absolute\nRtn(%)', 'XIRR(%)', 'ISIN', 'Scheme Category', 'ARN'];
    const data = MA_CLIENT_TPL_ROWS.MF.map(r=>{ const gain = Math.round((r[8] - r[6]) * 100) / 100;
      return [r[0], r[1], '15-01-2025', r[4], r[5], r[6], 0, d, r[8], gain, 0, '', 300, Math.round(gain / r[6] * 10000) / 100, '', r[2], r[3], 'ARN-000000']; });
    const inv = data.reduce((n, r)=>n + r[5], 0), cur = data.reduce((n, r)=>n + r[8], 0);
    rows = [[''], [' ' + c.name.toUpperCase() + ' (' + c.pan + ')', '', '', 'Finowise Freedom LLP'], ['Address line of the investor', '', '', 'Corporate office address'],
      ['Phone: ' + c.mobile, '', '', c.email], [''], ['Current Portfolio'], ['NAME:  ' + c.name.toUpperCase() + ' (' + c.pan + ')', '', '', 'Investment Report as on ' + mon], [''],
      head].concat(data).concat([['', '', '', '', 'Grand Total:', inv, 0, '', cur, cur - inv, 0, 100]]);
    bold = [5, 6, 8]; samples = data.length;
    say('This is Finowise’s own “Current Portfolio” statement for one investor. The statement downloaded from Finowise for a client can be uploaded exactly as it comes — this sheet shows the shape it has.');
    say('');
    say('THE COLUMNS BOSS READS');
    [['Scheme Name', 'the scheme, as Finowise names it (required)'], ['Folio No', 'the folio'], ['Units', 'units held'], ['Average NAV', 'average purchase NAV'],
     ['Inv. Cost', 'invested amount, rupees (required unless Units and Latest NAV are given)'], ['Current Value', 'current value, rupees (required unless Units and Latest NAV are given)'],
     ['XIRR(%)', 'a percentage as a number'], ['ISIN', '12 characters, INF… for mutual funds'], ['Scheme Category', 'Equity / Debt / Hybrid …']].forEach(x=>say(x[0] + ' — ' + x[1]));
    say('Total, Grand Total and Goal lines are skipped; the NAME line at the top says whose statement it is (name and PAN).');
  } else if(kind !== 'sip' && key === 'mf nj'){
    /* NJ's own Scheme Wise Summary - Valuation Report for one investor —
       the layout of the sample the firm gave (changes 17-11-2026). */
    layout = 'nj_valuation';
    const head = ['Sr. No.', 'Scheme', 'Sub Type', 'Amount (₹)', 'Div.Reinv. (₹)', 'No Of Unit', 'Current Value (₹)', 'Div R (₹)', 'Div P (₹)', 'Total (₹)',
      'Annualized Return (%)', 'Abs. Return(%)', '%Holding', 'Tenure'];
    const src = [['HDFC Flexi Cap Fund - Gr', 'Flexi Cap', 100000, 515.757, 124990, 15.2, 'ST'], ['ICICI Prudential Liquid Fund - Gr', 'Liquid', 50000, 327.399, 53549, 6.8, 'LT'],
      ['SBI Small Cap Fund - Gr', 'Small Cap', 60000, 410.5, 70770, 18.1, 'Both']];
    const tot = src.reduce((n, r)=>n + r[4], 0);
    const data = src.map((r, i)=>[i + 1, r[0], r[1], r[2], 0, r[3], r[4], 0, 0, r[4], r[5], Math.round((r[4] - r[2]) / r[2] * 10000) / 100, Math.round(r[4] / tot * 10000) / 100, r[6]]);
    const inv = src.reduce((n, r)=>n + r[2], 0);
    rows = [['Scheme Wise Summary - Valuation Report As on Date : ' + d], [' '], [c.name, '', 'Your Relationship Handler'], ['Address', 'Investor address', 'Name', 'Relationship handler'],
      ['City', 'Varanasi', 'Mobile', '9000000000'], ['E-Mail', c.email, 'E-Mail', 'operations@example.com'], ['Mobile', c.mobile], [''], [''],
      head, ['Investor', '', '', c.name]].concat(data).concat([['Grand Total', '', '', inv, 0, '', tot, 0, 0, tot, 13.6, Math.round((tot - inv) / inv * 10000) / 100, 100, '']]);
    bold = [0, 9]; samples = data.length;
    say('This is NJ’s own “Scheme Wise Summary - Valuation Report” for one investor. The report downloaded from NJ for a client can be uploaded exactly as it comes.');
    say('');
    say('WHAT BOSS READS');
    say('The investor — the “Investor” line under the headings (name), and the Mobile and E-Mail in the first two columns above the table. The investor’s mobile is how BOSS checks it is their report.');
    say('The date — “As on Date” in the title.');
    [['Scheme', 'the scheme (required)'], ['Sub Type', 'the scheme’s category'], ['Amount (₹)', 'invested amount, rupees (required)'], ['No Of Unit', 'units held'],
     ['Current Value (₹)', 'current value, rupees (required)'], ['Annualized Return (%)', 'return, as a number'], ['Abs. Return(%)', 'absolute return, as a number']].forEach(x=>say(x[0] + ' — ' + x[1]));
    say('The Grand Total line and the notes below it are skipped.');
  } else if(kind !== 'sip' && p.product === 'Insurance'){
    layout = 'ins_policy';
    const t = maInsTplBook(false, asOn);
    rows = t.sum; bold = [0]; samples = 1;
    opts._extraSheets = [{name: 'Fund Value', rows: t.fundRows, boldRows: [0], autoWidth: true}];
    maInsGuide(say);
  } else if(kind !== 'sip' && key === 'mf motilal oswal'){
    layout = 'mo_all_asset';
    const inv = 1139942.8, cur = 1334894.77, gain = Math.round((cur - inv) * 100) / 100;
    rows = [[''], ['Holding--All Asset'], ['Client Equity Code/UCID/Name', 'MO10001/1234567/' + c.name], ['Partner Name', 'PARTNER01'],
      ['SB Name/Mobile No', '12345 / PARTNER01 / SUBBROKER/' + c.mobile], ['Report Generation Date', asOn], [''],
      ['Asset Class', 'Invested Value', 'Current Value', 'Unrealised Gain/Loss', 'Unrealised Gain/Loss %', '% Of Portfolio'],
      ['MF', inv, cur, gain, Math.round(gain / inv * 1000) / 10, ''], [''], ['Total', inv, cur, gain, Math.round(gain / inv * 1000) / 10, '']];
    bold = [1, 7]; samples = 1;
    say('This is Motilal Oswal’s “Holding — All Asset” report for one client — the report downloaded from Motilal Oswal can be uploaded exactly as it comes.');
    say('');
    say('WHAT BOSS READS');
    [['Client Equity Code/UCID/Name', 'the client code, UCID and the client’s name, written code/UCID/name (required)'], ['SB Name/Mobile No', 'the sub-broker and their mobile — kept with the line, not put on the client'],
     ['Report Generation Date', 'the date the figures are true of'], ['Asset Class', 'MF — the client’s mutual funds on Motilal Oswal (each other class is a line of its own)'],
     ['Invested Value', 'INVESTED'], ['Current Value', 'CURRENT VALUE'], ['Unrealised Gain/Loss and %', 'kept with the line; the gain shown is Current less Invested']].forEach(x=>say(x[0] + ' — ' + x[1]));
    say('The Total line is skipped. Each asset class comes in as the client’s total in it; uploading the client’s schemes one by one later replaces that total by itself.');
  } else if(kind !== 'sip' && /piper serica$/.test(key)){
    layout = 'piper_soa';
    const S = [['PS SAMPLE ALPHA III', 2500000, 100000, 1000, 1500], ['PS SAMPLE BETA II', 2500000, 60000, 1000, 1000], ['PS SAMPLE GAMMA I', 5500000, 40000, 1000, 2200]];
    const det = S.map((x, i)=>{ const units = Math.round(x[2] / x[3] * 100) / 100, val = Math.round(units * x[4] * 100) / 100;
      return ['AIF0001', c.name, i + 1, x[0], x[1], Math.round(x[2] / 200000 * 10000) / 10000, x[2], x[3], units, x[4], val, Math.round((val - x[2]) * 100) / 100, Math.round((x[4] - x[3]) / x[3] * 10000) / 10000]; });
    const inv = det.reduce((n, r)=>n + r[6], 0), val = Math.round(det.reduce((n, r)=>n + r[10], 0) * 100) / 100, cash = 25000;
    rows = [['Folio No', 'Investor Name', 'Fund', 'SEBI Reg. No.', 'Class of Units', 'Date of Agreement', 'Distributor Code', 'Distributor Name', 'Statement Date', 'Commitment (INR)',
        'Called-Up (INR)', 'Uncalled (INR)', 'Received (INR)', 'Not Received (INR)', 'Repaid (INR)', 'Amount Invested (INR)', 'Current Valuation (INR)', 'Unrealised Gain (INR)',
        'Change in Value (%)', 'Cash Balance incl. Liquid Fund (INR)', 'Total Value incl. Cash (INR)', 'No. of Schemes'],
      ['AIF0001', c.name, 'PIPER SERICA ANGEL FUND', 'IN/AIF1/00-00/0000', 'Class A', '22-06-2023', 'D000', 'Distributor Name', d, 250000, 250000, 0, 250000, 0, 0,
        inv, val, Math.round((val - inv) * 100) / 100, Math.round((val - inv) / inv * 10000) / 10000, cash, Math.round((val + cash) * 100) / 100, det.length]];
    bold = [0]; samples = 2;   // the fund line and its cash balance line
    opts._extraSheets = [
      {name: 'Investment Details', rows: [['Folio No', 'Investor Name', 'Sr No', 'Scheme Name', 'Capital Commitment at Time of Investment (INR)', 'Allocation at Cost (%)', 'Amount Invested (INR)',
        'Face Value (INR)', 'No. of Units', 'Current NAV (INR)', 'Current Valuation (INR)', 'Gain/Loss (INR)', 'Change in Value (%)']].concat(det).concat([[], ['TOTAL']]), boldRows: [0], autoWidth: true},
      {name: 'Transaction Summary', rows: [['Folio No', 'Investor Name', 'Sr No', 'Transaction Type', 'Amount (INR)'], ['AIF0001', c.name, 1, 'Funds Received', 250000],
        ['AIF0001', c.name, 2, 'Total Investment', -inv], ['AIF0001', c.name, 3, 'Management Fee', -(250000 - inv - cash)], ['AIF0001', c.name, 4, 'Cash Balance (Incl. Liquid Fund)', cash]], boldRows: [0], autoWidth: true},
      {name: 'Unallocated Details', rows: [['Folio No', 'Investor Name', 'Sr No', 'Transaction Type', 'Amount (INR)'], ['AIF0001', c.name, 1, 'Funds Unutilized', cash], [], ['TOTAL']], boldRows: [0], autoWidth: true}];
    say('This is Piper Serica’s statement of account for an investor’s folio — the workbook downloaded from Piper Serica can be uploaded exactly as it comes: Client Summary, Investment Details, Transaction Summary and Unallocated Details.');
    say('');
    say('WHAT BOSS READS');
    [['Folio No', 'the account number (how the client is recognised again)'], ['Investor Name', 'whose folio it is (required)'], ['Fund / Class of Units', 'the line’s name, e.g. PIPER SERICA ANGEL FUND — Class A'],
     ['Statement Date', 'the date the figures are true of'], ['Date of Agreement', 'when it started'],
     ['Amount Invested (INR)', 'INVESTED — if blank, the schemes’ Amount Invested added up'], ['Current Valuation (INR)', 'CURRENT VALUE — if blank, the schemes’ Current Valuation added up'],
     ['Cash Balance incl. Liquid Fund (INR)', 'a second line, Cash, at that amount — so the client’s total is the Total Value incl. Cash'],
     ['Commitment, Called-Up, Uncalled, Received, Repaid', 'kept with the client’s line']].forEach(x=>say(x[0] + ' — ' + x[1]));
    say('Investment Details — one row per scheme, matched by Folio No, kept with the line (not added a second time). Transaction Summary and Unallocated Details are kept with it too. TOTAL lines are skipped.');
  } else if(kind !== 'sip' && key === 'stocks motilal oswal'){
    layout = 'mo_model_portfolio';
    const dt = asOn, start = '2026-01-14';
    const st = [['HDFCBANK', 40, 937.35, 817.8], ['ICICIBANK', 20, 1437, 1585.5], ['INFY', 20, 1481.52, 1103.4]];
    const hold = st.map(x=>({s: x[0], q: x[1], bp: x[2], bv: Math.round(x[1] * x[2] * 100) / 100, mp: x[3], mv: Math.round(x[1] * x[3] * 100) / 100}));
    const buy = hold.reduce((n, x)=>n + x.bv, 0), mkt = hold.reduce((n, x)=>n + x.mv, 0), cash = 2500, wd = 100, total = 100000, net = total - wd, cur = Math.round((mkt + cash) * 100) / 100;
    const sumHead = ['Client Code', 'Client Name', 'Branch/BA Name', 'Status', 'Model Portfolio', 'As On Date', 'Investment Type', 'Investment Start Date', 'Model', 'Benchmark',
      'Total Investment Value', 'Net Investment', 'Withdrawal', 'Dividend Paid', 'Current Portfolio Value', 'Cash Remaining', 'Total Equity Buy Value', 'Total Equity Market Value',
      'Unrealised P&L', 'Realised P&L', 'Absolute Gain/Loss', 'Absolute Return %', 'No. of Holdings'];
    const sumRow = ['MO10001', c.name, 'BRANCH01', 'Active', 'RS Alpha Bluechip Model Portfolio', d, 'LUMPSUM', '14-01-2026', 'Sub', 'Nifty 200', total, net, wd, 0, cur, cash,
      buy, mkt, Math.round((mkt - buy) * 100) / 100, 0, Math.round((cur - net) * 100) / 100, Math.round((cur - net) / net * 10000) / 10000, hold.length];
    rows = [sumHead, sumRow]; bold = [0]; samples = 1;
    const holdRows = [['Client Code', 'Client Name', 'As On Date', 'Stock Name', 'Qty', 'Buy Price (₹)', 'Buy Value (₹)', 'Market Price (₹)', 'Market Value (₹)', 'Unrealised P&L (₹)', 'P&L %', 'Weight %']]
      .concat(hold.map(x=>['MO10001', c.name, d, x.s, x.q, x.bp, x.bv, x.mp, x.mv, Math.round((x.mv - x.bv) * 100) / 100, Math.round((x.mv - x.bv) / x.bv * 10000) / 10000, Math.round(x.mv / cur * 10000) / 10000]))
      .concat([[], ['TOTAL', '', '', '', '', '', buy, '', mkt, Math.round((mkt - buy) * 100) / 100]]);
    opts._extraSheets = [{name: 'Holdings', rows: holdRows, boldRows: [0], autoWidth: true}];
    say('This is Motilal Oswal’s model portfolio statement for a client — the workbook downloaded from Motilal Oswal can be uploaded exactly as it comes: the Client Summary sheet and the Holdings sheet.');
    say('');
    say('WHAT BOSS READS — Client Summary, one row per client');
    [['Client Code', 'the account number (how the client is recognised again)'], ['Client Name', 'whose portfolio it is (required)'], ['Model Portfolio', 'the strategy, e.g. RS Alpha Bluechip Model Portfolio'],
     ['As On Date', 'the date the figures are true of'], ['Investment Start Date', 'when it started'],
     ['Net Investment', 'INVESTED — what went in less what was withdrawn (if blank, Total Investment Value less Withdrawal)'],
     ['Current Portfolio Value', 'CURRENT VALUE — the stocks plus the cash remaining'],
     ['Total Investment Value, Withdrawal, Dividend Paid, Cash Remaining, Equity Buy / Market Value, P&L, Benchmark', 'kept with the client’s line']].forEach(x=>say(x[0] + ' — ' + x[1]));
    say('Holdings — one row per stock (Client Code, Stock Name, Qty, Buy Price/Value, Market Price/Value, P&L, Weight), kept with the client’s line and not added to AUM a second time. The TOTAL line is skipped.');
  } else if(kind !== 'sip' && /omni science$/.test(key)){
    layout = 'omni_detailed';
    rows = maOmniTplRows(c, asOn, 1); bold = [0, 8, 13]; samples = 1;
    maOmniTplGuide(say, p);
  } else if(kind === 'sip' && key === 'mf nj'){
    /* NJ's own SIP Valuation Report — the layout of the sample the firm gave
       (19-11-2026). Read by maNjSipReport, for SIPs only. */
    layout = 'nj_sip';
    const head = ['Sr No.', 'Investor', 'Scheme', 'Folio No', 'Start Date', 'End Date', 'Cease Date', 'Frequency', 'No Of Installments', 'SIP Installment Amount',
      'Total Invested Value', 'Bal.\n Units', 'Cur.\n NAV', 'Current Value', 'Div R.', 'Div P.', 'Total\n (Rs.)', 'Annualized\n Return (%)', 'Abs.\n Return (%)', 'Latest Installment Date'];
    const data = [[1, c.name, 'HDFC Flexi Cap Fund - Gr', '* 1234567890', '05-01-2022', '31-12-2099', '-', 'Monthly', 46, 5000, 230000, 180.5, 1650.2, 297861, 0, 0, 297861, 14.2, 29.5, d],
      [2, c.name, 'SBI Small Cap Fund - Gr', '9876543210', '10-03-2021', '10-03-2031', '10-08-2025', 'Monthly', 53, 2000, 106000, 640.1, 180.4, 115474, 0, 0, 115474, 11.8, 8.9, '10-07-2025']];
    rows = [[''], ['SIP Valuation Report'], head].concat(data).concat([['Total No of SIP : 2', '', '', '', '', '', '', '', 'Total :', 7000, 336000, '', '', 413335, 0, 0, 413335, '', '', ''],
      ['Note:'], ['1) Folio No. with * symbol indicate Destatementized Folios.']]);
    bold = [1, 2]; samples = data.length;
    say('This is NJ’s own “SIP Valuation Report”. The report downloaded from NJ can be uploaded exactly as it comes — choose SIP registrations.');
    say('');
    say('WHAT BOSS READS — SIP figures only');
    [['Investor', 'whose SIP it is (required)'], ['Scheme', 'the scheme (required)'], ['Folio No', 'the folio'], ['Start Date / End Date', 'the SIP’s dates'],
     ['Cease Date', 'a date here means the SIP has stopped: it comes in as ceased and is not counted'], ['Frequency', 'Monthly, Quarterly …'],
     ['SIP Installment Amount', 'the instalment, rupees (required)'], ['Latest Installment Date', 'its day is the SIP date']].forEach(x=>say(x[0] + ' — ' + x[1]));
    say('Total Invested Value, Current Value and the other money columns belong to the AUM report and are not read from here: AUM comes only from the Scheme Wise Valuation Report.');
    say('The Total line and the notes below it are skipped.');
  } else if(kind === 'sip' && key === 'mf finowise'){
    layout = 'finowise_sip';
    const known = maTplKnown('finowise_sip', asOn);
    const one = known.data.filter(r=>r[1] === c.pan);
    const second = one[0].slice(); second[6] = '1234567891'; second[7] = 'SBI Small Cap Fund - Direct Growth'; second[13] = 3000; second[14] = 3000; second[19] = 'INF200K01T51';
    rows = known.head.concat([one[0], second]); bold = known.bold; samples = 2;
    say('This is Finowise’s Active SIP report for one investor — every SIP of theirs, one row each. The report downloaded from Finowise can be uploaded as it comes.');
    say('');
    say('THE COLUMNS BOSS READS');
    say('Investor Name and PAN Number (whose SIPs these are), Folio, Scheme Name, Start Date, End Date, SIP Date, Frequency, SIP Amount (required), ISIN No.');
  } else {
    layout = 'generic';
    const g = kind === 'sip' ? MA_TPL_GENERIC_SIP : (MA_TPL_GENERIC[p.product] || MA_TPL_GENERIC.Other);
    const mine = g.data.filter(r=>r[1] === c.pan || r[0] === c.name);
    const data = (mine.length ? mine : g.data.slice(0, 1)).map(r=>{ const x = r.slice(); x[0] = c.name; x[1] = c.pan; if(g.cols[2] && g.cols[2][1] === 'mobile') x[2] = c.mobile; return x; });
    if(data.length < 2){ const x = data[0].slice(); const i = g.cols.findIndex(col=>col[2] && col[1] === 'text'); if(i >= 0) x[i] = String(x[i]) + ' (second)'; data.push(x); }
    rows = [[p.name + ' ' + (MA_PRODUCT_LABEL[p.product] || p.product) + ' ' + (kind === 'sip' ? 'SIP statement' : 'holdings statement') + ' — ' + c.name + ' (' + c.pan + ') | As on ' + d],
      g.cols.map(col=>col[0])].concat(data);
    bold = [0, 1]; samples = data.length;
    if(MA_TEMPLATE_PDF[key]) say(MA_TEMPLATE_PDF[key]);
    say('One investor’s ' + (kind === 'sip' ? 'SIPs' : (MA_PRODUCT_LABEL[p.product] || p.product) + ' holdings') + ' on ' + p.name + ', a row each. A statement from ' + p.name + ' whose headings read like these is understood as it is — the names below are the surest.');
    say('');
    say('THE COLUMNS');
    g.cols.forEach(col=>say(col[0] + (col[2] ? ' (required)' : '') + ' — ' + MA_TPL_TYPE_NOTE[col[1]]));
  }
  say('');
  say('BEFORE YOU UPLOAD');
  say('1. Put your client’s name and PAN where the sample says ' + c.name + ' / ' + c.pan + ' — that is how BOSS checks the statement is theirs. Left as the sample, BOSS asks which client it is rather than guessing.');
  say('2. Replace the sample rows with the client’s own, one row per ' + (kind === 'sip' ? 'SIP' : 'scheme or holding') + '. Keep the heading row and column names.');
  say('3. Upload it from the client’s Portfolio tab › Client-Wise Import, with ' + p.name + ' — ' + p.product + ' and ' + (kind === 'sip' ? 'SIP registrations' : 'Holdings') + ' chosen. You see every row before anything is saved; holdings already on file are updated, not doubled.');
  const safe = s => String(s).replace(/[^\w\- ]+/g, '').trim().replace(/\s+/g, '_');
  return {sheets: [{name: layout === 'mo_model_portfolio' || layout === 'piper_soa' || layout === 'ins_policy' ? 'Client Summary' : kind === 'sip' ? 'SIP data' : 'Holdings', rows, boldRows: bold, autoWidth: true}]
      .concat(opts._extraSheets || []).concat([{name: 'How to fill', rows: guide, boldRows: [0]}]),
    file: safe(p.name + ' ' + p.product + ' client ' + (kind === 'sip' ? 'SIP' : 'holdings') + ' template') + '.xlsx', samples, layout};
}
function maDownloadClientTemplate(pid, kind){
  const p = maPlatforms().find(x=>x.id === pid);
  if(!p){ alert('Choose the platform first.'); return; }
  const b = maClientTemplateBook(p, kind === 'sip' ? 'sip' : 'aum');
  downloadXlsx(b.sheets, b.file);
}
function maDownloadTemplate(pid, kind, layout){
  const p = maPlatforms().find(x=>x.id === pid);
  if(!p) return;
  const b = maTemplateBook(p, kind, {layout});
  downloadXlsx(b.sheets, b.file);
}
const MA_FORMATS = {'.xlsx': 'xlsx', '.xls': 'xls', '.csv': 'xlsx', '.dbf': 'xlsx', '.txt': 'xlsx', '.tsv': 'xlsx', '.pdf': 'pdf'};
/* The registrars' mailback files are large and plain (a CSV, a dBase table):
   they may be bigger than a workbook or a PDF statement. */
const MA_MAX_BYTES_PLAIN = 100 * 1024 * 1024;
const maMaxBytes = name => /\.(csv|dbf|txt|tsv)$/i.test(String(name || '')) ? MA_MAX_BYTES_PLAIN : MA_MAX_BYTES;
async function maReadFile(file, kind, password, strict){
  /* An Excel file locked with a password is opened here, with the password
     given on the upload page, and read as the workbook it is. */
  if(/\.(xlsx|xls|xlsm)$/i.test(String(file.name)) && file.size && file.size <= MA_MAX_BYTES && typeof officeEncryption === 'function'){
    const raw = await file.arrayBuffer();
    if(officeEncryption(raw)){
      if(!password) throw new Error('This Excel file is locked with a password. Enter it under File password and upload again.');
      let plain;
      try { plain = await officeDecrypt(raw, password); }
      catch(e){ throw new Error(e && e.wrongPassword ? 'The password for this Excel file is incorrect.' : 'BOSS could not open this locked Excel file: ' + ((e && e.message) || e)); }
      const opened = new File([plain], String(file.name).replace(/\.xls$/i, '.xlsx'));
      const r = await maReadFile(opened, kind, '', strict);
      r.buffer = raw;      // the file as uploaded is what is kept, and what a repeat is recognised by
      r.plainFile = opened;  // and the opened copy is what the import comparison reads again
      r.notes = ['opened with its password'].concat(r.notes || []);
      return r;
    }
  }
  const ext = (String(file.name).match(/\.[^.]+$/) || [''])[0].toLowerCase();
  const format = MA_FORMATS[ext];
  if(!format) throw new Error('only Excel (.xlsx, .xls), text (.csv, .txt), dBASE (.dbf) or PDF files can be uploaded.');
  if(!file.size) throw new Error('the file is empty.');
  if(file.size > maMaxBytes(file.name)) throw new Error('files must be ' + (maMaxBytes(file.name) / 1024 / 1024) + ' MB or smaller.');
  const buffer = await file.arrayBuffer();
  if(format === 'pdf'){
    const h = new Uint8Array(buffer.slice(0, 4));
    if(!(h[0] === 0x25 && h[1] === 0x50 && h[2] === 0x44 && h[3] === 0x46)) throw new Error('This does not look like a real .pdf file.');
  }
  /* NJ's two reports each go to their own section only (19-11-2026): the
     SIP Valuation Report is SIPs and never AUM; the Scheme Wise Valuation
     Report is AUM and never SIPs. Chosen under the other kind, nothing is
     read from it, and it says which kind it is. */
  if(format !== 'pdf'){
    const njSip = await maNjSipReport(file);
    if(njSip && typeof imGuard === 'function') imGuard('nj_sip');
    if(njSip){
      if(kind === 'sip') return {buffer, format, rows: njSip.rows, notes: njSip.notes, layout: 'nj_sip', status: njSip.rows.length ? 'Processed' : 'Nothing found'};
      return {buffer, format, rows: [], layout: 'nj_sip', wrongKind: 'sip', status: 'Nothing found',
        notes: ['This is NJ’s SIP Valuation Report — SIPs only. Upload it as SIP; nothing from it goes into AUM.']};
    }
    if(kind === 'sip' && await maNjValuation(file)) return {buffer, format, rows: [], layout: 'nj_valuation', wrongKind: 'aum', status: 'Nothing found',
      notes: ['This is NJ’s Scheme Wise Valuation (AUM) report — it carries no SIPs. Upload it as AUM; nothing from it goes into SIP.']};
  }
  let rows = [], notes = [], status;
  /* A statement whose layout is known is read that way (MaStatements). */
  if(format === 'pdf' && !strict){
    let st = null;
    try { st = await MaStatements.read(buffer.slice(0), password); }
    catch(e){
      if(e && e.name === 'PasswordException')
        throw new Error(password ? 'The PDF password is incorrect.' : 'This PDF is password protected. Enter the PDF password and upload again.');
      st = null;
    }
    if(st && typeof imGuard === 'function') imGuard(st.id);
    if(st) return {buffer, format, rows: st.rows, notes: st.notes, layout: st.id, status: st.rows.length ? 'Processed' : 'Nothing found'};
  }
  if(format !== 'pdf' && !strict){
    const known = await maKnownLayout(file, kind);
    if(known) return {buffer, format, rows: known.rows, notes: known.notes, layout: known.fmt.id, detailsOnly: !!known.detailsOnly, summary: known.summary || null,
      refused: !!known.refused, kind: known.kind || kind,
      status: known.detailsOnly ? MA_DETAILS_ONLY : known.rows.length ? 'Processed' : 'Nothing found'};
  }
  if(typeof imGuard === 'function') imGuard('generic');
  try {
    const out = await MaExtract.extract(file, buffer.slice(0), format, password, kind, strict);
    rows = out.holdings; notes = out.notes;
    status = rows.length ? 'Processed' : 'Nothing found';
    if(!rows.length) notes.push(kind === 'sip' ? 'No SIP table was recognised in this file' : 'No holdings table was recognised in this file');
  } catch(e){
    if(e && e.name === 'PasswordException')
      throw new Error(password ? 'The PDF password is incorrect.' : 'This PDF is password protected. Enter the PDF password and upload again.');
    status = 'Unreadable';
    notes = ['Could not read file: ' + String((e && e.message) || e).slice(0, 200)];
  }
  return {buffer, format, rows, notes, status};
}
async function maUploadAll(){
  if(MA.busy) return;
  const clientName = maTidy(MA.clientName);
  if(MA.uploadType === 'client' && !clientName){ alert('Enter the client name first.'); return; }
  const client = MA.uploadType === 'client' ? maClientFromName(clientName) : null;
  const plats = maPlatforms();
  const jobs = Object.keys(MA.picked).filter(k=>MA.picked[k]).map(k=>{
    const [pid, kind] = k.split(':');
    return {key: k, kind, file: MA.picked[k], platform: plats.find(p=>p.id === pid)};
  }).filter(j=>j.platform).sort((a, b)=>plats.indexOf(a.platform) - plats.indexOf(b.platform) || a.kind.localeCompare(b.kind));
  if(!jobs.length) return;
  /* A portfolio statement often carries a SIP summary too: it is read from
     the AUM file when no SIP file was chosen for that platform. */
  jobs.slice().forEach(j=>{
    if(j.kind === 'aum' && !jobs.some(x=>x.kind === 'sip' && x.platform === j.platform))
      jobs.splice(jobs.indexOf(j) + 1, 0, Object.assign({}, j, {key: j.platform.id + ':sip:auto', kind: 'sip', auto: true}));
  });
  const {results, batchId} = await maRunJobs(jobs, {uploadType: MA.uploadType, clientName, client});
  results.filter(r=>r.ok || r.skipped || r.details || r.refused).forEach(r=>{ delete MA.picked[r.job.key]; });
  MA.msg = '';
  MA.result = {results, batchId, uploadType: MA.uploadType, clientName, clientId: client ? client.id : ''};
  render();
  maShowResults();
}
/* The files of one upload, each read (or already read: job.pre), its
   clients applied and its rows saved — for the matrix's Upload All and for
   the CAMS / KFintech drop alike. */
async function maRunJobs(jobs, ctx){
  const uploadType = ctx.uploadType, clientName = ctx.clientName || '', client = ctx.client || null;
  const password = ctx.password !== undefined ? ctx.password : ((document.getElementById('maPdfPassword') || {}).value || '');
  /* ctx.opts: the background registrar import's own choices (rta-mail.js); ctx.quiet: the page is not redrawn under the person */
  const opt = Object.assign({create: MA.createClients, overwrite: MA.overwrite, rm: MA.rm}, ctx.opts || {});
  MA.busy = true; if(!ctx.quiet) render();
  const batchId = 'MAB-' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
  const results = [];
  try {
    for(let i = 0; i < jobs.length; i++){
      const job = jobs[i];
      MA.msg = 'Uploading ' + (i + 1) + ' of ' + jobs.length + ': ' + job.platform.name + ' ' + job.platform.product + ' ' + MA_KIND_LABEL[job.kind] + '…';
      const m = document.getElementById('maUploadMsg'); if(m) m.textContent = MA.msg;
      try {
        if(job.auto && results.some(x=>x.job && x.job.platform === job.platform && x.rta)) continue;   // an RTA file is one report, not a statement with a SIP table
        /* An import template of this platform reads the file first (import-templates.js). */
        window._maReadHint = {platform: job.platform.name, product: job.platform.product, mode: uploadType};
        let r;
        try { r = job.pre || await maReadFile(job.file, job.kind, password, !!job.auto); } finally { window._maReadHint = null; }
        /* A registrar's file says what it is: a SIP report chosen under AUM
           (or the other way round) is filed as what it is, and said so. */
        const isRta = /^rta_/.test(r.layout || '');
        if(isRta && r.kind && r.kind !== job.kind && !job.auto){
          r.notes.push('chosen as the ' + MA_KIND_LABEL[job.kind] + ' file, but it is a ' + MA_KIND_LABEL[r.kind] + ' report, so it is filed as ' + MA_KIND_LABEL[r.kind]);
          job.kind = r.kind;
        }
        /* Holdings the file did not name take the platform and category. */
        const unnamed = r.rows.filter(h=>h.security_name === MA_UNNAMED_HOLDING);
        if(unnamed.length){
          const as = job.platform.name + ' ' + (job.platform.product === 'MF' ? 'Mutual Funds' : job.platform.product);
          unnamed.forEach(h=>{ h.security_name = as; });
          r.notes.push(unnamed.length + ' row' + (unnamed.length === 1 ? '' : 's') + ' had no scheme or strategy name, so '
            + (unnamed.length === 1 ? 'it is' : 'they are') + ' filed as \u201c' + as + '\u201d \u2014 fill the name in and upload again to show it');
        }
        const noCost = r.rows.filter(h=>h.level !== 'details' && h.current_value !== null && h.current_value !== undefined
          && (h.invested === null || h.invested === undefined));
        if(job.kind === 'aum' && noCost.length && noCost.length === r.rows.length)
          r.notes.push('no Invested Amount is given, so no gain can be worked out for these holdings');
        if(job.auto && !r.rows.length){ continue; }
        /* Every file is compared with what BOSS ends up holding (import-compare.js). */
        const cjob = {file: r.plainFile || job.file, kind: job.kind, platform: job.platform.name, product: job.platform.product,
          uploadType: uploadType, clientName, batchId};
        if(r.refused || r.layout === 'nj_group' || r.layout === 'branch_summary' || /_brokerage$/.test(r.layout || '')){
          const refusal = {job, refused: true, rta: isRta, error: r.notes.join('; ')};
          if(typeof icRecord === 'function' && !job.merged) refusal.compare = await icRecord(cjob, r, null, 'refused', refusal.error);
          results.push(refusal); continue;
        }
        /* The client record first: details filled in, new clients added,
           so every row lands on a BOSS client before it is saved. */
        const cl = await maApplyClients(r.rows, {clientId: client ? client.id : '', clientName: uploadType === 'client' ? clientName : '',
          create: opt.create, overwrite: opt.overwrite, rm: opt.rm, via: opt.via || '', platform: job.platform.name, file: job.file.name});
        if(cl.created.length) r.notes.push(cl.created.length + ' new client' + (cl.created.length === 1 ? '' : 's') + ' added to BOSS');
        const nAssigned = Object.values(cl.assigned).reduce((n, l)=>n + l.length, 0);
        if(nAssigned){ r.notes.push(nAssigned + ' client' + (nAssigned === 1 ? '' : 's') + ' given an RM'); await maTellRms(cl.assigned, job.platform.name + ' upload'); }
        if(cl.updated) r.notes.push(cl.updated + ' client record' + (cl.updated === 1 ? '' : 's') + ' updated');
        if(r.detailsOnly){ results.push({job, details: true, rta: isRta, clients: cl, rowsCount: r.rows.length, note: r.notes[0] || ''}); continue; }
        const created = await maCreateUpload({uploadType: uploadType, clientName, clientId: client ? client.id : '',
          platform: job.platform.name, product: job.platform.product, kind: job.kind, batchId, snapshotDate: MA.snapDate || null,
          file: job.file.name, fileType: job.file.type || '', format: r.format, size: job.file.size, sha256: await maSha256(r.buffer),
          status: r.status, notes: r.notes.join('; '), rows: r.rows, buffer: r.buffer});
        const compare = typeof icRecord === 'function' && !job.merged ? await icRecord(cjob, r, created.skipped ? null : created, created.skipped ? 'skipped' : 'ok', created.skipped ? created.message : '') : null;
        if(created.skipped) results.push({job, skipped: true, unchanged: created.unchanged, error: created.message, clients: cl, compare, rta: isRta});
        else results.push({job, ok: true, created, clients: cl, compare, rta: isRta});
      } catch(e){
        const failed = {job, error: (e && e.message) || String(e)};
        if(typeof icRecord === 'function') failed.compare = await icRecord({file: job.file, kind: job.kind, platform: job.platform.name, product: job.platform.product,
          uploadType: uploadType, clientName, batchId}, null, null, 'failed', failed.error);
        results.push(failed);
      }
    }
    const saved = results.filter(r=>r.ok);
    if(!saved.length && results.some(r=>r.rta)){ maInvalidate(); await maSyncCrm({}); }
    if(saved.length){
      await logAudit('Import', batchId, 'Multi-asset files uploaded', saved.map(r=>({field: r.job.platform.name + ' · ' + r.job.platform.product
        + ' · ' + MA_KIND_LABEL[r.job.kind], oldValue: '', newValue: r.job.file.name + ' (v' + r.created.version + ', ' + r.created.rowsCount + ' rows)'})));
      DB.importHistory.push({id: uid('IMH'), module: 'Platform files · ' + (uploadType === 'client' ? 'Client Wise' : 'Platform Wise'),
        file: saved.map(r=>r.job.file.name).filter((v, i, a)=>a.indexOf(v) === i).join(', '),
        total: saved.reduce((n, r)=>n + r.created.rowsCount, 0), imported: saved.reduce((n, r)=>n + r.created.rowsCount, 0),
        skipped: 0, date: new Date().toISOString(), by: currentUser, batchId});
      await save('importHistory');
      const snap = saved.map(r=>r.created.snapshotDate).sort().pop();
      await maSyncCrm({asOn: snap, batchId, uploadIds: saved.map(r=>r.created && r.created.upload && r.created.upload.id).filter(Boolean)});
    }
  } finally {
    MA.busy = false;
  }
  return {results, batchId};
}
/* CAMS AND KFINTECH — THE REGISTRARS' OWN FILES (05-12-2026).

   The two registrars send their mailback reports in their own layouts, and
   the headings give each away: CAMS writes snake_case (amc_code, folio_no,
   inv_name, clos_bal, auto_amoun), KFintech writes words (Product Code,
   Folio Number, Investor Name, Balance Units). What a file is comes from
   the columns only that kind carries:

     AUM          a balance — units held and / or their value (CAMS WBR9 with
                  clos_bal / rupee_bal, a KFintech AUM or valuation report)
     SIP          an instalment amount, a frequency and a start date (CAMS
                  WBR49, KFintech SIP registrations)
     client       a folio master with no balances (WBR9 / MFSD211) or a
     details      transaction file (WBR2 / MFSD201): who each investor is —
                  PAN, mobile, email, date of birth, address — and nothing
                  more, so it fills in the client records and adds no holdings
     brokerage    paid to the firm, not held by the client: not read here.

   Each file is read on its own; many can be dropped at once, and files of
   the same registrar and kind are put together into one upload, so a
   registrar's AUM sent in several pieces is one AUM, not the last piece. */
const MA_RTA = {CAMS: 'CAMS', KFIN: 'KFintech'};
const MA_RTA_HEADS = {
  folio: ['foliono', 'foliochk', 'folio', 'folionumber', 'accountnumber', 'accountno', 'tdacno', 'acno'],
  name: ['invname', 'investorname', 'investor', 'nameoftheinvestor', 'applicantname', 'firstholdername', 'clientname', 'name'],
  pan: ['panno', 'pan', 'pannumber', 'pan1', 'invpan', 'itpanno', 'firstholderpan', 'panofinvestor'],
  email: ['email', 'emailid', 'invemail', 'emailaddress'],
  mobile: ['mobileno', 'mobilenumber', 'mobile', 'mobno'],
  dob: ['invdob', 'dateofbirth', 'dob'],
  street: ['address1', 'add1', 'address'], street2: ['address2', 'add2'], street3: ['address3', 'add3'],
  city: ['city'], zip: ['pincode', 'pin'], state: ['state'], country: ['country'],
  /* CAMS phone_res / phone_off, KFintech Phone Residence / Office (07-12-2026): read as the mobile
     only when the file has no mobile column and the number is an Indian mobile. */
  phone: ['phoneres', 'resphone', 'phoneresidence', 'phoneoff', 'offphone', 'phoneoffice', 'phone'],
  scheme: ['schname', 'schemename', 'scheme', 'funddescription', 'funddesc', 'schemedescription', 'schemedesc', 'schdesc'],
  isin: ['isin', 'schemeisin', 'isinno'],
  units: ['closbal', 'balanceunits', 'balance', 'unitbalance', 'closingunits', 'closingbalance', 'balunits', 'unitsheld'],
  value: ['rupeebal', 'currentvalue', 'marketvalue', 'valuation', 'balancevalue', 'closingvalue', 'aum', 'aumvalue', 'value', 'currentvaluers', 'valueinrs'],
  nav: ['nav', 'navrs', 'closingnav', 'latestnav'],
  cost: ['costvalue', 'invested', 'investedamount', 'purchasecost', 'costofinvestment', 'totalcost'],
  asof: ['repdate', 'reportdate', 'navdate', 'asondate', 'valuationdate'],
  amount: ['autoamoun', 'autoamount', 'sipamount', 'installmentamount', 'instalmentamount', 'siptxnamount', 'amount'],
  freq: ['periodicit', 'periodicity', 'frequency', 'sipfrequency', 'freq'],
  start: ['fromdate', 'startdate', 'sipstartdate'],
  end: ['todate', 'enddate', 'sipenddate'],
  cease: ['ceasedate', 'terminatedate', 'terminationdate', 'canceldate', 'cancellationdate', 'stopdate'],
  status: ['sipstatus', 'status'],
  day: ['periodday', 'sipday', 'sipdate'],
  trtype: ['trtype'],
};
const MA_RTA_CAMS = ['amccode', 'foliono', 'foliochk', 'invname', 'traddate', 'trxnno', 'trxntype', 'prodcode', 'brkageamt', 'procdate', 'schname',
  'closbal', 'rupeebal', 'panno', 'mobileno', 'usrtrxno', 'purprice', 'brokcode', 'repdate', 'autoamoun', 'autotrno', 'periodicit', 'invdob', 'plotamount'];
const MA_RTA_KFIN = ['productcode', 'fund', 'funddescription', 'folionumber', 'accountnumber', 'investorname', 'transactiondate', 'transactionnumber',
  'transactionhead', 'processdate', 'brokerageinrs', 'averageassets', 'pannumber', 'mobilenumber', 'address1', 'pan1', 'invpan', 'balanceunits',
  'tdacno', 'tdtrdt', 'tdfund', 'tdtrno', 'funddesc', 'schpln', 'agentcode', 'subbrokercode', 'ihno', 'sipregdate', 'dateofbirth',
  /* KFintech's MFSD230 SIP registrations and MFSD203 AUM (05-12-2026) */
  'acno', 'schdesc', 'trtype', 'paidinst', 'pendinst', 'instalno', 'ecsno', 'ecsbankname', 'ecsacno', 'regdate', 'add1', 'offphone', 'resphone',
  'chqtype', 'subbroker', 'stpinscheme', 'pledged', 'holdmode', 'poutcode', 'investorid', 'pldgbank', 'schemeisin'];
const MA_RTA_TXN = ['trxnno', 'transactionnumber', 'tdtrno', 'usrtrxno'];
const MA_RTA_BROKERAGE = ['brkageamt', 'brkagetype', 'avgassets', 'brokerageinrs', 'brokerageamount', 'brokeragehead', 'averageassets', 'grossbrokerage', 'trailamount'];
function maRtaFind(rows){
  for(let i = 0; i < Math.min(rows.length, 25); i++){
    const H = (rows[i] || []).map(maLooseHead);
    if(MA_RTA_HEADS.folio.some(a=>H.includes(a)) && H.filter(Boolean).length >= 4) return i;
  }
  return -1;
}
/* A folio that went through Excel can come back as 4.77508E+11 — the
   digits are gone, and two investors' folios read the same. Such a folio
   is not kept: the line is matched by investor and scheme instead. */
function maRtaFolio(v){ return /^\d+(\.\d+)?e\+?\d+$/i.test(String(v || '').trim()) ? '' : v; }
/* Which registrar, and which kind, from the heading row alone. */
function maRtaDetect(H, fileName){
  const has = list => list.some(k=>H.includes(k));
  const cams = MA_RTA_CAMS.filter(k=>H.includes(k)).length, kfin = MA_RTA_KFIN.filter(k=>H.includes(k)).length;
  const name = String(fileName || '');
  const byName = /\b(cams|wbr\s*\d+)\b/i.test(name) ? 'CAMS' : /\b(kfin|kfintech|karvy|mfsd\s*\d*)\b/i.test(name) ? 'KFIN' : '';
  const source = cams >= 3 && cams > kfin ? 'CAMS' : kfin >= 3 && kfin > cams ? 'KFIN' : byName && Math.max(cams, kfin) >= 2 ? byName : '';
  const amountCols = MA_RTA_HEADS.amount.filter(a=>a !== 'amount');
  let kind = '';
  if(has(MA_RTA_BROKERAGE)) kind = 'brokerage';
  else if(has(MA_RTA_TXN)) kind = 'txn';
  else if((has(amountCols) || H.includes('amount')) && has(MA_RTA_HEADS.freq) && has(MA_RTA_HEADS.start)) kind = 'sip';
  else if(has(MA_RTA_HEADS.units) || has(MA_RTA_HEADS.value.filter(v=>v !== 'value' && v !== 'aum'))) kind = 'aum';
  else if(has(MA_RTA_HEADS.pan) || has(MA_RTA_HEADS.email) || has(MA_RTA_HEADS.mobile)) kind = 'master';
  return {source, kind, cams, kfin};
}
async function maRtaReport(file){
  if(typeof workbookSheets !== 'function') return null;
  let book; try { book = await workbookSheets(file); } catch(e){ return null; }
  const P = MaExtract;
  for(const sh of (book.sheets || [])){
    const rows = (sh.rows || []).map(r=>Array.from(r || [], v=>v === undefined || v === null ? '' : String(v).replace(/\s+/g, ' ').trim()));
    const hi = maRtaFind(rows);
    if(hi < 0) continue;
    const H = rows[hi].map(maLooseHead);
    const d = maRtaDetect(H, file.name);
    if(!d.source || !d.kind) continue;
    const rta = MA_RTA[d.source];
    const C = {};
    Object.keys(MA_RTA_HEADS).forEach(k=>{ C[k] = -1; for(const a of MA_RTA_HEADS[k]){ const i = H.indexOf(a); if(i >= 0){ C[k] = i; break; } } });
    const cell = (r, k) => { const v = C[k] >= 0 ? String(r[C[k]] == null ? '' : r[C[k]]).trim() : ''; return v === '-' ? '' : v; };
    const num = (r, k) => { const v = cell(r, k); return v === '' ? null : P.parseNumber(v); };
    const date = (r, k) => { const v = cell(r, k); return v ? P.parseDate(v) : null; };
    const data = rows.slice(hi + 1).filter(r=>r.some(c=>c !== '') && !/^(grand\s*)?total\b/i.test(r[0] || ''));
    const who = r => {
      const pan = String(cell(r, 'pan')).replace(/\s+/g, '').toUpperCase();
      const cd = {};
      const mob = cell(r, 'mobile').replace(/\D/g, '').slice(-10); if(mob.length === 10) cd.mobile = mob;
      if(!cd.mobile) for(const a of MA_RTA_HEADS.phone){
        const i = H.indexOf(a); if(i < 0) continue;
        const ph = String(r[i] == null ? '' : r[i]).replace(/\D/g, '').replace(/^(91|0)(?=[6-9]\d{9}$)/, '');
        if(/^[6-9]\d{9}$/.test(ph)){ cd.mobile = ph; break; }
      }
      const em = cell(r, 'email').toLowerCase(); if(/@/.test(em)) cd.email = em;
      const dob = date(r, 'dob'); if(dob) cd.dob = dob;
      const street = [cell(r, 'street'), cell(r, 'street2'), cell(r, 'street3')].filter(Boolean).join(', ');
      if(street) cd.mailingStreet = street;
      if(cell(r, 'country')) cd.mailingCountry = cell(r, 'country');
      if(cell(r, 'city')) cd.mailingCity = cell(r, 'city');
      if(cell(r, 'zip')) cd.mailingZip = cell(r, 'zip');
      if(cell(r, 'state')) cd.mailingState = cell(r, 'state');
      if(MA_PAN.test(pan)) cd.pan = pan;
      const name = cell(r, 'name');
      return {client_name: name ? (typeof impNormName === 'function' ? impNormName(name) : name) : null, pan: cd.pan || null, cd};
    };
    const label = rta + ' — ' + {aum: 'AUM report', sip: 'SIP registrations', master: 'Folio Master', txn: 'Transaction file', brokerage: 'Brokerage statement'}[d.kind];
    const fmt = {id: (d.source === 'CAMS' ? 'cams_' : 'kfin_') + d.kind, label};
    if(d.kind === 'brokerage')
      return {source: d.source, rta, kind: 'brokerage', fmt, rows: [], failed: 0, refuse: true,
        notes: ['This is ' + rta + '’s brokerage statement — what the firm is paid, not what clients hold. It is not added here; it goes in Payouts › Data Import']};
    if(d.kind === 'sip'){
      const out = []; let skipped = 0;
      data.forEach(r=>{
        const scheme = cell(r, 'scheme'), folio = maRtaFolio(cell(r, 'folio'));
        if(!scheme && !folio) return;
        /* KFintech's SIP file lists STPs and SWPs beside the SIPs. */
        if(/^(stp|swp)/i.test(cell(r, 'trtype'))){ skipped++; return; }
        const ceased = date(r, 'cease');
        const rec = Object.assign(who(r), {security_name: scheme || null, identifier: folio || null, isin: cell(r, 'isin') || null,
          sip_amount: num(r, 'amount'), frequency: cell(r, 'freq') || 'Monthly', sip_day: cell(r, 'day') || null,
          start_date: date(r, 'start'), end_date: ceased || date(r, 'end'), status: ceased ? 'Ceased' : cell(r, 'status'), as_of: date(r, 'asof')});
        P.completeSip(rec);
        out.push(rec);
      });
      const live = out.filter(x=>x.live);
      return {source: d.source, rta, kind: 'sip', fmt, rows: out, failed: 0,
        notes: ['Read as the ' + label + ': ' + out.length + ' SIP' + (out.length === 1 ? '' : 's') + ', ' + live.length + ' live ('
          + money(live.reduce((n, x)=>n + (x.monthly_amount || 0), 0)) + ' a month)'
          + (skipped ? '; ' + skipped + ' STP / SWP line' + (skipped === 1 ? '' : 's') + ' left out' : '')]};
    }
    const details = () => {
      const seen = new Map();
      data.forEach(r=>{
        const w = who(r);
        if(!w.client_name) return;
        const k = w.pan || maKey(w.client_name);
        const was = seen.get(k);
        if(was) Object.keys(w.cd).forEach(f=>{ if(!was.cd[f]) was.cd[f] = w.cd[f]; });
        else seen.set(k, Object.assign(w, {level: 'details'}));
      });
      return Array.from(seen.values());
    };
    if(d.kind === 'aum'){
      const out = [];
      data.forEach(r=>{
        const scheme = cell(r, 'scheme'), folio = maRtaFolio(cell(r, 'folio'));
        if(!scheme && !folio) return;
        const units = num(r, 'units'), nav = num(r, 'nav');
        let value = num(r, 'value');
        if(value === null && units !== null && nav !== null) value = Math.round(units * nav * 100) / 100;
        if(value === null && units === null) return;
        const rec = Object.assign(who(r), {security_name: scheme || null, identifier: folio || null, isin: cell(r, 'isin') || null,
          quantity: units, current_price: nav, current_value: value, invested: num(r, 'cost'), as_of: date(r, 'asof'),
          asset_class: P.inferAssetClass(scheme, cell(r, 'isin') || null, null, null)});
        if(rec.invested !== null && rec.current_value !== null) rec.gain_loss = Math.round((rec.current_value - rec.invested) * 100) / 100;
        out.push(rec);
      });
      if(out.length){
        const total = out.reduce((n, h)=>n + (h.current_value || 0), 0);
        return {source: d.source, rta, kind: 'aum', fmt, rows: out, failed: 0,
          notes: ['Read as the ' + label + ': ' + out.length + ' folio-scheme line' + (out.length === 1 ? '' : 's') + ' of '
            + new Set(out.map(h=>h.pan || maKey(h.client_name || ''))).size + ' investors, ' + money(total)]};
      }
      /* A folio master whose balance columns are empty is a folio master. */
      d.kind = 'master'; fmt.id = (d.source === 'CAMS' ? 'cams_' : 'kfin_') + 'master'; fmt.label = rta + ' — Folio Master';
    }
    const people = details();
    return {source: d.source, rta, kind: 'details', fmt, rows: people, failed: 0, detailsOnly: true,
      notes: ['Read as the ' + fmt.label + ': ' + people.length + ' investor' + (people.length === 1 ? '' : 's') + '. It carries no balances, so it fills in the '
        + 'client records (PAN, mobile, email, date of birth, address) and adds no holdings']};
  }
  return null;
}
/* The CAMS or KFintech platform on the upload list, added under Mutual
   Funds if the firm's saved list predates it. */
function maRtaPlatform(rta){
  const all = maPlatforms();
  return all.find(p=>p.product === 'MF' && maKey(p.name) === maKey(rta)) || null;
}
/* A registrar's mailback often comes zipped, and locked with a password
   (ZipCrypto — the password the registrar sets on the mail). Each file in
   the zip is taken out and read as if it had been dropped by itself; the
   password is the one under File password, used here and never sent. */
const MA_CRC = (()=>{ const t = new Uint32Array(256); for(let n = 0; n < 256; n++){ let c = n; for(let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
function maZipDecrypt(data, password){
  let k0 = 0x12345678, k1 = 0x23456789, k2 = 0x34567890;
  const crc = (c, b) => (MA_CRC[(c ^ b) & 0xff] ^ (c >>> 8)) >>> 0;
  const upd = b => { k0 = crc(k0, b); k1 = (k1 + (k0 & 0xff)) >>> 0; k1 = (Math.imul(k1, 134775813) + 1) >>> 0; k2 = crc(k2, k1 >>> 24); };
  for(const ch of new TextEncoder().encode(password)) upd(ch);
  const out = new Uint8Array(data.length);
  for(let i = 0; i < data.length; i++){ const t = (k2 | 2) & 0xffff; const c = data[i] ^ (((t * (t ^ 1)) >>> 8) & 0xff); upd(c); out[i] = c; }
  return out;
}
async function maUnzip(file, password){
  const buf = await file.arrayBuffer(), u8 = new Uint8Array(buf), dv = new DataView(buf);
  let eocd = -1;
  for(let i = u8.length - 22; i >= 0 && i >= u8.length - 66000; i--) if(dv.getUint32(i, true) === 0x06054b50){ eocd = i; break; }
  if(eocd < 0) throw new Error('this .zip cannot be opened (no zip directory in it)');
  const count = dv.getUint16(eocd + 10, true);
  let at = dv.getUint32(eocd + 16, true);
  const out = [];
  for(let n = 0; n < count && dv.getUint32(at, true) === 0x02014b50; n++){
    const flags = dv.getUint16(at + 8, true), method = dv.getUint16(at + 10, true), time = dv.getUint16(at + 12, true), crc = dv.getUint32(at + 16, true);
    const csize = dv.getUint32(at + 20, true), nlen = dv.getUint16(at + 28, true), elen = dv.getUint16(at + 30, true), clen = dv.getUint16(at + 32, true);
    const lho = dv.getUint32(at + 42, true);
    const name = new TextDecoder().decode(u8.subarray(at + 46, at + 46 + nlen));
    at += 46 + nlen + elen + clen;
    if(/\/$/.test(name) || /(^|\/)(__MACOSX|\.)/.test(name)) continue;
    const from = lho + 30 + dv.getUint16(lho + 26, true) + dv.getUint16(lho + 28, true);
    let data = u8.subarray(from, from + csize);
    if(method === 99) throw new Error(name + ' is locked with AES, which BOSS cannot open — unzip it on the computer and drop the files');
    if(flags & 1){
      if(!password) throw new Error('this .zip is locked with a password — enter it under File password and drop it again');
      const plain = maZipDecrypt(data, password);
      if(plain[11] !== ((flags & 8) ? (time >>> 8) & 0xff : crc >>> 24)) throw new Error('the password for this .zip is incorrect');
      data = plain.subarray(12);
    }
    let bytes;
    if(method === 0) bytes = data;
    else if(method === 8) bytes = new Uint8Array(await new Response(new Blob([data]).stream().pipeThrough(new DecompressionStream('deflate-raw'))).arrayBuffer());
    else throw new Error(name + ' uses a compression BOSS cannot read');
    out.push(new File([bytes], name.split('/').pop()));
  }
  return out;
}
async function maUploadRta(list){
  const files = Array.from(list || []);
  if(!files.length || MA.busy) return;
  const results = await maImportRtaFiles(files, {password: (document.getElementById('maPdfPassword') || {}).value || ''});
  MA.msg = '';
  MA.result = {results: results.results, batchId: results.batchId, uploadType: 'platform', clientName: '', clientId: '', rta: true};
  render();
  maShowResults();
}
/* The CAMS and KFintech files, read, grouped and imported: by hand from the card above, or by the registrar
   mail import in the background (rta-mail.js) with its own options and without redrawing the page. */
async function maImportRtaFiles(list, o){
  o = o || {};
  const files = Array.from(list || []);
  const password = o.password || '';
  const quiet = !!o.quiet;
  /* Zips opened first: their files are read like any other. */
  const opened = [], zipErrs = [];
  for(const f of files){
    if(!/\.zip$/i.test(f.name)){ opened.push(f); continue; }
    try { const inner = await maUnzip(f, password); if(!inner.length) zipErrs.push({file: f, why: 'the .zip is empty'}); inner.forEach(x=>opened.push(x)); }
    catch(e){ zipErrs.push({file: f, why: (e && e.message) || String(e)}); }
  }
  files.length = 0; opened.forEach(x=>files.push(x));
  MA.busy = true; MA.msg = 'Reading ' + files.length + ' file' + (files.length === 1 ? '' : 's') + '…'; if(!quiet) render();
  const groups = new Map(), loose = zipErrs.slice();
  try {
    for(const f of files){
      let r = null, why = '';
      try { r = await maRtaReport(f); } catch(e){ why = (e && e.message) || String(e); }
      if(!r){ loose.push({file: f, why: why || 'not recognised as a CAMS or KFintech report (no folio column, or headings of neither registrar)'}); continue; }
      const platform = maRtaPlatform(r.rta);
      if(!platform){ loose.push({file: f, why: r.rta + ' is switched off in Setup › Import templates'}); continue; }
      if(r.refuse){ loose.push({file: f, refused: true, platform, why: r.notes[0]}); continue; }
      const kind = r.kind === 'sip' ? 'sip' : 'aum', key = platform.id + ':' + (r.kind === 'details' ? 'details' : kind);
      if(!groups.has(key)) groups.set(key, {key, kind, platform, files: [], reads: []});
      groups.get(key).files.push(f); groups.get(key).reads.push(r);
    }
  } finally { MA.busy = false; }
  const jobs = [];
  for(const g of groups.values()){
    const one = g.files.length === 1;
    const file = one ? g.files[0] : new File(g.files, g.files.map(f=>f.name).join(' + '), {type: g.files[0].type});
    const notes = one ? g.reads[0].notes.slice() : g.reads.map((r, i)=>g.files[i].name + ': ' + r.notes[0]);
    const rows = [].concat(...g.reads.map(r=>r.rows));
    const detailsOnly = g.reads[0].detailsOnly;
    jobs.push({key: g.key, kind: g.kind, platform: g.platform, file, merged: !one, pre: {buffer: await file.arrayBuffer(), format: 'xlsx', rows, notes,
      layout: g.reads[0].fmt.id, detailsOnly, status: detailsOnly ? MA_DETAILS_ONLY : rows.length ? 'Processed' : 'Nothing found'}});
  }
  /* Masters first, so the AUM and SIPs land on clients they filled in. */
  jobs.sort((a, b)=>(a.pre.detailsOnly ? 0 : 1) - (b.pre.detailsOnly ? 0 : 1) || a.platform.name.localeCompare(b.platform.name) || a.kind.localeCompare(b.kind));
  const ctx = {uploadType: 'platform', clientName: '', client: null, password, quiet, opts: o.opts};
  const results = jobs.length ? await maRunJobs(jobs, ctx) : {results: [], batchId: ''};
  loose.forEach(x=>results.results.push({job: {file: x.file, kind: 'aum', platform: x.platform || {name: '—', product: ''}}, refused: !!x.refused, error: x.why}));
  if(quiet) MA.msg = '';
  return results;
}
function maRtaCardHtml(){
  return `<div class="card" id="maRtaCard">
    <div class="section-title" style="margin-top:0">⚡ CAMS &amp; KFintech files — many at once</div>
    <div class="ma-rta-drop" id="maRtaDrop" onclick="if(!MA.busy) document.getElementById('maRtaFiles').click()"
      ondragover="event.preventDefault(); this.classList.add('drag')" ondragleave="this.classList.remove('drag')"
      ondrop="event.preventDefault(); this.classList.remove('drag'); maUploadRta(event.dataTransfer.files)">
      <div style="font-size:24px">${MA.busy ? '⏳' : '⬆'}</div>
      <b>${MA.busy ? esc(MA.msg || 'Uploading…') : 'Drop CAMS and KFintech files here, or click to choose — as many as you like'}</b>
      <div class="small-note" style="margin:2px 0 0">Excel (.xlsx, .xls), text (.csv, .txt), dBASE (.dbf) or a .zip of them — a locked .zip opens with the File password above. Each file is recognised by its columns — which registrar, and AUM, SIP, Folio Master or Transactions — and mapped by itself.</div>
    </div>
    <input type="file" id="maRtaFiles" hidden multiple accept=".xlsx,.xls,.csv,.txt,.tsv,.dbf,.zip" onchange="const f=[...this.files]; this.value=''; if(f.length) maUploadRta(f)">
    <div class="small-note" style="margin:8px 0 0">AUM files (CAMS WBR9 with balances, KFintech AUM / valuation) become the client's holdings under Mutual Funds · CAMS or KFintech;
      SIP registration files (CAMS WBR49, KFintech SIP reports) their SIPs; folio masters and transaction files (WBR9 / MFSD211 without balances, WBR2 / MFSD201) fill in the client records —
      PAN, mobile, email, date of birth, address. Several files of one registrar and kind go in as one upload. The options above — add new clients, overwrite details, RM for clients without one — apply.
      Brokerage statements are not read here; they go in Payouts › Data Import.</div>
  </div>`;
}
function maShowResults(){
  const R = MA.result; if(!R) return;
  const ok = R.results.filter(r=>r.ok), bad = R.results.filter(r=>r.error && !r.skipped && !r.refused), skipped = R.results.filter(r=>r.skipped);
  const details = R.results.filter(r=>r.details), refused = R.results.filter(r=>r.refused);
  const title = ok.length || details.length ? (bad.length ? 'Uploaded with some problems' : 'Uploaded successfully') : 'Nothing was uploaded';
  const sub = [ok.length ? ok.length + ' file' + (ok.length === 1 ? '' : 's') + ' saved' : '',
    details.length ? details.length + ' read for client details' : '', refused.length ? refused.length + ' summary report' + (refused.length === 1 ? '' : 's') + ' not added' : '',
    skipped.length ? skipped.length + ' unchanged or already uploaded' : '', bad.length ? bad.length + ' failed' : '',
    R.uploadType === 'client' ? 'for ' + R.clientName : '(Platform Wise)'].filter(Boolean).join(' · ');
  const rowsHtml = R.results.map(r=>{
    let res;
    if(r.ok){
      const c = r.created, what = r.job.kind === 'sip' ? 'SIPs' : 'holdings';
      const head = c.isNew ? '<span class="badge ok">Added</span>' : `<span class="badge info">Version ${c.version}</span>`;
      const detail = c.isNew ? 'New data, as of ' + fmtDate(c.snapshotDate) : 'Added as version ' + c.version + ' for ' + fmtDate(c.snapshotDate) + '; earlier versions kept';
      const same = c.unchangedClients ? '; ' + c.unchangedClients + ' client' + (c.unchangedClients === 1 ? '' : 's') + ' unchanged, kept as before' : '';
      const boss = (c.clientsCount ? ' · ' + c.matchedClients + ' matched to BOSS clients' + (c.unmatched.length ? ', ' + c.unmatched.length + ' not in BOSS' : '') : '')
        + (r.clients && r.clients.created.length ? ' · ' + r.clients.created.length + ' new client' + (r.clients.created.length === 1 ? '' : 's') + ' added' : '')
        + (r.clients && r.clients.updated ? ' · ' + r.clients.updated + ' client record' + (r.clients.updated === 1 ? '' : 's') + ' updated' : '')
        + (c.upload && /^Read as the /.test(c.upload.notes || '') ? ' · ' + c.upload.notes.split(';')[0].replace(/^Read as the /, 'read as the ') : '');
      res = `${head} <span class="small-note">${esc(detail)} · ${c.rowsCount} ${what}${R.uploadType === 'platform' ? ', ' + c.clientsCount + ' clients' : ''}${esc(same)}${esc(boss)}</span>`
        + (c.rowsCount ? '' : `<div class="small-note">No ${what} could be read from this file.</div>`);
    } else if(r.details){
      const cl = r.clients || {created: [], updated: 0};
      res = `<span class="badge info">Client details</span> <span class="small-note">${esc(r.note)}${cl.updated ? ' · ' + cl.updated + ' client record' + (cl.updated === 1 ? '' : 's') + ' updated' : ''}${
        cl.created.length ? ' · ' + cl.created.length + ' new client' + (cl.created.length === 1 ? '' : 's') + ' added' : ''}</span>`;
    } else if(r.refused) res = `<span class="badge warn">Not added</span> <span class="small-note">${esc(r.error)}</span>`;
    else if(r.skipped) res = `<span class="badge muted">${r.unchanged ? 'No change' : 'Skipped'}</span> <span class="small-note">${esc(r.error)}</span>`;
    else res = `<span class="badge danger">Failed</span> <span class="small-note">${esc(r.error)}</span>`;
    return `<tr><td>${esc(r.job.platform.name)}</td><td>${esc(r.job.platform.product)}</td>
      <td>${r.details ? 'Client details' : MA_KIND_LABEL[r.job.kind]}${r.job.auto ? ' (read from the AUM file)' : ''}: ${esc(r.job.file.name)}</td><td>${res}</td>
      <td>${typeof icResultCell === 'function' && !r.details ? icResultCell(r.compare) : ''}</td></tr>`;
  }).join('');
  const dash = "navigate('dashboard')";
  openModal(title, `<div class="small-note" style="margin-top:0">${esc(sub)}</div>
    <div class="table-wrap" id="maResultTable"><table><thead><tr><th>Platform</th><th>Category</th><th>File</th><th>Result</th><th>Compared with BOSS</th></tr></thead>
    <tbody>${rowsHtml || '<tr><td colspan="5" class="empty">No file was read.</td></tr>'}</tbody></table></div>`,
    `<button class="btn" onclick="closeModal()">Close</button>
     ${ok.some(r=>r.created.rowsCount) ? `<button class="btn" onclick="maExportXlsx({batch:'${jsq(R.batchId)}'}, '${R.uploadType === 'client' ? esc(R.clientName).replace(/'/g, '') : 'Platform upload'}')">Generate Report</button>` : ''}
     <button class="btn primary" onclick="closeModal(); ${dash}">Open the dashboard</button>`);
}

/* =====================================================================
   THE EXCEL REPORT

   Summary (totals, by category, platform, asset class, and by client for
   a report of many clients), Client Summary, Holdings, Loans (LAS), SIPs
   and Source Files — the original system's layout, written with BOSS's
   own .xlsx writer.
   ===================================================================== */
function maExportXlsx(scope, label){
  scope = scope || {};
  const v = maView();
  let h, s;
  if(scope.batch){
    const st = maState(), ok = maVisibleFilter();
    h = st.all.filter(r=>r._u.batchId === scope.batch && r._u.kind !== 'sip' && ok(r));
    s = st.all.filter(r=>r._u.batchId === scope.batch && r._u.kind === 'sip' && ok(r));
  } else {
    const pk = scope.platform ? maKey(scope.platform) : '';
    const inScope = r => (!pk || r.platform_key === pk) && (!scope.product || r.product === scope.product) && (!scope.ck || r._c.ck === scope.ck);
    h = scope.sipsOnly ? [] : v.holdings.filter(inScope);
    s = v.sips.filter(inScope);
  }
  if(!h.length && !s.length){ alert('No data found.'); return; }
  const n2 = x => (x === null || x === undefined || x === '') ? '' : maRound(Number(x), 2);
  const t = maSums(h, s);
  const multi = new Set(h.concat(s).map(r=>r._c.ck)).size > 1;
  const sumRows = [['Report', label || 'Platform data'], ['Generated', new Date().toLocaleString(numberLocale())], ['Data as of', t.as_of || ''],
    [], ['Totals'], ['Current value (AUM)', n2(t.current_value)], ['Invested', n2(t.invested)], ['Gain', n2(t.gain_loss)],
    ['Return %', n2(t.return_pct)], ['XIRR %', n2(t.xirr)], ['Monthly SIP (live)', n2(t.sip_monthly)], ['Loans (LAS, not in AUM)', n2(t.loans)],
    ['Clients', t.clients], ['Holdings', t.holdings], ['SIPs', t.sips]];
  const block = (title, groups) => { sumRows.push([], [title, 'Invested', 'Current value', 'Gain', 'XIRR %', 'Monthly SIP', 'Loans']);
    groups.forEach(g=>sumRows.push([g.label, n2(g.invested), n2(g.current_value), n2(g.gain_loss), n2(g.xirr), n2(g.sip_monthly), n2(g.loanValue)])); };
  block('By category', maGroup(h, s, r=>r.product, r=>r.product).sort((a, b)=>MA_PRODUCTS.indexOf(a.key) - MA_PRODUCTS.indexOf(b.key)));
  block('By platform', maGroup(h, s, r=>r.platform_key, r=>r.platform));
  block('By asset class', maGroup(h.filter(r=>r.product !== MA_LOANS), [], r=>r.asset_class || 'Unclassified', r=>r.asset_class || 'Unclassified'));
  const sheets = [{name: 'Summary', rows: sumRows, bold: false}];
  if(multi){
    const cs = maGroup(h, s, r=>r._c.ck, r=>r._c.name);
    sheets.push({name: 'Client Summary', rows: [['Client', 'PAN', 'In BOSS', 'Categories', 'Platforms', 'Invested', 'Current value', 'Gain', 'XIRR %', 'Monthly SIP', 'Loans']]
      .concat(cs.map(g=>{ const c = (g.h[0] || g.s[0])._c; return [g.label, c.pan || '', c.clientId ? 'Yes' : 'No', g.products.join(', '),
        g.platformNames.join(', '), n2(g.invested), n2(g.current_value), n2(g.gain_loss), n2(g.xirr), n2(g.sip_monthly), n2(g.loanValue)]; }))});
  }
  const holdHead = ['Client', 'PAN', 'Category', 'Platform', 'Asset class', 'Scheme / security', 'ISIN', 'Folio / code', 'Units', 'Avg cost', 'Invested',
    'Current price', 'Current value', 'Gain', 'Return %', 'XIRR %', 'As of', 'Source file', 'Version'];
  const holdRow = r => [r._c.name, r._c.pan || '', r.product, r.platform, r.asset_class || '', r.security_name || '', r.isin || '', r.identifier || '',
    n2(r.quantity), n2(r.avg_cost), n2(r.invested), n2(r.current_price), n2(r.current_value), n2(r.gain_loss), n2(r.return_pct), n2(r.xirr),
    r.as_of || r._u.snapshotDate || '', r._u.file, r._u.version];
  const inv = h.filter(r=>r.product !== MA_LOANS), loans = h.filter(r=>r.product === MA_LOANS);
  if(inv.length) sheets.push({name: 'Holdings', rows: [holdHead].concat(inv.map(holdRow))});
  if(loans.length) sheets.push({name: 'Loans (LAS)', rows: [['Client', 'PAN', 'Platform', 'Loan / facility', 'Outstanding', 'As of', 'Source file']]
    .concat(loans.map(r=>[r._c.name, r._c.pan || '', r.platform, r.security_name || '', n2(r.current_value), r.as_of || r._u.snapshotDate || '', r._u.file]))});
  if(s.length) sheets.push({name: 'SIPs', rows: [['Client', 'PAN', 'Category', 'Platform', 'Scheme', 'ISIN', 'Folio / registration', 'SIP amount', 'Frequency',
    'Monthly', 'SIP day', 'Start', 'End', 'Status', 'Live', 'Source file', 'Version']]
    .concat(s.map(r=>[r._c.name, r._c.pan || '', r.product, r.platform, r.security_name || '', r.isin || '', r.identifier || '', n2(r.sip_amount),
      r.frequency || '', n2(r.monthly_amount), r.sip_day || '', r.start_date || '', r.end_date || '', r.status || '', r.live ? 'Yes' : 'No', r._u.file, r._u.version]))});
  const ups = Array.from(new Set(h.concat(s).map(r=>r._u)));
  sheets.push({name: 'Source Files', rows: [['File', 'Type', 'Platform', 'Category', 'Kind', 'Version', 'Data as of', 'Uploaded', 'By', 'Rows in this report']]
    .concat(ups.map(u=>[u.file, u.uploadType === 'client' ? 'Client Wise · ' + u.clientName : 'Platform Wise', u.platform, u.product, MA_KIND_LABEL[u.kind],
      u.version, u.snapshotDate || '', String(u.at || '').slice(0, 16).replace('T', ' '), teamName(u.by), h.concat(s).filter(r=>r._u === u).length]))});
  const safe = String(label || 'Multi_Assets').replace(/[^\w\- ]+/g, '').trim().replace(/\s+/g, '_') || 'Multi_Assets';
  downloadXlsx(sheets, safe + '_' + maToday() + '.xlsx');
}

/* =====================================================================
   ON A CLIENT'S OWN PAGES

   The client's Portfolio tab and Portfolio Review show the platform
   figures already (they read platformHoldings). This adds what a summary
   line cannot: the schemes themselves, the SIPs, the loans, and a way to
   the client's full multi-asset dashboard.
   ===================================================================== */
/* Inside the Platform-reported holdings block (opts.inPlatform), the totals
   are already shown just above it: the second row of cards repeated them
   (19-11-2026), so only the schemes, SIPs and loans are drawn. */
function maClientBlockHtml(clientId, opts){
  opts = opts || {};
  if(typeof DB === 'undefined' || !maUploads().length) return '';
  const editable = maCanUpload();
  const st = maState();
  const ck = 'c:' + clientId;
  const h = st.holdings.filter(r=>r._c.ck === ck), s = st.sips.filter(r=>r._c.ck === ck);
  if(!h.length && !s.length) return '';
  maStyle();
  const t = maSums(h, s);
  const schemes = h.filter(r=>r.product !== MA_LOANS)
    .sort((a, b)=>MA_PRODUCTS.indexOf(a.product) - MA_PRODUCTS.indexOf(b.product) || (b.current_value || 0) - (a.current_value || 0));
  const loans = h.filter(r=>r.product === MA_LOANS);
  return `
    <div class="between" style="margin-top:14px"><div class="section-title" style="margin:0">Holdings by scheme, from the uploaded files</div>
      <button class="btn sm ghost" onclick="ReviewReport.open('${jsq(clientId)}')">Review report</button></div>
    <div class="small-note" style="margin-top:4px">Read from the AUM and SIP files uploaded in Platform Import Mapping — the newest version of each platform and category.
      ${t.loans ? 'Loans against securities are shown on their own and are not part of the AUM.' : ''}</div>
    ${opts.inPlatform ? (t.loans ? repKpis([{label: 'Loans (LAS)', html: money(t.loans), note: 'not in AUM'}]) : '')
      : repKpis([{label: 'Current value', html: money(t.current_value)}, {label: 'Invested', html: money(t.invested)},
      {label: 'Gain', html: money(t.gain_loss), tone: t.gain_loss >= 0 ? 'ok' : 'danger', note: t.return_pct === null ? '' : maPct(t.return_pct)},
      {label: 'XIRR', value: maPct(t.xirr)}, {label: 'Monthly SIP', html: money(t.sip_monthly), note: t.live_sips + ' live'},
      t.loans ? {label: 'Loans (LAS)', html: money(t.loans), note: 'not in AUM'} : null])}
    ${schemes.length ? maHoldingsTable(schemes, {editable, clientId}) : ''}
    ${s.length ? `<div class="section-title" style="font-size:12px">SIPs</div>${maSipTable(s, {noClient: true, editable, clientId})}` : ''}
    ${loans.length ? `<div class="section-title" style="font-size:12px">Loans against securities</div>
      ${repTable([{t: 'Platform'}, {t: 'Loan / facility'}, {t: 'Outstanding', r: 1}], loans.map(l=>`<tr><td>${esc(l.platform)}</td><td>${esc(l.security_name || '—')}</td><td class="se-r">${money(l.current_value)}</td></tr>`))}` : ''}`;
}

/* =====================================================================
   EDITING A CLIENT'S PORTFOLIO BY HAND

   On the client's Portfolio tab: add an investment on any platform and
   category, correct one, or remove one. Each change is saved the way an
   upload is — a version of its own, for this client, this platform and
   this category, entered by hand, with who and when — so the screens'
   one rule (the newest version of each holding wins) carries it
   everywhere at once: the client's AUM and SIP, the Main Dashboard's Live
   AUM and Live SIP, MIS and the reports (through platformHoldings, which
   maSyncCrm rebuilds), and the review report. Nothing earlier is
   overwritten: the uploaded rows stay, and removing the hand entry's
   version brings them back. A removal is a newer row marked removed.
   ===================================================================== */
let maEditState = null;
function maHoldingIdentity(r){
  return [r.product, r.product === 'MF' ? '' : maKey(r.platform), String(r.identifier || '').toLowerCase(),
    String(r.isin || '').toUpperCase() || String(r.security_name || '').toLowerCase()].join('|');
}
async function maSaveManual(clientId, platform, product, kind, rows, note){
  if(!maCanUpload()) throw new Error('You do not have permission to change portfolio data.');
  const client = (DB.clients || []).find(c=>c.id === clientId);
  if(!client) throw new Error('That client is no longer on file.');
  const prod = MA_PRODUCTS.indexOf(product) >= 0 ? product : 'Other';
  const plat = maTidy(platform);
  if(!plat) throw new Error('Choose the platform.');
  const clientName = client.cmsName || '';
  const scoped = maUploads().filter(u=>u.uploadType === 'client' && u.clientId === clientId && maKey(u.platform) === maKey(plat) && u.product === prod && u.kind === kind);
  const prev = scoped.reduce((n, u)=>Math.max(n, u.version || 0), 0);
  const seq = (DB.assetUploads || []).reduce((n, u)=>Math.max(n, u.seq || 0), 0) + 1;
  const today = maToday();
  const up = {id: uid('MAU'), seq, uploadType: 'client', clientName, clientId, platform: plat, product: prod, kind, version: prev + 1,
    snapshotDate: today, batchId: '', file: 'Entered by hand', format: 'manual', manual: true, size: 0, sha256: null, status: 'Processed',
    notes: String(note || '').slice(0, 1000), rowsCount: rows.length, clientsCount: 1, matchedClients: 1, unmatched: [], unchangedClients: 0,
    hasFile: false, at: new Date().toISOString(), by: currentUser};
  const clean = rows.map(h=>{
    const r = Object.assign({client_name: clientName, pan: maPanOf(client.pan), cid: clientId, platform: plat, platform_key: maKey(plat), product: prod,
      manual: true}, h);
    if(!r.asset_class || r.asset_class === 'Unclassified') r.asset_class = MA_DEFAULT_ASSET[prod];
    const o = {}; Object.keys(r).forEach(k=>{ if(r[k] !== null && r[k] !== undefined && r[k] !== '') o[k] = r[k]; });
    return o;
  });
  DB[maRowsKey(up.id)] = clean;
  if(await sset(maRowsKey(up.id), clean) === false){ delete DB[maRowsKey(up.id)]; throw new Error('The change could not be saved.'); }
  DB.assetUploads = (DB.assetUploads || []).concat([up]);
  await save('assetUploads');
  maInvalidate();
  await maSyncCrm({asOn: today, clientIds: [clientId]});
  return up;
}
function maEditFieldsHtml(kind, r){
  const v = k => r && r[k] !== undefined && r[k] !== null ? r[k] : '';
  const plats = maPlatforms();
  const platNames = Array.from(new Set(plats.map(p=>p.name).concat(r && r.platform ? [r.platform] : []))).sort();
  const field = (id, label, input, req) => `<div class="field"><label>${esc(label)}${req ? ' <span class="req">*</span>' : ''}</label>${input}</div>`;
  const num = (id, val) => `<input type="text" inputmode="decimal" id="${id}" value="${esc(String(val))}">`;
  /* worked out unless typed: a typed value is marked, and only a marked one is kept as typed */
  const auto = (id, val) => `<input type="text" inputmode="decimal" id="${id}" value="${esc(String(val))}" placeholder="worked out" oninput="this.dataset.typed='1'">`;
  const classes = Array.from(new Set(['Equity', 'Debt', 'Hybrid', 'Gold', 'Liquid', 'Mutual Fund', 'PMS', 'AIF', 'Alternative', 'Insurance', 'Cash', 'Real Estate', 'Other'].concat(v('asset_class') ? [v('asset_class')] : [])));
  const assetIn = `<input type="text" id="maeAsset" list="maeAssets" value="${esc(v('asset_class'))}" placeholder="from the category"><datalist id="maeAssets">${classes.map(n=>`<option value="${esc(n)}">`).join('')}</datalist>`;
  return `<div class="field-grid">
      ${field('maePlatform', 'Platform', `<input type="text" id="maePlatform" list="maePlatforms" value="${esc(v('platform'))}" placeholder="e.g. NJ, Motilal Oswal"><datalist id="maePlatforms">${platNames.map(n=>`<option value="${esc(n)}">`).join('')}</datalist>`, true)}
      ${field('maeProduct', 'Category', `<select id="maeProduct">${MA_PRODUCTS.map(p=>`<option value="${p}" ${(v('product') || 'MF') === p ? 'selected' : ''}>${esc(p)}</option>`).join('')}</select>`, true)}
    </div>
    ${field('maeName', kind === 'sip' ? 'Scheme' : 'Scheme / security', `<input type="text" id="maeName" value="${esc(v('security_name'))}">`, true)}
    <div class="field-grid">
      ${field('maeIsin', 'ISIN', `<input type="text" id="maeIsin" value="${esc(v('isin'))}" placeholder="optional">`)}
      ${field('maeId', 'Folio / code', `<input type="text" id="maeId" value="${esc(v('identifier'))}" placeholder="optional">`)}
    </div>
    ${kind === 'sip' ? `<div class="field-grid">
        ${field('maeSip', 'SIP amount', num('maeSip', v('sip_amount')), true)}
        ${field('maeFreq', 'Frequency', `<select id="maeFreq">${['Monthly', 'Quarterly', 'Half-Yearly', 'Yearly', 'Weekly', 'Fortnightly', 'Daily'].map(f=>`<option ${(v('frequency') || 'Monthly') === f ? 'selected' : ''}>${f}</option>`).join('')}</select>`)}
        ${field('maeDay', 'SIP day', num('maeDay', v('sip_day')))}
        ${field('maeStatus', 'Status', `<select id="maeStatus">${['Active', 'Paused', 'Ceased'].map(f=>`<option ${(v('status') || 'Active') === f ? 'selected' : ''}>${f}</option>`).join('')}</select>`)}
        ${field('maeStart', 'Start date', `<input type="date" id="maeStart" value="${esc(v('start_date'))}">`)}
        ${field('maeEnd', 'End date', `<input type="date" id="maeEnd" value="${esc(v('end_date'))}">`)}
        ${field('maeAsset', 'Asset class', assetIn)}
      </div>` : `<div class="field-grid">
        ${field('maeQty', 'Units / quantity', num('maeQty', v('quantity')))}
        ${field('maeAvg', 'Average cost / NAV', num('maeAvg', v('avg_cost')))}
        ${field('maeInv', 'Invested', num('maeInv', v('invested')))}
        ${field('maePrice', 'Current price / NAV', num('maePrice', v('current_price')))}
        ${field('maeCur', 'Current value', num('maeCur', v('current_value')), true)}
        ${field('maeAsOf', 'Value as on', `<input type="date" id="maeAsOf" value="${esc(v('as_of') || maToday())}">`)}
        ${field('maeGain', 'Gain / loss', auto('maeGain', v('gain_loss')))}
        ${field('maeRet', 'Return %', auto('maeRet', v('return_pct')))}
        ${field('maeXirr', 'XIRR %', num('maeXirr', v('xirr')))}
        ${field('maeStart', 'Investment date', `<input type="date" id="maeStart" value="${esc(v('start_date'))}">`)}
        ${field('maeAsset', 'Asset class', assetIn)}
        ${field('maeSub', 'Sub-category', `<input type="text" id="maeSub" value="${esc(v('category'))}" placeholder="e.g. Large Cap, Flexi Cap, Liquid">`)}
      </div>
      <div class="small-note" style="margin-top:0">Gain / loss and Return % are worked out from Invested and Current value unless you type your own. Units × Average cost and Units × Current price fill Invested and Current value when those are left blank. XIRR is kept as you enter it.</div>`}`;
}
function maOpenEdit(clientId, kind, ref){
  if(!maCanUpload()){ alert('You do not have permission to change portfolio data.'); return; }
  const r = ref ? maRowByRef(ref) : null;
  if(ref && !r){ alert('That holding is no longer there.'); return; }
  maEditState = {clientId, kind: kind === 'sip' ? 'sip' : 'aum', ref: ref || '', was: r ? Object.assign({}, r) : null};
  const c = (DB.clients || []).find(x=>x.id === clientId) || {};
  const switcher = ref ? '' : `<div class="row" style="gap:6px;margin-bottom:10px">
      <button class="btn sm ${maEditState.kind === 'aum' ? 'primary' : ''}" onclick="maOpenEdit('${jsq(clientId)}','aum','')">A holding</button>
      <button class="btn sm ${maEditState.kind === 'sip' ? 'primary' : ''}" onclick="maOpenEdit('${jsq(clientId)}','sip','')">A SIP</button></div>`;
  openModal((ref ? 'Edit ' : 'Add ') + (maEditState.kind === 'sip' ? 'SIP' : 'investment') + ' — ' + (c.cmsName || ''), switcher + maEditFieldsHtml(maEditState.kind, r)
    + `<div class="small-note">Saved as a version entered by hand for this client, platform and category${r && !r.manual ? '; the uploaded figure stays on file underneath and comes back if this entry is removed' : ''}. AUM, SIP, the dashboards and the review report follow at once.</div>
       <div id="maeNote" class="small-note" style="color:var(--danger)"></div>`,
    `<button class="btn" onclick="closeModal()">Cancel</button><button class="btn primary" onclick="maSaveEdit()">${ref ? 'Save changes' : 'Add'}</button>`);
}
async function maSaveEdit(){
  const st = maEditState; if(!st) return;
  const val = id => ((document.getElementById(id) || {}).value || '').trim();
  const num = id => { const s = val(id); if(!s) return null; const n = MaExtract.parseNumber(s); return n === null || !isFinite(n) ? NaN : n; };
  const say = m => { const el = document.getElementById('maeNote'); if(el) el.textContent = m; };
  const platform = val('maePlatform'), product = val('maeProduct'), name = val('maeName');
  if(!platform) return say('Enter the platform.');
  if(!name) return say('Enter the scheme or security.');
  const was = st.was;
  /* EVERY FIELD IS KEPT (30-11-2026). The row starts from the one being edited — XIRR, asset class,
     sub-category, the file's own details (extra, sleeves) — and the form's fields are written over it,
     so an edit no longer drops what it does not show. */
  const carry = {};
  if(was){
    (st.kind === 'sip' ? MA_SIP_FIELDS : MA_HOLDING_FIELDS).concat(MA_KEEP_OBJECTS).forEach(k=>{ if(was[k] !== undefined && was[k] !== null && k !== 'client_id') carry[k] = was[k]; });
  }
  const row = Object.assign(carry, {security_name: name, isin: val('maeIsin').toUpperCase() || null, identifier: val('maeId') || null});
  const typed = id => !!((document.getElementById(id) || {}).dataset || {}).typed;
  if(st.kind === 'sip'){
    const amt = num('maeSip'), day = num('maeDay');
    if(amt === null || isNaN(amt) || amt <= 0) return say('Enter the SIP amount as a number.');
    if(isNaN(day) || (day !== null && (day < 1 || day > 31))) return say('The SIP day is a day of the month, 1 to 31, or blank.');
    const end = val('maeEnd'), start = val('maeStart');
    if(start && end && end < start) return say('The end date is before the start date.');
    delete row.monthly_amount; delete row.live;
    Object.assign(row, {sip_amount: amt, frequency: val('maeFreq') || 'Monthly', sip_day: day, start_date: start || null, end_date: end || null,
      status: val('maeStatus') || 'Active'});
    const keepClass = val('maeAsset') || row.asset_class || null;
    MaExtract.completeSip(row);
    /* completeSip works the class out from the scheme's name; one typed (or already on the row) wins */
    if(keepClass) row.asset_class = keepClass;
  } else {
    let cur = num('maeCur'), inv = num('maeInv');
    const qty = num('maeQty'), avg = num('maeAvg'), price = num('maePrice'), xirr = num('maeXirr');
    if([inv, qty, avg, price, xirr].some(x=>isNaN(x))) return say('Units, average cost, invested, current price and XIRR have to be numbers, or left blank.');
    if(inv === null && qty !== null && avg !== null) inv = maRound(qty * avg, 2);
    if(cur === null && qty !== null && price !== null) cur = maRound(qty * price, 2);
    if(cur === null || isNaN(cur)) return say('Enter the current value as a number (or units and current price).');
    let gain = num('maeGain'), ret = num('maeRet');
    if(isNaN(gain) || isNaN(ret)) return say('Gain / loss and Return % have to be numbers, or left blank to be worked out.');
    /* Not typed: worked out from Invested and Current value, so a changed amount never keeps a stale gain. */
    /* with no Invested to work from, the file's own figure is kept only while the value it belongs to is unchanged */
    const sameValue = was && Number(was.current_value) === cur;
    if(!typed('maeGain') || gain === null) gain = inv !== null ? maRound(cur - inv, 2) : (!typed('maeGain') && sameValue ? (row.gain_loss ?? null) : null);
    if(!typed('maeRet') || ret === null) ret = inv !== null && inv > 0 ? maRound((cur - inv) / inv * 100, 2) : (!typed('maeRet') && sameValue ? (row.return_pct ?? null) : null);
    Object.assign(row, {current_value: cur, invested: inv, quantity: qty, avg_cost: avg, current_price: price, gain_loss: gain, return_pct: ret, xirr,
      as_of: val('maeAsOf') || maToday(), start_date: val('maeStart') || null, asset_class: val('maeAsset') || null, category: val('maeSub') || null});
  }
  const fresh = Object.assign({product, platform}, row);
  const rows = [row];
  /* Moved to another platform, category or scheme: the old one is removed
     as well, so it is not counted twice. */
  if(was && maHoldingIdentity(was) !== maHoldingIdentity(fresh) && maKey(was.platform) === maKey(platform) && was.product === product)
    rows.push({security_name: was.security_name, isin: was.isin || null, identifier: was.identifier || null, removed: true});
  try {
    await maSaveManual(st.clientId, platform, product, st.kind, rows, was ? 'Corrected by hand' : 'Added by hand');
    if(was && (maKey(was.platform) !== maKey(platform) || was.product !== product))
      await maSaveManual(st.clientId, was.platform, was.product, st.kind, [{security_name: was.security_name, isin: was.isin || null, identifier: was.identifier || null, removed: true}], 'Moved to ' + platform + ' · ' + product);
  } catch(e){ return say(e.message); }
  const amtField = st.kind === 'sip' ? 'sip_amount' : 'current_value';
  await logAudit('CMS', st.clientId, was ? 'Portfolio Holding Corrected' : 'Portfolio Holding Added', [
    {field: 'Holding', oldValue: was ? (was.platform + ' · ' + was.product + ' · ' + (was.security_name || '')) : '', newValue: platform + ' · ' + product + ' · ' + name},
    {field: st.kind === 'sip' ? 'SIP amount' : 'Current value', oldValue: was && was[amtField] !== undefined ? String(was[amtField]) : '', newValue: String(row[amtField])}]
    .concat(was ? (st.kind === 'sip'
        ? [['frequency', 'Frequency'], ['sip_day', 'SIP day'], ['start_date', 'Start date'], ['end_date', 'End date'], ['status', 'Status'], ['asset_class', 'Asset class']]
        : [['invested', 'Invested'], ['quantity', 'Units'], ['avg_cost', 'Average cost'], ['current_price', 'Current price'], ['gain_loss', 'Gain / loss'], ['return_pct', 'Return %'],
           ['xirr', 'XIRR %'], ['as_of', 'Value as on'], ['start_date', 'Investment date'], ['asset_class', 'Asset class'], ['category', 'Sub-category']])
      .filter(([k])=>String(was[k] ?? '') !== String(row[k] ?? '')).map(([k, l])=>({field: l, oldValue: String(was[k] ?? ''), newValue: String(row[k] ?? '')})) : []));
  maEditState = null;
  closeModal();
  render();
}
async function maRemoveHolding(clientId, ref){
  const r = maRowByRef(ref);
  if(!r){ alert('That holding is no longer there.'); return; }
  if(!confirm('Remove ' + (r.security_name || 'this holding') + ' (' + r.platform + ' · ' + r.product + ') from this client\'s portfolio?\n\n'
    + 'It stops counting in their AUM, the dashboards and the review report. Nothing is erased: the uploaded data stays on file, and the removal is recorded.')) return;
  try {
    await maSaveManual(clientId, r.platform, r.product, r._u.kind === 'sip' ? 'sip' : 'aum',
      [{security_name: r.security_name, isin: r.isin || null, identifier: r.identifier || null, level: r.level || null, removed: true}], 'Removed by hand');
  } catch(e){ alert(e.message); return; }
  await logAudit('CMS', clientId, 'Portfolio Holding Removed', [{field: 'Holding', oldValue: r.platform + ' · ' + r.product + ' · ' + (r.security_name || ''), newValue: 'removed'}]);
  render();
}
/* The button on the client's Portfolio tab. */
function maAddInvestmentButton(clientId){
  if(typeof maCanUpload !== 'function' || !maCanUpload()) return '';
  return `<button class="btn sm primary" onclick="maOpenEdit('${jsq(clientId)}','aum','')">+ Add investment</button>`;
}

/* ---- the four sections of Setup › Platform Import Mapping ----------- */
const MA_SECTIONS = [['upload', 'Upload files'], ['swpstp', 'SWP / STP'], ['reports', 'Import comparison'], ['templates', 'Import templates']];
function maSectionBar(cur){
  maStyle();
  /* One section: what the files hold is read on the Main Dashboard and the
     client's own pages, not on a second screen here. */
  if(MA_SECTIONS.length < 2) return '';
  return `<div class="tabs" style="margin:0 0 14px">${MA_SECTIONS.map(([id, label])=>`<div class="tab ${cur === id ? 'active' : ''}"
    onclick="window._impMapSection='${id}'; ${id === 'data' ? "window._maRoute={page:'home'}; " : ''}render()">${esc(label)}</div>`).join('')}</div>`;
}
function maSectionHtml(cur){
  if(cur === 'upload') return viewAssetUpload();
  if(cur === 'data') return viewAssets();
  if(cur === 'sips') return viewAssetSips();
  if(cur === 'reports') return typeof icHistoryHtml === 'function' ? icHistoryHtml() : '';
  if(cur === 'templates') return typeof itSectionHtml === 'function' ? itSectionHtml() : '';
  if(cur === 'swpstp') return typeof spSectionHtml === 'function' ? spSectionHtml() : '';
  return '';
}
