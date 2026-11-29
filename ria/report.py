"""Downloadable reports: a self-contained HTML page (charts drawn as SVG, so
it opens anywhere and prints to PDF from the browser) and CSV of the tables."""
import csv
import html
import io
import math

PALETTE = ['#2563eb', '#f59e0b', '#10b981', '#ef4444', '#8b5cf6', '#06b6d4', '#ec4899', '#84cc16']


def esc(v):
    return html.escape('' if v is None else str(v))


def _fmt(v):
    if v is None:
        return ''
    try:
        f = float(v)
    except (TypeError, ValueError):
        return str(v)
    a = abs(f)
    if a >= 1e7:
        return f'{f / 1e7:.2f} Cr'
    if a >= 1e5:
        return f'{f / 1e5:.2f} L'
    if a >= 1000:
        return f'{f:,.0f}'
    return f'{f:.2f}'.rstrip('0').rstrip('.')


def svg_chart(c, w=760, h=300):
    kind = c.get('kind')
    series = c.get('series') or []
    x = c.get('x') or []
    if kind == 'donut':
        vals = [max(0, v or 0) for v in (series[0]['data'] if series else [])]
        tot = sum(vals) or 1
        cx, cy, r, r2 = 150, h / 2, 110, 66
        parts, a0 = [], -math.pi / 2
        for i, v in enumerate(vals):
            a1 = a0 + 2 * math.pi * v / tot
            if v:
                large = 1 if a1 - a0 > math.pi else 0
                if v == tot:
                    a1 -= 1e-4
                p = (f'M{cx + r * math.cos(a0):.1f},{cy + r * math.sin(a0):.1f} A{r},{r} 0 {large} 1 {cx + r * math.cos(a1):.1f},{cy + r * math.sin(a1):.1f} '
                     f'L{cx + r2 * math.cos(a1):.1f},{cy + r2 * math.sin(a1):.1f} A{r2},{r2} 0 {large} 0 {cx + r2 * math.cos(a0):.1f},{cy + r2 * math.sin(a0):.1f} Z')
                parts.append(f'<path d="{p}" fill="{PALETTE[i % 8]}"/>')
            a0 = a1
        legend = ''.join(f'<rect x="300" y="{30 + i * 24}" width="12" height="12" fill="{PALETTE[i % 8]}"/>'
                         f'<text x="320" y="{41 + i * 24}">{esc(x[i] if i < len(x) else "")} — {_fmt(v)} ({v / tot * 100:.0f}%)</text>'
                         for i, v in enumerate(vals[:10]))
        return f'<svg viewBox="0 0 {w} {h}" class="ch">{"".join(parts)}{legend}</svg>'
    if kind == 'scatter':
        pts = (series[0].get('points') if series else None) or []
        if not pts:
            return ''
        xs, ys = [p[0] for p in pts], [p[1] for p in pts]
        x0, x1, y0, y1 = min(xs), max(xs), min(ys), max(ys)
        sx = lambda v: 60 + (v - x0) / ((x1 - x0) or 1) * (w - 80)
        sy = lambda v: h - 30 - (v - y0) / ((y1 - y0) or 1) * (h - 50)
        dots = ''.join(f'<circle cx="{sx(a):.1f}" cy="{sy(b):.1f}" r="3" fill="{PALETTE[0]}" fill-opacity=".6"/>' for a, b in pts)
        return (f'<svg viewBox="0 0 {w} {h}" class="ch"><line x1="60" y1="{h - 30}" x2="{w - 20}" y2="{h - 30}" stroke="#999"/>'
                f'<line x1="60" y1="20" x2="60" y2="{h - 30}" stroke="#999"/>{dots}'
                f'<text x="{w / 2}" y="{h - 6}" text-anchor="middle">{esc(c.get("xLabel"))}</text>'
                f'<text x="14" y="{h / 2}" transform="rotate(-90 14 {h / 2})" text-anchor="middle">{esc(c.get("yLabel"))}</text></svg>')
    vals = [v for s in series for v in (s.get('data') or []) if v is not None]
    if not vals or not x:
        return ''
    lo, hi = min(0, min(vals)), max(0, max(vals))
    if hi == lo:
        hi = lo + 1
    L, R, T, B = 70, 20, 20, 60
    pw, ph = w - L - R, h - T - B
    sy = lambda v: T + (hi - v) / (hi - lo) * ph
    grid = ''
    for i in range(5):
        v = lo + (hi - lo) * i / 4
        grid += f'<line x1="{L}" x2="{w - R}" y1="{sy(v):.1f}" y2="{sy(v):.1f}" stroke="#e5e7eb"/><text x="{L - 6}" y="{sy(v) + 4:.1f}" text-anchor="end">{_fmt(v)}</text>'
    n = len(x)
    step = max(1, math.ceil(n / 12))
    body = ''
    if kind == 'bar':
        k = max(1, len(series))
        bw = pw / n
        for si, s in enumerate(series):
            for i, v in enumerate(s.get('data') or []):
                if v is None:
                    continue
                x0 = L + i * bw + bw * 0.1 + si * (bw * 0.8 / k)
                y = sy(max(v, 0))
                body += f'<rect x="{x0:.1f}" y="{y:.1f}" width="{bw * 0.8 / k:.1f}" height="{abs(sy(v) - sy(0)):.1f}" fill="{PALETTE[si % 8]}"/>'
        labels = ''.join(f'<text x="{L + (i + 0.5) * bw:.1f}" y="{h - B + 14}" text-anchor="end" transform="rotate(-30 {L + (i + 0.5) * bw:.1f} {h - B + 14})">{esc(str(lab)[:18])}</text>'
                         for i, lab in enumerate(x) if i % step == 0)
    else:
        sx = lambda i: L + (i / max(1, n - 1)) * pw
        for si, s in enumerate(series):
            d, pen = '', False
            for i, v in enumerate(s.get('data') or []):
                if v is None:
                    pen = False
                    continue
                d += ('L' if pen else 'M') + f'{sx(i):.1f},{sy(v):.1f} '
                pen = True
            if s.get('points'):
                body += ''.join(f'<circle cx="{sx(i):.1f}" cy="{sy(v):.1f}" r="5" fill="#ef4444"/>' for i, v in enumerate(s['data']) if v is not None)
            elif d:
                dash = ' stroke-dasharray="6 4"' if s.get('dashed') or s.get('band') else ''
                op = ' stroke-opacity=".45"' if s.get('band') else ''
                body += f'<path d="{d}" fill="none" stroke="{PALETTE[si % 8]}" stroke-width="2"{dash}{op}/>'
        labels = ''.join(f'<text x="{sx(i):.1f}" y="{h - B + 14}" text-anchor="end" transform="rotate(-30 {sx(i):.1f} {h - B + 14})">{esc(str(lab)[:18])}</text>'
                         for i, lab in enumerate(x) if i % step == 0)
    legend = ''.join(f'<rect x="{L + i * 150}" y="{h - 14}" width="10" height="10" fill="{PALETTE[i % 8]}"/><text x="{L + i * 150 + 14}" y="{h - 5}">{esc(s.get("name", ""))[:20]}</text>'
                     for i, s in enumerate(series[:5])) if len(series) > 1 else ''
    return f'<svg viewBox="0 0 {w} {h}" class="ch">{grid}{body}{labels}{legend}</svg>'


