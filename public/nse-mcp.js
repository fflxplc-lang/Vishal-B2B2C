/* NSE MARKET DATA (MCP) — THE PAGE'S HALF (23-12-2026). The server's half, and what it is: nse-mcp.js at the top.

   - Setup › Integrations & API › Connections › Market Data › NSE Market Data (MCP): the form's extras — what each
     server serves (after Test Connection), and "Try a question", answered from NSE's data.
   - BOSS AI: a market question goes to NSE first when the connector is on — "@nse …" always, and without it a
     question only NSE's data answers: 52-week highs / lows, top gainers / losers, volume spikes, most active,
     market breadth, an index's valuation, a stock's history over years, comparisons of stocks over a period. A
     client picked or on screen, files attached, a routing rule or a guided step waiting keep the question where
     it was. When NSE cannot answer an unaddressed question, the other routes answer as before. */
const NSEM = {status: null, statusAt: 0, tools: null, toolsErr: '', ask: '', answer: '', busy: false};

const NSE_AI_Q = new RegExp([
  '\\b52[\\s-]?(?:week|wk)s?\\b', '\\b52w\\b', 'all[\\s-]time[\\s-]highs?',
  '\\b(?:top|biggest|best|worst)\\s+(?:\\d+\\s+)?(?:nse\\s+)?(?:gainers?|losers?|performers?|movers?)', '\\bgainers?\\b', '\\blosers?\\b', 'market\\s+movers?',
  'volume\\s+spikes?', 'unusual\\s+volume', 'most\\s+active', '\\bbhavcopy\\b', 'market\\s+breadth', 'advances?\\s*(?:\\/|and|vs\\.?)\\s*declines?',
  '\\bindia\\s+vix\\b', 'market\\s+wrap', '(?:closing|opening|open)\\s+bell', 'corporate\\s+actions?',
  'nifty\\s*(?:50|100|200|500|next\\s*50|midcap\\s*\\d*|smallcap\\s*\\d*)\\s+(?:stocks|constituents|companies)',
  '(?:index|nifty)\\s+(?:valuation|p\\/?e|pe\\s+ratio)',
  '(?:historical|history|past)\\s+(?:price\\s+)?(?:performance|prices?|data|returns?)',
  '(?:over|in)\\s+the\\s+(?:last|past)\\s+\\d+\\s+(?:years?|months?)\\b.*\\b(?:stock|share|price|perform|return)',
  '\\b(?:stock|share|price|perform|return).*\\b(?:over|in)\\s+the\\s+(?:last|past)\\s+\\d+\\s+(?:years?|months?)\\b',
  'fallen\\s+(?:more\\s+than\\s+)?\\d+\\s*%', 'within\\s+\\d+\\s*%\\s+of',
].join('|'), 'i');

async function nsemStatus(fresh){
  if(!fresh && NSEM.status && Date.now() - NSEM.statusAt < 5 * 60000) return NSEM.status;
  try {
    const r = await fetch('/api/nse-mcp/status', {headers: typeof apiHeaders === 'function' ? apiHeaders() : {}, cache: 'no-store'});
    NSEM.status = r.ok ? await r.json() : {enabled: false};
  } catch(e){ NSEM.status = {enabled: false}; }
  NSEM.statusAt = Date.now();
  return NSEM.status;
}
async function nsemAsk(question, history){
  const r = await fetch('/api/nse-mcp/ask', {method: 'POST', headers: Object.assign({'Content-Type': 'application/json'}, typeof apiHeaders === 'function' ? apiHeaders() : {}),
    body: JSON.stringify({question, history: history || []})});
  let j = null; try { j = await r.json(); } catch(e){ /* not json */ }
  if(!r.ok || !j || !j.ok) throw Object.assign(new Error((j && j.message) || ('NSE data could not be read (' + r.status + ')')), {status: r.status});
  return j;
}
function nsemCallsLine(calls){
  const l = (calls || []).filter(c=>c && c.tool);
  if(!l.length) return '';
  return '\n\n<sub>Read from NSE: ' + l.map(c=>(c.server === 'hist' ? 'historical' : 'live') + ' · ' + c.tool + (c.ok === false ? ' (failed)' : '')).join(', ') + '</sub>';
}

