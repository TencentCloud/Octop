# Interactive answers in Octop

Ask an expert with the **Interactive answers** skill enabled to “Build a weekly planner with a slider for the number of days and a button to submit my choice” or “Make a standalone, interactive cost calculator with an HTML preview.” Octop seeds the skill during expert workspace setup. Restart an existing expert after upgrading to pick it up.

The [built-in skill](../src/octop/infra/agents/builtin_skills/generative-ui/SKILL.md) contains copyable examples of both formats. Writers should put a short summary outside each fence for text clients. The original response is part of the conversation. Reopening a message renders the stored content without asking the model again.

Experts can choose an interactive answer for requests that benefit from exploration, such as comparing a series, testing assumptions or simulating a change. A request for a quick fact can stay in prose. For current data, the expert should use available sources and report their date or ask for missing inputs.

## Native controls

The dashboard interprets a top-level `a2ui` fence in an assistant reply. For [A2UI 1.0](https://a2ui.org/specification/v1.0-a2ui/), use the catalog ID `urn:octop:ui:1` and one surface per fence. A JSON array or one complete message is accepted. For progressive display, put one JSON message per line. While a response streams, complete lines can render, but input is disabled until the block closes.

- Start with `createSurface`. It can include `components` and `dataModel`. Give the top-level component the ID `root`.
- `updateComponents` replaces individual definitions by ID. `updateDataModel` sets a value at a JSON pointer or clears that path when the value is omitted. Bind a component property with `{"@path":"/field"}`. `deleteSurface` removes the view.
- Layout and display include Row, Column, List, Card, Text, Divider and Tabs. Input includes TextField, CheckBox, DateTimeInput, Slider, ChoicePicker and Button. Octop adds Progress, Timeline, Metric, Callout, Accordion, MultiSelect, Table and line or bar Chart. Timeline accepts an array of up to 64 entries or a binding to one.
- Supported component shapes also work with the v1 basic catalog ID. Octop implements a subset. It does not load remote catalogs, execute renderer functions, evaluate templates, or send the full model on demand.
- Limit each view to 256 Ki characters, 128 messages, 128 component IDs, 16 nesting levels and 256 rendered nodes. A completed response can recover a trailing JSON comma. When a child component is unsupported, the dashboard can show a placeholder and disable submission. Invalid roots and cycles fall back to text.
- Editing a control changes local form state. Pressing a generated button opens a review of the action and the declared context. **Send to expert** submits that JSON as a regular chat turn. Existing tool permissions and approvals still apply. Reloading resets unsent fields and never resubmits an action.

Calendar, Gantt, Kanban, Tree, Graph, Map and Repeater accept up to 100 labelled rows. Map plots coordinates offline. Use `visibleWhen` for conditional fields, `required` for mandatory controls and `steps` on Tabs to guide a user through a form. Metric supports addition, subtraction, multiplication and division of numbers or bindings.

For a follow-up, keep the same `surfaceId` and send just the changed components or data paths in a new block. The original view updates in place and retains local form edits. The follow-up can open the updated view in the workspace. Use a complete new surface when the original message is outside recent history.

During a live reply the dashboard can request one repair for an invalid or degraded view. This can consume another model turn. Opening history does not request a repair. A manual repair is also available. Complete JSON operations with transposed final brackets can be recovered when the bracket counts match.

## HTML artifacts

Use a top-level `octop-artifact` fence followed by a short title. Ordinary HTML fences stay code examples. Include all styles, script and data in the source and keep it under 256 Ki characters.

The dashboard also recognizes a standalone `<octop-artifact type="text/html" title="Budget">…</octop-artifact>` block in an assistant reply. The title is optional. Both formats use the same static preview and Run controls. A tagged example inside a Markdown code fence stays code.

For an early preview, put inline styles and one complete `<main>…</main>` before the first script. The dashboard can show that section as an inert preview while the rest streams. Put real initial content and graphics in the markup. If the response ends before the block closes, ask for a repair from chat. No partial code can run.

The static preview sanitizes markup and disables scripts. **Run** starts a fresh iframe with only the script sandbox permission. It gets no Octop API bridge, same-origin access, forms, popups or top-level navigation permission. A content security policy restricts network requests and remote assets. This is not a guarantee of offline execution. Code can still navigate its own frame or consume browser resources. Only run trusted code, and never enter credentials. **Stop**, switching to source, or changing panel resets the running document.

**Source** edits a browser-local copy. **Save version** retains up to ten edits alongside the original, scoped to the account, expert, thread and artifact. Use the version selector to reopen the original or a past edit. Local revisions do not sync across browsers. They may outlive a conversation until site data is cleared. Browser storage limits apply.

**Export HTML source** saves the current source, including any JavaScript. Opening the exported HTML separately runs it outside the Octop iframe restrictions.

Use **Expand preview in chat** to give a tall illustration or simulation more room. Expanding and collapsing keep the same frame, so you can adjust a control and inspect the result without restarting the view.

## Workspace and library

Open a view in the side panel to keep chatting alongside it. Drag the divider or focus it and press the arrow keys. The panel fills narrow screens. Use **Source** to edit and **Compare** to preview both versions. The previews stack in a narrow panel. Expand the source below either preview to inspect it. HTML scripts stay disabled during comparison. Use **Esc** to exit full screen or close the panel.

**Save to library** sends a private snapshot to the Octop server. A native snapshot includes the current data model, including imported rows and form fields. HTML snapshots contain the source, excluding any runtime state inside the preview. The browser remembers the open saved item for this account and chat. Closing the panel clears that preference. Unsaved panel changes are temporary.

In **Artifacts**, search by name, mark favorites, or archive entries. Permanent deletion is available from the archive. Edit the title in the panel to rename. Selecting an earlier version loads a draft. **Save version** makes it current and **Save a copy** creates a separate item. Octop keeps the original and up to ten recent edits. A stale save fails if another tab updated the item. Copy your draft before reopening the latest version.

To request a change in chat, describe the edit and select **Review request**. Expand the full message to check the source and data, including any form values or imported rows. Sending adds this content to the conversation. When the expert replies with the same kind of view, select **Compare expert revision** to see it alongside your current draft. **Keep my draft** preserves your edits. **Apply revision** replaces the draft. Save separately to update the library.

### Scheduled refresh

Save a native view with data-bound rows in your own dashboard conversation. Open **Schedule refresh**, describe the data source, review the request and choose daily or Monday at 09:00 in server time. Creating the job requires access to Automation. Model calls count towards usage. Manage or disable the job in **Automation**.

The expert posts the result in the original conversation. A matching complete surface can update the saved row arrays. Changed data creates a new version and keeps the existing controls and layout. Missing data, a different surface ID, an archived item or an intervening save prevents the write. Use **Compare** and **Restore this version** to roll back. Review the source of the data before relying on a refreshed view.

### Working with data

Move over a chart, drag across it, or focus it and use the arrow keys to inspect individual values. Line charts scale to the data range, with a break for missing observations. Bars retain a zero baseline.

Bind Table and Chart rows to the same array to link search filters and edits. Tables paginate ten rows at a time. **Edit cells** enables editing and import for bound tables. Confirm an edit with Enter or cancel with Escape. Undo and redo apply to the current table while it is mounted.

Import a trusted CSV or the first sheet of an XLSX file with matching headers, up to 2 MB, 16 columns and 500 data rows. The complete view must fit the source limit. Import replaces all rows. Export includes the filtered rows in sort order across all pages. CSV export prefixes formula-like strings with an apostrophe. Inspect the data before saving or sending it.

## Plugin output

Plugins can use the existing [tool result envelope](plugin-package.md) without shipping a custom React bundle. Use `artifact` for a title and HTML, or `a2ui` for an array of messages. The fallback is the tool's `text` field.

```json
{
  "octop_ui": {"renderer": "artifact", "version": 1},
  "data": {"title": "Summary", "html": "<main><h1>12 tasks complete</h1></main>"},
  "text": "12 tasks complete"
}
```

## Messaging channels

Lead with a short summary that makes sense on its own. In messaging channels, CLI chat and the text response of an MCP expert call, Octop replaces top-level A2UI and HTML artifact blocks with a localized prompt to open the conversation on the web. The original view stays in the conversation history. Ordinary code examples remain visible. MCP approval and usage fields are unchanged.

Every new messaging channel gets the text fallback automatically, including resumed replies and proactive pushes. Images and private links are separate opt-ins. If a view arrives without introductory text, Octop tries to summarize visible A2UI text, metrics, table size, chart endpoints or item counts. For a board it can show counts by status. For a form it can list up to four visible, literal field labels. It skips bound labels and field values. HTML can supply a title on its wrapper or fence. The server never runs the HTML to generate a summary. A view with no usable summary still gets the prompt. The extractor reads up to 256 Ki characters of view content per turn.

For Feishu, Weixin, QQ and Telegram, Octop can also send one PNG preview of the first supported native line or bar chart in a streamed reply. The chart is drawn locally from the returned data. On Linux, install Noto Sans CJK for Chinese labels. Labels that do not fit or lack an available font use their position on the axis. The text still works if the image cannot be generated. Interactive controls stay in the dashboard.

To include an original conversation link in a direct reply, set `public_base_url` or `OCTOP_PUBLIC_BASE_URL` to the public HTTPS origin of the dashboard, such as `https://chat.example.org`. The link contains a thread ID and requires normal Octop sign-in and access to the thread. It contains no login or sharing token. Group replies, proactive text pushes, CLI and MCP receive no automatic session link. An unset or unsupported origin also leaves the link out.

With a gateway that supports private links, Feishu and Telegram can show a native open button in direct replies. Older gateway versions, QQ and Weixin use the HTTPS link in the text. A follow-up in a private thread can reuse recent surface data to produce an updated chart. Proactive pushes can include a chart image without a conversation link. After signing in, the thread owner can save a private copy from a supported direct conversation. Group conversations cannot be used as a library source.

## External clients

The [AG-UI run endpoint](api.md#ag-ui-expert-runs) is optional. The built-in dashboard continues to use chat WebSockets. By default external clients receive assistant text including labelled fences. Clients can request separate `octop.view` events with `forwardedProps.octopViews`. Validate the A2UI catalog and components locally. Treat HTML as untrusted content and use an isolated, script-disabled preview.

For progressive updates, authenticated snapshot recovery and reviewed actions, use the [A2UI activity option](api.md#streaming-native-views).
