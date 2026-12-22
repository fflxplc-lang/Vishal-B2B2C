"""The family financial plan: its money maths, the SIP and tax checks, and what it may and may not say.

    python3 -m unittest discover -s ria_engine/tests -v
"""
import datetime
import json
import os
import re
import tempfile
import unittest

from ria_engine import db as dbmod
from ria_engine import financial_plan as fp
from ria_engine import server

AS_OF = '2026-11-30'
PAN1, PAN2, MOBILE, EMAIL = 'ZZZPR1234Z', 'ZZZPM1234Z', '9876543210', 'zz.ravi@example.test'


def stores():
    clients = [{'id': 'c1', 'cmsName': 'ZZ Ravi Plan', 'pan': PAN1, 'mobile': MOBILE, 'email': EMAIL, 'address': '12 ZZ Street', 'bankAccount': '123456789012',
                'dob': '1985-04-10', 'riskProfile': 'Moderate', 'clientCode': 'ZZ001', 'annualIncome': 2400000,
                'family': [{'name': 'ZZ Aarav', 'relation': 'Son', 'dob': '2015-06-01'}, {'name': 'ZZ Anya', 'relation': 'Daughter', 'dob': '2019-02-01'}]},
               {'id': 'c2', 'cmsName': 'ZZ Meera Plan', 'pan': PAN2, 'dob': '1988-09-20', 'clientCode': 'ZZ002'}]
    h = lambda i, c, n, inv, cur, d, x=None: {'id': i, 'clientId': c, 'schemeName': n, 'invested': inv, 'current': cur, 'purchaseDate': d, 'xirr': x}
    hold = [h('h1', 'c1', 'Quant Flexi Cap Gr Reg Plan', 300000, 420000, '2021-01-05'),
            h('h2', 'c1', 'Tata Flexi Cap Reg Gr', 150000, 160000, '2022-03-05', 0.0),
            h('h3', 'c1', 'ICICI Pru Corp Bond Gr', 100000, 112000, '2023-01-05'),
            h('h4', 'c2', 'Parag Parikh Flexi Cap Fund Regular Growth', 7500, 8100, '2025-04-05'),
            h('h5', 'c2', 'HDFC Balanced Advantage Fund Regular Growth', 60000, 66000, '2026-06-05')]
    sips = [{'id': 's1', 'clientId': 'c1', 'schemeName': 'Quant Flexi Cap Gr Reg Plan', 'monthlyAmount': 5000, 'startDate': '2021-01-05', 'sipDate': 5, 'status': 'Active', 'invested': 300000},
            {'id': 's2', 'clientId': 'c2', 'schemeName': 'Parag Parikh Flexi Cap Fund Regular Growth', 'monthlyAmount': 4500, 'startDate': '2025-04-05', 'sipDate': 5, 'status': 'Active', 'invested': 7500},
            {'id': 's3', 'clientId': 'c1', 'schemeName': 'Tata Flexi Cap Reg Gr', 'monthlyAmount': 5000, 'startDate': '2022-03-05', 'sipDate': 5, 'status': 'Cancelled'}]
    return {'clients': clients, 'platformHoldings': hold, 'platformSips': sips, 'transactions': [], 'schemes': [], 'team': []}


REQ = {'client_ids': ['c1', 'c2'], 'monthly_expenses': 80000, 'as_of': AS_OF,
       'goals': [{'name': 'Aarav UG', 'kind': 'education', 'year': 2033, 'cost_today': 2500000},
                 {'name': 'Anya UG', 'kind': 'education', 'year': 2037, 'cost_today': 2500000}]}


