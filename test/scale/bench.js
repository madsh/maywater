// Scale timings: the ten-year Danish base calendar plus ten team calendars.
// Usage (from test/): node scale/generate.js && node scale/bench.js
//
// Part 1 times the pure functions in Node. Part 2 times the component in jsdom
// (slower than a real browser — use the numbers for relative cost).
import { readFileSync, readdirSync } from 'node:fs';
import vm from 'node:vm';
import { performance } from 'node:perf_hooks';
import { setupDom, mount, fakeHandle } from '../dom.js';

const base = readFileSync(new URL('../../calendars/dk-2027-2036.ics', import.meta.url), 'utf8');
const fixtureDir = new URL('./fixtures/', import.meta.url);
const teams = readdirSync(fixtureDir).filter((f) => f.endsWith('.ics')).sort()
  .map((name) => ({ name, text: readFileSync(new URL(name, fixtureDir), 'utf8') }));

function time(label, fn, runs = 20) {
  fn(); // warm up
  const samples = [];
  for (let i = 0; i < runs; i++) {
    const t0 = performance.now();
    fn();
    samples.push(performance.now() - t0);
  }
  samples.sort((a, b) => a - b);
  console.log(`${label.padEnd(52)} median ${samples[runs >> 1].toFixed(2).padStart(7)} ms   max ${samples[runs - 1].toFixed(2).padStart(7)} ms`);
}

async function timeAsync(label, fn, runs = 10) {
  await fn();
  const samples = [];
  for (let i = 0; i < runs; i++) {
    const t0 = performance.now();
    await fn();
    samples.push(performance.now() - t0);
  }
  samples.sort((a, b) => a - b);
  console.log(`${label.padEnd(52)} median ${samples[runs >> 1].toFixed(2).padStart(7)} ms   max ${samples[runs - 1].toFixed(2).padStart(7)} ms`);
}

// --- Part 1: pure functions ---------------------------------------------------
vm.runInThisContext(readFileSync(new URL('../../maywater-view.js', import.meta.url), 'utf8'));
const { parseCalendar, createWallCalendar, countWorkdays } = globalThis.Maywater;

const parsedBase = parseCalendar(base);
const parsedTeams = teams.map((t) => parseCalendar(t.text));
const all = [parsedBase, ...parsedTeams];
const days = createWallCalendar(all);
console.log(`Base: ${parsedBase.events.length} events (${(base.length / 1024).toFixed(0)} KB). ` +
  `Teams: ${parsedTeams.length} × ${parsedTeams[0].events.length} events. Indexed days: ${days.size}.\n`);

console.log('Pure functions (Node)');
time('parse base calendar (10 years)', () => parseCalendar(base));
time('parse 10 team calendars', () => teams.forEach((t) => parseCalendar(t.text)));
time('index base only', () => createWallCalendar([parsedBase]));
time('index base + 10 teams', () => createWallCalendar(all));
time('work-day counts, 12 months', () => { for (let m = 0; m < 12; m++) countWorkdays(2027, m, days); });
time('work-day counts, 120 months', () => { for (let m = 0; m < 120; m++) countWorkdays(2027, m, days); });

// --- Part 2: the component in jsdom ---------------------------------------------
setupDom();
console.log('\nComponent (jsdom)');

const handles = () => [fakeHandle('dk-2027-2036.ics', base), ...teams.map((t) => fakeHandle(t.name, t.text))];
let view;

await timeAsync('open base calendar (1 month shown)', async () => {
  view = await mount({ datetime: '2027-12' }, { calendars: [handles()[0]] });
  view.remove();
}, 5);

await timeAsync('open base + 10 teams one by one (12 months)', async () => {
  view = await mount({ datetime: '2027-01', months: '12' }, { calendars: handles() });
  view.remove();
}, 5);

view = await mount({ datetime: '2027-01', months: '12' }, { calendars: handles() });
await timeAsync('page reload: restore + read 11 files (12 months)', async () => {
  document.body.replaceChildren();
  view = await mount({ datetime: '2027-01', months: '12' }, { keepStore: true });
});
await timeAsync('reload(): re-read 11 files (12 months)', () => view.reload());
time('render 12 months', () => view.render());
time('navigate one month (12 months shown)', () => view.shift(1));
time('hide + show one team calendar', () => {
  const id = view.calendars[3].id;
  view.setCalendarVisible(id, false);
  view.setCalendarVisible(id, true);
}, 10);
console.log(`\nDOM size with 12 months: ${view.shadowRoot.querySelectorAll('*').length} elements in the shadow root`);
