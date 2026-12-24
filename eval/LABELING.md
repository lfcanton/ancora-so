# Labelling guide for the gold set

For the agents that pre-label and for the founder who reviews. The set is described in `docs/architecture.md` AC-Q3 and AC-Q3b and `docs/contracts.md` C6 ("Gold set (GB-24)"); the record shape is `eval/gold/schema.ts`. This guide says how to fill the labels. It never quotes a posting.

## What you may look at

- The **public fields** of the record: `title`, `department`, `team`, `location(s)`, `workplace`.
- The **private excerpt** of the record (the first 2,000 characters of the description), read from the `gold_excerpts` table with `loadExcerpts`. It is never copied into a file of the repository, into `notes`, or into a message.
- **Never** the output of the rules (`classifyRole`, `classifyFields`, the rule ids, a confidence). A labeller who has seen it is no longer independent, and the measurement is the rules against the labels.
- Never the original posting page: labels must be reproducible from what the record and the excerpt hold.

## How to write a label

Every label has three kinds of value, and they mean different things (principle 1: nothing on screen may be false, so unknown must stay unknown):

| Value | Meaning |
|---|---|
| `null` (or the field left out of your pre-label) | I could not decide. **Never guess.** A human will. |
| `not_stated` (seniority, work mode, remote region) | The posting says nothing for this field. This is a real answer: the rules should also say nothing. |
| `none` (role only) | The posting is not one of the roles below. This is a real answer. |

One labeller (`by`) writes one pre-label per record (the name is trimmed and lower-cased, so `Agent` and `agent ` are one labeller). A label field is set in the record only where it is still `null` and two different labellers agree; a field that already holds a value is never overwritten or cleared by the merge (a human may have set it: if the labellers agree on something else, the field goes to the founder); the rest goes to the founder. A pre-label line is `{ "id": "g0001", "by": "<your role name>", "label": { "role": "product", "seniority": "senior" } }`. `notes` is for a short remark (at most 200 characters) and never for text from the posting.

**Nothing from the description goes into a public file.** Every free label string (`industry`, a tag, a fact value) is at most 80 characters, an array holds at most 12 items, the whole label (and each pre-label) is at most 600 serialised characters, a record line at most 4,000, and no field holds a URL. A pre-label that breaks a bound is rejected by `gold:merge` (it names the id and the field, never the text) and by `gold:check`. Label what the excerpt says in a word or a short value, never by copying it.

## Refs, contamination and the language hint

- **`ref` is a pointer, never a URL.** A `refKind` of `synthetic` means the ref points to **no posting**: a fixture-made external id (`title-N`, the recorded title-only samples) or the fixture's board slug (`<ats>-board`). A synthetic record has only a title and a location to label from, no excerpt can exist for it, and it can only be `dev`. A `real` ref points to a posting of a real board.
- **`contaminated` is a property of the posting.** The rules were written while looking at the recorded samples; `eval/gold/contaminated.json` lists them (by id and by title). A record that matches is contaminated whatever its `source` says, can only be `dev`, and is the same posting as any other record with the same id or title key (only one of them is in the set).
- **`languageHint` is a weak hint, not a label.** It is a script and function-word heuristic that defaults to `en`; it misses most Dutch, Portuguese and German titles. Do not treat it as a fact, and do not report any per-language number from it: D11b replaces it (a detector, or the language of the posting page) first.

## Role

The eight roles are the `ROLES` of `lib/taxonomy.ts`; the meaning of each is its label there and `docs/research.md` §3 item 1. In short: `product` (product design), `uxui` (UX and UI design), `interaction` (interaction design), `research` (UX and user research), `content` (content design, UX writing), `systems` (design systems), `service` (service design), `ops` (design operations). Label the role the **job** is, not a word in the title: a title that says `Design Systems` for an engineer who builds a component library in code is a front-end job and is `none` unless the excerpt shows the design work.

`none` when the job is:

- **Research that is not UX or user research**: market, scientific, clinical, data, policy, sales research.
- **Another kind of design**: graphic, brand, motion, interior, fashion, industrial and physical product design, CAD, PCB, game art. The D10a exclude tables are the list the rules use (`pipeline/classifier/rules/*.ts`, the `exclude` rows, and the physical-evidence words in `pipeline/classifier/rules/evidence.ts`); they say what counts as another kind of design. Read them to learn the scope, never to copy an answer.
- **Design-adjacent**: an engineer, a developer, a producer, a recruiter, a manager of people outside design, an assistant to a designer, a teacher or trainer of design, a buyer. The designer's name in the title does not make the job a design job.
- A posting with no design content at all.

A posting that combines two roles (a designer and researcher): label the role the title names first; if it names both equally, leave `role` null and say so in `notes` (a human decides).

## Seniority

The values are `SENIORITIES` in `pipeline/fields/types.ts`: `junior`, `mid`, `senior`, `staff`, `principal` (individual contributors), `manager`, `head`, `director_plus` (people leadership). Read the level the **posting states**: the title first (`Senior`, `Lead`, `II`, `Head of`), the excerpt only when the title is silent and the excerpt names the level in words. Years of experience alone are not a level: label `not_stated`. An internship or a trainee is `junior`. A title with no level word is `not_stated`, never `mid` by default.

## Work mode

The values are `WORK_MODES`: `onsite`, `hybrid`, `remote`. Read what the posting states, in this order: the `workplace` field, the title (`(Remote)`, `- Hybrid`), the location list (`Remote - EMEA`), then the excerpt. `onsite` only when the posting says on-site or in-office: a city in the location is no evidence. Two statements that disagree (`Remote` in the title, `On-site` in the field): leave `workMode` null. Nothing stated: `not_stated`.

## Remote region

The values are `REMOTE_REGIONS`: `worldwide`, `europe`, `eu`, `emea`, `north-america`, `latin-america`, `americas`, `asia-pacific`, `middle-east-africa`; what each covers is `REGION_COVERS` in `pipeline/fields/location/regions.ts`. Only for a **remote** posting: the region the employee may live in (`Remote, EU` is `eu`; `Anywhere` is `worldwide`). A posting that is not remote, or is remote with no region, is `not_stated`. A remote role open to two regions that no single value covers: leave it null and name both in `notes` (the schema holds one value; a human decides).

## Optional fields (AC-Q3b)

`track` (`ic`, `management`, `not_stated`), `industry` (a short noun, from the posting), `facts`, `tags` and `remoteCountries` (ISO 3166-1 alpha-2 codes, upper case) follow the same rule: only what the posting states, null when unsure.

## The founder's review

`reviewed` is set by a human only, after confirming the final label of a record. The merge tool never sets it. A record that is `reviewed` is never changed by a later merge.
