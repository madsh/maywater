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
//   Each VEVENT covers one day or a range (DTSTART and DTEND or DURATION;
//   DTEND is exclusive).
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
  //
  // A wall calendar from the shop comes with days off and holidays printed on it.
  // But countries, organisations and people work differently, and one print can't
  // suit them all. So Maywater has no built-in rules about which days are work days
  // or how a day is shaded, not even for weekends. All of that comes from .ics
  // files, which anyone can write, share and combine: for example one for the
  // country, one for the office and one of your own.
  //
  // A day is drawn in one of four styles, and the style follows how it counts:
  //
  //   Fully shaded   the whole row is grey       not a work day   Juleaften, Sundays
  //   Half shaded    only the date box is grey   not a work day   Saturdays
  //   Open, named    no shading, only a name     a work day       Luciadag
  //   Open           nothing                     a work day       any other day
  //
  // Days count whole: a half shaded day is not half a work day, it is none. The
  // two shaded styles let you tell days off apart, such as Saturdays from Sundays.
  //
  // The total below a month is its open days, named or not. In the current month
  // it also says how many are left, today included. If no calendar says anything
  // about a month, there is no total, since every day would count as a work day.
  // ---------------------------------------------------------------------------

  // --- The wall calendar ----------------------------------------------------

  // The .ics file decides the kind of a day, and so its style, through the CATEGORIES
  // line of each event:
  //
  //   BEGIN:VEVENT
  //   DTSTART;VALUE=DATE:20271224
  //   SUMMARY:Juleaften
  //   CATEGORIES:NON-WORKING
  //   END:VEVENT
  //
  // An event without one of the categories below has no kind. If it lasts all day it
  // is one of your plans (see fillWallCalendar); if it has a time it is not drawn.

  // The order matters: when an event or a day has several categories, the first one
  // here wins. `style` is the CSS class of the day's row.
  const STYLED_CATEGORIES = {
    'NON-WORKING': { style: 'off', workday: false }, // fully shaded
    'PARTIAL-NON-WORKING': { style: 'partial', workday: false }, // half shaded
    OBSERVANCE: { style: null, workday: true }, // open, named
  };

  /**
   * What used to be preprinted on a wall calendar from the shop: days off, holidays
   * and other special days, here taken from calendars ({ name, events }) instead.
   * Your own plans are what you would write on it afterwards; see fillWallCalendar.
   *
   * Returns a Map of YYYY-MM-DD → { kind, items } with only the special days in it.
   * `kind` is the strictest kind any calendar gives the day; `items` lists the events
   * behind it as { name, time, kind, calendar, order }, sorted by `order` (the
   * calendar's place in the list) and then by time.
   */
  function createWallCalendar(calendars) {
    const days = new Map();

    // Put every event on each of the days it touches.
    for (const [order, calendar] of calendars.entries()) {
      for (const { start, end, time, kind, name } of calendar.events) {
        if (!kind) continue; // a plan or a meeting: not preprinted

        // An event covers at most 366 days, a full leap year. A typing mistake in the end
        // date, such as 9227 for 2027, would otherwise add millions of days and make the
        // page slow, as calendars are read again each time the window gets focus.
        const limit = addDays(start, 365);
        const last = end < limit ? end : limit;
        for (const date of datesBetween(start, last)) {
          const key = toKey(date);
          if (!days.has(key)) days.set(key, { kind: null, items: [] });
          const startsToday = date === start; // the time only belongs on the first day
          days.get(key).items.push({
            name, time: startsToday ? time : null, kind, calendar: calendar.name || '', order,
          });
        }
      }
    }

    // Now that all calendars are in, settle each day: one kind, and its events in order.
    for (const day of days.values()) {
      day.kind = Object.keys(STYLED_CATEGORIES).find((category) => day.items.some((item) => item.kind === category));
      day.items.sort((a, b) => a.order - b.order || (a.time || '').localeCompare(b.time || ''));
    }

    return days;
  }

  /**
   * What you would write on the wall calendar yourself: the plans in one calendar.
   * These are its all-day events without a kind; the others are preprinted (see
   * createWallCalendar) or meetings, which are not drawn.
   *
   * Returns { activities, milestones }, two lists of events: those that span two or
   * more dates, drawn as bars, and those on a single date.
   */
  function fillWallCalendar(calendar) {
    const plans = calendar.events.filter((event) => event.allDay && !event.kind);
    return {
      activities: plans.filter(({ start, end }) => end > start),
      milestones: plans.filter(({ start, end }) => end <= start),
    };
  }

  // --- Lanes for the project bars -------------------------------------------

  /**
   * Sort activities into lanes, so that those running at the same time are drawn side
   * by side. Lane 0 is at the right edge, lane 1 next to it, and so on.
   * Returns { lanes, activities: [{ …, lane }] }: the number of lanes, and the
   * activities by start date.
   */
  function sortLanes(activities) {
    // By start date; of those starting together, the longest gets the lane nearest the edge.
    const sorted = [...activities].sort((a, b) => a.start - b.start || b.end - a.end);

    // Give each one the first lane that is free again, or open a new lane.
    const laneEnds = []; // per lane, the last day it is taken
    const placed = sorted.map((activity) => {
      const free = laneEnds.findIndex((end) => end < activity.start);
      const lane = free < 0 ? laneEnds.length : free;
      laneEnds[lane] = activity.end;
      return { ...activity, lane };
    });

    return { lanes: laneEnds.length, activities: placed };
  }

  // --- Work days ------------------------------------------------------------

  /** Only calendars make days off: without one, even a Sunday is a work day. */
  function isWorkday(date, wallCalendar) {
    const kind = wallCalendar.get(toKey(date))?.kind;
    return STYLED_CATEGORIES[kind]?.workday ?? true;
  }

  /**
   * Work days in a month (0–11): { total, remaining }, where `remaining` counts from
   * the date `from`. Null if no calendar says anything about the month.
   */
  function countWorkdays(year, month, wallCalendar, from) {
    const dates = daysInMonth(year, month);
    if (!dates.some((date) => wallCalendar.has(toKey(date)))) return null;

    const workdays = dates.filter((date) => isWorkday(date, wallCalendar));
    const remaining = from ? workdays.filter((date) => date >= from) : [];
    return { total: workdays.length, remaining: remaining.length };
  }

  /** Work days from one date to another, both included, in either order. */
  function workdaysBetween(a, b, wallCalendar) {
    const [first, last] = a <= b ? [a, b] : [b, a];
    let count = 0;
    for (const date of datesBetween(first, last)) {
      if (isWorkday(date, wallCalendar)) count++;
    }
    return count;
  }

  // --- Reading .ics files ---------------------------------------------------

  /** Commas, semicolons, backslashes and line breaks are written with a \ in front. */
  function unescapeText(value) {
    return value.replace(/\\([\\;,nN])/g, (_, escaped) => (escaped.toLowerCase() === 'n' ? '\n' : escaped));
  }

  /** The file's lines, with continued lines (those starting with a space or tab) joined again. */
  function unfoldLines(text) {
    return text.replace(/\r\n|\r/g, '\n').replace(/\n[ \t]/g, '').split('\n');
  }

  /** "SUMMARY;LANGUAGE=da:Juleaften" → { property: 'SUMMARY', value: 'Juleaften' }; parameters are ignored. */
  function parseLine(line) {
    // The value follows the first colon that is not inside quotes, as in ALTREP="http://…".
    const withoutQuotes = line.replace(/"[^"]*"/g, (quoted) => ' '.repeat(quoted.length));
    const colon = withoutQuotes.indexOf(':');
    if (colon < 0) return null;
    const property = line.slice(0, colon).split(';')[0].toUpperCase();
    return { property, value: line.slice(colon + 1) };
  }

  /**
   * "20271224" or "20271224T093000" → { at, day, allDay }: the moment, its date and
   * whether it has no time. A time ending in Z is UTC; any other is taken as local.
   */
  function parseDateValue(value) {
    const match = /^(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2})(\d{2})(Z)?)?$/.exec((value || '').trim());
    if (!match) return null;
    const [year, month, day, hour, minute, second] = match.slice(1, 7).map((part) => Number(part ?? 0));
    const parts = [year, month - 1, day, hour, minute, second];
    const isUtc = Boolean(match[7]);
    const at = isUtc ? new Date(Date.UTC(...parts)) : new Date(...parts);
    return { at, day: startOfDay(at), allDay: match[4] === undefined };
  }

  /** When an event is over if it has a DURATION ("P3D", "P2W", "PT1H30M") instead of DTEND, or null. */
  function addDuration(start, duration) {
    const match = /^\+?P(?:(\d+)W)?(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?)?$/.exec((duration || '').trim());
    if (!match) return null;
    const [weeks, days, hours, minutes, seconds] = match.slice(1).map((part) => Number(part ?? 0));
    const at = new Date(start.at);
    at.setDate(at.getDate() + 7 * weeks + days);
    at.setHours(at.getHours() + hours, at.getMinutes() + minutes, at.getSeconds() + seconds);
    if (Number.isNaN(at.getTime())) return null; // longer than dates can go
    return { at, day: startOfDay(at), allDay: start.allDay };
  }

  /** The last day an event touches. DTEND is when it is over, so ending at midnight means the day before. */
  function lastDay(start, end) {
    if (!end) return start.day;
    const endsAtMidnight = end.allDay || (end.at.getHours() === 0 && end.at.getMinutes() === 0);
    const last = endsAtMidnight ? addDays(end.day, -1) : end.day;
    return last < start.day ? start.day : last;
  }

  /** An event's CATEGORIES line, such as "OBSERVANCE,NON-WORKING" → its kind, or null. */
  function parseKind(categories) {
    const names = categories.split(',').map((name) => name.trim().toUpperCase());
    return Object.keys(STYLED_CATEGORIES).find((category) => names.includes(category)) ?? null;
  }

  /** The properties of one VEVENT → an event, or null if it is not shown. */
  function toEvent(props) {
    const isCancelled = (props.STATUS || '').trim().toUpperCase() === 'CANCELLED';
    const isRecurring = 'RRULE' in props || 'RDATE' in props; // not supported, by design
    const start = parseDateValue(props.DTSTART);
    if (isCancelled || isRecurring || !start) return null;
    const end = parseDateValue(props.DTEND) ?? addDuration(start, props.DURATION);

    return {
      start: start.day,
      end: lastDay(start, end),
      time: start.allDay ? null : `${twoDigits(start.at.getHours())}:${twoDigits(start.at.getMinutes())}`,
      allDay: start.allDay,
      kind: parseKind(props.CATEGORIES || ''),
      name: unescapeText(props.SUMMARY || '').trim(),
    };
  }

  /**
   * The text of an .ics file → { name, events }. Each event is
   * { start, end, time, allDay, kind, name }: first and last day (both included),
   * "HH:MM" or null, and a key of STYLED_CATEGORIES or null.
   */
  function parseCalendar(text) {
    const calendar = { name: '', events: [] };
    let props = null; // the properties of the event being read, or null between events
    let nested = 0; // how deep inside parts of the event, such as an alarm

    for (const line of unfoldLines(text)) {
      if (line === 'BEGIN:VEVENT') {
        props = {};
        nested = 0;
      } else if (line === 'END:VEVENT') {
        const event = props && toEvent(props);
        if (event) calendar.events.push(event);
        props = null;
      } else if (props && line.startsWith('BEGIN:')) {
        nested++;
      } else if (props && line.startsWith('END:')) {
        nested--;
      } else {
        const { property, value } = parseLine(line) ?? {};
        if (!props) {
          if (property === 'X-WR-CALNAME') calendar.name = unescapeText(value).trim();
        } else if (property && nested === 0) { // not the text of an alarm
          // Categories may be spread over several lines; of anything else, the first counts.
          if (property === 'CATEGORIES' && property in props) props[property] += `,${value}`;
          else props[property] ??= value;
        }
      }
    }
    return calendar;
  }

  // --- Dates (always local) -------------------------------------------------

  const DAY_MS = 24 * 60 * 60 * 1000;

  const twoDigits = (number) => String(number).padStart(2, '0');

  /** Local date → "YYYY-MM-DD", the key for a day everywhere in this file. */
  function toKey(date) {
    return `${date.getFullYear()}-${twoDigits(date.getMonth() + 1)}-${twoDigits(date.getDate())}`;
  }

  /** "YYYY-MM-DD" → local date. */
  function fromKey(key) {
    const [year, month, day] = key.split('-').map(Number);
    return new Date(year, month - 1, day);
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

  function startOfDay(date) {
    return addDays(date, 0);
  }

  /** Every date from first to last, both included. */
  function* datesBetween(first, last) {
    for (let date = first; date <= last; date = addDays(date, 1)) yield date;
  }

  /** Every date in a month (0–11). */
  function daysInMonth(year, month) {
    return [...datesBetween(new Date(year, month, 1), new Date(year, month + 1, 0))];
  }

  /** ISO week number: that of the week's Thursday, counted from 1 January. */
  function isoWeek(date) {
    const weekday = date.getDay() || 7; // Monday 1 … Sunday 7
    const thursday = new Date(Date.UTC(date.getFullYear(), date.getMonth(), date.getDate() + 4 - weekday));
    const newYear = Date.UTC(thursday.getUTCFullYear(), 0, 1);
    return Math.floor((thursday - newYear) / DAY_MS / 7) + 1;
  }

  globalThis.Maywater = {
    STYLED_CATEGORIES, toKey, fromKey, parseMonth, addDays, isoWeek, parseCalendar, createWallCalendar,
    isWorkday, countWorkdays, workdaysBetween, fillWallCalendar, sortLanes,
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

  const FORMAT = {
    month: new Intl.DateTimeFormat(LANG, { month: 'long', year: 'numeric' }),
    weekday: new Intl.DateTimeFormat(LANG, { weekday: 'narrow' }),
    date: new Intl.DateTimeFormat(LANG, { day: 'numeric', month: 'short', year: 'numeric' }),
    dateNoYear: new Intl.DateTimeFormat(LANG, { day: 'numeric', month: 'short' }),
    fullDate: new Intl.DateTimeFormat(LANG, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }),
  };

  const MAX_MONTHS = 12;
  const MAX_PROJECTS = 3;
  const PHONE_LANDSCAPE_MONTHS = 6;
  const ROWS = 31; // rows in the longest month; every month gets the same row height
  const SWIPE = 50; // px a finger must travel, mostly in one direction, to count as a swipe
  const A4 = ['210mm', '297mm']; // short and long side
  const PRINT_MARGIN = '10mm';
  const MIN_MONTH_WIDTH_EM = 13;

  // Phones: a touch screen at most 500px wide (upright) or tall (sideways).
  const PHONE = '(pointer: coarse) and (max-width: 500px), (pointer: coarse) and (max-height: 500px)';
  const PHONE_PORTRAIT = '(pointer: coarse) and (orientation: portrait) and (max-width: 500px)';
  const PHONE_LANDSCAPE = '(pointer: coarse) and (orientation: landscape) and (max-height: 500px)';
  const INSTALLED = '(display-mode: standalone)'; // opened from the Home Screen, without the browser's bars

  const matches = (query) => Boolean(globalThis.matchMedia?.(query).matches);
  const isPhone = () => matches(PHONE);
  const isPhonePortrait = () => matches(PHONE_PORTRAIT);
  const isPhoneLandscape = () => matches(PHONE_LANDSCAPE);
  const isInstalled = () => matches(INSTALLED) || Boolean(navigator.standalone);
  const isZoomed = () => (window.visualViewport?.scale ?? 1) > 1.01; // pinched larger

  /** Phones: stop a finger from scrolling the page. Pinching still zooms. */
  function holdPageStill(hold) {
    document.documentElement.style.touchAction = hold ? 'pinch-zoom' : '';
  }

  /** A line drawing on a 16×16 grid, in the text colour. */
  const icon = (path) => `
    <svg viewBox="0 0 16 16" aria-hidden="true" fill="none" stroke="currentColor"
      stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="${path}"/></svg>`;

  const shellTemplate = document.createElement('template');
  shellTemplate.innerHTML = `
    <style>${stylesheet()}</style>
    <nav part="nav">
      <button type="button" data-action="previous"
        aria-label="${strings.previous}" title="${strings.previous}">‹</button>
      <button type="button" data-action="today">${strings.today}</button>
      <button type="button" data-action="next"
        aria-label="${strings.next}" title="${strings.next}">›</button>
      <button type="button" class="burger" data-action="menu" aria-expanded="false" aria-controls="panel"
        aria-label="${strings.menu}" title="${strings.menu}">
        ${icon('M2 4h12M2 8h12M2 12h12')}
      </button>
      <div class="panel" id="panel" part="menu" hidden>
        <h3>${strings.menu}</h3>
        <ul class="cals"></ul>
        <p class="empty"></p>
        <p class="message" role="status"></p>
        <div class="actions">
          <button type="button" class="grant" data-action="grant" hidden>${strings.grant}</button>
          <button type="button" class="phone-only" data-action="previous" aria-label="${strings.previous}">‹</button>
          <button type="button" class="phone-only" data-action="today">${strings.today}</button>
          <button type="button" class="phone-only" data-action="next" aria-label="${strings.next}">›</button>
          <button type="button" class="open" data-action="open">${strings.open}</button>
          <button type="button" class="print" data-action="print">${strings.print}</button>
        </div>
        <input type="file" accept=".ics,text/calendar" multiple hidden>
        <p class="hint"></p>
      </div>
    </nav>
    <div class="months" part="months" aria-live="polite"></div>
    <button type="button" class="full-screen" data-action="fullScreen"
      aria-label="${strings.fullScreen}" title="${strings.fullScreen}" hidden>
      ${icon('M2 6V2h4M10 2h4v4M14 10v4h-4M6 14H2v-4')}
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

  /**
   * An opened calendar file. `handle` is a FileSystemFileHandle (remembered), or
   * `file` a File (this session only). `calendar` is what parseCalendar found in it.
   */
  function newRecord({ id = newId(), handle = null, fileName, visible = true }) {
    return { id, handle, file: null, fileName, visible, status: 'loading', calendar: null };
  }

  /** The viewer has to do something before this calendar can be shown. */
  function needsAttention(status) {
    return status === 'missing' || status === 'permission';
  }

  function clamp(value, least, most) {
    return Math.min(most, Math.max(least, value));
  }

  /** Today at midnight. */
  function today() {
    return startOfDay(new Date());
  }

  function thisMonth() {
    const now = new Date();
    return new Date(now.getFullYear(), now.getMonth(), 1);
  }

  /** The page's own <style> with this id, added the first time. */
  function pageStyle(id) {
    let element = document.getElementById(id);
    if (!element) {
      element = document.createElement('style');
      element.id = id;
      document.head.append(element);
    }
    return element;
  }

  /** A new copy of the template's one element. */
  function fromTemplate(template) {
    return template.content.cloneNode(true).firstElementChild;
  }

  // Plan symbols as inline SVG on the same 6×10 box (a capital letter's
  // proportions): ▼ before an activity (6 wide, 5 tall), ▶ for a milestone — the
  // same triangle turned a quarter turn, centred on the box — and ■ for the ☰ legend.
  const SYMBOL_PATHS = { '▼': 'M0 5H6L3 10Z', '▶': 'M0.5 2 5.5 5 0.5 8Z', '■': 'M0 2H6V8H0Z' };
  const SVG = 'http://www.w3.org/2000/svg';

  /** The symbol drawn as a shape, but read aloud and copied as the character. */
  function planSymbol(character) {
    const mark = document.createElement('span');
    mark.className = 'symbol';
    const svg = document.createElementNS(SVG, 'svg');
    svg.setAttribute('viewBox', '0 0 6 10');
    svg.setAttribute('aria-hidden', 'true');
    const path = document.createElementNS(SVG, 'path');
    path.setAttribute('d', SYMBOL_PATHS[character]);
    svg.append(path);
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
    svg.append(text);
    return svg;
  }

  /** "1 arbejdsdag", "2 arbejdsdage". */
  function workdaysText(count) {
    return `${count} ${count === 1 ? strings.workday : strings.workdays}`;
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
    // The opened calendar files, in menu order; see newRecord.
    #records = [];
    #wallCalendar = new Map(); // see createWallCalendar
    // Projects: visible calendars with plan items, in menu order, at most MAX_PROJECTS.
    // [{ id, name, milestones, activities, lanes }]; #extraProjects: ids of the ones left out.
    #projects = [];
    #extraProjects = new Set();
    #message = '';
    #ready = Promise.resolve();
    #touch = null; // { x, y, opensMenu, onDate, scrollsMenu } while a finger is down (phones)
    #printing = false;
    // Drag from a date box: { from, to, listeners } with YYYY-MM-DD keys, or null.
    #range = null;
    #pageListeners = null; // AbortController: removes every listener outside the element at once

    // What each button does, by its data-action.
    #actions = {
      previous: () => this.shift(-1),
      next: () => this.shift(1),
      today: (button) => {
        this.goToday();
        if (button.closest('.panel')) this.#toggleMenu(false);
      },
      menu: () => this.#toggleMenu(),
      open: () => this.#pickFiles(),
      grant: () => this.#grantAccess(),
      print: () => {
        this.#toggleMenu(false);
        window.print();
      },
      remove: (button) => this.removeCalendar(button.closest('li').dataset.id),
      // Browsers only allow this from a tap. If refused, the icon just stays.
      fullScreen: () => document.documentElement.requestFullscreen().catch(() => {}),
    };

    constructor() {
      super();
      this.attachShadow({ mode: 'open' });
      const root = this.shadowRoot;
      root.append(shellTemplate.content.cloneNode(true));

      root.addEventListener('click', (event) => {
        const button = event.target.closest('button');
        if (root.contains(button)) this.#actions[button.dataset.action](button); // not a button in someone's note
      });
      this.#panel.addEventListener('change', (event) => this.#onMenuChange(event.target));
      root.addEventListener('keydown', (event) => {
        if (event.key !== 'Escape' || this.#panel.hidden) return;
        this.#toggleMenu(false);
        root.querySelector('.burger').focus();
      });

      const months = this.#months;
      months.addEventListener('pointerdown', (event) => this.#startRange(event));
      months.addEventListener('selectstart', (event) => {
        if (this.#range) event.preventDefault();
      });

      this.addEventListener('touchstart', (event) => this.#touchStart(event), { passive: true });
      this.addEventListener('touchend', (event) => this.#touchEnd(event), { passive: true });
    }

    connectedCallback() {
      this.#resizeObserver ??= new ResizeObserver(() => this.#updateAutoCount());
      this.#resizeObserver.observe(this);
      this.#listenToPage();
      this.#ready = this.#restore();
      // Phones: a swipe down at the top opens the menu, so keep the browser's
      // pull-to-refresh out of the way. Maywater owns its page, as with @page.
      pageStyle('maywater-view-touch').textContent = `@media ${PHONE} { html { overscroll-behavior-y: contain; } }`;
    }

    disconnectedCallback() {
      this.#resizeObserver.disconnect();
      this.#pageListeners.abort();
      this.#endRange();
      holdPageStill(false);
    }

    /** Listeners outside the element, removed together when it leaves the page. */
    #listenToPage() {
      this.#pageListeners = new AbortController();
      const { signal } = this.#pageListeners;
      const on = (target, type, listener) => target?.addEventListener(type, listener, { signal });

      // Outside the bar and its menu — the months count as outside (on a phone they fill the screen).
      const nav = this.shadowRoot.querySelector('nav');
      on(document, 'click', (event) => {
        if (!event.composedPath().includes(nav)) this.#toggleMenu(false);
      });
      on(window, 'focus', () => this.reload());
      on(window, 'beforeprint', () => { this.#printing = true; });
      on(window, 'afterprint', () => { this.#printing = false; });
      on(window, 'resize', () => this.#fitToViewport()); // e.g. the address bar showing or hiding
      on(window.visualViewport, 'resize', () => this.#fitToViewport()); // pinching
      on(document, 'fullscreenchange', () => this.#updateFullScreen());
    }

    /** A calendar was ticked or unticked, or files were picked with the plain file input. */
    #onMenuChange(input) {
      if (input.type === 'checkbox') this.setCalendarVisible(input.closest('li').dataset.id, input.checked);
      if (input.type === 'file') {
        const files = [...input.files];
        input.value = ''; // so the same file can be picked again
        this.#ready = this.#addAll(files);
      }
    }

    attributeChangedCallback(name) {
      if (!this.isConnected) return;
      if (name === 'id') this.#ready = this.#restore();
      else this.render();
    }

    // --- Parts of the element -----------------------------------------------

    get #months() {
      return this.shadowRoot.querySelector('.months');
    }

    get #panel() {
      return this.shadowRoot.querySelector('.panel');
    }

    // --- Calendars ----------------------------------------------------------

    get #storageKey() {
      return `${this.id || 'default'}:calendars`;
    }

    /** Chrome and Edge can hand out file handles, which can be remembered; others only give the file. */
    get #canRemember() {
      return typeof window.showOpenFilePicker === 'function';
    }

    /** Resolves when the current load, reload or add has finished. */
    get ready() {
      return this.#ready;
    }

    get calendars() {
      return this.#records.map(({ id, calendar, fileName, visible, status }) => (
        { id, name: calendar?.name || fileName, fileName, visible, status }
      ));
    }

    /** Add a FileSystemFileHandle (remembered) or File (this session only). Re-adding the same file is a no-op. */
    async addCalendar(source) {
      const isHandle = typeof source.getFile === 'function';
      let record = await this.#findRecord(source, isHandle);
      if (!record) {
        record = newRecord({ fileName: source.name });
        this.#records.push(record);
      }
      if (isHandle) record.handle = source;
      else record.file = source;

      await this.#read(record);
      this.#commit();
      return this.calendars.find((calendar) => calendar.id === record.id);
    }

    /** The record already showing this file, if any. */
    async #findRecord(source, isHandle) {
      if (!isHandle) return this.#records.find((record) => !record.handle && record.fileName === source.name);
      for (const record of this.#records) {
        if (record.handle && (await record.handle.isSameEntry?.(source))) return record;
      }
      return undefined;
    }

    /** One at a time, so the menu keeps their order. */
    async #addAll(sources) {
      for (const source of sources) await this.addCalendar(source);
    }

    removeCalendar(id) {
      this.#records = this.#records.filter((record) => record.id !== id);
      this.#commit();
    }

    setCalendarVisible(id, visible) {
      const record = this.#records.find((record) => record.id === id);
      if (!record) return;
      record.visible = Boolean(visible);
      this.#commit();
    }

    /** Read every calendar from disk again. */
    reload() {
      return this.#readAll(this.#records);
    }

    /** Must run from a click: asks the browser for read access to remembered files. */
    #grantAccess() {
      const waiting = this.#records.filter((record) => record.status === 'permission');
      return this.#readAll(waiting, { ask: true });
    }

    #readAll(records, options) {
      this.#ready = Promise.all(records.map((record) => this.#read(record, options)))
        .then(() => this.#updateCalendars());
      return this.#ready;
    }

    /** Read one calendar's file. Never throws; the outcome is in record.status. */
    async #read(record, { ask = false } = {}) {
      try {
        if (record.handle && !(await this.#mayRead(record.handle, ask))) {
          record.status = 'permission';
          return;
        }
        const file = record.handle ? await record.handle.getFile() : record.file;
        record.calendar = parseCalendar(await file.text());
        record.status = record.calendar.events.length ? 'ok' : 'empty';
      } catch {
        record.calendar = null;
        record.status = 'missing';
      }
    }

    /** Is reading this file allowed? With `ask`, the browser asks the viewer if needed. */
    async #mayRead(handle, ask) {
      let permission = (await handle.queryPermission?.({ mode: 'read' })) ?? 'granted';
      if (permission !== 'granted' && ask) permission = await handle.requestPermission({ mode: 'read' });
      return permission === 'granted';
    }

    /** "Åbn .ics-fil…": the browser's file picker, or a plain file input where files can't be remembered. */
    #pickFiles() {
      if (this.#canRemember) this.#ready = this.#pickHandles();
      else this.shadowRoot.querySelector('input[type=file]').click(); // continues in #onMenuChange
    }

    async #pickHandles() {
      let handles;
      try {
        handles = await window.showOpenFilePicker({
          multiple: true,
          types: [{ description: 'iCalendar', accept: { 'text/calendar': ['.ics'] } }],
        });
      } catch {
        return; // picker cancelled
      }
      await this.#addAll(handles);
    }

    /** Bring back the calendars remembered from last time. */
    async #restore() {
      const key = this.#storageKey;
      this.#records = [];
      const saved = await this.#loadSaved(key);
      if (key !== this.#storageKey) return; // the element got another id meanwhile

      const restored = saved
        .filter((entry) => entry?.handle)
        .map(({ id, handle, visible }) => (
          newRecord({ id, handle, fileName: handle.name, visible: visible !== false })
        ));
      const addedMeanwhile = this.#records; // opened while the remembered list was loading
      this.#records = [...restored, ...addedMeanwhile];
      this.#updateCalendars();

      await Promise.all(restored.map((record) => this.#read(record)));
      if (addedMeanwhile.length) this.#commit();
      else this.#updateCalendars();
    }

    async #loadSaved(key) {
      try {
        return (await globalThis.Maywater.handleStore.get(key)) || [];
      } catch {
        return []; // IndexedDB unavailable or blocked: start empty
      }
    }

    /** The list changed: remember it and redraw. */
    #commit() {
      this.#message = '';
      this.#save();
      this.#updateCalendars();
    }

    /** Remember the file handles and which are ticked. Plain files can't be remembered. */
    async #save() {
      const saved = this.#records
        .filter((record) => record.handle)
        .map(({ id, handle, visible }) => ({ id, handle, visible }));
      try {
        await globalThis.Maywater.handleStore.set(this.#storageKey, saved);
      } catch {
        this.#message = strings.saveError;
        this.#renderMenu();
      }
    }

    /** The calendars changed: work out the days and projects again, and redraw. */
    #updateCalendars() {
      const shown = this.#records
        .filter((record) => record.visible && record.calendar)
        .map(({ id, calendar, fileName }) => ({ id, name: calendar.name || fileName, events: calendar.events }));
      this.#wallCalendar = createWallCalendar(shown);

      const projects = shown
        .map((calendar) => {
          const { activities, milestones } = fillWallCalendar(calendar);
          return { id: calendar.id, name: calendar.name, milestones, ...sortLanes(activities) };
        })
        .filter(({ activities, milestones }) => activities.length || milestones.length);
      this.#projects = projects.slice(0, MAX_PROJECTS);
      this.#extraProjects = new Set(projects.slice(MAX_PROJECTS).map(({ id }) => id));
      this.render();
    }

    // --- Navigation and menu ------------------------------------------------

    #toggleMenu(open = this.#panel.hidden) {
      this.#panel.hidden = !open;
      this.shadowRoot.querySelector('.burger').setAttribute('aria-expanded', String(open));
    }

    /** As many months as fit the width, unless the page asks for a number. */
    get #isAutoMonths() {
      return (this.getAttribute('months') || 'auto') === 'auto';
    }

    get monthCount() {
      if (!this.#isAutoMonths) return clamp(parseInt(this.getAttribute('months'), 10) || 1, 1, MAX_MONTHS);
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
      const count = clamp(Math.floor((this.clientWidth + gap) / (columnWidth + gap)), 1, MAX_MONTHS);
      const phone = isPhoneLandscape();
      if (count !== this.#autoCount || phone !== this.#phoneLandscape) {
        this.#autoCount = count;
        this.#phoneLandscape = phone;
        if (this.#isAutoMonths) this.render();
      }
    }

    // --- Rendering ----------------------------------------------------------

    render() {
      this.#renderMenu();
      this.#updatePrintLayout();

      const start = this.start;
      const plan = this.#visiblePlan(start, this.monthCount);
      const fragment = document.createDocumentFragment();
      for (let i = 0; i < this.monthCount; i++) {
        fragment.append(this.#renderMonth(new Date(start.getFullYear(), start.getMonth() + i, 1), plan));
      }
      const months = this.#months;
      months.classList.toggle('phone-landscape', this.#isAutoMonths && isPhoneLandscape());
      months.style.setProperty('--plan-lanes', plan.lanes);
      months.replaceChildren(fragment);
      if (this.#range) this.#paintRange(); // e.g. calendars re-read mid-drag
      this.#fitToViewport();
      this.#updateFullScreen();
    }

    #renderMenu() {
      const panel = this.#panel;
      const statuses = this.#records.map((record) => record.status);
      this.shadowRoot.querySelector('.burger').classList.toggle('attention', statuses.some(needsAttention));
      panel.querySelector('.grant').hidden = !statuses.includes('permission');
      panel.querySelector('.hint').textContent = this.#canRemember ? strings.hint : strings.hintNoHandles;
      panel.querySelector('.empty').textContent = this.#records.length ? '' : strings.empty;
      panel.querySelector('.message').textContent = this.#message;

      const rows = this.calendars.map((calendar) => {
        const row = fromTemplate(calendarRowTemplate);
        row.dataset.id = calendar.id;
        row.querySelector('input').checked = calendar.visible;
        const name = row.querySelector('.cal-name');
        name.textContent = calendar.name;
        name.title = calendar.fileName;
        const project = this.#projects.findIndex(({ id }) => id === calendar.id);
        const swatch = planSymbol('■').querySelector('svg');
        swatch.classList.add('swatch', project >= 0 ? `p${project + 1}` : 'other');
        name.before(swatch);
        const status = row.querySelector('.status');
        const tooMany = this.#extraProjects.has(calendar.id);
        status.textContent = tooMany ? strings.tooManyProjects : strings.status[calendar.status] || '';
        status.classList.toggle('problem', tooMany || needsAttention(calendar.status));
        const remove = row.querySelector('.remove');
        remove.setAttribute('aria-label', `${strings.remove} ${calendar.name}`);
        remove.title = strings.remove;
        return row;
      });
      panel.querySelector('.cals').replaceChildren(...rows);
    }

    /**
     * The plan items in the months shown, by day. Each project has its own block of
     * lanes (project 1 at the right edge, then 2, then 3). Lanes are sorted for the
     * whole project, not just the months shown, so a bar never moves sideways when
     * you change month. `lanes` is how many the bars shown need room for.
     */
    #visiblePlan(start, monthCount) {
      const shownFrom = start;
      const shownTo = new Date(start.getFullYear(), start.getMonth() + monthCount, 0);
      const isShown = (event) => event.end >= shownFrom && event.start <= shownTo;

      const bars = new Map(); // YYYY-MM-DD → [{ lane, first, last, title, project }]
      const names = new Map(); // YYYY-MM-DD → [{ symbol, text, milestone, project, title }]
      const add = (map, key, value) => map.set(key, [...(map.get(key) || []), value]);
      let lanes = 0;
      let projectLane = 0; // the first lane of the project's block

      for (const [index, project] of this.#projects.entries()) {
        for (const activity of project.activities.filter(isShown)) {
          const firstKey = toKey(activity.start);
          const lastKey = toKey(activity.end);
          const title = this.#activityTitle(activity, project);
          const lane = projectLane + activity.lane;
          lanes = Math.max(lanes, lane + 1);

          // One piece of the bar on each day shown.
          const from = activity.start < shownFrom ? shownFrom : activity.start;
          const to = activity.end > shownTo ? shownTo : activity.end;
          for (const date of datesBetween(from, to)) {
            const key = toKey(date);
            add(bars, key, { lane, first: key === firstKey, last: key === lastKey, title, project: index });
          }
          // The name on its first day, unless that is before the months shown.
          if (activity.name && activity.start >= shownFrom) {
            add(names, firstKey, { symbol: '▼', text: activity.name, project: index, title });
          }
        }
        for (const { start: date, name } of project.milestones.filter(isShown)) {
          add(names, toKey(date), { symbol: '▶', text: name, milestone: true, project: index });
        }
        projectLane += project.lanes;
      }
      return { lanes, bars, names };
    }

    /** Hover text: "Design · 9 arbejdsdage · 4. jan. 2028 – 14. jan. 2028 (Projekt Intranet)". */
    #activityTitle({ name, start, end }, project) {
      const workdays = workdaysText(workdaysBetween(start, end, this.#wallCalendar));
      const dates = `${FORMAT.date.format(start)} – ${FORMAT.date.format(end)}`;
      return [name, workdays, `${dates} (${project.name})`].filter(Boolean).join(' · ');
    }

    /** One month: heading, day rows, week numbers and the work-day total. `first` is its 1st. */
    #renderMonth(first, plan) {
      const section = fromTemplate(monthTemplate);
      const days = daysInMonth(first.getFullYear(), first.getMonth());

      this.#renderHeading(section, first);
      section.querySelector('ol').append(...days.map((date) => this.#renderDay(date, plan)));
      section.querySelector('.days').style.setProperty('--missing', ROWS - days.length);
      this.#renderWeekNumbers(section, first, days.length);
      this.#renderSummary(section, first);
      return section;
    }

    #renderHeading(section, first) {
      const heading = section.querySelector('h2');
      heading.textContent = capitalize(FORMAT.month.format(first));
      heading.id = `m-${toKey(first).slice(0, 7)}`;
      section.setAttribute('aria-labelledby', heading.id);
    }

    #renderDay(date, plan) {
      const key = toKey(date);
      const { kind, items } = this.#wallCalendar.get(key) ?? { kind: null, items: [] };

      const row = fromTemplate(dayTemplate);
      row.dataset.date = key;
      const dayStyle = STYLED_CATEGORIES[kind]?.style;
      if (dayStyle) row.classList.add(dayStyle);
      if (key === toKey(today())) {
        row.classList.add('today');
        row.setAttribute('aria-current', 'date');
      }

      const weekday = row.querySelector('.wd');
      weekday.textContent = FORMAT.weekday.format(date).toUpperCase();
      weekday.title = FORMAT.fullDate.format(date);

      const number = row.querySelector('.num');
      number.textContent = date.getDate();
      number.dateTime = key;

      this.#renderNames(row, items, plan.names.get(key) ?? []);
      this.#renderBars(row, plan.bars.get(key) ?? []);
      this.#renderSourceTip(row, date, items);
      row.querySelector('slot').name = key;
      return row;
    }

    /** Next to the date: holiday names first, then activities (▼) and milestones (▶) that start here. */
    #renderNames(row, items, planNames) {
      const holidays = items.map((item) => item.name).filter(Boolean);
      const names = row.querySelector('.name');
      names.textContent = [...new Set(holidays)].join(' · ');

      for (const { symbol, text, milestone, project, title } of planNames) {
        const name = document.createElement('span');
        if (title) name.title = title;
        name.className = milestone ? 'plan-name milestone' : 'plan-name';
        if (project) name.classList.add(`p${project + 1}`);
        if (names.textContent) name.append(' · ');
        name.append(planSymbol(symbol));
        if (text) name.append(` ${text}`);
        names.append(name);
      }
      if (names.textContent) row.querySelector('.note').title = names.textContent;
    }

    /** This day's piece of each activity bar. */
    #renderBars(row, bars) {
      for (const { lane, first, last, title, project } of bars) {
        const bar = document.createElement('span');
        bar.className = 'bar';
        bar.classList.toggle('first', first);
        bar.classList.toggle('last', last);
        if (project) bar.classList.add(`p${project + 1}`);
        bar.style.setProperty('--lane', lane);
        bar.title = title;
        row.querySelector('.plan').append(bar);
      }
    }

    /** Tooltip on the date label listing what shaded the day, and from which calendar. */
    #renderSourceTip(row, date, items) {
      const shading = items.filter((item) => strings.kinds[item.kind]);
      if (!shading.length) return;

      const tip = document.createElement('span');
      tip.className = 'tip';
      tip.id = `tip-${toKey(date)}`;
      tip.setAttribute('role', 'tooltip');

      const title = document.createElement('strong');
      title.textContent = capitalize(FORMAT.fullDate.format(date));
      const list = document.createElement('ul');
      for (const { kind, name, calendar } of shading) {
        const entry = document.createElement('li');
        const source = document.createElement('span');
        source.className = 'src';
        source.textContent = `(${calendar})`;
        entry.append(name ? `${strings.kinds[kind]}: ${name} ` : `${strings.kinds[kind]} `, source);
        list.append(entry);
      }
      tip.append(title, list);

      const label = row.querySelector('.label');
      label.append(tip);
      label.tabIndex = 0;
      label.setAttribute('aria-describedby', tip.id);
      row.querySelector('.wd').removeAttribute('title'); // the tip replaces it
    }

    /**
     * One faint week number per week, over its Monday–Saturday rows so Sundays stay
     * free. A week split with another month is drawn as if it were whole (its
     * Monday may lie before the 1st, its Saturday after the last day) and the
     * month's edges clip it.
     */
    #renderWeekNumbers(section, first, lastDay) {
      const weeks = section.querySelector('.weeks');
      weeks.style.setProperty('--rows', lastDay);
      const firstMonday = 1 - ((first.getDay() + 6) % 7); // may be ≤ 0: in the previous month
      for (let monday = firstMonday; monday <= lastDay; monday += 7) {
        const saturday = monday + 5;
        if (saturday < 1) continue; // only the Sunday is in this month: nothing to show
        const mark = document.createElement('div');
        mark.className = 'week-mark';
        mark.style.setProperty('--from', monday - 1);
        mark.style.setProperty('--count', 6);
        mark.append(weekNumber(isoWeek(addDays(first, monday - 1))));
        weeks.append(mark);
      }
    }

    /** Work days in the month and, in the current month, how many are left. */
    #renderSummary(section, first) {
      const isCurrentMonth = first.getTime() === thisMonth().getTime();
      const from = isCurrentMonth ? today() : null;
      const count = countWorkdays(first.getFullYear(), first.getMonth(), this.#wallCalendar, from);
      const summary = section.querySelector('.summary');
      if (!count) summary.textContent = strings.noData;
      else summary.textContent = workdaysText(count.total);
      if (count && isCurrentMonth) summary.append(` · ${count.remaining} ${strings.left}`);
    }

    // --- Printing -----------------------------------------------------------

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
      pageStyle('maywater-view-page').textContent = `@page { size: ${size}; margin: ${PRINT_MARGIN}; }`;
      const months = this.#months;
      months.style.setProperty('--print-columns', columns);
      const height = orientation === 'portrait' ? long : short;
      months.style.setProperty('--print-height', `calc(${height} - 2 * ${PRINT_MARGIN})`);
    }

    // --- Phones: fitting the screen -----------------------------------------

    /**
     * Size the rows so the months fit the screen, upright (one month) and sideways
     * (six). With nothing to scroll, the page is also held still: dragging only
     * opens or closes the menu. (While a pulled-down page bounces, Safari reports a
     * shorter screen, and the rows would shrink with it.)
     */
    #fitToViewport() {
      const months = this.#months;
      const sideways = months.classList.contains('phone-landscape');
      const fit = sideways || isPhonePortrait();
      months.classList.toggle('fit', fit);
      if (!fit || isZoomed()) { // zoomed: let a finger move around the enlarged page
        holdPageStill(false);
        return;
      }
      const row = this.#fittingRowHeight();
      const least = sideways ? 6 : 12; // px; sideways the text is about half the size
      months.style.setProperty('--fit-row', `${Math.max(least, row)}px`);
      holdPageStill(row >= least && (sideways || this.monthCount === 1));
    }

    /**
     * The screen height, less the page margin above (taken as the same below), the
     * nav, the month heading and the work-day total, shared by 31 rows.
     */
    #fittingRowHeight() {
      const zoom = window.visualViewport; // its height shrinks when pinched larger
      const screen = zoom ? zoom.height * zoom.scale : window.innerHeight;
      const margin = this.getBoundingClientRect().top + window.scrollY;
      const nav = this.shadowRoot.querySelector('nav').offsetHeight;

      const section = this.shadowRoot.querySelector('section');
      const list = section.querySelector('ol');
      const currentRow = list.getBoundingClientRect().height / list.children.length;
      const headingAndTotal = section.getBoundingClientRect().height - currentRow * ROWS;

      return (screen - 2 * margin - nav - headingAndTotal) / ROWS;
    }

    /** The corner on a phone: the full-screen icon in a tab that can go full screen and hasn't, otherwise ☰. */
    #updateFullScreen() {
      const offer = isPhone() && Boolean(document.fullscreenEnabled) && !document.fullscreenElement && !isInstalled();
      this.shadowRoot.querySelector('.full-screen').hidden = !offer;
      this.shadowRoot.querySelector('nav').classList.toggle('full', isPhone() && !offer);
    }

    // --- Phones: swipes -----------------------------------------------------

    #touchStart(event) {
      this.#touch = null;
      if (event.touches.length !== 1 || !isPhone() || isZoomed()) return; // zoomed: a drag moves the page
      const { clientX: x, clientY: y } = event.touches[0];
      const onDate = event.composedPath().some((node) => node.classList?.contains('label')); // drag-to-count
      const panel = this.#panel;
      // Swiping up in a menu taller than the screen scrolls it; at its end, it closes the menu.
      const moreBelow = panel.scrollTop + panel.clientHeight < panel.scrollHeight - 1;
      const scrollsMenu = moreBelow && event.composedPath().includes(panel);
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
      // Far enough, and clearly more in this direction than across it; a slanted drag does nothing.
      const isSwipe = (along, across) => Math.abs(along) >= SWIPE && Math.abs(along) > 1.5 * Math.abs(across);
      const horizontal = isSwipe(dx, dy);
      const vertical = isSwipe(dy, dx);
      if (horizontal) this.shift(dx < 0 ? 1 : -1);
      else if (vertical && dy > 0 && start.opensMenu) this.#toggleMenu(true);
      else if (vertical && dy < 0 && !this.#panel.hidden && !start.scrollsMenu) this.#toggleMenu(false);
    }

    // --- Work days between two dates (drag from a date box) -----------------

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
      this.#range = { from: day.dataset.date, to: day.dataset.date, listeners: new AbortController() };
      this.#months.classList.add('selecting');

      const { signal } = this.#range.listeners;
      const on = (type, listener) => window.addEventListener(type, listener, { signal });
      const isSameFinger = (other) => other.pointerId === event.pointerId;
      on('pointermove', (move) => { if (isSameFinger(move)) this.#moveRange(move); });
      on('pointerup', (up) => { if (isSameFinger(up)) this.#endRange(); });
      on('pointercancel', (cancel) => { if (isSameFinger(cancel)) this.#endRange(); });
      on('keydown', (key) => { if (key.key === 'Escape') this.#endRange(); });
      on('blur', () => this.#endRange());

      this.#paintRange();
      this.#placeRangeTip(event);
    }

    #moveRange(event) {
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
      this.#range.listeners.abort();
      this.#range = null;
      this.#months.classList.remove('selecting');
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

      const tip = this.shadowRoot.querySelector('.range-tip');
      const hasData = this.#wallCalendar.size > 0;
      const count = workdaysBetween(fromKey(first), fromKey(last), this.#wallCalendar);
      tip.querySelector('strong').textContent = hasData ? workdaysText(count) : strings.noData;

      const firstDate = fromKey(first);
      const lastDate = fromKey(last);
      const format = firstDate.getFullYear() === lastDate.getFullYear() ? FORMAT.dateNoYear : FORMAT.date;
      const dates = first === last ? [firstDate] : [firstDate, lastDate];
      tip.querySelector('.src').textContent = dates.map((date) => format.format(date)).join(' – ');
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
  }

  customElements.define('maywater-view', MaywaterView);

  // ---------------------------------------------------------------------------
  // The stylesheet: colours, page and buttons, menu, months and days, week numbers,
  // project bars, tooltips, counting work days, phones, print. Later parts override
  // earlier ones, so phones and print come last.
  // ---------------------------------------------------------------------------

  function stylesheet() {
    // Not to be seen, but still there for screen readers.
    const OUT_OF_SIGHT = `
      position: absolute;
      width: 1px;
      height: 1px;
      padding: 0;
      border: 0;
      overflow: hidden;
      clip-path: inset(50%);`;
    const TOUCH_SIZE = '44px'; // Apple's recommended size for anything you tap
    const SIX_MONTHS_EM = PHONE_LANDSCAPE_MONTHS * MIN_MONTH_WIDTH_EM + PHONE_LANDSCAPE_MONTHS - 1; // with 1em gaps

    return `
    /* --- Colours -------------------------------------------------------------
       Warm greys for structure, one accent hue for what you track (after Tufte).
       Pages can set these to change the look; see the README. */

    :host {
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

    /* --- Page and buttons ---------------------------------------------------- */

    :host {
      display: block;
      font-family: Verdana, Geneva, sans-serif;
      color: var(--maywater-text);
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
    /* A dot in the corner: a calendar in the menu needs attention. */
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
    .full-screen { display: none; } /* phones only */

    /* --- Menu ---------------------------------------------------------------- */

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
    .panel p { margin: 0 0 0.75em; color: var(--maywater-muted); }
    .panel p:empty { display: none; }
    .panel .message { color: var(--maywater-accent); }
    .panel .hint { margin: 0.75em 0 0; font-size: 0.9em; }
    .panel .actions { display: flex; flex-wrap: wrap; gap: 0.4em; }
    .panel .actions button { font-size: 1em; }

    /* The calendars: tick box, colour, name, status and ✕. */
    .cals { list-style: none; margin: 0 0 0.75em; padding: 0; }
    .cals li { display: flex; align-items: center; gap: 0.25em; padding: 0.15em 0; }
    .cals label { flex: 1; min-width: 0; display: flex; align-items: center; gap: 0.4em; cursor: pointer; }
    .cals .swatch { flex: none; width: 0.6em; height: 1em; fill: var(--bar); }
    .cals .swatch.other { fill: var(--maywater-faint); } /* not a drawn project */
    .cals .cal-name { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .cals .status { flex: none; font-size: 0.85em; color: var(--maywater-muted); }
    .cals .status:empty { display: none; }
    .cals .status.problem { color: var(--maywater-accent); }
    .cals .remove { border: 0; padding: 0.1em 0.4em; color: var(--maywater-muted); }

    /* --- Months and days -----------------------------------------------------
       Little ink: no box, no column divider and no lines between days. All rows
       are the same height, so days line up across months. */

    .months {
      display: grid;
      grid-template-columns: repeat(auto-fill, minmax(min(100%, ${MIN_MONTH_WIDTH_EM}em), 1fr));
      gap: 1.5em 1em;
      align-items: start;
      --row: 1.6em; /* one day's height */
    }
    h2 {
      margin: 0 0 0.25em;
      font-size: 1em;
      font-weight: bold;
      text-align: center;
    }
    /* Months shorter than 31 days leave the missing rows empty, so the work-day totals
       line up. (A border: outside the week numbers' box, and it can't collapse like a margin.) */
    .days { position: relative; border-bottom: calc(var(--missing, 0) * var(--row)) solid transparent; }
    ol {
      position: relative;
      z-index: 1; /* above the week numbers */
      list-style: none;
      margin: 0;
      padding: 0;
    }
    ol > li {
      position: relative;
      display: flex;
      align-items: stretch;
      min-height: var(--row);
      line-height: var(--row);
      padding-right: calc(var(--plan-lanes, 0) * 0.5em); /* keeps names clear of the project bars */
    }
    .summary {
      margin: 0.3em 0 0;
      font-size: 0.8em;
      text-align: center;
      color: var(--maywater-muted);
    }

    /* The date box: weekday letter and day number, close together. Drag from it to
       count work days, so it neither selects text nor scrolls the page. */
    .label {
      display: flex;
      flex: none;
      width: 2.1em;
      padding: 0 0.3em;
      cursor: crosshair;
      user-select: none;
      -webkit-user-select: none;
      touch-action: none;
    }
    .label[tabindex] { cursor: help; } /* has a tooltip */
    .label:focus-visible { outline-offset: -2px; }
    .wd { flex: 1; text-decoration: none; }
    .num { text-align: right; }
    .wd, .num { font-size: 0.85em; }
    .wd, .num, .name { color: var(--maywater-faint); }

    /* Names and notes, beside the date box. */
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

    /* The styles of STYLED_CATEGORIES: fully shaded, and half shaded. */
    .off { background: var(--maywater-shade); }
    .partial .label { background: var(--maywater-shade); }

    /* Today: the whole row inverted (black with white text; the reverse in dark mode).
       Symbols and bars keep their project colour. Not printed. */
    @media screen {
      li.today { background: var(--maywater-text); }
      li.today.in-range { background-color: var(--maywater-muted); }
      li.today .label { background: none; }
      li.today :is(.wd, .num, .note, .name, .plan-name), li.today .note ::slotted(*) { color: var(--maywater-bg); }
    }

    /* --- Week numbers --------------------------------------------------------
       One large, very faint number per week, centred over that week's rows. It lies
       under the rows, so the grey of days off covers it, and never takes the pointer.
       A week split with another month keeps its full size and is clipped at the edge. */

    .weeks { position: absolute; inset: 0; pointer-events: none; z-index: 0; overflow: hidden; }
    .week-mark {
      position: absolute;
      left: 2.7em; /* clear of the date box: 2.1em + padding */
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

    /* --- Project bars and names ----------------------------------------------
       --name colours the names (dark enough to read), --bar the bars and symbols.
       Dates never change colour. */

    .bar, .plan-name, .swatch { --name: var(--maywater-plan); --bar: var(--maywater-plan-bar); }
    .p2 { --name: var(--maywater-plan-2); --bar: var(--maywater-plan-bar-2); }
    .p3 { --name: var(--maywater-plan-3); --bar: var(--maywater-plan-bar-3); }

    /* One lane per overlapping activity, from the right edge of the column leftwards
       (see sortLanes). Each day draws its piece; the first and last have rounded ends. */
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

    /* ▼ before an activity's name, ▶ (the same triangle turned) before a milestone's:
       SVG in a 6×10 box (see planSymbol), 1.75 × a capital letter's height and centred
       on the capitals' midline. */
    .plan-name { color: var(--name); }
    .plan-name .symbol { color: var(--bar); }
    .plan-name .symbol svg {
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
    /* The character itself, for copying and screen readers. */
    .plan-name .symbol .sr { ${OUT_OF_SIGHT}
      white-space: nowrap;
    }

    /* --- Tooltips ------------------------------------------------------------
       .tip on a shaded date says which calendars shaded it; .range-tip follows the
       pointer and counts work days. */

    .tip, .range-tip {
      padding: 0.4em 0.6em;
      font-size: 0.75em;
      line-height: 1.4;
      color: var(--maywater-text);
      background: var(--maywater-bg);
      border: 1px solid var(--maywater-line);
      border-radius: 4px;
      box-shadow: 0 2px 8px rgb(0 0 0 / 0.2);
    }
    .tip strong, .range-tip strong { display: block; }
    .tip .src, .range-tip .src { color: var(--maywater-muted); }

    .tip {
      display: none;
      position: absolute;
      left: 0;
      top: 100%;
      z-index: 3; /* above the project bars */
      width: max-content;
      max-width: 20em;
      font-weight: normal;
      white-space: normal;
    }
    .label:hover .tip, .label:focus .tip { display: block; }
    .tip strong { margin-bottom: 0.2em; }
    .tip ul { margin: 0; padding: 0 0 0 1em; }

    .range-tip {
      position: fixed;
      z-index: 4;
      pointer-events: none;
      white-space: nowrap;
    }
    .range-tip[hidden] { display: none; }

    /* --- Counting work days --------------------------------------------------
       While dragging from one date box to another, the days between are tinted
       (not grey, which means a day off). */

    .selecting { cursor: crosshair; user-select: none; -webkit-user-select: none; }
    .selecting .tip { display: none !important; }
    li.in-range, li.in-range.partial .label {
      background-image: linear-gradient(var(--maywater-range), var(--maywater-range));
    }

    /* --- Phones --------------------------------------------------------------
       Swipe left/right for months, swipe down for the menu, which then also
       offers ‹ I dag › for those who can't swipe. */

    @media ${PHONE} {
      nav { margin-bottom: 0; }
      nav > button, nav > .burger { ${OUT_OF_SIGHT}
      }

      /* The top right corner, beside the month heading: go full screen or, when that
         isn't on offer, ☰ — so everything can be reached by tapping. */
      .full-screen:not([hidden]), nav.full > .burger {
        display: flex;
        justify-content: flex-end;
        position: fixed;
        top: 0;
        right: 0;
        z-index: 2;
        width: ${TOUCH_SIZE};
        height: ${TOUCH_SIZE};
        padding: 6px 8px;
        color: var(--maywater-muted);
        background: none;
        border: 0;
        overflow: visible;
        clip-path: none;
      }
      .full-screen svg { width: 14px; height: 14px; }

      /* The page is held still, so a menu taller than the screen scrolls by itself. */
      .panel {
        --touch-height: ${TOUCH_SIZE};
        position: fixed;
        top: 0.5em;
        left: 0.5em;
        right: 0.5em;
        width: auto;
        max-height: calc(100dvh - 1em);
        overflow-y: auto;
        overscroll-behavior: contain;
        touch-action: pan-y;
      }
      .panel .phone-only { display: inline-block; min-width: ${TOUCH_SIZE}; }
      .panel .actions button, .cals label { min-height: var(--touch-height); }
      .cals li { padding: 0; }
      .cals input { width: 1.4em; height: 1.4em; }
      .cals .remove { min-width: ${TOUCH_SIZE}; min-height: var(--touch-height); }
    }

    /* Sideways, height is scarce: smaller icons, and touch heights nearer Apple's 28px minimum. */
    @media ${PHONE_LANDSCAPE} {
      .full-screen:not([hidden]), nav.full > .burger { padding: 4px 8px; }
      .full-screen svg, nav.full > .burger svg { width: 10px; height: 10px; }
      .panel { --touch-height: 32px; }
    }

    /* Sideways: six months across, text scaled so they fit the width. */
    .months.phone-landscape {
      grid-template-columns: repeat(${PHONE_LANDSCAPE_MONTHS}, minmax(0, 1fr));
      font-size: min(1em, calc((100vw - 2.5rem) / ${SIX_MONTHS_EM}));
    }

    /* Rows sized so whole months fit the screen (--fit-row is set by #fitToViewport).
       Screen only: printing keeps its own row heights. */
    @media screen {
      .months.fit { --row: var(--fit-row); }
      .months.fit ol > li { height: var(--row); min-height: 0; line-height: var(--row); }
      .months.fit .note { line-height: var(--row); }
      .months.fit .symbol svg { margin-top: -0.5em; } /* taller than a tight row: don't let it push the name down */
    }

    /* --- Print ---------------------------------------------------------------
       The months shown side by side, day rows filling the page height and lining up
       across months. The page size is set by #updatePrintLayout. */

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
        --heading: 7mm;
        --total: 5mm;
        --spare: 2mm; /* left free at the bottom of the page */
        --row: calc((var(--print-height, 277mm) - var(--heading) - var(--total) - var(--spare)) / ${ROWS});
        grid-template-columns: repeat(var(--print-columns, 1), minmax(0, 1fr));
        gap: 0 4mm;
      }
      section {
        container-type: inline-size;
        break-inside: avoid;
      }
      h2 {
        height: var(--heading);
        margin: 0;
        font-size: clamp(9pt, 6cqi, 16pt);
        line-height: var(--heading);
      }
      ol > li {
        box-sizing: border-box;
        min-height: 0;
        height: var(--row);
        line-height: 1;
        font-size: clamp(6pt, 5cqi, 12pt);
      }
      .weeks { font-size: clamp(6pt, 5cqi, 12pt); } /* as the rows, so the week numbers clear the dates */
      /* Close the hairline seam a PDF viewer may draw between two grey rows. */
      .off:has(+ .off) { box-shadow: 0 1px 0 var(--maywater-shade); }
      .label, .note { display: flex; align-items: center; }
      .note { line-height: 1; }
      .name { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; line-height: 1.3; }
      .summary {
        height: var(--total);
        margin: 0;
        font-size: clamp(6pt, 4cqi, 9pt);
        line-height: var(--total);
      }
    }
    `;
  }
})();
