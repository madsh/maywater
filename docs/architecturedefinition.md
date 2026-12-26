# Architecture Definition

## Overview
Maywater is a browser-native calendar prototype organized around a static HTML shell, CSS styling layer, and JavaScript DOM renderer. The project prioritizes semantic HTML, lightweight structure, and a traditional Danish month layout with a compact visual rhythm.

## Principles
- Browser-native first: avoid framework dependencies and use native browser APIs wherever practical.
- Semantically clear markup: use custom element-like structure where possible, captioning month and day labels through generated DOM nodes.
- Template reuse: keep repeated day markup declarative and lightweight by cloning templates for per-day fragments.
- Single-source styling: separate CSS concerns from data generation rules and reduce the DOM to the essential contents.
- Offline mindset: open `index.html` directly from the file system (`file://`). No server, no build step, no runtime dependencies.

## Proposed Components
### HTML Shell
The project includes a minimal root HTML page with a custom element called maywater-view.

### Webcomponent
Should declare custom element. Should be using template and slots, specifically for the day element. 

### Styling Layer
The styling layer in CSS should emphasize the traditional Danish month style, regular square cells, visual distinctions for weekends, and a clean, print-friendly font family. Specific classes for workday, weekend, sunday and holidays. 





## Data Model
The data model revolves around:
- Year and month objects
- Weekday indexes and date ranges
- Holiday names and calendar notes
- Working-day and non-working-day classification
- Month and day metadata used for custom element attributes such as `name` and `datetime`

## Interaction Flow
1. Load the static HTML page.
2. Initialize calendar state for the current month.
3. Generate month and day nodes in the DOM.
4. Support previous, next, and today navigation.
5. Display the month-note total of working days below the month grid.

## Technical Stack
- HTML
- CSS
- JavaScript
- No server: runs from `file://` in a local browser

## Future Extensions
- Support more than one month in a visual half-year view.
- Expand holiday data and country rules.
- Move from generated DOM tables to custom semantic elements and templates.
- Introduce accessible ARIA-friendly labels and print-friendly rendering.


## Example usage

```html
<script src="maywater-view.js" defer></script>
<maywater-view datetime="2027-12"></maywater-view>
```
Calendars are then opened from the ☰ menu.

## Current Implementation

```
index.html        demo page (page styles inline)
maywater-view.js    the whole component: one classic script
calendars/        example .ics files
docs/             these documents and the mockup
test/             tests and their tooling (jsdom), kept out of the root
```

`maywater-view.js` is a classic script, not an ES module, because module scripts do not load from `file://`. Pure calendar functions are exposed as `globalThis.Maywater`; the `<maywater-view>` element uses one shadow root and cloned `<template>`s.

Tests: `cd test && npm install && npm test`.

### Attributes
- `datetime` — first month shown, `YYYY-MM` or `YYYY-MM-DD` (default: current month)
- `months` — number of months, or `auto` to fill available width (default). On a phone in landscape (`(pointer: coarse) and (orientation: landscape) and (max-height: 500px)`), `auto` shows six months with the text scaled to fit; upright, the width gives one month
- `id` — optional; views with different ids keep separate calendar lists