def html_report(res, firm='BOSS'):
    p = []
    p.append(f'<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">'
             f'<title>RIA report — {esc(res.get("question"))[:80]}</title><style>'
             'body{font:14px/1.5 system-ui,-apple-system,Segoe UI,Roboto,sans-serif;color:#111827;max-width:900px;margin:24px auto;padding:0 16px}'
             'h1{font-size:22px;margin:0 0 4px}h2{font-size:16px;margin:28px 0 8px;border-bottom:1px solid #e5e7eb;padding-bottom:4px}'
             '.meta{color:#6b7280;font-size:12px}.ans{background:#eff6ff;border-left:4px solid #2563eb;padding:10px 14px;margin:16px 0}'
             '.kp{display:flex;flex-wrap:wrap;gap:10px}.k{border:1px solid #e5e7eb;border-radius:8px;padding:8px 12px;min-width:150px}'
             '.k b{display:block;font-size:18px}.k span{color:#6b7280;font-size:12px}table{border-collapse:collapse;width:100%;font-size:12.5px;margin:6px 0}'
             'th,td{border:1px solid #e5e7eb;padding:4px 8px;text-align:left}th{background:#f9fafb}svg.ch{width:100%;height:auto;font-size:11px;fill:#374151}'
             '.w{color:#92400e;background:#fffbeb;padding:6px 10px;border-radius:6px;margin:4px 0}.tag{display:inline-block;font-size:11px;padding:1px 6px;border-radius:4px;background:#f3f4f6;margin-right:6px}'
             '@media print{body{margin:0}h2{break-after:avoid}.k,table,svg{break-inside:avoid}}</style></head><body>')
    p.append(f'<h1>{esc(res.get("question"))}</h1><div class="meta">RIA analysis · {esc(firm)} · {esc((res.get("created") or "")[:16].replace("T", " "))} UTC · run {esc(res.get("id"))}</div>')
    if res.get('answer'):
        p.append(f'<div class="ans">{esc(res["answer"])}</div>')
    for b in res.get('blocks') or []:
        t = b.get('type')
        if t == 'heading':
            p.append(f'<h2>{esc(b.get("text"))}</h2>')
        elif t == 'kpis':
            if b.get('title'):
                p.append(f'<h2>{esc(b["title"])}</h2>')
            p.append('<div class="kp">' + ''.join(f'<div class="k"><span>{esc(i.get("label"))}</span><b>{esc(i.get("value"))}</b></div>' for i in b.get('items') or []) + '</div>')
        elif t == 'chart':
            c = b['chart']
            p.append(f'<h2>{esc(c.get("title"))}</h2>{svg_chart(c)}' + (f'<div class="meta">{esc(c.get("note"))}</div>' if c.get('note') and c.get('note') not in ('horizontal', 'stacked', 'sentiment') else ''))
        elif t == 'table':
            p.append(f'<h2>{esc(b.get("title"))}</h2><table><tr>' + ''.join(f'<th>{esc(c)}</th>' for c in b.get('columns') or []) + '</tr>'
                     + ''.join('<tr>' + ''.join(f'<td>{esc(v)}</td>' for v in r) + '</tr>' for r in (b.get('rows') or [])[:500]) + '</table>'
                     + (f'<div class="meta">{esc(b.get("note"))}</div>' if b.get('note') else ''))
    if res.get('insights'):
        p.append('<h2>Findings</h2><ul>' + ''.join(f'<li><span class="tag">{esc(i.get("kind"))}</span>{esc(i.get("text"))}</li>' for i in res['insights']) + '</ul>')
    if res.get('recommendations'):
        p.append('<h2>Suggested next steps</h2><div class="meta">Derived by rule from the findings above — review before acting.</div><ul>'
                 + ''.join(f'<li>{esc(r)}</li>' for r in res['recommendations']) + '</ul>')
    if res.get('warnings'):
        p.append('<h2>Limits of this analysis</h2>' + ''.join(f'<div class="w">{esc(w)}</div>' for w in res['warnings']))
    if res.get('calculations'):
        p.append('<h2>How the figures were calculated</h2><ul>' + ''.join(f'<li>{esc(c)}</li>' for c in res['calculations']) + '</ul>')
    if res.get('sources'):
        p.append('<h2>Data used</h2><table><tr><th>Source</th><th>Kind</th><th>Rows</th><th>Version / retrieved</th></tr>'
                 + ''.join(f'<tr><td>{esc(s.get("name"))}{(" — " + esc(s.get("url"))) if s.get("url") else ""}</td><td>{esc(s.get("kindLabel") or s.get("kind"))}</td>'
                           f'<td>{esc(s.get("rows"))}</td><td>{esc(s.get("version") or "")} {esc((s.get("retrievedAt") or "")[:16].replace("T", " "))}</td></tr>' for s in res['sources'])
                 + '</table>')
    if res.get('interpretation'):
        p.append('<h2>AI interpretation</h2><div class="w">Written by an AI model from the computed results above; it is an interpretation, not source data.</div>'
                 f'<div style="white-space:pre-wrap">{esc(res["interpretation"])}</div>')
    p.append('<p class="meta">Every figure above was computed from the data listed under “Data used”. Nothing was estimated except where a forecast says so.</p></body></html>')
    return ''.join(p)


