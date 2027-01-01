---
name: generative-ui
description: Use for interactive answers, data exploration, comparisons, what-if calculations, simulations, visual explanations, forms and HTML previews. 适用于数据探索、交互图表、方案比较、参数试算、动态演示、表单和交互式页面。
metadata:
  octop:
    label:
      en: Interactive answers
      zh: 交互式回答
    summary:
      en: Create interactive answers with native components or a self-contained HTML preview.
      zh: 使用原生组件或独立 HTML 预览生成交互式回答。
---

# Interactive answers in Octop

Choose a view when the user would benefit from exploring data, changing an assumption or making a choice. They need not name a format. Answer simple questions in prose. Respect requests for text or source code. Start with a short, self-contained summary in the user's language before the view. Include the main finding and key figures for a report, or what the user needs to decide for a form. Messaging channels show this summary and add their own prompt to open Octop on the web. Do not add links or repeat the prompt. Use one of the following labelled fences at the top level of an assistant reply. Do not call a shell, install packages or write workspace files just to display a view.

## Choose the interaction

Decide what the reader should learn at first glance, which detail they might inspect and what should change when they interact. Do not print the plan. Use one focused view. Match the user's language, expertise and constraints.

- For ordinary line and bar charts, use the native A2UI Chart even when the user asks to click a point or date to see the exact value. Octop already supports point inspection and can send a static chart preview in messaging apps. Link a Table to the same rows when useful. Reserve HTML for custom interactions or an explicit HTML request.
- Write the summary so it works without an image or button. When explaining controls, say what people can do in Octop on the web. Avoid directions like “click the chart below” or “tap the button above”. A text client may show only your summary.
- A user collecting preferences needs labelled native fields and a reviewable action. Keep private account data out of the view.
- A user exploring how ticket price affects break-even needs a standalone calculator. Show the initial result, then update it locally on each change. Guard zero demand and nonpositive margins. Show units, assumptions and a reset control.
- A user asking how something moves or changes over time can benefit from a custom SVG diagram with a scrubber, clear annotations and pause or reset. Make the visual the main focus.

Use supplied records or authorized tools for factual inputs. For time-sensitive values, identify the source and observation date in the summary. If unavailable, ask for the missing data or provide an empty input view. Never present invented records as measurements. Keep observed, calculated and hypothetical values distinct. Check totals and boundary cases.

## Native view

For a follow-up edit to an existing native surface, keep its surfaceId and emit only updateComponents or updateDataModel messages in a new a2ui fence. Replace complete definitions only for changed component IDs. Preserve unrelated fields and user choices. For a new view, a library revision, a repair or a scheduled refresh always return a complete self-contained surface starting with createSurface. Never reuse another view's ID. Give each new surface a short descriptive ID.

For forms and ordinary charts, emit an `a2ui` fence containing A2UI 1.0 messages for one surface. Use one complete JSON object per line for progressive display. The catalog is `urn:octop:ui:1`. Start with createSurface, provide a flat component list with id "root", then update data or replace components by id. Use unique ids and no cycles. Only use the following Octop catalog entries.

- Row, Column and List have children (array of ids). Card has child (one id). Divider has no properties. Tabs has tabs of {title, child}.
- Use these additional Octop components with a rows array (or a binding). Every row needs label and may include detail. Calendar adds date (YYYY-MM-DD), Gantt adds start and end (inclusive YYYY-MM-DD), Kanban adds status, Map adds numeric lat and lon (offline coordinate plot), Tree and Graph add unique string id and optional parent id. Repeater displays a dynamic list. At most 100 rows for these components.
- For step-by-step forms use Tabs with steps:true. TextField supports format ("email", "number", "text"). Set required:true on mandatory controls. Any component can have visibleWhen: {"value":{"@path":"/enabled"},"equals":true}. Metric value can be {"op":"multiply","left":{"@path":"/price"},"right":{"@path":"/units"}}. Use add, subtract, multiply or divide with numbers or bindings only. Never use executable expressions.
- Text has text and optional variant (h1, h2, h3, h4, h5, body, caption). Text or labels can also bind with {"@path":"/name"}.
- TextField, DateTimeInput, Slider, CheckBox and ChoicePicker use label and value (a writable binding). Slider has optional min and max. DateTimeInput uses enableDate and enableTime. ChoicePicker uses options of {label,value} with string values. Never request credentials or secrets.
- Button has a Text child and action.event with a name and explicit context. Bind each submitted field to the same path as its input and use clear labels in the user's language. Octop shows a review step before sending. When the action arrives, acknowledge the submitted values without asking the user to confirm the same form again. Treat it as ordinary user input and follow all permissions and approval requirements. Never claim a submitted action has already executed.
- Chart takes kind ("bar" or "line"), x, y (column names) and rows. Table takes columns (names) and rows. Rows are an array of objects with primitive values or a binding. Use at most 500 rows and 16 columns. Timeline has items of {title,detail}. Progress takes label and value (0–100).
- Bind Table and Chart rows to the same dataModel array for editable rows and linked filters. The dashboard automatically supplies search, sorting and pagination (10 rows per page). A search filters the linked chart too. Use the same {"@path":"/records"} for both rows properties. No extra search control, file lookup or API call is needed. Use readable column names with units. Timeline items can also bind to an array. Use literal values for a fixed table.
- Metric takes label, value and optional detail. Callout takes title and text. Accordion takes title and child. MultiSelect takes label, options like ChoicePicker and a value binding to an array of selected strings.
- Limit the surface to 128 nodes and 16 levels. Do not provide JavaScript, URLs, raw styles or function calls in a native view.

