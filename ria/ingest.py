"""Reading an uploaded file into tables and text.

CSV / TSV, Excel (.xlsx, .xlsm, .xls), PDF, Word (.docx), plain text /
Markdown and JSON. Spreadsheets give tables (one per sheet, with the header
row found even when a title sits above it); PDFs and Word documents give
their text, plus any tables they hold; text gives text, or a table when it
is really delimited data. Everything stays as strings here: typing and
cleaning are profile.py's job, so a value is never silently mangled on the
way in.
"""
import csv
import io
import json
import re

import pandas as pd

MAX_BYTES = 100 * 1024 * 1024
TEXT_KINDS = ('pdf', 'docx', 'text')


class IngestError(ValueError):
    pass


def kind_of(name, mime=''):
    n = (name or '').lower()
    m = (mime or '').lower()
    if n.endswith(('.csv', '.tsv')) or 'csv' in m:
        return 'csv'
    if n.endswith(('.xlsx', '.xlsm')) or 'spreadsheetml' in m:
        return 'xlsx'
    if n.endswith('.xls') or m == 'application/vnd.ms-excel':
        return 'xls'
    if n.endswith('.pdf') or m == 'application/pdf':
        return 'pdf'
    if n.endswith('.docx') or 'wordprocessingml' in m:
        return 'docx'
    if n.endswith('.json') or m == 'application/json':
        return 'json'
    if n.endswith(('.txt', '.md', '.log', '.text')) or m.startswith('text/'):
        return 'text'
    return ''


def decode(data):
    for enc in ('utf-8-sig', 'cp1252', 'latin-1'):
        try:
            return data.decode(enc)
        except UnicodeDecodeError:
            continue
    return data.decode('utf-8', errors='replace')


def read_upload(data, name, mime=''):
    """-> {'kind', 'tables': [(title, DataFrame of str)], 'text': str, 'notes': [...]}"""
    if not data:
        raise IngestError('The file is empty.')
    if len(data) > MAX_BYTES:
        raise IngestError('The file is larger than 100 MB.')
    kind = kind_of(name, mime)
    if not kind:
        raise IngestError('This file type is not supported. Upload Excel, CSV, PDF, Word, text or JSON.')
    reader = {'csv': _csv, 'xlsx': _excel, 'xls': _excel, 'pdf': _pdf, 'docx': _docx, 'json': _json, 'text': _text}[kind]
    out = reader(data, kind)
    out['kind'] = 'excel' if kind in ('xlsx', 'xls') else kind
    out['tables'] = [(t, df) for t, df in out['tables'] if df is not None and not df.empty]
    if not out['tables'] and not (out.get('text') or '').strip():
        raise IngestError('Nothing readable was found in the file.')
    return out


# ---- delimited text -------------------------------------------------------
def _csv(data, kind):
    text = decode(data)
    return {'tables': [('Data', _delimited(text))], 'text': '', 'notes': []}


def _delimited(text):
    sample = text[:20000]
    try:
        sep = csv.Sniffer().sniff(sample, delimiters=',;\t|').delimiter
    except csv.Error:
        sep = '\t' if sample.count('\t') > sample.count(',') else ','
    rows = [r for r in csv.reader(io.StringIO(text), delimiter=sep) if any(c.strip() for c in r)]
    if not rows:
        return pd.DataFrame()
    width = max(len(r) for r in rows)
    raw = pd.DataFrame([r + [None] * (width - len(r)) for r in rows], dtype=object)
    raw = raw.replace({'': None}).dropna(axis=1, how='all')
    # A title line or two above the header is skipped, as in a spreadsheet.
    return _with_header(raw)


# ---- spreadsheets ---------------------------------------------------------
def _excel(data, kind):
    engine = 'xlrd' if kind == 'xls' else 'openpyxl'
    try:
        sheets = pd.read_excel(io.BytesIO(data), sheet_name=None, header=None, dtype=object, engine=engine)
    except Exception as e:  # a password-protected or broken workbook
        raise IngestError('The workbook could not be read (' + str(e)[:120] + '). If it is password protected, save it without a password first.')
    tables, notes = [], []
    for title, raw in sheets.items():
        raw = raw.dropna(how='all').dropna(axis=1, how='all')
        if raw.empty:
            continue
        df = _with_header(raw)
        if df is not None and not df.empty:
            tables.append((str(title), df))
    if len(sheets) > 1:
        notes.append(f'{len(tables)} of {len(sheets)} sheets hold data.')
    return {'tables': tables, 'text': '', 'notes': notes}


def _with_header(raw):
    """The header is the first of the opening rows that is mostly filled and
    mostly words — a report title or a blank band above it is skipped."""
    width = raw.shape[1]
    pick = 0
    for i in range(min(15, len(raw))):
        row = raw.iloc[i]
        filled = row.notna().sum()
        words = sum(1 for v in row if isinstance(v, str) and v.strip() and not re.fullmatch(r'[-\d.,₹%\s/]+', v))
        if filled >= max(2, 0.5 * width) and words >= 0.6 * filled:
            pick = i
            break
    header = [str(v).strip() if v is not None and str(v) != 'nan' else '' for v in raw.iloc[pick]]
    body = raw.iloc[pick + 1:]
    body.columns = _unique_names(header)
    body = body.map(lambda v: '' if v is None or (isinstance(v, float) and pd.isna(v)) else (v.isoformat() if hasattr(v, 'isoformat') else str(v)))
    return body.reset_index(drop=True)