def csv_report(res, block=None):
    buf = io.StringIO()
    w = csv.writer(buf)
    tables = [b for b in res.get('blocks') or [] if b.get('type') == 'table']
    if block is not None:
        tables = tables[block:block + 1]
    for i, b in enumerate(tables):
        if i:
            w.writerow([])
        w.writerow([b.get('title') or 'Table'])
        w.writerow(b.get('columns') or [])
        for r in b.get('rows') or []:
            w.writerow(['' if v is None else v for v in r])
    if not tables:
        w.writerow(['question', res.get('question')])
        w.writerow(['answer', res.get('answer')])
    return '﻿' + buf.getvalue()


def advice_report(rec, settings, checks, firm='BOSS'):
    """The client-ready report of an approved recommendation: what was decided, why, the costs and
    risks, the assumptions, in what capacity it is given, and the approvals behind it."""
    p = rec.get('payload') or {}
    lines = [r for r in (p.get('recs') or []) + (p.get('moves') or []) if r.get('decision') != 'rejected']
    appr = next((l for l in reversed(rec.get('log') or []) if l.get('to_status') in ('Internally Approved', 'Modified')), None)
    out = [f'<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">'
           f'<title>Portfolio recommendation — {esc(rec.get("client_name"))}</title><style>'
           'body{font:14px/1.55 system-ui,-apple-system,Segoe UI,Roboto,sans-serif;color:#111827;max-width:920px;margin:24px auto;padding:0 16px}'
           'h1{font-size:22px;margin:0}h2{font-size:16px;margin:26px 0 8px;border-bottom:1px solid #e5e7eb;padding-bottom:4px}.meta{color:#6b7280;font-size:12.5px}'
           'table{border-collapse:collapse;width:100%;font-size:12.5px}th,td{border:1px solid #e5e7eb;padding:5px 8px;text-align:left;vertical-align:top}th{background:#f9fafb}'
           '.a{font-weight:800;font-size:11px;padding:2px 6px;border-radius:4px;background:#f3f4f6;white-space:nowrap}.box{background:#fffbeb;border:1px solid #fde68a;padding:10px 12px;border-radius:8px;font-size:12.5px}'
           '@media print{body{margin:0}tr,table{break-inside:avoid}}</style></head><body>']
    out.append(f'<h1>Portfolio recommendation — {esc(rec.get("client_name"))}{" (family)" if rec.get("scope") == "family" else ""}</h1>'
               f'<div class="meta">{esc(firm)} · prepared {esc((rec.get("created") or "")[:10])} by {esc(rec.get("created_by_name"))}'
               + (f' · approved {esc((appr.get("at") or "")[:10])} by {esc(appr.get("by_name"))}' if appr else '') + f' · status: {esc(rec.get("status"))} · ref {esc(rec.get("id"))}</div>')
    out.append(f'<p class="box"><b>Capacity.</b> {esc(settings.get("permission_label"))}. {esc(settings.get("permission_note"))}</p>')
    if p.get('answer'):
        out.append(f'<h2>Summary</h2><p>{esc(p["answer"])}</p>')
    out.append('<h2>Recommendations</h2><table><tr><th>Action</th><th>Investment</th><th>Owner</th><th>Amount</th><th>Why</th><th>Risk and suitability</th><th>Tax and charges</th><th>Review by</th></tr>')
    for r in lines:
        why = '; '.join(x.get('text', '') for x in (r.get('reasons') or [])[:3])
        if r.get('reviewer_note'):
            why += f' — Adviser: {r["reviewer_note"]}'
        alt = ''
        if r.get('action') == 'SWITCH' and r.get('alternatives'):
            alt = '<br><i>Into: ' + esc(r['alternatives'][0].get('name')) + '</i>'
        out.append(f'<tr><td><span class="a">{esc(r.get("action"))}</span></td><td>{esc(r.get("product"))}{alt}<br><span class="meta">{esc(r.get("category"))}</span></td>'
                   f'<td>{esc(r.get("owner_name") or "")}</td><td>{esc(_fmt(r.get("amount")) if r.get("amount") else "—")}</td><td>{esc(why)}</td>'
                   f'<td>{esc(r.get("risk_level") or "—")}<br><span class="meta">{esc((r.get("suitability") or {}).get("text") or "")}</span></td>'
                   f'<td class="meta">{esc((r.get("tax") or {}).get("text") or "—")}</td><td>{esc(r.get("review_date") or "—")}</td></tr>')
    out.append('</table>')
    if p.get('warnings'):
        out.append('<h2>Risks and limits</h2><ul>' + ''.join(f'<li>{esc(w)}</li>' for w in p['warnings']) + '</ul>')
    if p.get('calculations'):
        out.append('<h2>Assumptions and calculations</h2><ul>' + ''.join(f'<li>{esc(c)}</li>' for c in p['calculations']) + '</ul>')
    out.append('<h2>Compliance checks</h2><table><tr><th>Check</th><th>Result</th><th>Detail</th></tr>'
               + ''.join(f'<tr><td>{esc(c["check"])}</td><td>{"✓" if c["ok"] else "✗"}</td><td>{esc(c["detail"])}</td></tr>' for c in checks) + '</table>')
    if (p.get('compliance') or {}).get('override'):
        out.append(f'<p class="meta">Sent with an override by {esc(p["compliance"].get("by"))}: {esc(p["compliance"].get("note"))}</p>')
    if p.get('consents'):
        out.append('<h2>Client consent record</h2><table><tr><th>Step</th><th>How</th><th>Date</th><th>Reference</th><th>Recorded by</th></tr>'
                   + ''.join(f'<tr><td>{esc(c.get("step", "").replace("_", " "))}</td><td>{esc(c.get("mode"))}</td><td>{esc(c.get("date"))}</td><td>{esc(c.get("reference"))}</td><td>{esc(c.get("recorded_by"))}</td></tr>'
                             for c in p['consents']) + '</table>')
    out.append('<h2>Approval history</h2><table><tr><th>When</th><th>Who</th><th>Step</th><th>Note</th></tr>'
               + ''.join(f'<tr><td>{esc((l.get("at") or "")[:16].replace("T", " "))}</td><td>{esc(l.get("by_name"))}</td><td>{esc(l.get("action"))}</td><td>{esc(l.get("note") or "")}</td></tr>'
                         for l in rec.get('log') or []) + '</table>')
    out.append('<p class="meta">Mutual fund investments are subject to market risks; read all scheme-related documents carefully. Past performance does not guarantee future returns. '
               'Projections are arithmetic on the stated assumptions, not guaranteed outcomes. No transaction is made on the strength of this document without your explicit '
               'authorisation and the required checks.</p></body></html>')
    return ''.join(out)
