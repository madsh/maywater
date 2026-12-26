// SPDX-License-Identifier: CC0-1.0
// Maywater is dedicated to the public domain. See LICENSE.
//
// <maywater-view> — a traditional Danish month calendar as a dependency-free web component.
//
// Made to run offline from file://: one classic script, no modules, no network.
// Calendars are local .ics files the viewer opens from the ☰ menu. They are read
// from disk again on every page load (and when the window regains focus), so
// editing a file and reloading shows the change.
//
// Remembering files across reloads uses the File System Access API (Chrome, Edge):
// file handles and show/hide choices are kept in IndexedDB — never the file text.
// The browser may ask once per session for read access ("Giv adgang" in the menu).
// Browsers without the API (Firefox, Safari) fall back to a plain file input;
// files must then be opened again after a reload.
//
// Usage
//   <script src="maywater-view.js" defer></script>
//   <maywater-view></maywater-view>
//
// Attributes
//   datetime  first month to show, "YYYY-MM" or "YYYY-MM-DD" (default: current month)
//   months    number of months to show, or "auto" to fill the available width (default: auto)
//   id        optional; views with different ids keep separate calendar lists
//
// Printing
//   The months shown are printed side by side, rows filling the page height.
//   1–2 months print on one portrait page, 3–6 on one landscape page, more
//   continue on landscape pages of 6. A month is always 1/2 of a portrait or
//   1/6 of a landscape page wide, so widths match across pages and printouts.
//   Maywater assumes it is the only content on the page: it sets the page's
//   @page size and margins. "Udskriv…" in the ☰ menu opens the print dialog
//   (which can also save as PDF).
//
// Calendars (.ics)
//   Each VEVENT covers one day or a range (DTSTART / DTEND, DTEND exclusive).
//   CATEGORIES:NON-WORKING          day shaded grey, not a work day
//   CATEGORIES:PARTIAL-NON-WORKING  day label shaded grey, not a work day
//   CATEGORIES:OBSERVANCE           name shown, still a work day
//   SUMMARY                         optional name
//   No category, all-day            project plan: two or more dates → activity
//                                   (a bar in a lane), one date → milestone (▶ name).
//                                   Timed events without a category are not drawn.
//   Several calendars can be shown at once; the strictest category wins.
//   Hovering or focusing a shaded date shows which calendar(s) shaded it.
//   Dragging from one date (weekday letter or number) to another shows the work days in between
//   (both ends included) in a tooltip at the pointer.
//   Recurring events (RRULE / RDATE) are ignored by design: blocking many days
//   should take the effort of listing each one.
//
// Slots
//   Any light-DOM child with slot="YYYY-MM-DD" is shown as a note on that day.
//
// API
//   addCalendar(source)              a FileSystemFileHandle or File; resolves to its summary
//   removeCalendar(id)
//   setCalendarVisible(id, visible)
//   reload()                         read every calendar from disk again
//   ready                            promise for the current load / reload
//   calendars                        [{ id, name, fileName, visible, status }]
//                                    status: loading | ok | empty | missing | permission
//   shift(months), goToday()


