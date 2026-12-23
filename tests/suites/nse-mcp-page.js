/* NSE MARKET DATA (MCP) ON THE PAGE (23-12-2026). Synthetic data only; NSE and the model are stood in for inside the
   page (the server's half is tests/suites/nse-mcp.js).

     1. Setup › Integrations: the connector is listed under Market Data; its form has both NSE addresses filled in,
        the token box, "What NSE serves" and "Try a question"; what is typed is what is saved
     2. BOSS AI: "@nse …" goes to NSE; a market question only NSE answers ("52-week high", "top gainers") goes there
        without it; a process question, or one with a client picked, does not
     3. switched off: an unaddressed question goes to the other routes; "@nse" says how to switch it on
     4. NSE failing on an unaddressed question: the other routes answer, nothing is said about NSE */
const {suite} = require('../lib/harness');

suite(async t => {
  await t.home();
  await t.step('1. the connector is in Setup › Integrations with its form', async () => {
    await t.eval(() => navigate('integrations'));
    await t.page.waitForFunction(() => connState.loaded && /NSE Market Data \(MCP\)/.test(document.body.textContent), null, {timeout: 15000});
    await t.eval(() => { connState.openId = 'nsemcp'; navigate('integrations'); });
    await t.page.waitForSelector('#conn_nsemcp_liveUrl', {timeout: 10000});
    const f = await t.eval(() => ({
      live: document.getElementById('conn_nsemcp_liveUrl').value, hist: document.getElementById('conn_nsemcp_histUrl').value,
      token: !!document.getElementById('conn_nsemcp_token'), ask: !!document.getElementById('nsemAsk'),
      text: document.body.textContent,
      draft: (document.getElementById('conn_nsemcp_token').value = 'zz-tok', readConnectorForm('nsemcp')),
    }));
    const bad = [];
    if(f.live !== 'https://mcp.nseindia.in/cmmkt/mcp') bad.push('live ' + f.live);
    if(f.hist !== 'https://mcp.nseindia.in/bhavcopy/cm/mcp') bad.push('hist ' + f.hist);
    if(!f.token || !f.ask) bad.push('token box / try box missing');
    if(!/What NSE serves/.test(f.text) || !/Try a question/.test(f.text)) bad.push('extras missing');
    if(f.draft.config.liveUrl !== f.live || f.draft.config.histUrl !== f.hist || f.draft.secrets.token !== 'zz-tok') bad.push('draft ' + JSON.stringify(f.draft));
    if(bad.length) throw new Error(bad.join('; '));
    if(process.env.SHOT){ await t.eval(() => document.getElementById('conn_nsemcp_liveUrl').scrollIntoView({block: 'center'})); await t.page.screenshot({path: process.env.SHOT + '/nse-mcp-setup.png'}); }
  });

  /* NSE and its status, stood in for in the page */
  const ask = (q, opts) => t.eval(async ({q, opts}) => {
    window._nseAsked = [];
    NSEM.status = {ok: true, enabled: opts.enabled !== false}; NSEM.statusAt = Date.now();
    window._nsemAskReal = window._nsemAskReal || nsemAsk;
    nsemAsk = async (question) => { window._nseAsked.push(question); if(opts.fail) throw Object.assign(new Error('NSE down'), {status: 502});
      return {ok: true, text: 'ZZ NSE ANSWER to ' + question, calls: [{server: 'live', tool: 'nse_get_market_movers', ok: true}]}; };
    ai.turns = []; ai.busy = false; ai.flow = null; ai.forceClient = null;
    const r = await nseAiRoute(q);
    return {handled: !!r, asked: window._nseAsked.slice(), said: ai.turns.map(x=>x.content).join('\n')};
  }, {q, opts: opts || {}});

  await t.step('2. "@nse" and NSE-only market questions go to NSE; others do not', async () => {
    const bad = [];
    const a = await ask('@nse top gainers today');
    if(!a.handled || a.asked[0] !== 'top gainers today' || !/ZZ NSE ANSWER/.test(a.said) || !/Read from NSE: live · nse_get_market_movers/.test(a.said)) bad.push('@nse ' + JSON.stringify(a));
    for(const q of ['Which stocks are trading within 5% of their 52-week high?', 'Show me the top 10 gainers', 'Find stocks with unusual volume spikes today',
                    'Analyse the historical price performance of Reliance over the last 5 years', 'Which Nifty 500 stocks have fallen more than 20% from their 52-week highs?']){
      const r = await ask(q);
      if(!r.handled || r.asked[0] !== q) bad.push('not sent: ' + q);
    }
    for(const q of ['What is the KYC process?', 'Show my clients in Varanasi', 'What is our SOP for top gainers reports?']){
      const r = await ask(q);
      if(r.handled) bad.push('sent: ' + q);
    }
    const picked = await t.eval(async () => { ai.forceClient = {id: 'ZZ'}; NSEM.status = {enabled: true}; NSEM.statusAt = Date.now(); const r = await nseAiRoute('top gainers today'); ai.forceClient = null; return !!r; });
    if(picked) bad.push('sent with a client picked');
    if(bad.length) throw new Error(bad.join('; '));
  });

  await t.step('3. switched off: other routes answer; "@nse" says how to switch it on', async () => {
    const a = await ask('top gainers today', {enabled: false});
    if(a.handled || a.asked.length) throw new Error('unaddressed ' + JSON.stringify(a));
    const b = await ask('@nse top gainers today', {enabled: false});
    if(!b.handled || b.asked.length || !/not switched on/.test(b.said)) throw new Error('@nse ' + JSON.stringify(b));
  });

  await t.step('4. NSE failing on an unaddressed question: the other routes answer, silently', async () => {
    const a = await ask('top gainers today', {fail: true});
    if(a.handled || a.said) throw new Error(JSON.stringify(a));
    const b = await ask('@nse top gainers today', {fail: true});
    if(!b.handled || !/NSE down/.test(b.said)) throw new Error('@nse ' + JSON.stringify(b));
    await t.eval(() => { nsemAsk = window._nsemAskReal; });
  });
});
