import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

// maywater-view.js is a classic script. Outside a browser it only defines globalThis.Maywater.
vm.runInThisContext(readFileSync(new URL('../maywater-view.js', import.meta.url), 'utf8'));
const { toKey, parseMonth, parseCalendar, createWallCalendar, countWorkdays, isWorkday } = globalThis.Maywater;

// Test copies, so the examples in calendars/ can be edited freely.
const read = (name) => readFileSync(new URL(`./fixtures/${name}`, import.meta.url), 'utf8');
const dk = parseCalendar(read('dk-2027-12.ics'));
const kontor = parseCalendar(read('kontor-2027-12.ics'));
const december = createWallCalendar([dk]);

/** Compact view of a day entry: its kind and "name (calendar)" per item. */
function day(days, key) {
  const entry = days.get(key);
  if (!entry) return undefined;
  return { kind: entry.kind, items: entry.items.map((i) => `${i.kind}:${i.name}@${i.calendar}`) };
}

/** The wall calendar of a single .ics text. */
const parseDays = (text) => createWallCalendar([parseCalendar(text)]);

const ics = (...lines) => ['BEGIN:VCALENDAR', ...lines, 'END:VCALENDAR'].join('\r\n');
const event = (...lines) => ['BEGIN:VEVENT', ...lines, 'END:VEVENT'].join('\r\n');

test('parseMonth is local, not UTC', () => {
  const d = parseMonth('2027-03-01');
  assert.equal(d.getFullYear(), 2027);
  assert.equal(d.getMonth(), 2);
  assert.equal(d.getDate(), 1);
  assert.equal(parseMonth('nonsense'), null);
  assert.equal(parseMonth('2027-13'), null);
});

test('example files: calendar names and days', () => {
  assert.equal(dk.name, 'Danmark – december 2027');
  assert.equal(kontor.name, 'Kontoret');
  assert.equal(december.size, 11);
  const D = 'Danmark – december 2027';
  assert.deepEqual(day(december, '2027-12-04'), { kind: 'PARTIAL-NON-WORKING', items: [`PARTIAL-NON-WORKING:@${D}`] });
  assert.deepEqual(day(december, '2027-12-05'), { kind: 'NON-WORKING', items: [`NON-WORKING:@${D}`] });
  assert.deepEqual(day(december, '2027-12-13'), { kind: 'OBSERVANCE', items: [`OBSERVANCE:Luciadag@${D}`] });
  assert.deepEqual(day(december, '2027-12-24'), { kind: 'NON-WORKING', items: [`NON-WORKING:Juleaften@${D}`] });
  assert.equal(december.get('2027-12-06'), undefined);
});

test('overlay: office calendar adds a partial day off on Friday 17th', () => {
  const both = createWallCalendar([dk, kontor]);
  assert.deepEqual(day(both, '2027-12-17'), {
    kind: 'PARTIAL-NON-WORKING',
    items: ['PARTIAL-NON-WORKING:Julefrokost@Kontoret'],
  });
  assert.equal(countWorkdays(2027, 11, december).total, 21);
  assert.equal(countWorkdays(2027, 11, both).total, 20);
});

test('overlay: the strictest kind wins and every source is kept', () => {
  const a = { name: 'A', events: parseCalendar(ics(event('DTSTART;VALUE=DATE:20271224', 'CATEGORIES:PARTIAL-NON-WORKING', 'SUMMARY:Halv dag'))).events };
  const b = { name: 'B', events: parseCalendar(ics(event('DTSTART;VALUE=DATE:20271224', 'CATEGORIES:NON-WORKING', 'SUMMARY:Lukket'))).events };
  const expected = ['PARTIAL-NON-WORKING:Halv dag@A', 'NON-WORKING:Lukket@B'];
  assert.deepEqual(day(createWallCalendar([a, b]), '2027-12-24'), { kind: 'NON-WORKING', items: expected });
  // Order of calendars changes item order, never the kind.
  assert.equal(createWallCalendar([b, a]).get('2027-12-24').kind, 'NON-WORKING');
});

