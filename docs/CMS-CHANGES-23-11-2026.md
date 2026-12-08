# CMS_changees_23-11.docx (23-11-2026)

## 1. Client Profile: every field, missing ones marked, and Edit

**Before:** the card showed only what the client had filled in on their Client Profile link, and only what Client Information didn't already hold. It had no Edit option.

**Now:**
- **Every question shows,** grouped as the form groups them (About you, Work, You as a person, Money, How we work with you, Family Information).
- **Blanks are marked:** each reads **Not provided**, with a yellow edge, and the top line counts them ("27 of 34 details not provided yet").
- **No repeats:** name, DOB, mobile, e-mail, city and profession are on Basic Details and aren't shown here again.
- **✎ Edit** (RMs with CMS edit rights on the client) opens every question, with blanks marked. Saving:
  - writes a value that belongs on the client record (gender, marital status and so on, per `CPF_SOURCES`) back to the record;
  - keeps the profile's own answers in `formData.CLIENT_PROFILE`, dated in `cpfEditedAt`;
  - writes the changes to the audit trail.
- **Which value wins (`cpfAnswersOf`):** an RM's edit wins over an answer the client gave before it, and a later answer from the client wins over the edit. Values on the record are read from the record.

## 2. CMS Overview: three cards

1. **Basic Details:** the existing Client Information card, renamed. Its fields and behaviour are unchanged.
2. **Client Profile:** as in item 1.
3. **Plan Details (new):**
   - **One section per Blueprint plan type,** from the Blueprint module's own list (`blueprintModuleTypes()`): Goal Based Investment, FSL, 7 Events (Comprehensive Freedom Blueprint), GAB, then any added later.
   - **Each section reads that blueprint's input sheet:**
     - Goal Based from `formData.MULTIGOAL` and its question list;
     - FSL, 7 Events and GAB from their workbook state and section definitions.
     - It reads the client's own sheet, or the sheet of the lead they were.
   - **Only what is the section's own is shown:**
     - fields carried from the basics (`fromBasics` / `prefill` / `clientSkip`) are left out;
     - so is any label already on Basic Details or the Client Profile;
     - so is anything already shown under an earlier blueprint. For example, FSL's income and expense are not repeated after Goal Based.
     - Tables (goals, assets, expenses) are shown with their filled rows.
   - **Unanswered questions are counted.** A blueprint with no sheet says "No plan". "Open in Blueprint ›" goes to that blueprint.

## 3. Forms tab: Open, and submitted forms reach their module

### Root cause of "Blueprint: null"

When a client in CMS (not a lead) submitted a blueprint input form sent from their page, `markPlanInputSubmitted()` worked out the blueprint from the client's plan round or chosen approach. A CMS client has neither, so the round was filed under no blueprint and the audit read "Blueprint: null". The answers were saved, but the blueprint could not find its round.

### Fix

- **Submission:** the form that comes back says which blueprint it is for, and that now files it (`markPlanInputSubmitted(record, by, formType)`):
  - the round takes that type;
  - a client with no blueprint chosen gets it recorded;
  - a CMS link with no lead id finds its client by `recordId`.
- **Rounds already filed under no blueprint** read as the blueprint whose input sheet the client holds (`planTypeOf` fallback). Stored data is not changed.
- **"View answers" is now "Open",** which goes to the module the form belongs to. Nothing is reset on the way.
  - **Blueprint input form:** that blueprint, at the furthest step its plan has reached — input, asset mapping, or the blueprint page (`openBlueprintPage`).
  - **CIF:** the client's page (or the lead's), where its stage is.
  - **FQ / ISEQ:** the lead, or the client it became.
  - **C&T:** the review it went out from.
  - **Client Profile:** the client's Overview, scrolled to the profile.
  - **Any other form:** shows the answers.

## Data

No migration and no schema change. Edits are written only when the RM saves them.

## Tests

- New: `cms-overview-23-11`. It covers:
  - the profile card's fields, missing marks and count;
  - Edit to the record and to the profile, with the audit line;
  - the three cards;
  - Plan Details' order, own fields only and "No plan";
  - FSL filed under FSL, and an old round with no type read as FSL;
  - Open on an FSL form going to the FSL blueprint for that client.
- Updated: `b2c-18` (Open on a lead's CIF goes to the lead).
