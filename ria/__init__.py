"""RIA AI — the analysis engine behind BOSS's RIA AI Analytics.

A Python service the Node server (ria-bridge.js) starts on 127.0.0.1 and
talks to with a private token. It reads uploaded files, profiles and cleans
them, keeps versions and history, and answers natural-language questions by
running real computations (pandas / numpy / scikit-learn) over the data it
is given — the user's uploads, the BOSS records the signed-in person may
see, and external sources an admin allowed. Every figure in an answer is
computed from that data; nothing is made up, and when the data cannot
answer a question the result says so.
"""
__version__ = '1.0.0'
