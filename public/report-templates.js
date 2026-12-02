/* =====================================================================
   RIA AI — REPORT TEMPLATES (02-12-2026)

   A report made once is a template. Asked again — "Client Portfolio Report
   for Ramesh Kumar", "same report for Mumbai branch last month" — it is
   prepared again, automatically, from live BOSS records for whoever the
   question names.

   Two kinds of template:
     · a SAMPLE REPORT uploaded to RIA (Excel, CSV, Word, PDF or text): its
       sections and columns are read, each column is matched to a BOSS field
       (the match can be corrected), and the layout is kept as sections;
     · a RIA ANSWER saved with "💾 Save as template": the question is kept,
       with the client, branch, RM or partner it named left as a blank, and
       asked again for whoever is named next time.

   The subject of a template is one client, a branch, an RM, a partner, or
   the whole book (everything the person may see). The period is read from
   the question ("last month", "1 Oct to 30 Nov", "FY 2025-26"); none means
   all dates.

   Nothing here widens what anybody sees: every record is read through the
   same scope the screens use (visibleRecords / riaVisible), so a template a
   colleague shared prepares, for you, only what you may see.

   "Which data does RIA AI use?" — the Data tab of the template manager
   lists every source and field a report (and RIA) can draw on.
   ===================================================================== */
