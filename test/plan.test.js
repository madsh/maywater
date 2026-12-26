// Project plan: uncategorised all-day events. Two or more dates → activity (▼ name and a bar), one date → milestone (▶ name).
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { setupDom, mount, row, readCalendar, fakeHandle } from './dom.js';

const DK = 'dk-2027-12.ics';
const PLAN = 'projekt-2028.ics';

before(setupDom);

function ics(...events) {
  return ['BEGIN:VCALENDAR', 'VERSION:2.0', 'X-WR-CALNAME:Plan',
    ...events.flatMap((lines) => ['BEGIN:VEVENT', ...lines, 'END:VEVENT']), 'END:VCALENDAR'].join('\r\n');
}

const names = (items) => Array.from(items, (item) => item.name); // a Node array, not a jsdom-realm one
const bars = (view, date) => [...row(view, date).querySelectorAll('.bar')].map((bar) => ({
  lane: Number(bar.style.getPropertyValue('--lane')),
  first: bar.classList.contains('first'),
  last: bar.classList.contains('last'),
}));
const nameOf = (view, date) => row(view, date).querySelector('.name').textContent;

test('fillWallCalendar: ranges are activities, single all-day dates milestones; timed and categorised events are not plan items', () => {
  const { parseCalendar, fillWallCalendar } = window.Maywater;
  const calendar = parseCalendar(ics(
    ['DTSTART;VALUE=DATE:20280103', 'DTEND;VALUE=DATE:20280108', 'SUMMARY:Analyse'],
    ['DTSTART;VALUE=DATE:20280110', 'DTEND;VALUE=DATE:20280111', 'SUMMARY:Go/no-go'],   // DTEND exclusive: one date
    ['DTSTART;VALUE=DATE:20280112', 'SUMMARY:Review'],
    ['DTSTART:20280113T090000', 'DTEND:20280113T093000', 'SUMMARY:Standup'],            // timed
    ['DTSTART:20280114T090000', 'DTEND:20280116T170000', 'SUMMARY:Seminar'],            // timed, several days
    ['DTSTART;VALUE=DATE:20280101', 'SUMMARY:Nytårsdag', 'CATEGORIES:NON-WORKING'],
  ));
  const { activities, milestones } = fillWallCalendar(calendar);
  assert.deepEqual(names(activities), ['Analyse']);
  assert.equal(activities[0].end.getDate(), 7);
  assert.deepEqual(names(milestones), ['Go/no-go', 'Review']);
});

test('sortLanes puts overlapping activities in separate lanes and reuses free ones', () => {
  const { sortLanes } = window.Maywater;
  const d = (day) => new window.Date(2028, 0, day);
  const { lanes, activities } = sortLanes([
    { name: 'C', start: d(10), end: d(20) },
    { name: 'A', start: d(1), end: d(9) },
    { name: 'B', start: d(5), end: d(12) },
    { name: 'D', start: d(13), end: d(15) },
  ]);
  const lane = Object.fromEntries(activities.map((a) => [a.name, a.lane]));
  assert.deepEqual(lane, { A: 0, B: 1, C: 0, D: 1 });
  assert.equal(lanes, 2);
});

test('activities are ▼ names and bars with rounded ends, milestones a ▶ with their name', async () => {
  const view = await mount({ datetime: '2027-12' }, { calendars: [DK, PLAN] });
  assert.deepEqual(bars(view, '2027-12-01'), [{ lane: 0, first: true, last: false }]);
  assert.deepEqual(bars(view, '2027-12-10'), [{ lane: 0, first: false, last: false }]);
  assert.deepEqual(bars(view, '2027-12-17'), [{ lane: 0, first: false, last: true }]);
  assert.deepEqual(bars(view, '2027-12-18'), []);
  assert.equal(nameOf(view, '2027-12-01'), '▼ Forundersøgelse');
  assert.equal(row(view, '2027-12-01').querySelector('.symbol').textContent, '▼');
  // Hovering the ▼ name (as the bar) counts the activity's work days, start to end.
  assert.match(row(view, '2027-12-01').querySelector('.plan-name').title, /^Forundersøgelse · 13 arbejdsdage · /);
  assert.equal(row(view, '2027-12-01').querySelector('.symbol svg path').getAttribute('d'), 'M0 5H6L3 10Z');        // lower half…
  assert.equal(row(view, '2027-12-21').querySelector('.symbol svg path').getAttribute('d'), 'M0.5 2 5.5 5 0.5 8Z'); // the ▼ turned a quarter turn
  assert.equal(nameOf(view, '2027-12-02'), '');
  assert.equal(nameOf(view, '2027-12-21'), '▶ Beslutning');
  assert.ok(row(view, '2027-12-21').querySelector('.milestone'));
  assert.equal(row(view, '2027-12-01').querySelector('.milestone'), null); // an activity is not one
  assert.match(row(view, '2027-12-05').querySelector('.bar').title, /^Forundersøgelse · 13 arbejdsdage · 1\. dec\. 2027 – 17\. dec\. 2027 \(Projekt Intranet\)$/);
  view.remove();
});

