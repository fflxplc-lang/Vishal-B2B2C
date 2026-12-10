#!/usr/bin/env node
/* RIA AI TEST BOOK (10-12-2026)

   A synthetic book for testing RIA AI end to end: six families and two
   individuals, three test team members, scheme-level holdings, SIPs, goals,
   insurance, financial plans, transactions, business entries, leads and
   client feedback. Every name starts with "QA " and every id with "QA-", so
   none of it can be mistaken for a real client and all of it comes out
   again with --remove.

   USE A TEST INSTANCE, never the live one (see docs/RIA-AI-TEST-PLAN.md).

     node scripts/ria-test-data.js --url https://test.example.in --email admin@example.in
         (asks for the password, or set RIA_TEST_PASSWORD)
     node scripts/ria-test-data.js --url ... --email ... --remove
     node scripts/ria-test-data.js --expected     # the figures the test plan expects, no server needed
     node scripts/ria-test-data.js --files DIR    # the upload files for the import / knowledge tests
     node scripts/ria-test-data.js --tracker FILE.xlsx   # the test cases of the plan, with Result / Notes columns

   Options: --yes (no confirmation), --allow-live (permit a host that looks like production).

   The script signs in as an administrator and writes through the same API
   the page uses (row patches: only QA- rows are added, changed or removed;
   nothing else in the store is touched). Dates are relative to the day it
   is run, so "birthday this month" and "goal in 6 years" stay true. */
'use strict';
const fs = require('fs');
const path = require('path');

const PREFIX = 'QA-';
const STORES = ['team', 'clients', 'leads', 'platformHoldings', 'platformSips', 'clientGoals', 'insPolicies',
  'transactions', 'businessEntries', 'clientFeedback'];

/* ---------------------------------------------------------------- dates */
function ymd(d){ return d.toISOString().slice(0, 10); }
function makeDates(today){
  const t = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate()));
  const yearsAgo = (y, month, day) => {           // a birthday y years back; month/day optional (0-based month)
    const d = new Date(t); d.setUTCFullYear(t.getUTCFullYear() - y);
    if(month !== undefined) d.setUTCMonth(month, day || 15);
    return ymd(d);
  };
  const inYears = y => { const d = new Date(t); d.setUTCFullYear(t.getUTCFullYear() + y); return ymd(d); };
  const monthsAgo = (m, day) => { const d = new Date(Date.UTC(t.getUTCFullYear(), t.getUTCMonth() - m, day || 10)); return ymd(d); };
  const lastMonthEnd = ymd(new Date(Date.UTC(t.getUTCFullYear(), t.getUTCMonth(), 0)));
  return {today: ymd(t), year: t.getUTCFullYear(), month: t.getUTCMonth(), yearsAgo, inYears, monthsAgo, lastMonthEnd,
    iso: s => s + 'T10:00:00.000Z'};
}

