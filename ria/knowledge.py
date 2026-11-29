"""Turning an uploaded knowledge document (an SOP, a policy, a manual) into text.

Everything RIA's analysis reads (PDF, Word, Excel, CSV, text, Markdown,
JSON) plus PowerPoint, HTML, RTF, OpenDocument, e-mail and XML. Tables come
out as one line per row ("Column: value | Column: value") so a rate card or
a checklist in a spreadsheet can still be found and quoted. Scanned images
and image-only PDFs have no text to read; that is said plainly rather than
guessed at (OCR runs only if Tesseract happens to be installed).
"""
import email
import html
import io
import re
import zipfile
from email import policy as email_policy

from . import ingest

MAX_CHARS = 2_000_000
IMAGE_EXT = ('.png', '.jpg', '.jpeg', '.gif', '.bmp', '.tif', '.tiff', '.webp')
LEGACY = {'.doc': 'Word 97-2003 (.doc)', '.ppt': 'PowerPoint 97-2003 (.ppt)'}


def _ext(name):
    n = (name or '').lower()
    m = re.search(r'\.[a-z0-9]+$', n)
    return m.group(0) if m else ''


def _tables_text(tables):
    out = []
    for title, df in tables:
        cols = [str(c) for c in df.columns]
        out.append(f'## {title}')
        for _, row in df.head(5000).iterrows():
            cells = [f'{c}: {str(v).strip()}' for c, v in zip(cols, row.tolist()) if str(v).strip() not in ('', 'nan', 'None')]
            if cells:
                out.append(' | '.join(cells))
    return '\n'.join(out)


def _xml_text(xml, para_tags):
    xml = re.sub(r'</(?:' + '|'.join(para_tags) + r')>', '\n', xml)
    xml = re.sub(r'<(?:a:br|w:br|text:line-break)[^>]*/?>', '\n', xml)
    xml = re.sub(r'<[^>]+>', '', xml)
    return html.unescape(xml)


def _pptx(data):
    z = zipfile.ZipFile(io.BytesIO(data))
    names = sorted((n for n in z.namelist() if re.match(r'ppt/slides/slide\d+\.xml$', n)),
                   key=lambda n: int(re.search(r'(\d+)', n.rsplit('/', 1)[1]).group(1)))
    parts = []
    for i, n in enumerate(names, 1):
        t = _xml_text(z.read(n).decode('utf-8', 'replace'), ['a:p']).strip()
        notes = f'ppt/notesSlides/notesSlide{i}.xml'
        if notes in z.namelist():
            nt = _xml_text(z.read(notes).decode('utf-8', 'replace'), ['a:p']).strip()
            if nt:
                t += '\nSpeaker notes: ' + nt
        if t:
            parts.append(f'## Slide {i}\n{t}')
    return '\n\n'.join(parts), [f'{len(names)} slide(s).']


def _odf(data):
    z = zipfile.ZipFile(io.BytesIO(data))
    return _xml_text(z.read('content.xml').decode('utf-8', 'replace'), ['text:p', 'text:h', 'table:table-row']), []


def _html(text):
    text = re.sub(r'(?is)<(script|style|head)[^>]*>.*?</\1>', ' ', text)
    text = re.sub(r'(?i)<br\s*/?>|</(p|div|li|tr|h[1-6]|table|section)>', '\n', text)
    text = re.sub(r'(?i)<li[^>]*>', '- ', text)
    text = re.sub(r'<[^>]+>', '', text)
    return html.unescape(text)


def _rtf(text):
    text = re.sub(r'\\par[d]?', '\n', text)
    text = re.sub(r"\\'([0-9a-f]{2})", lambda m: bytes.fromhex(m.group(1)).decode('cp1252', 'replace'), text)
    text = re.sub(r'\\[a-z]+-?\d* ?', '', text)
    text = re.sub(r'[{}]', '', text)
    return text