class MathTest(unittest.TestCase):
    def test_flat_sip_matches_the_annuity_formula(self):
        i = fp.monthly_rate(12.0)
        for years in (1, 5, 15):
            want = 10000 * ((1 + i) ** (12 * years) - 1) / i
            self.assertAlmostEqual(fp.fv_stepup_sip(10000, 12.0, years, 0), want, delta=0.01)

    def test_step_up_sip_by_hand(self):
        i = fp.monthly_rate(10.0)
        year = ((1 + i) ** 12 - 1) / i
        want = 1000 * year * 1.10 + 1100 * year            # year 1 grows a further year; year 2 is 10% higher
        self.assertAlmostEqual(fp.fv_stepup_sip(1000, 10.0, 2, 10.0), want, delta=1e-6)

    def test_required_sip_reaches_the_target_and_flat_needs_about_twice(self):
        need = fp.required_sip(1e7, 10.0, 20, 10.0)
        self.assertAlmostEqual(fp.fv_stepup_sip(need, 10.0, 20, 10.0), 1e7, delta=1)
        ratio = fp.required_sip(1e7, 10.0, 20, 0.0) / need
        self.assertTrue(1.7 < ratio < 2.4, ratio)

    def test_growing_annuity_pv(self):
        self.assertAlmostEqual(fp.growing_annuity_pv(100000, 6.0, 6.0, 30), 3000000, delta=0.01)   # r = g: N × first year
        brute = sum(100000 * 1.06 ** k / 1.08 ** k for k in range(35))                             # paid at the start of each year
        self.assertAlmostEqual(fp.growing_annuity_pv(100000, 8.0, 6.0, 35), brute, delta=0.01)

    def test_xirr(self):
        d0 = datetime.date(2024, 1, 1)
        self.assertAlmostEqual(fp.xirr([(d0, -100), (d0 + datetime.timedelta(days=365), 110)]), 0.10, places=6)
        r = 0.12
        flows = [(fp.add_months(d0, k), -1000) for k in range(24)]
        end = fp.add_months(d0, 24)
        flows.append((end, sum(1000 * (1 + r) ** ((end - d).days / 365.0) for d, _ in flows)))
        self.assertAlmostEqual(fp.xirr(flows), r, places=5)
        self.assertIsNone(fp.xirr([(d0, -100)]))

    def test_instalments_and_next_due(self):
        a = fp.parse_date(AS_OF)
        self.assertEqual(fp.instalments_due(datetime.date(2025, 4, 5), a, 5), 20)
        self.assertEqual(fp.next_due(a, 5), datetime.date(2026, 12, 5))
        self.assertEqual(fp.rupees(4284560.67), '₹42,84,561')


class PlanTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.p = fp.build(REQ, stores())

    def test_fourteen_sections_and_status(self):
        self.assertEqual([s['n'] for s in self.p['sections']], list(range(15)))
        self.assertIn('DRAFT for advisor review', self.p['status'])
        self.assertIn('DRAFT for advisor review', self.p['answer'])

    def test_retirement_runs_to_the_younger_spouse_age_100(self):
        a = self.p['assumptions']
        self.assertEqual(a['younger_member'], 'ZZ Meera Plan')
        self.assertEqual(a['horizon_end_year'], 1988 + 100)
        ret = next(g for g in self.p['goals'] if g['kind'] == 'retirement')
        self.assertEqual(ret['year'], 1985 + 60)
        first = 80000 * 12 * 1.06 ** (2045 - 2026)
        self.assertAlmostEqual(ret['future'], fp.growing_annuity_pv(first, 8.0, 6.0, 2088 - 2045), delta=5)
        self.assertEqual([round(s['post']) for s in ret['sensitivity']], [7, 8, 9])
        self.assertGreater(ret['sensitivity'][0]['corpus'], ret['sensitivity'][2]['corpus'])

    def test_education_goal_and_step_up_sip(self):
        g = next(x for x in self.p['goals'] if x['name'] == 'Aarav UG')
        self.assertAlmostEqual(g['future_total'], 2500000 * 1.08 ** 7, delta=1)
        self.assertAlmostEqual(fp.fv_stepup_sip(g['sip_step'], g['ret_rate'], g['years'], 10) + g['seed_fv'], g['future_total'], delta=5)
        self.assertGreater(g['sip_flat'], g['sip_step'])

    def test_missing_instalments_and_stopped_sip(self):
        f = ' '.join(self.p['sip_findings'])
        self.assertRegex(f, r'ZZ Meera Plan, Parag Parikh Flexi Cap Fund Regular Growth: 20 instalments of ₹4,500 .*₹90,000 expected\) but only ₹7,500 is invested — about 18 instalment')
        self.assertIn('Stopped SIP — ZZ Ravi Plan, Tata Flexi Cap Reg Gr', f)
        self.assertIn('No step-up', f)
        self.assertNotIn('Quant Flexi Cap Gr Reg Plan: ', ' '.join(x for x in self.p['sip_findings'] if 'Missing' in x))   # 71 × ₹5,000 vs ₹3,00,000: within 60%

    def test_approximate_xirr_labels(self):
        by = {r['fund']: r['xirr'] for r in self.p['performance']}
        self.assertTrue(by['Quant Flexi Cap Gr Reg Plan']['label'].startswith('about '))
        self.assertTrue(by['HDFC Balanced Advantage Fund Regular Growth']['label'].startswith('too short to judge'))
        self.assertTrue(any('XIRR 0.00%' in x and 'Tata Flexi Cap' in x for x in self.p['inconsistencies']))

    def test_two_pans_two_point_five_lakh(self):
        t = self.p['tax']
        self.assertEqual(t['combined_exempt'], 250000)
        for m in t['members']:
            self.assertLessEqual(m['harvest'], 125000)
        ravi = next(m for m in t['members'] if m['member'] == 'ZZ Ravi Plan')
        self.assertEqual(ravi['lt_equity_gain'], 120000 + 10000)            # Quant and Tata, both over 12 months; the bond fund is not equity
        self.assertIn('₹2,50,000 across 2 members', json.dumps(self.p['sections'], ensure_ascii=False))

    def test_assumed_inputs_are_marked_and_listed(self):
        self.assertTrue(any('ZZ Meera Plan: risk profile Moderate' in a for a in self.p['assumed']))
        need = ' '.join(self.p['info_needed'])
        for w in ('Annual income of ZZ Meera Plan', 'Tax regime', 'EPF / PPF / NPS', 'Loans and EMIs', 'insurance', 'CAS with purchase dates', 'Bank account each SIP'):
            self.assertIn(w, need)
        self.assertNotIn('Annual income of ZZ Ravi Plan', need)
        p2 = fp.build(dict(REQ, monthly_expenses=None), stores())
        self.assertIn('Monthly household expenses ₹50,000', p2['assumed'])

    def test_scenarios_and_plan_a(self):
        s = self.p['scenarios']
        self.assertEqual([x['funded'] for x in s][-1], [100.0] * len(self.p['goals']))
        self.assertLess(s[0]['funded'][-1], s[1]['funded'][-1])            # a step-up funds more than flat SIPs
        self.assertAlmostEqual(sum(r['plan_a'] for r in self.p['plan_a']), self.p['plan_a_total'], delta=1)

    def test_compliant_words_and_no_personal_details(self):
        blob = json.dumps(self.p, ensure_ascii=False)
        self.assertIsNone(re.search(r'\b(buy|sell)\b', blob, re.I))
        for secret in (PAN1, PAN2, MOBILE, EMAIL, '12 ZZ Street', '123456789012'):
            self.assertNotIn(secret, blob)
        acts = {r['action'] for rows in self.p['playbook'].values() for r in rows}
        self.assertTrue(acts <= {'Hold', 'Reduce', 'Switch', 'Review'}, acts)
        self.assertEqual(fp.clean('Do not sell or buy now'), 'Do not Redeem or Add now')

    # ---- the advisory depth of the firm's 14-section standard ----
    def test_summary_findings_are_numbered_and_quantified(self):
        f, sc = self.p['summary_findings'], self.p['scenarios']
        self.assertGreaterEqual(len(f), 6)
        gn = [g['name'] for g in self.p['goals']]
        flat = ', '.join('%s about %.0f%%' % (n, min(100, v)) for n, v in zip(gn, sc[0]['funded']))
        step = ', '.join('%s about %.0f%%' % (n, min(100, v)) for n, v in zip(gn, sc[1]['funded']))
        self.assertIn('On the current course (flat SIPs): ' + flat, f[0])
        self.assertIn('lifts these to ' + step, f[0])
        self.assertIn('no extra money on day one', f[0])
        blob = ' '.join(f)
        self.assertIn('Retirement must be planned for ZZ Meera Plan’s lifespan: 3 years younger, so the retirement phase runs to 2088 — 43 years, not 40.', blob)
        self.assertRegex(blob, r'₹1\.25 lakh yearly equity LTCG exemption \(₹2,50,000 across 2 PANs\), and the family’s total unrealised gain is ₹1,48,600')
        self.assertRegex(blob, r'\d funds have lagged: .*Tata Flexi Cap \(about [\d.]+%\).*below a typical bank FD \(about 7%\)')
        self.assertIn('Report errors: 1 record inconsistency', blob)
        self.assertIn('more aggressive than a Moderate profile', blob)
        sec1 = next(s for s in self.p['sections'] if s['n'] == 1)
        mf = next(i for i in sec1['items'] if i.get('title') == 'Main findings')
        self.assertTrue(all(l.startswith('%d. ' % (k + 1)) for k, l in enumerate(mf['lines'])))
        need = next(i for i in sec1['items'] if i.get('title') == 'What the goals need')
        self.assertEqual(need['rows'][-1][0], 'Total')
        self.assertIn('roughly double', json.dumps(sec1, ensure_ascii=False))

    def test_scenario_funded_percentages_by_hand(self):
        H, goals, need = self.p['household'], self.p['goals'], self.p['need_total']
        for k, (amount, stepup) in enumerate([(H['sip'], 0), (H['sip'], 10)]):
            for g, got in zip(goals, self.p['scenarios'][k]['funded']):
                fv = fp.fv_stepup_sip(amount * g['sip_step'] / need, g['ret_rate'], g['years'], stepup)
                self.assertAlmostEqual(got, (g['seed_fv'] + fv) / g['future_total'] * 100, delta=0.05)
        b = self.p['scenarios'][2]
        self.assertEqual(b['monthly'], round((H['sip'] + self.p['plan_a_total']) / 2 / 100) * 100)

    def test_five_priority_actions_and_seven_step_timeline(self):
        pr = self.p['priorities']
        self.assertEqual(len(pr), 5)
        self.assertIn('₹4,80,000 emergency fund', pr[1])
        self.assertIn('move towards %s now and %s over time' % (fp.rupees(self.p['plan_b_total']), fp.rupees(self.p['plan_a_total'])), pr[2])
        self.assertRegex(pr[4], r'Switch Tata Flexi Cap → Quant Flexi Cap.*Stop SIP in Parag Parikh Flexi Cap \(hold the units\)')
        self.assertEqual([w.split(' (')[0] for w, _ in self.p['timeline']],
                         ['Within 2 weeks', 'Before the next SIP date', 'Within 1 month', 'By FY end', 'Every April', 'After 12 months', 'Glide-path trigger year'])
        self.assertIn('05 Dec 2026', self.p['timeline'][1][0])
        self.assertIn('Check the missing instalments: ZZ Meera Plan, Parag Parikh', self.p['timeline'][1][1])

    def test_orphan_sip_is_flagged_but_a_round_lump_is_not(self):
        st = stores()
        st['platformHoldings'].append({'id': 'h6', 'clientId': 'c2', 'schemeName': 'ICICI Pru Passive Multi-Asset FoF Reg Gr', 'invested': 13500, 'current': 14000, 'purchaseDate': '2025-06-05'})
        p = fp.build(REQ, st)
        f = ' '.join(p['sip_findings'])
        self.assertIn('Orphan SIP — ZZ Meera Plan, ICICI Pru Passive Multi-Asset FoF Reg Gr: ₹13,500 invested (about 3 instalments of ₹4,500)', f)
        self.assertNotIn('ICICI Pru Corp Bond', f)                       # ₹1,00,000 in one go is a lump sum
        self.assertNotIn('Orphan', ' '.join(self.p['sip_findings']))

    def test_plan_a_scheme_by_scheme(self):
        rows, H = self.p['plan_a'], self.p['household']
        quant = next(r for r in rows if r['fund'] == 'Quant Flexi Cap Gr Reg Plan')
        self.assertEqual((quant['kind'], quant['now'], quant['plan_a']), ('kept', 5000, 5000))     # being trimmed, so its SIP stays flat
        pp = next(r for r in rows if r['fund'].startswith('Parag Parikh'))
        self.assertEqual((pp['kind'], pp['plan_a']), ('stop', 0))
        self.assertTrue(any(r['kind'] == 'new' and r['fund'].endswith('(new — Add from basket)') and r['cls'] == 'Debt' for r in rows))
        self.assertAlmostEqual(sum(r['now'] for r in rows), H['sip'], delta=1)
        self.assertGreaterEqual(self.p['plan_a_total'], self.p['need_total'] - 1)
        self.assertAlmostEqual(sum(s['plan_a'] for s in self.p['plan_subtotals']), self.p['plan_a_total'], delta=1)
        self.assertAlmostEqual(sum(self.p['plan_mix'].values()), 100, delta=0.5)
        sips = {r['holding']: r['sip'] for rows in self.p['playbook'].values() for r in rows}
        self.assertEqual(sips['Quant Flexi Cap Gr Reg Plan'], 'Keep SIP ₹5,000')
        self.assertEqual(sips['Parag Parikh Flexi Cap Fund Regular Growth'], 'Stop SIP (redirect to the target)')
        sec12 = json.dumps(next(s for s in self.p['sections'] if s['n'] == 12), ensure_ascii=False)
        for w in ('ZZ Ravi Plan subtotal', 'ZZ Meera Plan subtotal', 'Household total', '% equity', 'Plan B (₹'):
            self.assertIn(w, sec12)

    def test_reading_the_numbers_lists_healthy_lagging_and_young(self):
        r = ' '.join(self.p['reading'])
        self.assertIn('Clearly healthy: Quant Flexi Cap', r)
        self.assertRegex(r, r'3 funds are below about 7%.*check against benchmark and peers')
        self.assertIn('1 holding is under 12 months old', r)

    def test_tax_notes_per_member(self):
        t = {m['member']: ' '.join(m['notes']) for m in self.p['tax']['members']}
        self.assertIn('shields about ₹15,625 of future tax', t['ZZ Ravi Plan'])                  # ₹1,25,000 × 12.5%
        self.assertIn('Do not redeem HDFC Balanced Advantage early: non-equity funds are taxed at slab rate before 24 months', t['ZZ Meera Plan'])
        sec8 = json.dumps(next(s for s in self.p['sections'] if s['n'] == 8), ensure_ascii=False)
        self.assertIn('so nothing needs to be paid this year if the lots are long-term', sec8)
        self.assertIn('Clubbing', sec8)

    def test_foundation_insurance_and_estate(self):
        ins = self.p['insurance']
        self.assertIn('ZZ Ravi Plan: pure term cover of about ₹3.00 Cr until age 60', ins['term'][0])   # 12 × ₹24 lakh, rounded to ₹25 lakh
        self.assertIn('income not on record', ins['term'][1])
        self.assertIn('₹10 lakh family floater for ZZ Ravi Plan, ZZ Meera Plan, ZZ Aarav and ZZ Anya plus a ₹50 lakh super top-up', ins['health'])
        F = self.p['foundation']
        self.assertLessEqual(F['from_trims'], F['gap'])
        self.assertAlmostEqual(F['monthly_build'], (F['gap'] - F['from_trims']) / 6, delta=1)

    def test_retirement_glide_buckets_and_later_retirement(self):
        R = next(g for g in self.p['goals'] if g['kind'] == 'retirement')
        self.assertAlmostEqual(R['bucket1'], 3 * R['annual_at_start'], delta=1)
        self.assertEqual((R['glide_age'], R['glide_year']), (50, 1985 + 50))
        self.assertEqual(R['later']['year'], 2047)
        self.assertLess(R['later']['sip_step'], R['sip_step'])           # two more years of saving, two fewer to fund
        self.assertTrue(5 < R['lower_rise_pct'] < 15, R['lower_rise_pct'])   # a 1-point lower return: about 10% more SIP
        self.assertTrue(1.7 < R['sip_flat'] / R['sip_step'] < 2.4)
        sec11 = json.dumps(next(s for s in self.p['sections'] if s['n'] == 11), ensure_ascii=False)
        for w in ('reduce about 4 points a year towards 35–40%', 'three years of expenses', 'If retirement moves to 2047', 'EPF, PPF and NPS', 'of the need'):
            self.assertIn(w, sec11)

    def test_profile_flags_assumed_risk_seed_and_expenses(self):
        sec2 = next(s for s in self.p['sections'] if s['n'] == 2)
        tbl = sec2['items'][0]['rows']
        self.assertIn('not stated — assumed, please confirm', tbl[1][-1])
        self.assertNotIn('assumed', tbl[0][-1])
        blob = json.dumps(sec2, ensure_ascii=False)
        self.assertIn('Emergency fund carved out first: ₹4,80,000', blob)
        self.assertIn('every retirement figure rises in proportion', blob)
        self.assertIn('Bank savings', ' '.join(self.p['info_needed']))
        low = fp.build(dict(REQ, monthly_expenses=30000), stores())
        self.assertTrue(low['expenses_low'])

    def test_child_goals_glide_and_fallback(self):
        sec10 = json.dumps(next(s for s in self.p['sections'] if s['n'] == 10), ensure_ascii=False)
        self.assertIn('Aarav UG: from 2030 move its money gradually into debt', sec10)
        self.assertIn('If cash flow is tight, fund Aarav UG first', sec10)
        self.assertIn('roll its SIP of about', sec10)

    def test_unknown_client_is_refused(self):
        with self.assertRaises(LookupError):
            fp.build(dict(REQ, client_ids=['nobody']), stores())
        with self.assertRaises(ValueError):
            fp.build({'as_of': AS_OF}, stores())