/* -------------------------------------------------------------- the book */
function buildDataset(today){
  const D = makeDates(today || new Date());
  const thisMonth = D.month, otherMonth = (D.month + 5) % 12;
  const created = D.iso(D.monthsAgo(30));

  /* Team: two RMs who each see only their own clients, and an approver. */
  const team = [
    {id: 'QA-RM1', name: 'QA Meera Rao', email: 'qa.meera.rao@example.test', role: 'Relationship Manager', branch: 'Varanasi', scope: 'own', status: 'Active',
      perms: {CMS: {view: 1, edit: 1, create: 1}, RMS: {view: 1}, LMS: {view: 1}, Business: {view: 1}}, adminFlags: {useAiAssistant: true}, createdAt: created},
    {id: 'QA-RM2', name: 'QA Arjun Sethi', email: 'qa.arjun.sethi@example.test', role: 'Relationship Manager', branch: 'Mumbai', scope: 'own', status: 'Active',
      perms: {CMS: {view: 1, edit: 1, create: 1}, RMS: {view: 1}, LMS: {view: 1}, Business: {view: 1}}, adminFlags: {useAiAssistant: true}, createdAt: created},
    {id: 'QA-APR', name: 'QA Kavita Approver', email: 'qa.kavita.approver@example.test', role: 'Manager', branch: 'Varanasi', scope: 'all', status: 'Active',
      perms: {CMS: {view: 1}, RMS: {view: 1}, LMS: {view: 1}, Business: {view: 1}}, adminFlags: {useAiAssistant: true, approveAllocations: true}, createdAt: created},
  ];

  const C = (id, o) => Object.assign({id: PREFIX + id, productCategory: 'Investment', investmentsStatus: 'Active', mailingCountry: 'India',
    createdAt: created, createdVia: 'RIA AI test book'}, o);
  const clients = [
    /* F1 — the Kapoor family, Varanasi, QA Meera Rao. A complete family: plan, goals, insurance, SIPs,
       one fund the firm does not recommend (Quant Multi Asset), two large caps that overlap. */
    C('C01', {cmsName: 'QA Rohan Kapoor', salutation: 'Mr.', gender: 'Male', dob: D.yearsAgo(42, thisMonth, 20), mobile: '9000000101', email: 'qa.rohan@example.test',
      pan: 'QAKPR0101A', mailingCity: 'Varanasi', mailingState: 'Uttar Pradesh', branch: 'Varanasi', rmName: 'QA-RM1', clientCategory: 'Alpha', segment: 'Salaried Professionals',
      kycStatus: 'Validated', mandateStatus: 'Approved', mandateAmount: '50000', riskProfile: 'Moderate', iseqScore: 11, iseqCategory: 'Moderate', iseqProfileDate: D.monthsAgo(4),
      annualIncome: '2400000', profession: 'IT Manager', maritalStatus: 'Married', familyOrIndividual: 'Family', familyMappingType: 'Family Head', relationshipWithFamilyHead: 'Self',
      numberOfNominee: '1', firstNomineeName: 'QA Neha Kapoor', firstNomineeRelation: 'Spouse', ucc: 'QAUCC0101', dateOfOnboarding: D.monthsAgo(30), convertedFromLeadId: 'QA-L01',
      formData: {QA7E: {
        'income.0.desc': 'Salary (annual)', 'income.0.gross': '2400000',
        'expenses.0.desc': 'Household', 'expenses.0.mode': 'Monthly', 'expenses.0.amt': '80000',
        'expenses.1.desc': 'School fees', 'expenses.1.mode': 'Yearly', 'expenses.1.amt': '300000',
        'loans.0.type': 'Home loan', 'loans.0.out': '3500000', 'loans.0.emi': '35000', 'loans.0.months': '150', 'loans.0.rate': '8.5',
        'family.0.name': 'QA Rohan Kapoor', 'family.0.relation': 'Self', 'family.1.name': 'QA Aarav Kapoor', 'family.1.relation': 'Son', 'family.1.dob': D.yearsAgo(12),
        'aspGoals.0.desc': 'New car', 'aspGoals.0.year': String(D.year + 2), 'aspGoals.0.pv': '800000',
        'finAssets.bank.0.name': 'Savings account', 'finAssets.bank.0.value': '600000'}},
      planRounds: [{n: 1, type: 'QA7E'}]}),
    C('C02', {cmsName: 'QA Neha Kapoor', salutation: 'Mrs.', gender: 'Female', dob: D.yearsAgo(39, thisMonth, 5), mobile: '9000000102', email: 'qa.neha@example.test',
      pan: 'QAKPN0102B', mailingCity: 'Varanasi', mailingState: 'Uttar Pradesh', branch: 'Varanasi', rmName: 'QA-RM1', clientCategory: 'Alpha', segment: 'Salaried Professionals',
      kycStatus: 'Validated', mandateStatus: 'Approved', riskProfile: 'Aggressive', iseqScore: 15, iseqCategory: 'Aggressive', iseqProfileDate: D.monthsAgo(4), annualIncome: '1200000',
      familyOrIndividual: 'Family', familyMappingType: 'Family Member', familyHeadLookup: 'QA-C01', relationshipWithFamilyHead: 'Spouse', numberOfNominee: '1',
      firstNomineeName: 'QA Rohan Kapoor', firstNomineeRelation: 'Spouse'}),
    C('C03', {cmsName: 'QA Aarav Kapoor', salutation: 'Mr.', gender: 'Male', dob: D.yearsAgo(12, otherMonth, 9), mobile: '9000000103', branch: 'Varanasi', rmName: 'QA-RM1',
      clientCategory: 'Beta', kycStatus: 'Not Registered', familyOrIndividual: 'Family', familyMappingType: 'Family Member', familyHeadLookup: 'QA-C01',
      relationshipWithFamilyHead: 'Son'}),

    /* F2 — the Iyer family, Mumbai, QA Arjun Sethi. Retired and Conservative, but holding a small cap
       (unsuitable) and two funds the firm does not recommend (UTI Low Duration, Axis Short Term). No SIPs. */
    C('C04', {cmsName: 'QA Suresh Iyer', salutation: 'Mr.', gender: 'Male', dob: D.yearsAgo(64, otherMonth, 3), mobile: '9000000104', email: 'qa.suresh@example.test',
      pan: 'QAIPS0104C', mailingCity: 'Mumbai', mailingState: 'Maharashtra', branch: 'Mumbai', rmName: 'QA-RM2', clientCategory: 'Beta', segment: 'Retired',
      kycStatus: 'Validated', mandateStatus: 'Pending', riskProfile: 'Conservative', iseqScore: 5, iseqCategory: 'Conservative', iseqProfileDate: D.monthsAgo(8),
      annualIncome: '600000', profession: 'Retired', sourceOfIncome: 'Pension', familyOrIndividual: 'Family', familyMappingType: 'Family Head', relationshipWithFamilyHead: 'Self',
      numberOfNominee: '1', firstNomineeName: 'QA Lakshmi Iyer', firstNomineeRelation: 'Spouse', ucc: 'QAUCC0104'}),
    C('C05', {cmsName: 'QA Lakshmi Iyer', salutation: 'Mrs.', gender: 'Female', dob: D.yearsAgo(61, otherMonth, 22), mobile: '9000000105', pan: 'QAIPL0105D',
      branch: 'Mumbai', rmName: 'QA-RM2', clientCategory: 'Beta', segment: 'Retired', kycStatus: 'Validated', riskProfile: 'Conservative', iseqCategory: 'Conservative',
      iseqProfileDate: D.monthsAgo(8), familyOrIndividual: 'Family', familyMappingType: 'Family Member', familyHeadLookup: 'QA-C04', relationshipWithFamilyHead: 'Spouse'}),

    /* F3 — the Shaikh family, Pune, QA Arjun Sethi. Young and Aggressive: small corpus, big SIPs, no
       insurance at all, no nominee, KYC not yet validated; the spouse has no PAN and no email. */
    C('C06', {cmsName: 'QA Imran Shaikh', salutation: 'Mr.', gender: 'Male', dob: D.yearsAgo(29, otherMonth, 11), mobile: '9000000106', email: 'qa.imran@example.test',
      pan: 'QASPI0106E', mailingCity: 'Pune', mailingState: 'Maharashtra', branch: 'Pune', rmName: 'QA-RM2', clientCategory: 'Charlie', segment: 'Young Family',
      kycStatus: 'Registered', mandateStatus: 'Pending', riskProfile: 'Aggressive', iseqScore: 15, iseqCategory: 'Aggressive', iseqProfileDate: D.monthsAgo(2),
      annualIncome: '1500000', profession: 'Software Engineer', familyOrIndividual: 'Family', familyMappingType: 'Family Head', relationshipWithFamilyHead: 'Self',
      numberOfNominee: '0'}),
    C('C07', {cmsName: 'QA Sana Shaikh', salutation: 'Mrs.', gender: 'Female', dob: D.yearsAgo(27, otherMonth, 1), mobile: '9000000107', branch: 'Pune', rmName: 'QA-RM2',
      clientCategory: 'Charlie', kycStatus: 'Not Registered', familyOrIndividual: 'Family', familyMappingType: 'Family Member', familyHeadLookup: 'QA-C06',
      relationshipWithFamilyHead: 'Spouse'}),

    /* F4 — QA Priya Nair, Delhi, QA Meera Rao. A doctor with everything in one fund (concentration), a
       risk profile 30 months old (expired), and life cover far below 10x income. */
    C('C08', {cmsName: 'QA Priya Nair', salutation: 'Dr.', gender: 'Female', dob: D.yearsAgo(36, otherMonth, 27), mobile: '9000000108', email: 'qa.priya@example.test',
      pan: 'QANPP0108F', mailingCity: 'Delhi', mailingState: 'Delhi', branch: 'Delhi', rmName: 'QA-RM1', clientCategory: 'Alpha', segment: 'Doctors',
      kycStatus: 'Validated', mandateStatus: 'Approved', riskProfile: 'Moderate', iseqScore: 10, iseqCategory: 'Moderate', iseqProfileDate: D.monthsAgo(30),
      annualIncome: '6000000', profession: 'Doctor', familyOrIndividual: 'Individual', familyMappingType: 'Individual', numberOfNominee: '1',
      firstNomineeName: 'QA Ravi Nair', firstNomineeRelation: 'Father'}),

    /* F5 — QA Gupta Family HUF, Varanasi, QA Meera Rao. The 4th letter of the PAN is H: tax status HUF. */
    C('C09', {cmsName: 'QA Gupta Family HUF', dob: '', mobile: '9000000109', email: 'qa.guptahuf@example.test', pan: 'QAGHG0109G', mailingCity: 'Varanasi',
      mailingState: 'Uttar Pradesh', branch: 'Varanasi', rmName: 'QA-RM1', clientCategory: 'Beta', segment: 'Business Owners', kycStatus: 'Validated', mandateStatus: 'Approved',
      riskProfile: 'Moderate', iseqCategory: 'Moderate', iseqProfileDate: D.monthsAgo(6), familyOrIndividual: 'Individual', familyMappingType: 'Individual',
      numberOfNominee: '0'}),

    /* F6 — the Malhotra family, Mumbai, QA Arjun Sethi. The largest book (over ₹1 crore), NRI, KYC on
       hold; a daughter with a marriage goal in three years. One holding carries units, so it is
       valued at the live AMFI NAV by the advisor. */
    C('C10', {cmsName: 'QA Vikram Malhotra', salutation: 'Mr.', gender: 'Male', dob: D.yearsAgo(52, otherMonth, 14), mobile: '9000000110', email: 'qa.vikram@example.test',
      pan: 'QAMPV0110H', mailingCity: 'Mumbai', mailingState: 'Maharashtra', branch: 'Mumbai', rmName: 'QA-RM2', clientCategory: 'Alpha', segment: 'NRI',
      kycStatus: 'On Hold', mandateStatus: 'Pending', riskProfile: 'Moderate', iseqScore: 12, iseqCategory: 'Moderate', iseqProfileDate: D.monthsAgo(10),
      annualIncome: '9000000', profession: 'Business', familyOrIndividual: 'Family', familyMappingType: 'Family Head', relationshipWithFamilyHead: 'Self',
      numberOfNominee: '1', firstNomineeName: 'QA Ananya Malhotra', firstNomineeRelation: 'Daughter', ucc: 'QAUCC0110'}),
    C('C11', {cmsName: 'QA Ananya Malhotra', salutation: 'Ms.', gender: 'Female', dob: D.yearsAgo(22, otherMonth, 18), mobile: '9000000111', email: 'qa.ananya@example.test',
      pan: 'QAMPA0111J', branch: 'Mumbai', rmName: 'QA-RM2', clientCategory: 'Beta', kycStatus: 'Validated', riskProfile: 'Moderate', iseqCategory: 'Moderate',
      iseqProfileDate: D.monthsAgo(10), familyOrIndividual: 'Family', familyMappingType: 'Family Member', familyHeadLookup: 'QA-C10', relationshipWithFamilyHead: 'Daughter'}),

    /* An individual with no platform report at all: AUM comes from the BOSS ledger (one completed
       purchase, one pending). Birthday this month; Dormant. */
    C('C12', {cmsName: 'QA Kiran Joshi', salutation: 'Mr.', gender: 'Male', dob: D.yearsAgo(45, thisMonth, 25), mobile: '9000000112', email: 'qa.kiran@example.test',
      pan: 'QAJPK0112K', mailingCity: 'Varanasi', mailingState: 'Uttar Pradesh', branch: 'Varanasi', rmName: 'QA-RM1', clientCategory: 'Dormant',
      kycStatus: 'Validated', mandateStatus: 'Approved', riskProfile: 'Conservative', familyOrIndividual: 'Individual', familyMappingType: 'Individual', numberOfNominee: '1',
      firstNomineeName: 'QA Meena Joshi', firstNomineeRelation: 'Spouse'}),
  ];

  /* Holdings: scheme-level rows (statement values; no units, so the figures stay as written) plus one
     platform snapshot with asset-class sleeves, as a platform upload produces. */
  let hn = 0;
  const H = (client, schemeName, invested, current, extra) => Object.assign({id: PREFIX + 'H' + String(++hn).padStart(2, '0'), clientId: PREFIX + client,
    platform: 'Finowise', product: 'Mutual Fund', schemeName, invested, current, report: 'AUM', format: 'manual', source: 'manual',
    reportAsOn: D.lastMonthEnd, asOf: D.lastMonthEnd}, extra || {});
  const platformHoldings = [
    H('C01', 'Parag Parikh Flexi Cap Fund - Regular Plan - Growth', 520000, 700000, {xirr: 16.4}),
    H('C01', 'ICICI Prudential Large Cap Fund - Growth', 400000, 500000, {xirr: 13.1}),
    H('C01', 'HSBC Midcap Fund - Regular Growth', 300000, 380000, {xirr: 17.8}),
    H('C01', 'Quant Multi Asset Fund - Growth Option - Regular Plan', 100000, 110000, {xirr: 6.2}),
    H('C01', 'Axis Bluechip Fund - Regular Plan - Growth', 240000, 260000, {xirr: 5.9}),
    {id: PREFIX + 'H' + String(++hn).padStart(2, '0'), clientId: PREFIX + 'C01', platform: 'NJ', product: 'Mutual Fund', report: 'AUM', format: 'manual', source: 'manual',
      invested: 700000, current: 900000, xirr: 13.2, reportAsOn: D.lastMonthEnd, asOf: D.lastMonthEnd,
      sleeves: {Equity: {invested: 450000, current: 600000, xirr: 15.1}, Debt: {invested: 250000, current: 300000, xirr: 7.4}}},
    H('C02', 'Bandhan Small Cap Fund - Regular Plan - Growth', 300000, 450000, {xirr: 24.5}),
    H('C02', 'Kotak Contra Fund - Regular Plan - Growth', 250000, 300000, {xirr: 14.2}),
    H('C04', 'Aditya Birla Sun Life Corporate Bond Fund - Regular Plan - Growth', 1500000, 1800000, {xirr: 7.6}),
    H('C04', 'HDFC Gilt Fund - Growth Plan', 800000, 900000, {xirr: 7.1}),
    H('C04', 'ICICI Prudential Liquid Fund - Growth', 580000, 600000, {xirr: 6.8}),
    H('C04', 'HDFC Balanced Advantage Fund - Growth Plan', 900000, 1200000, {xirr: 12.9}),
    H('C04', 'UTI Low Duration Fund - Regular Plan - Growth', 380000, 400000, {xirr: 6.1}),
    H('C04', 'Bandhan Small Cap Fund - Regular Plan - Growth', 350000, 500000, {xirr: 22.0}),
    H('C05', 'HDFC Money Market Fund - Growth Option', 660000, 700000, {xirr: 7.0}),
    H('C05', 'Axis Short Term Fund - Regular Plan - Growth', 285000, 300000, {xirr: 6.4}),
    H('C06', 'Nippon India Multi Cap Fund - Growth Plan', 100000, 120000, {xirr: 18.0}),
    H('C06', 'Bandhan Small Cap Fund - Regular Plan - Growth', 80000, 90000, {xirr: 15.5}),
    H('C06', 'DSP Value Fund - Regular Plan - Growth', 55000, 60000, {xirr: 11.0}),
    H('C08', 'Franklin India Focused Equity Fund - Growth', 1400000, 2500000, {xirr: 11.2}),
    H('C09', 'ICICI Prudential Equity & Debt Fund - Growth', 1100000, 1500000, {xirr: 14.0}),
    H('C09', 'DSP Multi Asset Allocation Fund - Regular - Growth', 700000, 800000, {xirr: 12.0}),
    H('C10', 'Parag Parikh Flexi Cap Fund - Regular Plan - Growth', 2600000, 4000000, {xirr: 17.0}),
    H('C10', 'ICICI Prudential Large Cap Fund - Growth', 2200000, 3000000, {xirr: 13.5, units: 30000}),
    H('C10', 'HDFC Balanced Advantage Fund - Growth Plan', 1900000, 2500000, {xirr: 12.4}),
    H('C10', 'Aditya Birla Sun Life Corporate Bond Fund - Regular Plan - Growth', 1750000, 2000000, {xirr: 7.5}),
    H('C10', 'Nippon India Gold Savings Fund - Growth Plan', 600000, 800000, {xirr: 14.8}),
    H('C11', 'ICICI Prudential Large & Mid Cap Fund - Growth', 250000, 300000, {xirr: 15.0}),
  ];

  let sn = 0;
  const S = (client, schemeName, amount, status, extra) => Object.assign({id: PREFIX + 'S' + String(++sn).padStart(2, '0'), clientId: PREFIX + client,
    platform: 'Finowise', product: 'Mutual Fund', report: 'SIP', format: 'manual', source: 'manual', schemeName, amount, monthlyAmount: amount,
    frequency: 'Monthly', sipDate: '5', startDate: D.monthsAgo(24, 5), status, reportAsOn: D.lastMonthEnd, asOf: D.lastMonthEnd}, extra || {});
  const platformSips = [
    S('C01', 'Parag Parikh Flexi Cap Fund - Regular Plan - Growth', 15000, 'Active'),
    S('C01', 'HSBC Midcap Fund - Regular Growth', 10000, 'Active'),
    S('C01', 'Axis Bluechip Fund - Regular Plan - Growth', 5000, 'Ceased', {endDate: D.monthsAgo(3)}),
    S('C02', 'Bandhan Small Cap Fund - Regular Plan - Growth', 10000, 'Active'),
    S('C06', 'Nippon India Multi Cap Fund - Growth Plan', 8000, 'Active', {startDate: D.monthsAgo(14, 5)}),
    S('C06', 'Bandhan Small Cap Fund - Regular Plan - Growth', 7000, 'Active', {startDate: D.monthsAgo(14, 5)}),
    S('C06', 'DSP Value Fund - Regular Plan - Growth', 5000, 'Active', {startDate: D.monthsAgo(10, 5)}),
    S('C08', 'Franklin India Focused Equity Fund - Growth', 25000, 'Active'),
    S('C10', 'Parag Parikh Flexi Cap Fund - Regular Plan - Growth', 50000, 'Active'),
    S('C11', 'ICICI Prudential Large & Mid Cap Fund - Growth', 10000, 'Active'),
  ];

  let gn = 0;
  const G = (client, name, target, years, priority) => ({id: PREFIX + 'G' + String(++gn).padStart(2, '0'), clientId: PREFIX + client, name, target,
    targetDate: D.inYears(years), priority, horizon: years + ' years', createdAt: created, createdBy: 'QA-RM1'});
  const clientGoals = [
    G('C01', 'Aarav higher education', 2500000, 6, 'High'),
    G('C01', 'Retirement corpus', 50000000, 18, 'Medium'),
    G('C02', 'Europe holiday', 600000, 2, 'Low'),
    G('C04', 'Grandchild education gift', 1000000, 5, 'Medium'),
    G('C06', 'Home down payment', 1500000, 4, 'High'),
    G('C06', 'Financial independence', 30000000, 16, 'Medium'),
    G('C08', 'Clinic expansion', 5000000, 5, 'High'),
    G('C10', 'Retirement at 58', 80000000, 6, 'High'),
    G('C11', 'Wedding', 2000000, 3, 'High'),
  ];

  let pn = 0;
  const P = (client, o) => Object.assign({id: PREFIX + 'P' + String(++pn).padStart(2, '0'), clientId: PREFIX + client, status: 'Active', createdAt: created}, o);
  const insPolicies = [
    P('C01', {insCategory: 'Life Insurance', insLifeType: 'Term', insPlanName: 'QA Term Shield', insCompany: 'HDFC Life', insSumAssured: '10000000', insPremium: '18000', insPremiumFrequency: 'Yearly'}),
    P('C01', {insCategory: 'Health Insurance', insHealthType: 'Family Floater', insPlanName: 'QA Family Health', insCompany: 'Niva Bupa', insSumAssured: '1000000', insPremium: '28000', insPremiumFrequency: 'Yearly'}),
    P('C04', {insCategory: 'Health Insurance', insHealthType: 'Senior Citizen', insPlanName: 'QA Senior Care', insCompany: 'Star Health', insSumAssured: '500000', insPremium: '42000', insPremiumFrequency: 'Yearly'}),
    P('C08', {insCategory: 'Life Insurance', insLifeType: 'Term', insPlanName: 'QA Doctor Term', insCompany: 'ICICI Prudential Life', insSumAssured: '5000000', insPremium: '9000', insPremiumFrequency: 'Yearly'}),
    P('C10', {insCategory: 'Life Insurance', insLifeType: 'Term', insPlanName: 'QA NRI Term', insCompany: 'Max Life', insSumAssured: '20000000', insPremium: '65000', insPremiumFrequency: 'Yearly'}),
    P('C10', {insCategory: 'Health Insurance', insHealthType: 'Family Floater', insPlanName: 'QA Global Health', insCompany: 'Care Health', insSumAssured: '2500000', insPremium: '55000', insPremiumFrequency: 'Yearly'}),
  ];

  /* The BOSS ledger. Kiran Joshi's AUM comes from here (no platform report): ₹2,00,000 completed;
     the pending and rejected lines do not count. */
  let tn = 0;
  const T = (client, rm, type, amount, status, monthsBack, extra) => Object.assign({id: PREFIX + 'T' + String(++tn).padStart(2, '0'), clientId: PREFIX + client,
    rmName: rm, transactionType: type, productCategory: 'Mutual Fund', product: 'Mutual Fund', platform: 'Finowise', amount: String(amount), status,
    initiatedDate: D.monthsAgo(monthsBack, 12), createdAt: D.iso(D.monthsAgo(monthsBack, 12)), createdBy: rm, sourceModule: 'CMS'}, extra || {});
  const transactions = [
    T('C12', 'QA-RM1', 'Purchase', 200000, 'Completed', 5, {remarks: 'Lumpsum into ICICI Prudential Liquid Fund'}),
    T('C12', 'QA-RM1', 'Purchase', 150000, 'In Progress', 0, {remarks: 'Awaiting payment'}),
    T('C12', 'QA-RM1', 'Purchase', 90000, 'Rejected', 2, {remarks: 'Cheque bounced'}),
    T('C01', 'QA-RM1', 'SIP', 15000, 'Completed', 4, {sipAmount: '15000', remarks: 'SIP registered — Parag Parikh Flexi Cap'}),
    T('C06', 'QA-RM2', 'SIP', 8000, 'Completed', 3, {sipAmount: '8000'}),
    T('C10', 'QA-RM2', 'Purchase', 1000000, 'Completed', 2, {remarks: 'Lumpsum — HDFC Balanced Advantage'}),
    T('C04', 'QA-RM2', 'Redemption', 300000, 'Completed', 1, {remarks: 'Partial redemption for medical expense'}),
    T('C08', 'QA-RM1', 'Purchase', 500000, 'Submitted', 0),
  ];

  /* Daily Business Tracker: six months for the two RMs. Meera grows steadily; Arjun dips in the
     middle and spikes once (a ₹45 lakh lumpsum two months ago — the anomaly to find). */
  const businessEntries = [];
  let bn = 0;
  const meera = [180000, 210000, 240000, 260000, 300000, 340000];      // oldest → newest
  const arjun = [420000, 380000, 150000, 160000, 4500000, 390000];
  const clientsOf = {'QA-RM1': ['C01', 'C02', 'C08', 'C09'], 'QA-RM2': ['C04', 'C06', 'C10', 'C11']};
  [['QA-RM1', meera], ['QA-RM2', arjun]].forEach(([rm, series]) => series.forEach((total, i) => {
    const monthsBack = 5 - i;
    const parts = total >= 1000000 ? [total] : [Math.round(total * 0.5), Math.round(total * 0.3), total - Math.round(total * 0.5) - Math.round(total * 0.3)];
    parts.forEach((amt, j) => {
      const isIns = j === 2;
      businessEntries.push({id: PREFIX + 'B' + String(++bn).padStart(2, '0'), dbtType: isIns ? 'Insurance' : 'Investment',
        clientId: PREFIX + clientsOf[rm][(i + j) % 4], sourceOfBusiness: ['CMS', 'RMS', 'LMS'][j % 3], productCategory: isIns ? 'Other' : 'Mutual Fund',
        product: isIns ? 'Other' : 'Mutual Fund', platform: 'Finowise', transactionType: isIns ? 'Insurance Premium' : (j === 1 ? 'SIP' : 'Purchase'),
        executionDate: D.monthsAgo(monthsBack, 8 + j * 6), loggedDate: D.monthsAgo(monthsBack, 8 + j * 6), amount: String(amt), status: 'Completed',
        entryMode: 'Manual', createdBy: rm, createdAt: D.iso(D.monthsAgo(monthsBack, 8 + j * 6)), remarks: 'QA test business'});
    });
  }));

  /* Leads: one converted (Rohan's FQ result travels to the advisor), four open. */
  const leads = [
    {id: 'QA-L01', name: 'QA Rohan', lastName: 'Kapoor', mobile: '9000000101', email: 'qa.rohan@example.test', source: 'Client Referral', callType: 'Inbound',
      fslLevel: 'Level 3', productInterest: 'Mutual Funds', city: 'Varanasi', branch: 'Varanasi', assignTo: 'QA-RM1', fqScore: 72, fqCategory: 'Financially Aware',
      convertedToClientId: 'QA-C01', createdAt: D.iso(D.monthsAgo(31))},
    {id: 'QA-L02', name: 'QA Deepak', lastName: 'Verma', mobile: '9000000201', email: 'qa.deepak@example.test', source: 'Website', callType: 'Inbound', fslLevel: 'Level 2',
      productInterest: 'Health Insurance', city: 'Varanasi', branch: 'Varanasi', assignTo: 'QA-RM1', nextFollowup: D.monthsAgo(0, 1), createdAt: D.iso(D.monthsAgo(1))},
    {id: 'QA-L03', name: 'QA Farah', lastName: 'Khan', mobile: '9000000202', email: 'qa.farah@example.test', source: 'Seminar', callType: 'Outbound', fslLevel: 'Level 1',
      productInterest: 'Mutual Funds', city: 'Mumbai', branch: 'Mumbai', assignTo: 'QA-RM2', createdAt: D.iso(D.monthsAgo(0, 2))},
    {id: 'QA-L04', name: 'QA Gaurav', lastName: 'Singh', mobile: '9000000203', email: 'qa.gaurav@example.test', source: 'Social Media', callType: 'Inbound', fslLevel: 'Level 4',
      productInterest: 'PMS', city: 'Pune', branch: 'Pune', assignTo: 'QA-RM2', createdAt: D.iso(D.monthsAgo(2))},
    {id: 'QA-L05', name: 'QA Hema', lastName: 'Pillai', mobile: '9000000204', email: 'qa.hema@example.test', source: 'Client Referral', callType: 'Inbound', fslLevel: 'Level 2',
      productInterest: 'Life Insurance', city: 'Delhi', branch: 'Delhi', assignTo: 'QA-RM1', createdAt: D.iso(D.monthsAgo(0, 3))},
  ];

  /* Client feedback for the sentiment analysis: mostly happy, two unhappy. */
  const fb = [
    ['C01', 5, 'Very happy with the portfolio review, Meera explained everything clearly.'],
    ['C02', 4, 'Good returns this year, the app could be easier to use.'],
    ['C04', 2, 'Redemption took too long and nobody called me back. Disappointed.'],
    ['C06', 5, 'Excellent guidance on starting SIPs, thank you.'],
    ['C08', 3, 'Okay service, but I want a proper review of my single fund.'],
    ['C09', 4, 'Helpful team, statements arrive on time.'],
    ['C10', 1, 'KYC has been on hold for weeks. Very poor follow-up, frustrating.'],
    ['C11', 5, 'Great experience planning for my wedding goal.'],
  ];
  const clientFeedback = fb.map(([c, rating, comment], i) => ({id: PREFIX + 'FB' + String(i + 1).padStart(2, '0'), clientId: PREFIX + c, rating, comment,
    after: 'Review meeting', by: ['C01', 'C02', 'C08', 'C09'].includes(c) ? 'QA-RM1' : 'QA-RM2', at: D.iso(D.monthsAgo(i % 5, 3 + i))}));

  const stores = {team, clients, leads, platformHoldings, platformSips, clientGoals, insPolicies, transactions, businessEntries, clientFeedback};
  Object.entries(stores).forEach(([k, rows]) => {             // an id used twice would merge two rows into one
    const seen = new Set();
    rows.forEach(r => { if(seen.has(r.id)) throw new Error('duplicate id ' + r.id + ' in ' + k); seen.add(r.id); });
  });
  return {dates: D, stores};
}

