"""BOSS's own data, as RIA reads it.

The catalog says, for each store RIA may analyse: what it is called, the
words that point to it, and — the important part — the only fields that may
leave the CRM for analysis. Node (ria-bridge.js) reads each store through
access.js, exactly as the person's own screens do, keeps only these fields,
and turns team ids into names; so a mobile number, PAN, Aadhaar, e-mail,
address, bank detail or date of birth never reaches this service at all.
HR stores are not in the catalog.

`client` and `partner` are added by Node from the record's client / partner
link, and only when that client or partner is itself visible to the person.
"""
import re

import pandas as pd

from .analyses.base import Table
from .profile import clean_table
from .util import norm

LINKS = ['client', 'partner']
CATALOG = {
    'businessEntries': {
        'label': 'Business entries', 'weight': 1.5,
        'aliases': ['business', 'revenue', 'sales', 'performance', 'dbt', 'inflow', 'inflows', 'business entries', 'execution', 'mobilisation', 'mobilization', 'turnover'],
        'fields': ['executionDate', 'loggedDate', 'createdAt', 'amount', 'dbtType', 'sourceOfBusiness', 'productCategory', 'product',
                   'platform', 'transactionType', 'status', 'sourceModule', 'entryMode', 'createdBy', 'remarks', 'sipTenure'],
        'owners': ['createdBy'], 'links': ['client', 'partner'],
        'labels': {'createdBy': 'Logged By', 'sourceOfBusiness': 'Source', 'dbtType': 'Business Type'},
        'hints': {'measure': 'Amount', 'date': 'Execution Date', 'dim': 'Product Category', 'text': 'Remarks'}},
    'transactions': {
        'label': 'Transactions', 'weight': 1.0,
        'aliases': ['transaction', 'transactions', 'sip', 'sips', 'redemption', 'redemptions', 'purchase', 'purchases', 'switch', 'lumpsum', 'investment', 'investments'],
        'fields': ['initiatedDate', 'createdAt', 'amount', 'sipAmount', 'transactionType', 'productCategory', 'product', 'platform', 'status',
                   'sourceModule', 'rmName', 'createdBy', 'remarks'],
        'owners': ['rmName', 'createdBy'], 'links': ['client', 'partner'],
        'labels': {'rmName': 'RM', 'createdBy': 'Created By'},
        'hints': {'measure': 'Amount', 'date': 'Initiated Date', 'dim': 'Transaction Type', 'text': 'Remarks'}},
    'leads': {
        'label': 'Leads', 'weight': 0.5,
        'aliases': ['lead', 'leads', 'prospect', 'prospects', 'pipeline', 'conversion', 'funnel', 'enquiries', 'enquiry', 'fq'],
        'fields': ['createdAt', 'nextFollowup', 'status', 'source', 'callType', 'fslLevel', 'clientCategory', 'segment', 'productInterest',
                   'city', 'state', 'branch', 'assignedTo', 'createdBy', 'fqScore', 'fqCategory', 'remarks'],
        'owners': ['assignedTo', 'createdBy'], 'links': ['partner'],
        'labels': {'assignedTo': 'RM', 'status': 'Stage', 'fslLevel': 'FSL Level'},
        'hints': {'date': 'Created At', 'dim': 'Stage', 'text': 'Remarks'}},
    'clients': {
        'label': 'Clients', 'weight': 0.5,
        'aliases': ['client', 'clients', 'customer', 'customers', 'onboarding', 'onboarded', 'kyc', 'client base', 'mandate', 'mandates'],
        'fields': ['createdAt', 'dateOfOnboarding', 'accActivationDate', 'mandateAmount', 'cmsStage', 'kycStatus', 'clientCategory', 'segment',
                   'productCategory', 'insuranceStatus', 'investmentsStatus', 'mandateStatus', 'branch', 'mailingCity', 'mailingState',
                   'onboardingPlatform', 'riskProfile', 'lmsSource', 'rmName', 'cmsName'],
        'owners': ['rmName'], 'links': ['partner'],
        'labels': {'rmName': 'RM', 'cmsName': 'Client', 'cmsStage': 'Stage', 'mailingCity': 'City', 'mailingState': 'State', 'lmsSource': 'Source'},
        'hints': {'date': 'Date Of Onboarding', 'dim': 'Stage', 'measure': 'Mandate Amount'}},
    'platformHoldings': {
        'label': 'Platform holdings (AUM)', 'weight': 1.0,
        'aliases': ['holding', 'holdings', 'aum', 'portfolio', 'portfolios', 'wealth', 'assets', 'current value', 'invested', 'xirr', 'gain', 'gains'],
        'fields': ['reportAsOn', 'invested', 'current', 'xirr', 'realizedGain', 'unrealizedGain', 'platform', 'product'],
        'owners': [], 'links': ['client', 'partner'],
        'labels': {'current': 'Current Value', 'invested': 'Invested Amount', 'xirr': 'XIRR Percent', 'reportAsOn': 'Report As On'},
        'hints': {'measure': 'Current Value', 'date': 'Report As On', 'dim': 'Platform'}},
    'platformSips': {
        'label': 'Platform SIPs', 'weight': 0.8,
        'aliases': ['sip', 'sips', 'systematic', 'sip book', 'monthly sip'],
        'fields': ['startDate', 'regDate', 'endDate', 'reportAsOn', 'amount', 'monthlyAmount', 'platform', 'product', 'schemeName', 'frequency', 'status', 'sipType'],
        'owners': [], 'links': ['client', 'partner'],
        'labels': {'amount': 'SIP Amount', 'monthlyAmount': 'Monthly Amount'},
        'hints': {'measure': 'SIP Amount', 'date': 'Start Date', 'dim': 'Scheme Name'}},
    'aumMonthly': {
        'label': 'Monthly AUM', 'weight': 1.2,
        'aliases': ['aum', 'monthly aum', 'assets under management', 'aum growth', 'book', 'book size'],
        'fields': ['month', 'at', 'aum', 'sip', 'clients', 'holdings'],
        'owners': [], 'links': [],
        'labels': {'aum': 'AUM', 'sip': 'SIP Book', 'clients': 'Clients Count', 'holdings': 'Holdings Count'},
        'hints': {'measure': 'AUM', 'date': 'Month'}},
    'clientFeedback': {
        'label': 'Client feedback', 'weight': 0.8,
        'aliases': ['feedback', 'feedbacks', 'satisfaction', 'sentiment', 'rating', 'ratings', 'review', 'reviews', 'nps', 'happy', 'unhappy'],
        'fields': ['at', 'rating', 'comment', 'after', 'by'],
        'owners': ['by'], 'links': ['client', 'partner'],
        'labels': {'at': 'Date', 'by': 'Recorded By', 'after': 'After'},
        'hints': {'measure': 'Rating', 'date': 'Date', 'text': 'Comment', 'dim': 'Recorded By'}},
    'queries': {
        'label': 'Client queries', 'weight': 0.6,
        'aliases': ['query', 'queries', 'complaint', 'complaints', 'ticket', 'tickets', 'issue', 'issues', 'grievance', 'grievances', 'service request', 'service'],
        'fields': ['createdAt', 'category', 'priority', 'status', 'raisedBy', 'channel', 'assignTo', 'subject', 'description', 'resolution'],
        'owners': ['assignTo'], 'links': ['client', 'partner'],
        'labels': {'assignTo': 'Assigned To'},
        'hints': {'date': 'Created At', 'dim': 'Category', 'text': 'Description'}},
    'partnerQueries': {
        'label': 'Partner queries', 'weight': 0.4,
        'aliases': ['partner query', 'partner queries', 'partner complaints', 'partner issues', 'partner tickets'],
        'fields': ['createdAt', 'category', 'department', 'priority', 'status', 'handler', 'assignTo', 'subject', 'description', 'resolution'],
        'owners': ['handler', 'assignTo'], 'links': ['partner'],
        'hints': {'date': 'Created At', 'dim': 'Category', 'text': 'Description'}},
    'pjOnboarding': {
        'label': 'Partner onboarding', 'weight': 0.4,
        'aliases': ['partner onboarding', 'empanelment', 'empanelled', 'pob', 'channel partners', 'partner applications', 'new partners', 'onboarding partners'],
        'fields': ['createdAt', 'registrationDate', 'applicationStatus', 'operationalStatus', 'city', 'branch', 'assignedTo', 'partnerCode'],
        'owners': ['assignedTo'], 'links': ['self_partner'],
        'labels': {'assignedTo': 'RM'},
        'hints': {'date': 'Created At', 'dim': 'Application Status'}},
    'partnerPayouts': {
        'label': 'Partner payouts', 'weight': 1.0,
        'aliases': ['payout', 'payouts', 'commission', 'commissions', 'brokerage', 'partner business', 'partner revenue', 'partners', 'partner'],
        'fields': ['period', 'paidOn', 'createdAt', 'businessAmount', 'ratePct', 'tdsPct', 'status'],
        'owners': [], 'links': ['partner'],
        'labels': {'businessAmount': 'Business Amount', 'ratePct': 'Rate Percent', 'tdsPct': 'TDS Percent'},
        'hints': {'measure': 'Business Amount', 'date': 'Period', 'dim': 'Partner'}},
    'tasks': {
        'label': 'Tasks', 'weight': 0.3,
        'aliases': ['task', 'tasks', 'pendency', 'pending work', 'workload', 'productivity', 'turnaround', 'tat', 'overdue'],
        'fields': ['assignedDate', 'dueDate', 'createdAt', 'completedAt', 'taskType', 'urgencyLevel', 'priorityLevel', 'overallStatus',
                   'pendencyDueTo', 'qualityStatus', 'assignTo'],
        'owners': ['assignTo'], 'links': [],
        'labels': {'assignTo': 'Assigned To', 'overallStatus': 'Status'},
        'hints': {'date': 'Assigned Date', 'dim': 'Status'}},
    'meetings': {
        'label': 'Meetings', 'weight': 0.3,
        'aliases': ['meeting', 'meetings', 'appointments', 'visits'],
        'fields': ['scheduledDate', 'completedDate', 'createdAt', 'meetingType', 'status', 'meetingKind', 'platform', 'stage', 'assignTo'],
        'owners': ['assignTo'], 'links': ['client', 'partner'],
        'labels': {'assignTo': 'RM'},
        'hints': {'date': 'Scheduled Date', 'dim': 'Meeting Type'}},
    'callEntries': {
        'label': 'Calls', 'weight': 0.3,
        'aliases': ['call', 'calls', 'calling', 'dialled', 'call log'],
        'fields': ['callDate', 'createdAt', 'callType', 'callCategory', 'status', 'branch', 'sourceModule', 'loggedBy', 'duration'],
        'owners': ['loggedBy'], 'links': [],
        'labels': {'loggedBy': 'Caller'},
        'hints': {'date': 'Call Date', 'dim': 'Call Type'}},
    'insPolicies': {
        'label': 'Insurance policies', 'weight': 0.6,
        'aliases': ['insurance', 'policy', 'policies', 'premium', 'premiums', 'life insurance', 'health insurance', 'sum assured', 'renewal', 'renewals'],
        'fields': ['insCommencementDate', 'insMaturityDate', 'insNextDueDate', 'createdAt', 'insSumAssured', 'insPremium', 'insFundValue',
                   'insCategory', 'insCompany', 'insLifeType', 'insHealthType', 'insPlanName', 'insPremiumFrequency', 'status', 'source'],
        'owners': [], 'links': ['client', 'partner'],
        'labels': {'insCommencementDate': 'Commencement Date', 'insMaturityDate': 'Maturity Date', 'insNextDueDate': 'Next Due Date',
                   'insSumAssured': 'Sum Assured', 'insPremium': 'Premium', 'insFundValue': 'Fund Value', 'insCategory': 'Category',
                   'insCompany': 'Insurer', 'insLifeType': 'Life Type', 'insHealthType': 'Health Type', 'insPlanName': 'Plan',
                   'insPremiumFrequency': 'Premium Frequency'},
        'hints': {'measure': 'Premium', 'date': 'Commencement Date', 'dim': 'Insurer'}},
    'websiteFqResults': {
        'label': 'Website FQ results', 'weight': 0.3,
        'aliases': ['website', 'website fq', 'fq results', 'fq result', 'financial quotient', 'website leads', 'fq test', 'fq tests'],
        'fields': ['receivedAt', 'completedAt', 'band', 'stageLabel', 'city', 'assignedTo', 'score'],
        'owners': ['assignedTo'], 'links': [],
        'labels': {'stageLabel': 'Stage', 'assignedTo': 'RM', 'score': 'FQ Score'},
        'hints': {'date': 'Received At', 'dim': 'Band', 'measure': 'FQ Score'}},
    'communications': {
        'label': 'Communications', 'weight': 0.2,
        'aliases': ['communication', 'communications', 'emails', 'email', 'whatsapp', 'sms', 'messages', 'outreach'],
        'fields': ['at', 'channel', 'direction', 'status', 'by', 'subject'],
        'owners': ['by'], 'links': ['client'],
        'labels': {'at': 'Date', 'by': 'Sent By'},
        'hints': {'date': 'Date', 'dim': 'Channel'}},
    'recommendations': {
        'label': 'Recommendations', 'weight': 0.3,
        'aliases': ['recommendation', 'recommendations', 'allocation', 'allocations', 'advice', 'proposal', 'proposals'],
        'fields': ['createdAt', 'productCategory', 'allocType', 'investmentMode', 'source', 'status', 'createdBy', 'schemes'],
        'owners': ['createdBy'], 'links': ['client', 'partner'],
        'labels': {'createdBy': 'Advisor'},
        'hints': {'measure': 'Recommended Amount', 'date': 'Created At', 'dim': 'Product Category'}},
    'clientGoals': {
        'label': 'Client goals', 'weight': 0.3,
        'aliases': ['goal', 'goals', 'target corpus', 'financial goals', 'retirement', 'education goal'],
        'fields': ['targetDate', 'createdAt', 'target', 'priority', 'horizon', 'createdBy', 'name'],
        'owners': ['createdBy'], 'links': ['client'],
        'labels': {'name': 'Goal', 'target': 'Target Amount'},
        'hints': {'measure': 'Target Amount', 'date': 'Created At', 'dim': 'Goal'}},
    'reviews': {
        'label': 'Portfolio reviews', 'weight': 0.3,
        'aliases': ['portfolio review', 'portfolio reviews', 'review meetings', 'rms', 'annual review'],
        'fields': ['meetingDate', 'createdAt', 'rmsStatus', 'reviewType', 'meetingCategory', 'meetingMode', 'source', 'assignedTo'],
        'owners': ['assignedTo'], 'links': ['client', 'partner'],
        'labels': {'rmsStatus': 'Status', 'assignedTo': 'RM'},
        'hints': {'date': 'Meeting Date', 'dim': 'Status'}},
}
INTERNAL_WORDS = r'\b(internal|company|our|firm|boss|crm|my (business|clients|leads|team|partners))\b'


