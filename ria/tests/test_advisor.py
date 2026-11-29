"""The financial advisor:  ria/.venv/bin/python -m unittest discover -s ria/tests -t .

Against the local market stand-in (mock_market.py): the policy reading (the
same verdicts as LEXI in the page), fund research by the SOP, individual and
family portfolios (no double counting), planning arithmetic, scenarios,
recommendations and their rules, the review workflow and its permissions,
outcomes, monitoring, market freshness and source cross-checks."""
import json
import os
import shutil
import subprocess
import sys
import tempfile
import unittest

import numpy as np
import pandas as pd

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
sys.path.insert(0, ROOT)

from ria.tests import mock_market  # noqa: E402
from ria.advisor import advice as adv, funds, market as mk, planning, risk  # noqa: E402
from ria.advisor.engine import Advisor  # noqa: E402
from ria.advisor.policy import Policy  # noqa: E402
from ria.advisor.portfolio import Portfolio  # noqa: E402
from ria.advisor.workflow import Workflow  # noqa: E402
from ria.storage import Store  # noqa: E402

SRV, BASE = mock_market.start()
mk.NAV_URL, mk.HIST_URL, mk.MKT_URL = BASE + '/NAVAll.txt', BASE, BASE


def policy_data():
    """public/boss-policy.js as the server hands it over."""
    js = ("const p=require(process.argv[1]);console.log(JSON.stringify({policy:p.BOSS_POLICY,cats:p.LEXI_CATS,catOfLine:p.LEXI_CAT_OF_LINE,"
          "notRecommended:p.LEXI_NOT_RECOMMENDED,target:p.LEXI_TARGET,zones:p.LEXI_ZONES,aliases:p.LEXI_ALIAS.map(a=>[a[0].source,a[1]]),drop:[...p.LEXI_DROP]}))")
    out = subprocess.run(['node', '-e', js, os.path.join(ROOT, 'public', 'boss-policy.js')], capture_output=True, text=True, check=True).stdout
    return json.loads(out)


try:
    POLICY = policy_data()
except Exception:            # no Node: the policy tests are skipped
    POLICY = None


def family(units_axis=6000, extra_holdings=None, profile='Moderate'):
    head = {'id': 'C1', 'name': 'Rahul Verma', 'isHead': True, 'age': 42, 'riskProfile': profile, 'annualIncome': 2400000,
            'iseqProfileDate': (pd.Timestamp.today() - pd.DateOffset(months=3)).date().isoformat(),
            'holdings': [{'id': 'H1', 'schemeName': 'HDFC Mid Cap Fund - Growth Plan', 'units': 2000, 'invested': 300000, 'current': 380000},
                         {'id': 'H2', 'schemeName': 'Axis Bluechip Fund - Regular Plan - Growth', 'units': units_axis, 'invested': 500000, 'current': 600000},
                         {'id': 'H3', 'schemeName': 'Quant Multi Asset Fund - Growth', 'invested': 90000, 'current': 100000}] + (extra_holdings or []),
            'sips': [{'schemeName': 'HDFC Mid Cap Fund - Growth Plan', 'amount': 10000, 'frequency': 'Monthly', 'status': 'Live'}],
            'goals': [{'name': 'Child education', 'target': 2500000, 'targetDate': (pd.Timestamp.today() + pd.DateOffset(years=8)).date().isoformat()}],
            'insurance': [{'category': 'Life', 'sumAssured': 10000000}, {'category': 'Health', 'sumAssured': 1000000}],
            'plan': {'income': [{'gross': 2400000}], 'expenses': [{'mode': 'Monthly', 'amt': 80000}], 'loans': [{'out': 3500000, 'emi': 35000}]}}
    spouse = {'id': 'C2', 'name': 'Priya Verma', 'relation': 'Spouse',
              'holdings': [{'id': 'H5', 'schemeName': 'HDFC Mid Cap Fund - Growth Plan', 'units': 500, 'invested': 60000, 'current': 90000},
                           {'id': 'H6', 'schemeName': 'Aditya Birla Sun Life Liquid Fund - Growth', 'units': 300, 'invested': 100000, 'current': 110000}],
              'sips': [{'schemeName': 'HDFC Mid Cap Fund - Growth Plan', 'amount': 5000, 'frequency': 'Monthly'}]}
    return {'scope': 'family', 'clientId': 'C1', 'members': [head, spouse]}