(function(){
'use strict';

/* ---- small helpers ---- */
/* The template dialogs open from the RIA panel, so they sit above it; the
   overlay goes back to its usual place when the dialog closes. */
function onTop(){
  const o = document.getElementById('overlay'); if(!o) return;
  o.classList.add('rpt-top');
  if(o._rptWatch) return;
  /* Only when it is there: removing an absent class still rewrites the attribute, which would wake this again, for ever. */
  o._rptWatch = new MutationObserver(() => { if(!o.classList.contains('show') && o.classList.contains('rpt-top')) o.classList.remove('rpt-top'); });
  o._rptWatch.observe(o, {attributes: true, attributeFilter: ['class']});
}
const N = v => { const n = typeof numVal === 'function' ? numVal(v) : Number(String(v == null ? '' : v).replace(/[^\d.\-]/g, '')); return isFinite(n) ? n : 0; };
const norm = s => String(s == null ? '' : s).toLowerCase().replace(/&/g, ' and ').replace(/[^a-z0-9ऀ-ॿ]+/g, ' ').trim();
const day = v => { const s = String(v || '').slice(0, 10); return /^\d{4}-\d{2}-\d{2}$/.test(s) ? s : ''; };
const live = r => r && !r.deletedAt;
const cName = id => { const c = (DB.clients || []).find(x => x && x.id === id); return c ? (typeof cleanClientName === 'function' ? cleanClientName(c.cmsName || '') : c.cmsName || '') : ''; };
const lName = id => { const l = (DB.leads || []).find(x => x && x.id === id); return l ? ((l.firstName || '') + ' ' + (l.lastName || '')).trim() || l.name || l.id : ''; };
const tName = id => (id && typeof teamName === 'function') ? (teamName(id) || '') : '';
const pName = id => { const p = (DB.pjOnboarding || []).find(x => x && x.id === id); return p ? (typeof pjName === 'function' ? pjName(p) : p.id) : ''; };
const clientOf = id => (DB.clients || []).find(x => x && x.id === id) || null;
const maskPan = v => { const s = String(v || ''); return !s ? '' : (typeof bossMask === 'function' ? bossMask(s, 4) : s.replace(/.(?=.{4})/g, '*')); };
const fmtMoney = v => (typeof money === 'function' ? money(N(v)) : '₹' + Math.round(N(v)).toLocaleString('en-IN'));
const fmtDay = v => { const d = day(v); return d ? (typeof fmtDate === 'function' ? fmtDate(d) : d) : (v || ''); };

/* ---- WHO the report is about ---- */
const KINDS = {
  client:  {label: 'One client',          noun: 'client'},
  branch:  {label: 'A branch',            noun: 'branch'},
  rm:      {label: 'An RM / team member', noun: 'RM'},
  partner: {label: 'A partner',           noun: 'partner'},
  book:    {label: 'The whole book',      noun: ''},
};

/* What a record is "about", for each kind of subject. */
function clientIdOf(r){ return r.clientId || r.client_id || ''; }
function branchOf(r){
  if(r.branch || r.branchName) return r.branch || r.branchName;
  const c = clientOf(clientIdOf(r)); return c ? (c.branch || c.branchName || '') : '';
}
function ownerIdsOf(r){
  const ids = [r.rmName, r.assignedTo, r.assignTo, r.owner, r.createdBy, r.loggedBy].filter(Boolean);
  const c = clientOf(clientIdOf(r)); if(c && c.rmName) ids.push(c.rmName);
  return ids;
}
function partnerOf(r){
  if(r.partnerPobId) return r.partnerPobId;
  const c = clientOf(clientIdOf(r)); return c ? (c.partnerPobId || '') : '';
}
function about(subject, r, key){
  if(!subject || subject.kind === 'book') return true;
  if(subject.kind === 'client') return key === 'clients' || key === 'profile' ? r.id === subject.id : clientIdOf(r) === subject.id;
  if(subject.kind === 'branch'){ const b = norm(branchOf(r)); return !!b && (b === norm(subject.label) || b.indexOf(norm(subject.label)) >= 0 || norm(subject.label).indexOf(b) >= 0); }
  if(subject.kind === 'rm') return ownerIdsOf(r).indexOf(subject.id) >= 0;
  if(subject.kind === 'partner') return partnerOf(r) === subject.id || r.id === subject.id;
  return true;
}

/* ---- WHAT a report can be made of: every source and field ----
   Each field: label (as a report heads it), get(row), type, and the other
   names a sample report might give it (to match an uploaded sample). */
const F = (label, get, type, aliases) => ({label, get, type: type || 'text', aliases: aliases || []});
const SOURCES = {
  profile: {label: 'Client profile', perm: 'CMS', one: true, date: null,
    rows(subject){
      const cs = scoped('clients').filter(c => about(subject, c, 'profile'));
      return cs.slice(0, 1);
    },
    fields: {
      name: F('Client Name', c => cName(c.id), 'text', ['name', 'investor', 'investor name', 'client']),
      id: F('Client ID', c => c.id, 'text', ['client code', 'code', 'ucc']),
      pan: F('PAN', c => maskPan(c.pan || c.panNumber), 'text', ['pan no', 'pan number']),
      mobile: F('Mobile', c => c.mobile || '', 'text', ['phone', 'contact', 'mobile no']),
      email: F('Email', c => c.email || '', 'text', ['e mail', 'mail']),
      dob: F('Date of Birth', c => fmtDay(typeof riaDob === 'function' ? riaDob(c) : (c.dob || c.dateOfBirth)), 'date', ['dob', 'birth date']),
      age: F('Age', c => { const d = typeof riaDob === 'function' ? riaDob(c) : c.dob; const a = d && typeof calcAge === 'function' ? calcAge(d) : null; return a == null ? '' : a; }, 'num', []),
      branch: F('Branch', c => c.branch || c.branchName || '', 'text', ['location', 'office']),
      rm: F('RM', c => tName(c.rmName) || (typeof riaRmOf === 'function' ? riaRmOf(c)[0] : '') || '', 'text', ['relationship manager', 'rm name', 'advisor']),
      category: F('Category', c => c.clientCategory || '', 'text', ['client category', 'segment']),
      risk: F('Risk Profile', c => c.riskProfile || c.iseqCategory || '', 'text', ['risk', 'risk category']),
      kyc: F('KYC Status', c => c.kycStatus || '', 'text', ['kyc']),
      mandate: F('Mandate Status', c => c.mandateStatus || '', 'text', ['mandate']),
      nominee: F('Nominee', c => c.firstNomineeName || '', 'text', ['nominee name']),
      city: F('City', c => c.mailingCity || c.city || '', 'text', []),
      aum: F('Total AUM', c => typeof riaAum === 'function' ? riaAum(c) : N(c.aum), 'money', ['aum', 'current value', 'portfolio value', 'total value', 'market value']),
      sip: F('Monthly SIP', c => typeof riaSip === 'function' ? riaSip(c) : N(c.monthlySip), 'money', ['sip', 'sip amount', 'monthly sip']),
      onboarded: F('Onboarded On', c => fmtDay(c.dateOfOnboarding || c.createdAt), 'date', ['date of onboarding', 'joined', 'since']),
    }},
  holdings: {label: 'Holdings (schemes)', perm: 'CMS', date: null,
    rows(subject){
      const cs = scoped('clients').filter(c => subject && subject.kind === 'client' ? c.id === subject.id : about(subject, c, 'clients'));
      const out = [];
      cs.forEach(c => (typeof riaPositions === 'function' ? riaPositions(c) : []).forEach(p => out.push(Object.assign({_c: c}, p))));
      return out;
    },
    fields: {
      client: F('Client', p => cName(p._c.id), 'text', ['client name', 'investor', 'name']),
      scheme: F('Scheme', p => p.scheme || '', 'text', ['scheme name', 'fund', 'fund name', 'security', 'product', 'instrument']),
      amc: F('AMC', p => p.amc || '', 'text', ['fund house', 'amc name']),
      category: F('Category', p => (p.cat && p.cat.label) || '', 'text', ['scheme category', 'sub category']),
      assetClass: F('Asset Class', p => p.cls || '', 'text', ['asset', 'asset type', 'equity debt']),
      invested: F('Invested', p => N(p.invested), 'money', ['investment', 'amount invested', 'cost', 'purchase value', 'inv cost', 'invested amount']),
      current: F('Current Value', p => N(p.current), 'money', ['current', 'market value', 'value', 'valuation', 'present value', 'aum']),
      gain: F('Gain / Loss', p => N(p.current) - N(p.invested), 'money', ['gain', 'profit', 'p l', 'pnl', 'gain loss', 'unrealised gain', 'notional gain']),
      gainPct: F('Return %', p => N(p.invested) ? Math.round((N(p.current) - N(p.invested)) / N(p.invested) * 1000) / 10 : '', 'pct', ['return', 'abs return', 'absolute return', 'absolute return %', 'growth %']),
      xirr: F('XIRR %', p => p.xirr == null ? '' : p.xirr, 'pct', ['xirr', 'cagr', 'annualised return']),
      start: F('Since', p => fmtDay(p.start), 'date', ['start date', 'purchase date', 'investment date']),
    }},
  sips: {label: 'SIPs', perm: 'CMS', date: s => s.startDate || s.regDate,
    rows(subject){ return scopedList(DB.platformSips).filter(s => about(subject, s)); },
    fields: {
      client: F('Client', s => cName(s.clientId), 'text', ['client name', 'investor', 'name']),
      scheme: F('Scheme', s => s.schemeName || '', 'text', ['scheme name', 'fund', 'fund name']),
      amount: F('SIP Amount', s => N(s.amount || s.monthlyAmount), 'money', ['amount', 'sip', 'instalment', 'installment']),
      frequency: F('Frequency', s => s.frequency || 'Monthly', 'text', ['freq']),
      sipDate: F('SIP Date', s => s.sipDate || '', 'text', ['sip day', 'debit date']),
      start: F('Start Date', s => fmtDay(s.startDate || s.regDate), 'date', ['from', 'start']),
      end: F('End Date', s => fmtDay(s.endDate), 'date', ['to', 'end']),
      status: F('Status', s => s.status || '', 'text', ['sip status']),
      platform: F('Platform', s => s.platform || '', 'text', ['platform name', 'distributor']),
    }},
  transactions: {label: 'Transactions', perm: 'Transactions', date: t => t.initiatedDate || t.createdAt,
    rows(subject){ return scopedList(DB.transactions).filter(t => about(subject, t)); },
    fields: {
      date: F('Date', t => fmtDay(t.initiatedDate || t.createdAt), 'date', ['transaction date', 'txn date', 'trade date']),
      client: F('Client', t => cName(t.clientId), 'text', ['client name', 'investor', 'name']),
      scheme: F('Scheme', t => (t.schemeId && typeof schemeName === 'function') ? schemeName(t.schemeId) : (t.schemeName || ''), 'text', ['scheme name', 'fund']),
      type: F('Type', t => t.transactionType || '', 'text', ['transaction type', 'txn type', 'mode']),
      amount: F('Amount', t => N(t.amount), 'money', ['value', 'txn amount']),
      status: F('Status', t => t.status || '', 'text', []),
    }},
  goals: {label: 'Goals', perm: 'CMS', date: null,
    rows(subject){ return scopedList(DB.clientGoals).filter(g => about(subject, g)); },
    fields: {
      client: F('Client', g => cName(g.clientId), 'text', ['client name', 'name']),
      goal: F('Goal', g => g.name || '', 'text', ['goal name', 'objective']),
      target: F('Target Amount', g => N(g.target), 'money', ['target', 'goal amount', 'corpus']),
      targetDate: F('Target Date', g => fmtDay(g.targetDate), 'date', ['by', 'target year', 'goal date']),
      priority: F('Priority', g => g.priority || '', 'text', []),
      horizon: F('Horizon', g => g.horizon || '', 'text', ['years', 'tenure']),
    }},
  insurance: {label: 'Insurance policies', perm: 'CMS', date: null,
    rows(subject){ return scopedList(typeof insPolicyList === 'function' ? insPolicyList() : DB.insPolicies).filter(p => about(subject, p)); },
    fields: {
      client: F('Client', p => cName(p.clientId), 'text', ['client name', 'policy holder', 'insured']),
      policyNo: F('Policy No', p => p.insPolicyNo || '', 'text', ['policy number', 'policy']),
      company: F('Company', p => p.insCompany === 'Other' ? (p.insCompanyOther || '') : (p.insCompany || ''), 'text', ['insurer', 'insurance company']),
      plan: F('Plan', p => p.insPlanName || '', 'text', ['plan name', 'product']),
      category: F('Category', p => p.insCategory || '', 'text', ['type', 'insurance type']),
      sumAssured: F('Sum Assured', p => N(p.insSumAssured), 'money', ['cover', 'sum insured']),
      premium: F('Premium', p => N(p.insPremium), 'money', ['premium amount']),
      frequency: F('Premium Frequency', p => p.insPremiumFrequency || '', 'text', ['frequency', 'mode']),
      nextDue: F('Next Due', p => fmtDay(p.insNextDueDate), 'date', ['due date', 'renewal date']),
      status: F('Status', p => p.status || '', 'text', []),
    }},
  clients: {label: 'Clients', perm: 'CMS', date: c => c.dateOfOnboarding || c.createdAt,
    rows(subject){ return scoped('clients').filter(c => about(subject, c, 'clients')); },
    fields: {
      name: F('Client Name', c => cName(c.id), 'text', ['name', 'investor', 'client']),
      id: F('Client ID', c => c.id, 'text', ['code', 'ucc']),
      mobile: F('Mobile', c => c.mobile || '', 'text', ['phone']),
      branch: F('Branch', c => c.branch || c.branchName || '', 'text', []),
      rm: F('RM', c => tName(c.rmName) || '', 'text', ['rm name', 'relationship manager']),
      partner: F('Partner', c => pName(c.partnerPobId), 'text', ['partner name', 'sub broker', 'associate']),
      stage: F('Stage', c => typeof stateLabel === 'function' ? stateLabel('CMS', stateOf('CMS', c)) : (c.cmsStage || ''), 'text', ['status', 'cms stage']),
      kyc: F('KYC Status', c => c.kycStatus || '', 'text', ['kyc']),
      aum: F('AUM', c => typeof riaAum === 'function' ? riaAum(c) : N(c.aum), 'money', ['current value', 'portfolio value', 'total aum']),
      sip: F('Monthly SIP', c => typeof riaSip === 'function' ? riaSip(c) : N(c.monthlySip), 'money', ['sip', 'sip book']),
      onboarded: F('Onboarded On', c => fmtDay(c.dateOfOnboarding || c.createdAt), 'date', ['date of onboarding', 'joined']),
    }},
  leads: {label: 'Leads', perm: 'LMS', date: l => l.createdAt,
    rows(subject){ return scoped('leads').filter(l => about(subject, l)); },
    fields: {
      name: F('Lead Name', l => lName(l.id), 'text', ['name', 'prospect']),
      mobile: F('Mobile', l => l.mobile || '', 'text', ['phone']),
      source: F('Source', l => l.source || '', 'text', ['lead source']),
      stage: F('Stage', l => typeof stateLabel === 'function' ? stateLabel('LMS', stateOf('LMS', l)) : (l.status || ''), 'text', ['status']),
      branch: F('Branch', l => l.branch || '', 'text', []),
      rm: F('RM', l => tName(l.assignedTo), 'text', ['assigned to', 'owner']),
      created: F('Created On', l => fmtDay(l.createdAt), 'date', ['date', 'lead date']),
      expectedLumpsum: F('Expected Lumpsum', l => N(l.expectedLumpsum), 'money', ['lumpsum']),
      expectedSip: F('Expected SIP', l => N(l.expectedSip), 'money', []),
    }},
  business: {label: 'Business entries (DBT)', perm: 'Business', date: b => b.entryDate || b.createdAt,
    rows(subject){ return scopedList(DB.businessEntries, b => b.assignedTo || b.createdBy).filter(b => about(subject, b)); },
    fields: {
      date: F('Date', b => fmtDay(b.entryDate || b.createdAt), 'date', ['entry date', 'business date']),
      client: F('Client / Lead', b => b.clientId ? cName(b.clientId) : lName(b.leadId), 'text', ['client', 'name', 'investor']),
      product: F('Product', b => b.product || '', 'text', ['product type']),
      mode: F('Mode', b => b.transactionType || '', 'text', ['type', 'transaction type']),
      amount: F('Amount', b => N(b.amount), 'money', ['business', 'business amount', 'value']),
      rm: F('RM', b => tName(b.assignedTo || b.createdBy), 'text', []),
      branch: F('Branch', b => b.branch || branchOf(b), 'text', []),
    }},
  meetings: {label: 'Meetings', perm: 'Meetings', date: m => m.scheduledDate,
    rows(subject){ return scopedList(DB.meetings, m => m.assignTo).filter(m => about(subject, m)); },
    fields: {
      date: F('Date', m => fmtDay(m.scheduledDate), 'date', ['meeting date']),
      subject: F('Subject', m => m.subject || '', 'text', ['agenda', 'title']),
      type: F('Type', m => m.meetingType || '', 'text', ['meeting type']),
      with: F('With', m => m.clientId ? cName(m.clientId) : lName(m.leadId), 'text', ['client', 'name']),
      status: F('Status', m => m.status || '', 'text', []),
      owner: F('Owner', m => tName(m.assignTo), 'text', ['rm']),
    }},
  reviews: {label: 'Reviews (RMS)', perm: 'RMS', date: r => r.meetingDate || r.createdAt,
    rows(subject){ return scopedList(DB.reviews, r => r.assignTo || r.assignedTo).filter(r => about(subject, r)); },
    fields: {
      client: F('Client', r => cName(r.clientId), 'text', ['client name', 'name']),
      type: F('Review Type', r => r.reviewType || '', 'text', ['type']),
      date: F('Meeting Date', r => fmtDay(r.meetingDate), 'date', ['review date', 'date']),
      stage: F('Stage', r => typeof stateLabel === 'function' ? stateLabel('RMS', stateOf('RMS', r)) : (r.rmsStatus || ''), 'text', ['status']),
      rm: F('RM', r => tName(r.assignTo || r.assignedTo), 'text', []),
    }},
  tasks: {label: 'Service tasks (DST)', perm: 'DST', date: t => t.dueDate || t.createdAt,
    rows(subject){ return scopedList(DB.tasks, t => t.assignTo || t.assignedTo).filter(t => !t.parentTaskId && about(subject, t)); },
    fields: {
      task: F('Task', t => t.taskType || t.title || '', 'text', ['task type', 'title']),
      about: F('Client / Lead', t => t.clientId ? cName(t.clientId) : lName(t.leadId), 'text', ['client', 'name']),
      due: F('Due Date', t => fmtDay(t.dueDate), 'date', ['due']),
      status: F('Status', t => t.overallStatus || t.status || '', 'text', []),
      owner: F('Assigned To', t => tName(t.assignTo || t.assignedTo), 'text', ['owner', 'rm']),
    }},
};

/* The records of a source this person may see, the same way the screens cut them. */
function scoped(key){
  const map = {clients: [DB.clients, r => r.rmName], leads: [DB.leads, r => r.assignedTo]};
  const m = map[key];
  let rows = (m ? m[0] : []) || [];
  if(typeof visibleRecords === 'function') rows = visibleRecords(rows.slice(), m[1], r => r.branch || r.branchName);
  rows = rows.filter(live);
  if(key === 'clients' && typeof riaConsolidate === 'function') rows = riaConsolidate(rows);
  return rows;
}
function scopedList(list, ownerFn){
  const rows = (Array.isArray(list) ? list : []).filter(live);
  /* Rows that hang off a client follow the client: only those of clients this person may see. */
  const seen = new Set(scoped('clients').map(c => c.id));
  return rows.filter(r => {
    const cid = clientIdOf(r);
    if(cid) return seen.has(cid);
    if(typeof visibleRecords === 'function' && ownerFn) return visibleRecords([r], ownerFn, x => x.branch || '').length === 1;
    return true;
  });
}
function mayRead(src){ return !src.perm || typeof can !== 'function' || can(src.perm, 'view'); }

/* ---- the templates BOSS starts with (copied when edited) ---- */
const STARTERS = [
  {id: 'RT-START-CLIENT', builtIn: true, name: 'Client Portfolio Report', kind: 'client', mode: 'sections', triggers: ['portfolio report', 'client report', 'portfolio statement', 'valuation report'],
    sections: [
      {type: 'profile', title: 'Client details', source: 'profile', fields: ['name', 'id', 'pan', 'mobile', 'branch', 'rm', 'risk', 'kyc', 'nominee']},
      {type: 'kpis', title: 'At a glance', items: [{label: 'Total AUM', source: 'profile', agg: 'sum', field: 'aum'}, {label: 'Monthly SIP', source: 'profile', agg: 'sum', field: 'sip'},
        {label: 'Invested', source: 'holdings', agg: 'sum', field: 'invested'}, {label: 'Gain / Loss', source: 'holdings', agg: 'sum', field: 'gain'}, {label: 'Schemes', source: 'holdings', agg: 'count'}]},
      {type: 'table', title: 'Holdings', source: 'holdings', fields: ['scheme', 'category', 'assetClass', 'invested', 'current', 'gain', 'gainPct', 'xirr'], sort: {field: 'current', dir: 'desc'}},
      {type: 'chart', title: 'Asset allocation', source: 'holdings', groupBy: 'assetClass', sum: 'current'},
      {type: 'table', title: 'SIPs', source: 'sips', fields: ['scheme', 'amount', 'frequency', 'sipDate', 'start', 'status']},
      {type: 'table', title: 'Goals', source: 'goals', fields: ['goal', 'target', 'targetDate', 'priority']},
      {type: 'table', title: 'Insurance', source: 'insurance', fields: ['company', 'plan', 'category', 'sumAssured', 'premium', 'nextDue', 'status']},
    ]},
  {id: 'RT-START-BRANCH', builtIn: true, name: 'Branch Business Report', kind: 'branch', mode: 'sections', triggers: ['branch report', 'branch business report', 'branch mis'],
    sections: [
      {type: 'kpis', title: 'At a glance', items: [{label: 'Clients', source: 'clients', agg: 'count'}, {label: 'AUM', source: 'clients', agg: 'sum', field: 'aum'},
        {label: 'Monthly SIP', source: 'clients', agg: 'sum', field: 'sip'}, {label: 'Leads in period', source: 'leads', agg: 'count', period: true}, {label: 'Business in period', source: 'business', agg: 'sum', field: 'amount', period: true}]},
      {type: 'chart', title: 'AUM by RM', source: 'clients', groupBy: 'rm', sum: 'aum'},
      {type: 'table', title: 'Top clients by AUM', source: 'clients', fields: ['name', 'rm', 'stage', 'aum', 'sip'], sort: {field: 'aum', dir: 'desc'}, limit: 25},
      {type: 'table', title: 'Business in the period', source: 'business', fields: ['date', 'client', 'product', 'mode', 'amount', 'rm'], period: true, sort: {field: 'date', dir: 'desc'}},
      {type: 'table', title: 'Leads in the period', source: 'leads', fields: ['name', 'source', 'stage', 'rm', 'created'], period: true},
    ]},
  {id: 'RT-START-RM', builtIn: true, name: 'RM Performance Report', kind: 'rm', mode: 'sections', triggers: ['rm report', 'rm performance', 'rm wise report', 'employee report'],
    sections: [
      {type: 'kpis', title: 'At a glance', items: [{label: 'Clients', source: 'clients', agg: 'count'}, {label: 'AUM', source: 'clients', agg: 'sum', field: 'aum'},
        {label: 'Monthly SIP', source: 'clients', agg: 'sum', field: 'sip'}, {label: 'Business in period', source: 'business', agg: 'sum', field: 'amount', period: true}, {label: 'Meetings in period', source: 'meetings', agg: 'count', period: true}]},
      {type: 'table', title: 'Clients', source: 'clients', fields: ['name', 'branch', 'stage', 'aum', 'sip'], sort: {field: 'aum', dir: 'desc'}},
      {type: 'table', title: 'Business in the period', source: 'business', fields: ['date', 'client', 'product', 'amount'], period: true},
      {type: 'table', title: 'Open tasks', source: 'tasks', fields: ['task', 'about', 'due', 'status'], where: {field: 'status', not: 'Completed'}},
    ]},
  {id: 'RT-START-PARTNER', builtIn: true, name: 'Partner Business Report', kind: 'partner', mode: 'sections', triggers: ['partner report', 'partner business report'],
    sections: [
      {type: 'kpis', title: 'At a glance', items: [{label: 'Clients', source: 'clients', agg: 'count'}, {label: 'AUM', source: 'clients', agg: 'sum', field: 'aum'},
        {label: 'Monthly SIP', source: 'clients', agg: 'sum', field: 'sip'}, {label: 'Leads', source: 'leads', agg: 'count'}, {label: 'Business in period', source: 'business', agg: 'sum', field: 'amount', period: true}]},
      {type: 'table', title: 'Clients brought', source: 'clients', fields: ['name', 'rm', 'stage', 'aum', 'sip'], sort: {field: 'aum', dir: 'desc'}},
      {type: 'table', title: 'Leads', source: 'leads', fields: ['name', 'stage', 'rm', 'created']},
      {type: 'table', title: 'Business in the period', source: 'business', fields: ['date', 'client', 'product', 'amount'], period: true},
    ]},
];

/* ---- the store ---- */
function stored(){ return Array.isArray(DB.reportTemplates) ? DB.reportTemplates : (DB.reportTemplates = []); }
function mine(t){ return t.createdBy === currentUser; }
/* What this person can use: their own, the shared ones, and the starters not replaced by an edited copy. */
function templates(){
  const own = stored().filter(t => live(t) && (mine(t) || t.shared || (typeof isAdmin === 'function' && isAdmin(me()))));
  const replaced = new Set(own.map(t => t.replaces).filter(Boolean));
  return own.concat(STARTERS.filter(s => !replaced.has(s.id)));
}
function byId(id){ return templates().find(t => t.id === id) || null; }
async function persist(t){
  const list = stored(), now = new Date().toISOString();
  const i = list.findIndex(x => x.id === t.id);
  const row = Object.assign({}, t, {updatedAt: now, updatedBy: currentUser});
  delete row.builtIn;
  if(i >= 0) list[i] = row; else list.push(Object.assign({createdAt: now, createdBy: currentUser}, row));
  await save('reportTemplates');
  return row;
}

/* ---- the period ---- */
function periodOf(q){
  const p = typeof riaParsePeriod === 'function' ? riaParsePeriod(q) : null;
  if(p && p.from) return {from: p.from, to: p.to, label: p.label || (p.from + ' to ' + p.to)};
  const m = String(q || '').match(/\bfy\s*(\d{2,4})\s*[-\/]\s*(\d{2,4})\b/i);
  if(m){ const y1 = Number(m[1].length === 2 ? '20' + m[1] : m[1]); return {from: y1 + '-04-01', to: (y1 + 1) + '-03-31', label: 'FY ' + y1 + '-' + String(y1 + 1).slice(2)}; }
  return null;
}
function inPeriod(src, r, period){
  if(!period || !src.date) return true;
  const d = day(src.date(r)); if(!d) return false;
  return d >= period.from && d <= period.to;
}

/* ---- building a report ---- */
function readSource(key, subject, period, sec){
  const src = SOURCES[key];
  if(!src) return {error: 'BOSS has no data called "' + key + '".'};
  if(!mayRead(src)) return {error: 'You do not have permission to view ' + src.label + '.', denied: true};
  let rows = src.rows(subject) || [];
  if(sec && sec.period) rows = rows.filter(r => inPeriod(src, r, period));
  if(sec && sec.where && src.fields[sec.where.field]){
    const g = src.fields[sec.where.field].get, w = sec.where;
    rows = rows.filter(r => { const v = String(g(r) == null ? '' : g(r)); return w.not !== undefined ? v !== w.not : w.is !== undefined ? v === w.is : true; });
  }
  return {src, rows};
}
function cell(f, v){
  if(v == null || v === '') return '';
  if(f.type === 'money') return fmtMoney(v);
  if(f.type === 'pct') return isFinite(Number(v)) ? Number(v).toFixed(1) + '%' : String(v);
  return String(v);
}
function buildSection(sec, subject, period){
  if(sec.type === 'text'){
    return {type: 'text', title: sec.title || '', text: fillText(sec.text || '', subject, period)};
  }
  if(sec.type === 'kpis'){
    const items = (sec.items || []).map(it => {
      const got = readSource(it.source, subject, period, {period: it.period});
      if(got.error) return {label: it.label, value: '—', note: got.denied ? 'no permission' : ''};
      const f = it.field ? got.src.fields[it.field] : null;
      const raw = it.agg === 'count' ? got.rows.length : got.rows.reduce((s, r) => s + N(f ? f.get(r) : 0), 0);
      return {label: it.label, value: it.agg === 'count' ? (typeof riaN === 'function' ? riaN(raw) : String(raw)) : (f && f.type === 'money' ? fmtMoney(raw) : String(Math.round(raw * 100) / 100)), raw};
    });
    return {type: 'kpis', title: sec.title || '', items};
  }
  const got = readSource(sec.source, subject, period, sec);
  if(got.error) return {type: 'note', title: sec.title || '', text: got.error};
  const src = got.src;
  if(sec.type === 'profile'){
    const r = got.rows[0];
    const rows = (sec.fields || []).filter(k => src.fields[k]).map(k => [sec.labels && sec.labels[k] || src.fields[k].label, r ? cell(src.fields[k], src.fields[k].get(r)) : '']);
    return {type: 'profile', title: sec.title || '', rows, empty: !r};
  }
  if(sec.type === 'chart'){
    const g = src.fields[sec.groupBy], v = sec.sum ? src.fields[sec.sum] : null;
    if(!g) return {type: 'note', title: sec.title || '', text: 'This chart groups by a field BOSS does not have.'};
    const map = new Map();
    got.rows.forEach(r => { const k = String(g.get(r) || 'Not recorded'); map.set(k, (map.get(k) || 0) + (v ? N(v.get(r)) : 1)); });
    const items = Array.from(map, ([label, value]) => ({label, value})).sort((a, b) => b.value - a.value).slice(0, 12);
    return {type: 'chart', title: sec.title || '', items, money: !!(v && v.type === 'money')};
  }
  /* a table */
  const keys = (sec.fields || []).filter(k => src.fields[k]);
  let rows = got.rows.slice();
  if(sec.sort && src.fields[sec.sort.field]){
    const sf = src.fields[sec.sort.field].get, dir = sec.sort.dir === 'asc' ? 1 : -1;
    rows.sort((a, b) => { const x = sf(a), y = sf(b); const nx = typeof x === 'number' && typeof y === 'number'; return dir * (nx ? x - y : String(x || '').localeCompare(String(y || ''))); });
  }
  const total = rows.length;
  if(sec.limit) rows = rows.slice(0, sec.limit);
  const cols = keys.map(k => (sec.labels && sec.labels[k]) || src.fields[k].label).concat((sec.extra || []).map(x => x.label));
  const raw = rows.map(r => keys.map(k => src.fields[k].get(r)).concat((sec.extra || []).map(() => '')));
  const shown = rows.map((r, i) => raw[i].map((v, j) => j < keys.length ? cell(src.fields[keys[j]], v) : ''));
  const totals = keys.map(k => src.fields[k].type === 'money' ? fmtMoney(rows.reduce((s, r) => s + N(src.fields[k].get(r)), 0)) : '');
  const hasTotals = keys.some(k => src.fields[k].type === 'money') && rows.length > 1;
  if(hasTotals) totals[0] = totals[0] || 'Total';
  return {type: 'table', title: sec.title || '', cols, rows: shown, raw, total, limited: !!sec.limit && total > rows.length, totals: hasTotals ? totals.concat((sec.extra || []).map(() => '')) : null,
    missing: (sec.extra || []).map(x => x.label)};
}
function fillText(text, subject, period){
  return String(text).replace(/\{\{\s*(subject|client|branch|rm|partner|period|date)\s*\}\}/gi, (m, k) => {
    k = k.toLowerCase();
    if(k === 'period') return period ? period.label : 'all dates';
    if(k === 'date') return new Date().toLocaleDateString('en-IN');
    return subject ? subject.label : '';
  });
}
function buildReport(tpl, subject, period){
  const sections = (tpl.sections || []).map(s => buildSection(s, subject, period));
  return {
    templateId: tpl.id, name: tpl.name, kind: tpl.kind,
    subject: subject ? {kind: subject.kind, id: subject.id || '', label: subject.label || ''} : null,
    title: tpl.name + (subject && subject.label ? ' — ' + subject.label : ''),
    period: period ? period.label : 'All dates', periodRange: period || null,
    builtAt: new Date().toISOString(), builtBy: (typeof me === 'function' && me() && me().name) || currentUser,
    sections,
  };
}

/* ---- WHO a question names ---- */
function branches(){
  const set = new Set();
  ((DB.config && DB.config.branches) || []).forEach(b => b && set.add(String(b)));
  scoped('clients').forEach(c => { const b = c.branch || c.branchName; if(b) set.add(String(b)); });
  return Array.from(set);
}
function people(){ return (DB.team || []).filter(t => live(t) && !t.partnerPobId); }
function partners(){ return (DB.pjOnboarding || []).filter(live).map(p => ({id: p.id, label: pName(p.id)})).filter(p => p.label && p.label !== '—'); }
function wordsIn(q, label){
  const qw = ' ' + norm(q) + ' ', lw = norm(label).replace(/\b(branch|office)\b/g, ' ').replace(/\s+/g, ' ').trim();
  return !!lw && lw.length >= 3 && qw.indexOf(' ' + lw + ' ') >= 0;
}
function findSubjects(kind, q){
  if(kind === 'book') return [{kind: 'book', id: '', label: ''}];
  if(kind === 'branch') return branches().filter(b => wordsIn(q, b)).map(b => ({kind: 'branch', id: b, label: b}));
  if(kind === 'rm') return people().filter(t => t.name && (wordsIn(q, t.name) || (norm(t.name).split(' ')[0].length >= 4 && wordsIn(q, norm(t.name).split(' ')[0]))))
    .map(t => ({kind: 'rm', id: t.id, label: t.name}));
  if(kind === 'partner') return partners().filter(p => wordsIn(q, p.label)).map(p => ({kind: 'partner', id: p.id, label: p.label}));
  if(kind === 'client'){
    const hits = typeof riaNameHits === 'function' ? riaNameHits(q) : null;
    if(!hits || !hits.list || !hits.list.length) return [];
    /* A report must never go to the wrong person: a name-like word in the
       question that the client found does not carry ("ZZ Sita Tempo" finding
       only "ZZ Ravi Tempo") means the client asked for was not found. */
    const own = new Set([].concat(...hits.list.map(c => norm(cName(c.id)).split(' '))));
    const near = (a, b) => a === b || (a.length >= 5 && b.length >= 5 && a[0] === b[0] && (typeof riaEditDistance === 'function' ? riaEditDistance(a, b) <= 1 : false));
    const stray = norm(q).split(' ').filter(w => w.length >= 3 && !NOT_NAME.test(w) && !(typeof RIA_NOT_NAMES !== 'undefined' && RIA_NOT_NAMES.has(w))
      && !Array.from(own).some(o => near(w, o)));
    if(stray.length) return [];
    return hits.list.slice(0, 8).map(c => ({kind: 'client', id: c.id, label: cName(c.id)}));
  }
  return [];
}
const NOT_NAME = /^(last|this|next|month|months|year|years|week|weeks|quarter|today|yesterday|till|from|upto|since|between|and|with|fy\d*|jan\w*|feb\w*|mar\w*|apr\w*|may|jun\w*|jul\w*|aug\w*|sep\w*|oct\w*|nov\w*|dec\w*|\d+\w*|mahine|saal|tak|se|wala|wale|wali|client|clients|investor|mr|mrs|ms|shri|smt|sir|ji|branch|report|reports|statement)$/;
/* The words of a template's name taken out of the question, so they are not mistaken for a client's name. */
function withoutTemplateWords(q, tpl){
  let s = ' ' + norm(q) + ' ';
  [tpl.name].concat(tpl.triggers || []).forEach(p => { const n = norm(p); if(n) s = s.split(' ' + n + ' ').join(' '); });
  ['report', 'template', 'same', 'format', 'prepare', 'make', 'banao', 'bana', 'do', 'dikhao', 'for', 'of', 'ka', 'ki', 'ke', 'the', 'a', 'please', 'generate', 'create', 'send', 'with', 'pdf', 'excel']
    .forEach(w => { s = s.split(' ' + w + ' ').join(' '); });
  return s.replace(/\s+/g, ' ').trim();
}

/* ---- the chat: does a question ask for a template? ---- */
const SAME_RE = /\b(same|similar|isi|wahi|wohi|usi|identical)\b.*\b(report|template|format|layout)\b|\b(report|template)\b.*\b(same|similar|isi|wahi)\b/i;
const MANAGE_RE = /^\s*(show|open|list|manage|my|all)?\s*(report\s+)?templates?\s*$|\b(report templates?|templates? (list|manager))\b/i;
const DATA_RE = /\b(which|what)\b.*\bdata\b.*\b(ria|ai|assistant|report|use|uses|provided|given)\b|\bdata (dictionary|ria uses|provided to ria)\b/i;
function intent(q){
  const t = String(q || '');
  if(DATA_RE.test(t) && !/\bfor\b/.test(t)) return {manage: 'data'};
  if(MANAGE_RE.test(t)) return {manage: 'list'};
  const n = ' ' + norm(t) + ' ';
  let best = null, score = 0;
  templates().forEach(tp => {
    [tp.name].concat(tp.triggers || []).forEach(p => {
      const pn = norm(p); if(!pn || pn.length < 4) return;
      if(n.indexOf(' ' + pn + ' ') >= 0 && pn.length > score){ best = tp; score = pn.length; }
    });
  });
  if(best) return {tpl: best};
  if(SAME_RE.test(t) && state.lastId && byId(state.lastId)) return {tpl: byId(state.lastId), same: true};
  /* The answer to "for which client should I prepare …?": just the name. */
  const turns = (typeof ai !== 'undefined' && ai.turns) || [], prev = turns[turns.length - 2];
  if(prev && prev.kind === 'rpt-ask' && byId(prev.tplId)){
    const tpl = byId(prev.tplId);
    if(findSubjects(tpl.kind, withoutTemplateWords(t, tpl)).length) return {tpl, answer: true, prevQ: prev.q};
  }
  return null;
}
const state = {lastId: '', lastSubject: null};

/* Answer it: build the report, or run the saved question again. Returns {} when done. */
async function chatRun(hit, q){
  if(hit.manage){ openManager(hit.manage === 'data' ? 'data' : 'list'); ai.turns.push({role: 'assistant', content: hit.manage === 'data'
    ? 'Here is every source and field RIA AI can use for answers and reports — open on the **Data RIA AI uses** tab.'
    : 'Your report templates are open. Pick one and press **Prepare**, or ask for it by name: "<template> for <client / branch / RM / partner>".'}); return {}; }
  const tpl = hit.tpl;
  const rest = withoutTemplateWords(q, tpl);
  let subjects = findSubjects(tpl.kind, rest);
  if(!subjects.length && tpl.kind !== 'book' && hit.same && state.lastSubject && state.lastSubject.kind === tpl.kind) subjects = [state.lastSubject];
  if(tpl.kind !== 'book' && !subjects.length){
    const said = norm(rest).split(' ').filter(w => w.length >= 3 && !NOT_NAME.test(w) && !(typeof RIA_NOT_NAMES !== 'undefined' && RIA_NOT_NAMES.has(w))).join(' ');
    const noun = (KINDS[tpl.kind] || {}).noun;
    ai.turns.push({role: 'assistant', kind: 'rpt-ask', tplId: tpl.id, q,
      content: (said ? 'I could not find a ' + noun + ' called “' + said + '” among those you can see. ' : '')
        + 'For which ' + noun + ' should I prepare **' + tpl.name + '**? Say the name — for example "' + exampleFor(tpl.kind) + '".'});
    return {};
  }
  if(subjects.length > 1){
    ai.turns.push({role: 'assistant', kind: 'rpt-pick', tplId: tpl.id, q, options: subjects.slice(0, 8),
      content: subjects.length + ' ' + (KINDS[tpl.kind] || {}).noun + 's match. Which one should **' + tpl.name + '** be for?'});
    return {};
  }
  return prepare(tpl, subjects[0], periodOf(q) || (hit.prevQ ? periodOf(hit.prevQ) : null), q);
}
function exampleFor(kind){
  if(kind === 'client'){ const c = scoped('clients')[0]; return c ? cName(c.id) : 'Ramesh Kumar'; }
  if(kind === 'branch'){ const b = branches()[0]; return b ? b : 'Varanasi branch'; }
  if(kind === 'rm'){ const p = people()[0]; return p ? p.name : 'the RM'; }
  if(kind === 'partner'){ const p = partners()[0]; return p ? p.label : 'the partner'; }
  return '';
}
async function prepare(tpl, subject, period, q){
  state.lastId = tpl.id; state.lastSubject = subject && subject.kind !== 'book' ? subject : state.lastSubject;
  if(tpl.mode === 'question'){
    const ask = String(tpl.question || '').replace(/\{subject\}/g, subject && subject.label ? subject.label : '').replace(/\s+/g, ' ').trim()
      + (period && !/\{period\}/.test(tpl.question || '') && !periodOf(tpl.question) ? ' ' + period.label : '');
    ai.turns.push({role: 'assistant', private: true, content: '📑 Preparing **' + tpl.name + '**' + (subject && subject.label ? ' for **' + subject.label + '**' : '') + ' — the saved question, asked again: "' + ask + '"'});
    return {rerun: ask};
  }
  const rep = buildReport(tpl, subject, period);
  ai.turns.push({role: 'assistant', kind: 'rpt', content: '', report: rep});
  if(typeof logAudit === 'function') logAudit('RIA', tpl.id, 'Report prepared from template', [{field: 'Template', oldValue: '', newValue: tpl.name},
    {field: 'For', oldValue: '', newValue: subject && subject.label ? subject.label : 'the whole book'}]).catch(() => {});
  return {};
}
/* A pick from the list, or a name typed after "for which client?". */
async function pick(ti, k){
  const t = ai.turns[ti]; if(!t || ai.busy) return;
  const tpl = byId(t.tplId), s = (t.options || [])[k]; if(!tpl || !s) return;
  ai.turns.push({role: 'user', content: tpl.name + ' — ' + s.label});
  const out = await prepare(tpl, s, periodOf(t.q), t.q);
  if(out && out.rerun){ rerun(out.rerun); return; }
  aiDrawPanel();
}
function rerun(question){
  const el = document.getElementById('aiInput');
  if(el) el.value = question;
  ai.draft = question;
  ai.busy = false;
  return aiSend();
}

/* ---- the report, in the chat ---- */
function turnHtml(t, ti){
  if(t.kind === 'rpt-pick') return `<div class="ai-turn ai-bot" data-ti="${ti}"><div class="ai-bubble">${aiFormat(t.content)}</div>
    <div class="ria-list">${(t.options || []).map((o, k) => `<button class="ria-sub" onclick="RptTemplates.pick(${ti},${k})">${esc(o.label)}</button>`).join('')}</div></div>`;
  if(t.kind !== 'rpt') return '';
  const r = t.report; if(!r) return '';
  return `<div class="ai-turn ai-bot" data-ti="${ti}"><div class="rpt-card">
    <div class="rpt-head"><div class="rpt-title">📑 ${esc(r.title)}</div>
      <div class="small-note" style="margin:2px 0 0">${esc(r.period)} · prepared ${esc(new Date(r.builtAt).toLocaleString('en-IN'))} for ${esc(r.builtBy)} · only records you may see</div></div>
    ${r.sections.map(sectionHtml).join('')}
    <div class="ria-acts" style="margin-top:8px">
      <button class="quick-chip" onclick="RptTemplates.download(${ti},'pdf')">📄 Download PDF</button>
      <button class="quick-chip" onclick="RptTemplates.download(${ti},'xlsx')">📊 Download Excel (.xlsx)</button>
      <button class="quick-chip" onclick="RptTemplates.download(${ti},'csv')">📑 Download CSV</button>
      <button class="quick-chip" onclick="RptTemplates.openEditor('${esc(r.templateId)}')">✎ Edit template</button>
    </div></div></div>`;
}
function sectionHtml(s){
  const h = s.title ? `<div class="rpt-sec-h">${esc(s.title)}</div>` : '';
  if(s.type === 'text') return `<div class="rpt-sec">${h}<div>${aiFormat(s.text)}</div></div>`;
  if(s.type === 'note') return `<div class="rpt-sec">${h}<div class="small-note" style="margin:0">${esc(s.text)}</div></div>`;
  if(s.type === 'kpis') return `<div class="rpt-sec">${h}<div class="rpt-kpis">${s.items.map(k => `<div class="rpt-kpi"><div class="rpt-kpi-v">${esc(k.value)}</div><div class="rpt-kpi-l">${esc(k.label)}</div>${k.note ? `<div class="small-note" style="margin:0">${esc(k.note)}</div>` : ''}</div>`).join('')}</div></div>`;
  if(s.type === 'profile') return `<div class="rpt-sec">${h}${s.empty ? '<div class="small-note" style="margin:0">No client found for this report.</div>' : `<div class="rpt-prof">${s.rows.map(([k, v]) => `<div><span>${esc(k)}</span><b>${esc(v || '—')}</b></div>`).join('')}</div>`}</div>`;
  if(s.type === 'chart'){
    const max = Math.max(1, ...s.items.map(i => i.value)), tot = s.items.reduce((a, i) => a + i.value, 0) || 1;
    return `<div class="rpt-sec">${h}${s.items.length ? s.items.map(i => `<div class="rpt-bar"><span class="rpt-bar-l">${esc(i.label)}</span><span class="rpt-bar-t"><i style="width:${Math.max(2, Math.round(i.value / max * 100))}%"></i></span><span class="rpt-bar-v">${esc(s.money ? fmtMoney(i.value) : String(i.value))} · ${Math.round(i.value / tot * 100)}%</span></div>`).join('') : '<div class="small-note" style="margin:0">Nothing to chart.</div>'}</div>`;
  }
  if(s.type === 'table'){
    const show = s.rows.slice(0, 30);
    return `<div class="rpt-sec">${h}${s.rows.length ? `<div class="table-wrap" style="max-height:300px;overflow:auto"><table><thead><tr>${s.cols.map(c => `<th>${esc(c)}</th>`).join('')}</tr></thead>
      <tbody>${show.map(r => `<tr>${r.map(v => `<td>${esc(v)}</td>`).join('')}</tr>`).join('')}${s.totals ? `<tr class="rpt-total">${s.totals.map(v => `<td><b>${esc(v)}</b></td>`).join('')}</tr>` : ''}</tbody></table></div>
      <div class="small-note" style="margin:3px 0 0">${s.total} row${s.total === 1 ? '' : 's'}${s.rows.length > show.length ? ' · first ' + show.length + ' shown, every row in the download' : ''}${s.limited ? ' (top ' + s.rows.length + ' of ' + s.total + ')' : ''}${s.missing && s.missing.length ? ' · not in BOSS, left blank: ' + esc(s.missing.join(', ')) : ''}</div>`
      : '<div class="small-note" style="margin:0">Nothing to show for this.</div>'}</div>`;
  }
  return '';
}

/* ---- the downloads ---- */
function fileBase(r){ return String(r.title || 'Report').replace(/[^\w\d \-]+/g, '').trim().replace(/\s+/g, '_').slice(0, 70) + '_' + new Date().toISOString().slice(0, 10); }
function download(ti, fmt){
  const t = ai.turns[ti], r = t && t.report; if(!r) return null;
  const base = fileBase(r);
  const tables = r.sections.filter(s => s.type === 'table');
  if(fmt === 'csv'){
    const parts = [];
    r.sections.forEach(s => {
      if(s.type === 'table') parts.push([s.title].concat([s.cols.join(',')], s.rows.map(x => x.map(v => /[",\n]/.test(v) ? '"' + String(v).replace(/"/g, '""') + '"' : v).join(','))).join('\r\n'));
      if(s.type === 'kpis') parts.push([s.title || 'Summary'].concat(s.items.map(k => '"' + k.label + '","' + k.value + '"')).join('\r\n'));
      if(s.type === 'profile') parts.push([s.title || 'Details'].concat(s.rows.map(([k, v]) => '"' + k + '","' + String(v || '').replace(/"/g, '""') + '"')).join('\r\n'));
    });
    aiDownload(parts.join('\r\n\r\n'), base + '.csv', 'text/csv');
    return {filename: base + '.csv', sections: parts.length};
  }
  if(fmt === 'xlsx'){
    const sheets = [];
    const sum = [];
    r.sections.forEach(s => {
      if(s.type === 'kpis') s.items.forEach(k => sum.push([k.label, k.raw != null ? k.raw : k.value]));
      if(s.type === 'profile') s.rows.forEach(([k, v]) => sum.push([k, v]));
    });
    sheets.push({name: 'Summary', cols: ['Report', r.title], rows: [['Period', r.period], ['Prepared', new Date(r.builtAt).toLocaleString('en-IN')], ['Prepared for', r.builtBy]].concat(sum)});
    tables.forEach(s => sheets.push({name: (s.title || 'Table').slice(0, 31), cols: s.cols, rows: s.raw.map(x => x.map(v => v == null ? '' : v)).concat(s.totals ? [s.totals] : [])}));
    r.sections.filter(s => s.type === 'chart').forEach(s => sheets.push({name: (s.title || 'Chart').slice(0, 31), cols: ['Group', 'Value'], rows: s.items.map(i => [i.label, i.value])}));
    aiDownload(xlsxBuild(sheets), base + '.xlsx', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    return {filename: base + '.xlsx', sheets: sheets.length};
  }
  const blocks = [{t: 'band', text: r.title, sub: r.period}];
  r.sections.forEach(s => {
    if(s.type === 'kpis') blocks.push({t: 'cards', items: s.items.map(k => ({label: k.label, value: k.value}))});
    else if(s.type === 'profile') blocks.push({t: 'panel', title: s.title || 'Details', rows: s.rows.map(([k, v]) => [k, v || '—'])});
    else if(s.type === 'table'){ if(s.title) blocks.push({t: 'h3', text: s.title}); blocks.push({t: 'table', cols: s.cols.map((c, i) => ({label: c, w: i === 0 ? 2 : 1, bold: i === 0})), rows: s.rows.concat(s.totals ? [s.totals] : [])}); }
    else if(s.type === 'chart' && s.items.length) blocks.push({t: 'bars', title: s.title, items: s.items.map(i => ({label: i.label, value: i.value})), money: s.money});
    else if(s.type === 'text' || s.type === 'note') blocks.push({t: 'note', title: s.title, text: s.text});
  });
  const name = base + '.pdf';
  downloadPdf(blocks, name, {title: r.title, footer: typeof RIA_PDF_FOOT === 'string' ? RIA_PDF_FOOT : 'Prepared by RIA AI from live BOSS records.'});
  return {filename: name, blocks: blocks.length};
}

/* ---- saving a RIA answer as a template ----
   The question that gave the answer is kept. The client, branch, RM or
   partner it named becomes {subject}; asking the template for somebody else
   puts their name there and asks RIA again, so every engine RIA has (lists,
   analyses, the advisor, the report builder) answers the template. */
function detectSubject(q){
  for(const kind of ['branch', 'partner', 'rm']){
    const s = findSubjects(kind, q); if(s.length === 1) return Object.assign({said: s[0].label}, s[0]);
  }
  const hits = typeof riaNameHits === 'function' ? riaNameHits(q) : null;
  if(hits && hits.list && hits.list.length) return {kind: 'client', id: hits.list[0].id, label: cName(hits.list[0].id), said: hits.said || cName(hits.list[0].id)};
  return {kind: 'book', id: '', label: '', said: ''};
}
function placeholder(q, said){
  if(!said) return q;
  const words = norm(said).split(' ').filter(w => w.length > 1);
  let out = String(q), first = -1;
  words.forEach(w => {
    const re = new RegExp('\\b' + w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\w*', 'i');
    const m = out.match(re);
    if(m){ if(first < 0) first = m.index; out = out.slice(0, m.index) + '\u0000' + out.slice(m.index + m[0].length); }
  });
  if(first < 0) return q;
  out = out.replace(/\u0000(\s*\u0000)*/, '{subject}').replace(/\s*\u0000/g, '');
  return out.replace(/\s+/g, ' ').trim();
}
function questionFor(ti){
  for(let i = ti - 1; i >= 0; i--){ const t = ai.turns[i]; if(t && t.role === 'user') return t.content; }
  return '';
}
function canSave(t, ti){
  if(!t || t.role === 'user' || t.live || t.private || t.kind === 'rpt' || t.kind === 'rpt-pick' || t.kind === 'rpt-ask') return false;
  return !!(t.table || t.exportReport || t.ui || t.kind === 'ria' || String(t.content || '').length > 80) && !!questionFor(ti);
}
function saveButtonHtml(t, ti){
  return canSave(t, ti) ? `<div class="ai-acts" style="margin-top:4px"><button class="btn sm ghost rpt-save" onclick="RptTemplates.saveAnswer(${ti})" title="Keep this as a report template: ask for it again for any client, branch, RM or partner">💾 Save as template</button></div>` : '';
}
function saveAnswer(ti){
  const q = questionFor(ti); if(!q) return;
  const s = detectSubject(q);
  const tq = placeholder(q, s.said);
  openModal('Save as report template', `
    <div class="small-note" style="margin-top:0">Asked again for anybody else — "<b>${esc(defaultName(q))} for …</b>" — RIA AI prepares this same report from live records.</div>
    <div class="field"><label>Template name</label><input id="rt_name" value="${esc(defaultName(q))}"></div>
    <div class="field"><label>The report is about</label><select id="rt_kind">${Object.keys(KINDS).map(k => `<option value="${k}" ${k === s.kind ? 'selected' : ''}>${esc(KINDS[k].label)}</option>`).join('')}</select></div>
    <div class="field"><label>The question it asks (the name in it becomes {subject})</label><textarea id="rt_q" rows="2">${esc(s.said ? tq : q)}</textarea>
      <div class="small-note" style="margin:3px 0 0">${s.said ? 'Found “' + esc(s.said) + '” in your question and made it {subject}.' : 'Put {subject} where the client, branch, RM or partner’s name goes, or leave it for a whole-book report.'}</div></div>
    <div class="field"><label>Other ways to ask for it (comma separated, optional)</label><input id="rt_trig" placeholder="e.g. monthly review, quarterly statement"></div>
    <label class="row" style="gap:6px;align-items:center"><input type="checkbox" id="rt_shared"> Share with the team (they prepare it with only the records they may see)</label>`,
    `<button class="btn" onclick="closeModal()">Cancel</button><button class="btn primary" id="rt_go" onclick="RptTemplates.saveAnswerGo()">Save template</button>`);
  onTop();
}
function defaultName(q){
  const s = detectSubject(q), base = s.said ? placeholder(q, s.said).replace(/\{subject\}/g, '').replace(/\b(for|of|ka|ki|ke)\s*$/i, '') : q;
  const t = String(base).replace(/[?.!]+$/, '').replace(/\s+/g, ' ').trim();
  return (t.charAt(0).toUpperCase() + t.slice(1)).slice(0, 60) || 'My report';
}
async function saveAnswerGo(){
  const v = id => (document.getElementById(id) || {}).value || '';
  const name = v('rt_name').trim(), kind = v('rt_kind'), question = v('rt_q').trim();
  if(!name || !question){ alert('Give the template a name and a question.'); return; }
  if(kind !== 'book' && question.indexOf('{subject}') < 0){ alert('Put {subject} in the question where the ' + KINDS[kind].noun + '’s name goes.'); return; }
  const row = await persist({id: uid('RPT'), name, kind, mode: 'question', question,
    triggers: v('rt_trig').split(',').map(x => x.trim()).filter(Boolean), shared: !!(document.getElementById('rt_shared') || {}).checked, origin: {type: 'answer', question}});
  closeModal();
  ai.turns.push({role: 'assistant', content: '💾 Saved **' + row.name + '**. Ask "' + row.name + (kind === 'book' ? '' : ' for ' + exampleFor(kind)) + '" — any time, for anybody — and it is prepared again from live records.'});
  aiDrawPanel();
}

/* ---- an uploaded sample report: its sections, its columns, matched to BOSS ---- */
const KIND_HINTS = {
  client: ['scheme', 'folio', 'holdings', 'portfolio', 'pan', 'nominee', 'goal', 'sip', 'xirr', 'invested'],
  branch: ['branch', 'rm wise', 'rm name', 'leads', 'business'],
  rm: ['rm', 'relationship manager', 'employee'],
  partner: ['partner', 'sub broker', 'associate', 'brokerage'],
};
function matchField(label, onlySource){
  const ln = norm(label); if(!ln) return null;
  let best = null, bestScore = 0;
  Object.keys(SOURCES).forEach(sk => {
    if(onlySource && sk !== onlySource) return;
    const fs = SOURCES[sk].fields;
    Object.keys(fs).forEach(fk => {
      const names = [fs[fk].label].concat(fs[fk].aliases).map(norm);
      names.forEach(n => {
        const sc = n === ln ? 3 : (ln.indexOf(n) >= 0 && n.length >= 3) || (n.indexOf(ln) >= 0 && ln.length >= 3) ? 2 : 0;
        if(sc > bestScore){ bestScore = sc; best = {source: sk, field: fk, score: sc}; }
      });
    });
  });
  return best;
}
/* A table in a sample: which source fits most of its columns, and the column-by-column match. */
function tableSection(title, headers){
  const hs = headers.map(h => String(h || '').trim()).filter(Boolean);
  const votes = {};
  /* A row of column headings is a list: never the one-record client profile (that comes from "Name: value" lines). */
  const listy = Object.keys(SOURCES).filter(sk => !SOURCES[sk].one);
  hs.forEach(h => { listy.forEach(sk => { const m = matchField(h, sk); if(m) votes[sk] = (votes[sk] || 0) + m.score; }); });
  const titleN = norm(title);
  listy.forEach(sk => { if(titleN && norm(SOURCES[sk].label).split(' ').some(w => w.length > 3 && titleN.indexOf(w) >= 0)) votes[sk] = (votes[sk] || 0) + 3; });
  const source = Object.keys(votes).sort((a, b) => votes[b] - votes[a])[0] || 'clients';
  const fields = [], labels = {}, extra = [];
  hs.forEach(h => {
    const m = matchField(h, source);
    if(m && fields.indexOf(m.field) < 0){ fields.push(m.field); labels[m.field] = h; }
    else if(!m) extra.push({label: h});
  });
  return {type: 'table', title: title || SOURCES[source].label, source, fields, labels, extra};
}
function guessKind(text){
  const t = norm(text), score = {};
  Object.keys(KIND_HINTS).forEach(k => { score[k] = KIND_HINTS[k].filter(w => t.indexOf(w) >= 0).length; });
  const k = Object.keys(score).sort((a, b) => score[b] - score[a])[0];
  return score[k] ? k : 'book';
}
/* A grid of cells (one sheet, a CSV, a Word table) cut into sections: a header row is
   one with two or more cells that name BOSS fields; the lines above it title it. */
function gridSections(grid, sheetName){
  const out = [];
  let title = sheetName || '';
  for(let i = 0; i < grid.length; i++){
    const row = (grid[i] || []).map(c => String(c == null ? '' : c).trim());
    const filled = row.filter(Boolean);
    if(!filled.length) continue;
    const named = filled.filter(c => !/^[\d.,₹%\-\s]+$/.test(c) && matchField(c)).length;
    if(filled.length >= 2 && named >= 2){
      out.push(tableSection(title, row));
      /* skip the data rows under it */
      while(i + 1 < grid.length && (grid[i + 1] || []).some(c => String(c || '').trim())) i++;
      title = '';
      continue;
    }
    if(filled.length === 2 && matchField(filled[0])){
      /* "Name : Ramesh" — a details line */
      const last = out[out.length - 1];
      const m = matchField(filled[0]);
      if(last && last.type === 'profile' && last.source === m.source) { if(last.fields.indexOf(m.field) < 0){ last.fields.push(m.field); last.labels[m.field] = filled[0]; } }
      else if(m.source === 'profile') out.push({type: 'profile', title: title || 'Details', source: 'profile', fields: [m.field], labels: {[m.field]: filled[0]}});
      continue;
    }
    if(filled.length === 1 && filled[0].length <= 70) title = filled[0];
  }
  return out;
}
async function readSample(file){
  const name = file.name || 'sample', ext = (name.match(/\.([a-z0-9]+)$/i) || [])[1] || '';
  const buf = await file.arrayBuffer();
  let sections = [], text = '';
  if(/^xlsx?$|^xlsm$/i.test(ext)){
    const sheets = await xlsxSheets(buf);
    sheets.forEach(s => { sections = sections.concat(gridSections(s.rows, s.name)); text += ' ' + s.rows.map(r => r.join(' ')).join(' '); });
  } else if(/^csv$/i.test(ext)){
    const t = new TextDecoder().decode(new Uint8Array(buf));
    const grid = t.split(/\r?\n/).map(l => l.split(',').map(c => c.replace(/^"|"$/g, '')));
    sections = gridSections(grid, name.replace(/\.[^.]+$/, '')); text = t;
  } else if(/^docx$/i.test(ext)){
    const zip = await zipRead(buf);
    const xml = await zipEntryText(zip, 'word/document.xml');
    const doc = new DOMParser().parseFromString(xml, 'application/xml');
    const body = doc.getElementsByTagName('w:body')[0] || doc.documentElement;
    let title = '';
    Array.from(body.childNodes).forEach(n => {
      const tx = el => Array.from(el.getElementsByTagName('w:t')).map(x => x.textContent).join('');
      if(n.nodeName === 'w:p'){ const s = tx(n).trim(); if(s){ text += ' ' + s; if(s.length <= 70) title = s; const kv = s.split(/\s*[:：]\s*/); if(kv.length === 2){ const m = matchField(kv[0]); if(m && m.source === 'profile') sections = sections.concat(gridSections([kv], title)); } } }
      if(n.nodeName === 'w:tbl'){
        const grid = Array.from(n.getElementsByTagName('w:tr')).map(tr => Array.from(tr.getElementsByTagName('w:tc')).map(tx));
        text += ' ' + grid.map(r => r.join(' ')).join(' ');
        const secs = gridSections(grid, title); secs.forEach(s => { if(!s.title) s.title = title; }); sections = sections.concat(secs); title = '';
      }
    });
  } else if(/^pdf$/i.test(ext)){
    text = await pdfText(buf);
    sections = gridSections(text.split(/\n/).map(l => l.split(/\s{2,}|\t/)), name.replace(/\.[^.]+$/, ''));
  } else {
    text = new TextDecoder().decode(new Uint8Array(buf));
    sections = gridSections(text.split(/\r?\n/).map(l => l.split(/\t|\s{2,}|\s*[|:]\s*/)), name.replace(/\.[^.]+$/, ''));
  }
  /* the same source twice in a row (two pieces of one table) is one section */
  const merged = [];
  sections.forEach(s => { const p = merged[merged.length - 1]; if(p && p.source === s.source && p.type === s.type && s.type === 'profile'){ s.fields.forEach(f => { if(p.fields.indexOf(f) < 0){ p.fields.push(f); p.labels[f] = s.labels[f]; } }); } else merged.push(s); });
  return {name, sections: merged, kind: guessKind(text + ' ' + merged.map(s => s.source).join(' ')), title: (name.replace(/\.[^.]+$/, '').replace(/[_\-]+/g, ' ').trim() || 'My report')};
}
async function pdfText(buf){
  if(!window.pdfjsLib){
    await new Promise((ok, bad) => { const s = document.createElement('script'); s.src = '/lib/pdfjs/pdf.min.js'; s.onload = ok; s.onerror = () => bad(new Error('The PDF reader could not be loaded.')); document.head.appendChild(s); });
    if(window.pdfjsLib && window.pdfjsLib.GlobalWorkerOptions) window.pdfjsLib.GlobalWorkerOptions.workerSrc = '/lib/pdfjs/pdf.worker.min.js';
  }
  const pdf = await window.pdfjsLib.getDocument({data: new Uint8Array(buf)}).promise;
  const lines = [];
  for(let p = 1; p <= Math.min(pdf.numPages, 10); p++){
    const page = await pdf.getPage(p), tc = await page.getTextContent();
    const rows = new Map();
    tc.items.forEach(it => { const y = Math.round(it.transform[5]); const r = rows.get(y) || []; r.push({x: it.transform[4], s: it.str}); rows.set(y, r); });
    Array.from(rows.keys()).sort((a, b) => b - a).forEach(y => lines.push(rows.get(y).sort((a, b) => a.x - b.x).map(c => c.s).join('   ')));
  }
  return lines.join('\n');
}

/* ---- the manager: the templates, an upload, and the data RIA uses ---- */
const ui = {tab: 'list', draft: null};
function openManager(tab){
  ui.tab = tab || 'list';
  openModal('RIA AI — Report templates', managerHtml(), `<button class="btn" onclick="closeModal()">Close</button>`, {wide: true});
  onTop();
}
function redraw(){ const m = document.getElementById('rtManager'); if(m) m.outerHTML = managerHtml(); }
function managerHtml(){
  const tabs = [['list', 'Templates'], ['upload', 'Upload a sample report'], ['data', 'Data RIA AI uses']];
  return `<div id="rtManager">
    <div class="row" style="gap:6px;margin:0 0 10px;flex-wrap:wrap">${tabs.map(([k, l]) => `<button class="btn sm ${ui.tab === k ? 'primary' : ''}" onclick="RptTemplates.tab('${k}')">${esc(l)}</button>`).join('')}</div>
    ${ui.tab === 'list' ? listHtml() : ui.tab === 'upload' ? uploadHtml() : dataHtml()}</div>`;
}
function listHtml(){
  const all = templates();
  return `<div class="small-note" style="margin-top:0">Ask for any of these in the RIA chat — "<b>&lt;template name&gt; for &lt;client / branch / RM / partner&gt;</b>", with a period if you like ("last month", "FY 2025-26") — and it is prepared from live records. "Same report for …" repeats the last one.</div>
    <div class="table-wrap"><table><thead><tr><th>Template</th><th>About</th><th>Made from</th><th>Shared</th><th></th></tr></thead><tbody>
    ${all.map(t => `<tr data-rt="${esc(t.id)}"><td><b>${esc(t.name)}</b>${(t.triggers || []).length ? `<div class="small-note" style="margin:0">also: ${esc(t.triggers.join(', '))}</div>` : ''}</td>
      <td>${esc((KINDS[t.kind] || {}).label || t.kind)}</td>
      <td>${t.builtIn ? 'BOSS starter' : t.mode === 'question' ? 'A saved RIA answer' : (t.origin && t.origin.file ? 'Sample: ' + esc(t.origin.file) : 'Sections')}</td>
      <td>${t.builtIn ? 'Everyone' : t.shared ? 'Team' : 'Only you'}</td>
      <td><div class="row" style="gap:4px;justify-content:flex-end;flex-wrap:wrap">
        <button class="btn sm primary" onclick="RptTemplates.prepareFrom('${esc(t.id)}')">Prepare</button>
        ${t.mode === 'question' ? '' : `<button class="btn sm" onclick="RptTemplates.openEditor('${esc(t.id)}')">Edit</button>`}
        ${!t.builtIn && (mine(t) || (typeof isAdmin === 'function' && isAdmin(me()))) ? `<button class="btn sm ghost" style="color:var(--danger)" onclick="RptTemplates.remove('${esc(t.id)}')">Delete</button>` : ''}
      </div></td></tr>`).join('')}</tbody></table></div>`;
}
function uploadHtml(){
  return `<div class="small-note" style="margin-top:0">Upload a report you already use — Excel, CSV, Word (.docx), PDF or text. RIA AI reads its sections and columns, matches each column to BOSS data, and keeps the layout. Then "<b>&lt;name&gt; for &lt;client&gt;</b>" prepares the same report for anybody, from live records.</div>
    <div class="field"><label>Sample report</label><input type="file" id="rt_file" accept=".xlsx,.xls,.csv,.docx,.pdf,.txt" onchange="RptTemplates.upload(this.files[0])"></div>
    <div id="rt_upmsg" class="small-note"></div>`;
}
function dataHtml(){
  return `<div class="small-note" style="margin-top:0">Everything RIA AI and its reports can read, by source. Each person sees only the records their role and scope allow; a source you have no permission for is marked.</div>
    ${Object.keys(SOURCES).map(sk => { const s = SOURCES[sk]; return `<div class="rpt-dict"><div class="rpt-sec-h">${esc(s.label)} ${mayRead(s) ? '' : '<span class="badge warn">no permission</span>'} <span class="small-note" style="margin:0">(${esc(sk)})</span></div>
      <div class="small-note" style="margin:0">${Object.keys(s.fields).map(fk => `<span class="rpt-chip" title="${esc(['also matched as: '].concat(s.fields[fk].aliases.join(', ')).join(''))}">${esc(s.fields[fk].label)}</span>`).join(' ')}</div></div>`; }).join('')}`;
}
async function upload(file){
  if(!file) return;
  const msg = document.getElementById('rt_upmsg');
  if(msg) msg.textContent = 'Reading ' + file.name + '…';
  let got;
  try { got = await readSample(file); }
  catch(e){ if(msg) msg.textContent = 'That file could not be read: ' + (e && e.message || e); return; }
  if(!got.sections.length){ if(msg) msg.textContent = 'No table or details matching BOSS data were found in ' + file.name + '. Use a sample with column headings (Scheme, Invested, Current Value, Client, AUM…).'; return; }
  ui.draft = {id: uid('RPT'), name: got.title, kind: got.kind, mode: 'sections', sections: got.sections, triggers: [], shared: false, origin: {type: 'upload', file: got.name}};
  openEditor(null);
}
function prepareFrom(id){
  const tpl = byId(id); if(!tpl) return;
  closeModal();
  if(!ai.open && typeof aiTogglePanel === 'function') aiTogglePanel();
  const el = document.getElementById('aiInput');
  const q = tpl.name + (tpl.kind === 'book' ? '' : ' for ');
  if(el){ el.value = q; el.focus(); } ai.draft = q;
  aiDrawPanel();
}
async function remove(id){
  const t = stored().find(x => x.id === id); if(!t) return;
  if(!confirm('Delete the template "' + t.name + '"? Reports already downloaded are not affected.')) return;
  t.deletedAt = new Date().toISOString(); t.deletedBy = currentUser;
  await save('reportTemplates');
  redraw();
}

/* ---- the editor: name, who it is about, and section by section ---- */
function openEditor(id){
  if(id){
    const t = byId(id); if(!t) return;
    ui.draft = JSON.parse(JSON.stringify(t));
    if(t.builtIn){ ui.draft.id = uid('RPT'); ui.draft.replaces = t.id; delete ui.draft.builtIn; }
  }
  if(!ui.draft) return;
  openModal('Report template — ' + esc(ui.draft.name), editorHtml(), `<button class="btn" onclick="closeModal()">Cancel</button>
    <button class="btn" onclick="RptTemplates.preview()">Preview</button><button class="btn primary" id="rt_save" onclick="RptTemplates.saveDraft()">Save template</button>`, {wide: true});
  onTop();
}
function fieldOptions(source, sel){ const s = SOURCES[source]; return s ? Object.keys(s.fields).map(k => `<option value="${k}" ${k === sel ? 'selected' : ''}>${esc(s.fields[k].label)}</option>`).join('') : ''; }
function editorHtml(){
  const d = ui.draft;
  return `<div id="rtEditor">
    <div class="field-grid">
      <div class="field"><label>Template name</label><input id="rt_e_name" value="${esc(d.name)}" oninput="RptTemplates.set('name', this.value)"></div>
      <div class="field"><label>The report is about</label><select id="rt_e_kind" onchange="RptTemplates.set('kind', this.value)">${Object.keys(KINDS).map(k => `<option value="${k}" ${k === d.kind ? 'selected' : ''}>${esc(KINDS[k].label)}</option>`).join('')}</select></div>
      <div class="field"><label>Other ways to ask for it</label><input id="rt_e_trig" value="${esc((d.triggers || []).join(', '))}" oninput="RptTemplates.set('triggers', this.value)" placeholder="comma separated"></div>
      <div class="field"><label><input type="checkbox" ${d.shared ? 'checked' : ''} onchange="RptTemplates.set('shared', this.checked)"> Share with the team</label></div>
    </div>
    ${d.origin && d.origin.file ? `<div class="small-note">Read from <b>${esc(d.origin.file)}</b>: ${d.sections.length} section(s). Each column is matched to BOSS data below — change any match that is wrong. A column BOSS has no data for is kept, and left blank.</div>` : ''}
    ${(d.sections || []).map((s, i) => sectionEditor(s, i)).join('')}
    <div class="row" style="gap:6px;flex-wrap:wrap;margin-top:8px">
      <button class="btn sm" onclick="RptTemplates.addSection('table')">+ Table</button>
      <button class="btn sm" onclick="RptTemplates.addSection('kpis')">+ Figures</button>
      <button class="btn sm" onclick="RptTemplates.addSection('chart')">+ Chart</button>
      <button class="btn sm" onclick="RptTemplates.addSection('profile')">+ Client details</button>
      <button class="btn sm" onclick="RptTemplates.addSection('text')">+ Text</button>
    </div>
    <div id="rt_preview"></div></div>`;
}
function sectionEditor(s, i){
  const srcSel = `<select onchange="RptTemplates.secSet(${i}, 'source', this.value)">${Object.keys(SOURCES).filter(k => s.type !== 'profile' || SOURCES[k].one).map(k => `<option value="${k}" ${k === s.source ? 'selected' : ''}>${esc(SOURCES[k].label)}</option>`).join('')}</select>`;
  let body = '';
  if(s.type === 'table' || s.type === 'profile'){
    const src = SOURCES[s.source] || {fields: {}};
    body = `<div class="small-note" style="margin:4px 0">Columns (tick to include; the heading can be renamed):</div>
      <div class="rpt-cols">${Object.keys(src.fields).map(k => `<label class="rpt-colpick"><input type="checkbox" ${s.fields.indexOf(k) >= 0 ? 'checked' : ''} onchange="RptTemplates.colToggle(${i}, '${k}', this.checked)">
        <input value="${esc((s.labels && s.labels[k]) || src.fields[k].label)}" onchange="RptTemplates.colLabel(${i}, '${k}', this.value)" style="width:140px"></label>`).join('')}</div>
      ${(s.extra || []).length ? `<div class="small-note" style="margin:4px 0 0">In the sample but not in BOSS (left blank): ${esc(s.extra.map(x => x.label).join(', '))} <button class="btn sm ghost" onclick="RptTemplates.secSet(${i}, 'extra', [])">drop them</button></div>` : ''}
      ${s.type === 'table' ? `<div class="row" style="gap:8px;flex-wrap:wrap;margin-top:4px"><label>Sort by <select onchange="RptTemplates.secSort(${i}, this.value)"><option value="">as read</option>${fieldOptions(s.source, s.sort && s.sort.field)}</select></label>
        <label>Rows <input type="number" min="0" value="${s.limit || ''}" placeholder="all" style="width:70px" onchange="RptTemplates.secSet(${i}, 'limit', Number(this.value) || 0)"></label>
        <label><input type="checkbox" ${s.period ? 'checked' : ''} onchange="RptTemplates.secSet(${i}, 'period', this.checked)"> only the period asked for</label></div>` : ''}`;
  } else if(s.type === 'chart'){
    body = `<div class="row" style="gap:8px;flex-wrap:wrap"><label>Group by <select onchange="RptTemplates.secSet(${i}, 'groupBy', this.value)">${fieldOptions(s.source, s.groupBy)}</select></label>
      <label>Add up <select onchange="RptTemplates.secSet(${i}, 'sum', this.value)"><option value="">count</option>${fieldOptions(s.source, s.sum)}</select></label></div>`;
  } else if(s.type === 'kpis'){
    body = `${(s.items || []).map((it, k) => `<div class="row" style="gap:6px;flex-wrap:wrap;margin:3px 0"><input value="${esc(it.label)}" onchange="RptTemplates.kpiSet(${i}, ${k}, 'label', this.value)" style="width:150px">
      <select onchange="RptTemplates.kpiSet(${i}, ${k}, 'source', this.value)">${Object.keys(SOURCES).map(sk => `<option value="${sk}" ${sk === it.source ? 'selected' : ''}>${esc(SOURCES[sk].label)}</option>`).join('')}</select>
      <select onchange="RptTemplates.kpiSet(${i}, ${k}, 'field', this.value)"><option value="">count</option>${fieldOptions(it.source, it.field)}</select>
      <label><input type="checkbox" ${it.period ? 'checked' : ''} onchange="RptTemplates.kpiSet(${i}, ${k}, 'period', this.checked)"> period</label>
      <button class="btn sm ghost" onclick="RptTemplates.kpiDel(${i}, ${k})">✕</button></div>`).join('')}
      <button class="btn sm ghost" onclick="RptTemplates.kpiAdd(${i})">+ figure</button>`;
  } else if(s.type === 'text'){
    body = `<textarea rows="2" onchange="RptTemplates.secSet(${i}, 'text', this.value)" placeholder="Text; {{subject}}, {{period}} and {{date}} are filled in">${esc(s.text || '')}</textarea>`;
  }
  return `<div class="rpt-edsec" data-sec="${i}"><div class="row" style="gap:6px;align-items:center;flex-wrap:wrap">
      <b>${esc({table: 'Table', kpis: 'Figures', chart: 'Chart', profile: 'Client details', text: 'Text'}[s.type] || s.type)}</b>
      <input value="${esc(s.title || '')}" placeholder="Section title" onchange="RptTemplates.secSet(${i}, 'title', this.value)" style="flex:1;min-width:160px">
      ${s.type === 'kpis' || s.type === 'text' ? '' : srcSel}
      <button class="btn sm ghost" title="Move up" onclick="RptTemplates.secMove(${i}, -1)">↑</button><button class="btn sm ghost" title="Move down" onclick="RptTemplates.secMove(${i}, 1)">↓</button>
      <button class="btn sm ghost" style="color:var(--danger)" onclick="RptTemplates.secDel(${i})">✕</button></div>${body}</div>`;
}
function redrawEditor(){ const e = document.getElementById('rtEditor'); if(e) e.outerHTML = editorHtml(); }
const ed = {
  set(k, v){ if(!ui.draft) return; ui.draft[k] = k === 'triggers' ? String(v).split(',').map(x => x.trim()).filter(Boolean) : v; },
  secSet(i, k, v){
    const s = ui.draft.sections[i]; if(!s) return;
    s[k] = v;
    if(k === 'source'){
      const src = SOURCES[v];
      s.fields = s.type === 'chart' ? [] : (s.fields || []).filter(f => src && src.fields[f]);
      if(s.type === 'chart'){ s.groupBy = Object.keys(src.fields)[0]; s.sum = ''; }
      redrawEditor();
    }
    if(k === 'extra') redrawEditor();
  },
  secSort(i, f){ const s = ui.draft.sections[i]; s.sort = f ? {field: f, dir: (SOURCES[s.source].fields[f] || {}).type === 'money' ? 'desc' : 'asc'} : null; },
  colToggle(i, k, on){ const s = ui.draft.sections[i]; s.fields = s.fields.filter(x => x !== k); if(on) s.fields.push(k); },
  colLabel(i, k, v){ const s = ui.draft.sections[i]; s.labels = s.labels || {}; s.labels[k] = v; },
  secMove(i, d){ const a = ui.draft.sections, j = i + d; if(j < 0 || j >= a.length) return; [a[i], a[j]] = [a[j], a[i]]; redrawEditor(); },
  secDel(i){ ui.draft.sections.splice(i, 1); redrawEditor(); },
  addSection(type){
    const s = type === 'kpis' ? {type, title: 'At a glance', items: [{label: 'Clients', source: 'clients', agg: 'count'}]}
      : type === 'chart' ? {type, title: 'Chart', source: 'holdings', groupBy: 'assetClass', sum: 'current'}
      : type === 'profile' ? {type, title: 'Client details', source: 'profile', fields: ['name', 'id', 'branch', 'rm']}
      : type === 'text' ? {type, title: '', text: ''}
      : {type: 'table', title: 'Table', source: 'clients', fields: ['name', 'aum', 'sip']};
    ui.draft.sections.push(s); redrawEditor();
  },
  kpiSet(i, k, key, v){ const it = ui.draft.sections[i].items[k]; it[key] = v; if(key === 'field') it.agg = v ? 'sum' : 'count'; if(key === 'source'){ it.field = ''; it.agg = 'count'; redrawEditor(); } },
  kpiAdd(i){ ui.draft.sections[i].items.push({label: 'Figure', source: 'clients', agg: 'count'}); redrawEditor(); },
  kpiDel(i, k){ ui.draft.sections[i].items.splice(k, 1); redrawEditor(); },
};
async function saveDraft(){
  const d = ui.draft; if(!d) return;
  d.name = String(d.name || '').trim();
  if(!d.name){ alert('Give the template a name.'); return; }
  if(!(d.sections || []).length){ alert('A template needs at least one section.'); return; }
  const clash = templates().find(t => t.id !== d.id && t.id !== d.replaces && norm(t.name) === norm(d.name));
  if(clash){ alert('There is already a template called "' + clash.name + '". Give this one another name.'); return; }
  const row = await persist(d);
  ui.draft = null;
  closeModal();
  if(ai.open){ ai.turns.push({role: 'assistant', content: '💾 Saved **' + row.name + '**. Ask "' + row.name + (row.kind === 'book' ? '' : ' for ' + exampleFor(row.kind)) + '" and it is prepared from live records.'}); aiDrawPanel(); }
  else alert('Saved "' + row.name + '". Ask for it in the RIA AI chat: "' + row.name + (row.kind === 'book' ? '' : ' for …') + '".');
}
function preview(){
  const d = ui.draft; if(!d) return;
  const subject = d.kind === 'book' ? {kind: 'book', id: '', label: ''} : firstSubject(d.kind);
  const box = document.getElementById('rt_preview'); if(!box) return;
  if(!subject){ box.innerHTML = '<div class="small-note">Nobody to preview this for: there is no ' + esc(KINDS[d.kind].noun) + ' you can see.</div>'; return; }
  const rep = buildReport(d, subject, null);
  box.innerHTML = `<div class="rpt-card" style="margin-top:10px"><div class="rpt-head"><div class="rpt-title">Preview — ${esc(rep.title)}</div></div>${rep.sections.map(sectionHtml).join('')}</div>`;
}
function firstSubject(kind){
  if(kind === 'client'){ const c = scoped('clients').find(x => (typeof riaAum === 'function' ? riaAum(x) : 0) > 0) || scoped('clients')[0]; return c ? {kind, id: c.id, label: cName(c.id)} : null; }
  if(kind === 'branch'){ const b = branches()[0]; return b ? {kind, id: b, label: b} : null; }
  if(kind === 'rm'){ const p = people()[0]; return p ? {kind, id: p.id, label: p.name} : null; }
  if(kind === 'partner'){ const p = partners()[0]; return p ? {kind, id: p.id, label: p.label} : null; }
  return null;
}

window.RptTemplates = Object.assign({
  SOURCES, STARTERS, KINDS, templates, byId, intent, chatRun, prepare, pick, rerun, buildReport, turnHtml, saveButtonHtml, canSave,
  saveAnswer, saveAnswerGo, download, openManager, tab(k){ ui.tab = k; redraw(); }, upload, readSample, gridSections, matchField,
  prepareFrom, remove, openEditor, saveDraft, preview, detectSubject, placeholder, findSubjects, periodOf, state, _ui: ui,
}, ed);
})();
