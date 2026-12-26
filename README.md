# Maywater

A month calendar in the traditional Danish layout — one column per month, one row per day, a large faint number for each week, and greyed-out days off — as a single, dependency-free web component that runs straight from your disk.

Maywater is inspired by the paper calendars from [Mayland](https://www.mayland.dk/), the Danish calendar brand — the name is a play on theirs. If you like this layout on paper, [their calendars are in the Mayland webshop](https://www.mayland.dk/collections/kalendere-1). Maywater is an independent hobby project, not affiliated with or endorsed by Mayland. Mayland® is a registered trademark of Mayland-Burde A/S.

[![Three months in Maywater: weekends and holidays shaded, holiday names, faint week numbers, three project plans with coloured activity bars and milestones, and a work-day count under each month](docs/screenshot.png)](https://madsh.github.io/maywater/)

**[Try it in your browser →](https://madsh.github.io/maywater/)** It opens with the Danish 2027–2036 calendar and three example project plans loaded. Add more from the ☰ menu; there are example files in [`calendars/`](calendars/).

- **Offline.** Open `index.html` from Finder or Explorer. No server, no build step, no install.
- **Your days, your files.** Which days are grey comes from ordinary `.ics` calendar files — a national one, your workplace's, your team's. Nothing is built in, not even weekends.
- **Edit and reload.** Calendars are read from disk every time the page loads, so a changed file shows up on the next reload.
- **Prints well.** The months on screen print side by side on A4, and the browser's print dialog can save them as PDF.

## Getting started

1. Open `index.html` in Chrome or Edge.
2. Click ☰ (top right) → **Åbn .ics-fil…** and pick `calendars/dk-2027-2036.ics`, the Danish calendar for 2027–2036.
3. Optionally add `calendars/kontor-2027-12.ics`, a small example "office" calendar, and `calendars/projekt-2028.ics`, an example project plan.
4. Use ‹ and › to move between months, and **I dag** to return to today.

Maywater remembers which files you opened. After a browser restart Chrome may ask once for permission to read them again — click **Giv adgang til filerne** in the ☰ menu.

## On a phone

- Upright, Maywater shows one month; turned sideways, six. Both are fitted to the screen, so there's nothing to scroll and the page stays still when you drag.
- **Swipe left or right** for the next or previous month, and **swipe down** for the menu, which then also has **‹ I dag ›**. Swipe up or tap outside to close it.
- To count work days, press on a date (its weekday letter or number) and drag, as on a computer.
- **Full screen:** in a browser tab, tap the icon in the top right corner. A ☰ button takes its place; swiping down leaves full screen.
- **Larger text:** pinch to zoom, then drag to move around. Dragging works as usual again when zoomed back out.
- **Always without the address bar:** on an iPhone, open the page in Safari, choose **Share → Add to Home Screen** and open Maywater from its icon. It still needs a connection to open.

## Reading the calendar

| You see | Meaning |
|---|---|
| Whole row grey | Day off (Sundays, holidays) |
| Only the day label grey | Partial day off (traditional Saturday, half days) |
| Large, very faint number | ISO week number, over that week's Monday–Saturday (clear of the dates and Sundays; hidden on grey days off). A week split between two months is cut off at the month's edge. |
| Name next to the date | Holiday or observance, e.g. Luciadag |
| Black row with white text (the reverse in dark mode) | Today. If the page has been open since yesterday, reload it to move on. |
| Count under each month | Work days in that month (and how many are left, in the current month). Always in the same place: shorter months leave the missing rows empty. |

Hover over a grey date (or focus it with Tab) to see which calendar made it grey.

To count work days between two dates, press on a date (its weekday letter or number) and drag to the other date, across months if you like. A tooltip next to the pointer shows the number of work days, counting both the first and the last day, and the range is tinted a pale red until you let go (or press Esc). This needs a mouse, pen or finger; there is no keyboard shortcut for it yet.

## Calendar files

Maywater reads standard iCalendar (`.ics`) files. Each event marks one day or a range of days, and its `CATEGORIES` decides how the day looks:

| `CATEGORIES` | Shown as | Work day? |
|---|---|---|
| `NON-WORKING` | Whole row grey | No |
| `PARTIAL-NON-WORKING` | Day label grey | No |
| `OBSERVANCE` | Name only | Yes |

```
BEGIN:VCALENDAR
VERSION:2.0
X-WR-CALNAME:Kontoret
BEGIN:VEVENT
UID:kontor-20271219@example
DTSTAMP:20261129T000000Z
DTSTART;VALUE=DATE:20271219
SUMMARY:Julefrokost
CATEGORIES:PARTIAL-NON-WORKING
END:VEVENT
END:VCALENDAR
```

- `SUMMARY` is the name shown on the day (optional). `X-WR-CALNAME` names the calendar in the menu; otherwise the file name is used.
- A range uses `DTEND` (the end date is not included) or a length, such as `DURATION:P3D` for three days. Timed events count on the days they touch.
- Several calendars can be shown at once — for example a national calendar plus a team calendar. All shading is the same grey; where calendars disagree, the strictest category wins.
- Recurring events (`RRULE`) are ignored on purpose: blocking many days should take the effort of listing each one.
- Events without one of the three categories are a project plan; see below.

### Project plans

An all-day event without `CATEGORIES` is part of a project plan:

- If it covers **two or more dates**, it's an **activity**, drawn as a bar in the project's colour down its days along the right edge of the month (on top of everything else), with **▼ Name** on the first day (the ▼ in the bar colour, the name in a darker shade of the same colour). Overlapping activities get their own lanes. Hover over a bar or the ▼ name to see the activity's name, its number of work days (start and end included) and its dates.
- If it's on a **single date**, it's a **milestone**, shown as **▶ Name** on that day (the activity's ▼ turned a quarter turn): the ▶ in the bar colour, the name in the darker shade. Dates themselves always stay grey.
- Timed events (meetings) are not part of the plan and are not drawn.

Each calendar file with plan events is a **project**. Up to three projects are shown at once, in the order they're listed in ☰: the first in vermillion, the second in blue, the third in bluish green (the Okabe-Ito colours, which stay distinguishable with colour blindness). ☰ shows each project's colour next to its name, and a grey square for the other calendars. Each project keeps its bars together, the first one along the right edge. A fourth project is not drawn and is marked **maks. 3 projekter** in ☰; hide one of the others to show it. Hovering over a bar also names its project, so colour is never the only cue.

The plan doesn't change the work-day counts, and it prints with the rest of the calendar. Any planning tool that can export an `.ics` file works. [`calendars/projekt-2028.ics`](calendars/projekt-2028.ics), [`projekt-flytning-2028.ics`](calendars/projekt-flytning-2028.ics) and [`projekt-kampagne-2028.ics`](calendars/projekt-kampagne-2028.ics) are example plans; an activity looks like this:

```
BEGIN:VEVENT
UID:projekt-20280104-design@maywater
DTSTAMP:20261130T000000Z
DTSTART;VALUE=DATE:20280104
DTEND;VALUE=DATE:20280129
SUMMARY:Design
END:VEVENT
```

The ☰ menu lets you show or hide each calendar, remove it, or see its file name by hovering. A calendar is labelled **tom** if it has no usable events, **mangler** if the file has moved, and **kræver adgang** while waiting for permission.

## Printing

Choose **Udskriv…** in the ☰ menu (or the browser's own Print). The months currently shown are printed side by side, with day rows filling the page and lining up across months:

- 1–2 months print on one A4 portrait page, 3–6 on one A4 landscape page, and more continue on landscape pages of 6 months.
- A month is always half a portrait page or a sixth of a landscape page wide, so one month uses half the paper, three months half a landscape page, and every month has the same width on every page.
- Navigation and menus are left out; grey shading is kept.
- Pick **Save as PDF** in the print dialog for a PDF.

## Using it in your own page

Maywater is meant to be the only thing on its page (it sets the page's print size).

```html
<script src="maywater-view.js" defer></script>
<maywater-view datetime="2027-12"></maywater-view>
```

| Attribute | Meaning |
|---|---|
| `datetime` | First month shown, `YYYY-MM` (default: the current month) |
| `months` | Number of months shown, or `auto` to fit the width (default). On a phone, `auto` shows one month upright and six (half a year) when turned sideways |
| `id` | Views with different ids keep separate calendar lists |

Any element inside with `slot="YYYY-MM-DD"` is shown as a note on that day:

```html
<maywater-view datetime="2027-12">
  <span slot="2027-12-10">Tandlæge 9:30</span>
</maywater-view>
```

Colours can be changed with the CSS custom properties `--maywater-text`, `--maywater-muted`, `--maywater-bg`, `--maywater-line`, `--maywater-faint` (weekday letters, day numbers and holiday names), `--maywater-shade`, `--maywater-accent`, `--maywater-range` (the tint of a dragged range), `--maywater-week` (the week numbers) and `--maywater-plan` / `--maywater-plan-bar` (project 1: activity and milestone names / bars and ▼ ▶ symbols), `--maywater-plan-2` / `--maywater-plan-bar-2` and `--maywater-plan-3` / `--maywater-plan-bar-3` (projects 2 and 3). The full API and design notes are in [docs/architecturedefinition.md](docs/architecturedefinition.md).

## Browser support

| Browser | Status |
|---|---|
| Chrome, Edge | Full support, including remembering files across reloads |
| Firefox, Safari | Works, but files must be opened again after each reload (no File System Access API) |

## Development

```
index.html          demo page
icon.png            Home Screen icon
maywater-view.js    the whole component — one classic script, no dependencies
calendars/          example calendars
docs/               system and architecture definitions, screenshot
test/               tests and their tooling
```

Tests run in Node with jsdom (a development-only dependency):

```
cd test
npm install
npm test            # unit and component tests
npm run scale       # generates a 10-year calendar + 10 team calendars and prints timings
```

## License

Maywater is dedicated to the public domain under [CC0 1.0](LICENSE). No rights are reserved: use, change and share it for any purpose, without asking and without credit.

Mayland® is a registered trademark of Mayland-Burde A/S and is not covered by this dedication.