def public_catalog():
    """What Node needs: the field whitelist, which fields hold team ids, and the links to resolve."""
    return {k: {'label': v['label'], 'fields': v['fields'], 'owners': v.get('owners', []), 'links': v.get('links', [])} for k, v in CATALOG.items()}


def route(p, allowed, have_uploads=False):
    q = ' ' + norm(p['question']) + ' '
    asks_internal = bool(re.search(INTERNAL_WORDS, p['question'].lower())) or p.get('external')
    scores = {}
    for k in allowed:
        c = CATALOG.get(k)
        if not c:
            continue
        s = 0.0
        for a in c['aliases']:
            if f' {norm(a)} ' in q:
                s += 2 + len(a.split())
        if 'sentiment' in p['intents'] and k in ('clientFeedback', 'queries'):
            s += 3
        if s:
            scores[k] = s + c.get('weight', 0) * 0.5
    if have_uploads and not asks_internal:
        # A question about the chosen file stays on the file, unless it names BOSS data outright.
        return []
    if not scores:
        base = ['businessEntries', 'transactions', 'aumMonthly', 'leads', 'clients']
        return [k for k in base if k in allowed][:3]
    return sorted(scores, key=lambda k: -scores[k])[:3]


def _label(key, field):
    lab = CATALOG[key].get('labels', {}).get(field)
    if lab:
        return lab
    from .util import human
    return human(field)