@unittest.skipIf(POLICY is None, 'Node is needed to read public/boss-policy.js')
class Advisory(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.dir = tempfile.mkdtemp()
        cls.store = Store(cls.dir)
        cls.A = Advisor(cls.dir, cls.store)
        cls.pol = Policy(dict(POLICY, zone={'zone': 'Fair Value'}))
        cls.a = {k: float(v['value']) for k, v in cls.A.market.assumptions().items()}

    @classmethod
    def tearDownClass(cls):
        shutil.rmtree(cls.dir, ignore_errors=True)

    # ---- policy ---------------------------------------------------------------
    def test_policy_reads_like_lexi(self):
        v = lambda n: self.pol.verdict(n)['status']
        self.assertEqual(v('HDFC Mid Cap Fund - Growth Plan'), 'most')
        self.assertEqual(v('Quant Multi Asset Fund - Growth'), 'not')
        self.assertEqual(v('Axis Bluechip Fund - Regular Plan - Growth'), 'unlisted')
        self.assertEqual(v('Aditya Birla Sun Life Liquid Fund - Growth'), 'most')
        self.assertEqual(self.pol.profile_of('High risk taker'), 'Aggressive')
        self.assertEqual(self.pol.target_for('Moderate')['mix'], [55, 31, 14])
        self.assertIn('Nippon India Large Cap Fund', self.pol.best_in('large cap'))

    # ---- market ---------------------------------------------------------------
    def test_market_sources_freshness_and_cross_check(self):
        r = self.A.market.refresh_amfi(force=True)
        self.assertTrue(r['ok'])
        hit = self.A.market.match('HDFC Mid Cap Fund')
        self.assertEqual(hit['code'], '100001')
        self.assertEqual(hit['category'], 'Equity Scheme - Mid Cap Fund')
        s = self.A.market.history('100001')
        self.assertGreater(len(s), 2000)
        self.assertEqual(self.A.market.cross_check('100001')['status'], 'agree')
        self.assertIn('end-of-day NAV', mk.freshness(hit['date'] if '-' in hit['date'] and len(hit['date']) == 10 else pd.to_datetime(hit['date'], format='%d-%b-%Y').date().isoformat())['label'])
        self.assertTrue(mk.freshness('2020-01-01')['stale'])
        # A mirror that disagrees with AMFI is flagged.
        with self.A.market.lock:
            last = self.A.market.db.execute("SELECT last FROM nav_meta WHERE code='100001'").fetchone()['last']
            self.A.market.db.execute("UPDATE nav_hist SET nav=nav*1.05 WHERE code='100001' AND date=?", (last,))
        self.assertEqual(self.A.market.cross_check('100001')['status'], 'mismatch')
        with self.A.market.lock:
            self.A.market.db.execute("UPDATE nav_hist SET nav=nav/1.05 WHERE code='100001' AND date=?", (last,))
        self.assertEqual(len(self.A.market.peers('100001')), 4)

    def test_assumptions_are_kept_with_source(self):
        self.A.market.set_assumption('inflation', 5.5, 'MOSPI CPI Oct', '2026-10-31', 'admin')
        x = self.A.market.assumptions()['inflation']
        self.assertEqual((x['value'], x['source'], x['as_of']), (5.5, 'MOSPI CPI Oct', '2026-10-31'))
        self.A.market.set_assumption('inflation', 6.0, 'Planning assumption', '', 'admin')
        with self.assertRaises(KeyError):
            self.A.market.set_assumption('nonsense', 1, '', '', 'admin')

    # ---- fund research ----------------------------------------------------------
    def test_sop_research_separates_strong_from_weak(self):
        self.A.market.refresh_amfi()
        m = self.A.market
        peers = {n: m.history(c) for c, n in [('100002', 'k'), ('100003', 'i'), ('100005', 'm')]}
        bench, _ = m.prices('^NSEMDCP50')
        good = funds.research('HDFC', m.history('100001'), 'equity', peers, bench, 'Midcap', 6.5)
        weak = funds.research('Axis', m.history('100004'), 'equity', peers, bench, 'Midcap', 6.5)
        self.assertIn(funds.verdict(good), ('strong', 'adequate'))
        self.assertGreaterEqual(good['vs_category']['share'], 80)       # Super Consistent on 5-year rolling returns
        self.assertEqual(funds.verdict(weak), 'weak')
        self.assertLess(weak['vs_category']['share'], 40)
        self.assertTrue(any(s['result'] == 'needs data' and 'AUM' in s['stage'] for s in good['stages']))
        self.assertEqual(good['window_years'], 5)
        short = funds.research('young', m.history('100001')[-500:], 'equity', peers, bench, 'Midcap', 6.5)
        self.assertNotEqual(short['window_years'], 5)          # a shorter window, said so

    # ---- portfolio --------------------------------------------------------------
    def test_family_portfolio_counts_each_holding_once(self):
        pf = Portfolio(family(), self.pol, self.A.market)
        self.assertEqual(pf.scope, 'family')
        self.assertEqual(len(pf.positions), 5)
        self.assertAlmostEqual(pf.total, sum(p.value for p in pf.positions))
        by = pf.by_member()
        self.assertAlmostEqual(by['C1']['value'] + by['C2']['value'], pf.total)
        dup, crowded = pf.overlap()
        self.assertEqual(dup[0]['members'], ['Priya Verma', 'Rahul Verma'])
        hdfc = next(p for p in pf.positions if p.source_id == 'H1')
        self.assertEqual(hdfc.valued_at, 'AMFI NAV')
        self.assertAlmostEqual(hdfc.value, 2000 * self.A.market.latest('100001')['nav'])
        # A platform snapshot equal to its scheme lines is the same money: counted once.
        snap = {'id': 'S1', 'platform': 'NJ', 'current': 180000, 'sleeves': None}
        b = {'scope': 'client', 'members': [{'id': 'X', 'name': 'X', 'isHead': True, 'holdings': [
            {'id': 'a', 'platform': 'NJ', 'schemeName': 'Kotak Mid Cap Fund - Growth', 'current': 100000},
            {'id': 'b', 'platform': 'NJ', 'schemeName': 'HDFC Large Cap Fund - Growth Option', 'current': 80000}, snap]}]}
        pf2 = Portfolio(b, self.pol, None)
        self.assertEqual(pf2.total, 180000)
        self.assertTrue(any('counted once' in n for n in pf2.notes))
        # Sleeves become asset-class positions.
        b3 = {'scope': 'client', 'members': [{'id': 'Y', 'name': 'Y', 'isHead': True, 'holdings': [
            {'id': 'n', 'platform': 'NJ', 'current': 900000, 'sleeves': {'Equity': {'current': 600000}, 'Debt': {'current': 300000}}}]}]}
        pf3 = Portfolio(b3, self.pol, None)
        alloc, _ = pf3.allocation()
        self.assertAlmostEqual(alloc['Equity'], 66.6667, places=2)

    # ---- planning -----------------------------------------------------------------
    def test_planning_arithmetic(self):
        self.assertAlmostEqual(planning.sip_needed(1e7, 15, 12), 21211, delta=60)
        self.assertAlmostEqual(planning.sip_fv(planning.sip_needed(5e6, 10, 10), 10, 10), 5e6, delta=50)
        self.assertLess(planning.sip_needed(5e6, 10, 10, step_up_pct=10), planning.sip_needed(5e6, 10, 10))
        self.assertEqual(planning.sip_needed(1e6, 5, 10, corpus=2e6), 0.0)
        r = planning.retirement(40, 60, 50000, self.a)
        self.assertGreater(r['corpus_needed'], 50000 * 12 * 20)
        self.assertLess(r['sip']['higher'], r['sip']['base'])
        self.assertLess(r['sip']['base'], r['sip']['lower'])
        pf = Portfolio(family(), self.pol, self.A.market)
        h = planning.health(pf, self.a)
        names = {c['name'] for c in h['components']}
        self.assertTrue({'Savings rate', 'EMIs vs income', 'Emergency fund', 'Life cover', 'Health cover'} <= names)
        g = planning.goal_plan(pf.goals()[0], pf, self.a)
        self.assertGreater(g['sip']['lower'], g['sip']['base'])
        past = planning.goal_plan({'name': 'x', 'amount': 1e5, 'years': 0.0}, pf, self.a)
        self.assertIn('insufficient', past)

    def test_scenarios(self):
        pf = Portfolio(family(), self.pol, self.A.market)
        rows = risk.scenarios(pf, self.A.market, self.a, equity_fall=10, rate_rise=1)
        eq = rows[0]
        self.assertLess(eq['impact'], 0)
        self.assertGreater(-eq['pct'], 5)
        self.assertLess(-eq['pct'], 12)
        rate = rows[1]
        self.assertLess(abs(rate['pct']), 1)          # a liquid fund barely moves with rates
        self.assertEqual(set(eq['by_member']), {'Rahul Verma', 'Priya Verma'})

    # ---- recommendations ---------------------------------------------------------------
    def test_recommendations_follow_policy_sop_and_portfolio(self):
        pf = Portfolio(family(), self.pol, self.A.market)
        recs, moves, ctx = adv.recommend(pf, self.A.market, self.a)
        by = {(r['product'].split()[0], r['owner_name'].split()[0]): r for r in recs}
        quant = by[('Quant', 'Rahul')]
        self.assertEqual(quant['action'], 'SWITCH')
        self.assertIn('policy-not-recommended', quant['rules'])
        axis = by[('Axis', 'Rahul')]
        self.assertEqual(axis['action'], 'SWITCH')
        self.assertTrue(axis['alternatives'] and axis['alternatives'][0]['code'])
        self.assertIn('LTCG', axis['tax']['text'])
        self.assertTrue(any(s['result'] == 'fail' for s in axis['evidence']['stages']))
        for r in recs + moves:
            self.assertIn(r['action'], adv.ACTIONS)
            self.assertTrue(r['reasons'] and r['review_date'] and r['confidence']['level'] in ('High', 'Medium', 'Low'))
        self.assertTrue(any(m['action'] == 'BUY' and 'Gold' in m['product'] for m in moves))     # Moderate holds 14% gold
        # A single scheme over the limit is reduced to it.
        big = family(units_axis=60000)
        recs2, _, _ = adv.recommend(Portfolio(big, self.pol, self.A.market), self.A.market, self.a, {'max_single_pct': 20})
        self.assertTrue(any('concentration' in r['rules'] or r['action'] in ('SWITCH', 'PARTIAL SELL') for r in recs2 if r['product'].startswith('Axis')))
        # Unsuitable for a conservative profile.
        cons = family(profile='Conservative')
        recs3, _, _ = adv.recommend(Portfolio(cons, self.pol, self.A.market), self.A.market, self.a)
        mid = [r for r in recs3 if r['product'].startswith('HDFC Mid')]
        self.assertTrue(all(r['action'] == 'PARTIAL SELL' for r in mid))

    def test_answers_and_payload(self):
        r = self.A.answer('u1', 'Analyze the entire family investment portfolio', family(), dict(POLICY, zone={'zone': 'Fair Value'}))
        self.assertEqual(r['client']['scope'], 'family')
        self.assertTrue(any(b['type'] == 'recs' for b in r['blocks']))
        self.assertTrue(r['advice_payload']['recs'])
        self.assertTrue(any(s['kind'] == 'external' and 'AMFI' in s['name'] for s in r['sources']))
        nc = self.A.answer('u1', 'Which investments should be partially sold?', None, POLICY)
        self.assertTrue(nc['insufficient'])               # no client: said, not guessed
        sip = self.A.answer('u1', 'how much SIP for 50 lakh in 10 years at 10%', None, POLICY)
        self.assertIn('10%', sip['answer'])

    # ---- the review record ------------------------------------------------------------------
    def test_workflow_permissions_and_trail(self):
        r = self.A.answer('rm', 'Analyze this client\'s portfolio', family(), POLICY)
        flow = self.A.flow
        aid = flow.create('C1', 'Rahul Verma', 'family', ['C1', 'C2'], 'rm', 'RM', dict(r['advice_payload'], warnings=r['warnings'], calculations=r['calculations']), 1)
        flow.act(aid, 'submit', 'rm', 'RM')
        with self.assertRaises(PermissionError):
            flow.act(aid, 'approve', 'rm', 'RM', may_approve=False)
        with self.assertRaises(PermissionError):
            flow.act(aid, 'approve', 'rm', 'RM', may_approve=True)          # not your own draft
        with self.assertRaises(ValueError):
            flow.act(aid, 'reject', 'ap', 'Approver', may_approve=True)     # a rejection needs a reason
        with self.assertRaises(ValueError):
            flow.act(aid, 'executed', 'rm', 'RM')                           # not a step from Pending
        rec = r['advice_payload']['recs'][0]
        d = flow.act(aid, 'modify', 'ap', 'Approver', 'keep one more quarter', may_approve=True, decisions={rec['id']: {'action': 'HOLD'}})
        self.assertEqual(d['status'], 'Modified')
        self.assertEqual(next(x for x in d['payload']['recs'] if x['id'] == rec['id'])['action'], 'HOLD')
        for step in ('send', 'client_accept', 'executed'):
            d = flow.act(aid, step, 'rm', 'RM', consent={'mode': 'In person (signed)', 'date': '2026-11-29', 'reference': 'form 12'})
        self.assertEqual(d['status'], 'Executed')
        self.assertEqual([l['action'] for l in d['log']], ['drafted by RIA', 'submit', 'modify', 'send', 'client accept', 'executed'])
        n = flow.evaluate(self.A.market, min_days=90)
        self.assertGreaterEqual(n, 1)
        ev = flow.evaluation()
        self.assertGreaterEqual(ev['pending'], 1)                          # too early to judge
        # Rules change only with a reason, as a new version.
        with self.assertRaises(ValueError):
            flow.save_rules({'max_single_pct': 25}, 'admin', '')
        v = flow.save_rules({'max_single_pct': 25}, 'admin', 'evaluation showed concentration flags too tight')
        self.assertEqual(flow.rules()[1]['max_single_pct'], 25.0)
        self.assertEqual(flow.rules()[0], v)

    def test_monitoring_alerts(self):
        alerts = self.A.monitor(family(), POLICY, 'Rahul Verma')
        texts = [a['text'] for a in self.A.flow.alerts(['C1'])]
        self.assertTrue(any('not recommended' in t for t in texts))
        self.assertTrue(alerts)
        again = self.A.monitor(family(), POLICY, 'Rahul Verma')
        self.assertEqual(again, [])                                        # not raised twice
        self.assertEqual(self.A.flow.alerts(['someone-else']), [])


if __name__ == '__main__':
    unittest.main()


@unittest.skipIf(POLICY is None, 'Node is needed to read public/boss-policy.js')
class AdvisoryComplete(unittest.TestCase):
    """Wealth and liabilities, goal progress, independence, the portfolio score, research, the book,
    compliance and consent, the client report, snapshots and change alerts."""
    @classmethod
    def setUpClass(cls):
        cls.dir = tempfile.mkdtemp()
        cls.A = Advisor(cls.dir, Store(cls.dir))
        cls.pol = Policy(dict(POLICY, zone={'zone': 'Fair Value'}))
        cls.a = {k: float(v['value']) for k, v in cls.A.market.assumptions().items()}

    @classmethod
    def tearDownClass(cls):
        shutil.rmtree(cls.dir, ignore_errors=True)

    def fam(self):
        b = family()
        b['members'][1]['plan'] = {'income': [{'gross': 900000}], 'expenses': [{'mode': 'Monthly', 'amt': 20000}], 'loans': [{'out': 400000, 'emi': 9000}], 'bank': 150000}
        b['members'][0]['iseqProfileDate'] = (pd.Timestamp.today() - pd.DateOffset(months=6)).date().isoformat()
        return b

    def test_family_wealth_goal_progress_fi_and_score(self):
        pf = Portfolio(self.fam(), self.pol, self.A.market)
        rows, tot = planning.family_wealth(pf)
        self.assertEqual(len(rows), 2)
        self.assertAlmostEqual(tot['investments'], pf.total)
        self.assertEqual(tot['loans'], 3900000)
        self.assertAlmostEqual(tot['net'], pf.total + 150000 - 3900000)
        gp, ctx = planning.goal_progress(pf, self.a)
        g = next(x for x in gp if x.get('progress'))
        self.assertIn(g['progress']['status'], ('on track', 'close', 'off track'))
        self.assertGreater(ctx['reserve'], 0)
        fi = planning.financial_independence(pf, self.a)
        self.assertAlmostEqual(fi['fi_number_today'], (80000 + 20000) * 12 / 0.035, delta=1)
        self.assertTrue(fi['years'] is None or fi['years'] > 0)
        sc = planning.portfolio_score(pf, self.a, None, gp)
        self.assertTrue(0 <= sc['score'] <= 100)
        self.assertIn('Allocation vs risk profile', [p['name'] for p in sc['parts']])
        mix = planning.strategy_mix(pf, self.a)
        self.assertEqual([r['bucket'] for r in mix['rows']], ['Under 3 years', '3–6 years', '6–10 years', '10+ years'])

    def test_overview_answer_and_snapshot(self):
        r = self.A.answer('u1', 'Analyze the complete financial situation of this client', self.fam(), POLICY)
        titles = [b.get('title') for b in r['blocks']]
        for t in ('Wealth and liabilities by family member', 'Portfolio health score', 'Goal progress', 'Financial health'):
            self.assertIn(t, titles)
        self.assertTrue(any(b['type'] == 'recs' for b in r['blocks']))
        self.assertIn('net worth', r['answer'])
        self.assertEqual(len(self.A.flow.snapshots('C1', 'family')), 1)
        fi = self.A.answer('u1', 'How can this family achieve financial independence?', self.fam(), POLICY)
        self.assertIn('independence', fi['answer'])

    def test_research_market_and_book(self):
        st = self.A.answer('u1', 'Show the fundamentals of HDFC Bank', None, POLICY)
        f = next(b for b in st['blocks'] if b.get('title') == 'Fundamentals (as published by the feed)')
        self.assertTrue(any(r[0] == 'Return on equity' and r[1] == '16.2%' for r in f['rows']))
        mk_ = self.A.answer('u1', 'What are the current market conditions?', None, POLICY)
        titles = [b.get('title') for b in mk_['blocks']]
        self.assertIn('Sector indices', titles)
        self.assertIn('Global markets, oil, gold and the dollar', titles)
        b1, b2 = self.fam(), family(profile='Conservative')
        b2['clientId'] = 'C9'
        book = {'book': True, 'clients': [dict(b1, scope='client'), dict(b2, scope='client')]}
        r = self.A.answer('u1', 'Show investment trends across all my clients', book, POLICY)
        self.assertIn('Clients to act on', [b.get('title') for b in r['blocks']])
        self.assertIn('2 client(s)', r['answer'])

    def test_compliance_consent_and_report(self):
        r = self.A.answer('rm', "Analyze this client's portfolio", self.fam(), POLICY)
        flow = self.A.flow
        aid = flow.create('C1', 'Rahul Verma', 'family', ['C1', 'C2'], 'rm', 'RM', dict(r['advice_payload'], warnings=r['warnings'], calculations=r['calculations']), 1)
        flow.act(aid, 'submit', 'rm', 'RM')
        flow.act(aid, 'approve', 'ap', 'Approver', may_approve=True)
        checks = {c['check']: c['ok'] for c in flow.compliance(flow.get(aid))}
        self.assertTrue(checks['Risk profile on record'])
        self.assertTrue(checks['Internal approval by someone other than the preparer'])
        with self.assertRaises(ValueError):
            flow.act(aid, 'send', 'rm', 'RM')                                     # no consent record
        d = flow.act(aid, 'send', 'rm', 'RM', consent={'mode': 'E-mail', 'date': '2026-11-29', 'reference': 'Review mail'})
        self.assertEqual(d['status'], 'Sent to Client')
        self.assertEqual(d['payload']['consents'][0]['mode'], 'E-mail')
        self.assertTrue(d['payload']['compliance']['checks'])
        from ria.report import advice_report
        html = advice_report(d, flow.settings(), flow.compliance(d))
        for text in ('Capacity', 'Compliance checks', 'Client consent record', 'Approval history', 'subject to market risks'):
            self.assertIn(text, html)
        # A client without a risk profile cannot be sent to without an approver's override.
        nb = self.fam()
        nb['members'][0]['riskProfile'] = ''
        r2 = self.A.answer('rm', "Analyze this client's portfolio", nb, POLICY)
        a2 = flow.create('C1', 'Rahul Verma', 'family', [], 'rm', 'RM', dict(r2['advice_payload'], warnings=['w'], calculations=['c']), 1)
        flow.act(a2, 'submit', 'rm', 'RM')
        flow.act(a2, 'approve', 'ap', 'Approver', may_approve=True)
        consent = {'mode': 'E-mail', 'date': '2026-11-29'}
        with self.assertRaises(ValueError):
            flow.act(a2, 'send', 'rm', 'RM', consent=consent)
        with self.assertRaises(ValueError):
            flow.act(a2, 'send', 'rm', 'RM', consent=consent, override=True, note='client insists')   # not an approver
        d2 = flow.act(a2, 'send', 'ap', 'Approver', consent=consent, override=True, note='Profile being redone this week', may_approve=True)
        self.assertTrue(d2['payload']['compliance']['override'])
        # Settings are the administrator's.
        st = flow.save_settings({'permission_mode': 'adviser', 'risk_profile_months': '12', 'require_consent': '1', 'bogus': 'x'}, 'admin')
        self.assertEqual((st['permission_mode'], st['risk_profile_months']), ('adviser', '12'))
        self.assertNotIn('bogus', st)
        flow.save_settings({'permission_mode': 'distributor', 'risk_profile_months': '24'}, 'admin')

    def test_monitoring_spots_a_big_change(self):
        b = self.fam()
        b['clientId'] = 'C5'
        flow = self.A.flow
        yesterday = (pd.Timestamp.today() - pd.Timedelta(days=7)).date().isoformat()
        with flow.lock:
            flow.db.execute('INSERT OR REPLACE INTO snapshots (client_id, day, scope, value, invested, equity_pct, debt_pct, gold_pct, score, members) VALUES (?,?,?,?,?,?,?,?,?,?)',
                            ('C5', yesterday, 'family', 1000000, 900000, 50, 45, 5, 70, '{}'))
            flow.db.commit()
        self.A.monitor(b, POLICY, 'Rahul Verma')
        texts = [x['text'] for x in flow.alerts(['C5'])]
        self.assertTrue(any('Portfolio value moved' in t for t in texts))
        self.assertTrue(any('Equity share moved' in t for t in texts))
        self.assertEqual(len(flow.snapshots('C5', 'family')), 2)
        perf = self.A.answer('u1', "Compare the client's actual investment performance with planned goals", b, POLICY)
        self.assertTrue(any(bl['type'] == 'chart' and bl['chart']['title'] == 'Portfolio value at each review' for bl in perf['blocks']))
