'use strict';
/* NSE MF INVEST — PLACING ORDERS FROM BOSS (26-12-2026, "i want to placed transaction in our boss
   through nse api").

   The firm's NSE NMF II connection (nse-mf.js) also places orders:

     Purchase, Redemption   POST transaction/NORMAL               (trxn_type P / R)
     Switch                 POST transaction/SWITCH
     SIP registration       POST registration/product/SIP
     XSIP registration      POST registration/product/XSIP        (needs an approved mandate)

   and, around an order:

     Payment of a purchase  POST payments/purchase_payment        (MANDATE only; otherwise the client pays on NSE's link)
     The client's link      POST reports/GET_LINK                  (approve / pay; NSE also mails and texts it)
     Send the link again    POST registration/RESEND_COMM
     Cancel an order        POST cancellation/ORDER_CAN            (purchase, redemption, switch)
     Scheme master          POST reports/MASTER_DOWNLOAD {file_type:"SCH"}

   Field by field as NSE's Protocol for Non-NEAT Front End v1.9.8 gives them.

   Who: anyone who can edit transactions (Setup › permissions, module Transactions), for clients they
   can see, once an administrator has ticked "Allow placing orders" in NSE MF Invest › Settings. The
   choice of the firm (26-12-2026): no second approver.

   Money safety:
     - Every order is shown back in full before it goes; the person ticks that the client asked for it.
     - Each order carries its own member_unique_id. NSE refuses a second order with the same id, so
       sending one again can never place it twice.
     - When NSE does not answer, the order is "Not known" — never "failed", and never sent again by
       itself. "Check on NSE" looks for it by its member_unique_id; only when NSE has no such order
       can it be sent again, with the same id.
     - A placed order makes a Transaction Tracker record carrying NSE's order or registration
       number, so every later pull moves it along (placed → allotted, or rejected).
     - Every send, answer, cancel and resend is kept in nse-mf.json and the audit log. */

const crypto = require('crypto');

const KINDS = {
  PUR: { label: 'Purchase', path: 'transaction/NORMAL', link: 'PUR', cancel: true },
  RED: { label: 'Redemption', path: 'transaction/NORMAL', link: 'RED', cancel: true },
  SWITCH: { label: 'Switch', path: 'transaction/SWITCH', link: 'SWH_REG', cancel: true },
  SIP: { label: 'SIP registration', path: 'registration/product/SIP', link: 'SIP_REG', cancel: false },
  XSIP: { label: 'XSIP registration', path: 'registration/product/XSIP', link: 'XSIP_REG', cancel: false },
};
/* NSE spells the half-yearly and yearly frequencies differently for SIP and XSIP. DAILY is left out:
   it needs an end date instead of a number of instalments. */
const FREQ = {
  SIP: ['MONTHLY', 'WEEKLY', 'QUARTERLY', 'SEMI-ANNUALLY', 'ANNUALLY'],
  XSIP: ['MONTHLY', 'WEEKLY', 'FORTNIGHTLY', 'QUARTERLY', 'SEMI-ANNUAL', 'ANNUAL'],
};
const MODES = { P: 'Physical (folio)', C: 'Demat — CDSL', N: 'Demat — NSDL' };
const HOURLY = Math.max(1, Number(process.env.NSE_MF_ORDERS_HOURLY) || 60);

const str = (v) => String(v == null ? '' : v).trim();
const money = (v) => { const n = parseFloat(str(v).replace(/,/g, '')); return isFinite(n) ? n : NaN; };
const ymdToSlash = (ymd) => ymd.slice(8, 10) + '/' + ymd.slice(5, 7) + '/' + ymd.slice(0, 4);
const amt = (n) => (Math.round(n * 100) / 100).toString();
const units3 = (n) => (Math.round(n * 1000) / 1000).toString();