def _unique_names(names):
    out, seen = [], {}
    for i, n in enumerate(names):
        n = re.sub(r'\s+', ' ', str(n or '').strip()) or f'Column {i + 1}'
        if n.lower() in seen:
            seen[n.lower()] += 1
            n = f'{n} ({seen[n.lower()]})'
        else:
            seen[n.lower()] = 1
        out.append(n)
    return out


def _header_fix(df):
    df.columns = _unique_names([('' if str(c).startswith('Unnamed') else c) for c in df.columns])
    return df


# ---- documents --------------------------------------------------------------
def _pdf(data, kind):
    from pypdf import PdfReader
    try:
        reader = PdfReader(io.BytesIO(data))
        if reader.is_encrypted:
            try:
                reader.decrypt('')
            except Exception:
                raise IngestError('The PDF is password protected.')
        pages = [(p.extract_text() or '') for p in reader.pages]
    except IngestError:
        raise
    except Exception as e:
        raise IngestError('The PDF could not be read (' + str(e)[:120] + ').')
    text = '\n\n'.join(pages).strip()
    notes = [f'{len(pages)} page(s) read.']
    if not text:
        notes.append('No text layer was found — a scanned PDF needs OCR before it can be analysed.')
    return {'tables': _tables_in_text(text), 'text': text, 'notes': notes}


def _docx(data, kind):
    import docx
    try:
        d = docx.Document(io.BytesIO(data))
    except Exception as e:
        raise IngestError('The Word document could not be read (' + str(e)[:120] + ').')
    text = '\n'.join(p.text for p in d.paragraphs if p.text.strip())
    tables = []
    for i, t in enumerate(d.tables):
        rows = [[c.text.strip() for c in r.cells] for r in t.rows]
        if len(rows) >= 2:
            df = pd.DataFrame(rows[1:], columns=_unique_names(rows[0]))
            tables.append((f'Table {i + 1}', df))
    return {'tables': tables, 'text': text, 'notes': [f'{len(d.paragraphs)} paragraph(s), {len(tables)} table(s).']}


def _text(data, kind):
    text = decode(data)
    lines = [l for l in text.splitlines() if l.strip()]
    # Delimited data saved as .txt is a table.
    if len(lines) >= 3:
        for sep in ('\t', ',', ';', '|'):
            counts = [l.count(sep) for l in lines[:50]]
            if min(counts) >= 1 and max(counts) == min(counts):
                return {'tables': [('Data', _delimited(text))], 'text': '', 'notes': ['Read as delimited data.']}
    return {'tables': _tables_in_text(text), 'text': text, 'notes': []}


def _json(data, kind):
    try:
        obj = json.loads(decode(data))
    except ValueError as e:
        raise IngestError('The JSON could not be read (' + str(e)[:120] + ').')
    if isinstance(obj, dict):
        lists = {k: v for k, v in obj.items() if isinstance(v, list) and v and isinstance(v[0], dict)}
        if lists:
            return {'tables': [(k, pd.json_normalize(v).astype(str)) for k, v in lists.items()], 'text': '', 'notes': []}
        if all(isinstance(v, list) for v in obj.values()):
            return {'tables': [('Data', pd.DataFrame(obj).astype(str))], 'text': '', 'notes': []}
        obj = [obj]
    if isinstance(obj, list) and obj and isinstance(obj[0], dict):
        return {'tables': [('Data', pd.json_normalize(obj).astype(str))], 'text': '', 'notes': []}
    if isinstance(obj, list) and obj and isinstance(obj[0], str):
        return {'tables': [], 'text': '\n'.join(obj), 'notes': []}
    raise IngestError('The JSON holds no list of records to analyse.')


def _tables_in_text(text):
    """Runs of three or more lines that split into the same number (3+) of
    columns on two-or-more spaces or tabs — the shape a report's table keeps
    when its PDF is turned into text."""
    tables, run = [], []

    def flush():
        if len(run) >= 3:
            cols = _unique_names(run[0])
            tables.append((f'Table {len(tables) + 1}', pd.DataFrame(run[1:], columns=cols)))
        run.clear()

    for line in (text or '').splitlines():
        parts = [p.strip() for p in re.split(r'\t+|\s{2,}', line.strip()) if p.strip()]
        if len(parts) >= 3 and (not run or len(parts) == len(run[0])):
            run.append(parts)
        else:
            flush()
            if len(parts) >= 3:
                run.append(parts)
    flush()
    return tables


def text_rows(text):
    """Text split into the units sentiment is read on: non-empty lines, or
    sentences when the text is one long paragraph."""
    lines = [l.strip() for l in (text or '').splitlines() if len(l.strip()) > 2]
    if len(lines) <= 2 and text and len(text) > 400:
        lines = [s.strip() for s in re.split(r'(?<=[.!?])\s+', text) if len(s.strip()) > 2]
    return lines