test('plan names sit next to holiday names', async () => {
  const plan = fakeHandle('plan.ics', ics(['DTSTART;VALUE=DATE:20271224', 'SUMMARY:Deadline']));
  const view = await mount({ datetime: '2027-12' }, { calendars: [DK, plan] });
  assert.equal(nameOf(view, '2027-12-24'), 'Juleaften · ▶ Deadline');
  view.remove();
});

test('lanes are shared across the months shown, and bars continue between months', async () => {
  const view = await mount({ datetime: '2028-01', months: '2' }, { calendars: [PLAN] });
  assert.equal(view.shadowRoot.querySelector('.months').style.getPropertyValue('--plan-lanes'), '2');
  assert.deepEqual(bars(view, '2028-01-17'), [{ lane: 0, first: false, last: false }, { lane: 1, first: true, last: false }]);
  assert.deepEqual(bars(view, '2028-01-31'), [{ lane: 1, first: false, last: false }]);
  assert.deepEqual(bars(view, '2028-02-01'), [{ lane: 1, first: false, last: false }]);
  assert.equal(nameOf(view, '2028-02-11'), '▶ Demo');
  view.remove();
});

test('an activity that began before the months shown has a bar but no name', async () => {
  const view = await mount({ datetime: '2028-02' }, { calendars: [PLAN] });
  assert.deepEqual(bars(view, '2028-02-01'), [{ lane: 1, first: false, last: false }]);
  assert.equal(nameOf(view, '2028-02-01'), '');
  assert.match(row(view, '2028-02-01').querySelector('.bar').title, /^Udvikling · /);
  view.remove();
});

test('hiding the calendar hides its plan; the plan does not change work-day counts', async () => {
  const withPlan = await mount({ datetime: '2027-12' }, { calendars: [DK, PLAN] });
  const total = withPlan.shadowRoot.querySelector('.summary').textContent;
  const id = withPlan.calendars.find((c) => c.fileName === PLAN).id;
  withPlan.setCalendarVisible(id, false);
  assert.equal(withPlan.shadowRoot.querySelectorAll('.bar').length, 0);
  assert.equal(nameOf(withPlan, '2027-12-21'), '');
  assert.equal(withPlan.shadowRoot.querySelector('.summary').textContent, total);
  withPlan.remove();

  const without = await mount({ datetime: '2027-12' }, { calendars: [DK] });
  assert.equal(without.shadowRoot.querySelector('.summary').textContent, total);
  without.remove();
});

// --- Several projects --------------------------------------------------------

const project = (name, ...events) => fakeHandle(`${name}.ics`, ics(...events).replace('X-WR-CALNAME:Plan', `X-WR-CALNAME:${name}`));
const projectA = () => project('A', ['DTSTART;VALUE=DATE:20280103', 'DTEND;VALUE=DATE:20280108', 'SUMMARY:A1'], ['DTSTART;VALUE=DATE:20280110', 'SUMMARY:A-mål']);
const projectB = () => project('B', ['DTSTART;VALUE=DATE:20280104', 'DTEND;VALUE=DATE:20280107', 'SUMMARY:B1'], ['DTSTART;VALUE=DATE:20280105', 'DTEND;VALUE=DATE:20280112', 'SUMMARY:B2']);
const projectC = () => project('C', ['DTSTART;VALUE=DATE:20280103', 'DTEND;VALUE=DATE:20280105', 'SUMMARY:C1'], ['DTSTART;VALUE=DATE:20280111', 'SUMMARY:C-mål']);
const projectD = () => project('D', ['DTSTART;VALUE=DATE:20280103', 'DTEND;VALUE=DATE:20280120', 'SUMMARY:D1']);
const barsWithProject = (view, date) => [...row(view, date).querySelectorAll('.bar')].map((bar) => ({
  lane: Number(bar.style.getPropertyValue('--lane')),
  project: bar.classList.contains('p2') ? 2 : bar.classList.contains('p3') ? 3 : 1,
}));

