"""Wording for research answers: language, money, percentages, the compliant words."""
import re

from ..financial_plan import clean, rupees

GOVERNANCE = 'RIA AI provides analytical suggestions; human advisor & client approval is mandatory before executing any transaction.'
RESEARCH_SIGNALS = ['Accumulate', 'Watch', 'Avoid fresh exposure']
HOLDING_SIGNALS = ['Hold', 'Reduce', 'Switch', 'Review']
HINGLISH_STRONG = re.compile(r'\b(kaisa|kaisi|kaise|kesa|kesi|kese|hai|hain|hein|kaunse|konse|batao|bataiye|dikhao|karo|jinke|jinka|achha|accha|behtar|kamzor|mehenge|sasta|chahiye)\b', re.I)
HINGLISH_WEAK = re.compile(r'\b(kya|ka|ki|ke|mein|me|aur|ya|wala|wale|kaun)\b', re.I)
DEVANAGARI = re.compile(r'[ऀ-ॿ]')

L = {
    'en': {'price': 'Price & trend', 'fund': 'Business & fundamentals', 'peers': 'Valuation vs peers', 'tech': 'Technical setup', 'bull': 'Bull triggers',
           'risk': 'Key risks', 'scores': 'Trendlyne scores', 'client': 'Client impact', 'signal': 'Signal', 'cmp': 'Head-to-head', 'screen': 'Screener',
           'none': 'nothing matched', 'notin': 'not in the firm’s Trendlyne sheet', 'nofetch': 'Live price could not be fetched', 'today': 'today',
           'below_high': 'below the 52-week high', 'better': 'Better on'},
    'hi': {'price': 'Price aur trend', 'fund': 'Business aur fundamentals', 'peers': 'Peers ke muqable valuation', 'tech': 'Technical setup', 'bull': 'Positive triggers',
           'risk': 'Risks', 'scores': 'Trendlyne scores', 'client': 'Client par asar', 'signal': 'Signal', 'cmp': 'Aamne-saamne', 'screen': 'Screener',
           'none': 'kuch match nahi hua', 'notin': 'firm ki Trendlyne sheet mein nahi hai', 'nofetch': 'Live price fetch nahi ho saka', 'today': 'aaj',
           'below_high': '52-week high se neeche', 'better': 'Behtar'},
}


def lang_of(q):
    """'hi' for Hindi (Devanagari) or Hinglish, else 'en'. Tables and numbers stay the same either way."""
    s = str(q or '')
    if DEVANAGARI.search(s) or HINGLISH_STRONG.search(s) or len(HINGLISH_WEAK.findall(s)) >= 2:
        return 'hi'
    return 'en'


def pct(v, d=1, sign=False):
    if v is None:
        return '—'
    s = ('%.' + str(d) + 'f') % v
    if sign and v > 0:
        s = '+' + s
    return s.replace('-', '−') + '%'


def num(v, d=1):
    if v is None:
        return '—'
    s = ('%.' + str(d) + 'f') % v
    return s.rstrip('0').rstrip('.') if '.' in s else s


def money(v):
    return '—' if v is None else rupees(v)


def crore(v):
    """Market cap: the sheet gives ₹ crore."""
    if v is None:
        return '—'
    return '₹' + ('{:,.0f}'.format(v)) + ' Cr'


def tidy(text):
    return clean(text)
