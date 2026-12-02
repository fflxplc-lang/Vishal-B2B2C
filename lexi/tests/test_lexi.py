"""LEXI orchestrator and analytics, without Node: the step protocol is driven
here with fake tool results, as lexi-bridge.js drives it for real."""
import json
import os
import tempfile
import unittest

from lexi import analytics
from lexi.orchestrator import CATALOG, Orchestrator
from lexi.store import Store


def cfg(**over):
    c = {'agents': [dict(a, enabled=True, limits={'retries': 1, 'timeoutMs': 60000, 'maxSteps': 12}) for a in CATALOG['agents']],
         'tools': {}, 'approvals': {'levels': {}}, 'orchestrator': {'modelCompose': True, 'modelRouting': False}, 'modelsAvailable': False}
    c.update(over)
    return c


USER = {'id': 'u1', 'name': 'Asha', 'kind': 'employee', 'tokens': ['employees']}
BUNDLE = {'scope': 'family', 'hiddenMembers': 0, 'members': [
    {'id': 'C1', 'name': 'Ravi', 'isHead': True, 'riskProfile': 'Conservative', 'annualIncome': 1200000,
     'holdings': [{'schemeName': 'ZZ Flexi Cap Fund', 'invested': 400000, 'current': 700000, 'xirr': 14},
                  {'schemeName': 'ZZ Liquid Fund', 'invested': 100000, 'current': 104000, 'xirr': 6}],
     'sips': [{'schemeName': 'ZZ Flexi Cap Fund', 'monthlyAmount': 5000}], 'goals': [{'name': 'Retirement', 'target': 5000000}],
     'insurance': [{'category': 'Life Insurance', 'sumAssured': 5000000, 'status': 'Active'}], 'plan': None},
    {'id': 'C2', 'name': 'Sita', 'isHead': False, 'holdings': [{'schemeName': 'ZZ Flexi Cap Fund - Direct Growth', 'invested': 50000, 'current': 60000}],
     'sips': [], 'goals': [], 'insurance': []}]}


class Drive:
    """Plays the Node server: answers each tool request from a table."""

    def __init__(self, test, answers):
        self.t, self.answers, self.seen = test, answers, []

    def run(self, lx, run):
        for _ in range(30):
            if run['status'] != 'working':
                return run
            req = run['requests'][0]
            self.seen.append(req['tool'] if req['type'] == 'tool' else 'model:' + req['purpose'])
            if req['type'] == 'tool':
                ans = self.answers.get(req['tool'])
                res = ans(req) if callable(ans) else ans
                if isinstance(res, dict) and res.get('_error'):
                    out = {'id': req['id'], 'ok': False, 'error': res['_error']}
                else:
                    out = {'id': req['id'], 'ok': True, 'data': res or {}}
            else:
                ans = self.answers.get('model:' + req['purpose'])
                out = {'id': req['id'], 'type': 'model', 'ok': bool(ans), 'data': {'text': ans or ''}, 'error': '' if ans else 'no model'}
            run = lx.results(run['id'], [out])
        self.t.fail('did not settle')


class LexiTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.mkdtemp()
        self.lx = Orchestrator(Store(self.tmp))

    def start(self, text, c=None, **kw):
        return self.lx.start(dict({'user': USER, 'message': text, 'config': c or cfg(), 'policy': {'targets': {'Conservative': {'mix': [28, 61, 11], 'eq': [10, 40]}}}}, **kw))

    # ---------------------------------------------------------- routing --
    def test_routes_by_rules(self):
        for text, want in [('Compare the performance of all branches for the previous month', 'business'),
                           ('Why is my team member Amit unable to access the Client Journey module?', 'boss_system'),
                           ('Create a follow-up task for Ravi for tomorrow and assign it to the mapped RM', 'workflow'),
                           ('Analyze Ravi complete family portfolio and suggest what changes are required', 'portfolio'),
                           ('Draft an email to Mr Sharma about the SIP renewal', 'communication'),
                           ('compliance check for Ravi', 'compliance')]:
            a, _ = self.lx.route(cfg(), text)
            self.assertEqual(a and a['id'], want, text)
        self.assertEqual(self.lx.route(cfg(), 'what is a mutual fund')[0], None)

    def test_disabled_or_forbidden_agent(self):
        c = cfg()
        for a in c['agents']:
            if a['id'] == 'business':
                a['enabled'] = False
        self.assertNotEqual((self.lx.route(c, 'compare branches last month')[0] or {}).get('id'), 'business')
        r = self.start('anything', c, agent='business')
        self.assertEqual(r['status'], 'refused')

    # ------------------------------------------------------- Example C --
    def test_business_comparison(self):
        rows = {'clients': [{'group': 'Varanasi', 'aum': 500000, 'sip': 5000, 'created': '2026-01-01'}, {'group': 'Mumbai', 'aum': 260000, 'sip': 0, 'created': '2026-01-01'}],
                'leads': [], 'business': []}
        r = self.start('Compare the performance of all branches for the previous month')
        r = Drive(self, {'boss.group_rows': lambda req: {'rows': dict(rows, business=[{'group': 'Varanasi', 'amount': 75000, 'date': req['args']['period']['from']}])}}).run(self.lx, r)
        self.assertEqual(r['status'], 'done')
        tbl = next(s for s in r['answer']['sections'] if s['kind'] == 'table')
        self.assertEqual(tbl['rows'][0][1], 'Varanasi')
        self.assertTrue(any(s['kind'] == 'chart' for s in r['answer']['sections']))

    # ------------------------------------------------------- Example A --
    def test_portfolio_needs_advisor_approval(self):
        d = Drive(self, {'boss.resolve_client': {'client': {'id': 'C1', 'name': 'Ravi', 'family': ['Ravi', 'Sita']}},
                         'boss.client_bundle': {'bundle': BUNDLE, 'policy': {'targets': {'Conservative': {'mix': [28, 61, 11], 'eq': [10, 40]}}}},
                         'market.snapshot': {'market': {'zone': 'Expensive'}},
                         'boss.recommendation_approve': {'recommendationTask': {'id': 'DST-1', 'assignToName': 'Meera'}}})
        r = d.run(self.lx, self.start('Analyze Ravi complete family portfolio and suggest what changes are required'))
        self.assertEqual(r['status'], 'needs_approval')
        self.assertEqual(r['pending']['approver'], 'approver')
        self.assertNotIn('boss.recommendation_approve', d.seen)
        titles = [s['title'] for s in r['answer']['sections']]
        self.assertTrue(any(t.startswith('Recommendations') for t in titles) and any(t.startswith('Compliance') for t in titles))
        r = self.lx.approval(r['id'], {'decision': 'approve', 'approver': {'name': 'Advisor'}, 'approvalId': 'AP1'})
        self.assertEqual(r['requests'][0]['tool'], 'boss.recommendation_approve')
        self.assertEqual(r['requests'][0]['approvalId'], 'AP1')
        r = d.run(self.lx, r)
        self.assertEqual(r['status'], 'done')
        self.assertIn('DST-1', r['answer']['text'])

    # ------------------------------------------------------- Example D --
    def test_task_created_only_after_confirmation_and_rejection(self):
        draft = {'taskDraft': {'valid': True, 'title': 'Follow-up call — Ravi', 'clientName': 'Ravi', 'assignToName': 'Meera', 'dueDate': '2026-12-03'}}
        d = Drive(self, {'boss.resolve_client': {'client': {'id': 'C1', 'name': 'Ravi'}}, 'boss.task_prepare': draft,
                         'boss.task_create': {'task': {'id': 'DST-77', 'title': 'Follow-up call — Ravi', 'assignToName': 'Meera', 'dueDate': '2026-12-03'}}})
        r = d.run(self.lx, self.start('Create a follow-up task for Ravi for tomorrow'))
        self.assertEqual(r['status'], 'needs_approval')
        self.assertNotIn('DST-77', r['answer']['text'])
        self.assertEqual(dict(r['pending']['preview'])['Assigned to'], 'Meera')
        r = d.run(self.lx, self.lx.approval(r['id'], {'decision': 'approve', 'approver': {'name': 'Asha'}, 'approvalId': 'AP2'}))
        self.assertIn('DST-77', r['answer']['text'])
        r2 = d.run(self.lx, self.start('Create a follow-up task for Ravi for tomorrow'))
        r2 = self.lx.approval(r2['id'], {'decision': 'reject', 'approver': {'name': 'Asha'}, 'note': 'not now'})
        self.assertEqual(r2['status'], 'done')
        self.assertIn('Not carried out', r2['answer']['text'])

    def test_unsuitable_portfolio_blocks_only_without_a_fix(self):
        an = analytics.portfolio_analysis(BUNDLE, {'targets': {'Conservative': {'mix': [28, 61, 11], 'eq': [10, 40]}}})
        rec = analytics.recommend(an, None, None, None)
        ok = analytics.compliance_check(BUNDLE, an, rec)
        self.assertNotEqual(ok['status'], 'fail', ok['findings'])
        self.assertIn('brings it back', next(f for f in ok['findings'] if f['rule'] == 'Suitability')['detail'])
        bad = analytics.compliance_check(BUNDLE, an, {'items': []})
        self.assertEqual(bad['status'], 'fail')

    # ------------------------------------------- knowledge, reports, predictions --
    def test_knowledge_report_and_predictive_agents(self):
        for text, want in [('from the saved references, what is the term insurance policy number?', 'knowledge'),
                           ('generate the same report as last month for Ravi, updated', 'reports'),
                           ('forecast the HDFC Bank share price for next year', 'predictive')]:
            a, _ = self.lx.route(cfg(), text)
            self.assertEqual(a and a['id'], want, text)
        d = Drive(self, {'boss.refs_search': {'passages': [{'title': 'Ravi \u2014 Profile \u203a insurance notes v2, part 1', 'text': 'The term insurance is with ZZ Life, policy number LX-777. Renewal every March.'}], 'refs': [{'id': 'REF-1', 'name': 'Ravi \u2014 Profile'}]}})
        r = d.run(self.lx, self.start('from the saved references, what is the term insurance policy number?'))
        self.assertEqual(r['status'], 'done')
        self.assertIn('LX-777', json.dumps(r['answer']))
        d = Drive(self, {'boss.report_plan': {'report': {'type': 'report', 'mode': 'update', 'runId': 'RRUN-1', 'templateName': 'Client Portfolio Report', 'subject': {'kind': 'client', 'id': 'C1', 'label': 'Ravi'}, 'lastAt': '2026-11-02T10:00:00Z'}}})
        r = d.run(self.lx, self.start('generate the same report as last month for Ravi, updated'))
        act = next(x for x in r['answer']['sections'] if x['kind'] == 'action')
        self.assertEqual(act['action']['runId'], 'RRUN-1')
        self.assertIn('compared with the one of 2026-11-02', r['answer']['text'])
        research = {'name': 'HDFC Bank Limited', 'symbol': 'HDFCBANK.NS', 'overall': 'Positive', 'confidence': 'Medium', 'signals': [{'name': 'Trend', 'detail': 'uptrend', 'v': 1}],
                    'performance': {'returnsPct': {'year': 12.5}, 'annVol': 21.0}, 'scenarios': [{'label': '1 year', 'p10': 650, 'p50': 760, 'p90': 900, 'pUp': 64}],
                    'risks': ['No fundamentals from this source.'], 'limitations': ['Probabilities, not promises.'], 'disclosure': 'General research, not personal advice.'}
        d = Drive(self, {'market.research': {'research': research}})
        r = d.run(self.lx, self.start('forecast the HDFC Bank share price for next year'))
        titles = [x['title'] for x in r['answer']['sections']]
        self.assertTrue(any(t.startswith('Scenarios') for t in titles) and 'Disclosure' in titles)
        self.assertIn('overall **Positive**', r['answer']['text'])

    # -------------------------------------------------------- Example B --
    def test_access_explained_and_request_prepared(self):
        d = Drive(self, {'boss.resolve_member': {'member': {'id': 'T2', 'name': 'Amit'}}, 'boss.resolve_module': {'module': {'key': 'CMS', 'label': 'Client Journey'}},
                         'boss.access_explain': {'access': {'summary': 'Amit has no View permission on Client Journey.', 'reasons': ['CMS view is off'], 'fix': ['Setup › Users › Amit'], 'fixable': True}},
                         'kb.search': {'passages': []}})
        r = d.run(self.lx, self.start('Why is my team member Amit unable to access the Client Journey module?'))
        self.assertEqual(r['status'], 'needs_approval')
        self.assertEqual(r['pending']['tool'], 'boss.access_request')
        self.assertIn('no View permission', r['answer']['text'])

    # ---------------------------------------------- configuration effects --
    def test_switched_off_tool_and_level_cap(self):
        c = cfg(tools={'py.compliance_check': {'enabled': False}})
        steps, _ = self.lx.plan(c, next(a for a in c['agents'] if a['id'] == 'portfolio'))
        self.assertEqual(next(s for s in steps if s['tool'] == 'py.compliance_check')['status'], 'skipped')
        a = dict(next(a for a in c['agents'] if a['id'] == 'workflow'), maxLevel=3)
        steps, _ = self.lx.plan(c, a)
        self.assertIn('above', next(s for s in steps if s['tool'] == 'boss.task_create')['note'])
        c2 = cfg(tools={'boss.task_create': {'approver': 'manager'}})
        steps, _ = self.lx.plan(c2, next(a for a in c2['agents'] if a['id'] == 'workflow'))
        self.assertEqual(next(s for s in steps if s['tool'] == 'boss.task_create')['approver'], 'manager')

    def test_retry_then_fail_and_clarify(self):
        calls = {'n': 0}

        def flaky(req):
            calls['n'] += 1
            return {'_error': 'timeout'} if calls['n'] == 1 else {'rows': {'clients': [], 'leads': [], 'business': []}}
        r = Drive(self, {'boss.group_rows': flaky}).run(self.lx, self.start('compare branches last month'))
        self.assertEqual(calls['n'], 2)
        self.assertEqual(r['status'], 'done')
        r = Drive(self, {'boss.resolve_client': {'clarify': True, 'message': 'Two clients match.', 'options': [{'id': 'a', 'label': 'A'}, {'id': 'b', 'label': 'B'}]}}).run(
            self.lx, self.start('compliance check for Zorawar'))
        self.assertEqual(r['status'], 'needs_input')
        self.assertEqual(len(r['answer']['options']), 2)

    def test_model_compose_and_fallback(self):
        c = cfg(modelsAvailable=True)
        rows = {'rows': {'clients': [{'group': 'X', 'aum': 1}], 'leads': [], 'business': []}}
        d = Drive(self, {'boss.group_rows': rows, 'model:compose': 'X leads.'})
        r = d.run(self.lx, self.start('compare branches last month', c))
        self.assertEqual(r['answer'].get('narrative'), 'X leads.')
        r = Drive(self, {'boss.group_rows': rows}).run(self.lx, self.start('compare branches last month', c))
        self.assertEqual(r['status'], 'done')
        self.assertIn('narrativeError', r['answer'])

    def test_history_and_metrics(self):
        Drive(self, {'boss.group_rows': {'rows': {'clients': [], 'leads': [], 'business': []}}}).run(self.lx, self.start('compare branches last month'))
        st = self.lx.store
        self.assertEqual(st.list(user='u1')[0]['agentId'], 'business')
        m = st.metrics()
        self.assertEqual(m['agents'][0]['agent'], 'business')
        self.assertTrue(any(t['tool'] == 'py.compare_groups' for t in m['tools']))

    # ---------------------------------------------------------- analytics --
    def test_portfolio_maths(self):
        a = analytics.portfolio_analysis(BUNDLE, {'targets': {'Conservative': {'mix': [28, 61, 11], 'eq': [10, 40]}}})
        self.assertEqual(a['value'], 864000)
        self.assertEqual(a['invested'], 550000)
        self.assertGreater(a['allocation']['Equity'], 80)
        self.assertEqual(a['overlaps'][0]['times'], 2)
        self.assertTrue(any(f['kind'] == 'concentration' for f in a['flags']))
        rec = analytics.recommend(a, analytics.financial_health(BUNDLE))
        self.assertEqual(rec['items'][0]['action'], 'Rebalance')
        comp = analytics.compliance_check(BUNDLE, a, rec)
        self.assertEqual(comp['status'], 'review')  # unsuitable today, corrected by the rebalance
        self.assertTrue(any(f['rule'] == 'Suitability' for f in comp['findings']))

    def test_inr(self):
        self.assertEqual(analytics.inr(1234567), '₹12,34,567')
        self.assertEqual(analytics.inr(999), '₹999')


if __name__ == '__main__':
    unittest.main()
