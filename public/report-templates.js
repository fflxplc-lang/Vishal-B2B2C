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
  department: {label: 'A department',     noun: 'department'},
  book:    {label: 'The whole book',      noun: ''},
};

/* What a record is "about", for each kind of subject. */
function clientIdOf(r){ return r.clientId || r.client_id || ''; }
function branchOf(r){
  if(r.branch || r.branchName) return r.branch || r.branchName;
  if(r.userId && !clientIdOf(r)){ const m = (DB.team || []).find(t => t && t.id === r.userId); if(m) return m.branch || ''; }
  const c = clientOf(clientIdOf(r)); return c ? (c.branch || c.branchName || '') : '';
}
function ownerIdsOf(r){
  const ids = [r.rmName, r.assignedTo, r.assignTo, r.owner, r.createdBy, r.loggedBy, r.userId, r.memberId].filter(Boolean);
  const c = clientOf(clientIdOf(r)); if(c && c.rmName) ids.push(c.rmName);
  return ids;
}
function partnerOf(r){
  if(r.partnerPobId) return r.partnerPobId;
  const c = clientOf(clientIdOf(r)); return c ? (c.partnerPobId || '') : '';
}
function about(subject, r, key){
  if(!subject || subject.kind === 'book') return true;
  if(subject.kind === 'client'){
    if(key === 'clients' || key === 'profile') return r.id === subject.id;
    return subject.ids ? subject.ids.indexOf(clientIdOf(r)) >= 0 : clientIdOf(r) === subject.id;   // a family report: every member's
  }
  if(subject.kind === 'branch'){ const b = norm(branchOf(r)); return !!b && (b === norm(subject.label) || b.indexOf(norm(subject.label)) >= 0 || norm(subject.label).indexOf(b) >= 0); }
  if(subject.kind === 'rm') return ownerIdsOf(r).indexOf(subject.id) >= 0;
  if(subject.kind === 'partner') return partnerOf(r) === subject.id || r.id === subject.id;
  if(subject.kind === 'department') return r.department === subject.label || ownerIdsOf(r).some(id => { const m = (DB.team || []).find(t => t && t.id === id); return m && m.department === subject.label; });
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
      const cs = scoped('clients').filter(c => subject && subject.kind === 'client' ? (subject.ids || [subject.id]).indexOf(c.id) >= 0 : about(subject, c, 'clients'));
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
    rows(subject){
      const recorded = scopedList(DB.clientGoals).filter(g => about(subject, g));
      /* and the goals in the client's financial plan, unless the same goal is recorded */
      const fromPlan = subject && subject.kind === 'client' ? flat(plans(subject), 'goals').filter(g => !recorded.some(r => norm(r.name) === norm(g.name))) : [];
      return recorded.concat(fromPlan);
    },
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
  const own = stored().filter(t => live(t) && (mine(t) || t.shared || t.standard || (typeof isAdmin === 'function' && isAdmin(me()))));
  const replaced = new Set(own.map(t => t.replaces).filter(Boolean));
  return own.concat(STARTERS.filter(s => !replaced.has(s.id)));
}
function byId(id){ return templates().find(t => t.id === id) || null; }
async function persist(t){
  const list = stored(), now = new Date().toISOString();
  const i = list.findIndex(x => x.id === t.id);
  const row = Object.assign({}, t, {updatedAt: now, updatedBy: currentUser});
  delete row.builtIn;
  /* Every saved change is a version; the earlier ones are kept (20) and can be put back. */
  const was = i >= 0 ? list[i] : null;
  if(was && JSON.stringify({n: was.name, k: was.kind, s: was.sections, f: was.family}) !== JSON.stringify({n: row.name, k: row.kind, s: row.sections, f: row.family})){
    row.versions = (was.versions || []).concat([{v: was.version || 1, at: was.updatedAt || was.createdAt, by: was.updatedBy || was.createdBy, name: was.name, kind: was.kind, family: !!was.family, sections: was.sections}]).slice(-20);
    row.version = (was.version || 1) + 1;
  } else if(was){ row.version = was.version || 1; row.versions = was.versions || []; }
  else row.version = row.version || 1;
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
  if(!mayRead(src)){ const out = {error: 'You do not have permission to view ' + src.label + '.', denied: true}; traceRead(key, out, sec); return out; }
  let rows = src.rows(subject) || [];
  if(sec && sec.period) rows = rows.filter(r => inPeriod(src, r, period));
  if(sec && sec.where && src.fields[sec.where.field]){
    const g = src.fields[sec.where.field].get, w = sec.where;
    rows = rows.filter(r => { const v = String(g(r) == null ? '' : g(r)); return w.not !== undefined ? v !== w.not : w.is !== undefined ? v === w.is : true; });
  }
  traceRead(key, {rows}, sec);
  return {src, rows};
}
function cell(f, v){
  if(v == null || v === '') return '';
  if(f.type === 'money') return fmtMoney(v);
  if(f.type === 'pct') return isFinite(Number(v)) ? Number(v).toFixed(1) + '%' : String(v);
  return String(v);
}
function buildSection(sec, subject, period){ const b = buildSection0(sec, subject, period); traceSection(sec, b); return b; }
function buildSection0(sec, subject, period){
  if(sec.title && /\{\{/.test(sec.title)) sec = Object.assign({}, sec, {title: fillText(sec.title, subject, period).replace(/\s+/g, ' ').trim()});
  if(sec.type === 'note') return {type: 'note', title: sec.title || '', text: fillText(sec.text || '', subject, period)};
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
  TRACE = {sources: {}, missing: [], validation: []};
  const sections = (tpl.sections || []).map(s => buildSection(s, subject, period));
  const trace = {templateId: tpl.id, templateName: tpl.name, templateVersion: tpl.version || 1, subject: subject ? {kind: subject.kind, id: subject.id || '', label: subject.label || '', family: !!subject.ids} : null,
    period: period ? period.label : 'All dates', retrievedAt: new Date().toISOString(), sources: Object.values(TRACE.sources), missing: TRACE.missing, validation: TRACE.validation};
  TRACE = null;
  return {trace,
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
  if(kind === 'department') return departments().filter(d => wordsIn(q, d)).map(d => ({kind: 'department', id: d, label: d}));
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
  ['report', 'template', 'same', 'format', 'prepare', 'make', 'banao', 'bana', 'do', 'dikhao', 'for', 'of', 'ka', 'ki', 'ke', 'the', 'a', 'please', 'generate', 'create', 'send', 'with', 'pdf', 'excel',
   'read', 'this', 'that', 'these', 'want', 'need', 'i', 'me', 'my', 'and', 'exact', 'exactly', 'similar', 'like', 'identical', 'attached', 'uploaded', 'above', 'sample', 'document', 'file',
   'plan', 'layout', 'structure', 'type', 'give', 'show', 'kindly', 'also', 'it', 'in', 'as', 'per', 'to', 'is', 'client', 'clients', 'chahiye', 'karo', 'kar', 'de', 'mujhe', 'hai', 'ye', 'yeh', 'isi', 'jaisa', 'jaisi', 'wala', 'wali', 'one', 'same', 'way']
    .forEach(w => { s = s.split(' ' + w + ' ').join(' '); });
  return s.replace(/\s+/g, ' ').trim();
}

/* ---- the chat: does a question ask for a template? ---- */
const SAME_RE = /\b(same|similar|isi|wahi|wohi|usi|identical)\b.*\b(report|template|format|layout)\b|\b(report|template)\b.*\b(same|similar|isi|wahi)\b/i;
const MANAGE_RE = /^\s*(show|open|list|manage|my|all)?\s*(report\s+)?templates?\s*$|\b(report templates?|templates? (list|manager))\b/i;
const DATA_RE = /\b(which|what)\b.*\bdata\b.*\b(ria|ai|assistant|report|use|uses|provided|given)\b|\bdata (dictionary|ria uses|provided to ria)\b/i;
function intent(q){
  const t = String(q || '');
  /* "this report / the same format / exactly like this" with a file attached: the file is the format. */
  const doc = docIntent(t);
  if(doc) return doc;
  if(DATA_RE.test(t) && !/\bfor\b/.test(t)) return {manage: 'data'};
  if(MANAGE_RE.test(t)) return {manage: 'list'};
  if(UPDATE_RE.test(t)) return {update: true};
  const n = ' ' + norm(t) + ' ';
  let best = null, score = 0;
  templates().filter(tp => !tp.archived).forEach(tp => {
    [tp.name].concat(tp.triggers || []).forEach(p => {
      const pn = norm(p); if(!pn || pn.length < 4) return;
      if(n.indexOf(' ' + pn + ' ') >= 0 && pn.length > score){ best = tp; score = pn.length; }
    });
  });
  if(best && BATCH_RE.test(t)) return {tpl: best, batch: true};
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
  if(hit.doc && !hit.tpl) return docRun(hit, q);
  if(hit.update) return updateRun(q);
  if(hit.batch) return batchRun(hit.tpl, q);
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
async function prepare(tpl, subject, period, q, opts){
  state.lastId = tpl.id; state.lastSubject = subject && subject.kind !== 'book' ? subject : state.lastSubject;
  if(tpl.family && subject && subject.kind === 'client') subject = Object.assign({}, subject, {ids: familyIds(subject.id)});
  if(tpl.mode === 'question'){
    const ask = String(tpl.question || '').replace(/\{subject\}/g, subject && subject.label ? subject.label : '').replace(/\s+/g, ' ').trim()
      + (period && !/\{period\}/.test(tpl.question || '') && !periodOf(tpl.question) ? ' ' + period.label : '');
    ai.turns.push({role: 'assistant', private: true, content: '📑 Preparing **' + tpl.name + '**' + (subject && subject.label ? ' for **' + subject.label + '**' : '') + ' — the saved question, asked again: "' + ask + '"'});
    return {rerun: ask};
  }
  const rep = buildReport(tpl, subject, period);
  const prev = opts && opts.previous;
  if(prev) rep.sections.unshift(compareSection(prev, rep));
  await keepRun(rep, tpl, subject, prev ? {previousRunId: prev.id} : null);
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
  if(t.kind === 'rpt-batch') return batchHtml(t, ti);
  if(t.kind !== 'rpt') return '';
  const r = t.report; if(!r) return '';
  return `<div class="ai-turn ai-bot" data-ti="${ti}"><div class="rpt-card">
    <div class="rpt-head"><div class="rpt-title">📑 ${esc(r.title)}</div>
      <div class="small-note" style="margin:2px 0 0">${esc(r.period)} · prepared ${esc(new Date(r.builtAt).toLocaleString('en-IN'))} for ${esc(r.builtBy)} · only records you may see</div></div>
    ${r.sections.map(sectionHtml).join('')}
    ${traceHtml(r)}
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
      : '<div class="small-note" style="margin:0">Nothing to show for this.</div>'}${s.note ? `<div class="small-note" style="margin:3px 0 0">${esc(s.note)}</div>` : ''}</div>`;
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
  const blocks = [{t: 'band', text: r.title, sub: r.period}].concat(pdfBlocks(r));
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
  client: ['scheme', 'folio', 'holdings', 'portfolio', 'pan', 'nominee', 'goal', 'sip', 'xirr', 'invested', 'financial plan', 'net worth', 'insurance', 'retirement', 'family', 'risk profile', 'liabilities'],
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
async function pdfLib(){
  if(!window.pdfjsLib){
    await new Promise((ok, bad) => { const s = document.createElement('script'); s.src = '/lib/pdfjs/pdf.min.js'; s.onload = ok; s.onerror = () => bad(new Error('The PDF reader could not be loaded.')); document.head.appendChild(s); });
    if(window.pdfjsLib && window.pdfjsLib.GlobalWorkerOptions) window.pdfjsLib.GlobalWorkerOptions.workerSrc = '/lib/pdfjs/pdf.worker.min.js';
  }
}
async function pdfText(buf){
  await pdfLib();
  const pdf = await window.pdfjsLib.getDocument({data: new Uint8Array(buf)}).promise;
  const lines = [];
  for(let p = 1; p <= Math.min(pdf.numPages, 60); p++){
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
  const tabs = [['list', 'Templates'], ['history', 'Report history'], ['upload', 'Upload a sample report'], ['data', 'Data RIA AI uses']];
  return `<div id="rtManager">
    <div class="row" style="gap:6px;margin:0 0 10px;flex-wrap:wrap">${tabs.map(([k, l]) => `<button class="btn sm ${ui.tab === k ? 'primary' : ''}" onclick="RptTemplates.tab('${k}')">${esc(l)}</button>`).join('')}</div>
    ${ui.tab === 'list' ? listHtml() : ui.tab === 'history' ? historyHtml() : ui.tab === 'upload' ? uploadHtml() : dataHtml()}</div>`;
}
function listHtml(){
  const cats = Array.from(new Set(templates().map(t => t.category).filter(Boolean)));
  const all = templates().filter(t => (ui.showArchived ? t.archived : !t.archived) && (!ui.cat || t.category === ui.cat));
  const admin = typeof isAdmin === 'function' && isAdmin(me());
  if(ui.versionsOf){ const t = byId(ui.versionsOf); if(t) return versionsHtml(t); }
  return `<div class="small-note" style="margin-top:0">Ask for any of these in the RIA chat — "<b>&lt;template name&gt; for &lt;client / branch / RM / partner&gt;</b>", with a period if you like ("last month", "FY 2025-26") — and it is prepared from live records. "Same report for …" repeats the last one.</div>
    <div class="row" style="gap:6px;flex-wrap:wrap;margin:6px 0"><select onchange="RptTemplates._ui.cat=this.value;RptTemplates.tab('list')"><option value="">All categories</option>${cats.map(c => `<option ${ui.cat === c ? 'selected' : ''}>${esc(c)}</option>`).join('')}</select>
      <label class="small-note"><input type="checkbox" ${ui.showArchived ? 'checked' : ''} onchange="RptTemplates._ui.showArchived=this.checked;RptTemplates.tab('list')"> show archived</label></div>
    <div class="table-wrap"><table id="rtList"><thead><tr><th>Template</th><th>About</th><th>Category</th><th>Made from</th><th>Shared</th><th>Version</th><th></th></tr></thead><tbody>
    ${all.map(t => { const owns = !t.builtIn && (mine(t) || admin); return `<tr data-rt="${esc(t.id)}"><td><b>${esc(t.name)}</b>${t.standard ? ' <span class="badge ok">Company standard</span>' : ''}${(t.tags || []).length ? `<div class="small-note" style="margin:0">${esc(t.tags.join(', '))}</div>` : ''}${(t.triggers || []).length ? `<div class="small-note" style="margin:0">also: ${esc(t.triggers.join(', '))}</div>` : ''}</td>
      <td>${esc((KINDS[t.kind] || {}).label || t.kind)}</td><td>${esc(t.category || '—')}</td>
      <td>${t.builtIn ? 'BOSS starter' : t.mode === 'question' ? 'A saved RIA answer' : (t.origin && t.origin.file ? 'Sample: ' + esc(t.origin.file) : 'Sections')}</td>
      <td>${t.builtIn || t.standard ? 'Everyone' : t.shared ? 'Team' : 'Only you'}</td><td>${t.builtIn ? '—' : 'v' + (t.version || 1)}</td>
      <td><div class="row" style="gap:4px;justify-content:flex-end;flex-wrap:wrap">
        <button class="btn sm primary" onclick="RptTemplates.prepareFrom('${esc(t.id)}')">Prepare</button>
        ${t.mode === 'question' ? '' : `<button class="btn sm" onclick="RptTemplates.openEditor('${esc(t.id)}')">Edit</button>`}
        <button class="btn sm" onclick="RptTemplates.duplicate('${esc(t.id)}')">Duplicate</button>
        ${(t.versions || []).length ? `<button class="btn sm ghost" onclick="RptTemplates._ui.versionsOf='${esc(t.id)}';RptTemplates.tab('list')">Versions</button>` : ''}
        ${owns ? `<button class="btn sm ghost" onclick="RptTemplates.archive('${esc(t.id)}', ${!t.archived})">${t.archived ? 'Restore' : 'Archive'}</button>` : ''}
        ${owns ? `<button class="btn sm ghost" style="color:var(--danger)" onclick="RptTemplates.remove('${esc(t.id)}')">Delete</button>` : ''}
      </div></td></tr>`; }).join('')}</tbody></table></div>`;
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
      <div class="field"><label>Category</label><input id="rt_e_cat" value="${esc(d.category || '')}" oninput="RptTemplates.set('category', this.value)" placeholder="Portfolio, Branch MIS, HR…"></div>
      <div class="field"><label>Tags</label><input id="rt_e_tags" value="${esc((d.tags || []).join(', '))}" oninput="RptTemplates.set('tags', this.value)" placeholder="comma separated"></div>
      ${typeof isAdmin === 'function' && isAdmin(me()) ? `<div class="field"><label><input type="checkbox" ${d.standard ? 'checked' : ''} onchange="RptTemplates.set('standard', this.checked)"> Company standard (everyone may use it)</label></div>` : ''}
      ${d.kind === 'client' ? `<div class="field"><label><input type="checkbox" ${d.family ? 'checked' : ''} onchange="RptTemplates.set('family', this.checked)"> A family report (every member’s records)</label></div>` : ''}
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
      <label class="small-note" title="A required section with no data is flagged on the report"><input type="checkbox" ${s.required ? 'checked' : ''} onchange="RptTemplates.secSet(${i}, 'required', this.checked)"> required</label>
      <button class="btn sm ghost" title="Move up" onclick="RptTemplates.secMove(${i}, -1)">↑</button><button class="btn sm ghost" title="Move down" onclick="RptTemplates.secMove(${i}, 1)">↓</button>
      <button class="btn sm ghost" style="color:var(--danger)" onclick="RptTemplates.secDel(${i})">✕</button></div>${body}</div>`;
}
function redrawEditor(){ const e = document.getElementById('rtEditor'); if(e) e.outerHTML = editorHtml(); }
const ed = {
  set(k, v){ if(!ui.draft) return; ui.draft[k] = k === 'triggers' || k === 'tags' ? String(v).split(',').map(x => x.trim()).filter(Boolean) : v; },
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

/* =====================================================================
   A SAMPLE DOCUMENT AS THE FORMAT — "read this report and prepare the
   exact report for K Kavitha".

   A file attached in the chat (PDF, Word, text, Excel, CSV), or one kept
   earlier, is read for its structure: its headings in order, each one's
   table columns, its "Name: value" lines. Each heading is matched to what
   BOSS knows — the family, income, expenses, assets, loans, net worth,
   insurance and cover, goals, portfolio, SIPs, allocation against the risk
   profile, recommendations, a summary — and the report is prepared for the
   person asked, from their own records, in the sample's order and with the
   sample's own column headings. Written paragraphs about the sample's own
   client are never copied into somebody else's report; a part BOSS has no
   data for says so. The format is saved as a private template, so the next
   time a name alone is enough.
   ===================================================================== */

/* ---- the family and the financial plan behind a client ---- */
function familyIds(id){
  const all = scoped('clients'); const c = all.find(x => x.id === id); if(!c) return [id];
  const head = c.familyHeadLookup && all.some(x => x.id === c.familyHeadLookup) ? c.familyHeadLookup : c.id;
  const ids = all.filter(x => x.id === head || x.familyHeadLookup === head).map(x => x.id);
  if(ids.indexOf(id) < 0) ids.push(id);
  return ids;
}
function subjIds(subject){ return subject && subject.kind === 'client' ? (subject.ids || [subject.id]) : null; }
function familyClients(subject){ const ids = subjIds(subject) || []; return scoped('clients').filter(c => ids.indexOf(c.id) >= 0); }
const annualOf = (amt, mode) => { const m = String(mode || 'Monthly').toLowerCase(); return N(amt) * (/quart/.test(m) ? 4 : /half|semi/.test(m) ? 2 : /year|annual|p\.?a/.test(m) ? 1 : /week/.test(m) ? 52 : 12); };
/* The plan's inputs on the client (or the lead it came from): record.formData[type], dotted keys. */
function planOf(c){
  const pick = r => {
    const fd = r && r.formData && typeof r.formData === 'object' ? r.formData : null; if(!fd) return null;
    const rounds = Array.isArray(r.planRounds) ? r.planRounds : [];
    const type = (rounds.length && rounds[rounds.length - 1].type) || Object.keys(fd)[0];
    return fd[type] || fd[Object.keys(fd)[0]] || null;
  };
  const lead = c.convertedFromLeadId ? (DB.leads || []).find(l => l && l.id === c.convertedFromLeadId) : null;
  const held = pick(c) || pick(lead); if(!held) return null;
  const rows = {};
  Object.keys(held).forEach(k => {
    const m = /^(expenses|loans|income|aspGoals|family|taxes|otherLiab|finAssets\.\w+|nonFin\.\w+)\.(\d+)\.(\w+)$/.exec(k); if(!m) return;
    ((rows[m[1]] = rows[m[1]] || [])[+m[2]] = rows[m[1]][+m[2]] || {})[m[3]] = held[k];
  });
  const list = k => (rows[k] || []).filter(Boolean);
  const ASSET = {bank: 'Bank & cash', small: 'Small savings (PPF, NSC, FD)', other: 'Other financial assets', inv: 'Property & other assets', gold: 'Gold', re: 'Real estate'};
  const assets = [];
  Object.keys(rows).filter(k => /^(finAssets|nonFin)\./.test(k)).forEach(k => {
    const sub = k.split('.')[1];
    list(k).forEach(r => { const v = N(r.value || r.amt || r.cv); if(v) assets.push({clientId: c.id, category: ASSET[sub] || sub, item: r.desc || r.type || ASSET[sub] || sub, value: v}); });
  });
  return {
    clientId: c.id,
    income: list('income').map(r => ({clientId: c.id, source: r.desc || r.type || 'Income', annual: N(r.gross)})).filter(r => r.annual),
    expenses: list('expenses').map(r => ({clientId: c.id, item: r.desc || r.type || 'Expense', mode: r.mode || 'Monthly', amount: N(r.amt)})).filter(r => r.amount),
    loans: list('loans').concat(list('otherLiab')).map(r => ({clientId: c.id, type: r.type || r.desc || 'Loan', outstanding: N(r.out || r.value || r.amt), emi: N(r.emi), rate: N(r.rate), months: N(r.months)})).filter(r => r.outstanding || r.emi),
    dependents: list('family').map(r => ({clientId: c.id, name: r.name || r.fname || r.firstName || '', relation: r.relation || '', dob: r.dob || '', occupation: r.occupation || r.profession || ''})).filter(r => r.name || r.relation),
    goals: list('aspGoals').map(r => ({clientId: c.id, name: r.desc || r.type || 'Goal', target: N(r.pv || r.fv || r.amount), targetDate: r.year ? String(r.year) : '', fromPlan: true})),
    assets,
  };
}
function plans(subject){ return familyClients(subject).map(planOf).filter(Boolean); }
const flat = (arr, k) => [].concat(...arr.map(p => p[k] || []));
/* The policy's three classes (liquid and cash funds are debt), plus hybrid and other as held. */
function policyClass(k){ const s = String(k || '').toLowerCase(); return /equit|elss|index/.test(s) ? 'Equity' : /gold|silver|commodit/.test(s) ? 'Gold' : /debt|liquid|cash|bond|gilt|money|overnight|credit|duration/.test(s) ? 'Debt' : /hybrid|balanced|multi.?asset|arbitrage/.test(s) ? 'Hybrid' : 'Other'; }
function profileKey(p){ const s = String(p || '').toLowerCase(); return /conserv|low|defens/.test(s) ? 'Conservative' : /aggress|high|growth/.test(s) ? 'Aggressive' : /moder|balanc|medium/.test(s) ? 'Moderate' : ''; }
/* Every figure a plan-style report needs, calculated once per report — never by a model. */
function finFacts(subject){
  const cs = familyClients(subject), ps = plans(subject);
  const self = cs.find(c => c.id === (subject && subject.id)) || cs[0] || {};
  const hold = SOURCES.holdings.rows(subject);
  const aum = hold.reduce((s, p) => s + N(p.current), 0), invested = hold.reduce((s, p) => s + N(p.invested), 0);
  const byClass = {}, byPolicy = {};
  hold.forEach(p => { const k = p.cls || 'Other'; byClass[k] = (byClass[k] || 0) + N(p.current); const q = policyClass(k); byPolicy[q] = (byPolicy[q] || 0) + N(p.current); });
  const other = flat(ps, 'assets'), otherTotal = other.reduce((s, a) => s + a.value, 0);
  const bank = other.filter(a => /bank|cash/i.test(a.category)).reduce((s, a) => s + a.value, 0);
  const loans = flat(ps, 'loans');
  const liabilities = loans.reduce((s, l) => s + l.outstanding, 0), emiM = loans.reduce((s, l) => s + l.emi, 0);
  let income = cs.reduce((s, c) => s + N(c.annualIncome), 0);
  if(!income) income = flat(ps, 'income').reduce((s, r) => s + r.annual, 0);
  const expenses = flat(ps, 'expenses').reduce((s, e) => s + annualOf(e.amount, e.mode), 0);
  const ins = SOURCES.insurance.rows(subject).filter(p => !/laps|surrend|matur|cancel|clos/i.test(p.status || ''));
  const kind = p => String((p.insCategory || '') + ' ' + (p.insLifeType || '') + ' ' + (p.insHealthType || '')).toLowerCase();
  const life = ins.filter(p => /life|term|endow|ulip/.test(kind(p))).reduce((s, p) => s + N(p.insSumAssured), 0);
  const health = ins.filter(p => /health|medi/.test(kind(p))).reduce((s, p) => s + N(p.insSumAssured), 0);
  const sip = SOURCES.sips.rows(subject).filter(s => !/cancel|stop|ceas|clos|termin/i.test(s.status || '')).reduce((s, x) => s + N(x.amount || x.monthlyAmount), 0);
  const profile = self.riskProfile || self.iseqCategory || (cs.find(c => c.riskProfile) || {}).riskProfile || '';
  const pk = profileKey(profile), tgt = pk && typeof LEXI_TARGET !== 'undefined' ? LEXI_TARGET[pk] : null;
  const share = k => aum ? Math.round(1000 * (byPolicy[k] || 0) / aum) / 10 : 0;
  const surplus = income ? income - expenses - emiM * 12 : null;
  const out = {members: cs.length, aum, invested, byClass, byPolicy, otherTotal, bank, liabilities, emiM, income, expenses, life, health, sip, profile, pk, tgt,
    totalAssets: aum + otherTotal, networth: aum + otherTotal - liabilities, surplus,
    savingsRate: income && surplus != null ? Math.round(1000 * surplus / income) / 10 : null,
    emergencyMonths: expenses ? Math.round(10 * bank / (expenses / 12)) / 10 : null,
    lifeNeed: income ? income * 10 + liabilities : null, healthNeed: Math.max(500000, cs.length * 500000),
    equity: share('Equity'), debt: share('Debt'), gold: share('Gold'), self};
  out.lifeGap = out.lifeNeed == null ? null : Math.max(0, out.lifeNeed - life);
  out.healthGap = Math.max(0, out.healthNeed - health);
  return out;
}
/* Draft recommendations from the policy rules, for the advisor to review. */
function adviceOf(subject){
  const f = finFacts(subject), out = [];
  const add = (area, text, priority) => out.push({n: out.length + 1, area, text, priority});
  if(!f.profile) add('Risk profile', 'No risk profile is recorded. Complete the risk profile before any investment advice.', 'High');
  if(f.expenses && f.emergencyMonths != null && f.emergencyMonths < 6) add('Emergency fund', 'Keep 6 months of expenses (' + fmtMoney(f.expenses / 2) + ') in liquid funds or savings; ' + fmtMoney(f.bank) + ' is held now.', 'High');
  if(f.lifeGap) add('Life cover', 'Life cover is ' + fmtMoney(f.life) + ' against about ' + fmtMoney(f.lifeNeed) + ' needed (10× income plus loans): add a term plan of about ' + fmtMoney(f.lifeGap) + '.', 'High');
  if(f.healthGap) add('Health cover', 'Health cover is ' + fmtMoney(f.health) + ' for ' + f.members + ' member(s): take it to at least ' + fmtMoney(f.healthNeed) + ' (a family floater or a super top-up).', 'High');
  if(f.income && f.emiM * 12 > f.income * 0.4) add('Loans', 'EMIs take ' + Math.round(100 * f.emiM * 12 / f.income) + '% of income, above 40%: prepay the costliest loan first.', 'Medium');
  if(f.tgt && f.aum){
    const lo = f.tgt.eq[0], hi = f.tgt.eq[1], t = f.tgt.mix[0];
    if(f.equity > hi) add('Asset allocation', 'Equity is ' + f.equity + '%, above the ' + f.pk + ' limit of ' + hi + '%: move about ' + fmtMoney(f.aum * (f.equity - t) / 100) + ' from equity to debt.', 'High');
    else if(f.equity < lo) add('Asset allocation', 'Equity is ' + f.equity + '%, below the ' + f.pk + ' range (' + lo + '–' + hi + '%): add about ' + fmtMoney(f.aum * (t - f.equity) / 100) + ' to equity, staggered through STPs.', 'Medium');
  }
  const goals = SOURCES.goals.rows(subject);
  if(goals.length && !f.sip) add('Goals', goals.length + ' goal(s) recorded and no running SIP: start SIPs matched to each goal’s horizon.', 'Medium');
  if(f.surplus != null && f.surplus > 0 && f.sip * 12 < f.surplus * 0.5) add('Savings', 'About ' + fmtMoney(f.surplus / 12) + ' a month is left after expenses and EMIs; ' + fmtMoney(f.sip) + ' goes into SIPs. Put more of the surplus to work.', 'Medium');
  if(!out.length) add('Review', 'No gap found under the policy rules on the records held. Review the plan once a year or on a life event.', 'Low');
  return out.map(x => Object.assign(x, {status: 'Draft — for the advisor to review'}));
}

/* ---- the sources a plan-style report reads (they appear in "Data RIA AI uses" too) ---- */
Object.assign(SOURCES, {
  family: {label: 'Family members', perm: 'CMS', date: null,
    rows(subject){
      const cs = familyClients(subject), head = (cs.find(c => !c.familyHeadLookup || c.familyHeadLookup === c.id) || cs[0] || {}).id;
      const out = cs.map(c => ({_c: c, name: cName(c.id), relation: c.id === head ? 'Self (head)' : (c.relationshipWithFamilyHead || 'Member'),
        dob: typeof riaDob === 'function' ? riaDob(c) : (c.dob || ''), occupation: c.occupation || c.profession || '', pan: c.pan || c.panNumber || '', risk: c.riskProfile || ''}));
      const names = new Set(out.map(r => norm(r.name)));
      flat(plans(subject), 'dependents').forEach(d => { if(d.name && names.has(norm(d.name))) return; out.push(d); });
      return out;
    },
    fields: {
      name: F('Name', r => r.name || '', 'text', ['member', 'family member', 'member name', 'name of member']),
      relation: F('Relationship', r => r.relation || '', 'text', ['relation', 'relationship with head']),
      dob: F('Date of Birth', r => fmtDay(r.dob), 'date', ['dob', 'birth date']),
      age: F('Age', r => { const a = r.dob && typeof calcAge === 'function' ? calcAge(r.dob) : null; return a == null ? '' : a; }, 'num', ['age years']),
      occupation: F('Occupation', r => r.occupation || '', 'text', ['profession', 'work']),
      pan: F('PAN', r => maskPan(r.pan), 'text', ['pan no']),
      risk: F('Risk Profile', r => r.risk || '', 'text', ['risk']),
    }},
  income: {label: 'Income (financial plan)', perm: 'CMS', date: null,
    rows(subject){
      const rows = flat(plans(subject), 'income');
      if(rows.length) return rows;
      return familyClients(subject).filter(c => N(c.annualIncome)).map(c => ({clientId: c.id, source: 'Annual income', annual: N(c.annualIncome)}));
    },
    fields: {
      member: F('Member', r => cName(r.clientId), 'text', ['earning member', 'name']),
      source: F('Source', r => r.source, 'text', ['income source', 'particulars', 'description', 'income head']),
      monthly: F('Monthly', r => Math.round(r.annual / 12), 'money', ['per month', 'monthly income', 'monthly amount']),
      annual: F('Annual Income', r => r.annual, 'money', ['annual', 'yearly', 'per annum', 'amount', 'gross income', 'income']),
    }},
  expenses: {label: 'Expenses (financial plan)', perm: 'CMS', date: null,
    rows(subject){ return flat(plans(subject), 'expenses'); },
    fields: {
      item: F('Expense', r => r.item, 'text', ['particulars', 'description', 'expense head', 'item', 'head']),
      frequency: F('Frequency', r => r.mode, 'text', ['mode', 'periodicity']),
      amount: F('Amount', r => r.amount, 'money', ['value']),
      monthly: F('Monthly', r => Math.round(annualOf(r.amount, r.mode) / 12), 'money', ['per month', 'monthly expense']),
      annual: F('Annual', r => annualOf(r.amount, r.mode), 'money', ['yearly', 'per annum', 'annual expense']),
    }},
  loans: {label: 'Loans and liabilities (financial plan)', perm: 'CMS', date: null,
    rows(subject){ return flat(plans(subject), 'loans'); },
    fields: {
      type: F('Loan', r => r.type, 'text', ['loan type', 'liability', 'type', 'particulars']),
      outstanding: F('Outstanding', r => r.outstanding, 'money', ['balance', 'outstanding amount', 'principal outstanding', 'amount']),
      emi: F('EMI', r => r.emi, 'money', ['monthly emi', 'instalment']),
      rate: F('Interest Rate %', r => r.rate || '', 'pct', ['rate', 'roi', 'interest']),
      tenure: F('Months Left', r => r.months || '', 'num', ['tenure', 'balance tenure', 'remaining tenure']),
    }},
  assets: {label: 'Assets (portfolio and plan)', perm: 'CMS', date: null,
    rows(subject){
      const f = finFacts(subject), out = [];
      Object.keys(f.byClass).forEach(k => out.push({category: 'Mutual funds & investments', item: k, value: f.byClass[k]}));
      flat(plans(subject), 'assets').forEach(a => out.push(a));
      const tot = out.reduce((s, a) => s + a.value, 0) || 1;
      return out.map(a => Object.assign({share: Math.round(1000 * a.value / tot) / 10}, a));
    },
    fields: {
      category: F('Category', r => r.category, 'text', ['asset class', 'asset category', 'type']),
      item: F('Asset', r => r.item, 'text', ['particulars', 'description', 'asset', 'investment']),
      owner: F('Held by', r => r.clientId ? cName(r.clientId) : 'Family', 'text', ['owner', 'holder', 'member']),
      value: F('Value', r => r.value, 'money', ['current value', 'market value', 'amount', 'present value']),
      share: F('Share %', r => r.share, 'pct', ['share', 'weight', '% of total', 'percentage']),
    }},
  allocation: {label: 'Asset allocation against the risk profile', perm: 'CMS', date: null,
    rows(subject){
      const f = finFacts(subject), t = f.tgt ? {Equity: f.tgt.mix[0], Debt: f.tgt.mix[1], Gold: f.tgt.mix[2]} : {};
      const keys = Array.from(new Set(['Equity', 'Debt', 'Gold'].concat(Object.keys(f.byPolicy))));
      return keys.map(k => { const v = f.byPolicy[k] || 0, sh = f.aum ? Math.round(1000 * v / f.aum) / 10 : 0;
        return {assetClass: k, value: v, share: sh, target: t[k] == null ? '' : t[k], drift: t[k] == null ? '' : Math.round(10 * (sh - t[k])) / 10}; });
    },
    fields: {
      assetClass: F('Asset Class', r => r.assetClass, 'text', ['asset', 'class', 'category']),
      value: F('Current Value', r => r.value, 'money', ['value', 'amount']),
      share: F('Current %', r => r.share, 'pct', ['current allocation', 'actual', 'actual %', 'present']),
      target: F('Target %', r => r.target, 'pct', ['target', 'recommended', 'ideal', 'recommended allocation', 'model']),
      drift: F('Difference', r => r.drift, 'pct', ['drift', 'gap', 'deviation']),
    }},
  networth: {label: 'Net worth, cash flow and cover (calculated)', perm: 'CMS', one: true, date: null,
    rows(subject){ return [finFacts(subject)]; },
    fields: {
      totalAssets: F('Total Assets', f => f.totalAssets, 'money', ['assets', 'total assets']),
      investments: F('Investments (AUM)', f => f.aum, 'money', ['investments', 'aum', 'portfolio value']),
      liabilities: F('Total Liabilities', f => f.liabilities, 'money', ['liabilities', 'loans', 'debts']),
      networth: F('Net Worth', f => f.networth, 'money', ['net worth', 'networth']),
      income: F('Annual Income', f => f.income || '', 'money', ['income', 'gross income']),
      expenses: F('Annual Expenses', f => f.expenses || '', 'money', ['expenses', 'household expenses']),
      emi: F('Annual EMIs', f => f.emiM ? f.emiM * 12 : '', 'money', ['emi', 'loan repayments']),
      surplus: F('Annual Surplus', f => f.surplus == null ? '' : f.surplus, 'money', ['surplus', 'savings', 'investible surplus']),
      savingsRate: F('Savings Rate', f => f.savingsRate == null ? '' : f.savingsRate, 'pct', ['savings ratio']),
      emergencyMonths: F('Emergency Fund (months of expenses)', f => f.emergencyMonths == null ? '' : f.emergencyMonths, 'num', ['emergency fund', 'contingency']),
      monthlySip: F('Monthly SIP', f => f.sip, 'money', ['sip']),
      lifeCover: F('Life Cover Held', f => f.life, 'money', ['life cover', 'life insurance']),
      lifeNeed: F('Life Cover Needed', f => f.lifeNeed == null ? '' : f.lifeNeed, 'money', ['required cover', 'human life value', 'hlv']),
      lifeGap: F('Life Cover Gap', f => f.lifeGap == null ? '' : f.lifeGap, 'money', ['shortfall', 'gap']),
      healthCover: F('Health Cover Held', f => f.health, 'money', ['health cover', 'mediclaim']),
      healthNeed: F('Health Cover Suggested', f => f.healthNeed, 'money', ['required health cover']),
    }},
  riskprofile: {label: 'Risk profile', perm: 'CMS', one: true, date: null,
    rows(subject){ const c = (finFacts(subject).self) || null; return c && c.id ? [c] : []; },
    fields: {
      profile: F('Risk Profile', c => c.riskProfile || c.iseqCategory || 'Not recorded', 'text', ['risk category', 'risk appetite', 'risk tolerance']),
      score: F('Risk Score (ISEQ)', c => c.iseqScore || '', 'num', ['score', 'iseq score']),
      profiledOn: F('Profiled On', c => fmtDay(c.iseqProfileDate), 'date', ['date', 'assessment date']),
      fq: F('Financial Quotient', c => [c.fqScore, c.fqCategory].filter(Boolean).join(' · '), 'text', ['fq', 'fq score']),
      equityRange: F('Equity Allowed', c => { const k = profileKey(c.riskProfile || c.iseqCategory); const t = k && typeof LEXI_TARGET !== 'undefined' ? LEXI_TARGET[k] : null; return t ? t.eq[0] + '–' + t.eq[1] + '% (strategic ' + t.mix[0] + '%)' : ''; }, 'text', ['equity range', 'equity limit']),
    }},
  advice: {label: 'Recommendations (drafts from the policy rules)', perm: 'CMS', date: null,
    rows(subject){ return adviceOf(subject); },
    fields: {
      n: F('#', r => r.n, 'num', ['no', 'sr', 'sr no', 's no']),
      area: F('Area', r => r.area, 'text', ['category', 'head', 'topic', 'goal']),
      text: F('Recommendation', r => r.text, 'text', ['action', 'suggestion', 'what to do', 'details', 'recommended action', 'observation']),
      priority: F('Priority', r => r.priority, 'text', ['urgency', 'importance']),
      status: F('Status', r => r.status, 'text', []),
    }},
});

/* ---- reading the sample: lines (with their size when the file says it), cells, headings ---- */
async function pdfLines(buf, maxPages){
  await pdfLib();
  const pdf = await window.pdfjsLib.getDocument({data: new Uint8Array(buf)}).promise;
  const out = [];
  for(let p = 1; p <= Math.min(pdf.numPages, maxPages || 60); p++){
    const page = await pdf.getPage(p), tc = await page.getTextContent();
    const rows = [];
    tc.items.forEach(it => {
      if(!String(it.str || '').trim()) return;
      const y = it.transform[5], size = Math.abs(it.transform[3]) || it.height || 10;
      let r = rows.find(x => Math.abs(x.y - y) <= Math.max(2, size * 0.3));
      if(!r){ r = {y, items: []}; rows.push(r); }
      r.items.push({x: it.transform[4], w: it.width || 0, s: it.str, size, bold: /bold|black|heavy/i.test(it.fontName || '')});
    });
    rows.sort((a, b) => b.y - a.y).forEach(r => {
      const its = r.items.sort((a, b) => a.x - b.x);
      const cells = []; let cur = '', end = null;
      its.forEach(it => { const gap = end == null ? 0 : it.x - end; if(end != null && gap > it.size * 1.5){ cells.push(cur.trim()); cur = ''; } cur += (cur && gap > it.size * 0.15 && !/\s$/.test(cur) ? ' ' : '') + it.s; end = it.x + it.w; });
      if(cur.trim()) cells.push(cur.trim());
      out.push({t: cells.join('   '), cells, size: Math.max(...its.map(i => i.size)), bold: its.every(i => i.bold), page: p});
    });
  }
  return {lines: out, pages: pdf.numPages};
}
async function docxLines(buf){
  const zip = await zipRead(buf);
  const doc = new DOMParser().parseFromString(await zipEntryText(zip, 'word/document.xml'), 'application/xml');
  const body = doc.getElementsByTagName('w:body')[0] || doc.documentElement, out = [];
  const tx = el => Array.from(el.getElementsByTagName('w:t')).map(x => x.textContent).join('');
  Array.from(body.childNodes).forEach(n => {
    if(n.nodeName === 'w:p'){
      const s = tx(n).trim(); if(!s) return;
      const st = n.getElementsByTagName('w:pStyle')[0], style = st ? st.getAttribute('w:val') || '' : '';
      out.push({t: s, cells: [s], heading: /heading|title/i.test(style), bold: n.getElementsByTagName('w:b').length > 0 && s.length < 80});
    }
    if(n.nodeName === 'w:tbl') Array.from(n.getElementsByTagName('w:tr')).forEach(tr => { const cells = Array.from(tr.getElementsByTagName('w:tc')).map(tx).map(x => x.trim()); if(cells.some(Boolean)) out.push({t: cells.join('   '), cells}); });
  });
  return {lines: out};
}
const cellsOf = l => (l.cells && l.cells.length ? l.cells : String(l.t).split(/\t|\s{3,}|\s*\|\s*/)).map(x => x.trim()).filter(Boolean);
/* What a heading is about. The first that fits wins, so the narrower ones come first. */
const TOPICS = [
  ['disclaimer', /\b(disclaimer|disclosures?|important (information|notice|notes)|terms (and|&) conditions|declaration)\b/],
  ['assumptions', /\b(assumptions?|methodology|basis of (calculation|projection)|inflation)\b/],
  ['recommendations', /\b(recommend\w*|action (plan|points|items)|suggest\w*|next steps|way forward|road ?map|advice|our advice|to do)\b/],
  ['summary', /\b(executive summary|summary|overview|snapshot|at a glance|highlights|key (figures|findings|observations)|dashboard)\b/],
  ['risk', /\b(risk (profile|profiling|appetite|tolerance|assessment|capacity)|iseq|investor profile)\b/],
  ['allocation', /\b(asset allocation|allocation|asset mix|portfolio mix)\b/],
  ['networth', /\b(net ?worth|balance sheet|wealth summary)\b/],
  ['cashflow', /\b(cash ?flows?|surplus|savings (rate|ratio|potential)|income (and|vs|&) expen\w*|budget analysis)\b/],
  ['insurance', /\b(insurance|protection|life cover|term (plan|insurance)|health cover|mediclaim|risk cover|cover analysis)\b/],
  ['liabilities', /\b(liabilit\w*|loans?|debts?|borrowings?|emis?)\b/],
  ['expenses', /\b(expen\w*|spending|outflows?|household budget)\b/],
  ['income', /\b(income|earnings|salary|inflows?)\b/],
  ['goals', /\b(goals?|objectives?|aspirations?|children'?s? (education|marriage)|retirement (plan\w*|corpus|goal))\b/],
  ['sip', /\b(sips?|systematic investment)\b/],
  ['portfolio', /\b(portfolio|holdings?|mutual funds?|schemes?|existing investments?|current investments?|investment details)\b/],
  ['assets', /\b(assets?|investments? summary|what you own)\b/],
  ['family', /\b(family|household|dependents?|members?)\b/],
  ['personal', /\b(personal (details|information|profile)|client (details|profile|information)|investor details|about (you|the client)|kyc|profile)\b/],
  ['tax', /\b(tax\w*|80c|capital gains)\b/],
];
function topicOf(title){ const t = norm(title); const hit = TOPICS.find(([, re]) => re.test(t)); return hit ? hit[0] : null; }
function headingOf(l, median){
  const raw = String(l.t || '').replace(/\s{2,}/g, ' ').trim();
  if(raw.length < 3 || raw.length > 80) return null;
  if(/\d[\d,]{3,}|₹|rs\.?\s*\d/i.test(raw)) return null;                 // an amount: a table row, not a heading
  const num = /^(?:section\s+|part\s+)?(\d{1,2}(?:\.\d{1,2})*|[IVX]{1,4}|[A-H])[.)]?\s+(.+)$/i.exec(raw);
  const body = (num && /^[A-Za-z]/.test(num[2]) ? num[2] : raw).replace(/[:\-–—]+$/, '').trim();
  const words = body.split(' ').length;
  if(words > 10 || /[.,;]$/.test(body)) return null;
  const big = l.size && median && l.size >= median * 1.18;
  const caps = /[A-Z]{3}/.test(body) && body === body.toUpperCase();
  const topic = topicOf(body);
  if(l.heading || big || (l.bold && words <= 8) || (num && /^[A-Z]/.test(body) && words <= 8) || caps || (topic && words <= 5 && /^[A-Z]/.test(body))) return {title: body, topic};
  return null;
}
/* The words of a file name that name the report, kept; the rest (the sample's own client) dropped. */
const REPORT_WORDS = /^(financial|finance|plan|planning|report|portfolio|statement|review|summary|family|analysis|wealth|investment|investments|insurance|goal|goals|retirement|tax|valuation|holding|holdings|cash|flow|net|worth|mis|business|performance|branch|rm|partner|monthly|quarterly|annual|yearly|risk|profile|advisory|proposal|health|check|comprehensive|personal|client|sip|mutual|fund|funds|assessment|blueprint|roadmap|of|and|the|for)$/i;
function nameFrom(file){
  const base = String(file || '').replace(/\.[^.]+$/, '').replace(/[_\-]+/g, ' ').replace(/\s+/g, ' ').trim();
  const kept = base.split(' ').filter(w => REPORT_WORDS.test(w) && !/^(of|and|the|for)$/i.test(w));
  return {name: kept.length ? kept.map(w => w[0].toUpperCase() + w.slice(1).toLowerCase()).join(' ') : (base || 'Report from a sample'),
    others: base.split(' ').filter(w => !REPORT_WORDS.test(w) && w.length >= 3 && !/^\d+$/.test(w))};
}
const DISCLAIMER = 'This report is prepared for {{subject}} from the records held in BOSS on {{date}}. Mutual fund investments are subject to market risks; read all scheme-related documents carefully. Past performance does not guarantee future returns. The recommendations are drafts for the advisor’s review — they become advice only when the advisor approves and shares them.';
const ASSUMPTIONS = 'Figures are the latest in BOSS: holdings at their last valuation, income, expenses, loans and assets as entered in the financial plan, and insurance as recorded. Life cover needed is taken as 10× annual income plus outstanding loans; health cover suggested is ₹5 lakh per member; the emergency fund is 6 months of expenses; the allocation target is the firm’s policy for the client’s risk profile.';
/* One heading of the sample -> the sections BOSS prepares for it (a client report). */
function recipe(topic, title, cols, tables){
  const table = (source, fields, extra) => {
    let use = cols && cols.length >= 2 ? cols : null;
    if(!use && tables && tables.length){
      const best = tables.map(tb => ({tb, n: (tb.headers || []).filter(h => matchField(h, source)).length})).sort((a, b) => b.n - a.n)[0];
      if(best && best.n >= 2) use = best.tb.headers;
    }
    if(use){
      const fs = [], labels = {}, ex = [];
      use.forEach(h => { const m = matchField(h, source); if(m && fs.indexOf(m.field) < 0){ fs.push(m.field); labels[m.field] = h; } else if(!m && !/^(s\.?\s?no|sr\.?\s?no|#|no\.?)$/i.test(h)) ex.push({label: h}); });
      if(fs.length >= 2) return Object.assign({type: 'table', title, source, fields: fs, labels, extra: ex}, extra || {});
    }
    return Object.assign({type: 'table', title, source, fields}, extra || {});
  };
  const kv = (source, fields, t) => ({type: 'profile', title: t || title, source, fields});
  switch(topic){
    case 'personal': return [kv('profile', ['name', 'id', 'pan', 'dob', 'age', 'mobile', 'email', 'city', 'branch', 'rm', 'risk'])];
    case 'family': return [table('family', ['name', 'relation', 'dob', 'age', 'occupation'])];
    case 'income': return [table('income', ['member', 'source', 'monthly', 'annual'])];
    case 'expenses': return [table('expenses', ['item', 'frequency', 'monthly', 'annual'])];
    case 'cashflow': return [kv('networth', ['income', 'expenses', 'emi', 'surplus', 'savingsRate', 'monthlySip'])];
    case 'assets': return [table('assets', ['category', 'item', 'owner', 'value', 'share'])];
    case 'liabilities': return [table('loans', ['type', 'outstanding', 'emi', 'rate', 'tenure'])];
    case 'networth': return [kv('networth', ['totalAssets', 'investments', 'liabilities', 'networth']), {type: 'chart', title: 'What the assets are', source: 'assets', groupBy: 'item', sum: 'value'}];
    case 'insurance': return [table('insurance', ['client', 'company', 'plan', 'category', 'sumAssured', 'premium', 'status']), kv('networth', ['lifeCover', 'lifeNeed', 'lifeGap', 'healthCover', 'healthNeed'], 'Cover — held and needed')];
    case 'goals': return [table('goals', ['client', 'goal', 'target', 'targetDate', 'priority'])];
    case 'portfolio': return [table('holdings', ['client', 'scheme', 'assetClass', 'invested', 'current', 'gain', 'xirr'], {sort: {field: 'current', dir: 'desc'}}), {type: 'chart', title: 'By asset class', source: 'holdings', groupBy: 'assetClass', sum: 'current'}];
    case 'sip': return [table('sips', ['client', 'scheme', 'amount', 'frequency', 'start', 'status'])];
    case 'allocation': return [table('allocation', ['assetClass', 'value', 'share', 'target', 'drift'])];
    case 'risk': return [kv('riskprofile', ['profile', 'score', 'profiledOn', 'fq', 'equityRange'])];
    case 'recommendations': return [table('advice', ['n', 'area', 'text', 'priority'])];
    case 'summary': return [{type: 'kpis', title, items: [{label: 'Net worth', source: 'networth', agg: 'sum', field: 'networth'}, {label: 'Total assets', source: 'networth', agg: 'sum', field: 'totalAssets'},
      {label: 'Liabilities', source: 'networth', agg: 'sum', field: 'liabilities'}, {label: 'Investments (AUM)', source: 'networth', agg: 'sum', field: 'investments'},
      {label: 'Monthly SIP', source: 'networth', agg: 'sum', field: 'monthlySip'}, {label: 'Annual surplus', source: 'networth', agg: 'sum', field: 'surplus'}]}];
    case 'disclaimer': return [{type: 'text', title, text: DISCLAIMER}];
    case 'assumptions': return [{type: 'text', title, text: ASSUMPTIONS}];
    case 'tax': return [{type: 'note', title, text: 'Tax details are not recorded in BOSS, so this part of the sample is not prepared.'}];
  }
  return [];
}
/* The sample, read: its sections in order, each matched to BOSS. */
function fromLines(lines, tables, fileName){
  const nm = nameFrom(fileName);
  const count = {};
  lines.forEach(l => { const k = norm(l.t); if(k) count[k] = (count[k] || 0) + 1; });
  const pageish = Math.max(3, ...lines.map(l => l.page || 0));
  lines = lines.filter(l => { const k = norm(l.t); return k && !/^(page )?\d+( of \d+)?$/.test(k) && !(count[k] >= 3 && count[k] >= pageish * 0.6 && k.split(' ').length <= 10); });
  const sizes = lines.map(l => l.size).filter(Boolean).sort((a, b) => a - b), median = sizes.length ? sizes[Math.floor(sizes.length / 2)] : 0;
  const parts = []; let cur = {title: '', topic: null, lines: []};
  lines.forEach(l => { const h = headingOf(l, median); if(h){ if(cur.title || cur.lines.length) parts.push(cur); cur = {title: h.title, topic: h.topic, lines: []}; } else cur.lines.push(l); });
  if(cur.title || cur.lines.length) parts.push(cur);
  const text = lines.map(l => l.t).join(' ');
  const kind = guessKind(text + ' ' + fileName);
  const family = /\bfamily\b/i.test(fileName) || (text.match(/\bfamily\b/gi) || []).length >= 3;
  /* The sample's client is not the person asked for: their name in a heading becomes the new name. */
  const owner = nm.others.map(w => w.toLowerCase());
  const own = t => owner.reduce((s, w) => s.replace(new RegExp('\\b' + w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\b', 'ig'), '{{subject}}'), t).replace(/(\{\{subject\}\}[\s']*s?\s*){2,}/g, '{{subject}} ');
  const out = [], seen = new Set(), notCopied = [];
  if(kind === 'client') out.push({type: 'profile', title: 'Prepared for', source: 'profile', fields: ['name', 'id', 'age', 'city', 'branch', 'rm', 'risk']});
  let matched = 0;
  parts.forEach((p, i) => {
    const title = own(p.title || (i ? '' : nm.name));
    const grid = p.lines.map(cellsOf);
    const header = grid.find(r => r.length >= 2 && r.filter(c => !/^[\d.,₹%\-\s()]+$/.test(c)).length >= Math.ceil(r.length * 0.6)) || null;
    if(kind === 'client' && p.topic){
      if(seen.has(p.topic)) return;
      seen.add(p.topic);
      const secs = recipe(p.topic, title, header, tables);
      if(secs.length){ out.push(...secs); matched++; return; }
    }
    const found = gridSections(grid, title).filter(s => !(s.type === 'profile' && out.some(o => o.type === 'profile' && o.source === s.source && o.title === s.title)));
    if(found.length){ found.forEach(s => { if(!s.title) s.title = title; s.title = own(s.title); }); out.push(...found); matched++; return; }
    const words = p.lines.reduce((s, l) => s + String(l.t).split(/\s+/).length, 0);
    if(i === 0 && kind === 'client' && p.lines.length <= 4) return;       // the cover: "Prepared for" stands for it
    if(p.title && words >= 8){ notCopied.push(p.title); out.push({type: 'note', title, text: 'Written text in the sample about its own client. It is not copied into this report; BOSS keeps no data for it.'}); }
  });
  /* A plan-style report always ends with what to do and the disclaimer, as samples do. */
  if(kind === 'client' && seen.size >= 3){
    if(!seen.has('recommendations')) out.push(...recipe('recommendations', 'Recommendations', null, tables));
    if(!seen.has('disclaimer')) out.push(...recipe('disclaimer', 'Disclaimer', null, tables));
  }
  return {name: nm.name, kind, family, sections: out, matched, notCopied, headings: parts.filter(p => p.title).map(p => p.title)};
}
/* ---- the files attached in this page, kept so they can be read as a format ---- */
const KEPT = [];
function keepFile(file, id){
  if(!file) return;
  const conv = (typeof ai !== 'undefined' && ai.conv) || 0;
  const k = KEPT.find(x => x.file === file);
  if(k){ if(id) k.id = id; k.conv = conv; return; }
  KEPT.push({file, id: id || '', name: file.name, conv, at: Date.now()});
  if(KEPT.length > 12) KEPT.shift();
}
function docInPlay(){
  const conv = (typeof ai !== 'undefined' && ai.conv) || 0;
  const S = typeof riaState === 'function' ? riaState() : null, sel = (S && S.sel) || [];
  const k = KEPT.filter(x => x.conv === conv && (!x.id || !S || sel.indexOf(x.id) >= 0)).pop();
  if(k) return {file: k.file, id: k.id, name: k.name, key: (k.id || '') + '|' + k.name + '|' + k.file.size};
  if(sel.length && S){ const ds = (S.ds || []).filter(d => sel.indexOf(d.id) >= 0).pop(); if(ds) return {id: ds.id, name: (ds.version && ds.version.filename) || ds.name, key: ds.id + '|' + ((ds.version && ds.version.id) || '')}; }
  return null;
}
async function templateFromDoc(d){
  const ext = ((d.name || '').match(/\.([a-z0-9]+)$/i) || [])[1] || '';
  if(d.file && /^(xlsx?|xlsm|csv)$/i.test(ext)){
    const got = await readSample(d.file);
    return {name: nameFrom(d.name).name, kind: got.kind, family: /family/i.test(d.name), sections: got.sections, matched: got.sections.length, notCopied: [], headings: got.sections.map(s => s.title)};
  }
  let read = null, tables = [];
  if(d.file && /^pdf$/i.test(ext)) read = await pdfLines(await d.file.arrayBuffer(), 60);
  else if(d.file && /^docx$/i.test(ext)) read = await docxLines(await d.file.arrayBuffer());
  else if(d.file && /^(txt|text|md)$/i.test(ext)) read = {lines: (await d.file.text()).split(/\r?\n/).map(t => ({t}))};
  else if(d.refId){
    /* A document kept in a saved reference: read through the reference, which the server checks. */
    const r = await fetch('/api/ria/refs/' + encodeURIComponent(d.refId) + '/text', {headers: apiHeaders()});
    const j = await r.json().catch(() => ({}));
    const doc = (j.docs || []).find(x => x.datasetId === d.id);
    if(!r.ok || !doc || doc.missing) throw new Error(j.message || 'the saved document could not be read');
    read = {lines: String(doc.text || '').split(/\r?\n/).map(t => ({t}))};
    tables = doc.tables || [];
    if(!doc.text && tables.length) tables.forEach(tb => { read.lines.push({t: tb.title, heading: true}); read.lines.push({t: tb.headers.join('   '), cells: tb.headers}); });
  }
  else if(d.id){
    const r = await fetch('/api/ria/datasets/' + encodeURIComponent(d.id) + '/text', {headers: typeof riaHeaders === 'function' ? riaHeaders({}) : apiHeaders()});
    const j = await r.json().catch(() => ({}));
    if(!r.ok) throw new Error(j.error || 'the document could not be read back');
    read = {lines: String(j.text || '').split(/\r?\n/).map(t => ({t}))};
    tables = j.tables || [];
    if(!j.text && tables.length) tables.forEach(tb => { read.lines.push({t: tb.title, heading: true}); read.lines.push({t: tb.headers.join('   '), cells: tb.headers}); });
  } else throw new Error('this kind of file cannot be read as a report format');
  return fromLines(read.lines, tables, d.name);
}
/* A request to copy the file's format — not a question about the file, nor an analysis of its data. */
const DOC_WHAT = /\b(report|plan|statement|format|template|layout|structure|document|pdf|file|proposal|sample)\b/i;
const DOC_STRONG = /\b(same|exact|exactly|similar|identical|format|template|layout|structure|isi|aisa|aisi|aise|jaisa|jaisi|jaise|wahi|wohi|usi)\b|\blike (this|that|the (attached|uploaded|above|sample))\b/i;
const DOC_THIS_FOR = /\b(this|that|these|the attached|the uploaded|attached|uploaded|sample|above|yeh|ye|iss)\s+(report|plan|statement|format|document|pdf|file)\b.*\b(for|of|ka|ki|ke)\b/i;
const DOC_NOT = /\b(summar\w*|sentiment|what does|what is in|trends?|unusual|data problems?|analy[sz]e (this|the) (file|data|document)|kya likha)\b/i;
function docIntent(t){
  if(!DOC_WHAT.test(t) || DOC_NOT.test(t) || !(DOC_STRONG.test(t) || DOC_THIS_FOR.test(t))) return null;
  const d = docInPlay(); return d ? {doc: d} : null;
}
async function docRun(hit, q){
  const d = hit.doc;
  let tpl = stored().find(t => live(t) && mine(t) && t.origin && t.origin.key === d.key), made = null;
  if(!tpl){
    try{ made = await templateFromDoc(d); }
    catch(e){ ai.turns.push({role: 'assistant', content: '⚠ **' + d.name + '** could not be read as a report format: ' + (e && e.message || e) + '.'}); return {}; }
    if(!made.sections.length){ ai.turns.push({role: 'assistant', content: 'Nothing in **' + d.name + '** could be matched to BOSS data — no headings or tables that BOSS keeps (family, income, assets, insurance, goals, portfolio, clients, business…).'}); return {}; }
    let name = made.name, n = 2;
    while(templates().some(t => norm(t.name) === norm(name))) name = made.name + ' (' + (n++) + ')';
    tpl = await persist({id: uid('RPT'), name, kind: made.kind, family: made.family, mode: 'sections', sections: made.sections, triggers: [], shared: false,
      origin: {type: 'document', file: d.name, key: d.key, headings: made.headings.slice(0, 40), notCopied: made.notCopied}});
  }
  const notCopied = (tpl.origin && tpl.origin.notCopied) || [];
  ai.turns.push({role: 'assistant', private: true, content: '📑 Using **' + d.name + '** as the format' + (made
    ? ' — ' + made.headings.length + ' heading(s) read, ' + made.matched + ' prepared from BOSS records' + (notCopied.length ? '; ' + notCopied.length + ' written part(s) about the sample’s own client are not copied (' + notCopied.slice(0, 4).join(', ') + (notCopied.length > 4 ? '…' : '') + ')' : '') + '.'
    : '.') + ' Saved as your template **' + tpl.name + '** — next time just ask “' + tpl.name + ' for <name>”.'});
  const base = nameFrom(d.name).others.concat(String(d.name).replace(/\.[^.]+$/, '').split(/[_\-\s.]+/));
  let q2 = ' ' + q + ' ';
  base.forEach(w => { if(w && w.length >= 3) q2 = q2.replace(new RegExp('\\b' + w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\b', 'ig'), ' '); });
  return chatRun({tpl, doc: true}, q2.replace(/\s+/g, ' ').trim());
}

/* =====================================================================
   EVERY MODULE, EVERY REPORT KEPT, AND THE SAME REPORT AGAIN.

   - More of BOSS to report on: attendance, leave, training, calls, queries,
     partners and the team — with a team member, a department, a branch, a
     partner, a client (or family) or the whole book as the subject.
   - What each report used is recorded with it: the template and its version,
     the subject, every source read and how many records, the period, when
     it was read, and what was missing or empty (required sections included).
   - Every prepared report is kept (reportRuns, scoped by BOSS like the
     records it came from). "The same report as last month, updated" prepares
     it again from today's records in the same format and shows what changed.
   - "… for all branches / every RM / the whole team / all clients of partner
     X": one report per subject, each from that subject's own records.
   ===================================================================== */
function hrMember(id){ return (DB.team || []).find(t => t && t.id === id) || null; }
const hhmm = v => { const d = new Date(v); return isNaN(d) ? '' : d.toLocaleTimeString('en-IN', {hour: '2-digit', minute: '2-digit'}); };
Object.assign(SOURCES, {
  attendance: {label: 'Attendance', date: r => r.date,
    rows(subject){ return scopedList(DB.hrAttendance, r => r.userId).filter(r => about(subject, r)); },
    fields: {
      member: F('Team Member', r => tName(r.userId), 'text', ['employee', 'employee name', 'staff', 'name']),
      date: F('Date', r => fmtDay(r.date), 'date', ['attendance date', 'day']),
      firstIn: F('First In', r => hhmm(((r.sessions || [])[0] || {}).in), 'text', ['in time', 'punch in', 'check in']),
      lastOut: F('Last Out', r => hhmm(((r.sessions || []).slice(-1)[0] || {}).out), 'text', ['out time', 'punch out', 'check out']),
      hours: F('Hours Worked', r => { const m = typeof hrWorkedMinutes === 'function' ? hrWorkedMinutes(r) : (r.sessions || []).reduce((s, x) => s + (x.in && x.out ? (new Date(x.out) - new Date(x.in)) / 60000 : 0), 0); return Math.round(m / 6) / 10; }, 'num', ['hours', 'working hours', 'duration']),
      status: F('Status', r => { try{ const s = typeof hrDayStatus === 'function' ? hrDayStatus(r.userId, r.date, r) : null; return (s && (s.label || s.status)) || (r.sessions && r.sessions.length ? 'Present' : ''); }catch(err){ return ''; } }, 'text', ['attendance status', 'present absent']),
    }},
  leave: {label: 'Leave', date: r => r.from,
    rows(subject){ return scopedList(DB.hrLeave, r => r.userId).filter(r => about(subject, r)); },
    fields: {
      member: F('Team Member', r => tName(r.userId), 'text', ['employee', 'name']),
      type: F('Leave Type', r => r.type || '', 'text', ['type', 'category']),
      from: F('From', r => fmtDay(r.from), 'date', ['start', 'from date']),
      to: F('To', r => fmtDay(r.to), 'date', ['end', 'to date']),
      unit: F('Unit', r => r.unit || 'day', 'text', ['half day']),
      status: F('Status', r => r.status || '', 'text', ['approval status']),
      reason: F('Reason', r => r.reason || '', 'text', ['remarks']),
    }},
  training: {label: 'Training (Skill Development)', date: r => r.updatedAt || r.createdAt,
    rows(subject){ return scopedList(DB.sdcProgress, r => r.userId).filter(r => about(subject, r)); },
    fields: {
      member: F('Team Member', r => tName(r.userId), 'text', ['employee', 'learner', 'name']),
      course: F('Course', r => { const c = (DB.sdcCourses || []).find(x => x && x.id === r.courseId); return c ? c.title || c.name || c.id : r.courseId || ''; }, 'text', ['training', 'program', 'module']),
      lessons: F('Lessons Done', r => (r.done || r.completed || r.lessonsDone || []).length || 0, 'num', ['completed lessons', 'lessons completed']),
      progress: F('Progress %', r => { const c = (DB.sdcCourses || []).find(x => x && x.id === r.courseId); const n = c ? [].concat(...(c.modules || []).map(m => m.lessons || [])).length : 0; const d = (r.done || r.completed || r.lessonsDone || []).length; return n ? Math.round(100 * d / n) : ''; }, 'pct', ['completion', 'progress', 'completion %']),
      updated: F('Last Activity', r => fmtDay(r.updatedAt || r.createdAt), 'date', ['last activity', 'updated']),
    }},
  calls: {label: 'Calls', perm: 'Calls', date: c => c.callDate || c.createdAt,
    rows(subject){ return scopedList(DB.callEntries, r => r.loggedBy).filter(r => about(subject, r)); },
    fields: {
      date: F('Date', c => fmtDay(c.callDate || c.createdAt), 'date', ['call date']),
      about: F('With', c => c.clientId ? cName(c.clientId) : c.leadId ? lName(c.leadId) : (c.name || ''), 'text', ['client', 'lead', 'contact', 'name']),
      type: F('Call Type', c => c.callType || c.type || '', 'text', ['type', 'direction']),
      outcome: F('Outcome', c => c.outcome || c.status || c.disposition || '', 'text', ['status', 'result', 'disposition']),
      by: F('Logged By', c => tName(c.loggedBy), 'text', ['rm', 'caller', 'employee']),
    }},
  queries: {label: 'Queries (QMS)', perm: 'Queries', date: q => q.createdAt,
    rows(subject){ return scopedList(DB.queries, r => r.assignTo).filter(r => about(subject, r)); },
    fields: {
      id: F('Ticket', q => q.id, 'text', ['ticket no', 'query id']),
      client: F('Client', q => cName(q.clientId), 'text', ['client name', 'name']),
      category: F('Category', q => q.category || q.type || '', 'text', ['type', 'issue']),
      priority: F('Priority', q => q.priority || '', 'text', []),
      status: F('Status', q => q.status || '', 'text', []),
      assigned: F('Assigned To', q => tName(q.assignTo), 'text', ['owner', 'assignee', 'rm']),
      raised: F('Raised On', q => fmtDay(q.createdAt), 'date', ['created', 'date']),
    }},
  partnerList: {label: 'Partners', perm: 'Partners', date: p => p.createdAt,
    rows(subject){ return (DB.pjOnboarding || []).filter(live).filter(p => !subject || subject.kind === 'book' || about(subject, Object.assign({}, p, {partnerPobId: p.id, assignedTo: p.assignedTo}), 'partners')); },
    fields: {
      name: F('Partner', p => pName(p.id), 'text', ['partner name', 'name', 'associate']),
      code: F('Partner Code', p => p.partnerCode || '', 'text', ['code', 'arn']),
      status: F('Status', p => p.status || '', 'text', ['stage']),
      rm: F('RM', p => tName(p.assignedTo), 'text', ['relationship manager']),
      joined: F('Joined', p => fmtDay(p.createdAt), 'date', ['onboarded', 'date']),
    }},
  team: {label: 'Team members', date: t => t.joinedAt || t.createdAt,
    rows(subject){ return people().filter(t => !subject || subject.kind === 'book' || about(subject, Object.assign({}, t, {userId: t.id}), 'team')); },
    fields: {
      name: F('Name', t => t.name || '', 'text', ['employee', 'employee name', 'member']),
      designation: F('Designation', t => t.designation || t.role || '', 'text', ['role', 'title']),
      department: F('Department', t => t.department || '', 'text', ['team', 'function']),
      branch: F('Branch', t => t.branch || '', 'text', ['location']),
      status: F('Status', t => t.status || 'Active', 'text', []),
      joined: F('Joined', t => fmtDay(t.joinedAt || t.createdAt), 'date', ['date of joining', 'doj']),
    }},
});
function departments(){ return Array.from(new Set(people().map(t => t.department).filter(Boolean))); }

/* ---- what a report used, recorded as it is built ---- */
let TRACE = null;
function traceRead(key, got, sec){
  if(!TRACE) return;
  const src = SOURCES[key], k = key + (sec && sec.period ? ':period' : '');
  const t = TRACE.sources[k] || (TRACE.sources[k] = {source: key, label: src ? src.label : key, rows: 0, period: !!(sec && sec.period), denied: false});
  if(got.error){ t.denied = !!got.denied; t.error = got.error; } else t.rows = Math.max(t.rows, got.rows.length);
}
function traceSection(sec, built){
  if(!TRACE) return;
  const title = built.title || sec.title || SOURCES[sec.source] && SOURCES[sec.source].label || sec.type;
  const empty = (built.type === 'table' && !built.rows.length) || (built.type === 'profile' && built.empty) || (built.type === 'chart' && !(built.items || []).length);
  if(built.missing && built.missing.length) TRACE.missing.push(title + ': ' + built.missing.join(', '));
  if(built.type === 'note' && sec.type !== 'note') TRACE.validation.push({level: 'error', text: title + ' — ' + built.text});
  else if(empty) TRACE.validation.push({level: sec.required ? 'error' : 'warn', text: (sec.required ? 'Required section “' + title + '” has no data.' : title + ' — no data for this subject.')});
}
function numOf(v){
  if(typeof v === 'number') return isFinite(v) ? v : null;
  const s = String(v == null ? '' : v).trim();
  if(!s || !/^[-+]?[₹\s\d,.]+%?$/.test(s) || !/\d/.test(s)) return null;
  const n = Number(s.replace(/[₹,\s%]/g, '')); return isFinite(n) ? n : null;
}
/* The figures of a report, by name, to compare one run with another. */
function metricsOf(rep){
  const m = {}, money = [];
  (rep.sections || []).forEach(s => {
    const t = s.title || '';
    if(s.type === 'kpis') s.items.forEach(k => { const n = k.raw != null ? Number(k.raw) : numOf(k.value); if(n != null && isFinite(n)){ m[(t || 'Summary') + ' › ' + k.label] = n; if(/₹/.test(k.value)) money.push((t || 'Summary') + ' › ' + k.label); } });
    if(s.type === 'profile') s.rows.forEach(([k, v]) => { const n = numOf(v); if(n != null){ m[(t || 'Details') + ' › ' + k] = n; if(/₹/.test(v)) money.push((t || 'Details') + ' › ' + k); } });
    if(s.type === 'table'){
      m[(t || 'Table') + ' › rows'] = s.total;
      if(s.totals) s.cols.forEach((c, i) => { if(!i) return; const n = numOf(s.totals[i]); if(n != null){ const key = (t || 'Table') + ' › ' + c + ' (total)'; m[key] = n; if(/₹/.test(s.totals[i])) money.push(key); } });
    }
  });
  return {m, money};
}
function compareSection(prev, rep){
  const a = (prev.metrics || {}), b = metricsOf(rep), money = new Set((prev.money || []).concat(b.money));
  const keys = Object.keys(b.m).filter(k => a[k] != null);
  const fmt = (k, v) => money.has(k) ? fmtMoney(v) : (Math.round(v * 100) / 100).toLocaleString('en-IN');
  const rows = keys.map(k => { const d = b.m[k] - a[k]; return [k, fmt(k, a[k]), fmt(k, b.m[k]), (d > 0 ? '+' : '') + fmt(k, d), a[k] ? (d >= 0 ? '+' : '') + (Math.round(1000 * d / Math.abs(a[k])) / 10) + '%' : '']; })
    .sort((x, y) => (x[3] === '+0' || x[3] === '0' ? 1 : 0) - (y[3] === '+0' || y[3] === '0' ? 1 : 0));
  const newOnes = Object.keys(b.m).filter(k => a[k] == null).length, gone = Object.keys(a).filter(k => b.m[k] == null).length;
  return {type: 'table', title: 'Compared with the report of ' + new Date(prev.at).toLocaleDateString('en-IN') + ' (' + (prev.templateName || '') + ' v' + (prev.templateVersion || 1) + ')',
    cols: ['Measure', 'Then', 'Now', 'Change', 'Change %'], rows, raw: rows, total: rows.length, compare: true,
    note: (newOnes ? newOnes + ' figure(s) are new this time. ' : '') + (gone ? gone + ' figure(s) of the earlier report have no value now.' : '')};
}

/* ---- every report kept ---- */
function runs(){ return Array.isArray(DB.reportRuns) ? DB.reportRuns.filter(live) : []; }
function slim(rep){
  return Object.assign({}, rep, {sections: rep.sections.map(s => s.type === 'table' ? Object.assign({}, s, {rows: s.rows.slice(0, 60), raw: undefined, trimmed: s.rows.length > 60}) : s)});
}
async function keepRun(rep, tpl, subject, extra, noSave){
  DB.reportRuns = Array.isArray(DB.reportRuns) ? DB.reportRuns : [];
  const mx = metricsOf(rep);
  const run = Object.assign({id: uid('RRUN'), at: rep.builtAt, createdBy: currentUser, byName: rep.builtBy, templateId: tpl.id, templateVersion: tpl.version || 1, templateName: tpl.name,
    templateSpec: {name: tpl.name, kind: tpl.kind, family: !!tpl.family, mode: tpl.mode, sections: tpl.sections},
    subject: rep.subject, clientId: subject && subject.kind === 'client' ? subject.id : undefined, period: rep.period, periodRange: rep.periodRange || null,
    trace: rep.trace, metrics: mx.m, money: mx.money, report: slim(rep)}, extra || {});
  DB.reportRuns.push(run);
  const mineRuns = DB.reportRuns.filter(r => r.createdBy === currentUser);
  if(mineRuns.length > 400){ const drop = new Set(mineRuns.slice(0, mineRuns.length - 400).map(r => r.id)); DB.reportRuns = DB.reportRuns.filter(r => !drop.has(r.id)); }
  rep.runId = run.id;
  if(!noSave){ try{ await save('reportRuns'); }catch(err){ /* the report is shown either way */ } }
  return run;
}
function sameSubject(a, b){ return a && b && a.kind === b.kind && (a.id || a.label) === (b.id || b.label); }
/* "The same report as last month, updated" */
const UPDATE_RE = /\b(same|last|previous|earlier|pichl\w*|purani|old)\b.*\breports?\b.*\b(updat\w*|latest|again|refresh\w*|current|today|now|new|fresh|naya|nayi)\b|\b(update|refresh|redo|re-?run|regenerate)\b.*\b(last|previous|that|my|the|earlier)\b.*\breports?\b|\breports?\b.*\b(you|i|we) (prepared|made|generated|created)\b/i;
function subjectIn(q){
  const hits = typeof riaNameHits === 'function' ? riaNameHits(q) : null;
  if(hits && hits.list && hits.list.length === 1) return {kind: 'client', id: hits.list[0].id, label: cName(hits.list[0].id)};
  const b = branches().find(x => wordsIn(q, x)); if(b) return {kind: 'branch', id: b, label: b};
  const p = partners().find(x => wordsIn(q, x.label)); if(p) return {kind: 'partner', id: p.id, label: p.label};
  const t = people().find(x => x.name && wordsIn(q, x.name)); if(t) return {kind: 'rm', id: t.id, label: t.name};
  if(/\b(this|is|isi|same)\s+(client|investor|family)\b/i.test(q) && typeof ai !== 'undefined' && ai.forceClient && ai.forceClient.id) return {kind: 'client', id: ai.forceClient.id, label: cName(ai.forceClient.id)};
  return null;
}
async function updateRun(q){
  const want = subjectIn(q) || (/\b(this|that|it|is|isi)\b/i.test(q) ? state.lastSubject : null);
  const named = templates().find(t => wordsIn(q, t.name));
  const list = runs().filter(r => (!want || sameSubject(r.subject, want)) && (!named || r.templateId === named.id)).sort((a, b) => String(b.at).localeCompare(String(a.at)));
  const prev = list[0];
  if(!prev){ ai.turns.push({role: 'assistant', content: 'I have no earlier report' + (want ? ' for **' + want.label + '**' : '') + (named ? ' from **' + named.name + '**' : '') + ' to prepare again. Ask for it by name — "' + (named ? named.name : 'Client Portfolio Report') + ' for …" — and it is kept from then on.'}); return {}; }
  /* The format as it was then (the template may have changed since; its current version is used if it still exists). */
  const tpl = byId(prev.templateId) || Object.assign({id: prev.templateId, version: prev.templateVersion}, prev.templateSpec);
  const period = periodOf(q) || shiftPeriod(prev.periodRange, prev.at);
  return prepare(tpl, prev.subject, period, q, {previous: prev});
}
/* "Last month's report, updated": the same length of period, moved to now. */
function shiftPeriod(range, at){
  if(!range || !range.from) return null;
  const days = (Date.parse(range.to) - Date.parse(range.from)) / 86400000;
  const gap = (Date.now() - Date.parse(at)) / 86400000;
  if(gap < Math.max(5, days * 0.5)) return range;
  const now = new Date(), y = now.getFullYear(), m = now.getMonth();
  if(days >= 27 && days <= 31){ const f = new Date(y, m - 1, 1), t = new Date(y, m, 0); const iso = d => new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10); return {from: iso(f), to: iso(t), label: f.toLocaleString('en-IN', {month: 'long', year: 'numeric'})}; }
  return range;
}

/* ---- one template, many subjects ---- */
const BATCH_RE = /\b(all|every|each)\s+(?:of\s+)?(?:the\s+|my\s+|our\s+|other\s+)*(branches|branch|clients|rms?|relationship managers|partners|team members|employees|members|families|staff|departments?)\b|\b(entire|whole)\s+(team|department|staff)\b|\bfor everyone\b|\bsab(hi)?\s+(branch|clients|rm|partners)\b/i;
function myPeople(){
  if(typeof isAdmin === 'function' && isAdmin(me())) return people();
  const all = people(), out = new Set([currentUser]);
  let grew = true;
  while(grew){ grew = false; all.forEach(t => { const mg = (Array.isArray(t.managerIds) && t.managerIds.length ? t.managerIds : [t.parentUserId]); if(!out.has(t.id) && mg.some(x => out.has(x))){ out.add(t.id); grew = true; } }); }
  return all.filter(t => out.has(t.id));
}
function batchSubjects(tpl, q){
  const m = BATCH_RE.exec(q) || [];
  const what = String(m[2] || m[4] || m[5] || '').toLowerCase();
  const other = /\bother\b/i.test(q) ? state.lastSubject : null;
  let list = [], kind = tpl.kind;
  if(/branch/.test(what) || (kind === 'branch' && !what)){ kind = 'branch'; list = branches().map(b => ({kind, id: b, label: b})); }
  else if(/rm|relationship|team|employee|member|staff/.test(what)){ kind = 'rm'; list = myPeople().map(t => ({kind, id: t.id, label: t.name})); }
  else if(/department/.test(what)){ kind = 'department'; list = departments().map(d => ({kind, id: d, label: d})); }
  else if(/partner/.test(what)){ kind = 'partner'; list = partners().map(p => ({kind, id: p.id, label: p.label})); }
  else if(/famil/.test(what)){ kind = 'client'; list = scoped('clients').filter(c => !c.familyHeadLookup || c.familyHeadLookup === c.id).map(c => ({kind, id: c.id, label: cName(c.id), family: true})); }
  else if(/client/.test(what)){
    kind = 'client';
    const p = partners().find(x => wordsIn(q, x.label)), rm = people().find(x => x.name && wordsIn(q, x.name)), b = branches().find(x => wordsIn(q, x));
    list = scoped('clients').filter(c => (!p || c.partnerPobId === p.id) && (!rm || c.rmName === rm.id) && (!b || norm(c.branch) === norm(b))).map(c => ({kind, id: c.id, label: cName(c.id), via: p ? 'partner ' + p.label : rm ? 'RM ' + rm.name : b ? 'branch ' + b : ''}));
  }
  if(other) list = list.filter(s => !sameSubject(s, other));
  return {kind, list};
}
async function batchRun(tpl, q){
  const {kind, list} = batchSubjects(tpl, q);
  /* A per-person template reads a department (a group of people) the same way; any other change of kind changes what the figures mean. */
  const fits = kind === tpl.kind || (['rm', 'department'].indexOf(kind) >= 0 && ['rm', 'department'].indexOf(tpl.kind) >= 0);
  if(!fits){
    ai.turns.push({role: 'assistant', content: '**' + tpl.name + '** is a report about ' + ((KINDS[tpl.kind] || {}).noun || 'the book') + 's, so it cannot be prepared for every ' + ((KINDS[kind] || {}).noun || kind) + ' — its figures would not mean the same thing. Choose a template made for ' + ((KINDS[kind] || {}).noun || kind) + 's.'});
    return {};
  }
  if(!list.length){ ai.turns.push({role: 'assistant', content: 'There is nobody to prepare **' + tpl.name + '** for in what you can see.'}); return {}; }
  const MAX = 100, use = list.slice(0, MAX), period = periodOf(q);
  const reps = [];
  for(const s of use){
    const subject = (tpl.family || s.family) && s.kind === 'client' ? Object.assign({}, s, {ids: familyIds(s.id)}) : s;
    const rep = buildReport(tpl, subject, period);
    await keepRun(rep, tpl, subject, {batch: true}, true);
    reps.push(rep);
  }
  try{ await save('reportRuns'); }catch(err){ /* shown either way */ }
  state.lastId = tpl.id;
  ai.turns.push({role: 'assistant', kind: 'rpt-batch', content: '', batch: {name: tpl.name, kind, period: period ? period.label : 'All dates', reports: reps, more: list.length - use.length, at: new Date().toISOString()}});
  if(typeof logAudit === 'function') logAudit('RIA', tpl.id, 'Reports prepared in a batch', [{field: 'Template', oldValue: '', newValue: tpl.name}, {field: 'Subjects', oldValue: '', newValue: String(reps.length)}]).catch(() => {});
  return {};
}
function headline(rep){ const k = rep.sections.find(s => s.type === 'kpis'); return k ? k.items.slice(0, 3).map(i => i.label + ' ' + i.value).join(' · ') : (rep.sections.find(s => s.type === 'table') || {}).total + ' row(s)'; }
function batchHtml(t, ti){
  const b = t.batch;
  return `<div class="ai-turn ai-bot" data-ti="${ti}"><div class="rpt-card">
    <div class="rpt-head"><div class="rpt-title">📑 ${esc(b.name)} — ${b.reports.length} ${esc((KINDS[b.kind] || {}).noun || '')} report(s)</div>
      <div class="small-note" style="margin:2px 0 0">${esc(b.period)} · each from its own records only · every one kept in Report History${b.more ? ' · ' + b.more + ' more not prepared (at most 100 at once)' : ''}</div></div>
    <div class="table-wrap" style="max-height:340px;overflow:auto"><table><thead><tr><th>${esc(((KINDS[b.kind] || {}).noun || 'Subject').replace(/^./, c => c.toUpperCase()))}</th><th>Headline</th><th>Gaps</th><th></th></tr></thead><tbody>
    ${b.reports.map((r, i) => `<tr><td><b>${esc(r.subject ? r.subject.label : '')}</b></td><td class="small-note">${esc(headline(r))}</td><td class="small-note">${(r.trace.validation || []).filter(v => v.level !== 'info').length || '—'}</td>
      <td><button class="btn sm" onclick="RptTemplates.openBatchOne(${ti},${i})">Open</button></td></tr>`).join('')}</tbody></table></div>
    <div class="ria-acts" style="margin-top:8px"><button class="quick-chip" onclick="RptTemplates.batchDownload(${ti},'pdf')">📄 All as one PDF</button><button class="quick-chip" onclick="RptTemplates.batchDownload(${ti},'xlsx')">📊 Summary in Excel</button></div>
  </div></div>`;
}
function openBatchOne(ti, i){ const t = ai.turns[ti]; const r = t && t.batch && t.batch.reports[i]; if(!r) return; ai.turns.push({role: 'assistant', kind: 'rpt', content: '', report: r}); aiDrawPanel(); }
function batchDownload(ti, fmt){
  const t = ai.turns[ti]; if(!t || !t.batch) return;
  const b = t.batch, base = String(b.name).replace(/[^\w\d \-]+/g, '').trim().replace(/\s+/g, '_') + '_all_' + new Date().toISOString().slice(0, 10);
  if(fmt === 'xlsx'){
    const keys = Array.from(new Set([].concat(...b.reports.map(r => Object.keys(metricsOf(r).m))))).slice(0, 40);
    aiDownload(xlsxBuild([{name: 'Summary', cols: ['Subject'].concat(keys), rows: b.reports.map(r => { const m = metricsOf(r).m; return [r.subject ? r.subject.label : ''].concat(keys.map(k => m[k] == null ? '' : m[k])); })}]), base + '.xlsx', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    return {filename: base + '.xlsx'};
  }
  const blocks = [];
  b.reports.forEach(r => { blocks.push({t: 'band', text: r.title, sub: r.period}); blocks.push(...pdfBlocks(r)); });
  downloadPdf(blocks, base + '.pdf', {title: b.name, footer: typeof RIA_PDF_FOOT === 'string' ? RIA_PDF_FOOT : 'Prepared by RIA AI from live BOSS records.'});
  return {filename: base + '.pdf'};
}
function pdfBlocks(r){
  const blocks = [];
  r.sections.forEach(s => {
    if(s.type === 'kpis') blocks.push({t: 'cards', items: s.items.map(k => ({label: k.label, value: k.value}))});
    else if(s.type === 'profile') blocks.push({t: 'panel', title: s.title || 'Details', rows: s.rows.map(([k, v]) => [k, v || '—'])});
    else if(s.type === 'table'){ if(s.title) blocks.push({t: 'h3', text: s.title}); blocks.push({t: 'table', cols: s.cols.map((c, i) => ({label: c, w: i === 0 ? 2 : 1, bold: i === 0})), rows: s.rows.concat(s.totals ? [s.totals] : [])}); }
    else if(s.type === 'chart' && s.items.length) blocks.push({t: 'bars', title: s.title, items: s.items.map(i => ({label: i.label, value: i.value})), money: s.money});
    else if(s.type === 'text' || s.type === 'note') blocks.push({t: 'note', title: s.title, text: s.text});
  });
  if(r.trace) blocks.push({t: 'note', title: 'How this report was prepared', text: traceText(r)});
  return blocks;
}
function traceText(r){
  const tr = r.trace || {};
  return ['Template: ' + (tr.templateName || r.name) + ' (v' + (tr.templateVersion || 1) + ', ' + (tr.templateId || r.templateId) + ')',
    'For: ' + (r.subject && r.subject.label ? r.subject.label + ' (' + r.subject.kind + ')' : 'the whole book'), 'Period: ' + r.period,
    'Read: ' + new Date(tr.retrievedAt || r.builtAt).toLocaleString('en-IN') + ' by ' + r.builtBy,
    'Sources: ' + (tr.sources || []).map(s => s.label + ' — ' + (s.error ? s.error : s.rows + ' record(s)' + (s.period ? ' in the period' : ''))).join('; '),
    (tr.missing || []).length ? 'Not in BOSS (left blank): ' + tr.missing.join('; ') : '',
    (tr.validation || []).length ? 'Checks: ' + tr.validation.map(v => v.text).join(' ') : 'Checks: every section has data.',
    'Method: every figure is calculated by BOSS from the records listed, as on the date read; none is copied from another subject or an earlier report.'].filter(Boolean).join('\n');
}
function traceHtml(r){
  const tr = r.trace; if(!tr) return '';
  const bad = (tr.validation || []).filter(v => v.level === 'error').length, warn = (tr.validation || []).filter(v => v.level === 'warn').length;
  return `<details class="rpt-trace"><summary>How this was prepared · ${(tr.sources || []).length} source(s)${bad ? ' · ' + bad + ' problem(s)' : ''}${warn ? ' · ' + warn + ' empty' : ''}${(tr.missing || []).length ? ' · fields not in BOSS' : ''}</summary>
    <div class="small-note" style="white-space:pre-wrap;margin:4px 0 0">${esc(traceText(r))}</div></details>`;
}

/* ---- template management: versions, duplicate, archive; and the history of reports ---- */
function versionsHtml(t){
  const owns = mine(t) || (typeof isAdmin === 'function' && isAdmin(me()));
  return `<button class="btn sm ghost" onclick="RptTemplates._ui.versionsOf=null;RptTemplates.tab('list')">← Templates</button>
    <h3 style="margin:8px 0">${esc(t.name)} — versions</h3>
    <div class="table-wrap"><table><thead><tr><th>Version</th><th>Saved</th><th>By</th><th>Sections</th><th></th></tr></thead><tbody>
      <tr><td><b>v${t.version || 1}</b> (current)</td><td>${esc(new Date(t.updatedAt || t.createdAt).toLocaleString('en-IN'))}</td><td>${esc(tName(t.updatedBy || t.createdBy) || '')}</td><td>${(t.sections || []).map(x => esc(x.title || x.type)).join(', ')}</td><td></td></tr>
      ${(t.versions || []).slice().reverse().map(v => `<tr><td>v${v.v}</td><td>${esc(new Date(v.at).toLocaleString('en-IN'))}</td><td>${esc(tName(v.by) || '')}</td><td class="small-note">${(v.sections || []).map(x => esc(x.title || x.type)).join(', ')}</td>
        <td>${owns ? `<button class="btn sm" onclick="RptTemplates.restoreVersion('${esc(t.id)}', ${v.v})">Put back</button>` : ''}</td></tr>`).join('')}
    </tbody></table></div>`;
}
async function restoreVersion(id, v){
  const t = stored().find(x => x.id === id), old = t && (t.versions || []).find(x => x.v === v);
  if(!old || !confirm('Put version ' + v + ' of "' + t.name + '" back? The current version is kept in the history.')) return;
  await persist(Object.assign({}, t, {name: old.name, kind: old.kind, family: old.family, sections: JSON.parse(JSON.stringify(old.sections))}));
  redraw();
}
async function duplicate(id){
  const t = byId(id); if(!t) return;
  let name = t.name + ' (copy)', n = 2;
  while(templates().some(x => norm(x.name) === norm(name))) name = t.name + ' (copy ' + (n++) + ')';
  const row = JSON.parse(JSON.stringify(t));
  Object.assign(row, {id: uid('RPT'), name, shared: false, standard: false, version: 1, versions: [], replaces: undefined, origin: Object.assign({}, t.origin || {}, {duplicateOf: t.id})});
  delete row.builtIn; delete row.createdAt; delete row.createdBy;
  await persist(row);
  redraw();
}
async function archive(id, on){
  const t = stored().find(x => x.id === id); if(!t) return;
  t.archived = !!on; t.archivedAt = on ? new Date().toISOString() : null;
  await save('reportTemplates');
  redraw();
}
function historyHtml(){
  const list = runs().slice().sort((a, b) => String(b.at).localeCompare(String(a.at))).slice(0, 300);
  if(!list.length) return '<div class="small-note">No report has been prepared yet. Every report prepared from now on is kept here — with the template version, the data it used and what was missing.</div>';
  return `<div class="small-note" style="margin-top:0">Every report prepared, kept with what it used. Only reports you may see are listed. <b>Prepare again</b> makes it from today’s records in the same format and shows what changed.</div>
    <div class="table-wrap"><table id="rtHistory"><thead><tr><th>Prepared</th><th>Report</th><th>For</th><th>Period</th><th>By</th><th>Checks</th><th></th></tr></thead><tbody>
    ${list.map(r => { const v = (r.trace && r.trace.validation) || []; const bad = v.filter(x => x.level === 'error').length, warn = v.filter(x => x.level === 'warn').length;
      return `<tr><td class="small-note">${esc(new Date(r.at).toLocaleString('en-IN'))}</td><td><b>${esc(r.templateName)}</b> <span class="small-note">v${r.templateVersion || 1}${r.batch ? ' · batch' : ''}${r.previousRunId ? ' · updated' : ''}</span></td>
        <td>${esc(r.subject ? r.subject.label || '—' : 'Whole book')}</td><td class="small-note">${esc(r.period)}</td><td class="small-note">${esc(r.byName || '')}</td>
        <td class="small-note">${bad ? bad + ' problem(s)' : warn ? warn + ' empty' : 'complete'}</td>
        <td style="white-space:nowrap"><button class="btn sm" onclick="RptTemplates.openRun('${esc(r.id)}')">Open</button> <button class="btn sm primary" onclick="RptTemplates.againRun('${esc(r.id)}')">Prepare again</button></td></tr>`; }).join('')}
    </tbody></table></div>`;
}
function openRun(id){
  const r = runs().find(x => x.id === id); if(!r) return;
  closeModal();
  if(typeof ai !== 'undefined' && !ai.open && typeof aiTogglePanel === 'function') aiTogglePanel();
  ai.turns.push({role: 'assistant', private: true, content: '📑 The report as it was prepared on ' + new Date(r.at).toLocaleString('en-IN') + ' (kept, not recalculated).'});
  ai.turns.push({role: 'assistant', kind: 'rpt', content: '', report: Object.assign({}, r.report, {sections: r.report.sections.map(s => s.type === 'table' && !s.raw ? Object.assign({}, s, {raw: s.rows}) : s)})});
  aiDrawPanel();
}
async function againRun(id){
  const r = runs().find(x => x.id === id); if(!r) return;
  closeModal();
  if(typeof ai !== 'undefined' && !ai.open && typeof aiTogglePanel === 'function') aiTogglePanel();
  const tpl = byId(r.templateId) || Object.assign({id: r.templateId, version: r.templateVersion}, r.templateSpec);
  ai.turns.push({role: 'user', content: 'Prepare again: ' + r.templateName + (r.subject && r.subject.label ? ' — ' + r.subject.label : '')});
  await prepare(tpl, r.subject, shiftPeriod(r.periodRange, r.at), '', {previous: r});
  aiDrawPanel();
}

window.RptTemplates = Object.assign({
  SOURCES, STARTERS, KINDS, templates, byId, intent, chatRun, prepare, pick, rerun, buildReport, turnHtml, saveButtonHtml, canSave,
  saveAnswer, saveAnswerGo, download, openManager, tab(k){ ui.tab = k; redraw(); }, upload, readSample, gridSections, matchField,
  prepareFrom, remove, openEditor, saveDraft, preview, detectSubject, placeholder, findSubjects, periodOf, state, _ui: ui,
  onTop, keepFile, docIntent, docInPlay, templateFromDoc, openBatchOne, batchDownload, runs, updateRun, batchRun, metricsOf, compareSection,
  duplicate, archive, restoreVersion, openRun, againRun, traceText, fromLines, finFacts, adviceOf, familyIds, planOf,
}, ed);
})();