class DuplicateRecordsTest(unittest.TestCase):
    """One investor filed twice — a platform import in capitals with nothing on it, and a hand-typed record with the
    holdings — with no PAN or mobile in common: one member, never a family of two."""

    @staticmethod
    def dup_stores(**extra):
        clients = [dict({'id': 'd1', 'cmsName': 'ZZ VISHAL KUMAR', 'clientCode': 'ZZV01'}, **extra.get('d1', {})),
                   dict({'id': 'd2', 'cmsName': 'ZZ Vishal Kumar', 'dob': '1984-07-15', 'riskProfile': 'Moderate'}, **extra.get('d2', {}))]
        hold = [{'id': 'v1', 'clientId': 'd2', 'schemeName': 'Quant Flexi Cap Gr Reg Plan', 'invested': 200000, 'current': 260000, 'purchaseDate': '2022-01-05'},
                {'id': 'v2', 'clientId': 'd2', 'schemeName': 'ICICI Pru Corp Bond Gr', 'invested': 50000, 'current': 56000, 'purchaseDate': '2023-02-05'}]
        sips = [{'id': 'vs1', 'clientId': 'd2', 'schemeName': 'Quant Flexi Cap Gr Reg Plan', 'monthlyAmount': 6000, 'startDate': '2022-01-05', 'sipDate': 5, 'status': 'Active', 'invested': 200000}]
        return {'clients': clients, 'platformHoldings': hold, 'platformSips': sips, 'transactions': [], 'schemes': [], 'team': []}

    def plan(self, st):
        return fp.build({'client_ids': ['d1', 'd2'], 'monthly_expenses': 60000, 'as_of': AS_OF}, st)

    def test_case_variants_without_a_pan_are_one_member_with_the_holdings(self):
        st = self.dup_stores()
        self.assertEqual(len([p for p in fp.normalize.people(st) if p['id'] in ('d1', 'd2')]), 2)    # the records really are separate
        p = self.plan(st)
        self.assertEqual([m['name'] for m in p['members']], ['ZZ Vishal Kumar'])
        self.assertEqual(p['family_name'], 'ZZ Vishal Kumar')
        self.assertNotIn('&', p['family_name'])
        self.assertEqual(p['household']['value'], 316000)
        self.assertEqual(p['household']['sip'], 6000)
        self.assertEqual(p['members'][0]['dob'], '1984-07-15')
        self.assertTrue(p['answer'].startswith('**📘 Financial Plan — ZZ Vishal Kumar** (DRAFT'))
        self.assertNotRegex(json.dumps(p['sections'], ensure_ascii=False), r'ZZ VISHAL KUMAR')
        self.assertEqual(p['tax']['combined_exempt'], 125000)                 # one PAN, not two
        self.assertNotIn('lifespan', ' '.join(p['summary_findings']))         # no "younger spouse"
        self.assertEqual(p['priorities'][0], 'Confirm income (ZZ Vishal Kumar) and insurance.')
        self.assertIn('individual health policy for ZZ Vishal Kumar', p['insurance']['health'])
        self.assertEqual(len(p['timeline']), 7)                               # no child goal: the glide-path row still works
        self.assertIn('retirement glide path', p['timeline'][-1][1])

    def test_the_same_pan_on_both_is_one_member(self):
        p = self.plan(self.dup_stores(d1={'pan': 'ZZZPV1234V'}, d2={'pan': 'ZZZPV1234V', 'cmsName': 'ZZ V Kumar'}))
        self.assertEqual(len(p['members']), 1)

    def test_different_pans_dates_of_birth_or_a_family_link_are_two_people(self):
        for extra in ({'d1': {'pan': 'ZZZPV1111V'}, 'd2': {'pan': 'ZZZPV2222V'}},     # two PANs
                      {'d1': {'dob': '1958-02-01'}},                                   # father and son of one name
                      {'d1': {'familyHeadLookup': 'd2'}}):                            # filed as family
            p = self.plan(self.dup_stores(**extra))
            self.assertEqual(len(p['members']), 2, extra)
        p = self.plan(dict(self.dup_stores(), clients=self.dup_stores()['clients'][:1] + [{'id': 'd2', 'cmsName': 'ZZ Vishal Sharma', 'dob': '1984-07-15'}]))
        self.assertEqual(len(p['members']), 2)                                   # different names