/* ------------------------------------------------------- expected figures */
const inr = n => '₹' + Math.round(n).toLocaleString('en-IN');
function expectedFigures(ds){
  const s = ds.stores;
  const byClient = {};
  s.clients.forEach(c => { byClient[c.id] = {name: c.cmsName, current: 0, invested: 0, sip: 0, head: c.familyHeadLookup || c.id}; });
  s.platformHoldings.forEach(h => { const b = byClient[h.clientId]; b.current += h.current; b.invested += h.invested; });
  s.platformSips.forEach(x => { if(/active|live/i.test(x.status)) byClient[x.clientId].sip += x.monthlyAmount; });
  /* The ledger counts only for a client with no platform report. */
  const withReport = new Set(s.platformHoldings.map(h => h.clientId));
  s.transactions.filter(t => t.status === 'Completed' && !withReport.has(t.clientId)).forEach(t => {
    byClient[t.clientId].current += (/redemption/i.test(t.transactionType) ? -1 : 1) * Number(t.amount);
  });
  const families = {};
  Object.entries(byClient).forEach(([id, b]) => {
    const f = families[b.head] = families[b.head] || {head: byClient[b.head].name, members: [], current: 0, invested: 0, sip: 0};
    f.members.push(b.name); f.current += b.current; f.invested += b.invested; f.sip += b.sip;
  });
  const total = Object.values(byClient).reduce((a, b) => a + b.current, 0);
  const sipTotal = Object.values(byClient).reduce((a, b) => a + b.sip, 0);
  const rm = id => s.clients.filter(c => c.rmName === id);
  const sum = list => list.reduce((a, c) => a + byClient[c.id].current, 0);
  return {byClient, families, total, sipTotal,
    rm1: {name: 'QA Meera Rao', clients: rm('QA-RM1').length, aum: sum(rm('QA-RM1'))},
    rm2: {name: 'QA Arjun Sethi', clients: rm('QA-RM2').length, aum: sum(rm('QA-RM2'))},
    kycPending: s.clients.filter(c => c.kycStatus !== 'Validated').map(c => c.cmsName + ' (' + c.kycStatus + ')'),
    noSip: s.clients.filter(c => !s.platformSips.some(x => x.clientId === c.id && /active/i.test(x.status))).map(c => c.cmsName),
    over20L: s.clients.filter(c => byClient[c.id].current >= 2000000).map(c => c.cmsName + ' ' + inr(byClient[c.id].current)),
    birthdaysThisMonth: s.clients.filter(c => c.dob && Number(c.dob.slice(5, 7)) === ds.dates.month + 1).map(c => c.cmsName + ' (' + c.dob + ')'),
    noEmail: s.clients.filter(c => !c.email).map(c => c.cmsName),
    noPan: s.clients.filter(c => !c.pan).map(c => c.cmsName),
    noNominee: s.clients.filter(c => !Number(c.numberOfNominee)).map(c => c.cmsName),
  };
}
function printExpected(ds){
  const e = expectedFigures(ds);
  const out = [];
  out.push('RIA AI test book — expected figures (as of ' + ds.dates.today + ', statement values)');
  out.push('');
  out.push('Book total (Live AUM, only this data on the instance): ' + inr(e.total) + '   · active monthly SIP: ' + inr(e.sipTotal));
  out.push(e.rm1.name + ': ' + e.rm1.clients + ' clients, ' + inr(e.rm1.aum) + '   · ' + e.rm2.name + ': ' + e.rm2.clients + ' clients, ' + inr(e.rm2.aum));
  out.push('');
  out.push('Families (head · members · current · invested · active SIP/month):');
  Object.values(e.families).forEach(f => out.push('  ' + f.head + ' · ' + f.members.join(', ') + ' · ' + inr(f.current) + ' · ' + inr(f.invested) + ' · ' + inr(f.sip)));
  out.push('');
  out.push('Clients (current · invested · active SIP/month):');
  Object.values(e.byClient).forEach(b => out.push('  ' + b.name + ' · ' + inr(b.current) + ' · ' + inr(b.invested) + ' · ' + inr(b.sip)));
  out.push('');
  out.push('KYC not validated: ' + e.kycPending.join(', '));
  out.push('No active SIP: ' + e.noSip.join(', '));
  out.push('Invested ₹20 lakh or more (current value): ' + e.over20L.join(', '));
  out.push('Birthday this month: ' + e.birthdaysThisMonth.join(', '));
  out.push('No email: ' + e.noEmail.join(', ') + '   · No PAN: ' + e.noPan.join(', ') + '   · No nominee: ' + e.noNominee.join(', '));
  return out.join('\n');
}