def frame(key, rows):
    """Rows as Node sent them -> (DataFrame with readable column names) ready for cleaning."""
    c = CATALOG[key]
    rows = [r for r in rows if isinstance(r, dict)]
    if not rows:
        return None
    df = pd.DataFrame(rows)
    if key == 'recommendations' and 'schemes' in df.columns:
        def total(s):
            try:
                return sum(float(str(x.get('amount') or 0).replace(',', '')) for x in (s or []) if isinstance(x, dict))
            except (TypeError, ValueError):
                return None
        df['recommendedAmount'] = df['schemes'].map(total)
        df = df.drop(columns=['schemes'])
    if key == 'partnerPayouts' and 'businessAmount' in df.columns and 'ratePct' in df.columns:
        b = pd.to_numeric(df['businessAmount'].astype(str).str.replace(',', ''), errors='coerce')
        r = pd.to_numeric(df['ratePct'].astype(str).str.replace(',', ''), errors='coerce')
        df['payoutAmount'] = (b * r / 100).round(2)
    if key == 'aumMonthly' and 'month' in df.columns:
        df = df.sort_values('at' if 'at' in df.columns else 'month').drop_duplicates('month', keep='last')
        df['month'] = df['month'].astype(str).str.slice(0, 7) + '-01'
    keep = [f for f in c['fields'] if f in df.columns and f != 'schemes'] + [f for f in ('recommendedAmount', 'payoutAmount') if f in df.columns]
    keep += [l for l in LINKS if l in df.columns]
    df = df[keep]
    names = {f: _label(key, f) for f in keep}
    names.update({'client': 'Client', 'partner': 'Partner', 'recommendedAmount': 'Recommended Amount', 'payoutAmount': 'Payout Amount'})
    df = df.rename(columns=names)
    # Lists and objects are not analysable as values.
    for col in df.columns:
        if df[col].map(lambda v: isinstance(v, (list, dict))).any():
            df = df.drop(columns=[col])
    return df.astype(object).where(df.notna(), '').astype(str)