function install(deps) {
  const { app, checkApiKey, signedInUser, access, storeList, putList, db, save, conn, missing, nsePost, nseCall, readReply,
    admin, clientIndex, clientName, statusWords, labels, schemeIndex, isSip, uidT, BY, istYmd, DAY, blank, normDate, toDmy, okYmd } = deps;
  if (!db.placed || typeof db.placed !== 'object') db.placed = {};
  // An order BOSS was sending when it stopped: whether NSE took it is not known.
  Object.values(db.placed).forEach((r) => { if (r && r.status === 'sending') { r.status = 'unknown'; r.remark = 'BOSS restarted while sending this order. Use Check on NSE before anything else.'; } });

  /* ---- who may place ---- */
  /* The person's name as Team Members has it; the sign-in record may carry only the email. */
  const whoName = (u) => { const m = teamMember(u.memberId || u.teamId || u.id || '', u.email); return str((m && m.name) || u.name || u.email) || 'someone'; };
  function viewerOf(u) { try { return access ? access.viewer(u) : (u.role === 'admin' ? { full: true } : { none: true }); } catch (e) { return { none: true }; } }
  function mayPlace(u) {
    if (!u) return false;
    if (u.role === 'admin') return true;
    const v = viewerOf(u);
    return !!(v.full || (access && access.can(v, 'Transactions', 'edit')));
  }
  function seesClient(u, c) {
    if (!c) return false;
    if (u.role === 'admin') return true;
    const v = viewerOf(u);
    if (v.full) return true;
    try { return !!(access && access.sees(v, 'clients', c)); } catch (e) { return false; }
  }
  const placer = (req, res, next) => {
    const u = signedInUser(req);
    if (!u) return res.status(401).json({ ok: false, message: 'Sign in first.' });
    if (!mayPlace(u)) return res.status(403).json({ ok: false, message: 'Placing NSE orders needs permission to edit transactions. Ask an administrator.' });
    req.nseUser = u; req.nseWho = whoName(u); req.nseAdmin = u.role === 'admin' || !!viewerOf(u).full;
    next();
  };

  /* ---- people, clients, mandates ---- */
  const activeClients = () => (storeList('clients') || []).filter((c) => c && !c.deletedAt);
  const uccOf = (c) => str(c.uccNo || c.ucc).toUpperCase();
  function teamMember(name, email) {   // name: a name or a team member id
    const t = (storeList('team') || []).filter((m) => m && !m.deletedAt);
    const n = str(name).toLowerCase(), e = str(email).toLowerCase();
    // a client's rmName holds the team member's id or their name
    return t.find((m) => n && str(m.id).toLowerCase() === n) || t.find((m) => e && str(m.email).toLowerCase() === e) || t.find((m) => n && str(m.name).toLowerCase() === n) || null;
  }
  const rmLabel = (c) => { const m = teamMember(c.rmName, c.rmEmail); return m ? str(m.name) : str(c.rmName); };
  const euinOf = (m) => { const v = str(m && (m.euinNo || m.euin)).toUpperCase(); return /^E[0-9]{6}$/.test(v) ? v : ''; };
  /* The EUIN belongs to the employee who advised: the client's RM, else the person placing, else the firm's fallback. */
  function defaultEuin(u, c) {
    return euinOf(c && teamMember(c.rmName, c.rmEmail)) || euinOf(teamMember(u.name, u.email)) || str(conn().config.defaultEuin).toUpperCase();
  }
  function mandatesOf(ucc) {
    const box = (db.reports && db.reports.MANDATE_STATUS) || { rows: {} };
    return Object.values(box.rows || {}).filter((r) => str(r.clientCode).toUpperCase() === ucc)
      .map((r) => ({ id: str(r.mandateId), status: str(r.status), bank: str(r.bankName), amount: str(r.amount), umrn: str(r.umrnNo), type: str(r.mandateCollectionType) }))
      .sort((a, b) => (/approv|active/i.test(b.status) ? 1 : 0) - (/approv|active/i.test(a.status) ? 1 : 0));
  }
  function foliosOf(c) {
    const set = new Set();
    (storeList('transactions') || []).forEach((t) => { if (t && !t.deletedAt && t.clientId === c.id && str(t.folioNumber) && str(t.folioNumber) !== '-') set.add(str(t.folioNumber)); });
    Object.values(db.orders || {}).forEach((o) => { if (str(o.client_code).toUpperCase() === uccOf(c) && str(o.folio_no) && o.folio_no !== '-') set.add(str(o.folio_no)); });
    return [...set].slice(0, 30);
  }

  /* ---- NSE's scheme master: pipe-separated, read by its header row when it has one ---- */
  function parseSchemes(text) {
    const lines = String(text || '').split(/\r?\n/).filter((l) => l.trim());
    if (!lines.length) return { rows: [], header: false };
    const first = lines[0].split('|').map((x) => x.trim());
    const keys = first.map((h) => h.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, ''));
    const header = keys.some((k) => /scheme|sch_?code|isin/.test(k)) && !first.some((x) => /^INF[A-Z0-9]{9}$/i.test(x));
    const rows = [];
    if (header) {
      const col = (re, not) => keys.findIndex((k) => re.test(k) && !(not && not.test(k)));
      const iCode = [col(/^(nse_)?(scheme|sch)_?code$/), col(/scheme_?code|sch_?code/, /rta|amc|isin|old|new/), 0].find((i) => i >= 0);
      const iAmc = col(/amc_?code|^amc$/);
      const iName = col(/scheme_?name|sch_?name|^name$/);
      const iIsin = col(/isin/);
      const iPur = col(/purchase_?(allowed|flag)/), iRed = col(/redemption_?(allowed|flag)/), iSip = col(/^sip_?(allowed|flag)|sip_?flag/);
      const iMin = col(/min(imum)?_?purchase_?amount|min_?pur/);
      lines.slice(1).forEach((l) => {
        const f = l.split('|').map((x) => x.trim());
        const code = f[iCode] || '';
        if (!code) return;
        rows.push({ code, amc: iAmc >= 0 ? f[iAmc] || '' : (f.find((x) => /_MF$/i.test(x)) || ''), name: iName >= 0 ? f[iName] || '' : '', isin: iIsin >= 0 ? f[iIsin] || '' : '',
          pur: iPur >= 0 ? f[iPur] || '' : '', red: iRed >= 0 ? f[iRed] || '' : '', sip: iSip >= 0 ? f[iSip] || '' : '', min: iMin >= 0 ? f[iMin] || '' : '' });
      });
    } else {
      lines.forEach((l) => {
        const f = l.split('|').map((x) => x.trim());
        if (!f[0]) return;
        rows.push({ code: f[0], amc: f.find((x) => /_MF$/i.test(x)) || '', isin: f.find((x) => /^INF[A-Z0-9]{9}$/i.test(x)) || '',
          name: f.filter((x) => /[A-Za-z]{3}/.test(x) && !/^INF[A-Z0-9]{9}$/i.test(x) && !/_MF$/i.test(x)).sort((a, b) => b.length - a.length)[0] || '' });
      });
    }
    return { rows, header };
  }
  async function refreshSchemes(who) {
    const c = conn();
    const miss = missing(c);
    if (miss.length) throw Object.assign(new Error('Fill in ' + miss.join(', ') + ' in NSE MF Invest › Settings first.'), { code: 400 });
    const r = await nseCall(c, 'MASTER_DOWNLOAD', { file_type: 'SCH' }, 3);
    const rr = readReply(r);
    if (!rr.ok) throw Object.assign(new Error(rr.message), { code: 502 });
    if (!rr.file) throw Object.assign(new Error('NSE sent no scheme master' + (r.json && (r.json.response_status_remarks || r.json.error_remark) ? ': “' + (r.json.response_status_remarks || r.json.error_remark) + '”' : '.')), { code: 502 });
    if (r.buf.slice(0, 2).toString() === 'PK') throw Object.assign(new Error('NSE sent the scheme master as a zip file, which BOSS does not open yet.'), { code: 502 });
    const p = parseSchemes(r.text);
    if (!p.rows.length) throw Object.assign(new Error('The scheme master NSE sent has no lines BOSS could read.'), { code: 502 });
    db.schemes = { at: new Date().toISOString(), by: who, header: p.header, rows: p.rows };
    save();
    return db.schemes;
  }
  function findScheme(code) {
    const v = str(code).toUpperCase();
    return ((db.schemes && db.schemes.rows) || []).find((s) => str(s.code).toUpperCase() === v) || null;
  }

  /* ---- reading the form ---- */
  function readForm(b) {
    const o = {
      kind: str(b.kind).toUpperCase(), clientId: str(b.clientId), mode: str(b.mode).toUpperCase() || 'P',
      schemeCode: str(b.schemeCode).toUpperCase(), amcCode: str(b.amcCode), toSchemeCode: str(b.toSchemeCode).toUpperCase(),
      buyType: str(b.buyType).toUpperCase() === 'ADDITIONAL' ? 'ADDITIONAL' : 'FRESH',
      amount: str(b.amount), units: str(b.units), allUnits: b.allUnits === true || b.allUnits === 'Y',
      folio: str(b.folio), accountNo: str(b.accountNo).replace(/\s/g, ''),
      startDate: str(b.startDate), frequency: str(b.frequency).toUpperCase(), instalments: str(b.instalments),
      firstOrderToday: b.firstOrderToday === true || b.firstOrderToday === 'Y', mandateId: str(b.mandateId),
      euin: b.noEuin === true ? '' : str(b.euin).toUpperCase(), noEuin: b.noEuin === true,   // execution-only carries no EUIN subBrokerArn: str(b.subBrokerArn).toUpperCase(), subBrokerCode: str(b.subBrokerCode),
      remarks: str(b.remarks).replace(/[\r\n]+/g, ' ').slice(0, 180),
      pay: str(b.pay) === 'mandate' ? 'mandate' : 'link', payMandateId: str(b.payMandateId),
    };
    // A scheme picked from NSE's scheme master brings its AMC code, which SIP and XSIP registrations need.
    if (!o.amcCode) { const sc = findScheme(o.schemeCode); if (sc && sc.amc) o.amcCode = sc.amc; }
    return o;
  }
  /* What is wrong with an order, in plain words; empty when NSE can be asked. */
  function check(o, client, u) {
    const e = [];
    const k = KINDS[o.kind];
    if (!k) return ['Choose what to place: Purchase, Redemption, Switch, SIP or XSIP.'];
    if (!client) e.push('Choose the client.');
    else {
      if (!seesClient(u, client)) e.push('You cannot see this client in BOSS.');
      if (!uccOf(client)) e.push(clientName(client) + ' has no UCC No. in CMS. Give them the client code NSE knows them by first.');
      else if (!/^[A-Z0-9]{1,10}$/.test(uccOf(client))) e.push('The client’s UCC No. “' + uccOf(client) + '” is not an NSE client code (up to 10 letters and digits).');
    }
    if (!MODES[o.mode]) e.push('Choose how the units are held: Physical, CDSL or NSDL.');
    const physical = o.mode === 'P';
    if (!/^[A-Z0-9-]{1,20}$/.test(o.schemeCode)) e.push(o.kind === 'SWITCH' ? 'Choose the scheme to switch out of.' : 'Choose the scheme (its NSE scheme code).');
    if (o.folio && !/^[A-Za-z0-9\/-]{1,15}$/.test(o.folio)) e.push('The folio number is up to 15 letters, digits, / and -.');
    if (o.euin && !/^E[0-9]{6}$/.test(o.euin)) e.push('The EUIN is E followed by six digits, e.g. E123456.');
    if (!o.euin && !o.noEuin) e.push('Give the EUIN of the employee who advised, or tick that this order is execution-only (no EUIN).');
    if (o.subBrokerArn && !/^ARN-[0-9]{1,15}$/.test(o.subBrokerArn)) e.push('The sub-broker ARN is ARN- followed by its digits.');
    const a = money(o.amount), un = money(o.units);
    if (o.kind === 'PUR') {
      if (!(a > 0)) e.push('Enter the amount to invest.');
      else if (a > 99999999999) e.push('That amount is too large for NSE.');
      if (o.buyType === 'ADDITIONAL' && physical && !o.folio) e.push('An additional purchase in physical mode needs the folio number.');
      if (o.pay === 'mandate' && !/^[0-9]{1,13}$/.test(o.payMandateId)) e.push('Choose the client’s mandate to pay from, or let the client pay on NSE’s link.');
    }
    if (o.kind === 'RED' || o.kind === 'SWITCH') {
      if (o.allUnits) {
        if (!physical) e.push('“All units” is only for physical (folio) holdings. For demat, enter the units.');
      } else if (!physical) {
        if (!(un > 0)) e.push('Enter the number of units — demat ' + (o.kind === 'RED' ? 'redemptions' : 'switches') + ' go by units.');
      } else if (!(a > 0) && !(un > 0)) e.push('Enter an amount or a number of units, or tick All units.');
      if (!o.allUnits && a > 0 && un > 0) e.push('Enter an amount or units, not both.');
      if (physical && !o.folio) e.push('A physical ' + (o.kind === 'RED' ? 'redemption' : 'switch') + ' needs the folio number.');
    }
    if (o.kind === 'RED' && !physical && !/^[0-9A-Za-z]{6,20}$/.test(o.accountNo)) e.push('A demat redemption needs the client’s bank account number for the payout.');
    if (o.kind === 'SWITCH') {
      if (!/^[A-Z0-9-]{1,20}$/.test(o.toSchemeCode)) e.push('Choose the scheme to switch into.');
      else if (o.toSchemeCode === o.schemeCode) e.push('The two schemes of a switch must differ.');
    }
    if (o.kind === 'SIP' || o.kind === 'XSIP') {
      if (!o.amcCode) e.push('The AMC code of the scheme is missing. Pick the scheme from the scheme master, or type its NSE AMC code (e.g. AXISMUTUALFUND_MF).');
      if (!(a > 0)) e.push('Enter the instalment amount.');
      if (!FREQ[o.kind].includes(o.frequency)) e.push('Choose the frequency.');
      const n = parseInt(o.instalments, 10);
      if (!(n >= 1 && n <= 9999) || String(n) !== o.instalments) e.push('Enter the number of instalments.');
      if (!okYmd(o.startDate)) e.push('Choose the start date.');
      else if (o.startDate <= istYmd()) e.push('The SIP start date must be after today (NSE allows no past or same-day start; tick First order today for an instalment today).');
      if (o.kind === 'XSIP' && !/^[0-9]{1,13}$/.test(o.mandateId)) e.push('An XSIP needs the client’s approved mandate.');
      if (o.kind === 'SIP' && o.mandateId && !/^[0-9]{1,13}$/.test(o.mandateId)) e.push('The mandate id is digits only.');
    }
    return e;
  }

  /* What NSE is sent, exactly. */
  function build(o, client, muid) {
    const cfg = conn().config;
    const ucc = uccOf(client);
    const euin = o.euin, decl = euin ? 'Y' : 'N';
    const arn = o.subBrokerArn || cfg.subBrokerArn || '', sbc = o.subBrokerCode || cfg.subBrokerCode || '';
    const a = money(o.amount), un = money(o.units);
    const remarks = o.remarks || 'Placed from BOSS';
    if (o.kind === 'PUR' || o.kind === 'RED') {
      const red = o.kind === 'RED';
      return { transaction_details: [{
        order_ref_number: '', scheme_code: o.schemeCode, trxn_type: red ? 'R' : 'P', buy_sell_type: red ? '' : o.buyType,
        client_code: ucc, demat_physical: o.mode,
        order_amount: red ? (o.allUnits || !(a > 0) ? '' : amt(a)) : amt(a),
        folio_no: o.folio, remarks, kyc_flag: 'Y', sub_broker_code: sbc, euin_number: euin, euin_declaration: decl,
        min_redemption_flag: 'N', dpc_flag: 'Y', all_units: red && o.allUnits ? 'Y' : 'N',
        redemption_units: red && !o.allUnits && un > 0 ? units3(un) : '',
        sub_broker_arn: arn, bank_ref_no: '', account_no: red && o.mode !== 'P' ? o.accountNo : '',
        mobile_no: '', email: '', mandate_id: '', filler1: '', member_unique_id: muid }] };
    }
    if (o.kind === 'SWITCH') {
      return { transaction_details: [{
        order_ref_number: '', from_scheme_code: o.schemeCode, to_scheme_code: o.toSchemeCode, buy_sell_type: '',
        client_code: ucc, demat_physical: o.mode,
        amount: o.allUnits || o.mode !== 'P' || !(a > 0) ? '' : amt(a), units: o.allUnits || !(un > 0) ? '' : units3(un), all_units: o.allUnits ? 'Y' : 'N',
        folio_no: o.folio, remarks, kyc_flag: 'Y', sub_broker_code: sbc, euin_number: euin, euin_declaration: decl,
        sub_broker_arn: arn, mobile_no: '', email: '', filler1: '', filler2: '', filler3: '', member_unique_id: muid }] };
    }
    const common = {
      amc_code: o.amcCode, sch_code: o.schemeCode, client_code: ucc, trans_mode: o.mode === 'P' ? 'P' : 'D', dp_txn_mode: o.mode,
      start_date: ymdToSlash(o.startDate), frequency_type: o.frequency, frequency_allowed: '1', installment_amount: amt(a), status: '1',
      member_code: String(cfg.memberCode), folio_no: o.folio, sip_remarks: remarks.slice(0, 100), installment_no: o.instalments };
    const tail = { sub_broker_code: sbc, euin_number: euin, euin_declaration: decl, dpc_flag: 'Y', first_order_today: o.firstOrderToday ? 'Y' : 'N',
      sub_broker_arn: arn, end_date: '', primary_holder_mobile: '', primary_holder_email: '',
      step_up_required: '', step_up_start_date: '', step_up_end_date: '', step_up_frequency: '', step_up_amount: '',
      filler_1: '', filler_2: '', filler_3: '', filler_4: '', filler_5: '', member_unique_id: muid };
    if (o.kind === 'SIP') return { reg_data: [Object.assign({}, common, { internal_ref_no: '' }, { sip_mandate_id: o.mandateId }, tail)] };
    return { reg_data: [Object.assign({}, common, { bank_ref_no: '', convenience_fee: '0', xsip_mandate_id: o.mandateId, isip_mandate: '' }, tail)] };
  }
  /* The order in words, for the review step and the list. */
  function describe(o, client) {
    const k = KINDS[o.kind] || {};
    const s = findScheme(o.schemeCode), s2 = o.toSchemeCode ? findScheme(o.toSchemeCode) : null;
    const nm = (code, sc) => (sc && sc.name ? sc.name + ' (' + code + ')' : code);
    const a = money(o.amount), un = money(o.units);
    const how = o.allUnits ? 'all units' : a > 0 ? '₹' + a.toLocaleString('en-IN', { maximumFractionDigits: 2 }) : un > 0 ? units3(un) + ' units' : '';
    const lines = [['Order', k.label], ['Client', client ? clientName(client) + ' · NSE client ' + uccOf(client) : '—'], ['Holding', MODES[o.mode] || o.mode]];
    if (o.kind === 'SWITCH') lines.push(['From', nm(o.schemeCode, s)], ['To', nm(o.toSchemeCode, s2)]);
    else lines.push(['Scheme', nm(o.schemeCode, s)]);
    if (o.kind === 'PUR') lines.push(['Type', o.buyType === 'ADDITIONAL' ? 'Additional purchase' : 'Fresh purchase']);
    if (o.kind === 'SIP' || o.kind === 'XSIP') {
      lines.push(['Instalment', how], ['Frequency', o.frequency + ', ' + o.instalments + ' instalments from ' + (okYmd(o.startDate) ? ymdToSlash(o.startDate) : '—')],
        ['First instalment today', o.firstOrderToday ? 'Yes' : 'No'], ['Mandate', o.mandateId || '—']);
    } else lines.push([o.kind === 'PUR' ? 'Amount' : 'Quantity', how]);
    if (o.folio) lines.push(['Folio', o.folio]);
    if (o.kind === 'RED' && o.accountNo) lines.push(['Payout account', 'xxxx' + o.accountNo.slice(-4)]);
    if (o.kind === 'PUR') lines.push(['Payment', o.pay === 'mandate' ? 'From mandate ' + o.payMandateId : 'The client pays on NSE’s link (UPI or net banking)']);
    lines.push(['EUIN', o.euin || 'None — execution-only']);
    return lines;
  }
  function schemeName(o) { const s = findScheme(o.schemeCode); return (s && s.name) || o.schemeCode; }

  /* ---- what NSE answered ---- */
  function readOrderReply(kind, r) {
    if (r.status === 403) return { status: 'failed', remark: readReply(r).message };
    if (r.status >= 500) return { status: 'unknown', remark: 'NSE answered ' + r.status + '. It may or may not have taken the order — use Check on NSE.' };
    const j = r.json || {};
    const row = (Array.isArray(j.transaction_details) && j.transaction_details[0]) || (Array.isArray(j.reg_data) && j.reg_data[0]) || null;
    if (!row) {
      const said = blank(j.message || j.error_remark || j.response_status_remarks || j.error || '') || (r.text ? r.text.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 200) : '');
      if (r.status >= 400) return { status: 'failed', remark: 'NSE answered ' + r.status + (said ? ': “' + said + '”' : '') };
      return { status: 'unknown', remark: 'NSE’s answer did not say whether the order was taken' + (said ? ': “' + said + '”' : '') + '. Use Check on NSE.' };
    }
    if (kind === 'SIP' || kind === 'XSIP') {
      const ok = /SUCCESS/i.test(str(row.reg_status));
      return { status: ok ? 'placed' : 'failed', nseId: ok ? str(row.reg_id) : '', remark: blank(row.reg_remark) || str(row.reg_status) };
    }
    const ok = /SUCCESS/i.test(str(row.trxn_status));
    if (kind === 'SWITCH') return { status: ok ? 'placed' : 'failed', nseId: ok ? str(row.trxn_so_order_id) : '', nseId2: ok ? str(row.trxn_si_order_id) : '', remark: blank(row.trxn_remark) || str(row.trxn_status) };
    return { status: ok ? 'placed' : 'failed', nseId: ok ? str(row.trxn_order_id) : '', remark: blank(row.trxn_remark) || str(row.trxn_status) };
  }

  /* ---- the Transaction Tracker record of a placed order ---- */
  function txnTypeFor(kind) {
    const types = labels('business.transactionTypes', ['Purchase', 'SIP', 'Redemption']);
    if (kind === 'SIP' || kind === 'XSIP') return types.filter(isSip)[0] || 'SIP';
    if (kind === 'SWITCH') return types.find((t) => /switch/i.test(t)) || 'Switch';
    if (kind === 'RED') return types.find((t) => /redemption/i.test(t)) || 'Redemption';
    return types.find((t) => /^purchase|lump/i.test(t)) || 'Purchase';
  }
  function recordTxn(rec, o, client, who, now) {
    const txns = storeList('transactions');
    if (rec.txnId && txns.some((t) => t && t.id === rec.txnId)) return rec.txnId;
    const W = statusWords(), today = istYmd();
    const sch = schemeIndex()(findScheme(o.schemeCode) ? findScheme(o.schemeCode).isin : '', schemeName(o));
    const a = money(o.amount), un = money(o.units);
    const t = {
      id: uidT(), clientId: client.id, rmName: client.rmName || '', branch: client.branch || '', platform: BY, productCategory: 'Mutual Fund',
      transactionType: txnTypeFor(o.kind), amount: a > 0 ? String(a) : '', units: un > 0 ? String(un) : undefined,
      schemeName: schemeName(o), schemeId: sch ? sch.id : undefined, folioNumber: o.folio || '',
      status: W.placed, sourceModule: BY, createdBy: who, createdAt: now, initiatedDate: today,
      placedAt: now, placedOn: today, referenceNo: rec.nseId,
      attempts: [{ n: 1, reference: rec.nseId, note: 'Placed from BOSS on NSE MF Invest', placedAt: now, placedOn: today, placedBy: who }],
      remarks: KINDS[o.kind].label + ' placed from BOSS on NSE MF Invest (' + rec.id + ')' + (o.kind === 'SWITCH' ? ' into ' + o.toSchemeCode : '') + (o.allUnits ? ' — all units' : ''),
      nsePlacedId: rec.id,
    };
    if (o.kind === 'SIP' || o.kind === 'XSIP') Object.assign(t, { nseSipRegNo: rec.nseId, sipStartDate: o.startDate, sipTenure: o.instalments, sipFrequency: o.frequency });
    else t.nseOrderId = rec.nseId;
    if (rec.nseId2) t.nseSwitchInId = rec.nseId2;
    Object.keys(t).forEach((k) => { if (t[k] === undefined) delete t[k]; });
    txns.push(t);
    putList('transactions', txns);
    return t.id;
  }
  function auditBoss(rec, action, details, who, now) {
    const row = { id: 'AUD-' + crypto.randomBytes(3).toString('hex').toUpperCase() + Date.now().toString().slice(-4), at: now, by: who,
      module: 'Transactions', recordId: rec.txnId || rec.id, action, details: details.map(([field, newValue]) => ({ field, oldValue: '', newValue: String(newValue == null ? '' : newValue) })) };
    putList('auditLog', storeList('auditLog').concat([row]));
  }
  const history = (rec, who, what) => { rec.history = (rec.history || []).concat([{ at: new Date().toISOString(), by: who, what }]).slice(-40); };

  /* ---- after NSE took it: the payment, the client's link, the Transaction Tracker ---- */
  async function getLink(c, rec) {
    const k = KINDS[rec.kind];
    const r = await nseCall(c, 'GET_LINK', { productType: k.link, productRefId: rec.nseId });
    const j = r.json || {};
    if (r.status >= 400 || !j) return { ok: false, message: readReply(r).message || 'NSE gave no link.' };
    if (blank(j.errorMessage)) return { ok: false, message: 'NSE: “' + blank(j.errorMessage) + '”' };
    const link = blank(j.firstHolderLink);
    if (!link || !/^https:\/\//i.test(link)) return { ok: false, message: 'NSE gave no link yet.' };
    return { ok: true, link, second: blank(j.secondHolderLink), third: blank(j.thirdHolderLink) };
  }
  async function afterPlaced(c, rec, o, client, who) {
    const now = new Date().toISOString();
    try { rec.txnId = recordTxn(rec, o, client, who, now); history(rec, who, 'Transaction Tracker record ' + rec.txnId); }
    catch (e) { console.error('NSE order → transaction:', e); history(rec, who, 'The Transaction Tracker record could not be made: ' + e.message); }
    if (o.kind === 'PUR' && o.pay === 'mandate') {
      try {
        const r = await nsePost(c, 'payments/purchase_payment', { payment_mode: 'MANDATE', client_code: uccOf(client), order_ids: rec.nseId, mandate_id: o.payMandateId });
        const j = r.json || {};
        const ok = /success/i.test(str(j.status));
        rec.payment = { mode: 'MANDATE', mandateId: o.payMandateId, status: ok ? 'requested' : 'failed', remark: blank(j.remark) || (r.json ? '' : readReply(r).message), at: now };
        if (/^https:\/\//i.test(str(j.short_url))) rec.link = str(j.short_url);
        history(rec, who, 'Payment from mandate ' + o.payMandateId + ': ' + (ok ? 'requested' : 'refused') + (rec.payment.remark ? ' — ' + rec.payment.remark : ''));
      } catch (e) {
        rec.payment = { mode: 'MANDATE', mandateId: o.payMandateId, status: 'unknown', remark: e.message, at: now };
        history(rec, who, 'Payment from mandate: NSE did not answer (' + e.message + '). The client can still pay on the link.');
      }
    } else if (o.kind === 'PUR') rec.payment = { mode: 'LINK', status: 'with the client', at: now };
    if (!rec.link) {
      try { const l = await getLink(c, rec); if (l.ok) { rec.link = l.link; history(rec, who, 'Client link from NSE'); } else history(rec, who, 'No client link yet: ' + l.message); }
      catch (e) { history(rec, who, 'No client link yet: ' + e.message); }
    }
  }

  /* ---- placing ---- */
  const recent = new Map();
  function overLimit(uid) {
    const t = Date.now(), list = (recent.get(uid) || []).filter((x) => t - x < 3600 * 1000);
    recent.set(uid, list);
    return list.length >= HOURLY;
  }
  const busyClient = new Set();
  /* An order as the screen shows it. `request` is what NSE was sent; no secret is ever in it. */
  function view(rec) {
    return Object.assign({}, rec, { kindLabel: (KINDS[rec.kind] || {}).label || rec.kind, canCancel: rec.status === 'placed' && !!(KINDS[rec.kind] || {}).cancel });
  }
  function gate(c) {
    const miss = missing(c);
    if (miss.length) return 'NSE MF Invest is not set up yet: ' + miss.join(', ') + ' missing. An administrator fills them in under NSE MF Invest › Settings.';
    if (!c.config.ordersEnabled) return 'Placing orders is turned off. An administrator turns it on under NSE MF Invest › Settings › Allow placing orders.';
    return '';
  }
  async function send(c, rec, o, client, who) {
    const k = KINDS[rec.kind];
    rec.sentAt = new Date().toISOString(); rec.tries = (rec.tries || 0) + 1;
    let r;
    try { r = await nsePost(c, k.path, rec.request, 2); }
    catch (e) {
      rec.status = 'unknown'; rec.remark = e.message + '. NSE may or may not have taken it — use Check on NSE before anything else.';
      history(rec, who, 'Sent; no answer: ' + e.message);
      return;
    }
    const a = readOrderReply(rec.kind, r);
    rec.status = a.status; rec.remark = a.remark || ''; rec.httpStatus = r.status;
    if (a.nseId) rec.nseId = a.nseId;
    if (a.nseId2) rec.nseId2 = a.nseId2;
    history(rec, who, a.status === 'placed' ? 'Placed on NSE: ' + rec.nseId + (rec.nseId2 ? ' / ' + rec.nseId2 : '') : a.status === 'failed' ? 'NSE refused it: ' + rec.remark : 'Not known: ' + rec.remark);
    if (a.status === 'placed') await afterPlaced(c, rec, o, client, who);
  }

  app.get('/api/nse-mf/place/setup', checkApiKey, placer, (req, res) => {
    const c = conn();
    res.set('Cache-Control', 'no-store').json({ ok: true, env: c.config.env === 'live' ? 'live' : 'uat', ordersEnabled: !!c.config.ordersEnabled, ready: !missing(c).length,
      connected: !!c.lastTestOk, blocked: gate(c), admin: req.nseAdmin, myEuin: euinOf(teamMember(req.nseUser.name, req.nseUser.email)),
      defaults: { subBrokerArn: c.config.subBrokerArn || '', subBrokerCode: c.config.subBrokerCode || '', euin: str(c.config.defaultEuin) },
      kinds: Object.entries(KINDS).map(([key, k]) => ({ key, label: k.label })), freq: FREQ, modes: MODES,
      schemes: db.schemes ? { at: db.schemes.at, count: (db.schemes.rows || []).length } : null, hourly: HOURLY });
  });
  app.get('/api/nse-mf/place/clients', checkApiKey, placer, (req, res) => {
    const q = str(req.query.q).toLowerCase();
    const rows = activeClients().filter((c) => seesClient(req.nseUser, c))
      .filter((c) => !q || [clientName(c), uccOf(c), c.email, c.mobile, c.pan].some((v) => str(v).toLowerCase().includes(q)))
      .slice(0, 25).map((c) => ({ id: c.id, name: clientName(c), ucc: uccOf(c), rm: rmLabel(c), branch: c.branch || '' }));
    res.set('Cache-Control', 'no-store').json({ ok: true, rows });
  });
  app.get('/api/nse-mf/place/client/:id', checkApiKey, placer, (req, res) => {
    const c = activeClients().find((x) => x.id === req.params.id);
    if (!c || !seesClient(req.nseUser, c)) return res.status(404).json({ ok: false, message: 'No such client that you can see.' });
    res.set('Cache-Control', 'no-store').json({ ok: true, client: { id: c.id, name: clientName(c), ucc: uccOf(c), rm: rmLabel(c) },
      euin: defaultEuin(req.nseUser, c), mandates: mandatesOf(uccOf(c)), folios: foliosOf(c) });
  });
  app.get('/api/nse-mf/place/schemes', checkApiKey, placer, (req, res) => {
    const words = str(req.query.q).toLowerCase().split(/\s+/).filter(Boolean);
    const rows = (db.schemes && db.schemes.rows) || [];
    const hit = words.length ? rows.filter((s) => { const h = (s.code + ' ' + s.name + ' ' + s.isin + ' ' + s.amc).toLowerCase(); return words.every((w) => h.includes(w)); }) : [];
    res.set('Cache-Control', 'no-store').json({ ok: true, loaded: !!rows.length, at: db.schemes ? db.schemes.at : '', total: hit.length, rows: hit.slice(0, 25) });
  });
  app.post('/api/nse-mf/place/schemes/refresh', checkApiKey, admin, async (req, res) => {
    try {
      const s = await refreshSchemes(req.nseWho);
      db.audit = [{ at: s.at, by: req.nseWho, what: 'Scheme master: ' + s.rows.length + ' schemes' }].concat(db.audit || []).slice(0, 200);
      save();
      res.json({ ok: true, count: s.rows.length, at: s.at, header: s.header, sample: s.rows.slice(0, 3) });
    } catch (e) { res.status(e.code || 500).json({ ok: false, message: e.message }); }
  });
  /* The review step: what would be sent, and what is wrong with it. Nothing goes to NSE. */
  app.post('/api/nse-mf/place/preview', checkApiKey, placer, (req, res) => {
    const o = readForm(req.body || {});
    const client = activeClients().find((x) => x.id === o.clientId) || null;
    const errors = check(o, client, req.nseUser);
    const c = conn();
    res.json({ ok: !errors.length, errors, blocked: gate(c), env: c.config.env === 'live' ? 'live' : 'uat',
      lines: errors.length ? [] : describe(o, client), request: errors.length ? null : build(o, client, '(given when placed)') });
  });
  app.post('/api/nse-mf/place', checkApiKey, placer, async (req, res) => {
    const b = req.body || {};
    const o = readForm(b);
    const client = activeClients().find((x) => x.id === o.clientId) || null;
    const errors = check(o, client, req.nseUser);
    if (errors.length) return res.status(400).json({ ok: false, errors, message: errors.join(' ') });
    if (b.confirm !== true) return res.status(400).json({ ok: false, message: 'Tick that the client asked for this order, then place it.' });
    const c = conn();
    const blocked = gate(c);
    if (blocked) return res.status(409).json({ ok: false, message: blocked });
    const uid = req.nseUser.id || req.nseWho;
    if (overLimit(uid)) return res.status(429).json({ ok: false, message: 'You have placed ' + HOURLY + ' orders in the last hour. Wait a little, or ask an administrator.' });
    const ucc = uccOf(client);
    if (busyClient.has(ucc)) return res.status(409).json({ ok: false, message: 'An order for this client is being sent right now. Wait for it to finish.' });
    busyClient.add(ucc);
    recent.get(uid).push(Date.now());
    const now = new Date().toISOString();
    const id = 'NSO-' + istYmd().replace(/-/g, '').slice(2) + '-' + crypto.randomBytes(3).toString('hex').toUpperCase();
    const muid = 'BOSS' + id.replace(/[^A-Z0-9]/g, '');           // NSE refuses a second order with the same id
    const rec = { id, kind: o.kind, at: now, by: req.nseWho, byId: req.nseUser.id || '', env: c.config.env === 'live' ? 'live' : 'uat',
      clientId: client.id, clientName: clientName(client), ucc, muid, form: o, lines: describe(o, client), request: build(o, client, muid),
      status: 'sending', history: [] };
    db.placed[id] = rec;
    save();
    try {
      await send(c, rec, o, client, req.nseWho);
    } catch (e) {
      console.error('NSE order:', e);
      if (rec.status === 'sending') { rec.status = 'unknown'; rec.remark = e.message; }
    } finally {
      busyClient.delete(ucc);
      db.audit = [{ at: now, by: req.nseWho, what: 'Order ' + id + ' (' + KINDS[o.kind].label + ', ' + ucc + ', ' + rec.env.toUpperCase() + '): ' + rec.status + (rec.nseId ? ' — NSE ' + rec.nseId : '') + (rec.remark ? ' — ' + rec.remark.slice(0, 160) : '') }].concat(db.audit || []).slice(0, 200);
      save();
    }
    try { auditBoss(rec, 'NSE order ' + rec.status, [['NSE MF Invest order', id], ['Kind', KINDS[o.kind].label], ['Client code', ucc], ['Environment', rec.env.toUpperCase()], ['NSE number', rec.nseId || ''], ['NSE said', rec.remark || '']], req.nseWho, now); }
    catch (e) { console.error('NSE order audit:', e.message); }
    const okNow = rec.status === 'placed';
    res.status(okNow ? 200 : rec.status === 'failed' ? 422 : 202).json({ ok: okNow, order: view(rec),
      message: okNow ? KINDS[o.kind].label + ' placed on NSE: ' + rec.nseId + '.' : rec.status === 'failed' ? 'NSE refused the order: ' + rec.remark : rec.remark });
  });

  /* ---- placed orders ---- */
  function mine(req) {
    const list = Object.values(db.placed || {});
    if (req.nseAdmin) return list;
    const seen = new Map(activeClients().map((c) => [c.id, c]));
    return list.filter((r) => r.byId === (req.nseUser.id || '') || seesClient(req.nseUser, seen.get(r.clientId)));
  }
  app.get('/api/nse-mf/placed', checkApiKey, placer, (req, res) => {
    const q = str(req.query.q).toLowerCase();
    let rows = mine(req).sort((a, b) => String(b.at).localeCompare(String(a.at)));
    if (req.query.status) rows = rows.filter((r) => r.status === req.query.status);
    if (q) rows = rows.filter((r) => JSON.stringify([r.id, r.clientName, r.ucc, r.nseId, r.nseId2, r.by, r.lines]).toLowerCase().includes(q));
    // the transaction's present status, as the pulls move it
    const tx = new Map((storeList('transactions') || []).filter((t) => t && t.nsePlacedId).map((t) => [t.nsePlacedId, t]));
    res.set('Cache-Control', 'no-store').json({ ok: true, total: rows.length, rows: rows.slice(0, 300).map((r) => { const v = view(r); const t = tx.get(r.id); if (t) v.txnStatus = t.status; return v; }) });
  });
  function own(req, res) {
    const rec = (db.placed || {})[req.params.id];
    if (!rec || !mine(req).includes(rec)) { res.status(404).json({ ok: false, message: 'No such order.' }); return null; }
    return rec;
  }
  app.post('/api/nse-mf/placed/:id/link', checkApiKey, placer, async (req, res) => {
    const rec = own(req, res); if (!rec) return;
    if (rec.status !== 'placed') return res.status(409).json({ ok: false, message: 'Only a placed order has a client link.' });
    try {
      const l = await getLink(conn(), rec);
      if (!l.ok) return res.status(502).json({ ok: false, message: l.message });
      rec.link = l.link; history(rec, req.nseWho, 'Client link fetched'); save();
      res.json({ ok: true, link: l.link, order: view(rec) });
    } catch (e) { res.status(502).json({ ok: false, message: e.message }); }
  });
  app.post('/api/nse-mf/placed/:id/resend', checkApiKey, placer, async (req, res) => {
    const rec = own(req, res); if (!rec) return;
    if (rec.status !== 'placed') return res.status(409).json({ ok: false, message: 'Only a placed order can be sent to the client again.' });
    try {
      const r = await nsePost(conn(), 'registration/RESEND_COMM', { productType: KINDS[rec.kind].link, productRefId: rec.nseId });
      const j = r.json || {};
      const ok = r.status < 400 && String(j.response_status || '').toUpperCase() === 'S';
      history(rec, req.nseWho, ok ? 'NSE sent the client the link again' : 'Resend refused: ' + (blank(j.error_remark) || readReply(r).message)); save();
      if (!ok) return res.status(502).json({ ok: false, message: 'NSE: “' + (blank(j.error_remark) || readReply(r).message) + '”' });
      res.json({ ok: true, message: 'NSE has sent ' + rec.clientName + ' the email and SMS again.', order: view(rec) });
    } catch (e) { res.status(502).json({ ok: false, message: e.message }); }
  });
  app.post('/api/nse-mf/placed/:id/cancel', checkApiKey, placer, async (req, res) => {
    const rec = own(req, res); if (!rec) return;
    if (rec.status !== 'placed' || !KINDS[rec.kind].cancel) return res.status(409).json({ ok: false, message: 'Only a placed purchase, redemption or switch can be cancelled here.' });
    if ((req.body || {}).confirm !== true) return res.status(400).json({ ok: false, message: 'Confirm the cancellation.' });
    try {
      const r = await nsePost(conn(), 'cancellation/ORDER_CAN', { can_data: [{ client_code: rec.ucc, order_no: rec.nseId, remarks: str((req.body || {}).reason).slice(0, 200) || 'Cancelled from BOSS' }] });
      const row = r.json && Array.isArray(r.json.can_data) ? r.json.can_data[0] : null;
      const ok = !!row && /SUCCESS/i.test(str(row.can_status));
      const said = row ? blank(row.can_remark) || str(row.can_status) : readReply(r).message;
      history(rec, req.nseWho, ok ? 'Cancelled on NSE' : 'Cancel refused: ' + said);
      if (ok) {
        rec.status = 'cancelled'; rec.cancelledAt = new Date().toISOString(); rec.cancelledBy = req.nseWho;
        const txns = storeList('transactions'), t = txns.find((x) => x && x.id === rec.txnId);
        if (t) {
          const W = statusWords();
          const open = (t.attempts || []).slice(-1)[0];
          if (open && !open.rejectedAt) Object.assign(open, { rejectedAt: rec.cancelledAt, reason: 'Cancelled on NSE from BOSS', rejectedBy: req.nseWho });
          delete t.placedAt; delete t.placedOn; t.referenceNo = '';
          t.lastRejectionReason = 'Cancelled on NSE from BOSS'; t.lastRejectedAt = rec.cancelledAt;
          t.status = W.rejected || W.start;
          putList('transactions', txns);
        }
        try { auditBoss(rec, 'NSE order cancelled', [['NSE MF Invest order', rec.id], ['NSE number', rec.nseId]], req.nseWho, rec.cancelledAt); } catch (e) { /* the order is cancelled either way */ }
      }
      db.audit = [{ at: new Date().toISOString(), by: req.nseWho, what: 'Cancel ' + rec.id + ' (NSE ' + rec.nseId + '): ' + (ok ? 'cancelled' : 'refused — ' + said) }].concat(db.audit || []).slice(0, 200);
      save();
      if (!ok) return res.status(502).json({ ok: false, message: 'NSE did not cancel it: “' + said + '”' });
      res.json({ ok: true, message: 'Cancelled on NSE.', order: view(rec) });
    } catch (e) { res.status(502).json({ ok: false, message: e.message + ' — the order may still stand. Check the Orders tab after the next pull.' }); }
  });
  /* An order whose outcome is not known: look for it on NSE by its member_unique_id. */
  app.post('/api/nse-mf/placed/:id/check', checkApiKey, placer, async (req, res) => {
    const rec = own(req, res); if (!rec) return;
    if (rec.status !== 'unknown') return res.status(409).json({ ok: false, message: 'Only an order whose outcome is not known needs checking.' });
    const c = conn();
    // NSE's order reports answer 7 days per request (31 for SIPs): the order's own day, or the last week of it
    const to = istYmd(), sent = istYmd(Date.parse(rec.sentAt || rec.at)), weekAgo = istYmd(Date.now() - 6 * DAY);
    const day = sent < weekAgo && !(rec.kind === 'SIP' || rec.kind === 'XSIP') ? weekAgo : sent;
    let found = null;
    try {
      if (rec.kind === 'SIP' || rec.kind === 'XSIP') {
        const report = rec.kind === 'SIP' ? 'SIP_REG_REPORT' : 'XSIP_REG_REPORT';
        const r = readReply(await nseCall(c, report, Object.assign(rec.kind === 'SIP' ? { sip_reg_id: '' } : { xsip_reg_id: '' }, { client_code: rec.ucc, from_date: toDmy(day), to_date: toDmy(to), member_unique_ids: rec.muid })));
        if (!r.ok) throw new Error(r.message);
        const row = (r.rows || []).find((x) => str(x.member_unique_id) === rec.muid);
        if (row) found = { nseId: str(rec.kind === 'SIP' ? (row.sip_reg_number || row.sip_reg_no) : row.xsip_registration_no) };
      } else {
        for (const report of ['ORDER_STATUS', 'PROV_ORDERS']) {
          const r = readReply(await nseCall(c, report, { from_date: day, to_date: to, trans_type: 'ALL', order_type: 'ALL', sub_order_type: 'ALL', client_code: rec.ucc,
            order_status: '', settlement_type: '', order_ids: '', member_unique_ids: rec.muid }));
          if (!r.ok) throw new Error(r.message);
          const rows = (r.rows || []).filter((x) => str(x.member_unique_id) === rec.muid);
          if (rows.length) {
            const out = rows.find((x) => x.transaction_type !== 'P' || rec.kind !== 'SWITCH') || rows[0];
            const inn = rec.kind === 'SWITCH' ? rows.find((x) => x !== out) : null;
            found = { nseId: str(out.order_id), nseId2: inn ? str(inn.order_id) : '', invalid: /invalid/i.test(str(out.order_status)), remark: str(out.order_remark) };
            break;
          }
        }
      }
    } catch (e) { return res.status(502).json({ ok: false, message: 'Could not ask NSE: ' + e.message }); }
    if (!found || !found.nseId) {
      rec.checkedAt = new Date().toISOString(); rec.notFound = true;
      history(rec, req.nseWho, 'Checked on NSE: no order with id ' + rec.muid); save();
      return res.json({ ok: true, found: false, message: 'NSE has no order with this order’s id (' + rec.muid + '). You can send it again — it goes with the same id, so NSE cannot take it twice.', order: view(rec) });
    }
    rec.nseId = found.nseId; if (found.nseId2) rec.nseId2 = found.nseId2;
    rec.status = found.invalid ? 'failed' : 'placed'; rec.remark = found.remark || (found.invalid ? 'INVALID on NSE' : 'Found on NSE');
    history(rec, req.nseWho, 'Checked on NSE: found ' + rec.nseId + (found.invalid ? ' (invalid)' : ''));
    if (rec.status === 'placed') {
      const client = activeClients().find((x) => x.id === rec.clientId);
      if (client) await afterPlaced(c, rec, rec.form, client, req.nseWho);
    }
    save();
    res.json({ ok: true, found: true, message: 'Found on NSE: ' + rec.nseId + '.', order: view(rec) });
  });
  /* Send again — only after NSE was asked and has no such order; with the same member_unique_id. */
  app.post('/api/nse-mf/placed/:id/retry', checkApiKey, placer, async (req, res) => {
    const rec = own(req, res); if (!rec) return;
    if (rec.status !== 'unknown' || !rec.notFound) return res.status(409).json({ ok: false, message: 'Use Check on NSE first. An order is sent again only when NSE has no record of it.' });
    const c = conn();
    const blocked = gate(c);
    if (blocked) return res.status(409).json({ ok: false, message: blocked });
    const client = activeClients().find((x) => x.id === rec.clientId);
    if (!client || !seesClient(req.nseUser, client)) return res.status(404).json({ ok: false, message: 'The client is no longer there for you.' });
    if (busyClient.has(rec.ucc)) return res.status(409).json({ ok: false, message: 'An order for this client is being sent right now.' });
    busyClient.add(rec.ucc);
    rec.notFound = false;
    try { await send(c, rec, rec.form, client, req.nseWho); }
    finally { busyClient.delete(rec.ucc); save(); }
    res.json({ ok: rec.status === 'placed', order: view(rec), message: rec.status === 'placed' ? 'Placed on NSE: ' + rec.nseId + '.' : rec.remark });
  });

  return { parseSchemes, build, check, readForm, KINDS, FREQ };
}

module.exports = { install, KINDS, FREQ };