/* ------------------------------------------------------------ the server */
async function connect(base, email, password){
  base = base.replace(/\/+$/, '');
  const health = await (await fetch(base + '/api/health', {cache: 'no-store'})).json().catch(() => null);
  if(!health || !health.gate) throw new Error('No BOSS server answered at ' + base + '/api/health');
  const r = await fetch(base + '/login', {method: 'POST', redirect: 'manual', headers: {'Content-Type': 'application/x-www-form-urlencoded'},
    body: 'email=' + encodeURIComponent(email) + '&password=' + encodeURIComponent(password)});
  const cookie = (r.headers.get('set-cookie') || '').split(';')[0];
  if(!cookie) throw new Error('Sign-in failed for ' + email + ' (HTTP ' + r.status + '). Check the e-mail and password; an account with two-factor sign-in cannot be used by this script.');
  const headers = {'Content-Type': 'application/json', Cookie: cookie, 'X-CRM-Build': health.gate, 'X-CRM-Stamped': '1', 'X-Client-Id': 'ria-test-data'};
  const api = async (method, p, body, extra) => {
    const res = await fetch(base + p, {method, headers: Object.assign({}, headers, extra || {}), body: body ? JSON.stringify(body) : undefined});
    let j = null; try { j = await res.json(); } catch(e){}
    return {status: res.status, body: j};
  };
  const me = await api('GET', '/api/me/access');
  if(me.status !== 200) throw new Error('Signed in, but the account could not be read (HTTP ' + me.status + ').');
  return {base, api};
}
async function readList(conn, key){
  const g = await conn.api('GET', '/api/storage/' + key);
  if(g.status === 404) return [];
  if(g.status !== 200) throw new Error('Could not read ' + key + ' (HTTP ' + g.status + ')');
  try { const v = JSON.parse((g.body || {}).value || '[]'); return Array.isArray(v) ? v : []; } catch(e){ return []; }
}
async function patchRows(conn, key, patch, extra){
  const r = await conn.api('PUT', '/api/storage/' + key, {patch: Object.assign({kind: 'rows'}, patch)}, extra);
  if(r.status !== 200) throw new Error(key + ': HTTP ' + r.status + ' ' + JSON.stringify(r.body || {}).slice(0, 300));
  return r.body;
}
async function seed(conn, ds, log){
  log = log || (() => {});
  const out = {};
  for(const key of STORES){
    const rows = ds.stores[key];
    const have = new Set((await readList(conn, key)).map(r => r && r.id));
    const adds = rows.filter(r => !have.has(r.id));
    const changes = rows.filter(r => have.has(r.id)).map(r => ({id: r.id, set: r}));
    for(let i = 0; i < adds.length; i += 50) await patchRows(conn, key, {adds: adds.slice(i, i + 50)});
    for(let i = 0; i < changes.length; i += 50) await patchRows(conn, key, {changes: changes.slice(i, i + 50)});
    out[key] = {added: adds.length, updated: changes.length};
    log('  ' + key.padEnd(17) + adds.length + ' added, ' + changes.length + ' updated');
  }
  return out;
}
async function remove(conn, log){
  log = log || (() => {});
  const out = {};
  for(const key of STORES.slice().reverse()){
    const ids = (await readList(conn, key)).filter(r => r && typeof r.id === 'string' && r.id.indexOf(PREFIX) === 0).map(r => r.id);
    for(let i = 0; i < ids.length; i += 100) await patchRows(conn, key, {removed: ids.slice(i, i + 100)}, {'X-CRM-Bulk-Remove': '1'});
    out[key] = ids.length;
    log('  ' + key.padEnd(17) + ids.length + ' removed');
  }
  return out;
}