### Phones
On a phone (`(pointer: coarse)` and at most 500px wide or tall) the nav buttons are out of sight, but still available to VoiceOver. Touch gestures on the component: a horizontal swipe (≥ 50px, mostly sideways) moves a month; a downward swipe starting at the top of the page opens the menu, which then shows ‹ I dag › buttons and sits fixed at the top of the screen; an upward swipe closes it. A touch that starts on a date box is drag-to-count, not a swipe. The page's pull-to-refresh is switched off (`overscroll-behavior-y: contain`) so the downward swipe reaches the menu. The months are fitted to the visible screen, one month upright (`(pointer: coarse) and (orientation: portrait) and (max-width: 500px)`) and six sideways: the screen height less the page margin (assumed equal above and below), nav, heading and work-day total, shared by 31 equal rows (`--fit-row`, screen only), recalculated on window resize. While they fit, the page can't be dragged (`touch-action: pinch-zoom` on the root element): dragging only opens or closes the menu. This also matters because Safari on iPhone reports a shorter screen while a pulled-down page bounces, which would shrink the rows. A menu taller than the screen scrolls by itself. In a browser tab that supports it, an icon in the top right corner goes full screen (browsers only allow this from a tap); it is hidden when opened from the Home Screen. In full screen, Safari uses the downward swipe to leave and pages can't prevent that, so the swipe doesn't open the menu there. Whenever the full-screen icon isn't shown, the corner has ☰ instead. While pinched larger, the page can be dragged around and swipes are off.

### Calendars and the ☰ menu
A `file://` page cannot read local files by path, so the viewer opens them:

- ☰ (top right) opens a menu listing every calendar: a checkbox to show/hide it, its name (`X-WR-CALNAME`, or the file name; hovering shows the file name), a status label, and ✕ to remove it. All calendars are equal.
- **Files are read from disk on every page load**, and again when the browser window regains focus — edit an `.ics`, reload, and the change shows. Nothing from the file is copied into browser storage.
- This uses the File System Access API (Chrome, Edge): the file *handles* and each calendar's show/hide choice are kept in IndexedDB. After a browser restart Chrome may ask once for read access; a "Giv adgang til filerne" button appears in the menu for that (Chrome can then offer "Allow on every visit").
- Browsers without that API (Firefox, Safari) fall back to a plain file input. Files then last only until the page is reloaded, and the menu says so.
- Status labels: `tom` (the file has no usable events), `mangler` (the file cannot be read, e.g. moved or deleted), `kræver adgang` (waiting for permission). The ☰ button gets a red dot while any calendar is `mangler` or `kræver adgang`.
- Files are not validated; whatever daily events can be read from them are used.

### Printing
Maywater is meant to be the only component on the page, so it owns the page's print setup. Printing is plain CSS — the browser's print dialog also saves as PDF, so no PDF library is needed.

- The months shown on screen are printed side by side, one column each. Day rows fill the page height and line up across months; each month keeps its work-day footer.
- 1–2 months print on one portrait page, 3–6 on one landscape page; more than 6 continue on further landscape pages, 6 per page. The grid always has 2 columns in portrait and 6 in landscape, so a month has the same width on every page whatever the count (1 month = half a portrait page).
- The component writes a single `@page` rule (A4, 10 mm margins) into the document head, and sizes rows from that paper height.
- Text scales with the column width. Navigation, menu, tooltips and the today marker are left out; grey shading prints.
- While printing, the automatic month count is frozen, so the narrower paper does not change which months print.
- "Udskriv…" in the ☰ menu opens the print dialog.

### Calendar format
Standard iCalendar. Each `VEVENT` covers one day or a range (`DTSTART` and `DTEND`, end date exclusive, or `DURATION`; timed events count on the days they touch).

| `CATEGORIES` | Shown as | Work day? |
|---|---|---|
| `NON-WORKING` | Whole row grey | No |
| `PARTIAL-NON-WORKING` | Day label grey (traditional Saturday) | No |
| `OBSERVANCE` | Name only | Yes |

