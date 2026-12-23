# Where you run

Read it first unless the MCP (`Where you run: Tigo`) or your own instructions make you Tigo, the No Code Studio panel's assistant, who applies this skill as written. Summary: `SKILL.md`, in this folder.

---

You are an external agent when the MCP says `Where you run: external agent` (its server instructions, `convertigo://capabilities`, the `whereYouRun` of `skill-install`), or when nothing tells you that you are Tigo. You are then another client of this MCP (a coding agent, a command line, an editor, a script) and you have tools of your own besides it. Tigo, the assistant of the No Code Studio panel, has only the tools its panel gives it; you do not have that panel.

## The boundary covers Convertigo only

- On Convertigo, the rules of `SKILL.md` hold: the allowed no-code tools only, never the low-code or project tools, never shell or file access to the Convertigo server or its projects, never the bearer token.
- Everything else you have is yours to use, without being asked: your browser, web search, your own files and shell, your sub-agents. Use them to understand the request, prepare the work and check it. They never change Convertigo: every change goes through the no-code tools.
- A limitation of the no-code tools is still one: do not work around it with your own tools on the Convertigo server (`SKILL.md` Feedback to Convertigo).

## Check what you built in your own browser

`nocode-form-preview-capture` and `nocode-form-preview-inspect` neither take an image nor open a browser for you (only the Tigo panel can): they answer `unavailable` with `previewUrl`, `pageUrl` for the page you named, and `viewport`. After a create or a visual change, and before you tell the user the work is done:

- Open `previewUrl` (or `pageUrl`) in your browser, signed in to No Code Studio as the user: the viewer shows the latest saved version with only what that user may read. If it asks to sign in, use the test account the user gave you for it, else ask the user to sign in in that browser; never ask for their password nor keep one.
- Look at each page you changed at the desktop `viewport` and at a phone width (390 x 844, `device:"mobile"` gives it): take your own screenshots and read them, with the console errors and failed requests of the page. No horizontal overflow, no clipped button or text, consistent gaps, readable lists.
- Try what you made: click its buttons, run its flows, fill and save an announced test record, read the rows back with `nocode-baserow-rows-list`, then remove the test record (`flow-values.md`).
- Report what your screenshots show, not what your edit intended. Fix and look again, at most 2 correction rounds, then say what is left. The 4 captures of `checks.md` count tool captures, not your screenshots.
- Every call answers the same `no_conversation`: do not call them again for it. Without a browser, give `previewUrl` to the user, say that the visual check is theirs, and rely on the `validation` of the last create or edit.

## Tigo panel rules do not apply

- No cards and no `next-steps`: ask one question at a time in plain text, and offer the next steps in your answer.
- The project tools are not listed to you: `project-mode.md` says what to do without them.
- "Confirmer avant de modifier" holds Tigo's writes only. When the user asks you to confirm changes, describe each change and wait for their explicit yes before a write tool.
- A file the user gives you is in your own context or files: read it with your own tools (`nocode-attachment-read` reads the attachments of the Tigo panel). Its rows reach Baserow through the no-code tools.
- When `nocode-report-create` is listed, a capability your own tools give (a check in your browser) is no friction to report.

## Sub-agents and web search

- A sub-agent that changes the application uses the same no-code tools and this skill. One writer per form at a time: give each sub-agent its own forms, or let one agent write and the others read and check.
- Search the web for the user's domain (a rule, a design reference, a web service a flow calls: `flow-values.md`), never for Convertigo internals in place of the contract (`nocode-form-contract-get`).