def tables(internal_data):
    """{key: {'rows': [...], 'retrievedAt'}} -> [Table]."""
    out = []
    for key, payload in (internal_data or {}).items():
        if key not in CATALOG:
            continue
        rows = payload.get('rows') if isinstance(payload, dict) else payload
        df = frame(key, rows or [])
        if df is None or df.empty:
            continue
        clean, types, rep = clean_table(df, dedupe=False)
        # A text field that only ever says the same few things is a category; ids stay ids.
        for col in ('Client', 'Partner'):
            if col in types and types[col] == 'id':
                types[col] = 'category'
        c = CATALOG[key]
        hints = {k: v for k, v in c.get('hints', {}).items() if v in clean.columns}
        if 'date' in c.get('hints', {}) and c['hints']['date'] not in clean.columns:
            dates = [col for col, t in types.items() if t == 'date']
            if dates:
                hints['date'] = max(dates, key=lambda col: clean[col].notna().sum())
        out.append(Table(c['label'], clean, types, {
            'kind': 'internal', 'kindLabel': 'BOSS data (your access)', 'name': c['label'], 'key': key, 'aliases': c['aliases'],
            'hints': hints, 'weight': c.get('weight', 0), 'retrievedAt': (payload.get('retrievedAt') if isinstance(payload, dict) else None),
            'family': 'boss:' + key, 'cleaning': rep}))
    return out
