"""Knowledge documents: every supported format gives its text; the rest are refused with a reason."""
import io
import unittest
import zipfile

import pandas as pd

from ria import ingest, knowledge


class Extract(unittest.TestCase):
    def test_word(self):
        from docx import Document
        d = Document(); d.add_heading('Nominee SOP', 1); d.add_paragraph('Collect form NM-42 signed by the investor.')
        b = io.BytesIO(); d.save(b)
        r = knowledge.extract(b.getvalue(), 'nominee.docx')
        self.assertEqual(r['kind'], 'docx')
        self.assertIn('NM-42', r['text'])

    def test_powerpoint_with_notes(self):
        z = io.BytesIO(); f = zipfile.ZipFile(z, 'w')
        f.writestr('ppt/slides/slide1.xml', '<p:sld><a:p><a:r><a:t>Mandate</a:t></a:r></a:p><a:p><a:t>Register NACH in 7 days</a:t></a:p></p:sld>')
        f.writestr('ppt/notesSlides/notesSlide1.xml', '<p:notes><a:p><a:t>Use code MX-910</a:t></a:p></p:notes>')
        f.close()
        r = knowledge.extract(z.getvalue(), 'deck.pptx')
        self.assertIn('Register NACH in 7 days', r['text'])
        self.assertIn('MX-910', r['text'])

    def test_spreadsheet_rows_become_lines(self):
        b = io.BytesIO(); pd.DataFrame({'Product': ['SIP', 'STP'], 'Minimum': [500, 1000]}).to_excel(b, index=False)
        r = knowledge.extract(b.getvalue(), 'rates.xlsx')
        self.assertIn('Product: SIP | Minimum: 500', r['text'])

    def test_html_rtf_eml_odt(self):
        self.assertEqual(knowledge.extract(b'<p>Use CVL &amp; KRA to check KYC status</p><script>x()</script>', 'a.html')['text'], 'Use CVL & KRA to check KYC status')
        self.assertIn('submit “proof”', knowledge.extract(rb"{\rtf1 Address: submit \'93proof\'94 at branch\par}", 'a.rtf')['text'])
        eml = b'Subject: SOP update\r\nContent-Type: text/plain\r\n\r\nNew TAT is five working days for transmission.'
        self.assertIn('five working days', knowledge.extract(eml, 'note.eml')['text'])
        z = io.BytesIO(); f = zipfile.ZipFile(z, 'w'); f.writestr('content.xml', '<office:document><text:p>Gift City form GC-31 is mandatory.</text:p></office:document>'); f.close()
        self.assertIn('GC-31', knowledge.extract(z.getvalue(), 'gift.odt')['text'])

    def test_unknown_extension_that_is_text(self):
        self.assertIn('plain words', knowledge.extract(b'These are plain words in a .cfg file, readable as text.', 'notes.cfg')['text'])

    def test_refusals(self):
        for data, name, why in [(b'abc', 'old.doc', 'save it as'), (b'\x89PNG\r\n', 'scan.png', 'image'), (b'', 'x.txt', 'empty'),
                                (bytes(range(256)) * 20, 'blob.bin', 'cannot be read'), (b'PK\x03\x04garbage', 'bad.pptx', 'damaged')]:
            with self.assertRaises(ingest.IngestError) as e:
                knowledge.extract(data, name)
            self.assertIn(why, str(e.exception), name)


if __name__ == '__main__':
    unittest.main()
