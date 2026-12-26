// Dragging from one date number to another: the range is tinted and a tooltip counts its work days.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { setupDom, mount, row, readCalendar } from './dom.js';

const DK = 'dk-2027-12.ics';

before(setupDom);

function pointer(type, target, { pointerId = 1, button = 0, x = 100, y = 100 } = {}) {
  target.dispatchEvent(new window.PointerEvent(type, {
    bubbles: true, composed: true, cancelable: true, pointerId, button, isPrimary: true, clientX: x, clientY: y,
  }));
}

const num = (view, date) => row(view, date).querySelector('.num');
const tip = (view) => view.shadowRoot.querySelector('.range-tip');
const tinted = (view) => [...view.shadowRoot.querySelectorAll('li.in-range')].map((li) => li.dataset.date);

test('workdaysBetween counts both ends, in either order', () => {
  const { parseCalendar, createWallCalendar, workdaysBetween, countWorkdays } = window.Maywater;
  const days = createWallCalendar([parseCalendar(readCalendar(DK))]);
  const d = (day) => new window.Date(2027, 11, day);
  assert.equal(workdaysBetween(d(1), d(31), days), countWorkdays(2027, 11, days).total);
  assert.equal(workdaysBetween(d(6), d(10), days), 5);   // Monday–Friday
  assert.equal(workdaysBetween(d(10), d(6), days), 5);   // dragged backwards
  assert.equal(workdaysBetween(d(6), d(6), days), 1);
  assert.equal(workdaysBetween(d(5), d(5), days), 0);    // a Sunday
  assert.equal(workdaysBetween(d(23), d(27), days), 2);  // 23rd and 27th; Christmas and the weekend are off
});

test('dragging from a date number tints the range and counts its work days', async () => {
  const view = await mount({ datetime: '2027-12' }, { calendars: [DK] });
  pointer('pointerdown', num(view, '2027-12-06'));
  assert.equal(tip(view).hidden, false);
  assert.equal(tip(view).querySelector('strong').textContent, '1 arbejdsdag');

  pointer('pointermove', row(view, '2027-12-12').querySelector('.note'));
  assert.deepEqual(tinted(view), ['2027-12-06', '2027-12-07', '2027-12-08', '2027-12-09', '2027-12-10', '2027-12-11', '2027-12-12']);
  assert.equal(tip(view).querySelector('strong').textContent, '5 arbejdsdage');
  assert.equal(tip(view).querySelector('.src').textContent, '6. dec. – 12. dec.');

  pointer('pointermove', num(view, '2027-12-01'));             // backwards past the start
  assert.equal(tip(view).querySelector('strong').textContent, '4 arbejdsdage');
  assert.deepEqual(tinted(view).at(0), '2027-12-01');
  assert.deepEqual(tinted(view).at(-1), '2027-12-06');

  pointer('pointerup', num(view, '2027-12-01'));
  assert.equal(tip(view).hidden, true);
  assert.deepEqual(tinted(view), []);
  view.remove();
});

test('the tooltip follows the pointer', async () => {
  const view = await mount({ datetime: '2027-12' }, { calendars: [DK] });
  pointer('pointerdown', num(view, '2027-12-06'), { x: 50, y: 60 });
  assert.equal(tip(view).style.left, '64px');
  assert.equal(tip(view).style.top, '74px');
  pointer('pointermove', num(view, '2027-12-08'), { x: 200, y: 300 });
  assert.equal(tip(view).style.left, '214px');
  assert.equal(tip(view).style.top, '314px');
  pointer('pointerup', document.body);
  view.remove();
});

test('the range can span months', async () => {
  const view = await mount({ datetime: '2027-11', months: '2' }, { calendars: [DK] });
  pointer('pointerdown', num(view, '2027-11-29'));
  pointer('pointermove', num(view, '2027-12-05'));
  assert.deepEqual(tinted(view), ['2027-11-29', '2027-11-30', '2027-12-01', '2027-12-02', '2027-12-03', '2027-12-04', '2027-12-05']);
  assert.equal(tip(view).querySelector('strong').textContent, '5 arbejdsdage');
  pointer('pointerup', document.body);
  view.remove();
});

test('the whole date box starts a range: the weekday letter as well as the number', async () => {
  const view = await mount({ datetime: '2027-12' }, { calendars: [DK] });
  pointer('pointerdown', row(view, '2027-12-06').querySelector('.wd'));
  assert.equal(tip(view).hidden, false);
  pointer('pointermove', row(view, '2027-12-10').querySelector('.wd'));
  assert.equal(tip(view).querySelector('strong').textContent, '5 arbejdsdage');
  pointer('pointerup', document.body);
  view.remove();
});

test('Escape cancels; pressing outside a date box does not start a range', async () => {
  const view = await mount({ datetime: '2027-12' }, { calendars: [DK] });
  pointer('pointerdown', row(view, '2027-12-06').querySelector('.note'));
  assert.equal(tip(view).hidden, true);
  pointer('pointerdown', num(view, '2027-12-06'), { button: 2 });  // right button
  assert.equal(tip(view).hidden, true);

  pointer('pointerdown', num(view, '2027-12-06'));
  pointer('pointermove', num(view, '2027-12-08'));
  window.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Escape' }));
  assert.equal(tip(view).hidden, true);
  assert.deepEqual(tinted(view), []);
  view.remove();
});

test('without calendars the tooltip says there is no data', async () => {
  const view = await mount({ datetime: '2027-12' });
  pointer('pointerdown', num(view, '2027-12-06'));
  assert.equal(tip(view).querySelector('strong').textContent, 'Ingen kalenderdata');
  pointer('pointerup', document.body);
  view.remove();
});