class UnrelatedPeopleTest(unittest.TestCase):
    """Five different clients who share a first name are five people: the engine never folds them into one member, and it
    builds a two-member plan only for the two ids it is given."""

    @staticmethod
    def anands():
        names = ['ZZ ANAND WATH', 'ZZ Anand Kumar Kushwaha', 'ZZ Anand prakash maurya', 'ZZ ANAND KUMAR CHOUDHARY', 'ZZ Anand Bhimsen Kanyalkar']
        clients = [{'id': 'a%d' % i, 'cmsName': n, 'dob': '19%d-01-01' % (70 + i)} for i, n in enumerate(names)]
        hold = [{'id': 'ah%d' % i, 'clientId': 'a%d' % i, 'schemeName': 'Quant Flexi Cap Gr Reg Plan', 'invested': 100000, 'current': 120000, 'purchaseDate': '2022-01-05'} for i in range(5)]
        return {'clients': clients, 'platformHoldings': hold, 'platformSips': [], 'transactions': [], 'schemes': [], 'team': []}

    def test_shared_first_name_is_never_one_person(self):
        st = self.anands()
        people = [p for p in fp.normalize.people(st)]
        self.assertEqual(len(fp._one_per_person(people, st)), 5)
        for a in people:
            for b in people:
                if a is not b:
                    self.assertFalse(fp._same_person(a, b), (a['name'], b['name']))

    def test_two_named_clients_make_a_two_member_plan(self):
        p = fp.build({'client_ids': ['a0', 'a1'], 'monthly_expenses': 60000, 'as_of': AS_OF}, self.anands())
        self.assertEqual([m['name'] for m in p['members']], ['ZZ ANAND WATH', 'ZZ Anand Kumar Kushwaha'])
        self.assertEqual(p['household']['value'], 240000)

    def test_one_named_client_is_one_member(self):
        p = fp.build({'client_ids': ['a2'], 'monthly_expenses': 60000, 'as_of': AS_OF}, self.anands())
        self.assertEqual([m['name'] for m in p['members']], ['ZZ Anand prakash maurya'])
        self.assertEqual(p['household']['value'], 120000)


class EndpointTest(unittest.TestCase):
    def test_saved_as_financial_plan(self):
        store = dbmod.Store(os.path.join(tempfile.mkdtemp(), 'ria.sqlite'))
        e = server.Engine(store)
        p = e.financial_plan(dict(REQ, stores=stores(), user={'email': 'zz@test'}))
        self.assertTrue(p['plan_id'].startswith('an_'))
        self.assertEqual(store.counts()['financial_plans'], 1)
        self.assertEqual(store.history('c1')[0]['kind'], 'financial_plan')
        self.assertEqual(store.last_recommendations('c1'), {})            # a plan never counts as the client's last analysis
        store.close()


if __name__ == '__main__':
    unittest.main()
