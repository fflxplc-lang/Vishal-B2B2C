"""The orchestrator: from a question (and the data the person may use) to a
complete, explained result.

1. Read the question (nlq.py).
2. Gather the candidate tables: the person's uploads (latest kept version,
   or the whole family history when the question is about history), the
   BOSS data Node handed over — already cut down to what this person may
   see, and stripped of personal identifiers — and approved external sources.
3. Pick the table the question is about and resolve its words to columns:
   the figure (measure), the grouping, the date, the text, filters by value.
4. Run each analysis the question asks for, in a sensible order.
5. Learn: keep forecasts and check older ones against actuals.
6. Assemble the answer with sources, calculations, warnings, follow-ups.
"""
import re
import time
import traceback

import pandas as pd

from . import external, ingest, internal, learn, nlq, report
from .analyses import anomaly, descriptive, relations, sentiment, timeseries
from .analyses.base import NUMERIC, Out, Table, human, match_column, norm, window_filter
from .profile import clean_table, fingerprint, preview, profile
from .storage import Store, new_id, now
from .util import jsonable, fmt_num

ORDER = ['describe', 'top', 'trend', 'compare', 'diagnose', 'forecast', 'anomaly', 'quality', 'correlate', 'sentiment']
RUNNERS = {'describe': descriptive.describe, 'top': descriptive.top, 'trend': timeseries.trend, 'compare': timeseries.compare,
           'diagnose': timeseries.diagnose, 'anomaly': anomaly.anomalies, 'quality': anomaly.quality,
           'correlate': relations.correlate, 'sentiment': sentiment.sentiment}
TITLES = {'describe': 'Overview', 'top': 'Ranking', 'trend': 'Trend', 'compare': 'Comparison', 'diagnose': 'What drove the change',
          'forecast': 'Forecast', 'anomaly': 'Unusual values', 'quality': 'Data quality', 'correlate': 'Relationships',
          'sentiment': 'Sentiment', 'history': 'Compared with earlier uploads', 'external': 'Internal vs external',
          'document': 'Document'}