/* ------------------------------------------------------- the upload files */
function writeFiles(dir, ds){
  const {xlsx: buildXlsx} = require(path.join(__dirname, '..', 'tests', 'lib', 'xlsx-write.js'));
  fs.mkdirSync(dir, {recursive: true});
  const D = ds.dates;
  const dmy = iso => iso ? iso.slice(8, 10) + '-' + iso.slice(5, 7) + '-' + iso.slice(0, 4) : '';
  const files = [];
  const xlsx = (name, rows) => { fs.writeFileSync(path.join(dir, name), buildXlsx('Sheet1', rows)); files.push(name); };
  const text = (name, body) => { fs.writeFileSync(path.join(dir, name), body); files.push(name); };

  /* 1. Clients through Setup › Bulk Import (the mapped importer, module Clients). Row 4 is wrong on
        purpose: a 9-digit mobile, a risk profile that is not on the list and an unknown branch. */
  xlsx('01-clients-bulk-import.xlsx', [
    ['CMS Name (Client Name)', 'Salutation', 'Date of Birth', 'Gender', 'Mobile', 'Email', 'PAN No.', 'Mailing City', 'Mailing State', 'Branch',
      'RM Name', 'Client Category', 'KYC Status', 'Product Category', 'Risk Profile', 'Annual Income (₹ INR)', 'Family or Individual', 'Family Head',
      'Relationship with Family Head'],
    ['QA Tarun Bose', 'Mr.', D.yearsAgo(47, 2, 12), 'Male', '9000000301', 'qa.tarun@example.test', 'QABPT0301L', 'Varanasi', 'Uttar Pradesh', 'Varanasi',
      'QA Meera Rao', 'Beta', 'Validated', 'Investment', 'Moderate', '1800000', 'Family', '', 'Self'],
    ['QA Rina Bose', 'Mrs.', D.yearsAgo(44, 7, 3), 'Female', '9000000302', 'qa.rina@example.test', 'QABPR0302M', 'Varanasi', 'Uttar Pradesh', 'Varanasi',
      'QA Meera Rao', 'Beta', 'Registered', 'Investment', 'Aggressive', '900000', 'Family', 'QA Tarun Bose', 'Spouse'],
    ['QA Wrong Values', 'Mr.', '31/02/1990', 'Male', '900000030', 'not-an-email', 'QAXX03', 'Nowhere', 'Atlantis', 'Atlantis',
      'Nobody', 'Gold', 'Maybe', 'Investment', 'Very Brave', 'lots', 'Individual', '', ''],
  ]);
  /* 2. Their MF holdings, generic MF holdings template (Platform AUM / SIP files › Finowise). */
  xlsx('02-mf-holdings-upload.xlsx', [
    ['Client Name', 'PAN', 'Mobile', 'Scheme Name', 'ISIN', 'Folio No', 'Category', 'Units', 'Avg NAV', 'Invested Amount', 'Current NAV', 'Current Value', 'XIRR'],
    ['QA Tarun Bose', 'QABPT0301L', '9000000301', 'Parag Parikh Flexi Cap Fund - Regular Plan - Growth', '', 'QA778101', 'Flexi Cap', '', '', '400000', '', '520000', '15.2'],
    ['QA Tarun Bose', 'QABPT0301L', '9000000301', 'HDFC Balanced Advantage Fund - Growth Plan', '', 'QA778102', 'Balanced Advantage', '', '', '300000', '', '345000', '12.1'],
    ['QA Rina Bose', 'QABPR0302M', '9000000302', 'Bandhan Small Cap Fund - Regular Plan - Growth', '', 'QA778103', 'Small Cap', '', '', '150000', '', '210000', '21.0'],
  ]);
  /* 3. Their SIPs, generic SIP template. */
  xlsx('03-sip-upload.xlsx', [
    ['Client Name', 'PAN', 'Scheme Name', 'ISIN', 'Folio No', 'SIP Amount', 'Frequency', 'SIP Date', 'Start Date', 'End Date', 'Status'],
    ['QA Tarun Bose', 'QABPT0301L', 'Parag Parikh Flexi Cap Fund - Regular Plan - Growth', '', 'QA778101', '12000', 'Monthly', '10', dmy(D.monthsAgo(12, 10)), '', 'Active'],
    ['QA Rina Bose', 'QABPR0302M', 'Bandhan Small Cap Fund - Regular Plan - Growth', '', 'QA778103', '6000', 'Monthly', '15', dmy(D.monthsAgo(6, 15)), '', 'Active'],
  ]);
  /* 4. A firm SOP for AI Control Center › Knowledge Base, with facts no model could guess. */
  text('04-knowledge-sop-high-value-redemption.md', [
    '# QA SOP — High-value redemption (test document)',
    '',
    'Applies to: every redemption request above ₹10,00,000 (ten lakh) in a single folio.',
    '',
    '1. The RM records the request in BOSS within 30 minutes of receiving it.',
    '2. The Branch Head must sign off within 4 working hours. Code word for the sign-off mail: **AMBER-LOTUS**.',
    '3. Operations calls the client back on the registered mobile before submitting (call-back verification).',
    '4. If the client is a senior citizen (60+), a second call is made by the Compliance desk.',
    '5. TAT: the redemption is submitted to the RTA the same working day if signed off before 1:30 PM.',
    '',
    'Escalation: QA Kavita Approver, then the Compliance Head.',
  ].join('\n') + '\n');
  /* 5. A client's own document for "saved references" (Rohan Kapoor's family plan). */
  text('05-reference-kapoor-family-plan.txt', [
    'QA KAPOOR FAMILY — FINANCIAL PLAN SUMMARY (test document)',
    'Prepared for: QA Rohan Kapoor and QA Neha Kapoor',
    '',
    'Term insurance: HDFC Life "QA Term Shield", policy number QA-TERM-778812, sum assured ₹1,00,00,000, premium ₹18,000 a year, renewal every 14 March.',
    'Health insurance: Niva Bupa family floater ₹10,00,000, policy number QA-HLT-445210.',
    'Emergency fund target: ₹4,80,000 (six months of expenses), held in a savings account and a liquid fund.',
    'Education goal: ₹25,00,000 for QA Aarav Kapoor in 6 years; current SIP ₹25,000 a month.',
    'Will: drafted, to be registered by the end of next quarter. Executor: QA Neha Kapoor.',
  ].join('\n') + '\n');
  /* 6. A sample report to use as a format ("read this report and I want the exact report of client X"). */
  text('06-sample-report-format.csv', [
    'Client Name,Scheme,Invested,Current Value,Gain,XIRR %',
    'Sample Client,Example Flexi Cap Fund,100000,125000,25000,14.5',
    'Sample Client,Example Liquid Fund,50000,52000,2000,6.8',
  ].join('\n') + '\n');
  /* 7. Text to paste into the chat for "new client from pasted text". */
  text('07-onboarding-paste-texts.txt', [
    'GOOD — should draft a complete client and allow Direct Save:',
    'Add new client: Name: QA Manoj Tiwari, Mobile: 9000000401, PAN: QATPM0401N, DOB: 14/07/1988, Email: qa.manoj@example.test, Branch: Varanasi, Bank: HDFC Bank, A/c: 501004321098, IFSC: HDFC0000123, Individual, Product: Investment',
    '',
    'DUPLICATE — PAN already belongs to QA Rohan Kapoor; must warn and refuse Direct Save:',
    'Add new client: Name: QA Rohan K, Mobile: 9000000499, PAN: QAKPR0101A, Individual, Product: Investment',
    '',
    'BAD VALUES — must list every problem and mask the Aadhaar:',
    'Add new client: Name: QA Bad Values, Mobile: 12345, PAN: QABV12, Email: not-an-email, Branch: Atlantis, Aadhaar: 1234 5678 9012',
  ].join('\n') + '\n');
  return files;
}