test('the wall calendar has only what would be preprinted: no plans or meetings', () => {
  const days = parseDays(ics(
    event('DTSTART;VALUE=DATE:20271224', 'CATEGORIES:NON-WORKING', 'SUMMARY:Juleaften'),
    event('DTSTART;VALUE=DATE:20271220', 'DTEND;VALUE=DATE:20271229', 'SUMMARY:Planlægning'),
    event('DTSTART:20271224T090000', 'SUMMARY:Møde'),
  ));
  assert.deepEqual([...days.keys()], ['2027-12-24']);
  assert.deepEqual(day(days, '2027-12-24').items, ['NON-WORKING:Juleaften@']);
});

test('parser: CRLF or LF, folded lines, escapes, parameters', () => {
  const lines = [
    'BEGIN:VCALENDAR',
    'BEGIN:VEVENT',
    'DTSTART;VALUE=DATE:20270605',
    'SUMMARY;LANGUAGE=da:Grundlovsdag\\, fars dag',
    'CATEGORIES:non-working',
    'END:VEVENT',
    'BEGIN:VEVENT',
    'DTSTART;VALUE=DATE:20270623',
    'SUMMARY:Sankt',
    ' hansaften',
    'CATEGORIES:OBSERVANCE',
    'END:VEVENT',
    'END:VCALENDAR',
  ];
  for (const eol of ['\r\n', '\n']) {
    const days = parseDays(lines.join(eol));
    assert.deepEqual(day(days, '2027-06-05'), { kind: 'NON-WORKING', items: ['NON-WORKING:Grundlovsdag, fars dag@'] });
    assert.deepEqual(day(days, '2027-06-23'), { kind: 'OBSERVANCE', items: ['OBSERVANCE:Sankthansaften@'] });
  }
});

test('parser: unknown categories give a plain event; no date, cancelled or recurring is skipped', () => {
  const { events } = parseCalendar(ics(
    event('DTSTART;VALUE=DATE:20270101', 'CATEGORIES:PARTY', 'SUMMARY:Fest'),
    event('SUMMARY:No date', 'CATEGORIES:NON-WORKING'),
    event('DTSTART;VALUE=DATE:20270102', 'STATUS:CANCELLED', 'CATEGORIES:NON-WORKING'),
    event('DTSTART;VALUE=DATE:20270104', 'RRULE:FREQ=WEEKLY', 'CATEGORIES:NON-WORKING', 'SUMMARY:Hver mandag'),
    event('DTSTART;VALUE=DATE:20270105', 'RDATE;VALUE=DATE:20270112', 'SUMMARY:To tirsdage'),
  ));
  assert.deepEqual(events.map(({ name, kind }) => [name, kind]), [['Fest', null]]);
});

test('parser: timed and multi-day events', () => {
  const { events } = parseCalendar(ics(
    event('DTSTART;TZID=Europe/Copenhagen:20271208T093000', 'DTEND;TZID=Europe/Copenhagen:20271208T103000', 'SUMMARY:Projektmøde'),
    event('DTSTART;VALUE=DATE:20271215', 'DTEND;VALUE=DATE:20271217', 'SUMMARY:Seminar'),
    event('DTSTART:20271220T220000', 'DTEND:20271221T000000', 'SUMMARY:Til midnat'),
    event('DTSTART;VALUE=DATE:20271201', 'BEGIN:VALARM', 'TRIGGER:-PT15M', 'SUMMARY:Alarm text', 'END:VALARM', 'SUMMARY:Med alarm'),
  ));
  // Give them a kind, so they are on the wall calendar.
  const days = createWallCalendar([{ name: 'P', events: events.map((e) => ({ ...e, kind: 'OBSERVANCE' })) }]);
  assert.deepEqual(days.get('2027-12-08').items.map((i) => [i.name, i.time]), [['Projektmøde', '09:30']]);
  assert.ok(days.has('2027-12-15') && days.has('2027-12-16'));
  assert.ok(!days.has('2027-12-17'), 'DTEND date is exclusive');
  assert.ok(!days.has('2027-12-21'), 'ending at midnight does not touch the next day');
  assert.equal(days.get('2027-12-01').items[0].name, 'Med alarm');
});

