"""LEXI — THE AGENT ORCHESTRATOR.

One generic runtime for every agent. An agent is configuration (its tools in
order, routing, roles, model, instructions, limits); nothing here is written
for one agent in particular. Every run follows the same controlled cycle:

  1. understand   which agent (routing rules, or the model when allowed and
                  nothing matched), and what the request says (entities);
  2. plan         the agent's tools, minus those switched off, those above the
                  agent's permission level, and those whose condition is unmet;
  3. retrieve     BOSS data through the Node server, which runs each tool with
                  the asking person's own permissions;
  4. execute      calculations here, in Python, deterministic;
  5. validate     failed or skipped steps, missing information, compliance;
  6. respond      the answer, or a request for approval before any step at
                  level 3 or above (prepare / execute / sensitive);
  7. history      every run, step, error and approval, kept for audit.

A PLANNER agent ("planner": true, 26-12-2026) does 2–4 differently: instead of
running its tools in a fixed order, it asks the model, turn by turn, which one
of its tools to use next and with what — given the request and everything
found so far — until the model answers. Everything else is the same cycle: a
tool must be one of the agent's own, switched on and within its level; the
values the model may give are only the plain ones a tool marks "ask" (a name,
a date, a time, a text) — a client, a lead or a draft always comes from the
step that produced it, never from the model; a step at level 3 or above
still waits for an approval Node issues; and Node still runs every BOSS tool
as the person who asked. Without a connected model a planner request goes to
the specialist agents instead.

This service never reaches BOSS data itself and never executes a BOSS action:
it returns requests ({type: tool | model}) and the Node server carries them
out — and refuses a level 3+ tool unless it issued the approval itself.
"""
import json
import os
import re
import time
import uuid

from . import analytics
from .entities import entities, last_month

HERE = os.path.dirname(os.path.abspath(__file__))
CATALOG = json.load(open(os.path.join(HERE, 'catalog.json'), encoding='utf-8'))
TOOLS = {t['id']: t for t in CATALOG['tools']}
LEVEL_APPROVAL = {int(k): v['approval'] for k, v in CATALOG['levels'].items()}

PY = {
    'py.compare_groups': lambda a: {'comparison': analytics.compare_groups(a.get('rows'), a.get('period'), a.get('groupBy') or 'branch')},
    'py.portfolio_analysis': lambda a: {'analysis': analytics.portfolio_analysis(a.get('bundle'), a.get('policy'))},
    'py.financial_health': lambda a: {'health': analytics.financial_health(a.get('bundle'))},
    'py.recommend': lambda a: {'recommendations': analytics.recommend(a.get('analysis'), a.get('health'), a.get('market'), a.get('policy'))},
    'py.compliance_check': lambda a: {'compliance': analytics.compliance_check(a.get('bundle'), a.get('analysis'), a.get('recommendations'))},
    'py.summarize': lambda a: {'summary': analytics.summarize(a.get('passages'), a.get('text'))},
    'py.draft': lambda a: {'draft': analytics.draft(a.get('text'), a.get('daily'), a.get('_who'))},
}


def now():
    return time.time()


def dig(ctx, path):
    cur = ctx
    for p in str(path).split('.'):
        if isinstance(cur, dict):
            cur = cur.get(p)
        else:
            return None
    if isinstance(cur, (list, dict)):
        return cur if len(cur) else None
    return cur


