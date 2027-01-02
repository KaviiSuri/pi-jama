---
name: inline-vis
description: Show decision trade-offs, measured changes, system impact or designs in Pi chat. Use when the reader needs evidence to choose or understand, even without an explicit visual request.
---

Start with the answer. Build one view that lets the person check it. A single fact, exact wording or routine update needs no card.

Inspect `api("oddship__genui")`. Use the smallest matching tool, then copy its successful fence unchanged at top level. Don't make the person read the same data twice.

- **Did it improve?** Use `chart` for a single series. Use bars for categories or before/after; lines for ordered measurements. Include the unit, source and sample sizes. If samples differ, say so. Example input for a fictional benchmark:
  `{"title":"Median latency","type":"bar","labels":["Before","After"],"values":[120,85],"unit":"ms","source":"Illustrative · 100 runs per version"}`
- **Which should we adopt?** Use `compare`. Include the current option, cost, consequence and risk. Put the strongest counterargument in the recommended option's details. Keep the decision in its existing review or Inbox request. A draft is not approval.
- **What breaks?** Draw just the affected path. Example input to `validate`:
  `Diagram("flowchart LR\nA[Edit] --> B[Preview]\nB -->|Confirm| C[Publish]", {B:"Only the author sees this draft."})`
- **What would it look like?** Use `media` for actual screenshots, or a named HTML widget for a working prototype beyond the DSL. Label mockups and reuse the artifact when revising it.

For custom interactions, get worked examples with `lookup`, declare state first, validate the unfenced DSL, and fix errors before publishing. Keep the baseline visible as inputs change. Use only shareable data. For local files, compute the needed aggregate with authorized tools first; `Load` is a viewer paste prompt.

In Voice, give the spoken conclusion and downside before the silent visual. When screen-free, include enough context to decide without looking. Keep the same evidence in chat for later.