/** The one event in a file with these lines, as [first day, last day, name, kind]. */
function only(...lines) {
  const { events } = parseCalendar(ics(event(...lines)));
  assert.equal(events.length, 1);
  const [{ start, end, name, kind }] = events;
  return [toKey(start), toKey(end), name, kind];
}

test('parser: a colon or semicolon inside quotes belongs to the parameter', () => {
  assert.deepEqual(
    only('DTSTART;TZID="Europe:Copenhagen;x":20271224T090000', 'SUMMARY;ALTREP="http://x.dk/a;b":Fest'),
    ['2027-12-24', '2027-12-24', 'Fest', null],
  );
  // Quotes in the text itself, and a quote that is never closed, are left alone.
  assert.equal(only('DTSTART:20271224', 'SUMMARY:Se "a:b" og "c')[2], 'Se "a:b" og "c');
  assert.equal(only('DTSTART:20271224', 'SUMMARY;X="a:Fest')[2], 'Fest');
});

test('parser: DURATION gives the length when there is no DTEND', () => {
  const lastDay = (start, ...lines) => only(`DTSTART${start}`, ...lines)[1];
  const allDay = ';VALUE=DATE:20271206';
  assert.equal(lastDay(allDay, 'DURATION:P1D'), '2027-12-06');
  assert.equal(lastDay(allDay, 'DURATION:P3D'), '2027-12-08');
  assert.equal(lastDay(allDay, 'DURATION:P2W'), '2027-12-19');
  assert.equal(lastDay(allDay, 'DURATION:PT24H'), '2027-12-06');
  assert.equal(lastDay(':20271206T220000', 'DURATION:PT1H30M'), '2027-12-06');
  assert.equal(lastDay(':20271206T220000', 'DURATION:PT2H'), '2027-12-06', 'ends at midnight');
  assert.equal(lastDay(':20271206T220000', 'DURATION:+P1DT3H'), '2027-12-08');
  assert.equal(lastDay(allDay, 'DURATION:P3D', 'DTEND;VALUE=DATE:20271208'), '2027-12-07', 'DTEND wins');
  for (const wrong of ['-P3D', 'P', 'three days', 'P999999999999D']) {
    assert.equal(lastDay(allDay, `DURATION:${wrong}`), '2027-12-06', wrong);
  }
});

test('parser: several CATEGORIES lines count together', () => {
  assert.equal(only('DTSTART:20271224', 'CATEGORIES:Work', 'CATEGORIES:NON-WORKING')[3], 'NON-WORKING');
  assert.equal(only('DTSTART:20271224', 'CATEGORIES:', 'CATEGORIES:OBSERVANCE')[3], 'OBSERVANCE');
  assert.equal(only('DTSTART:20271224', 'CATEGORIES:OBSERVANCE', 'CATEGORIES:NON-WORKING')[3], 'NON-WORKING');
  // Any other property counts the first time only.
  assert.equal(only('DTSTART:20271224', 'SUMMARY:Første', 'SUMMARY:Anden')[2], 'Første');
});

test('working days come only from the calendars', () => {
  assert.equal(isWorkday(new Date(2027, 11, 24), december), false); // Juleaften
  assert.equal(isWorkday(new Date(2027, 11, 4), december), false);  // Saturday, partial
  assert.equal(isWorkday(new Date(2027, 11, 13), december), true);  // Luciadag is an observance
  // No calendars shade nothing: a Sunday is just a day.
  assert.equal(isWorkday(new Date(2027, 11, 5), new Map()), true);
});

test('working-day counts', () => {
  // 31 days minus 4 Saturdays, 4 Sundays, Juleaften and Nytårsaften.
  assert.deepEqual(countWorkdays(2027, 11, december), { total: 21, remaining: 0 });
  assert.equal(countWorkdays(2027, 11, december, new Date(2027, 11, 27)).remaining, 4);
  // No kinds in the month → nothing to count.
  assert.equal(countWorkdays(2027, 10, december), null);
});