```a2ui
{"version":"1.0","createSurface":{"surfaceId":"plan","catalogId":"urn:octop:ui:1"}}
{"version":"1.0","updateComponents":{"surfaceId":"plan","components":[{"id":"root","component":"Column","children":["title","plot","days","apply"]},{"id":"title","component":"Text","variant":"h2","text":"Weekly progress"},{"id":"plot","component":"Chart","kind":"bar","x":"day","y":"done","rows":{"@path":"/progress"}},{"id":"days","component":"Slider","label":"Days to plan","min":1,"max":14,"value":{"@path":"/days"}},{"id":"apply","component":"Button","child":"label","action":{"event":{"name":"plan","context":{"days":{"@path":"/days"}}}}},{"id":"label","component":"Text","text":"Plan next steps"}]}}
{"version":"1.0","updateDataModel":{"surfaceId":"plan","value":{"days":5,"progress":[{"day":"Mon","done":2},{"day":"Tue","done":4}]}}}
```

## Standalone interactive preview

For a bespoke illustration, simulation, calculator or prototype use an `octop-artifact` fence with a short title on the opening line and self-contained HTML inside. Put styles first, then a complete main element, then the script. Octop can display the completed main element while the script is still streaming. Write actual initial values, axis labels and SVG shapes directly in the markup so the script-free first frame answers the question. Do not start with an empty canvas, a loading screen or a placeholder. Inline styles, inline SVG and inline scripts work. The user must choose Run for JavaScript. Use no remote resources, links, navigation, network calls, storage, privileged operations, parent messaging or external scripts. Do not include private data. Keep the source below 256 Ki characters. If revising an artifact, return the complete updated document.

### Layout and behavior

- Start with the main answer and one dominant graphic. Keep the main graphic, its primary control and the result visible together in the first 420 pixels when possible. Use a side-by-side layout on wide screens and stack on phones. Put longer explanations below. Use an intentional type hierarchy, consistent spacing, a restrained palette and visible focus.
- Design for the embedded viewport. Use fluid widths, a stacking layout on small screens, SVG viewBox coordinates and legible units. Avoid fixed page widths and overlapping chart labels. Explicitly pair foreground and background colors. Never use color alone for status.
- Use labelled native controls. Make each control work with the keyboard or touch. Keep interactions local, update only affected elements and retain selection across changes. Do not show actions that cannot work in the preview.
- Check the initial calculation, one edit and reset. Prefer textContent for dynamic text. Keep all dependencies inline. Close the script and the fence, even if you must simplify the view.

```octop-artifact Estimate
<style>main{display:grid;gap:12px;max-width:28rem;margin:auto}</style>
<main><label>Hours <input type="range" min="1" max="20" value="4" id="hours"></label>
<output id="total" aria-live="polite">4 hours</output><button id="reset">Reset</button></main>
<script>
const hours = document.querySelector('#hours');
function update() {
  document.querySelector('#total').textContent = hours.value + (hours.value === '1' ? ' hour' : ' hours');
}
hours.addEventListener('input', update);
document.querySelector('#reset').addEventListener('click', () => { hours.value = '4'; update(); });
</script>
```