/* ---- BOSS AI: called by aiSend before its other routes; returns {out} when it answered, else null ---- */
async function nseAiRoute(q){
  const m = /^\s*@nse\b[:,]?\s*/i.exec(q);
  const asked = m ? q.slice(m[0].length).trim() : q;
  if(!m){
    if(!NSE_AI_Q.test(q)) return null;
    if(typeof aiRouteRule === 'function' && aiRouteRule(q)) return null;
    if(ai.flow && ai.flow.step) return null;
    if(ai.staged || ai.forceClient) return null;
    if(typeof riaState === 'function' && riaState().sel.length > 0) return null;
    if(typeof RIA_PROCESS_WORDS !== 'undefined' && RIA_PROCESS_WORDS.test(q)) return null;   // the firm's own process or policy
  }
  const st = await nsemStatus();
  if(!st || !st.enabled){
    if(!m) return null;
    riaPushBot({content: '⚠ **NSE Market Data (MCP)** is not switched on. An admin turns it on in Setup › Integrations & API › Connections › Market Data.'});
    return {out: {}};
  }
  if(!asked){ riaPushBot({content: 'Ask an NSE market question after **@nse** — e.g. *@nse which Nifty 50 stocks are within 5% of their 52-week high?*'}); return {out: {}}; }
  ai.phase = 'Reading NSE market data'; if(typeof aiDrawPanel === 'function') aiDrawPanel();
  const history = (ai.turns || []).slice(0, -1).filter(t=>t && (t.role === 'user' || t.role === 'assistant') && typeof t.content === 'string' && !t.private)
    .slice(-4).map(t=>({role: t.role, content: t.content.slice(0, 3000)}));
  try {
    const r = await nsemAsk(asked, history);
    riaPushBot({content: String(r.text || '') + nsemCallsLine(r.calls), nse: true});
    return {out: {}};
  } catch(e){
    if(!m && e.status !== 429) return null;        // not addressed to NSE: the other routes answer
    riaPushBot({content: '⚠ ' + (e.message || 'NSE data could not be read.')});
    return {out: {}};
  } finally { ai.phase = ''; }
}

/* ---- Setup: the connector form's extras ---- */
function nsemFormExtrasHtml(id, c){
  const tools = NSEM.tools;
  const list = !tools ? (NSEM.toolsErr ? `<div class="small-note" style="color:var(--danger)">${esc(NSEM.toolsErr)}</div>` : '')
    : Object.keys(tools).map(k=>{
        const s = tools[k];
        return `<details style="margin:6px 0"><summary><b>${esc(s.name)}</b> — ${s.error ? `<span style="color:var(--danger)">${esc(s.error)}</span>` : (s.tools || []).length + ' tools'}</summary>
          ${(s.tools || []).map(t=>`<div class="small-note" style="margin:4px 0 0 12px"><code>${esc(t.name)}</code> — ${esc(t.description)}</div>`).join('')}</details>`;
      }).join('');
  return `<div class="section-title" style="font-size:13px;margin-top:14px">What NSE serves</div>
    <div class="row" style="gap:8px"><button class="btn sm ghost" onclick="nsemLoadTools()">${tools ? 'Read again' : 'Show the tools'}</button></div>
    ${list}
    <div class="section-title" style="font-size:13px;margin-top:14px">Try a question</div>
    <div class="row" style="gap:8px;align-items:flex-start">
      <input type="text" id="nsemAsk" style="flex:1" value="${esc(NSEM.ask)}" placeholder="e.g. Which Nifty 50 stocks are within 5% of their 52-week high?"
        onkeydown="if(event.key==='Enter'){ event.preventDefault(); nsemTry(); }">
      <button class="btn sm" ${NSEM.busy ? 'disabled' : ''} onclick="nsemTry()">${NSEM.busy ? 'Asking NSE…' : 'Ask'}</button>
    </div>
    <div class="small-note" style="margin:4px 0 0">Answered from NSE’s data by the AI model connected under AI Model Connections, as BOSS AI answers. Save the connector switched on first.</div>
    <div id="nsemAnswer" style="margin-top:8px">${NSEM.answer}</div>`;
}
async function nsemLoadTools(){
  NSEM.toolsErr = '';
  try {
    const r = await fetch('/api/nse-mcp/tools', {headers: apiHeaders(), cache: 'no-store'});
    const j = await r.json();
    if(!r.ok || !j.ok) throw new Error(j.message || ('the server answered ' + r.status));
    NSEM.tools = j.servers;
  } catch(e){ NSEM.tools = null; NSEM.toolsErr = 'The tools could not be read: ' + e.message; }
  if(typeof connRedraw === 'function') connRedraw();
}
async function nsemTry(){
  const el = document.getElementById('nsemAsk');
  const q = (el ? el.value : NSEM.ask).trim();
  NSEM.ask = q;
  if(!q || NSEM.busy) return;
  NSEM.busy = true; NSEM.answer = '<div class="small-note">Asking NSE…</div>';
  if(typeof connRedraw === 'function') connRedraw();
  try {
    const r = await nsemAsk(q, []);
    const text = String(r.text || '') + nsemCallsLine(r.calls);
    NSEM.answer = `<div class="card" style="margin:0;padding:12px">${typeof aiFormat === 'function' ? aiFormat(text) : esc(text)}</div>`;
  } catch(e){ NSEM.answer = `<div class="small-note" style="color:var(--danger)">${esc(e.message)}</div>`; }
  NSEM.busy = false;
  NSEM.statusAt = 0;
  if(typeof connRedraw === 'function') connRedraw();
}
