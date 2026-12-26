# RIA Assistant: the agent that plans its own steps (stage 1, 26-12-2026)

The other LEXI agents run a fixed list of tools in a fixed order. The **RIA Assistant (plans its own steps)** reads the
request and, turn by turn, asks the AI model which of its tools to use next, given what it has found so far. It
stops when the model answers. One request can therefore find a person, read what is needed and act:

> Schedule a warm up meeting with Meera Lead on Monday at 11 am and SMS her the invitation

1. **Find the lead**: Meera's lead, as the person asking may see it.
2. **Prepare a meeting**: the date and time are checked (not in the past), the right to schedule (Meetings · Create),
   the mobile number, and the exact SMS text from the "Meeting invitation — SMS" template. Nothing is saved.
3. **Schedule the meeting in BOSS** (level 4): the run stops and the chat shows the meeting and the SMS with
   **Approve** / **Reject**. Only after Approve is the meeting saved and the SMS sent. The answer gives the meeting id
   BOSS returned.

## What it can do (stage 1)

| Tool | Level | What it does |
|---|---|---|
| Find the client / Find the lead | 1 | by name, among the records the person may see; asks "which one?" when several match |
| Client bundle, portfolio analysis, financial health, market snapshot, knowledge search, daily summary | 1–2 | reads and calculates |
| Prepare a meeting → Schedule the meeting | 1 → 4 | a meeting with a client or lead, optionally with the invitation SMS |
| Prepare an SMS → Send the SMS | 1 → 4 | any SMS to a client's or lead's mobile, through the SMS Gateway |
| Prepare a task → Create the task | 1 → 4 | a DST task for the client's RM |

Anything at level 3 or above waits for approval, by whoever Setup › AI Management › Approvals says. Each action is
written to the record's history (and, for clients, to their communications) and to `lexi-audit.log`.

**Not yet (stage 2):** moving a lead or client to the next journey stage. The meeting is saved, but the journey stage
is not moved: open the record to move it. A stage move runs the page's journey engine (call entries, meeting
requests, reminders), so it will be added as an action the page carries out after approval.

## The guard rails

- **The model only chooses.** Node runs every BOSS tool as the person who asked, with their access. A tool must be
  one of the assistant's own, switched on, and within its level. Anything else is refused and shown on the card.
- **The model cannot hand in a record.** It may give only plain values that a tool accepts from it: a name, a date, a
  time, a meeting type, an SMS text. A client, a lead or a draft always comes from the step that found or prepared it.
- **Actions are re-checked when they run.** A schedule or send re-reads the record and checks the rights and the
  date again, even after approval.
- **The model sees no full mobile number** (only "xxxxxx0301"). The send looks the number up itself.
- **Investment advice** is prepared for the advisor to approve, never given as final (SEBI RIA). The planner is told
  so; recommendations still go through the Portfolio agent's advisor approval.
- **Without a connected AI model** the request goes to the specialist agents, as before.
- At most 12 planning turns and the agent's time limit (Setup › AI Management › the agent's limits).

## Where to manage it

Setup › AI Management › Agent Configuration › **RIA Assistant (plans its own steps)**: switch it on or off, choose its
roles, tools, model and limits. The "Plans its own steps" box turns any agent into a planner. In the chat it answers
when a message asks to schedule or book a meeting, or to send an SMS, or when it is addressed as `@assistant`.

## Tests

- `lexi/tests/test_lexi.py`: the planner's turns, approval and rejection, a tool it does not have, an action before
  its prepare step, no model, and an unreadable plan.
- `tests/suites/lexi-planner.js`: its own server, the real LEXI service, the AI model and Twilio stood in for. A
  meeting with an invitation SMS for a lead, an SMS to a client, rejection, and no mobile number in any prompt.
