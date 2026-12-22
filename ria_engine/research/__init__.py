"""RIA AI's research pipeline: stocks and funds, answered from fetched data only.

    router.py    what is asked (deep-dive, comparison, screener) and about what (stocks, funds)
    data.py      the firm's Trendlyne sheet and quartile sheet, indexed; quotes as Node fetched them; the scores
    answers.py   the written answers, each figure with "As of … · Source: …"
    cache.py     a time-limited cache in the engine's own SQLite file (quotes kept for resilience)
    text.py      English / Hindi / Hinglish wording, money and percentages, compliant words

Entry point: answer(req, store) in router.py (POST /research).
"""