def _eml(data):
    msg = email.message_from_bytes(data, policy=email_policy.default)
    head = '\n'.join(f'{k}: {msg[k]}' for k in ('Subject', 'Date') if msg[k])
    body = msg.get_body(preferencelist=('plain', 'html'))
    text = body.get_content() if body else ''
    if body and body.get_content_type() == 'text/html':
        text = _html(text)
    return head + '\n\n' + text


def _image(data):
    try:
        import pytesseract          # optional: only if the server has Tesseract
        from PIL import Image
    except Exception:
        raise ingest.IngestError('This is an image (a scan or a photo). There is no text in it to read, and OCR is not '
                                 'installed on this server. Upload the document as PDF, Word or text, or type the SOP in.')
    return pytesseract.image_to_string(Image.open(io.BytesIO(data)))


def tidy(text):
    text = text.replace('\r\n', '\n').replace('\r', '\n').replace('\xa0', ' ')
    text = re.sub(r'[ \t]+', ' ', text)
    text = re.sub(r'\n[ \t]+', '\n', text)
    text = re.sub(r'\n{3,}', '\n\n', text)
    return text.strip()[:MAX_CHARS]


def extract(data, name, mime=''):
    """-> {'kind', 'text', 'notes', 'chars'} or raises ingest.IngestError."""
    if not data:
        raise ingest.IngestError('The file is empty.')
    if len(data) > ingest.MAX_BYTES:
        raise ingest.IngestError('The file is larger than 100 MB.')
    ext, notes, kind = _ext(name), [], ''
    if ext in LEGACY:
        raise ingest.IngestError(f'{LEGACY[ext]} files cannot be read. Open it and save it as .docx / .pptx or PDF, then upload that.')
    try:
        if ext == '.pptx' or 'presentationml' in (mime or ''):
            kind = 'powerpoint'
            text, notes = _pptx(data)
        elif ext in ('.odt', '.ods', '.odp'):
            kind = 'opendocument'
            text, notes = _odf(data)
        elif ext in ('.html', '.htm') or (mime or '').startswith('text/html'):
            kind = 'html'
            text = _html(ingest.decode(data))
        elif ext == '.rtf':
            kind = 'rtf'
            text = _rtf(ingest.decode(data))
        elif ext == '.eml':
            kind = 'email'
            text = _eml(data)
        elif ext == '.xml':
            kind = 'xml'
            text = _xml_text(ingest.decode(data), ['[A-Za-z:_]+'])
        elif ext in IMAGE_EXT or (mime or '').startswith('image/'):
            kind = 'image'
            text = _image(data)
        elif ingest.kind_of(name, mime):
            got = ingest.read_upload(data, name, mime)
            kind = got['kind']
            text = (got.get('text') or '').strip()
            if got.get('tables') and kind not in ('pdf',):
                tt = _tables_text(got['tables'])
                text = (text + '\n\n' + tt).strip() if text else tt
            notes = list(got.get('notes') or [])
        else:
            # Unknown extension: if it decodes as text, it is text.
            raw = ingest.decode(data)
            if sum(ch.isprintable() or ch in '\n\t' for ch in raw[:4000]) < 0.9 * min(len(raw), 4000):
                raise ingest.IngestError('This file type cannot be read. Upload PDF, Word, Excel, PowerPoint, CSV, text, HTML or RTF.')
            kind, text = 'text', raw
    except zipfile.BadZipFile:
        raise ingest.IngestError('The file is damaged or is not really a ' + (ext or 'document') + ' file.')
    text = tidy(text or '')
    if len(text) < 20:
        if kind == 'pdf':
            raise ingest.IngestError('This PDF has no text layer (it is a scan). Upload a text PDF or the Word file, or type the SOP in.')
        raise ingest.IngestError('Nothing readable was found in the file.')
    return {'kind': kind, 'text': text, 'notes': notes, 'chars': len(text)}
