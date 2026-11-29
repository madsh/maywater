// Generates calendars for scale testing:
//   ../../calendars/dk-2027-2036.ics   Danish base calendar, ten years, flat (one event per day)
//   fixtures/team-01.ics … team-10.ics  synthetic local calendars, ~100 events each (2027–2028)
//
// Usage: node scale/generate.js   (from test/)
import { mkdirSync, writeFileSync } from 'node:fs';

const FIRST_YEAR = 2027;
const LAST_YEAR = 2036;
const STAMP = '20261129T000000Z';

const pad = (n) => String(n).padStart(2, '0');
const ymd = (d) => `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}`;
const addDays = (d, n) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);

function easterSunday(year) {
  const a = year % 19, b = Math.floor(year / 100), c = year % 100, d = Math.floor(b / 4), e = b % 4;
  const f = Math.floor((b + 8) / 25), g = Math.floor((b - f + 1) / 3), h = (19 * a + b - d - g + 15) % 30;
  const i = Math.floor(c / 4), k = c % 4, l = (32 + 2 * e + 2 * i - h - k) % 7, m = Math.floor((a + 11 * h + 22 * l) / 451);
  const n = h + l - 7 * m + 114;
  return new Date(year, Math.floor(n / 31) - 1, (n % 31) + 1);
}

function nthSunday(year, month, n) {
  const first = new Date(year, month - 1, 1);
  return addDays(first, ((7 - first.getDay()) % 7) + (n - 1) * 7);
}

const RANK = { OBSERVANCE: 1, 'PARTIAL-NON-WORKING': 2, 'NON-WORKING': 3 };

function danishDays(year) {
  const easter = easterSunday(year);
  const e = (offset) => addDays(easter, offset);
  const f = (m, d) => new Date(year, m - 1, d);
  return [
    [f(1, 1), 'NON-WORKING', 'Nytårsdag'],
    [f(1, 6), 'OBSERVANCE', 'Helligtrekonger'],
    [e(-49), 'OBSERVANCE', 'Fastelavn'],
    [e(-7), 'NON-WORKING', 'Palmesøndag'],
    [e(-3), 'NON-WORKING', 'Skærtorsdag'],
    [e(-2), 'NON-WORKING', 'Langfredag'],
    [e(0), 'NON-WORKING', 'Påskedag'],
    [e(1), 'NON-WORKING', '2. påskedag'],
    [f(5, 1), 'OBSERVANCE', 'Arbejdernes kampdag'],
    [f(5, 5), 'OBSERVANCE', 'Befrielsesdag'],
    [nthSunday(year, 5, 2), 'OBSERVANCE', 'Mors dag'],
    [e(39), 'NON-WORKING', 'Kristi himmelfartsdag'],
    [e(49), 'NON-WORKING', 'Pinsedag'],
    [e(50), 'NON-WORKING', '2. pinsedag'],
    [f(6, 5), 'NON-WORKING', 'Grundlovsdag'],
    [f(6, 23), 'OBSERVANCE', 'Sankthansaften'],
    [f(11, 10), 'OBSERVANCE', 'Mortensaften'],
    [f(12, 13), 'OBSERVANCE', 'Luciadag'],
    [f(12, 24), 'NON-WORKING', 'Juleaften'],
    [f(12, 25), 'NON-WORKING', 'Juledag'],
    [f(12, 26), 'NON-WORKING', '2. juledag'],
    [f(12, 31), 'NON-WORKING', 'Nytårsaften'],
  ];
}