class Engine:
    def __init__(self, root):
        self.root = root
        self.store = Store(root)
        self.sources = external.Sources(root)

    # ---- uploads -----------------------------------------------------------
    def ingest(self, owner, filename, mime, data, name=None, dataset_id=None):
        raw = ingest.read_upload(data, filename, mime)
        tables, summaries = [], []
        for title, df in raw['tables']:
            clean, types, rep = clean_table(df)
            if clean.empty:
                continue
            tables.append((title, clean, types, rep))
            summaries.append({'title': title, 'rows': len(clean), 'cols': clean.shape[1], 'types': types, 'cleaning': rep,
                              'profile': profile(clean, types), 'preview': preview(clean)})
        text = raw.get('text') or ''
        if not tables and not text.strip():
            raise ingest.IngestError('Nothing readable was found in the file.')
        main = max(tables, key=lambda t: len(t[1])) if tables else None
        family = fingerprint(main[2]) if main else 'text:' + norm(name or filename)[:40]
        payload = {'tables': tables, 'text': text}
        meta = {'kind': raw['kind'], 'filename': filename, 'size': len(data), 'rows': sum(len(t[1]) for t in tables),
                'cols': main[1].shape[1] if main else 0,
                'profile': {'tables': [{k: v for k, v in s.items() if k != 'preview'} for s in summaries], 'notes': raw.get('notes') or [],
                            'words': len(text.split()) if text else 0}}
        dname = (name or re.sub(r'\.[a-z0-9]+$', '', filename, flags=re.I)).strip()[:120] or 'Upload'
        did, vid, same = self.store.add_version(owner, dname, family, payload, meta, dataset_id, original=data, ext=(re.search(r'\.([a-z0-9]{1,8})$', filename, re.I) or [None, 'bin'])[1])
        ds = self.store.dataset(did)
        out = {'dataset': ds, 'versionId': vid, 'unchanged': same, 'kind': raw['kind'], 'notes': raw.get('notes') or [],
               'tables': summaries, 'words': meta['profile']['words'], 'family': family}
        # What changed since the previous version, and how this family's history now looks.
        if vid and ds['latest'] > 1:
            vs = self.store.versions(did)
            prev = next((v for v in vs if v['id'] != vid and not v['excluded']), None)
            if prev:
                o = Out()
                learn.compare_versions(self.store, vid, prev['id'], o)
                out['changes'] = {'blocks': o.blocks, 'insights': o.insights, 'calculations': o.calcs}
        others = [v for v in self.store.family_versions(family) if v['dataset_id'] != did]
        if others and main:
            out['related'] = [{'dataset': v['dataset_name'], 'version': v['n'], 'created': v['created']} for v in others[-5:]]
        return jsonable(out)

    def dataset_detail(self, did):
        ds = self.store.dataset(did)
        if not ds:
            return None
        vs = self.store.versions(did)
        latest = next((v for v in vs if not v['excluded']), vs[0] if vs else None)
        prev = None
        if latest:
            payload = self.store.load_version(latest['id'])
            prev = [{'title': t, 'types': ty, 'preview': preview(df), 'cleaning': rep} for t, df, ty, rep in payload['tables']]
            if payload.get('text'):
                prev.append({'title': 'Text', 'text': payload['text'][:3000]})
        return jsonable({'dataset': ds, 'versions': vs, 'preview': prev})

    # ---- choosing what to read ------------------------------------------------
    def plan(self, question, dataset_ids=None, allowed=None):
        """Which BOSS tables the question needs (Node fetches them, filtered for the person)."""
        p = nlq.parse(question)
        keys = internal.route(p, allowed or list(internal.CATALOG), bool(dataset_ids))
        return {'internal': keys, 'parsed': {k: p[k] for k in ('intents', 'window', 'external', 'history')}}

    def _upload_tables(self, owner, dataset_ids, history=False, is_admin=False, granted=()):
        out, docs = [], []
        for did in dataset_ids or []:
            ds = self.store.dataset(did)
            if not ds or (ds['owner'] != owner and not is_admin and not ds.get('shared') and did not in granted):
                continue
            v = self.store.latest_version(did, include_excluded=False)
            if not v:
                continue
            payload = self.store.load_version(v['id'])
            src = {'kind': 'upload', 'kindLabel': 'Uploaded file', 'name': ds['name'], 'datasetId': did, 'versionId': v['id'],
                   'version': f"v{v['n']}", 'filename': v['filename'], 'retrievedAt': v['created']}
            if history and payload['tables']:
                hist, types, used, date = learn.family_history(self.store, ds['family'])
                if hist is not None and len(used) > 1:
                    s = dict(src, version=f'{len(used)} versions combined', rows=len(hist), versions=used)
                    s['note'] = 'Every kept version of this data, newer uploads replacing older ones where their dates overlap.'
                    out.append(Table(ds['name'] + ' (history)', hist, types, s))
            for title, df, types, rep in payload['tables']:
                s = dict(src, rows=len(df), table=title, cleaning=rep)
                nm = ds['name'] if len(payload['tables']) == 1 else f'{ds["name"]} › {title}'
                out.append(Table(nm, df, types, s))
            if payload.get('text', '').strip():
                docs.append((ds, v, payload['text'], src))
        return out, docs

    def _external_tables(self, owner):
        out = []
        for s in self.sources.all():
            if not s.get('enabled', True):
                continue
            ds = next((d for d in self.store.datasets('__external__') if d['name'] == s['id']), None)
            if not ds:
                continue
            v = self.store.latest_version(ds['id'], include_excluded=False)
            if not v:
                continue
            payload = self.store.load_version(v['id'])
            for title, df, types, rep in payload['tables']:
                out.append(Table(s['name'], df, types, {'kind': 'external', 'kindLabel': 'External source', 'name': s['name'], 'url': s['url'],
                                                        'retrievedAt': v['created'], 'version': f"fetch {v['n']}", 'rows': len(df), 'sourceId': s['id']}))
        return out

    def refresh_source(self, sid, by):
        s = self.sources.get(sid)
        if not s:
            raise external.FetchError('No such source.')
        try:
            data, ctype, final = external.fetch(s['url'])
            got = external.read_source(data, ctype, s.get('kind'), final)
            tables = []
            for title, df in got['tables']:
                clean, types, rep = clean_table(df)
                if not clean.empty:
                    tables.append((title, clean, types, rep))
            if not tables:
                raise external.FetchError('The source holds no table RIA can read.')
            main = max(tables, key=lambda t: len(t[1]))
            did, vid, same = self.store.add_version('__external__', sid, fingerprint(main[2]), {'tables': tables, 'text': got.get('text', '')},
                                                    {'kind': 'external', 'filename': final, 'size': len(data), 'rows': sum(len(t[1]) for t in tables),
                                                     'cols': main[1].shape[1], 'profile': {'url': final, 'by': by}})
            self.sources.mark(sid, lastFetched=now(), lastError=None, rows=sum(len(t[1]) for t in tables))
            return {'ok': True, 'unchanged': same, 'rows': sum(len(t[1]) for t in tables),
                    'tables': [{'title': t, 'rows': len(d), 'types': ty, 'preview': preview(d)} for t, d, ty, _ in tables]}
        except (external.FetchError, ingest.IngestError) as e:
            self.sources.mark(sid, lastError=str(e), lastTried=now())
            raise

    # ---- the analysis ---------------------------------------------------------
    def analyze(self, owner, question, dataset_ids=None, internal_data=None, is_admin=False, opts=None):
        t0 = time.time()
        opts = opts or {}
        p = nlq.parse(question)
        if opts.get('intent') in RUNNERS or opts.get('intent') == 'forecast':
            p['intents'] = [opts['intent']]
        res = {'id': new_id('RUN'), 'created': now(), 'question': question, 'intents': list(p['intents']), 'blocks': [], 'insights': [],
               'calculations': [], 'warnings': [], 'insufficient': [], 'sources': [], 'followups': [], 'recommendations': []}
        uploads, docs = self._upload_tables(owner, dataset_ids, history=p['history'], is_admin=is_admin, granted=set(opts.get('granted') or ()))
        inner = internal.tables(internal_data or {})
        ext = self._external_tables(owner) if p['external'] else []
        cands = uploads + inner
        if not cands and docs:
            return self._finish(res, self._document(p, docs, res), owner, t0)
        if not cands:
            o = Out()
            if internal_data:
                names = ', '.join(internal.CATALOG[k]['label'] for k in internal_data if k in internal.CATALOG)
                o.cannot(f'No records were found in {names} within your access, so there is nothing to analyse for this question. '
                         'Upload a file, or ask about other data.')
            elif internal_data is not None:
                o.cannot('None of the BOSS data this question needs is visible to you, and no file was chosen. '
                         'Upload a file, choose a dataset, or ask about data in your scope.')
            else:
                o.cannot('There is no data to analyse yet. Upload a file or choose a dataset.')
            return self._finish(res, o, owner, t0)
        t, why = self.pick(p, cands, prefer_uploads=bool(dataset_ids))
        res['table'] = t.name
        ctx, o = self.resolve(p, t)
        res['resolved'] = {k: (human(v) if isinstance(v, str) else v) for k, v in ctx.items() if k in ('measure', 'dim', 'date', 'text') and v}
        if why:
            o.calc(why)
        # Filters by value ("for Equity", "in Mumbai").
        df = t.df
        for col, val in ctx.get('filters', []):
            df = df[df[col].astype(str).str.lower() == val.lower()]
            o.calc(f'Only rows where {human(col)} is “{val}” ({len(df)} rows).')
        full = df
        win = p.get('window')
        rng = None
        if win and ctx.get('date'):
            df, rng, note = window_filter(df, ctx['date'], win)
            if note:
                o.calc('Period: ' + note + f' — {len(df)} of {len(full)} rows.')
            if rng and df.empty:
                o.cannot(f"No rows fall in the period asked about ({win.get('label')}). The data runs from "
                         f"{full[ctx['date']].min():%d %b %Y} to {full[ctx['date']].max():%d %b %Y}.")
        elif win and not ctx.get('date'):
            o.warn(f"The question names a period ({win.get('label')}), but this data has no date column, so all rows were used.")
        tw = Table(t.name, df, t.types, t.source)
        tf = Table(t.name, full, t.types, t.source)
        ctx.update({'full_df': full, 'range': rng, 'window': win, 'n': p.get('n'), 'order': p.get('order'), 'how': p.get('how'),
                    'horizon': p.get('horizon'), 'horizon_unit': p.get('horizon_unit'), 'yoy': p.get('yoy'), 'values': ctx.get('values') or []})
        res['sources'].append(self._src(t, len(df)))
        intents = [i for i in ORDER if i in p['intents'] or (i == 'forecast' and 'forecast' in p['intents'])]
        if p['history'] and t.source.get('kind') == 'upload':
            self._history(t, ctx, o)
        if p['external']:
            self._external(p, tw, ctx, ext, o, res)
            intents = [i for i in intents if i != 'compare']
        ran = []
        if not df.empty:
            for it in intents:
                if it in ('describe', 'top', 'correlate', 'sentiment', 'anomaly', 'quality') or it == 'trend' and not self._single_period(win):
                    target = tw
                else:
                    target = tf if it in ('compare', 'diagnose', 'forecast', 'trend') else tw
                if it == 'compare' and ctx.get('range') is None and not ctx['values'] and not ctx.get('date'):
                    continue
                o.heading(TITLES[it])
                try:
                    if it == 'forecast':
                        self._forecast(target, ctx, o, t)
                    else:
                        ctx_run = dict(ctx)
                        if it == 'trend' and target is tf and rng:
                            # A single month/quarter named: show it in the context of the year leading up to it.
                            end = rng[1]
                            ctx_run['full_df'] = full
                            target = Table(t.name, full[(full[ctx['date']] < end) & (full[ctx['date']] >= end - pd.DateOffset(months=12))], t.types, t.source)
                        RUNNERS[it](target, ctx_run, o)
                    ran.append(it)
                except Exception as e:  # one analysis failing must not lose the rest
                    traceback.print_exc()
                    o.warn(f'The {TITLES[it].lower()} step could not be completed ({type(e).__name__}).')
        # Documents chosen alongside tables still get read.
        if docs and ('sentiment' in p['intents'] or 'describe' in p['intents']):
            self._document(p, docs, res, o)
        res['followups'] = nlq.followups(p, {'measure_label': human(ctx['measure']) if ctx.get('measure') else None,
                                             'dim_label': human(ctx['dim']) if ctx.get('dim') else None,
                                             'date': ctx.get('date'), 'text': ctx.get('text') or (t.texts[0] if t.texts else None)}, ran)
        res['intents'] = ran or res['intents']
        return self._finish(res, o, owner, t0)

    @staticmethod
    def _single_period(win):
        return bool(win) and (win.get('kind') in ('previous', 'quarter') or (win.get('kind') == 'range' and not str(win.get('label', '')).startswith('FY'))
                              or (win.get('kind') == 'this' and win.get('unit') in ('month', 'week', 'quarter')))

    def _src(self, t, rows):
        s = {k: v for k, v in t.source.items() if k not in ('cleaning',)}
        s['rows'] = rows
        c = t.source.get('cleaning') or {}
        if c.get('duplicates_removed') or c.get('dropped_empty_rows'):
            s['cleaning'] = f"{c.get('duplicates_removed', 0)} duplicate and {c.get('dropped_empty_rows', 0)} empty row(s) removed"
        return s

    def pick(self, p, cands, prefer_uploads=False):
        """The table the question is about: the one whose name and columns its
        words match best, that has what the analysis needs."""
        scored = []
        words = p['terms']
        for i, t in enumerate(cands):
            sc = 0.0
            names = [norm(t.name)] + [norm(a) for a in t.source.get('aliases', [])]
            for w in p['words']:
                if any(re.search(r'(^| )' + re.escape(w) + r'( |$)', n) for n in names):
                    sc += 3
            for c in t.df.columns:
                n = norm(c)
                if any(re.search(r'(^| )' + re.escape(w) + r'( |$)', n) for w in words if len(w) > 2):
                    sc += 1.5
            ints = set(p['intents'])
            if ints & {'trend', 'forecast', 'compare', 'diagnose'} and t.dates:
                sc += 2
            elif ints & {'trend', 'forecast', 'diagnose'}:
                sc -= 4
            if 'sentiment' in ints:
                sc += 4 if t.texts else -4
            if 'correlate' in ints and len(t.numeric) >= 2:
                sc += 2
            if t.numeric:
                sc += 0.5
            if t.source.get('kind') == 'upload':
                sc += 6 if prefer_uploads else 0.5
                if '(history)' in t.name and p['history']:
                    sc += 3
            sc += t.source.get('weight', 0)
            sc += min(len(t.df), 5000) / 5000.0
            scored.append((sc, -i, t))
        scored.sort(key=lambda x: (x[0], x[1]), reverse=True)
        best = scored[0][2]
        why = ''
        if len(cands) > 1:
            why = f'Data used: {best.name} — the best match for the question among {len(cands)} available table(s).'
        return best, why

    def resolve(self, p, t):
        o = Out()
        hint = t.source.get('hints') or {}
        df = t.df
        ctx = {}
        num = t.numeric
        # The figure.
        measure = None
        dim_terms = list(p.get('dim_terms') or [])
        for d in list(dim_terms):          # "top RMs by AUM": a "by" that names a figure is the figure
            m = match_column([d], num, cutoff=0.86)
            if m:
                measure = m
                dim_terms.remove(d)
        if not measure:
            measure = match_column([w for w in p['terms'] if w not in (p.get('values') or [])], num, cutoff=0.86)
        if not measure and not p.get('count'):
            measure = hint.get('measure') if hint.get('measure') in num else None
            if not measure:
                money = [c for c in t.cols('money') if df[c].notna().any()]
                if money:
                    measure = max(money, key=lambda c: df[c].notna().sum() * 1e-3 + abs(df[c].sum()) * 1e-12)
            if measure and set(p['intents']) & {'top', 'trend', 'compare', 'forecast', 'diagnose', 'describe'}:
                o.calc(f'Figure used: {human(measure)}' + (' (name another column in the question to use it instead).' if len(num) > 1 else '.'))
        if p.get('count'):
            measure = None
        ctx['measure'] = measure
        # The grouping.
        groupable = [c for c in t.categories] + [c for c in t.cols('id', 'category', 'text') if c not in t.categories]
        dim = match_column(dim_terms, groupable, cutoff=0.8) if dim_terms else None
        if not dim:
            terms = [w for w in p['terms'] if not measure or norm(w) not in norm(measure)]
            dim = match_column(terms, [c for c in groupable if c != measure], cutoff=0.9)
            if dim and t.types.get(dim) == 'text' and 'sentiment' not in p['intents']:
                dim = None
        if not dim and ('top' in p['intents'] or 'compare' in p['intents'] and p.get('values')):
            dim = hint.get('dim') if hint.get('dim') in df.columns else None
        # Values to compare, looked up in the data.
        values = p.get('values') or []
        if values and not dim:
            for c in groupable:
                vals = set(df[c].dropna().astype(str).str.lower().unique())
                if sum(1 for v in values if v.lower() in vals or any(v.lower() in x or (len(x) >= 3 and x in v.lower()) for x in vals)) >= 2:
                    dim = c
                    break
        ctx['values'] = [] if p.get('history') else values
        ctx['dim'] = dim
        # The date.
        dates = t.dates
        date = match_column(p['terms'], dates, cutoff=0.9) if dates else None
        if not date and dates:
            date = hint.get('date') if hint.get('date') in dates else max(dates, key=lambda c: df[c].notna().sum())
        ctx['date'] = date
        # The text.
        texts = t.texts
        # Only a column that holds writing can be "the feedback"; the wordiest wins otherwise.
        wordy = [c for c in texts if t.types.get(c) == 'text' or re.search(r'comment|feedback|remark|note|review|description|text|message|reason|subject', c.lower())]
        text = match_column(p['terms'], wordy, cutoff=0.9) if wordy else None
        ctx['text'] = text or (hint.get('text') if hint.get('text') in texts else (texts[0] if texts else None))
        if ctx['dim'] and ctx['dim'] == ctx['text']:
            ctx['dim'] = None
        # Filters: a category value named in the question ("equity", "Mumbai").
        filters = []
        q = ' ' + norm(p['question']) + ' '
        used = {v.lower() for v in values}
        for c in t.categories:
            if c == dim and values:
                continue
            for v in df[c].dropna().astype(str).unique()[:300]:
                nv = norm(v)
                if len(nv) >= 3 and f' {nv} ' in q and nv not in used and nv not in ('yes', 'no', 'other', 'others', 'all', 'total'):
                    if not (measure and nv in norm(measure)) and nv not in norm(human(c)):
                        filters.append((c, v))
                        break
        ctx['filters'] = filters[:3]
        return ctx, o

    # ---- special steps ----------------------------------------------------------
    def _forecast(self, t, ctx, o, base):
        if ctx.get('horizon') and ctx.get('date'):
            pass
        fc = timeseries.forecast(t, ctx, o)
        if not fc:
            return
        fam = base.source.get('family') or self._family_of(base)
        key = learn.model_key(fam, ctx.get('measure'), ctx.get('date'))
        label = f"{human(ctx.get('measure')) if ctx.get('measure') else 'Rows'} per {fc['unit']} — {base.name}"
        prev = self.store.latest_model(key)
        learn.check_last_forecast(prev, fc['series'], o, t, ctx.get('measure'))
        v, _ = learn.remember_forecast(self.store, key, label, fc, base.source.get('versions') or [base.source.get('versionId') or base.source.get('name')])
        o.calc(f'Model kept as “{label}”, version {v}; it is checked against actuals when newer data arrives.')

    def _family_of(self, t):
        if t.source.get('kind') == 'upload' and t.source.get('datasetId'):
            ds = self.store.dataset(t.source['datasetId'])
            if ds:
                return ds['family']
        return 'boss:' + norm(t.source.get('key') or t.name)

    def _history(self, t, ctx, o):
        did = t.source.get('datasetId')
        if not did:
            return
        vs = [v for v in self.store.versions(did) if not v['excluded']]
        o.heading(TITLES['history'])
        if len(vs) >= 2:
            learn.compare_versions(self.store, vs[0]['id'], vs[1]['id'], o)
        ds = self.store.dataset(did)
        fam = self.store.family_versions(ds['family'])
        if len(fam) < 2:
            o.cannot('This is the only upload of this data so far, so there is no history to compare with. '
                     'Upload later versions under the same name (or with the same columns) and RIA will compare them.')
            return
        hist, types, used, date = learn.family_history(self.store, ds['family'])
        o.insight('learning', f'{len(fam)} upload(s) of this data are on record ({len(used)} used for history after excluding marked versions).')
        if hist is not None and date and ctx.get('measure'):
            m = norm(ctx['measure'])
            if m in hist.columns:
                ht = Table(t.name + ' (history)', hist, types, t.source)
                hctx = dict(ctx, measure=m, date=date, dim=None, full_df=hist, range=None)
                timeseries.trend(ht, hctx, o)

    def _external(self, p, t, ctx, ext, o, res):
        o.heading(TITLES['external'])
        if not ext:
            if not self.sources.all():
                o.cannot('No external data source has been approved yet. An administrator can add one in RIA › Sources '
                         '(for example AMFI’s daily NAV file); until then only internal data can be analysed.')
            else:
                o.cannot('The approved external sources have not been fetched yet. Refresh one in RIA › Sources.')
            return
        e = max(ext, key=lambda x: sum(1 for w in p['words'] if w in norm(x.name)) * 10 + len(x.df) / 1e6)
        res['sources'].append(self._src(e, len(e.df)))
        o.say(f"External data: {e.name}, retrieved {e.source.get('retrievedAt', '')[:16].replace('T', ' ')} UTC from {e.source.get('url')}. "
              "Its figures are shown as the source published them; comparisons below are RIA's calculation.")
        em = match_column(p['terms'], e.numeric, cutoff=0.86) or (e.numeric[0] if e.numeric else None)
        ed = e.dates[0] if e.dates else None
        im, idate = ctx.get('measure'), ctx.get('date')
        if ed and idate and em and e.df[ed].nunique() > 2:
            from .analyses.base import aggregate, pick_freq, period_label
            freq, unit = pick_freq(pd.concat([t.df[idate].dropna(), e.df[ed].dropna()]))
            a = timeseries.aggregate(t.df, idate, im, freq)
            b = timeseries.aggregate(e.df, ed, em, freq, 'mean')
            idx = a.index.intersection(b.index)
            if len(idx) >= 2:
                a, b = a.reindex(idx), b.reindex(idx)
                ia = (a / a.iloc[0] * 100) if a.iloc[0] else a * 0
                ib = (b / b.iloc[0] * 100) if b.iloc[0] else b * 0
                o.chart('line', f'Indexed to 100 at {period_label(idx[0], unit)}', [period_label(i, unit) for i in idx],
                        [{'name': f'Internal: {human(im) if im else "rows"}', 'data': ia.round(1).tolist()},
                         {'name': f'External: {human(em)} ({e.name})', 'data': ib.round(1).tolist()}])
                ga, gb = (ia.iloc[-1] - 100), (ib.iloc[-1] - 100)
                o.kpis([{'label': 'Internal change', 'value': f'{ga:+.1f}%', 'delta': ga},
                        {'label': 'External change', 'value': f'{gb:+.1f}%', 'delta': gb},
                        {'label': 'Difference', 'value': f'{ga - gb:+.1f} pts', 'delta': ga - gb}])
                o.say(f'Over the {len(idx)} {unit}s both cover, internal {human(im) if im else "activity"} changed {ga:+.1f}% '
                      f'against {gb:+.1f}% for {human(em)} in {e.name}.')
                o.calc('Both series indexed to 100 at the first period they share; internal = sum per period, external = average per period.')
                return
        # No shared timeline: line them up on a shared grouping (scheme, category, fund house…)
        for c in t.categories + t.cols('id', 'text'):
            ec = match_column([c], e.categories + e.cols('id', 'text'), cutoff=0.85)
            if not ec:
                continue
            ka = set(t.df[c].dropna().astype(str).str.lower())
            kb = set(e.df[ec].dropna().astype(str).str.lower())
            common = ka & kb
            if len(common) >= 2:
                from .analyses.base import agg_by
                ga = agg_by(t.df.assign(_k=t.df[c].astype(str).str.lower()), '_k', im)
                gb = agg_by(e.df.assign(_k=e.df[ec].astype(str).str.lower()), '_k', em, 'mean')
                m = pd.merge(ga[['key', 'value']], gb[['key', 'value']], on='key', suffixes=('_i', '_e'))
                m = m.sort_values('value_i', ascending=False).head(25)
                o.table(f'Matched on {human(c)}', [human(c), f'Internal {human(im) if im else "rows"}', f'External {human(em)} (avg)'],
                        [[r['key'], fmt_num(r['value_i']), fmt_num(r['value_e'])] for _, r in m.iterrows()])
                o.say(f'{len(common)} {human(c)} value(s) appear in both; side by side below.')
                return
        o.kpis([{'label': f'Internal: {t.name}', 'value': fmt_num(len(t.df)) + ' rows'},
                {'label': f'External: {e.name}', 'value': fmt_num(len(e.df)) + ' rows'}])
        o.cannot('The internal and external data share no date range or matching column, so they cannot be compared directly. '
                 'Both are summarised separately.')
        descriptive.describe(e, {'measure': em, 'date': ed, 'dim': e.categories[0] if e.categories else None}, o)

    def _document(self, p, docs, res, o=None):
        o = o or Out()
        for ds, v, text, src in docs:
            res['sources'].append(dict(src, rows=None, words=len(text.split())))
            o.heading(f"{TITLES['document']}: {ds['name']}")
            rows = ingest.text_rows(text)
            words = re.findall(r'[A-Za-z][A-Za-z\'-]{2,}', text)
            o.kpis([{'label': 'Words', 'value': fmt_num(len(words))}, {'label': 'Lines / sentences', 'value': fmt_num(len(rows))},
                    {'label': 'Figures mentioned', 'value': fmt_num(len(re.findall(r'(?:₹|rs\.?|inr)\s?[\d,.]+|\d+(?:\.\d+)?\s?%', text, re.I)))}])
            stop = sentiment.STOP | {'the', 'and', 'for', 'with', 'that', 'this', 'from', 'are', 'was', 'were', 'has', 'have', 'will', 'shall', 'which'}
            freq = pd.Series([w.lower() for w in words if w.lower() not in stop]).value_counts()
            if len(freq):
                top = freq.head(15)
                o.chart('bar', 'Most frequent terms', top.index.tolist(), [{'name': 'Mentions', 'data': top.values.tolist()}], note='horizontal')
                # Key sentences, quoted exactly: the ones richest in the document's main terms.
                weights = (freq / freq.max()).to_dict()
                sents = [s.strip() for s in re.split(r'(?<=[.!?])\s+|\n+', text) if 40 <= len(s.strip()) <= 400]
                scored = sorted(((sum(weights.get(w.lower(), 0) for w in re.findall(r'[A-Za-z]{3,}', s)) / (len(s.split()) ** 0.5), i, s)
                                 for i, s in enumerate(sents)), reverse=True)[:6]
                if scored:
                    o.table('Key sentences (quoted from the document)', ['#', 'Sentence'], [[i + 1, s] for i, (_, _, s) in enumerate(sorted(scored, key=lambda x: x[1]))])
            figs = re.findall(r'[^.\n]{0,80}(?:₹|rs\.?\s?|inr\s?)[\d,.]+\s?(?:cr|crore|lakh|l)?[^.\n]{0,60}|[^.\n]{0,80}\d+(?:\.\d+)?\s?%[^.\n]{0,60}', text, re.I)
            if figs:
                o.table('Figures stated in the document', ['Context (verbatim)'], [[f.strip()] for f in figs[:15]])
            if len(rows) >= 2 and ('sentiment' in p['intents'] or 'describe' in p['intents']):
                sentiment.sentiment(Table(ds['name'], pd.DataFrame({'Text': rows}), {'Text': 'text'}, src), {'text': 'Text'}, o,
                                    texts=pd.Series(rows))
            o.say(f"{ds['name']}: {fmt_num(len(words))} words read. Key sentences and figures are quoted exactly as written.")
        return o

    # ---- the result -----------------------------------------------------------------
    def _finish(self, res, o, owner, t0):
        # Within each section the KPI tiles lead, then charts and tables.
        ordered, section = [], []
        for b in o.blocks + [{'type': 'heading', '_end': True}]:
            if b['type'] == 'heading':
                ordered += [x for x in section if x['type'] == 'heading'] + [x for x in section if x['type'] == 'kpis'] \
                    + [x for x in section if x['type'] not in ('heading', 'kpis')]
                section = [] if b.get('_end') else [b]
            else:
                section.append(b)
        o.blocks = ordered
        res['blocks'] += o.blocks
        res['insights'] += o.insights
        res['calculations'] += o.calcs
        res['warnings'] += o.warnings
        res['insufficient'] += o.insufficient
        ans = ' '.join(o.answer).strip()
        if not ans and o.insufficient:
            ans = 'This cannot be answered from the data available: ' + o.insufficient[0]
        res['answer'] = ans
        seen = set()
        for i in res['insights']:
            r = i.get('action')
            if r and r not in seen:
                seen.add(r)
                res['recommendations'].append(r)
        res['recommendations'] = res['recommendations'][:6]
        res['ms'] = int((time.time() - t0) * 1000)
        res = jsonable(res)
        self.store.save_run(owner, res['question'], res)
        return res

    # ---- models -----------------------------------------------------------------------
    def retrain(self, key):
        """Refit a kept model on the longest history now available (uploads only)."""
        fam, measure, date = key.split(':', 2)
        hist, types, used, dcol = learn.family_history(self.store, fam)
        if hist is None:
            return {'ok': False, 'message': 'The data this model was trained on is no longer available.'}
        if measure != 'rows' and measure not in hist.columns or not dcol:
            return {'ok': False, 'message': 'The columns this model used are not in the current data.'}
        t = Table('history', hist, types, {'kind': 'upload', 'family': fam, 'versions': used})
        o = Out()
        ctx = {'measure': None if measure == 'rows' else measure, 'date': date if date in hist.columns else dcol}
        prev = self.store.latest_model(key)
        fc = timeseries.forecast(t, ctx, o)
        if not fc:
            return {'ok': False, 'message': ' '.join(o.insufficient) or 'Not enough history to retrain.'}
        v, _ = learn.remember_forecast(self.store, key, prev['label'] if prev else key, fc, used)
        return jsonable({'ok': True, 'version': v, 'method': fc['fit']['label'], 'mae': fc['fit']['mae'], 'mape': fc['fit']['mape'],
                         'previous': {'version': prev['version'], 'method': prev['method'], 'mae': prev['metrics'].get('mae')} if prev else None,
                         'periods': len(fc['series']), 'versions': used})

    def html(self, rid, firm='BOSS'):
        r = self.store.run(rid)
        return report.html_report(r, firm) if r else None

    def csv(self, rid, block=None):
        r = self.store.run(rid)
        return report.csv_report(r, block) if r else None
