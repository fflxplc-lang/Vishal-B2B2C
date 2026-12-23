# NSE Market Data through NSE's MCP servers (23-12-2026)

NSE runs two public MCP servers. They need no key.

| Server | Address | Serves |
|---|---|---|
| Near real-time | `https://mcp.nseindia.in/cmmkt/mcp` | Live index values (every minute in market hours), stock quotes, gainers / losers, market wrap, open / closing bell (18 tools) |
| Historical | `https://mcp.nseindia.in/bhavcopy/cm/mcp` | Official bhavcopy history for ~5000 stocks: OHLCV, 52-week high / low, moving averages, volume and volatility, stock vs index, index history, valuation (P/E, P/B), breadth, corporate actions (24 tools) |

BOSS never calls `force_gc`, the historical server's own housekeeping tool.

## Setting it up

Go to Setup › Integrations & API › Connections › Market Data › **NSE Market Data (MCP)**, then:

1. Both addresses are already filled in.
2. Tick **Enable this channel** and press **Save**.
3. Press **Test Connection**. It should report "Near real-time (cash market): 18 tools · Historical (bhavcopy): 24 tools".
4. Optionally, use **Try a question** to ask something and see the answer.

The BOSS server must be able to reach `mcp.nseindia.in` over HTTPS.

## What uses it

- **BOSS AI.** Start a question with `@nse` to send it to NSE. Some market questions go there without `@nse`, as long as the connector is on:
  - 52-week highs and lows
  - top gainers or losers, and market movers
  - volume spikes, and most active stocks
  - market breadth, and India VIX
  - index valuation
  - a stock's history over months or years
  - "fallen more than 20%", "within 5% of"

  These questions keep their usual route instead:
  - when a client is picked
  - when files are attached
  - when a routing rule applies
  - when a guided step is waiting
  - when the question is about the firm's own process

  If NSE cannot answer an unaddressed question, the other routes answer as before.
- **Market Snapshot.** Nifty 50 comes from NSE live. Sensex (a BSE index) and gold, silver and crude (MCX) stay on the feeds they had.
- **Markets board.** Nifty 50, Nifty Bank, Nifty IT and India VIX take their price and day's change from NSE live. The intraday line stays the built-in feed's. Each card says "NSE (live)".

When the connector is off, or NSE does not answer, everything reads from its previous source.

## How a question is answered

Any connected model can answer: Claude, Gemini, an OpenAI-compatible model or BOSS AI. None of them has to speak MCP.

1. The BOSS server reads both tool lists (kept for an hour).
2. The model gets the question and the tool list.
3. The model replies with a JSON `{"call": …}`. The BOSS server calls that NSE tool and hands the result back to the model. Any argument NSE requires but the model left out is sent as its default.
4. Steps 3 and 4 repeat for up to 5 calls, until the model replies `{"answer": …}`.
5. The answer names the tools it read.

Only the question, the last few turns of the conversation and NSE's public figures go to the model. Client records are never sent.

Each person may ask 30 questions per 10 minutes. NSE's own terms: for education and research only, not investment advice.

## Where things are

| Piece | File |
|---|---|
| MCP client, question route, live index values | `nse-mcp.js` (installed in `server.js`) |
| Snapshot and board hook | `server.js` › `marketSnapshot`, `marketBoard` |
| Setup form extras, BOSS AI route | `public/nse-mcp.js`; connector entry and form in `public/index.html` |
| Tests | `tests/suites/nse-mcp.js` (stand-in NSE and model), `tests/suites/nse-mcp-page.js` |

API calls:

| Call | Who | Does |
|---|---|---|
| `GET /api/nse-mcp/status` | signed in | Whether the connector is on |
| `POST /api/nse-mcp/ask` | signed in, with the AI chat feature | `{question, history?}` → `{text, calls}` |
| `GET /api/nse-mcp/tools` | admin | Each server's tools |
| `POST /api/connections/nsemcp/test` | admin | Opens a session with each server and lists its tools |