/** One event per day: weekends plus named days; the strictest kind wins, names are joined. */
function danishCalendar() {
  const days = new Map();
  const put = (date, kind, name) => {
    const key = ymd(date);
    const day = days.get(key) || { date, kind, names: [] };
    if (RANK[kind] > RANK[day.kind]) day.kind = kind;
    if (name && !day.names.includes(name)) day.names.push(name);
    days.set(key, day);
  };
  for (let date = new Date(FIRST_YEAR, 0, 1); date.getFullYear() <= LAST_YEAR; date = addDays(date, 1)) {
    if (date.getDay() === 6) put(date, 'PARTIAL-NON-WORKING');
    if (date.getDay() === 0) put(date, 'NON-WORKING');
  }
  for (let year = FIRST_YEAR; year <= LAST_YEAR; year++) {
    for (const [date, kind, name] of danishDays(year)) put(date, kind, name);
  }
  const events = [...days.values()]
    .sort((a, b) => a.date - b.date)
    .map((day) => [
      'BEGIN:VEVENT',
      `UID:dk-${ymd(day.date)}@maywater`,
      `DTSTAMP:${STAMP}`,
      `DTSTART;VALUE=DATE:${ymd(day.date)}`,
      ...(day.names.length ? [`SUMMARY:${day.names.join(' · ')}`] : []),
      `CATEGORIES:${day.kind}`,
      'END:VEVENT',
    ].join('\r\n'));
  return [
    'BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Maywater//Danmark//DA', 'CALSCALE:GREGORIAN',
    `X-WR-CALNAME:Danmark ${FIRST_YEAR}–${LAST_YEAR}`,
    ...events,
    'END:VCALENDAR', '',
  ].join('\r\n');
}

/** Small deterministic PRNG so fixtures are identical on every run. */
function random(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** ~100 events in 2027–2028: meetings, seminars, vacations and half days. */
function teamCalendar(n) {
  const rnd = random(n * 7919);
  const start = new Date(2027, 0, 1);
  const span = 730;
  const pick = (list) => list[Math.floor(rnd() * list.length)];
  const day = () => addDays(start, Math.floor(rnd() * span));
  const lines = [];
  const event = (uid, props) => lines.push(['BEGIN:VEVENT', `UID:team${n}-${uid}@maywater`, `DTSTAMP:${STAMP}`, ...props, 'END:VEVENT'].join('\r\n'));

  for (let i = 0; i < 60; i++) {                       // timed meetings, no category
    const d = day();
    const hour = 8 + Math.floor(rnd() * 8);
    event(`m${i}`, [
      `DTSTART;TZID=Europe/Copenhagen:${ymd(d)}T${pad(hour)}${pick(['00', '30'])}00`,
      `DTEND;TZID=Europe/Copenhagen:${ymd(d)}T${pad(hour + 1)}0000`,
      `SUMMARY:${pick(['Projektmøde', 'Statusmøde', 'Kundemøde', 'Sprint review', 'Planlægning'])}`,
    ]);
  }
  for (let i = 0; i < 20; i++) {                       // multi-day seminars, no category
    const d = day();
    event(`s${i}`, [`DTSTART;VALUE=DATE:${ymd(d)}`, `DTEND;VALUE=DATE:${ymd(addDays(d, 2 + Math.floor(rnd() * 2)))}`, `SUMMARY:${pick(['Seminar', 'Workshop', 'Konference'])}`]);
  }
  for (let i = 0; i < 10; i++) {                       // vacations: non-working ranges
    const d = day();
    event(`f${i}`, [`DTSTART;VALUE=DATE:${ymd(d)}`, `DTEND;VALUE=DATE:${ymd(addDays(d, 1 + Math.floor(rnd() * 10)))}`, 'SUMMARY:Ferie', 'CATEGORIES:NON-WORKING']);
  }
  for (let i = 0; i < 10; i++) {                       // half days
    event(`h${i}`, [`DTSTART;VALUE=DATE:${ymd(day())}`, `SUMMARY:${pick(['Halv dag', 'Kontoret lukker tidligt', 'Teamdag'])}`, 'CATEGORIES:PARTIAL-NON-WORKING']);
  }
  return ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Maywater//Scale test//DA', `X-WR-CALNAME:Team ${pad(n)}`, ...lines, 'END:VCALENDAR', ''].join('\r\n');
}

const calendars = new URL('../../calendars/', import.meta.url);
const fixtures = new URL('./fixtures/', import.meta.url);
mkdirSync(fixtures, { recursive: true });

const dk = danishCalendar();
writeFileSync(new URL('dk-2027-2036.ics', calendars), dk);
for (let n = 1; n <= 10; n++) writeFileSync(new URL(`team-${pad(n)}.ics`, fixtures), teamCalendar(n));

console.log(`dk-2027-2036.ics: ${(dk.match(/BEGIN:VEVENT/g) || []).length} events, ${(dk.length / 1024).toFixed(0)} KB`);
console.log('fixtures/team-01..10.ics: 100 events each');