test('up to three projects, each in its own colour and block of lanes', async () => {
  const view = await mount({ datetime: '2028-01' }, { calendars: [projectA(), projectB(), projectC()] });
  // A: one lane (0); B: two overlapping activities (lanes 1–2); C: one lane (3).
  assert.deepEqual(barsWithProject(view, '2028-01-04'), [{ lane: 0, project: 1 }, { lane: 1, project: 2 }, { lane: 3, project: 3 }]);
  assert.deepEqual(barsWithProject(view, '2028-01-06'), [{ lane: 0, project: 1 }, { lane: 1, project: 2 }, { lane: 2, project: 2 }]);
  assert.equal(view.shadowRoot.querySelector('.months').style.getPropertyValue('--plan-lanes'), '4');
  assert.ok(row(view, '2028-01-04').querySelector('.plan-name.p2'));                 // ▼ B1 in project 2's colour
  assert.ok(row(view, '2028-01-10').querySelector('.plan-name.milestone:not(.p2):not(.p3)')); // ▶ A-mål, project 1
  assert.ok(row(view, '2028-01-11').querySelector('.plan-name.milestone.p3'));                 // ▶ C-mål, project 3
  assert.match(row(view, '2028-01-04').querySelector('.bar.p2').title, /\(B\)$/);   // the project is named, not just coloured
  view.remove();
});

test('a bar stays in its lane when you change month', async () => {
  const view = await mount({ datetime: '2027-11' }, { calendars: [PLAN, projectB()] });
  const months = view.shadowRoot.querySelector('.months');
  const lanes = new Map(); // bar title → every lane it was drawn in
  assert.equal(months.style.getPropertyValue('--plan-lanes'), '0', 'no bars, no room taken');
  for (let month = 0; month < 12; month++) {
    let outermost = -1;
    for (const bar of view.shadowRoot.querySelectorAll('.bar')) {
      const lane = Number(bar.style.getPropertyValue('--lane'));
      lanes.set(bar.title, (lanes.get(bar.title) ?? new Set()).add(lane));
      outermost = Math.max(outermost, lane);
    }
    assert.equal(months.style.getPropertyValue('--plan-lanes'), String(outermost + 1));
    view.shift(1);
  }
  assert.ok(lanes.size >= 3);
  for (const [title, used] of lanes) assert.equal(used.size, 1, title);
  view.remove();
});

test('a fourth project is not drawn and is marked in the menu; the menu shows each project\'s colour', async () => {
  const view = await mount({ datetime: '2028-01' }, { calendars: [DK, projectA(), projectB(), projectC(), projectD()] });
  assert.equal(nameOf(view, '2028-01-15'), '');                                       // D1 not drawn…
  assert.ok(![...view.shadowRoot.querySelectorAll('.bar')].some((bar) => bar.title.includes('D1')));
  const rows = [...view.shadowRoot.querySelectorAll('.cals li')];
  const status = rows.map((li) => li.querySelector('.status').textContent);
  assert.deepEqual(status, ['', '', '', '', 'maks. 3 projekter']);                     // …and marked in ☰
  const swatches = rows.map((li) => li.querySelector('.swatch')?.getAttribute('class') || '');
  assert.deepEqual(swatches, ['swatch other', 'swatch p1', 'swatch p2', 'swatch p3', 'swatch other']); // DK and D: grey

  view.setCalendarVisible(view.calendars.find((c) => c.name === 'B').id, false);       // hiding B makes room for D
  assert.ok([...view.shadowRoot.querySelectorAll('.bar')].some((bar) => bar.title.includes('D1')));
  view.remove();
});
