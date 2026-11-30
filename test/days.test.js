// Rendering of calendars: shading, names, tooltips and the work-day summary.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { setupDom, mount, row, summary } from './dom.js';

const DK = 'dk-2027-12.ics';
const KONTOR = 'kontor-2027-12.ics';

before(setupDom);

test('each week has one faint week number, sized for a full week; split weeks are clipped', async () => {
  const view = await mount({ datetime: '2027-12' });
  const marks = [...view.shadowRoot.querySelectorAll('.week-mark')].map((m) => ({
    week: m.textContent, from: m.style.getPropertyValue('--from'), count: m.style.getPropertyValue('--count'),
  }));
  assert.deepEqual(marks, [
    { week: '48', from: '-2', count: '6' },  // Mon 29 Nov – Sat 4 Dec: the top two rows are clipped
    { week: '49', from: '5', count: '6' },   // Mon 6 – Sat 11
    { week: '50', from: '12', count: '6' },
    { week: '51', from: '19', count: '6' },
    { week: '52', from: '26', count: '6' },  // Mon 27 – Sat 1 Jan: the last row is clipped
  ]);
  assert.equal(view.shadowRoot.querySelector('.weeks').style.getPropertyValue('--rows'), '31');
  assert.equal(view.shadowRoot.querySelector('.weeks').getAttribute('aria-hidden'), 'true');
  view.remove();
});

test('a week with only its Sunday in the month gets no number', async () => {
  const view = await mount({ datetime: '2027-08' });   // August 2027 starts on Sunday 1 (week 30)
  assert.equal(view.shadowRoot.querySelector('.week-mark').textContent, '31');
  view.remove();
});

test('a week ending on the last day of the month is full and gets its number', async () => {
  const view = await mount({ datetime: '2028-04' });   // April 2028: Mon 24 – Sun 30 is week 17
  const last = [...view.shadowRoot.querySelectorAll('.week-mark')].at(-1);
  assert.equal(last.textContent, '17');
  assert.equal(last.style.getPropertyValue('--from'), '23');
  view.remove();
});

test('ISO week numbers', () => {
  const { isoWeek } = window.Maywater;
  assert.equal(isoWeek(new window.Date(2026, 0, 1)), 1);
  assert.equal(isoWeek(new window.Date(2027, 0, 1)), 53); // a Friday that belongs to 2026-W53
  assert.equal(isoWeek(new window.Date(2027, 11, 13)), 50);
  assert.equal(isoWeek(new window.Date(2024, 11, 30)), 1);
});

test('NON-WORKING shades the whole row, PARTIAL-NON-WORKING only the label', async () => {
  const view = await mount({ datetime: '2027-12' }, { calendars: [DK] });
  assert.ok(row(view, '2027-12-05').classList.contains('off'));          // Sunday
  assert.ok(row(view, '2027-12-04').classList.contains('partial'));      // Saturday
  assert.ok(!row(view, '2027-12-04').classList.contains('off'));
  assert.ok(row(view, '2027-12-25').classList.contains('off'));          // Juledag on a Saturday
  assert.ok(!row(view, '2027-12-25').classList.contains('partial'));
  assert.equal(row(view, '2027-12-06').className, '');                   // ordinary Monday
  view.remove();
});

test('names come from SUMMARY; OBSERVANCE is named but not shaded', async () => {
  const view = await mount({ datetime: '2027-12' }, { calendars: [DK] });
  assert.equal(row(view, '2027-12-24').querySelector('.name').textContent, 'Juleaften');
  const lucia = row(view, '2027-12-13');
  assert.equal(lucia.querySelector('.name').textContent, 'Luciadag');
  assert.ok(!lucia.classList.contains('off') && !lucia.classList.contains('partial'));
  assert.equal(row(view, '2027-12-04').querySelector('.name').textContent, '');
  view.remove();
});

test('work-day summary is counted from the calendars', async () => {
  const view = await mount({ datetime: '2027-12' }, { calendars: [DK] });
  assert.equal(summary(view), '21 arbejdsdage');
  view.remove();
});

test('months without calendar data say so', async () => {
  const view = await mount({ datetime: '2027-12' }, { calendars: [DK] });
  view.shift(1);
  assert.equal(summary(view), 'Ingen kalenderdata');
  assert.equal(row(view, '2028-01-01').className, ''); // Saturday, but not in any calendar
  view.remove();
});

test('without calendars nothing is shaded, not even weekends', async () => {
  const view = await mount({ datetime: '2027-12' });
  assert.equal(view.shadowRoot.querySelectorAll('ol > li.off, ol > li.partial').length, 0);
  assert.equal(summary(view), 'Ingen kalenderdata');
  view.remove();
});

test('a second calendar shades its days grey, without any colour', async () => {
  const view = await mount({ datetime: '2027-12' }, { calendars: [DK, KONTOR] });
  const friday = row(view, '2027-12-17');
  assert.ok(friday.classList.contains('partial'));
  assert.equal(friday.querySelector('.name').textContent, 'Julefrokost');
  assert.equal(friday.getAttribute('style'), null);
  assert.equal(summary(view), '20 arbejdsdage');
  view.remove();
});

test('the date tooltip names the shading and its calendar', async () => {
  const view = await mount({ datetime: '2027-12' }, { calendars: [DK, KONTOR] });
  const tip = (date) => row(view, date).querySelector('.tip');
  const lines = (date) => [...tip(date).querySelectorAll('li')].map((li) => li.textContent);

  assert.deepEqual(lines('2027-12-17'), ['Delvis fridag: Julefrokost (Kontoret)']);
  assert.deepEqual(lines('2027-12-04'), ['Delvis fridag (Danmark – december 2027)']);
  assert.match(tip('2027-12-17').querySelector('strong').textContent, /^Fredag den 17\. december 2027/);

  // Keyboard reachable and announced.
  const label = row(view, '2027-12-17').querySelector('.label');
  assert.equal(label.tabIndex, 0);
  assert.equal(label.getAttribute('aria-describedby'), 'tip-2027-12-17');

  // No tooltip on unshaded days, including observances.
  assert.equal(tip('2027-12-06'), null);
  assert.equal(tip('2027-12-13'), null);
  view.remove();
});