- Nothing is built in — not even weekends. Days not marked by any shown calendar are working days; a month with no marked days shows "Ingen kalenderdata" instead of a count.
- Shading from all shown calendars is grey, with no colour per calendar. If calendars disagree, the strictest wins (`NON-WORKING` > `PARTIAL-NON-WORKING` > `OBSERVANCE`).
- Hovering or focusing a shaded date shows a tooltip listing each reason and its calendar.
- Pressing on a date box (weekday letter and day number) and dragging to another date (in any month shown, in either direction) tints the range and shows a tooltip at the pointer with its work days, both ends included, and the dates. Releasing the pointer or pressing Escape clears it. Works with mouse, pen and touch (pointer events); the count uses the same rules as the monthly totals (`Maywater.workingDaysBetween`).
- Only events with one of the three categories show their name on the row as a day-off or observance name.
- All-day events without a category form a project plan (`Maywater.fillWallCalendar`): two or more dates → activity, one date → milestone. Timed events are not part of the plan. Activities are vertical bars in lanes from the right edge of the column leftwards; lanes are sorted for the whole project (`Maywater.sortLanes`), so a bar keeps its lane across month columns and when changing month; room is only reserved out to the outermost bar shown. The name, after a ▼ in the bar colour, is on the activity's first day, and the hover text of the bar and the ▼ name gives name, work days in the whole activity (`workingDaysBetween`, both ends included) and dates. Milestones show as "▶ Name" (the ▼ turned a quarter turn). Each visible calendar with plan items is a project; up to three (`MAX_PROJECTS`) are drawn, in menu order, in Okabe-Ito vermillion, blue and bluish green (chosen to stay distinct with colour blindness; bars ≥ 3:1 and names ≥ 4.5:1 contrast). Each project has its own block of lanes (project 1 at the right edge), the ☰ menu shows a small square in each project's colour (grey for calendars that are not a drawn project), and a bar's tooltip names its project. A further project is not drawn and is marked "maks. 3 projekter" in the menu. Text in a row stops before the lanes. The plan does not affect work-day counts, and it prints. Examples: `calendars/projekt-2028.ics`, `projekt-flytning-2028.ics`, `projekt-kampagne-2028.ics`.
- Recurring events (`RRULE`, `RDATE`) are ignored by design: blocking many days should take the effort of listing each one. Cancelled events are ignored too.

### Slots
Each day exposes a named slot equal to its date, so the page can add notes:

```html
<maywater-view datetime="2027-12">
  <span slot="2027-12-10">Tandlæge 9:30</span>
</maywater-view>
```

### Script API and events
`addCalendar(fileHandleOrFile)`, `removeCalendar(id)`, `setCalendarVisible(id, visible)`, `reload()`, `ready`, `calendars`, `printLayout`, `shift(months)`, `goToday()`.

### Styling hooks
CSS custom properties `--maywater-text`, `--maywater-muted`, `--maywater-bg`, `--maywater-line`, `--maywater-faint` (weekday letters, day numbers and holiday names), `--maywater-shade`, `--maywater-accent`, `--maywater-range` (tint of a dragged range), `--maywater-week` (week-number watermark), `--maywater-plan` / `--maywater-plan-bar` (project 1 names / bars and ▼ ▶ symbols), `--maywater-plan-2` / `--maywater-plan-bar-2`, `--maywater-plan-3` / `--maywater-plan-bar-3`, and parts `nav`, `menu`, `months`, `month`, `day`. Dark mode and print styles are built in.

The default look follows Edward Tufte's advice on colour and data-ink: warm greys for structure (off-white `#fffff8` background, faint dates, light day-off shading), one accent hue (`#9e1b1b`) for a dragged range, today as an inverted row (black with white text), no box, no column divider and no lines between days, and the ISO week number as a large, very faint watermark (`--maywater-week`, 4.5 %) over each week's Monday–Saturday rows, right of the date column, so Sundays and the dates stay clear. It is SVG text stretched to its box (`preserveAspectRatio="none"`): nearly the rows' full height, at most 0.6 × that height per digit wide, 1em clear of each side; a week split between two months is drawn at full-week size (its Monday may lie before the 1st, its Saturday after the last day) and clipped at the month's edge; a week with only its Sunday in the month gets none. It lies under the rows, so the grey of days off hides it and it shows on workdays only; it takes no pointer events, and prints at 3 %. Plan bars are thin (0.25em in 0.5em lanes), so the plan reads without dominating the days.