(() => {
  'use strict';

  // ---------------------------------------------------------------------------
  // Calendar data: pure functions, no DOM. Exposed as globalThis.Maywater.
  // ---------------------------------------------------------------------------

  const KINDS = ['NON-WORKING', 'PARTIAL-NON-WORKING', 'OBSERVANCE'];
  const RANK = { OBSERVANCE: 1, 'PARTIAL-NON-WORKING': 2, 'NON-WORKING': 3 };
  const MAX_EVENT_DAYS = 366;

  /** Local-date key in the form YYYY-MM-DD. */
  function toKey(date) {
    const y = date.getFullYear();
    const m = String(date.getMonth() + 1).padStart(2, '0');
    const d = String(date.getDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
  }

  /** "YYYY-MM" or "YYYY-MM-DD" as a *local* date at the 1st (new Date("…") would be UTC). */
  function parseMonth(value) {
    const match = /^(\d{4})-(\d{1,2})/.exec(value || '');
    if (!match) return null;
    const month = Number(match[2]) - 1;
    if (month < 0 || month > 11) return null;
    return new Date(Number(match[1]), month, 1);
  }

  function addDays(date, days) {
    return new Date(date.getFullYear(), date.getMonth(), date.getDate() + days);
  }

  function isoWeek(date) {
    const copy = new Date(Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()));
    const day = copy.getUTCDay() || 7;
    copy.setUTCDate(copy.getUTCDate() + 4 - day);
    const yearStart = new Date(Date.UTC(copy.getUTCFullYear(), 0, 1));
    return Math.ceil(((copy - yearStart) / 86400000 + 1) / 7);
  }

  function unescapeText(value) {
    return value.replace(/\\([\\;,nN])/g, (_, c) => (c === 'n' || c === 'N' ? '\n' : c));
  }

  /** DATE or DATE-TIME → { at, day, allDay }. "Z" is converted to local; floating/TZID taken as local. */
  function parseDateValue(value) {
    const m = /^(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2})(\d{2})(Z)?)?$/.exec((value || '').trim());
    if (!m) return null;
    const [, y, mo, d, h, mi, s, utc] = m;
    if (h === undefined) {
      const day = new Date(+y, +mo - 1, +d);
      return { at: day, day, allDay: true };
    }
    const at = utc ? new Date(Date.UTC(+y, +mo - 1, +d, +h, +mi, +s)) : new Date(+y, +mo - 1, +d, +h, +mi, +s);
    return { at, day: new Date(at.getFullYear(), at.getMonth(), at.getDate()), allDay: false };
  }

  function toEvent(props) {
    if ((props.STATUS || '').trim().toUpperCase() === 'CANCELLED') return null;
    if ('RRULE' in props || 'RDATE' in props) return null; // no recurring events, by design
    const start = parseDateValue(props.DTSTART);
    if (!start) return null;

    const end = parseDateValue(props.DTEND);
    let last = start.day;
    if (end) {
      const endsAtMidnight = end.allDay || (end.at.getHours() === 0 && end.at.getMinutes() === 0);
      last = endsAtMidnight ? addDays(end.day, -1) : end.day;
      if (last < start.day) last = start.day;
    }

    const categories = (props.CATEGORIES || '').split(',').map((c) => c.trim().toUpperCase());
    const kind = KINDS.find((k) => categories.includes(k)) || null;
    const time = start.allDay
      ? null
      : `${String(start.at.getHours()).padStart(2, '0')}:${String(start.at.getMinutes()).padStart(2, '0')}`;

    return { start: start.day, end: last, time, allDay: start.allDay, kind, name: unescapeText(props.SUMMARY || '').trim() };
  }

  /** iCalendar text → { name, events: [{ start, end, time, kind, name }] }. */
  function parseCalendar(text) {
    // RFC 5545 unfolding: a line starting with space or tab continues the previous one.
    const lines = text.replace(/\r\n|\r/g, '\n').replace(/\n[ \t]/g, '').split('\n');
    const calendar = { name: '', events: [] };
    let props = null;
    let depth = 0; // nested components such as VALARM

    for (const line of lines) {
      if (line === 'BEGIN:VEVENT') {
        props = {};
        depth = 0;
        continue;
      }
      if (line === 'END:VEVENT') {
        const event = props && toEvent(props);
        if (event) calendar.events.push(event);
        props = null;
        continue;
      }
      if (props && line.startsWith('BEGIN:')) depth++;
      if (props && line.startsWith('END:')) depth--;

      const colon = line.indexOf(':');
      if (colon < 0) continue;
      const property = line.slice(0, colon).split(';')[0].toUpperCase();
      const value = line.slice(colon + 1);

      if (!props) {
        if (property === 'X-WR-CALNAME') calendar.name = unescapeText(value).trim();
      } else if (depth === 0 && !(property in props)) {
        props[property] = value;
      }
    }
    return calendar;
  }

  /**
   * Merge calendars ({ name, events }) into a Map of YYYY-MM-DD → { kind, items }.
   * `kind` is the strictest kind any calendar gives the day; `items` lists every
   * event touching the day as { name, time, kind, calendar }.
   */
  function indexDays(calendars) {
    const days = new Map();
    calendars.forEach((calendar, order) => {
      for (const event of calendar.events) {
        if (!event.kind && !event.name) continue;
        let date = event.start;
        for (let n = 0; date <= event.end && n < MAX_EVENT_DAYS; n++, date = addDays(date, 1)) {
          const key = toKey(date);
          let entry = days.get(key);
          if (!entry) days.set(key, (entry = { kind: null, items: [] }));
          if (event.kind && RANK[event.kind] > (RANK[entry.kind] || 0)) entry.kind = event.kind;
          entry.items.push({
            name: event.name,
            time: n === 0 ? event.time : null,
            kind: event.kind,
            calendar: calendar.name || '',
            order,
          });
        }
      }
    });
    for (const entry of days.values()) {
      entry.items.sort((a, b) => a.order - b.order || (a.time || '').localeCompare(b.time || ''));
    }
    return days;
  }

  function parseDays(text) {
    return indexDays([parseCalendar(text)]);
  }

  function isWorkingDay(date, days) {
    const kind = days.get(toKey(date))?.kind;
    return kind !== 'NON-WORKING' && kind !== 'PARTIAL-NON-WORKING';
  }

  /** { total, remaining } work days in a month, or null if no calendar gives the month any kind. */
  function workingDays(year, month, days, from) {
    const prefix = toKey(new Date(year, month, 1)).slice(0, 8);
    const hasData = [...days].some(([key, entry]) => entry.kind && key.startsWith(prefix));
    if (!hasData) return null;

    const last = new Date(year, month + 1, 0).getDate();
    let total = 0;
    let remaining = 0;
    for (let day = 1; day <= last; day++) {
      const date = new Date(year, month, day);
      if (!isWorkingDay(date, days)) continue;
      total++;
      if (from && date >= from) remaining++;
    }
    return { total, remaining };
  }

  /** "YYYY-MM-DD" → local Date. */
  function fromKey(key) {
    const [y, m, d] = key.split('-').map(Number);
    return new Date(y, m - 1, d);
  }

  /** Work days from one date to another, both included, in either order. */
  function workingDaysBetween(a, b, days) {
    const [from, to] = a <= b ? [a, b] : [b, a];
    let count = 0;
    for (let date = from; date <= to; date = addDays(date, 1)) {
      if (isWorkingDay(date, days)) count++;
    }
    return count;
  }

  /**
   * The project plan in calendars ({ name, events }): every all-day event without
   * a category. Spanning two or more dates → activity; one date → milestone.
   * Timed events are not part of the plan.
   */
  function planItems(calendars) {
    const activities = [];
    const milestones = [];
    for (const calendar of calendars) {
      for (const event of calendar.events) {
        if (event.kind || !event.allDay) continue;
        const item = { start: event.start, end: event.end, name: event.name, calendar: calendar.name || '' };
        (event.end > event.start ? activities : milestones).push(item);
      }
    }
    return { activities, milestones };
  }

  /** Give each activity the lowest lane that is free on all its days. Returns { lanes, activities: [{ …, lane }] }. */
  function assignLanes(activities) {
    const sorted = activities
      .map((activity) => ({ ...activity }))
      .sort((a, b) => a.start - b.start || b.end - a.end);
    const laneEnds = [];
    for (const activity of sorted) {
      let lane = laneEnds.findIndex((end) => end < activity.start);
      if (lane < 0) lane = laneEnds.length;
      laneEnds[lane] = activity.end;
      activity.lane = lane;
    }
    return { lanes: laneEnds.length, activities: sorted };
  }

  globalThis.Maywater = {
    KINDS, toKey, fromKey, parseMonth, addDays, isoWeek, parseCalendar, indexDays, parseDays, isWorkingDay, workingDays,
    workingDaysBetween, planItems, assignLanes,
  };

  if (typeof customElements === 'undefined') return; // e.g. Node: data functions only

  // ---------------------------------------------------------------------------
  // Remembered calendars: file handles + visibility in IndexedDB.
  // Replaceable (globalThis.Maywater.handleStore) so tests can use memory instead.
  // ---------------------------------------------------------------------------

  function openDatabase() {
    return new Promise((resolve, reject) => {
      const request = indexedDB.open('maywater-view', 1);
      request.onupgradeneeded = () => request.result.createObjectStore('lists');
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
  }

  const handleStore = {
    async get(key) {
      if (typeof indexedDB === 'undefined') return undefined;
      const db = await openDatabase();
      return new Promise((resolve, reject) => {
        const request = db.transaction('lists').objectStore('lists').get(key);
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });
    },
    async set(key, value) {
      if (typeof indexedDB === 'undefined') return;
      const db = await openDatabase();
      return new Promise((resolve, reject) => {
        const transaction = db.transaction('lists', 'readwrite');
        transaction.objectStore('lists').put(value, key);
        transaction.oncomplete = () => resolve();
        transaction.onerror = () => reject(transaction.error);
      });
    },
  };
  globalThis.Maywater.handleStore = handleStore;

  // ---------------------------------------------------------------------------
  // The <maywater-view> element
  // ---------------------------------------------------------------------------

  // UI text (Danish). Dates and month names come from Intl in the same language.
  const LANG = 'da';
  const strings = {
    previous: 'Forrige måned', next: 'Næste måned', today: 'I dag',
    workday: 'arbejdsdag', workdays: 'arbejdsdage', left: 'tilbage', noData: 'Ingen kalenderdata',
    menu: 'Kalendere', open: 'Åbn .ics-fil…', print: 'Udskriv…', remove: 'Fjern', fullScreen: 'Fuld skærm',
    empty: 'Ingen kalendere endnu.',
    hint: 'Filerne læses igen, når siden genindlæses.',
    hintNoHandles: 'Denne browser kan ikke huske filer – åbn dem igen efter genindlæsning.',
    grant: 'Giv adgang til filerne', saveError: 'Kunne ikke huske kalenderne i denne browser.',
    status: { loading: '…', empty: 'tom', missing: 'mangler', permission: 'kræver adgang' },
    tooManyProjects: 'maks. 3 projekter',
    kinds: { 'NON-WORKING': 'Fridag', 'PARTIAL-NON-WORKING': 'Delvis fridag' },
  };

  const MAX_MONTHS = 12;
  const MAX_PROJECTS = 3;
  // A phone turned sideways (touch screen, landscape, at most 500px tall) shows half a year.
  const PHONE_LANDSCAPE = '(pointer: coarse) and (orientation: landscape) and (max-height: 500px)';
  const PHONE_LANDSCAPE_MONTHS = 6;
  const isPhoneLandscape = () => Boolean(globalThis.matchMedia?.(PHONE_LANDSCAPE).matches);
  // Any phone (touch screen, narrow either way): no buttons; swipe to navigate.
  const PHONE = '(pointer: coarse) and (max-width: 500px), (pointer: coarse) and (max-height: 500px)';
  const isPhone = () => Boolean(globalThis.matchMedia?.(PHONE).matches);
  // A phone held upright: the month is fitted to the screen height, so it needs no scrolling.
  const PHONE_PORTRAIT = '(pointer: coarse) and (orientation: portrait) and (max-width: 500px)';
  const isPhonePortrait = () => Boolean(globalThis.matchMedia?.(PHONE_PORTRAIT).matches);
  // Opened from the Home Screen: already without the browser's bars.
  const isInstalled = () => Boolean(globalThis.matchMedia?.('(display-mode: standalone)').matches || navigator.standalone);
  const isZoomed = () => (window.visualViewport?.scale ?? 1) > 1.01; // pinched larger
  const ROWS = 31; // rows in the longest month; every month gets the same row height
  const SWIPE = 50; // px a finger must travel, mostly in one direction, to count as a swipe
  const A4 = ['210mm', '297mm']; // short and long side
  const PRINT_MARGIN = '10mm';
  const MIN_MONTH_WIDTH_EM = 13;

  const style = `
    :host {
      /* Tufte-style: warm greys for structure, one accent hue for what you track. */
      --maywater-text: #111;
      --maywater-muted: #555;
      --maywater-bg: #fffff8;
      --maywater-line: #e2e2dc;
      --maywater-faint: #6a6a6a; /* ≥ 4.5:1, also on the grey of days off */
      --maywater-shade: #eeeee8;
      --maywater-accent: #9e1b1b;
      --maywater-range: rgb(158 27 27 / 0.08);
      --maywater-week: rgb(0 0 0 / 0.045);
      /* Up to three projects, from the Okabe-Ito palette (distinct with colour
         blindness): vermillion, blue, bluish green. Bars ≥ 3:1, names ≥ 4.5:1. */
      --maywater-plan: #a33f00;
      --maywater-plan-bar: #d55e00;
      --maywater-plan-2: #005a8c;
      --maywater-plan-bar-2: #0072b2;
      --maywater-plan-3: #00704f;
      --maywater-plan-bar-3: #009e73;
      display: block;
      font-family: Verdana, Geneva, sans-serif;
      color: var(--maywater-text);
    }
    @media (prefers-color-scheme: dark) {
      :host {
        --maywater-text: #ddd;
        --maywater-muted: #aaa;
        --maywater-bg: #161616;
        --maywater-line: #2e2e2e;
        --maywater-faint: #8b8b8b;
        --maywater-shade: #232323;
        --maywater-accent: #d46a6a;
        --maywater-range: rgb(212 106 106 / 0.15);
        --maywater-week: rgb(255 255 255 / 0.045);
        --maywater-plan: #f09a5e;
        --maywater-plan-bar: #e8803a;
        --maywater-plan-2: #6bbcec;
        --maywater-plan-bar-2: #4aa3df;
        --maywater-plan-3: #4cc79f;
        --maywater-plan-bar-3: #2fb88c;
      }
    }
    :host([hidden]) { display: none; }

    button {
      font: inherit;
      font-size: 0.85em;
      color: inherit;
      background: var(--maywater-bg);
      border: 1px solid var(--maywater-line);
      border-radius: 4px;
      padding: 0.25em 0.75em;
      cursor: pointer;
    }
    button:hover { background: var(--maywater-shade); }
    :focus-visible { outline: 2px solid var(--maywater-accent); outline-offset: 1px; }

    /* Navigation and calendar menu */
    nav {
      position: relative;
      display: flex;
      gap: 0.25em;
      margin-bottom: 0.75em;
    }
    .burger {
      position: relative;
      display: grid;
      place-items: center;
      padding: 0.25em 0.5em;
      margin-left: auto;
    }
    .burger svg { width: 1em; height: 1em; display: block; }
    .burger.attention::after {
      content: '';
      position: absolute;
      top: -0.2em;
      right: -0.2em;
      width: 0.5em;
      height: 0.5em;
      border-radius: 50%;
      background: var(--maywater-accent);
    }
    .panel {
      position: absolute;
      top: calc(100% + 0.25em);
      right: 0;
      z-index: 3;
      box-sizing: border-box;
      width: min(22em, 100%);
      padding: 0.75em;
      font-size: 0.85em;
      background: var(--maywater-bg);
      border: 1px solid var(--maywater-line);
      border-radius: 6px;
      box-shadow: 0 4px 16px rgb(0 0 0 / 0.2);
    }
    .panel[hidden], .panel [hidden] { display: none; }
    .panel .phone-only { display: none; } /* the nav buttons, which phones don't show */
    .panel h3 { margin: 0 0 0.5em; font-size: 1em; }
    .cals { list-style: none; margin: 0 0 0.75em; padding: 0; }
    .cals li { display: flex; align-items: center; gap: 0.25em; padding: 0.15em 0; }
    .cals label { flex: 1; min-width: 0; display: flex; align-items: center; gap: 0.4em; cursor: pointer; }
    .cals .cal-name { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    /* Legend: a small square next to each calendar's name, in its project's colour or grey. */
    .cals .swatch { flex: none; width: 0.6em; height: 1em; fill: var(--bar); }
    .cals .swatch.other { fill: var(--maywater-faint); } /* calendars that are not a drawn project: grey */
    .cals .status { flex: none; font-size: 0.85em; color: var(--maywater-muted); }
    .cals .status:empty { display: none; }
    .cals .status.problem { color: var(--maywater-accent); }
    .cals .remove { border: 0; padding: 0.1em 0.4em; color: var(--maywater-muted); }
    .panel .actions { display: flex; flex-wrap: wrap; gap: 0.4em; }
    .panel .actions button { font-size: 1em; }
    .panel p { margin: 0 0 0.75em; color: var(--maywater-muted); }
    .panel p:empty { display: none; }
    .panel .message { color: var(--maywater-accent); }
    .panel .hint { margin: 0.75em 0 0; font-size: 0.9em; }

    /* Phones: swipe left/right for months, swipe down for the menu, which then
       also offers ‹ I dag › for those who can't swipe. */
    @media ${PHONE} {
      /* Out of sight, but still there for VoiceOver, which can't swipe the page. */
      nav > button, nav > .burger {
        position: absolute;
        width: 1px;
        height: 1px;
        padding: 0;
        border: 0;
        overflow: hidden;
        clip-path: inset(50%);
      }
      nav { margin-bottom: 0; }
      /* The page is held still, so a menu taller than the screen scrolls by itself. */
      .panel { position: fixed; top: 0.5em; left: 0.5em; right: 0.5em; width: auto; max-height: calc(100dvh - 1em); overflow-y: auto; overscroll-behavior: contain; touch-action: pan-y; }
      .panel .phone-only { display: inline-block; min-width: 44px; }
      /* Apple's touch sizes: 44px, or the 28px minimum and a little more sideways, where height is scarce. */
      .panel { --touch: 44px; }
      .cals li { padding: 0; }
      .cals label, .panel .actions button { min-height: var(--touch); }
      .cals input { width: 1.4em; height: 1.4em; }
      .cals .remove { min-width: 44px; min-height: var(--touch); }
      /* ☰ in the corner whenever the full-screen icon isn't there, so everything can be
         reached by tapping. In full screen a swipe down belongs to Safari: it leaves. */
      nav.full > .burger {
        display: flex;
        justify-content: flex-end;
        position: fixed;
        top: 0;
        right: 0;
        z-index: 2;
        width: 44px;
        height: 44px;
        padding: 6px 8px;
        color: var(--maywater-muted);
        background: none;
        overflow: visible;
        clip-path: none;
      }
    }

    @media ${PHONE_LANDSCAPE} { .panel { --touch: 32px; } }

    /* Phones in a browser tab: go full screen. A 44px target in the corner, with the
       icon itself beside the month heading, clear of the days. */
    .full-screen {
      position: fixed;
      top: 0;
      right: 0;
      z-index: 2;
      width: 44px;
      height: 44px;
      padding: 6px 8px;
      display: flex;
      justify-content: flex-end;
      color: var(--maywater-muted);
      background: none;
      border: 0;
    }
    .full-screen[hidden] { display: none; }
    .full-screen svg { width: 14px; height: 14px; }
    @media ${PHONE_LANDSCAPE} { /* the heading is smaller here */
      .full-screen, nav.full > .burger { padding: 4px 8px; }
      .full-screen svg, nav.full > .burger svg { width: 10px; height: 10px; }
    }

    /* Months */
    .months {
      display: grid;
      grid-template-columns: repeat(auto-fill, minmax(min(100%, ${MIN_MONTH_WIDTH_EM}em), 1fr));
      gap: 1.5em 1em;
      align-items: start;
      --row: 1.6em; /* one day's height */
    }
    /* Phones: rows sized so whole months fit the screen (set by #fitToViewport);
       screen only, so printing keeps its own row heights. */
    @media screen {
      .months.fit { --row: var(--fit-row); }
      .months.fit ol > li { height: var(--fit-row); min-height: 0; line-height: var(--fit-row); }
      .months.fit .note { line-height: var(--fit-row); }
      .months.fit .symbol svg { margin-top: -0.5em; } /* taller than a tight row: don't let it push the name down */
    }
    /* A phone turned sideways: six months across, text scaled so they fit the width. */
    .months.phone-landscape {
      grid-template-columns: repeat(${PHONE_LANDSCAPE_MONTHS}, minmax(0, 1fr));
      font-size: min(1em, calc((100vw - 2.5rem) / ${PHONE_LANDSCAPE_MONTHS * MIN_MONTH_WIDTH_EM + PHONE_LANDSCAPE_MONTHS - 1}));
    }
    h2 {
      margin: 0 0 0.25em;
      font-size: 1em;
      font-weight: bold;
      text-align: center;
    }
    ol {
      list-style: none;
      margin: 0;
      padding: 0;
      background: var(--maywater-bg);
    }
    /* Little ink: no box, no column divider and no lines between days; weeks
       are marked by the faint week numbers. All rows are the same height, so
       they line up across months. */
    ol > li {
      position: relative;
      display: flex;
      align-items: stretch;
      min-height: var(--row);
      line-height: var(--row);
      /* Keep text clear of the plan lanes along the right edge. */
      padding-right: calc(var(--plan-lanes, 0) * 0.5em);
    }
    /* Week numbers: one large, very faint number per week, centred over that
       week's rows and across the column, under the rows (so hidden on grey days
       off); it never takes the pointer. A week split with another month keeps its
       full-week size and is clipped at the month's edge. */
    /* Months shorter than 31 days leave the missing rows empty, so the work-day totals
       line up. (A border: outside the week numbers' box, and it can't collapse like a margin.) */
    .days { position: relative; border-bottom: calc(var(--missing, 0) * var(--row)) solid transparent; }
    /* Under the rows: the grey of days off covers them, so they show on workdays only. */
    .weeks { position: absolute; inset: 0; pointer-events: none; z-index: 0; overflow: hidden; } /* clips split weeks */
    .days > ol { position: relative; z-index: 1; background: transparent; }
    .week-mark {
      position: absolute;
      left: 2.7em; /* clear of the date column (.label: 2.1em + padding) */
      right: 0;
      top: calc(var(--from) / var(--rows) * 100%);
      height: calc(var(--count) / var(--rows) * 100%);
      container-type: size;
      display: flex;
      align-items: center;
      justify-content: center;
      overflow: hidden;
    }
    /* The number is an SVG stretched to its box: nearly the week's full height,
       at most 0.6 × that height per digit wide, and 1em clear of each side. */
    .week-mark svg {
      height: 88cqh;
      width: min(calc(100cqw - 2em), calc(var(--digits) * 0.6 * 88cqh));
      fill: var(--maywater-week);
      overflow: visible;
    }
    .label {
      display: flex;
      flex: none;
      width: 2.1em; /* weekday letter and day number, close together */
      padding: 0 0.3em;
    }
    .wd { flex: 1; text-decoration: none; }
    .wd, .num { font-size: 0.85em; }
    .num { text-align: right; }
    .note {
      flex: 1;
      min-width: 0;
      padding: 0 0.3em;
      font-size: 0.75em;
      line-height: 2.13em;
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    }
    .note ::slotted(*) { color: var(--maywater-muted); margin-left: 0.4em; }
    .wd, .num, .name { color: var(--maywater-faint); }

    /* PARTIAL-NON-WORKING: only the day label is shaded. */
    .partial .label { background: var(--maywater-shade); }
    /* NON-WORKING: the whole row is shaded. */
    .off { background: var(--maywater-shade); }
    /* Close the hairline seam a PDF viewer may draw between two grey rows. */
    .off:has(+ .off) { box-shadow: 0 1px 0 var(--maywater-shade); }
    /* Today: the whole row inverted (black with white text; the reverse in dark mode).
       Symbols and bars keep their project colour. Not printed. */
    @media screen {
      li.today { background: var(--maywater-text); }
      li.today.in-range { background-color: var(--maywater-muted); }
      li.today .label { background: none; }
      li.today :is(.wd, .num, .note, .name, .plan-name), li.today .note ::slotted(*) { color: var(--maywater-bg); }
    }

    /* Source tooltip on shaded dates */
    .label[tabindex] { cursor: help; }
    .label:focus-visible { outline-offset: -2px; }
    .tip {
      display: none;
      position: absolute;
      left: 0;
      top: 100%;
      z-index: 3; /* above the plan bars */
      width: max-content;
      max-width: 20em;
      padding: 0.4em 0.6em;
      font-size: 0.75em;
      line-height: 1.4;
      font-weight: normal;
      white-space: normal;
      color: var(--maywater-text);
      background: var(--maywater-bg);
      border: 1px solid var(--maywater-line);
      border-radius: 4px;
      box-shadow: 0 2px 8px rgb(0 0 0 / 0.2);
    }
    .label:hover .tip, .label:focus .tip { display: block; }
    .tip strong { display: block; margin-bottom: 0.2em; }
    .tip ul { margin: 0; padding: 0 0 0 1em; }
    .tip .src { color: var(--maywater-muted); }

    /* Project plan: one lane per overlapping activity, from the right edge of the
       column leftwards. A bar runs down an activity's days with rounded ends. */
    .plan {
      position: absolute;
      top: 0;
      bottom: 0;
      right: 0.1em;
      width: 0;
    }
    .bar {
      position: absolute;
      top: 0;
      bottom: 0;
      right: calc(var(--lane) * 0.5em);
      width: 0.5em;
      z-index: 2; /* the top layer, above the rows */
    }
    .bar::before {
      content: '';
      position: absolute;
      top: 0;
      bottom: 0;
      left: 0.125em;
      width: 0.25em;
      background: var(--bar);
    }
    .bar.first::before { top: 0.3em; border-top-left-radius: 0.125em; border-top-right-radius: 0.125em; }
    .bar.last::before { bottom: 0.3em; border-bottom-left-radius: 0.125em; border-bottom-right-radius: 0.125em; }
    /* Project colours: --name for activity and milestone names, --bar for bars and the ▼ / ▶ symbols. */
    .bar, .plan-name, .swatch { --name: var(--maywater-plan); --bar: var(--maywater-plan-bar); }
    .p2 { --name: var(--maywater-plan-2); --bar: var(--maywater-plan-bar-2); }
    .p3 { --name: var(--maywater-plan-3); --bar: var(--maywater-plan-bar-3); }
    .plan-name { color: var(--name); }
    /* ▼ before an activity's name, ▶ (the same triangle turned) before a milestone's:
       inline SVG on the same 6×10 box (see planSymbol), centred on the capitals'
       midline. The character itself is kept for copying and screen readers but not shown. */
    .plan-name .symbol { color: var(--bar); }
    .plan-name .symbol svg {
      /* 1.75 × a capital letter's height, 6:10 like one, centred on the
         capitals' midline. */
      height: 1.28em; /* 1.75 × Verdana's cap height, for browsers without the cap unit */
      height: 1.75cap;
      aspect-ratio: 6 / 10;
      width: auto;
      margin-right: 0.1em;
      vertical-align: -0.375cap;
      fill: currentColor;
    }
    /* Lift the ▼ (it fills the lower half of the box) so its centre is on the midline too. */
    .plan-name:not(.milestone) .symbol svg { vertical-align: 0.0625cap; }
    .plan-name .symbol .sr {
      position: absolute;
      width: 1px;
      height: 1px;
      overflow: hidden;
      clip-path: inset(50%);
      white-space: nowrap;
    }
    /* Activity and milestone names share the darker name colour (readable text,
       ≥ 4.5:1); the ▼ and ▶ share the bar colour. Dates never change colour. */

    /* Drag from one date box (weekday letter and number) to another: the range is tinted (not grey, which
       means a day off) and a tooltip at the cursor counts its work days. */
    .label { cursor: crosshair; user-select: none; -webkit-user-select: none; touch-action: none; }
    .selecting { cursor: crosshair; user-select: none; -webkit-user-select: none; }
    .selecting .tip { display: none !important; }
    li.in-range { background-image: linear-gradient(var(--maywater-range), var(--maywater-range)); }
    li.in-range.partial .label { background-image: linear-gradient(var(--maywater-range), var(--maywater-range)); }
    .range-tip {
      position: fixed;
      z-index: 4;
      pointer-events: none;
      padding: 0.4em 0.6em;
      font-size: 0.75em;
      line-height: 1.4;
      white-space: nowrap;
      color: var(--maywater-text);
      background: var(--maywater-bg);
      border: 1px solid var(--maywater-line);
      border-radius: 4px;
      box-shadow: 0 2px 8px rgb(0 0 0 / 0.2);
    }
    .range-tip[hidden] { display: none; }
    .range-tip strong { display: block; }
    .range-tip .src { color: var(--maywater-muted); }

    .summary {
      margin: 0.3em 0 0;
      font-size: 0.8em;
      text-align: center;
      color: var(--maywater-muted);
    }

    /* Print: the months shown side by side, day rows filling the page height
       and lining up across months. Page size is set by the component (@page). */
    @media print {
      nav, .full-screen, .tip, .range-tip { display: none !important; }
      li.in-range, li.in-range.partial .label { background-image: none; }
      :host {
        --maywater-text: #000;
        --maywater-muted: #444;
        --maywater-bg: #fff;
        --maywater-shade: #e4e4e4;
        --maywater-line: #c4c4c4;
        --maywater-faint: #6e6e6e;
        --maywater-accent: #9e1b1b;
        --maywater-week: rgb(0 0 0 / 0.03); /* paper shows it stronger than a screen */
        print-color-adjust: exact;
        -webkit-print-color-adjust: exact;
      }
      .months {
        grid-template-columns: repeat(var(--print-columns, 1), minmax(0, 1fr));
        gap: 0 4mm;
        /* printable height (set from paper size) minus heading and footer, 31 rows */
        --row: calc((var(--print-height, 277mm) - 14mm) / 31);
      }
      section {
        container-type: inline-size;
        break-inside: avoid;
      }
      h2 {
        height: 7mm;
        margin: 0;
        font-size: clamp(9pt, 6cqi, 16pt);
        line-height: 7mm;
      }
      ol > li {
        box-sizing: border-box;
        min-height: 0;
        height: var(--row);
        line-height: 1;
        font-size: clamp(6pt, 5cqi, 12pt);
      }
      .label, .note { display: flex; align-items: center; }
      .weeks { font-size: clamp(6pt, 5cqi, 12pt); } /* as the rows, so the week numbers clear the dates */
      .note { line-height: 1; }
      .name { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; line-height: 1.3; }
      .summary {
        height: 5mm;
        margin: 0;
        font-size: clamp(6pt, 4cqi, 9pt);
        line-height: 5mm;
      }
    }
  `;

  const shellTemplate = document.createElement('template');
  shellTemplate.innerHTML = `
    <style>${style}</style>
    <nav part="nav">
      <button type="button" data-action="previous">‹</button>
      <button type="button" data-action="today"></button>
      <button type="button" data-action="next">›</button>
      <button type="button" class="burger" data-action="menu" aria-expanded="false" aria-controls="panel">
        <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M2 4h12M2 8h12M2 12h12" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/></svg>
      </button>
      <div class="panel" id="panel" part="menu" hidden>
        <h3></h3>
        <ul class="cals"></ul>
        <p class="empty"></p>
        <p class="message" role="status"></p>
        <div class="actions">
          <button type="button" class="grant" data-action="grant" hidden></button>
          <button type="button" class="phone-only previous-action" data-action="previous">‹</button>
          <button type="button" class="phone-only today-action" data-action="today"></button>
          <button type="button" class="phone-only next-action" data-action="next">›</button>
          <button type="button" class="open" data-action="open"></button>
          <button type="button" class="print" data-action="print"></button>
        </div>
        <input type="file" accept=".ics,text/calendar" multiple hidden>
        <p class="hint"></p>
      </div>
    </nav>
    <div class="months" part="months" aria-live="polite"></div>
    <button type="button" class="full-screen" hidden>
      <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M2 6V2h4M10 2h4v4M14 10v4h-4M6 14H2v-4" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg>
    </button>
    <div class="range-tip" hidden><strong></strong><span class="src"></span></div>
  `;

  const monthTemplate = document.createElement('template');
  monthTemplate.innerHTML = `
    <section part="month">
      <h2></h2>
      <div class="days">
        <ol></ol>
        <div class="weeks" aria-hidden="true"></div>
      </div>
      <p class="summary"></p>
    </section>
  `;

  const dayTemplate = document.createElement('template');
  dayTemplate.innerHTML = `
    <li part="day">
      <span class="label"><abbr class="wd"></abbr><time class="num"></time></span>
      <span class="note"><span class="name"></span><slot></slot></span>
      <span class="plan"></span>
    </li>
  `;

  const calendarRowTemplate = document.createElement('template');
  calendarRowTemplate.innerHTML = `
    <li>
      <label><input type="checkbox"><span class="cal-name"></span></label>
      <span class="status"></span>
      <button type="button" class="remove" data-action="remove">✕</button>
    </li>
  `;

  function newId() {
    return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
  }

  function thisMonth() {
    const now = new Date();
    return new Date(now.getFullYear(), now.getMonth(), 1);
  }

  // Plan symbols as inline SVG on the same 6×10 box (a capital letter's
  // proportions): ▼ before an activity (6 wide, 5 tall), ▶ for a milestone — the
  // same triangle turned a quarter turn, centred on the box — and ■ for the ☰ legend.
  const SYMBOL_PATHS = { '▼': 'M0 5H6L3 10Z', '▶': 'M0.5 2 5.5 5 0.5 8Z', '■': 'M0 2H6V8H0Z' };
  const SVG = 'http://www.w3.org/2000/svg';

  /** <span class="symbol"><svg>…</svg><span class="sr">▶</span></span>: drawn as the shape, read and copied as the character. */
  function planSymbol(character) {
    const mark = document.createElement('span');
    mark.className = 'symbol';
    const svg = document.createElementNS(SVG, 'svg');
    svg.setAttribute('viewBox', '0 0 6 10');
    svg.setAttribute('aria-hidden', 'true');
    const path = document.createElementNS(SVG, 'path');
    path.setAttribute('d', SYMBOL_PATHS[character]);
    svg.appendChild(path);
    const text = document.createElement('span');
    text.className = 'sr';
    text.textContent = character;
    mark.append(svg, text);
    return mark;
  }

  /**
   * A week number as SVG text that stretches to fill its box: the viewBox is the
   * digits' own box (cap height × width), drawn with preserveAspectRatio="none".
   */
  function weekNumber(week) {
    const digits = String(week);
    const DIGIT = 70; // advance per digit, in a 100-unit font
    const CAP = 73; // Verdana's cap height, in a 100-unit font
    const svg = document.createElementNS(SVG, 'svg');
    svg.setAttribute('viewBox', `0 -${CAP} ${digits.length * DIGIT} ${CAP}`);
    svg.setAttribute('preserveAspectRatio', 'none');
    svg.style.setProperty('--digits', digits.length);
    const text = document.createElementNS(SVG, 'text');
    text.setAttribute('x', '0');
    text.setAttribute('y', '0');
    text.setAttribute('font-size', '100');
    text.setAttribute('font-weight', 'bold');
    text.setAttribute('textLength', digits.length * DIGIT);
    text.setAttribute('lengthAdjust', 'spacingAndGlyphs');
    text.textContent = digits;
    svg.appendChild(text);
    return svg;
  }

  function capitalize(text) {
    return text.charAt(0).toLocaleUpperCase() + text.slice(1);
  }

  class MaywaterView extends HTMLElement {
    static observedAttributes = ['datetime', 'months', 'id'];

    #start = null;
    #autoCount = 1;
    #phoneLandscape = false;
    #resizeObserver = null;
    // [{ id, handle, file, fileName, visible, status, calendar }]
    // handle: FileSystemFileHandle (remembered) — or file: File (this session only)
    #records = [];
    #days = new Map();
    // Projects: visible calendars with plan items, in menu order, at most MAX_PROJECTS.
    // [{ id, name, activities, milestones }]; #extraProjects: ids of the ones left out.
    #projects = [];
    #extraProjects = new Set();
    #message = '';
    #ready = Promise.resolve();
    // Outside the bar and its menu — the months count as outside (on a phone they fill the screen).
    #onDocumentClick = (event) => {
      if (!event.composedPath().includes(this.shadowRoot.querySelector('nav'))) this.#toggleMenu(false);
    };
    #onFocus = () => this.reload();
    #touch = null; // { x, y, opensMenu, onDate, scrollsMenu } while a finger is down (phones)
    #printing = false;
    #onBeforePrint = () => { this.#printing = true; };
    #onAfterPrint = () => { this.#printing = false; };
    #onFullScreenChange = () => this.#updateFullScreen();
    #onWindowResize = () => this.#fitToViewport(); // e.g. the address bar showing or hiding
    // Drag from a date box: { from, to, pointerId } with YYYY-MM-DD keys, or null.
    #range = null;
    #onRangeMove = (event) => this.#moveRange(event);
    #onRangeEnd = (event) => {
      if (event.type === 'keydown' && event.key !== 'Escape') return;
      if (event.pointerId !== undefined && event.pointerId !== this.#range?.pointerId) return;
      this.#endRange();
    };

    constructor() {
      super();
      this.attachShadow({ mode: 'open' });
      this.shadowRoot.appendChild(shellTemplate.content.cloneNode(true));
      const nav = this.shadowRoot.querySelector('nav');

      nav.addEventListener('click', (event) => {
        const button = event.target.closest('button');
        if (!button) return;
        const action = button.dataset.action;
        if (action === 'previous') this.shift(-1);
        if (action === 'next') this.shift(1);
        if (action === 'today') {
          this.goToday();
          if (button.closest('.panel')) this.#toggleMenu(false);
        }
        if (action === 'menu') this.#toggleMenu();
        if (action === 'open') this.#pickFiles();
        if (action === 'grant') this.#grantAccess();
        if (action === 'print') {
          this.#toggleMenu(false);
          window.print();
        }
        if (action === 'remove') this.removeCalendar(button.closest('li').dataset.id);
      });

      nav.addEventListener('change', (event) => {
        const input = event.target;
        if (input.type === 'checkbox') this.setCalendarVisible(input.closest('li').dataset.id, input.checked);
        if (input.type === 'file') {
          const files = [...input.files];
          input.value = '';
          this.#ready = files.reduce((done, file) => done.then(() => this.addCalendar(file)), Promise.resolve());
        }
      });

      const months = this.shadowRoot.querySelector('.months');
      months.addEventListener('pointerdown', (event) => this.#startRange(event));
      months.addEventListener('selectstart', (event) => {
        if (this.#range) event.preventDefault();
      });

      const fullScreen = this.shadowRoot.querySelector('.full-screen');
      fullScreen.setAttribute('aria-label', strings.fullScreen);
      fullScreen.title = strings.fullScreen;
      // Browsers only allow this from a tap. If refused, the icon just stays.
      fullScreen.addEventListener('click', () => document.documentElement.requestFullscreen().catch(() => {}));

      this.addEventListener('touchstart', (event) => this.#touchStart(event), { passive: true });
      this.addEventListener('touchend', (event) => this.#touchEnd(event), { passive: true });

      this.shadowRoot.addEventListener('keydown', (event) => {
        if (event.key === 'Escape' && !this.#panel.hidden) {
          this.#toggleMenu(false);
          this.shadowRoot.querySelector('.burger').focus();
        }
      });
    }

    connectedCallback() {
      this.#resizeObserver ??= new ResizeObserver(() => this.#updateAutoCount());
      this.#resizeObserver.observe(this);
      document.addEventListener('click', this.#onDocumentClick);
      window.addEventListener('focus', this.#onFocus);
      window.addEventListener('beforeprint', this.#onBeforePrint);
      window.addEventListener('afterprint', this.#onAfterPrint);
      window.addEventListener('resize', this.#onWindowResize);
      window.visualViewport?.addEventListener('resize', this.#onWindowResize); // pinching
      document.addEventListener('fullscreenchange', this.#onFullScreenChange);
      this.#restore();
      // Phones: a swipe down at the top opens the menu, so keep the browser's
      // pull-to-refresh out of the way. Maywater owns its page, as with @page.
      if (!document.getElementById('maywater-view-touch')) {
        const touch = document.createElement('style');
        touch.id = 'maywater-view-touch';
        touch.textContent = `@media ${PHONE} { html { overscroll-behavior-y: contain; } }`;
        document.head.appendChild(touch);
      }
    }

    disconnectedCallback() {
      this.#resizeObserver?.disconnect();
      document.removeEventListener('click', this.#onDocumentClick);
      window.removeEventListener('focus', this.#onFocus);
      window.removeEventListener('beforeprint', this.#onBeforePrint);
      window.removeEventListener('afterprint', this.#onAfterPrint);
      window.removeEventListener('resize', this.#onWindowResize);
      window.visualViewport?.removeEventListener('resize', this.#onWindowResize);
      document.removeEventListener('fullscreenchange', this.#onFullScreenChange);
      document.documentElement.style.touchAction = '';
      this.#endRange();
    }

    attributeChangedCallback(name) {
      if (!this.isConnected) return;
      if (name === 'id') this.#restore();
      else this.render();
    }

    // --- Calendars -----------------------------------------------------------

    get #storageKey() {
      return `${this.id || 'default'}:calendars`;
    }

    get #panel() {
      return this.shadowRoot.querySelector('.panel');
    }

    get #canRemember() {
      return typeof window.showOpenFilePicker === 'function';
    }

    /** Resolves when the current load, reload or add has finished. */
    get ready() {
      return this.#ready;
    }

    get calendars() {
      return this.#records.map((r) => ({
        id: r.id,
        name: r.calendar?.name || r.fileName,
        fileName: r.fileName,
        visible: r.visible,
        status: r.status,
      }));
    }

    /** Add a FileSystemFileHandle (remembered) or File (this session only). Re-adding the same file is a no-op. */
    async addCalendar(source) {
      const isHandle = typeof source.getFile === 'function';
      let record = null;
      for (const r of this.#records) {
        const same = isHandle
          ? Boolean(r.handle && (await r.handle.isSameEntry?.(source)))
          : !r.handle && r.fileName === source.name;
        if (same) record = r;
      }
      if (!record) {
        record = { id: newId(), handle: null, file: null, fileName: source.name, visible: true, status: 'loading', calendar: null };
        this.#records.push(record);
      }
      if (isHandle) record.handle = source;
      else record.file = source;

      await this.#read(record);
      this.#commit();
      return this.calendars.find((c) => c.id === record.id);
    }

    removeCalendar(id) {
      this.#records = this.#records.filter((r) => r.id !== id);
      this.#commit();
    }

    setCalendarVisible(id, visible) {
      const record = this.#records.find((r) => r.id === id);
      if (!record) return;
      record.visible = Boolean(visible);
      this.#commit();
    }

    /** Read every calendar from disk again. */
    reload() {
      this.#ready = Promise.all(this.#records.map((r) => this.#read(r))).then(() => this.#changed());
      return this.#ready;
    }

    /** Read one calendar's file. Never throws; the outcome is in record.status. */
    async #read(record, { ask = false } = {}) {
      try {
        let file = record.file;
        if (record.handle) {
          let permission = (await record.handle.queryPermission?.({ mode: 'read' })) ?? 'granted';
          if (permission !== 'granted' && ask) permission = await record.handle.requestPermission({ mode: 'read' });
          if (permission !== 'granted') {
            record.status = 'permission';
            return;
          }
          file = await record.handle.getFile();
        }
        record.calendar = parseCalendar(await file.text());
        record.status = record.calendar.events.length ? 'ok' : 'empty';
      } catch {
        record.calendar = null;
        record.status = 'missing';
      }
    }

    #pickFiles() {
      if (!this.#canRemember) {
        this.shadowRoot.querySelector('input[type=file]').click();
        return;
      }
      this.#ready = (async () => {
        let handles;
        try {
          handles = await window.showOpenFilePicker({
            multiple: true,
            types: [{ description: 'iCalendar', accept: { 'text/calendar': ['.ics'] } }],
          });
        } catch {
          return; // picker cancelled
        }
        for (const handle of handles) await this.addCalendar(handle);
      })();
      return this.#ready;
    }

    /** Must run from a click: asks the browser for read access to remembered files. */
    #grantAccess() {
      const waiting = this.#records.filter((r) => r.status === 'permission');
      this.#ready = Promise.all(waiting.map((r) => this.#read(r, { ask: true }))).then(() => this.#changed());
      return this.#ready;
    }

    async #restore() {
      const key = this.#storageKey;
      this.#records = [];
      const load = (async () => {
        let saved = [];
        try {
          saved = (await globalThis.Maywater.handleStore.get(key)) || [];
        } catch {
          // IndexedDB unavailable or blocked: start empty.
        }
        if (key !== this.#storageKey) return;
        const restored = saved
          .filter((s) => s && s.handle)
          .map((s) => ({ id: s.id, handle: s.handle, file: null, fileName: s.handle.name, visible: s.visible !== false, status: 'loading', calendar: null }));
        // Keep anything opened while the remembered list was loading.
        const addedMeanwhile = this.#records;
        this.#records = [...restored, ...addedMeanwhile];
        this.#reindex();
        await Promise.all(restored.map((r) => this.#read(r)));
        if (addedMeanwhile.length) this.#commit();
        else this.#changed();
      })();
      this.#ready = load;
      return load;
    }

    /** Persist the list (handles + visibility), then redraw and notify. */
    #commit() {
      const saved = this.#records.filter((r) => r.handle).map((r) => ({ id: r.id, handle: r.handle, visible: r.visible }));
      const failed = () => {
        this.#message = strings.saveError;
        this.#renderMenu(strings);
      };
      this.#message = '';
      try {
        Promise.resolve(globalThis.Maywater.handleStore.set(this.#storageKey, saved)).catch(failed);
      } catch {
        failed();
      }
      this.#changed();
    }

    #changed() {
      this.#reindex();
    }

    #reindex() {
      const visible = this.#records.filter((r) => r.visible && r.calendar);
      const shown = visible.map((r) => ({ ...r.calendar, name: r.calendar.name || r.fileName }));
      this.#days = indexDays(shown);
      this.#projects = [];
      this.#extraProjects = new Set();
      visible.forEach((record, i) => {
        const { activities, milestones } = planItems([shown[i]]);
        if (!activities.length && !milestones.length) return;
        if (this.#projects.length < MAX_PROJECTS) this.#projects.push({ id: record.id, name: shown[i].name, activities, milestones });
        else this.#extraProjects.add(record.id);
      });
      this.render();
    }

    #toggleMenu(open = this.#panel.hidden) {
      this.#panel.hidden = !open;
      this.shadowRoot.querySelector('.burger').setAttribute('aria-expanded', String(open));
    }

    // --- Navigation ----------------------------------------------------------

    get monthCount() {
      const value = this.getAttribute('months');
      if (value && value !== 'auto') return Math.min(MAX_MONTHS, Math.max(1, parseInt(value, 10) || 1));
      if (isPhoneLandscape()) return PHONE_LANDSCAPE_MONTHS;
      return this.#autoCount;
    }

    /** The first month shown, as a Date at the 1st. */
    get start() {
      return new Date(this.#start ?? parseMonth(this.getAttribute('datetime')) ?? thisMonth());
    }

    shift(offset) {
      const start = this.start;
      this.#navigate(new Date(start.getFullYear(), start.getMonth() + offset, 1));
    }

    goToday() {
      this.#navigate(thisMonth());
    }

    #navigate(date) {
      this.#start = date;
      this.render();
    }

    #updateAutoCount() {
      if (this.#printing) return; // keep the months the viewer chose while the paper width applies
      const fontSize = parseFloat(getComputedStyle(this).fontSize) || 16;
      const gap = fontSize; // matches the 1em column gap
      const columnWidth = MIN_MONTH_WIDTH_EM * fontSize;
      const count = Math.max(1, Math.min(MAX_MONTHS, Math.floor((this.clientWidth + gap) / (columnWidth + gap))));
      const phone = isPhoneLandscape();
      if (count !== this.#autoCount || phone !== this.#phoneLandscape) {
        this.#autoCount = count;
        this.#phoneLandscape = phone;
        if (!this.hasAttribute('months') || this.getAttribute('months') === 'auto') this.render();
      }
    }

    // --- Rendering -----------------------------------------------------------

    render() {
      const lang = LANG;
      const t = strings;
      const [previous, today, next, burger] = this.shadowRoot.querySelectorAll('nav > button');
      burger.setAttribute('aria-label', t.menu);
      burger.title = t.menu;
      burger.classList.toggle('attention', this.#records.some((r) => r.status === 'missing' || r.status === 'permission'));
      previous.setAttribute('aria-label', t.previous);
      previous.title = t.previous;
      next.setAttribute('aria-label', t.next);
      next.title = t.next;
      today.textContent = t.today;
      this.#renderMenu(t);
      this.#updatePrintLayout();

      const start = this.start;
      const plan = this.#visiblePlan(start, this.monthCount, lang);
      const fragment = document.createDocumentFragment();
      for (let i = 0; i < this.monthCount; i++) {
        fragment.appendChild(this.#renderMonth(start.getFullYear(), start.getMonth() + i, lang, t, plan));
      }
      const months = this.shadowRoot.querySelector('.months');
      const auto = !this.hasAttribute('months') || this.getAttribute('months') === 'auto';
      months.classList.toggle('phone-landscape', auto && isPhoneLandscape());
      months.style.setProperty('--plan-lanes', plan.lanes);
      months.replaceChildren(fragment);
      if (this.#range) this.#paintRange(); // e.g. calendars re-read mid-drag
      this.#fitToViewport();
      this.#updateFullScreen();
    }

    /**
     * On a phone, size the rows so the months fit the visible screen, upright (one
     * month) and sideways (six): the screen height, less the page margin above
     * (taken as the same below), the nav, the month heading and the work-day
     * total, shared by 31 rows. With nothing to scroll, the page is also held
     * still: dragging only opens or closes the menu. (While a pulled-down page
     * bounces, Safari reports a shorter screen, and the rows would shrink with it.)
     */
    #fitToViewport() {
      const months = this.shadowRoot.querySelector('.months');
      const sideways = months.classList.contains('phone-landscape');
      const fit = sideways || isPhonePortrait();
      months.classList.toggle('fit', fit);
      const section = months.querySelector('section');
      const list = section?.querySelector('ol');
      const zoom = window.visualViewport; // its height shrinks when pinched larger
      const screen = zoom ? zoom.height * zoom.scale : window.innerHeight;
      const page = document.documentElement.style;
      page.touchAction = '';
      if (isZoomed()) return; // let a finger move around the enlarged page
      if (!fit || !list || !screen) return;
      const margin = this.getBoundingClientRect().top + window.scrollY;
      const nav = this.shadowRoot.querySelector('nav').offsetHeight;
      const current = list.getBoundingClientRect().height / list.children.length;
      const overhead = section.getBoundingClientRect().height - current * ROWS; // heading and total
      const row = (screen - 2 * margin - nav - overhead) / ROWS;
      const least = sideways ? 6 : 12; // sideways the text is about half the size
      months.style.setProperty('--fit-row', `${Math.max(least, row)}px`);
      if (row >= least && (sideways || this.monthCount === 1)) page.touchAction = 'pinch-zoom'; // no panning
    }

    /** The corner on a phone: the full-screen icon in a browser tab that can go full screen and hasn't, otherwise ☰. */
    #updateFullScreen() {
      const offer = isPhone() && Boolean(document.fullscreenEnabled) && !document.fullscreenElement && !isInstalled();
      this.shadowRoot.querySelector('.full-screen').hidden = !offer;
      this.shadowRoot.querySelector('nav').classList.toggle('full', isPhone() && !offer);
    }

    // --- Swipes (phones) -----------------------------------------------------

    #touchStart(event) {
      this.#touch = null;
      if (event.touches.length !== 1 || !isPhone() || isZoomed()) return; // zoomed: a drag moves the page
      const { clientX: x, clientY: y } = event.touches[0];
      const onDate = event.composedPath().some((node) => node.classList?.contains('label')); // drag-to-count
      const panel = this.#panel;
      // Swiping up in a menu taller than the screen scrolls it; at its end, it closes the menu.
      const scrollsMenu = panel.scrollTop + panel.clientHeight < panel.scrollHeight - 1 && event.composedPath().includes(panel);
      const opensMenu = (window.scrollY || 0) <= 0 && !document.fullscreenElement;
      this.#touch = { x, y, opensMenu, onDate, scrollsMenu };
    }

    /** Left/right: next/previous month. Down at the top of the page: open the menu; up: close it. */
    #touchEnd(event) {
      const start = this.#touch;
      this.#touch = null;
      if (!start || start.onDate) return;
      const { clientX, clientY } = event.changedTouches[0];
      const dx = clientX - start.x;
      const dy = clientY - start.y;
      const horizontal = Math.abs(dx) >= SWIPE && Math.abs(dx) > 1.5 * Math.abs(dy);
      const vertical = Math.abs(dy) >= SWIPE && Math.abs(dy) > 1.5 * Math.abs(dx);
      if (horizontal) this.shift(dx < 0 ? 1 : -1);
      else if (vertical && dy > 0 && start.opensMenu) this.#toggleMenu(true);
      else if (vertical && dy < 0 && !this.#panel.hidden && !start.scrollsMenu) this.#toggleMenu(false);
    }

    // --- Work days between two dates (drag from a date box) ------------------

    #startRange(event) {
      if (event.button !== 0 || event.isPrimary === false) return;
      const box = event.target.closest?.('.label'); // the weekday letter and day number
      const day = box?.closest('li[data-date]');
      if (!day) return;
      event.preventDefault();
      // Touch captures the pointer to where it started; release it so moves report the day under the finger.
      // (The capture sits on the element touched — the letter or the number — not on the box.)
      if (event.target.hasPointerCapture?.(event.pointerId)) event.target.releasePointerCapture(event.pointerId);
      this.#endRange();
      this.#range = { from: day.dataset.date, to: day.dataset.date, pointerId: event.pointerId };
      this.shadowRoot.querySelector('.months').classList.add('selecting');
      window.addEventListener('pointermove', this.#onRangeMove);
      window.addEventListener('pointerup', this.#onRangeEnd);
      window.addEventListener('pointercancel', this.#onRangeEnd);
      window.addEventListener('keydown', this.#onRangeEnd);
      window.addEventListener('blur', this.#onRangeEnd);
      this.#paintRange();
      this.#placeRangeTip(event);
    }

    #moveRange(event) {
      if (!this.#range || event.pointerId !== this.#range.pointerId) return;
      // The day under the pointer; between months or outside them, keep the last one.
      const day = event.composedPath().find((node) => node instanceof Element && node.matches('ol > li[data-date]'));
      if (day && this.shadowRoot.contains(day) && day.dataset.date !== this.#range.to) {
        this.#range.to = day.dataset.date;
        this.#paintRange();
      }
      this.#placeRangeTip(event);
    }

    #endRange() {
      if (!this.#range) return;
      this.#range = null;
      window.removeEventListener('pointermove', this.#onRangeMove);
      window.removeEventListener('pointerup', this.#onRangeEnd);
      window.removeEventListener('pointercancel', this.#onRangeEnd);
      window.removeEventListener('keydown', this.#onRangeEnd);
      window.removeEventListener('blur', this.#onRangeEnd);
      this.shadowRoot.querySelector('.months').classList.remove('selecting');
      this.shadowRoot.querySelector('.range-tip').hidden = true;
      for (const li of this.shadowRoot.querySelectorAll('li.in-range')) li.classList.remove('in-range');
    }

    /** Tint the days in the range and write the count into the tooltip. */
    #paintRange() {
      const { from, to } = this.#range;
      const [first, last] = from <= to ? [from, to] : [to, from];
      for (const li of this.shadowRoot.querySelectorAll('ol > li[data-date]')) {
        const key = li.dataset.date;
        li.classList.toggle('in-range', key >= first && key <= last);
      }

      const t = strings;
      const tip = this.shadowRoot.querySelector('.range-tip');
      const hasData = [...this.#days.values()].some((entry) => entry.kind);
      const count = workingDaysBetween(fromKey(first), fromKey(last), this.#days);
      tip.querySelector('strong').textContent = hasData ? `${count} ${count === 1 ? t.workday : t.workdays}` : t.noData;

      const firstDate = fromKey(first);
      const lastDate = fromKey(last);
      const options = { day: 'numeric', month: 'short' };
      if (firstDate.getFullYear() !== lastDate.getFullYear()) options.year = 'numeric';
      const format = new Intl.DateTimeFormat(LANG, options);
      tip.querySelector('.src').textContent = first === last ? format.format(firstDate) : `${format.format(firstDate)} – ${format.format(lastDate)}`;
      tip.hidden = false;
    }

    /** Keep the tooltip just below and right of the pointer, inside the window. */
    #placeRangeTip(event) {
      const tip = this.shadowRoot.querySelector('.range-tip');
      const offset = 14;
      let x = event.clientX + offset;
      let y = event.clientY + offset;
      const width = tip.offsetWidth;
      const height = tip.offsetHeight;
      if (x + width > window.innerWidth - 4) x = event.clientX - offset - width;
      if (y + height > window.innerHeight - 4) y = event.clientY - offset - height;
      tip.style.left = `${Math.max(4, x)}px`;
      tip.style.top = `${Math.max(4, y)}px`;
    }

    /** Print layout for the months shown: columns per page and the page's @page size. */
    get printLayout() {
      const count = this.monthCount;
      // 1–2 months: one portrait page. 3–6: one landscape page. More: landscape pages of 6.
      // The column count depends only on the orientation (2 or 6), so every month has
      // the same width on every page: 1 month uses half a portrait page, 3 half a landscape one.
      const orientation = count <= 2 ? 'portrait' : 'landscape';
      const columns = orientation === 'portrait' ? 2 : 6;
      return { orientation, columns };
    }

    #updatePrintLayout() {
      const { orientation, columns } = this.printLayout;
      const [short, long] = A4;
      const size = orientation === 'portrait' ? `${short} ${long}` : `${long} ${short}`;
      // Maywater is the only content on the page, so it owns the page size.
      let page = document.getElementById('maywater-view-page');
      if (!page) {
        page = document.createElement('style');
        page.id = 'maywater-view-page';
        document.head.appendChild(page);
      }
      page.textContent = `@page { size: ${size}; margin: ${PRINT_MARGIN}; }`;
      const months = this.shadowRoot.querySelector('.months');
      months.style.setProperty('--print-columns', columns);
      months.style.setProperty('--print-height', `calc(${orientation === 'portrait' ? long : short} - 2 * ${PRINT_MARGIN})`);
    }

    #renderMenu(t) {
      const panel = this.#panel;
      panel.querySelector('h3').textContent = t.menu;
      panel.querySelector('.open').textContent = t.open;
      panel.querySelector('.today-action').textContent = t.today;
      panel.querySelector('.previous-action').setAttribute('aria-label', t.previous);
      panel.querySelector('.next-action').setAttribute('aria-label', t.next);
      panel.querySelector('.print').textContent = t.print;
      const grant = panel.querySelector('.grant');
      grant.textContent = t.grant;
      grant.hidden = !this.#records.some((r) => r.status === 'permission');
      panel.querySelector('.hint').textContent = this.#canRemember ? t.hint : t.hintNoHandles;
      panel.querySelector('.empty').textContent = this.#records.length ? '' : t.empty;
      panel.querySelector('.message').textContent = this.#message;

      const rows = this.calendars.map((calendar) => {
        const row = calendarRowTemplate.content.cloneNode(true).firstElementChild;
        row.dataset.id = calendar.id;
        row.querySelector('input').checked = calendar.visible;
        const name = row.querySelector('.cal-name');
        name.textContent = calendar.name;
        name.title = calendar.fileName;
        const project = this.#projects.findIndex((p) => p.id === calendar.id);
        const swatch = planSymbol('■').querySelector('svg');
        swatch.classList.add('swatch', project >= 0 ? `p${project + 1}` : 'other');
        name.before(swatch);
        const status = row.querySelector('.status');
        const tooMany = this.#extraProjects.has(calendar.id);
        status.textContent = tooMany ? t.tooManyProjects : t.status[calendar.status] || '';
        status.classList.toggle('problem', tooMany || calendar.status === 'missing' || calendar.status === 'permission');
        const remove = row.querySelector('.remove');
        remove.setAttribute('aria-label', `${t.remove} ${calendar.name}`);
        remove.title = t.remove;
        return row;
      });
      panel.querySelector('.cals').replaceChildren(...rows);
    }

    /**
     * The plan items in the months shown, by day. Each project gets its own block
     * of lanes (project 1 at the right edge, then 2, then 3), assigned over the
     * whole range shown so an activity keeps its lane from one month to the next.
     */
    #visiblePlan(start, monthCount, lang) {
      const first = start;
      const last = new Date(start.getFullYear(), start.getMonth() + monthCount, 0);
      const format = new Intl.DateTimeFormat(lang, { day: 'numeric', month: 'short', year: 'numeric' });

      const bars = new Map(); // YYYY-MM-DD → [{ lane, first, last, title, project }]
      const names = new Map(); // YYYY-MM-DD → [{ symbol, text, milestone, project }]
      const add = (map, key, value) => map.set(key, [...(map.get(key) || []), value]);
      let lanes = 0;
      this.#projects.forEach((project, index) => {
        const shown = project.activities.filter((a) => a.end >= first && a.start <= last);
        const assigned = assignLanes(shown);
        for (const activity of assigned.activities) {
          const dates = `${format.format(activity.start)} – ${format.format(activity.end)}`;
          // Hover text on the bar and the ▼ name: work days in the whole activity, both ends included.
          const count = workingDaysBetween(activity.start, activity.end, this.#days);
          const workdays = `${count} ${count === 1 ? strings.workday : strings.workdays}`;
          const title = `${activity.name ? `${activity.name} · ` : ''}${workdays} · ${dates} (${project.name})`;
          const from = activity.start < first ? first : activity.start;
          const to = activity.end > last ? last : activity.end;
          for (let date = from; date <= to; date = addDays(date, 1)) {
            add(bars, toKey(date), {
              lane: lanes + activity.lane,
              first: date.getTime() === activity.start.getTime(),
              last: date.getTime() === activity.end.getTime(),
              title,
              project: index,
            });
          }
          if (activity.name && activity.start >= first) add(names, toKey(activity.start), { symbol: '▼', text: activity.name, project: index, title });
        }
        lanes += assigned.lanes;
        for (const milestone of project.milestones) {
          if (milestone.start < first || milestone.start > last) continue;
          add(names, toKey(milestone.start), { symbol: '▶', text: milestone.name, milestone: true, project: index });
        }
      });
      return { lanes, bars, names };
    }

    #renderMonth(year, monthIndex, lang, t, plan) {
      const first = new Date(year, monthIndex, 1);
      year = first.getFullYear();
      const month = first.getMonth();
      const now = new Date();
      const todayDate = new Date(now.getFullYear(), now.getMonth(), now.getDate());
      const todayKey = toKey(todayDate);
      const isCurrentMonth = todayDate.getFullYear() === year && todayDate.getMonth() === month;

      const monthFormat = new Intl.DateTimeFormat(lang, { month: 'long', year: 'numeric' });
      const weekdayNarrow = new Intl.DateTimeFormat(lang, { weekday: 'narrow' });
      const weekdayLong = new Intl.DateTimeFormat(lang, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });

      const section = monthTemplate.content.cloneNode(true).firstElementChild;
      const heading = section.querySelector('h2');
      heading.textContent = capitalize(monthFormat.format(first));
      heading.id = `m-${toKey(first).slice(0, 7)}`;
      section.setAttribute('aria-labelledby', heading.id);

      const list = section.querySelector('ol');
      const lastDay = new Date(year, month + 1, 0).getDate();

      for (let day = 1; day <= lastDay; day++) {
        const date = new Date(year, month, day);
        const key = toKey(date);
        const info = this.#days.get(key);
        const items = info?.items || [];

        const li = dayTemplate.content.cloneNode(true).firstElementChild;
        li.dataset.date = key;
        if (info?.kind === 'NON-WORKING') li.classList.add('off');
        if (info?.kind === 'PARTIAL-NON-WORKING') li.classList.add('partial');
        // Names: only events that carry a kind are drawn for now.
        const named = items.filter((item) => item.kind && item.name);
        if (key === todayKey) {
          li.classList.add('today');
          li.setAttribute('aria-current', 'date');
        }

        const wd = li.querySelector('.wd');
        wd.textContent = weekdayNarrow.format(date).toUpperCase();
        wd.title = weekdayLong.format(date);

        const num = li.querySelector('.num');
        num.textContent = day;
        num.dateTime = key;

        const names = [...new Set(named.map((item) => item.name))].join(' · ');
        const nameElement = li.querySelector('.name');
        nameElement.textContent = names;
        for (const { symbol, text, milestone, project, title } of plan.names.get(key) || []) {
          const span = document.createElement('span');
          if (title) span.title = title;
          span.className = milestone ? 'plan-name milestone' : 'plan-name';
          if (project) span.classList.add(`p${project + 1}`);
          if (nameElement.textContent) span.append(' · ');
          span.append(planSymbol(symbol));
          if (text) span.append(` ${text}`);
          nameElement.appendChild(span);
        }
        if (nameElement.textContent) li.querySelector('.note').title = nameElement.textContent;

        const lanes = li.querySelector('.plan');
        for (const bar of plan.bars.get(key) || []) {
          const element = document.createElement('span');
          element.className = 'bar';
          element.classList.toggle('first', bar.first);
          element.classList.toggle('last', bar.last);
          if (bar.project) element.classList.add(`p${bar.project + 1}`);
          element.style.setProperty('--lane', bar.lane);
          element.title = bar.title;
          lanes.appendChild(element);
        }

        const shading = items.filter((item) => t.kinds[item.kind]);
        if (shading.length) this.#addSourceTip(li, key, wd.title, shading, t);

        li.querySelector('slot').name = key;


        list.appendChild(li);
      }

      // One faint week number per week, over its Monday–Saturday rows so Sundays stay
      // free. A week split with another month is drawn as if it were whole (its
      // Monday may lie before the 1st, its Saturday after the last day) and the
      // month's edges clip it.
      const weeks = section.querySelector('.weeks');
      weeks.style.setProperty('--rows', lastDay);
      section.querySelector('.days').style.setProperty('--missing', ROWS - lastDay);
      const firstMonday = 1 - ((first.getDay() + 6) % 7); // may be ≤ 0: in the previous month
      for (let monday = firstMonday; monday <= lastDay; monday += 7) {
        if (monday + 5 < 1) continue; // only the Sunday is in this month: nothing to show
        const mark = document.createElement('div');
        mark.className = 'week-mark';
        mark.style.setProperty('--from', monday - 1);
        mark.style.setProperty('--count', 6);
        mark.appendChild(weekNumber(isoWeek(new Date(year, month, monday))));
        weeks.appendChild(mark);
      }

      const summary = section.querySelector('.summary');
      const count = workingDays(year, month, this.#days, isCurrentMonth ? todayDate : null);
      if (!count) {
        summary.textContent = t.noData;
      } else {
        summary.textContent = `${count.total} ${t.workdays}`;
        if (isCurrentMonth) summary.textContent += ` · ${count.remaining} ${t.left}`;
      }

      return section;
    }

    /** Tooltip on the date label listing what shaded the day, and from which calendar. */
    #addSourceTip(li, key, heading, items, t) {
      const label = li.querySelector('.label');
      const tip = document.createElement('span');
      tip.className = 'tip';
      tip.id = `tip-${key}`;
      tip.setAttribute('role', 'tooltip');

      const title = document.createElement('strong');
      title.textContent = capitalize(heading);
      const list = document.createElement('ul');
      for (const item of items) {
        const entry = document.createElement('li');
        entry.textContent = item.name ? `${t.kinds[item.kind]}: ${item.name} ` : `${t.kinds[item.kind]} `;
        const source = document.createElement('span');
        source.className = 'src';
        source.textContent = `(${item.calendar})`;
        entry.appendChild(source);
        list.appendChild(entry);
      }
      tip.append(title, list);
      label.appendChild(tip);
      label.tabIndex = 0;
      label.setAttribute('aria-describedby', tip.id);
      li.querySelector('.wd').removeAttribute('title'); // the tip replaces it
    }
  }

  customElements.define('maywater-view', MaywaterView);
})();