/* The cases are kept in one place, the plan's tables; this turns them into a
   tracker a tester fills in. */
function writeTracker(file){
  const {xlsxBook} = require(path.join(__dirname, '..', 'tests', 'lib', 'xlsx-write.js'));
  const md = fs.readFileSync(path.join(__dirname, '..', 'docs', 'RIA-AI-TEST-PLAN.md'), 'utf8');
  const strip = s => s.replace(/`/g, '').replace(/\*/g, '').trim();
  const rows = [['ID', 'Area', 'Login as', 'Steps / prompt', 'Expected', 'Needs model', 'Result (Pass / Fail / Blocked)', 'Tested by', 'Date', 'Notes']];
  md.split('\n').forEach(line => {
    const m = line.match(/^\|\s*([A-L]\d\d)\s*\|(.*)\|\s*$/);
    if(!m) return;
    const cells = m[2].split('|').map(strip);
    rows.push([m[1]].concat(cells.slice(0, 5), ['', '', '', '']));
  });
  fs.writeFileSync(file, xlsxBook([{name: 'Test cases', rows}]));
  return rows.length - 1;
}

/* ------------------------------------------------------------------- CLI */
function argv(){
  const a = process.argv.slice(2), o = {};
  for(let i = 0; i < a.length; i++){
    const k = a[i];
    if(!k.startsWith('--')) continue;
    const key = k.slice(2);
    if(['remove', 'yes', 'expected', 'allow-live', 'help'].includes(key)) o[key] = true;
    else o[key] = a[++i];
  }
  return o;
}
function ask(q, hidden){
  return new Promise(resolve => {
    const rl = require('readline').createInterface({input: process.stdin, output: process.stdout});
    if(hidden){ rl._writeToOutput = s => { if(s.indexOf(q) === 0) process.stdout.write(q); }; }
    rl.question(q, ans => { rl.close(); if(hidden) process.stdout.write('\n'); resolve(ans); });
  });
}
async function main(){
  const o = argv();
  if(o.help || (!o.url && !o.expected && !o.files && !o.tracker)){
    console.log(fs.readFileSync(__filename, 'utf8').split('*/')[0].replace(/^#![^\n]*\n\/\* ?/, ''));
    return;
  }
  const ds = buildDataset(new Date());
  if(o.expected){ console.log(printExpected(ds)); return; }
  if(o.tracker){ console.log('Wrote ' + writeTracker(path.resolve(o.tracker)) + ' test cases to ' + path.resolve(o.tracker)); if(!o.url && !o.files) return; }
  if(o.files){ const f = writeFiles(path.resolve(o.files), ds); console.log('Wrote ' + f.length + ' files to ' + path.resolve(o.files) + ':\n  ' + f.join('\n  ')); if(!o.url) return; }
  if(!o.email){ console.error('Give --email of an administrator account.'); process.exit(2); }
  const host = (() => { try { return new URL(o.url).hostname; } catch(e){ return ''; } })();
  if(!o['allow-live'] && /^(one|partner)\.|freedomlifex\.co\.in$/i.test(host)){
    console.error('Refusing: ' + host + ' looks like the live BOSS. Use a test instance (docs/RIA-AI-TEST-PLAN.md), or pass --allow-live if you really mean it.');
    process.exit(2);
  }
  const password = process.env.RIA_TEST_PASSWORD || await ask('Password for ' + o.email + ': ', true);
  const conn = await connect(o.url, o.email, password);
  const what = o.remove ? 'REMOVE every QA- test record from' : 'ADD the RIA AI test book (QA- records) to';
  if(!o.yes){
    const clients = await readList(conn, 'clients');
    const real = clients.filter(c => !(c && String(c.id).indexOf(PREFIX) === 0)).length;
    const ans = await ask(what + ' ' + conn.base + ' (it has ' + real + ' other clients)? Type yes: ');
    if(String(ans).trim().toLowerCase() !== 'yes'){ console.log('Nothing done.'); return; }
  }
  if(o.remove){ console.log('Removing:'); await remove(conn, console.log); console.log('Done. Removed records are in Setup › Recycle Bin if you need one back.'); return; }
  console.log('Loading the test book:');
  await seed(conn, ds, console.log);
  console.log('\n' + printExpected(ds));
  console.log('\nNext: create sign-ins for QA Meera Rao, QA Arjun Sethi and QA Kavita Approver in Setup › Users & Access, then follow docs/RIA-AI-TEST-PLAN.md.');
}
if(require.main === module) main().catch(e => { console.error('Failed: ' + (e && e.message || e)); process.exit(1); });

module.exports = {buildDataset, expectedFigures, printExpected, connect, seed, remove, writeFiles, writeTracker, PREFIX, STORES};