class Orchestrator:
    def __init__(self, store):
        self.store = store

    # ----------------------------------------------------------- 1. understand --
    @staticmethod
    def score(agent, text):
        t = ' ' + str(text or '').lower() + ' '
        s = 0
        r = agent.get('routing') or {}
        for k in r.get('keywords') or []:
            k = str(k).lower().strip()
            if k and re.search(r'(^|[^a-z0-9])' + re.escape(k) + r'($|[^a-z0-9])', t):
                s += 2 + len(k.split())
        for p in r.get('patterns') or []:
            try:
                if re.search(p, t, re.I):
                    s += 3
            except re.error:
                pass
        return s

    def route(self, cfg, text, forced=''):
        agents = [a for a in cfg.get('agents') or [] if a.get('enabled', True)]
        if forced:
            a = next((a for a in agents if a['id'] == forced), None)
            return (a, 'asked for by name') if a else (None, 'not-allowed')
        best, top = None, 0
        for a in agents:
            s = self.score(a, text)
            if s > top or (s == top and s and int(a.get('priority', 100)) < int(best.get('priority', 100))):
                best, top = a, s
        return (best, 'routing rules (score %d)' % top) if best else (None, 'none')

    # ------------------------------------------------------------- 2. plan --
    @staticmethod
    def tool_setting(cfg, tid):
        t = TOOLS.get(tid) or {}
        s = (cfg.get('tools') or {}).get(tid) or {}
        level = int(s.get('level') or t.get('level') or 1)
        lv = ((cfg.get('approvals') or {}).get('levels') or {})
        approver = s.get('approver') or t.get('approver') or lv.get(str(level)) or LEVEL_APPROVAL.get(level, 'none')
        return {'enabled': s.get('enabled', True), 'level': level, 'approver': approver}

    def plan(self, cfg, agent):
        steps, notes = [], []
        for i, tid in enumerate(agent.get('tools') or []):
            t = TOOLS.get(tid)
            if not t:
                notes.append('“%s” is not a tool LEXI has.' % tid)
                continue
            s = self.tool_setting(cfg, tid)
            step = {'id': 's%d' % (i + 1), 'tool': tid, 'label': t['label'], 'runs': t['runs'], 'level': s['level'], 'approver': s['approver'],
                    'status': 'planned', 'attempts': 0, 'ms': 0}
            if not s['enabled']:
                step['status'] = 'skipped'
                step['note'] = 'switched off in Setup'
            elif s['level'] > int(agent.get('maxLevel') or 2):
                step['status'] = 'skipped'
                step['note'] = 'above this agent’s permission level (L%s)' % agent.get('maxLevel')
            steps.append(step)
        return steps, notes

    # ---------------------------------------------------------------- runs --
    def start(self, req):
        cfg = req.get('config') or {}
        user = req.get('user') or {}
        text = str(req.get('message') or '').strip()
        run = {'id': 'LX-' + uuid.uuid4().hex[:12].upper(), 'at': now(), 'updated': now(), 'user': user, 'message': text[:2000],
               'context': req.get('context') or {}, 'status': 'working', 'agent': None, 'route': '', 'steps': [], 'ctx': {},
               'requests': [], 'pending': None, 'answer': None, 'events': [], 'modelCalls': 0, 'errors': [],
               'cfg': {k: cfg.get(k) for k in ('agents', 'tools', 'approvals', 'orchestrator', 'modelsAvailable')}, 'policy': req.get('policy') or {}}
        self.event(run, 'asked', text[:200])
        agent, why = self.route(cfg, text, str(req.get('agent') or ''))
        if why == 'not-allowed':
            return self.finish(run, 'refused', {'text': 'The agent “%s” is not available to you: it is switched off, or not allowed for your role.' % req.get('agent')})
        if not agent:
            o = cfg.get('orchestrator') or {}
            if o.get('modelRouting') and cfg.get('modelsAvailable') and cfg.get('agents'):
                return self.ask_model(run, 'route', {'id': 'm-route'}, self.route_prompt(cfg, text))
            return self.finish(run, 'no_agent', {'text': 'No LEXI agent handles this request.'})
        return self.begin(run, agent, why)

    def begin(self, run, agent, why):
        if agent.get('planner') and not run['cfg'].get('modelsAvailable'):
            others = dict(run['cfg'], agents=[a for a in run['cfg'].get('agents') or [] if not a.get('planner')])
            alt, why2 = self.route(others, run['message'])
            self.event(run, 'planner unavailable', 'no AI model is connected')
            if alt:
                return self.begin(run, alt, why2 + '; the planner needs an AI model')
            return self.finish(run, 'no_agent', {'text': '%s needs a connected AI model to plan its steps, and none is connected (Setup › Integrations › AI). No specialist agent handles this request either.' % agent.get('name')})
        run['agent'] = {k: agent.get(k) for k in ('id', 'name', 'maxLevel', 'model', 'instructions', 'useModel', 'limits', 'planner')}
        run['route'] = why
        run['ctx'] = entities(run['message'], run['context'])
        run['ctx']['_who'] = (run['user'] or {}).get('name') or ''
        if 'boss.group_rows' in (agent.get('tools') or []) and not run['ctx'].get('period'):
            run['ctx']['period'], run['ctx']['prevPeriod'] = last_month()
            run['ctx']['assumed'] = 'No period was named, so last month was used.'
        run['ctx']['policy'] = run['policy']
        if agent.get('planner'):
            run['steps'], run['plan'] = [], {'turns': 0, 'tools': self.planner_tools(run['cfg'], agent)}
            self.event(run, 'planned', '%s via %s: the model chooses from %s' % (agent.get('name'), why, ', '.join(t['id'] for t in run['plan']['tools'])))
            return self.plan_next(run)
        run['steps'], notes = self.plan(run['cfg'], agent)
        self.event(run, 'planned', '%s via %s: %s' % (agent.get('name'), why, ', '.join(s['tool'] for s in run['steps'] if s['status'] == 'planned')))
        for n in notes:
            run['errors'].append(n)
        return self.advance(run)

    def limits(self, run):
        l = (run.get('agent') or {}).get('limits') or {}
        return {'timeoutMs': int(l.get('timeoutMs') or 120000), 'retries': int(l.get('retries') if l.get('retries') is not None else 1), 'maxSteps': int(l.get('maxSteps') or 12)}

    # --------------------------------------------------- 3/4. retrieve, execute --
    def advance(self, run):
        lim = self.limits(run)
        ctx = run['ctx']
        executed = sum(1 for s in run['steps'] if s['status'] in ('done', 'failed'))
        for step in run['steps']:
            if step['status'] != 'planned':
                continue
            if (now() - run['at']) * 1000 > lim['timeoutMs']:
                step['status'], step['note'] = 'skipped', 'the run reached its time limit'
                run['errors'].append('Stopped at “%s”: the run reached its time limit (%ss).' % (step['label'], lim['timeoutMs'] // 1000))
                continue
            if executed >= lim['maxSteps']:
                step['status'], step['note'] = 'skipped', 'the run reached its step limit'
                continue
            t = TOOLS[step['tool']]
            if t.get('when') and not dig(ctx, t['when']):
                step['status'], step['note'] = 'skipped', ('needs %s first' % t['when']) if run.get('plan') else 'not needed here'
                continue
            args, missing = {}, []
            given = step.get('args') or {}
            for i in t.get('inputs') or []:
                v = given[i['name']] if i.get('ask') and given.get(i['name']) not in (None, '') else ctx.get(i['from'])
                if v in (None, '', [], {}) and i.get('required'):
                    missing.append(i['name'])
                args[i['name']] = v
            if missing:
                step['status'], step['note'] = 'skipped', 'missing: ' + ', '.join(missing)
                continue
            if step['runs'] == 'python':
                self.run_python(run, step, args)
                executed += 1
                continue
            if step['level'] >= 3 and step['approver'] != 'none' and not step.get('approvalId'):
                step['status'] = 'awaiting_approval'
                run['pending'] = {'stepId': step['id'], 'tool': step['tool'], 'label': step['label'], 'level': step['level'], 'approver': step['approver'],
                                  'description': t.get('description'), 'preview': self.preview(step['tool'], args)}
                self.event(run, 'approval requested', '%s (L%d, %s)' % (step['label'], step['level'], step['approver']))
                run['status'] = 'needs_approval'
                run['answer'] = self.compose(run)
                run['requests'] = []
                return self.save(run)
            step['status'] = 'requested'
            step['attempts'] += 1
            step['started'] = now()
            run['requests'] = [{'id': step['id'], 'type': 'tool', 'tool': step['tool'], 'args': self.clean(args), 'agent': run['agent']['id'],
                                'level': step['level'], 'approvalId': step.get('approvalId') or ''}]
            run['status'] = 'working'
            return self.save(run)
        return self.after(run)

    def after(self, run):
        """What comes once the planned steps are run: the planner's next turn, or the answer."""
        return self.plan_next(run) if run.get('plan') else self.compose_final(run)

    # ------------------------------------------------------------ the planner --
    def planner_tools(self, cfg, agent):
        out = []
        for tid in agent.get('tools') or []:
            t = TOOLS.get(tid)
            if not t:
                continue
            s = self.tool_setting(cfg, tid)
            if not s['enabled'] or s['level'] > int(agent.get('maxLevel') or 2):
                continue
            out.append({'id': tid, 'level': s['level'], 'approver': s['approver']})
        return out

    @staticmethod
    def producer(key):
        return next((t['id'] for t in CATALOG['tools'] if key in (t.get('outputs') or [])), '')

    def plan_prompt(self, run):
        a = run.get('agent') or {}
        lines = []
        for x in run['plan']['tools']:
            t = TOOLS[x['id']]
            ask = ['%s%s' % (i['name'], ' (required)' if i.get('required') else '') for i in t.get('inputs') or [] if i.get('ask')]
            need = ['%s (from %s)' % (i['from'], self.producer(i['from']) or 'the request') for i in t.get('inputs') or [] if not i.get('ask') and i.get('required')]
            lines.append('- %s — %s%s. %s%s%s' % (x['id'], t['label'], ' [L%d: runs only after %s]' % (x['level'], CATALOG['approvers'].get(x['approver'], x['approver'])) if x['level'] >= 3 else '',
                                                 t.get('description') or '', (' Args you may give: ' + ', '.join(ask) + '.') if ask else '', (' Needs: ' + ', '.join(need) + '.') if need else ''))
        outs = {o for t in CATALOG['tools'] for o in t.get('outputs') or []}
        facts = {}
        for k, v in run['ctx'].items():
            if k in outs and v not in (None, '', [], {}):
                txt = json.dumps(v, ensure_ascii=False, default=str)
                facts[k] = v if len(txt) <= 2500 else txt[:2500] + '…'
        done = ['%d. %s %s%s%s' % (i + 1, s['tool'], s['status'], (' — ' + (s.get('error') or s.get('note'))) if (s.get('error') or s.get('note')) else '',
                                   (' (args %s)' % json.dumps(s.get('args'), ensure_ascii=False)) if s.get('args') else '') for i, s in enumerate(run['steps'])]
        today = time.strftime('%Y-%m-%d', time.gmtime(time.time() + 19800))
        system = ((a.get('instructions') or '') + '\n\n' if a.get('instructions') else '') + (
            'You are the planner of a CRM assistant for an Indian wealth-management (RIA) firm. Each turn you choose ONE tool, or you finish.\n'
            'Reply with JSON only, one of:\n'
            '{"call": "<tool id>", "args": {...}, "why": "<a few words>"}\n'
            '{"answer": "<the reply to the person, from the facts found>"}\n'
            '{"ask": "<one question, when the request is missing something only the person can say>"}\n'
            'Rules: use only the tools listed. Find a client or lead with its resolve tool before acting on them. Prepare before you act: '
            'an action tool runs only on what its prepare tool produced, and BOSS asks the person to approve it first. Never invent a name, id, '
            'number or figure: everything in your answer comes from the facts. Do not repeat a step that is done. Dates are YYYY-MM-DD, times HH:MM '
            '(24-hour, India time). When a step failed or was refused, say so plainly in the answer instead of trying around it. '
            'Investment advice is prepared for the advisor to approve, never given as final.')
        prompt = ('Today: %s\nAsked by: %s\nRequest: %s\n\nTools:\n%s\n\nSteps so far:\n%s\n\nFacts found (JSON):\n%s\n\nYour JSON:' % (
            today, run['ctx'].get('_who') or 'a BOSS user', run['message'], '\n'.join(lines), '\n'.join(done) or '(none yet)',
            json.dumps(facts, ensure_ascii=False, default=str)[:9000] if facts else '{}'))
        return {'system': system, 'prompt': prompt, 'maxTokens': 600}

    def plan_next(self, run):
        lim = self.limits(run)
        p = run['plan']
        if p['turns'] >= min(lim['maxSteps'], 12) or (now() - run['at']) * 1000 > lim['timeoutMs']:
            run['errors'].append('The assistant stopped after %d steps without finishing.' % len(run['steps']))
            return self.finish(run, 'done' if run['steps'] else 'error', self.compose(run))
        p['turns'] += 1
        return self.ask_model(run, 'plan', {'id': 'm-plan-%d' % p['turns']}, self.plan_prompt(run))

    @staticmethod
    def parse_plan(text):
        t = str(text or '').strip()
        t = re.sub(r'^```(?:json)?\s*|\s*```$', '', t)
        m = re.search(r'\{.*\}', t, re.S)
        if not m:
            return None
        try:
            v = json.loads(m.group(0))
        except ValueError:
            return None
        return v if isinstance(v, dict) else None

    def plan_result(self, run, r):
        data = r.get('data') or {}
        if not r.get('ok') or not data.get('text'):
            run['errors'].append('The AI model did not answer (%s), so the assistant stopped here.' % (r.get('error') or 'no answer'))
            return self.finish(run, 'done' if any(s['status'] == 'done' for s in run['steps']) else 'error', self.compose(run))
        run['plan']['model'] = data.get('connector')
        v = self.parse_plan(data['text'])
        if v is None:
            run['plan']['bad'] = run['plan'].get('bad', 0) + 1
            self.event(run, 'plan unreadable', str(data['text'])[:200])
            if run['plan']['bad'] >= 2:
                run['errors'].append('The AI model’s plan could not be read, so the assistant stopped here.')
                return self.finish(run, 'error', self.compose(run))
            return self.plan_next(run)
        if v.get('answer') is not None or v.get('ask') is not None:
            ans = self.compose(run)
            if v.get('ask'):
                ans['text'] = str(v['ask'])[:1000]
                ans['model'] = data.get('connector')
                return self.finish(run, 'needs_input', ans)
            ans['narrative'] = str(v['answer'])[:6000]
            ans['model'] = data.get('connector')
            return self.finish(run, 'done', ans)
        tid = str(v.get('call') or '')
        allowed = {x['id']: x for x in run['plan']['tools']}
        if tid not in allowed:
            run['steps'].append({'id': 'p%d' % (len(run['steps']) + 1), 'tool': tid[:60] or '(none)', 'label': tid[:60] or 'no tool', 'runs': '', 'level': 0, 'approver': 'none',
                                 'status': 'refused', 'error': 'not one of this assistant’s tools', 'attempts': 0, 'ms': 0, 'why': str(v.get('why') or '')[:200]})
            self.event(run, 'refused', 'the model asked for “%s”, which this agent does not have' % tid[:60])
            return self.plan_next(run)
        t = TOOLS[tid]
        asked = {i['name'] for i in t.get('inputs') or [] if i.get('ask')}
        given = v.get('args') if isinstance(v.get('args'), dict) else {}
        args = {k: (str(x)[:1000] if isinstance(x, str) else x) for k, x in given.items() if k in asked and isinstance(x, (str, int, float, bool))}
        x = allowed[tid]
        run['steps'].append({'id': 'p%d' % (len(run['steps']) + 1), 'tool': tid, 'label': t['label'], 'runs': t['runs'], 'level': x['level'], 'approver': x['approver'],
                             'status': 'planned', 'attempts': 0, 'ms': 0, 'args': args, 'why': str(v.get('why') or '')[:200]})
        self.event(run, 'plan', '%s%s' % (tid, (' — ' + str(v.get('why'))[:120]) if v.get('why') else ''))
        return self.advance(run)

    @staticmethod
    def clean(args):
        return {k: v for k, v in args.items() if k != 'policy' or v}

    def run_python(self, run, step, args):
        t0 = now()
        step['attempts'] += 1
        try:
            if step['tool'] == 'py.draft':
                args['_who'] = run['ctx'].get('_who')
            out = PY[step['tool']](args)
            run['ctx'].update(out)
            step['status'] = 'done'
        except Exception as e:  # a calculation that fails is reported, never guessed around
            step['status'], step['error'] = 'failed', '%s: %s' % (type(e).__name__, e)
            run['errors'].append('“%s” failed: %s' % (step['label'], e))
        step['ms'] = round((now() - t0) * 1000)
        self.event(run, 'step', '%s %s in %dms' % (step['tool'], step['status'], step['ms']))

    def results(self, run_id, results):
        run = self.store.get(run_id)
        if not run:
            return {'error': 'No such run.'}
        if run['status'] != 'working':
            return run
        lim = self.limits(run)
        for r in results or []:
            if r.get('type') == 'model' or str(r.get('id', '')).startswith('m-'):
                return self.model_result(run, r)
            step = next((s for s in run['steps'] if s['id'] == r.get('id')), None)
            if not step:
                continue
            step['ms'] += int(r.get('ms') or round((now() - step.get('started', now())) * 1000))
            data = r.get('data') or {}
            if r.get('ok') and isinstance(data, dict):
                if data.get('clarify'):
                    step['status'] = 'done'
                    self.event(run, 'needs input', data.get('message', '')[:200])
                    return self.finish(run, 'needs_input', {'text': data.get('message') or 'Which one do you mean?', 'options': data.get('options') or []})
                if data.get('refused'):
                    step['status'], step['error'] = 'refused', data.get('message')
                    self.event(run, 'refused', '%s: %s' % (step['tool'], data.get('message')))
                    run['errors'].append(data.get('message') or 'Not allowed.')
                    if step['level'] >= 3:
                        return self.compose_final(run)
                    if data.get('stop'):
                        return self.after(run)
                    continue
                run['ctx'].update(data)
                step['status'] = 'done'
                if step['level'] >= 3:
                    self.event(run, 'executed', '%s with approval %s' % (step['tool'], step.get('approvalId')))
            else:
                if step['attempts'] <= lim['retries'] and not r.get('final'):
                    step['status'] = 'planned'
                    self.event(run, 'retry', '%s: %s' % (step['tool'], r.get('error')))
                    continue
                step['status'], step['error'] = 'failed', r.get('error') or 'failed'
                run['errors'].append('“%s” failed: %s' % (step['label'], step['error']))
            self.event(run, 'step', '%s %s in %dms' % (step['tool'], step['status'], step['ms']))
        return self.advance(run)

    # --------------------------------------------------------- 6. approval --
    def approval(self, run_id, body):
        run = self.store.get(run_id)
        if not run:
            return {'error': 'No such run.'}
        p = run.get('pending')
        if run['status'] != 'needs_approval' or not p:
            return {'error': 'This run is not waiting for an approval.', 'run': run}
        step = next(s for s in run['steps'] if s['id'] == p['stepId'])
        who = (body.get('approver') or {}).get('name') or 'an approver'
        run['pending'] = None
        if body.get('decision') != 'approve':
            step['status'], step['note'] = 'rejected', (body.get('note') or '')[:300]
            self.event(run, 'rejected', '%s by %s%s' % (step['label'], who, (': ' + body.get('note')) if body.get('note') else ''))
            run['approval'] = {'decision': 'rejected', 'by': who, 'at': now(), 'note': body.get('note') or ''}
            return self.compose_final(run)
        step['approvalId'] = body.get('approvalId')
        step['status'] = 'planned'
        run['approval'] = {'decision': 'approved', 'by': who, 'at': now(), 'step': step['tool']}
        self.event(run, 'approved', '%s by %s' % (step['label'], who))
        run['status'] = 'working'
        return self.advance(run)

    # --------------------------------------------------------------- model --
    def ask_model(self, run, purpose, req, prompt):
        run['modelCalls'] += 1
        run['status'] = 'working'
        a = run.get('agent') or {}
        run['requests'] = [dict(req, type='model', purpose=purpose, agent=a.get('id') or 'lexi', chain=a.get('model') or [],
                                system=prompt['system'], prompt=prompt['prompt'], maxTokens=prompt.get('maxTokens', 900))]
        self.event(run, 'model', purpose)
        return self.save(run)

    def route_prompt(self, cfg, text):
        cat = '\n'.join('- %s: %s' % (a['id'], a.get('description') or a.get('name')) for a in cfg.get('agents') or [] if a.get('enabled', True))
        return {'system': 'You route a request to exactly one agent. Answer with the agent id only, or "none".',
                'prompt': 'Agents:\n%s\n\nRequest: %s\n\nAgent id:' % (cat, text), 'maxTokens': 20}

    def model_result(self, run, r):
        req = (run.get('requests') or [{}])[0]
        purpose = req.get('purpose')
        run['requests'] = []
        if purpose == 'route':
            pick = re.sub(r'[^a-z_]', '', str((r.get('data') or {}).get('text') or '').strip().lower().split()[0] if r.get('ok') and (r.get('data') or {}).get('text') else '')
            agent = next((a for a in run['cfg'].get('agents') or [] if a['id'] == pick and a.get('enabled', True)), None)
            if not agent:
                return self.finish(run, 'no_agent', {'text': 'No LEXI agent handles this request.'})
            return self.begin(run, agent, 'chosen by the model')
        if purpose == 'plan':
            return self.plan_result(run, r)
        if purpose == 'compose':
            ans = run.get('answer') or self.compose(run)
            if r.get('ok') and (r.get('data') or {}).get('text'):
                ans['narrative'] = str(r['data']['text'])[:6000]
                ans['model'] = (r.get('data') or {}).get('connector')
            else:
                ans['narrativeError'] = r.get('error') or 'no answer'
                self.event(run, 'model fallback', 'the answer is BOSS’s own (%s)' % (r.get('error') or 'no model answer'))
            return self.finish(run, 'done', ans)
        return self.compose_final(run)

    # ------------------------------------------------- 5. validate, respond --
    def compose_final(self, run):
        ans = self.compose(run)
        o = run['cfg'].get('orchestrator') or {}
        a = run.get('agent') or {}
        facts = self.facts(run)
        if not a.get('planner') and o.get('modelCompose', True) is not False and run['cfg'].get('modelsAvailable') and a.get('useModel') is not False and facts and run.get('modelCalls', 0) < 2:
            run['answer'] = ans
            return self.ask_model(run, 'compose', {'id': 'm-compose'}, {
                'system': (a.get('instructions') or '') + '\nWrite the answer for the person who asked, from these facts only. Do not add figures. Keep it short.',
                'prompt': 'Request: %s\n\nFacts (JSON):\n%s' % (run['message'], json.dumps(facts, ensure_ascii=False, default=str)[:12000])})
        status = 'done' if not any(s['status'] == 'failed' for s in run['steps']) or ans.get('sections') else 'error'
        return self.finish(run, status, ans)

    def facts(self, run):
        keep = ['lead', 'meetingDraft', 'meeting', 'smsDraft', 'sms', 'client', 'access', 'accessRequest', 'comparison', 'analysis', 'health', 'market', 'recommendations', 'compliance', 'summary', 'draft', 'taskDraft', 'task', 'recommendationTask', 'report', 'research', 'passages']
        out = {}
        for k in keep:
            v = run['ctx'].get(k)
            if v:
                out[k] = v if k != 'analysis' else {kk: v.get(kk) for kk in ('value', 'invested', 'gain', 'gainPct', 'xirr', 'allocation', 'target', 'drift', 'flags', 'overlaps')}
        return out

    def finish(self, run, status, answer):
        run['status'] = status
        run['answer'] = answer
        run['requests'] = []
        run['answer'].setdefault('validation', self.validation(run))
        run['finished'] = now()
        self.event(run, 'finished', status)
        return self.save(run)

    def validation(self, run):
        out = []
        for s in run['steps']:
            if s['status'] == 'failed':
                out.append({'level': 'error', 'text': '%s failed: %s' % (s['label'], s.get('error'))})
            if s['status'] == 'refused':
                out.append({'level': 'error', 'text': '%s was refused: %s' % (s['label'], s.get('error'))})
            if s['status'] == 'skipped' and s.get('note', '').startswith(('above', 'switched', 'missing', 'the run')):
                out.append({'level': 'warn', 'text': '%s not run — %s.' % (s['label'], s['note'])})
        h = run['ctx'].get('health') or {}
        if h.get('missing'):
            out.append({'level': 'warn', 'text': 'Not on record, so not assessed: %s.' % ', '.join(h['missing'])})
        c = run['ctx'].get('compliance') or {}
        if c.get('status') in ('fail', 'review'):
            out.append({'level': 'error' if c['status'] == 'fail' else 'warn', 'text': 'Compliance review: %s — %d finding(s).' % (c['status'], len(c.get('findings') or []))})
        if run['ctx'].get('assumed'):
            out.append({'level': 'info', 'text': run['ctx']['assumed']})
        return out

    def preview(self, tid, args):
        if tid == 'boss.task_create':
            d = args.get('taskDraft') or {}
            return [['Task', d.get('title')], ['Client', d.get('clientName')], ['Assigned to', d.get('assignToName')], ['Due', d.get('dueDate')]]
        if tid == 'boss.access_request':
            return [['For', (args.get('member') or {}).get('name')], ['Module', (args.get('module') or {}).get('label')], ['Asking for', 'View access']]
        if tid == 'boss.recommendation_approve':
            return [['Client', (args.get('client') or {}).get('name')], ['Recommendations', len((args.get('recommendations') or {}).get('items') or [])],
                    ['Compliance', ((args.get('compliance') or {}).get('status') or 'not run')]]
        if tid == 'boss.meeting_schedule':
            d = args.get('meetingDraft') or {}
            return [['With', d.get('withName')], ['When', '%s %s' % (d.get('dateLabel') or d.get('date') or '', d.get('timeLabel') or d.get('time') or '')], ['Meeting', d.get('meetingType')],
                    ['Platform', d.get('platform') or '—'], ['Invitation SMS', ('to %s: %s' % (d.get('smsTo'), d.get('smsText'))) if d.get('sendSms') else 'no']]
        if tid == 'boss.sms_send':
            d = args.get('smsDraft') or {}
            return [['To', '%s (%s)' % (d.get('toName'), d.get('to'))], ['Message', d.get('body')]] + ([['Twilio trial', d.get('trialNote')]] if d.get('trial') else [])
        if tid == 'boss.notify':
            n = args.get('notify') or {}
            return [['To', n.get('toName')], ['Message', n.get('title')]]
        return [[k, str(v)[:80]] for k, v in args.items() if v and not isinstance(v, (dict, list))]

    # --------------------------------------------------------- the answer --
    def compose(self, run):
        c = run['ctx']
        a = run.get('agent') or {}
        lines, sections = [], []
        inr = analytics.inr
        if c.get('client'):
            cl = c['client']
            lines.append('**%s**%s' % (cl.get('name'), (' — family of %d' % len(cl.get('family') or [])) if c.get('family') and cl.get('family') else ''))
        if c.get('access'):
            ac = c['access']
            lines.append(ac.get('summary') or '')
            if ac.get('reasons'):
                sections.append({'title': 'Why', 'kind': 'list', 'items': ac['reasons']})
            if ac.get('fix'):
                sections.append({'title': 'How an administrator can fix it', 'kind': 'list', 'items': ac['fix']})
        if c.get('accessRequest'):
            lines.append('Access request **%s** raised — an administrator decides it in BOSS › Access Requests. No permission was changed.' % c['accessRequest'].get('id'))
        if c.get('comparison'):
            cp = c['comparison']
            p = (cp.get('period') or {}).get('label', '')
            t = cp.get('totals') or {}
            lines.append('%s comparison for **%s**: %d %s(s), business %s%s, AUM %s.' % (cp['groupBy'].upper() if cp['groupBy'] == 'rm' else cp['groupBy'].title(), p, len(cp['rows']), cp['groupBy'],
                         inr(t.get('business')), '' if t.get('businessGrowth') is None else ' (%+.1f%%)' % t['businessGrowth'], inr(t.get('aum'))))
            sections.append({'title': 'By %s — %s' % (cp['groupBy'], p), 'kind': 'table',
                             'cols': ['#', cp['groupBy'].title() if cp['groupBy'] != 'rm' else 'RM', 'Clients', 'New clients', 'AUM', 'Monthly SIP', 'Leads', 'Business', 'Growth'],
                             'rows': [[x['rank'], x['group'], x['clients'], x['newClients'], inr(x['aum']), inr(x['sip']), x['leads'], inr(x['business']),
                                       '' if x['businessGrowth'] is None else '%+.1f%%' % x['businessGrowth']] for x in cp['rows']]})
            for ch in cp.get('charts') or []:
                sections.append(dict(ch, kind='chart'))
            if cp.get('observations'):
                sections.append({'title': 'Observations', 'kind': 'list', 'items': cp['observations']})
            if cp.get('unusual'):
                sections.append({'title': 'Unusual', 'kind': 'list', 'items': ['%s: %s' % (u['group'], u['why']) for u in cp['unusual']]})
        if c.get('analysis'):
            an = c['analysis']
            sections.append({'title': 'Portfolio', 'kind': 'kv', 'rows': [['Members', ', '.join(an.get('members') or [])], ['Value', inr(an['value'])], ['Invested', inr(an['invested'])],
                             ['Gain', '%s%s' % (inr(an['gain']), '' if an.get('gainPct') is None else ' (%+.1f%%)' % an['gainPct'])], ['Weighted XIRR', '' if an.get('xirr') is None else '%.2f%%' % an['xirr']],
                             ['Risk profile', an.get('riskProfile') or 'not recorded']]})
            tg = an.get('target') or {}
            sections.append({'title': 'Allocation against the %s target' % tg.get('profile', ''), 'kind': 'table', 'cols': ['Asset class', 'Now', 'Target', 'Drift'],
                             'rows': [[k, '%.1f%%' % an['allocation'].get(k, 0), '%s%%' % tg.get(k, ''), '%+.1f' % an['drift'].get(k, 0)] for k in ('Equity', 'Debt', 'Gold')]})
            sections.append({'title': 'Holdings', 'kind': 'table', 'cols': ['Member', 'Scheme', 'Asset class', 'Invested', 'Current', 'Share'],
                             'rows': [[h['member'], h['scheme'], h['cls'], inr(h['invested']), inr(h['current']), '%.1f%%' % h['share']] for h in an['holdings'][:25]]})
            if an.get('overlaps'):
                sections.append({'title': 'Held more than once', 'kind': 'list', 'items': ['%s — %d times (%s)' % (o['scheme'], o['times'], ', '.join(o['holders'])) for o in an['overlaps']]})
            if an.get('flags'):
                sections.append({'title': 'Concentration and data', 'kind': 'list', 'items': [f['detail'] for f in an['flags']]})
        if c.get('health'):
            h = c['health']
            sections.append({'title': 'Financial health%s' % ('' if h.get('score') is None else ' — %d%%' % h['score']), 'kind': 'table', 'cols': ['Area', 'Status', 'Detail'],
                             'rows': [[x['area'], x['status'], x['detail']] for x in h['checks']]})
        if c.get('market'):
            m = c['market']
            sections.append({'title': 'Market', 'kind': 'kv', 'rows': [[k, str(v)] for k, v in m.items() if not isinstance(v, (dict, list)) and v not in (None, '')][:12]})
        if c.get('recommendations'):
            r = c['recommendations']
            if r.get('items'):
                sections.append({'title': 'Recommendations (drafts — need advisor approval)', 'kind': 'table', 'cols': ['#', 'Action', 'Priority', 'What', 'Rule'],
                                 'rows': [[x['n'], x['action'], x['priority'], x['detail'], x['rule']] for x in r['items']]})
            else:
                lines.append('No changes are called for under the policy rules.')
        if c.get('compliance'):
            cc = c['compliance']
            sections.append({'title': 'Compliance review — %s' % cc['status'].upper(), 'kind': 'table', 'cols': ['Rule', 'Severity', 'Finding'],
                             'rows': [[f['rule'], f['severity'], f['detail']] for f in cc['findings']] or [['All checks', '—', 'No findings']]})
            sections.append({'title': 'Disclosures', 'kind': 'list', 'items': cc['disclosures']})
        if c.get('report'):
            rp = c['report']
            sub = (rp.get('subject') or {}).get('label') or 'the whole book'
            if rp.get('mode') == 'update':
                lines.append('Ready: **%s** for **%s** again, from today\u2019s records, compared with the one of %s.' % (rp.get('templateName'), sub, str(rp.get('lastAt') or '')[:10]))
            else:
                lines.append('Ready: **%s** for **%s**, from that subject\u2019s own records.' % (rp.get('templateName'), sub))
            sections.append({'title': 'Report', 'kind': 'action', 'label': 'Prepare it', 'action': rp})
        if c.get('research'):
            r = c['research']
            p = r.get('performance') or {}
            lines.append('**%s** (%s): overall **%s**, %s confidence \u2014 %d price-based signals.' % (r.get('name'), r.get('symbol'), r.get('overall'), (r.get('confidence') or '').lower(), len(r.get('signals') or [])))
            sections.append({'title': 'Performance and risk', 'kind': 'kv', 'rows': [[k, '' if v is None else str(v)] for k, v in [
                ('1 year', (p.get('returnsPct') or {}).get('year')), ('5 years, a year (%)', p.get('annReturn5y')), ('Volatility (%)', p.get('annVol')),
                ('Worst fall, 5 years (%)', p.get('maxDrawdown5y')), ('Beta to NIFTY 50', p.get('beta')), ('vs NIFTY 50, 1 year (points)', p.get('relative1y'))]]})
            sections.append({'title': 'Signals', 'kind': 'table', 'cols': ['Signal', 'Reading', 'Effect'],
                             'rows': [[s.get('name'), s.get('detail') or '', 'supports' if s.get('v', 0) > 0 else 'against' if s.get('v', 0) < 0 else 'neutral'] for s in r.get('signals') or []]})
            if r.get('scenarios'):
                sections.append({'title': 'Scenarios (probabilities, not promises)', 'kind': 'table', 'cols': ['Horizon', 'Weak (10%)', 'Middle (50%)', 'Strong (90%)', 'Chance of a gain'],
                                 'rows': [[s['label'], s['p10'], s['p50'], s['p90'], '%s%%' % s['pUp']] for s in r['scenarios']]})
            if r.get('risks'):
                sections.append({'title': 'Key risks and limits', 'kind': 'list', 'items': list(r['risks']) + list(r.get('limitations') or [])})
            sections.append({'title': 'Disclosure', 'kind': 'list', 'items': [r.get('disclosure') or '']})
        if c.get('passages') and not c.get('summary'):
            sections.append({'title': 'From the saved references', 'kind': 'list', 'items': ['**%s:** %s' % (h.get('title'), str(h.get('text'))[:500]) for h in c['passages'][:4]]})
        if c.get('summary'):
            s = c['summary']
            if s.get('items'):
                sections.append({'title': 'From the documents', 'kind': 'list', 'items': ['**%s:** %s' % (x['title'], ' '.join(x['points'])) for x in s['items']]})
            else:
                lines.append('No document in the knowledge base you may read answers this.')
        if c.get('draft'):
            d = c['draft']
            sections.append({'title': 'Draft %s — %s' % (d.get('kind'), d.get('subject')), 'kind': 'text', 'text': d.get('body')})
        if c.get('taskDraft') and not c.get('task'):
            td = c['taskDraft']
            if td.get('valid'):
                lines.append('Prepared: **%s** for %s, assigned to **%s**, due %s.' % (td.get('title'), td.get('clientName'), td.get('assignToName'), td.get('dueDate')))
            else:
                lines.append('The task could not be prepared: %s' % '; '.join(td.get('problems') or ['unknown reason']))
        if c.get('lead') and not c.get('client'):
            ld = c['lead']
            lines.append('**%s** — lead%s' % (ld.get('name'), (', stage ' + ld['stage']) if ld.get('stage') else ''))
        if c.get('meetingDraft') and not c.get('meeting'):
            md = c['meetingDraft']
            if md.get('valid'):
                lines.append('Prepared: **%s** with %s on %s at %s%s.' % (md.get('meetingType'), md.get('withName'), md.get('dateLabel'), md.get('timeLabel'), ', with an invitation SMS' if md.get('sendSms') else ''))
            else:
                lines.append('The meeting could not be prepared: %s' % '; '.join(md.get('problems') or ['unknown reason']))
        if c.get('meeting'):
            mt = c['meeting']
            lines.append('✅ BOSS scheduled meeting **%s** — %s with %s, %s at %s.' % (mt.get('id'), mt.get('meetingType'), mt.get('withName'), mt.get('dateLabel'), mt.get('timeLabel')))
            if mt.get('sms'):
                lines.append(('📱 Invitation SMS accepted by Twilio (%s).' % mt['sms'].get('sid')) if mt['sms'].get('ok') else ('⚠ The invitation SMS was not sent: %s' % mt['sms'].get('message')))
        if c.get('smsDraft') and not c.get('sms'):
            sd = c['smsDraft']
            if not sd.get('valid'):
                lines.append('The SMS could not be prepared: %s' % '; '.join(sd.get('problems') or ['unknown reason']))
        if c.get('sms'):
            sm = c['sms']
            lines.append(('📱 SMS to %s accepted by Twilio (%s).%s' % (sm.get('toName'), sm.get('sid'), (' ' + sm['note']) if sm.get('note') else '')) if sm.get('ok') else ('⚠ The SMS to %s was not sent: %s' % (sm.get('toName'), sm.get('message'))))
        if c.get('task'):
            tk = c['task']
            lines.append('✅ BOSS created task **%s** — %s, assigned to %s, due %s.' % (tk.get('id'), tk.get('title'), tk.get('assignToName'), tk.get('dueDate')))
        if c.get('recommendationTask'):
            rt = c['recommendationTask']
            lines.append('✅ Approved. BOSS raised task **%s** for %s to share the recommendations with the client.' % (rt.get('id'), rt.get('assignToName')))
        if run.get('pending'):
            p = run['pending']
            lines.append('⏸ **%s** needs approval (%s) before it is carried out.' % (p['label'], CATALOG['approvers'].get(p['approver'], p['approver'])))
        if (run.get('approval') or {}).get('decision') == 'rejected':
            lines.append('⛔ Not carried out: %s declined it%s.' % (run['approval']['by'], (' — ' + run['approval']['note']) if run['approval'].get('note') else ''))
        for e in run.get('errors') or []:
            if e not in lines:
                lines.append('⚠ ' + e)
        return {'title': a.get('name') or 'LEXI', 'text': '\n'.join(x for x in lines if x), 'sections': sections}

    # ------------------------------------------------------------- history --
    def event(self, run, kind, detail=''):
        run['events'].append({'at': round(now(), 3), 'kind': kind, 'detail': str(detail)[:400]})

    def save(self, run):
        run['updated'] = now()
        self.store.put(run)
        return run
