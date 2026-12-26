// The ☰ calendar menu: open files, show/hide, remove — and re-read files from
// disk on every load, so edits show up after a reload.
import { test, before, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import {
  setupDom, mount, row, summary, panel, readCalendar, fakeHandle, storedList, calendarsOf,
} from './dom.js';

const DK = 'dk-2027-12.ics';
const KONTOR = 'kontor-2027-12.ics';

before(setupDom);
afterEach(() => {
  delete window.showOpenFilePicker;
  document.body.replaceChildren();
});

const burger = (view) => view.shadowRoot.querySelector('.burger');
const menuRows = (view) => [...panel(view).querySelectorAll('.cals li')];
const menuRow = (view, fileName) => menuRows(view).find((li) => li.querySelector('.cal-name').title === fileName);
const statusOf = (view, fileName) => menuRow(view, fileName).querySelector('.status').textContent;

/** Simulate a page reload: a new element reading the same remembered list. */
async function reloadPage(attributes = { datetime: '2027-12' }) {
  document.body.replaceChildren();
  return mount(attributes, { keepStore: true });
}

test('the burger toggles the menu; Escape and outside clicks close it', async () => {
  const view = await mount({ datetime: '2027-12' });
  assert.equal(panel(view).hidden, true);
  assert.equal(burger(view).getAttribute('aria-label'), 'Kalendere');

  burger(view).click();
  assert.equal(panel(view).hidden, false);
  assert.equal(burger(view).getAttribute('aria-expanded'), 'true');

  panel(view).dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, composed: true }));
  assert.equal(panel(view).hidden, true);
  assert.equal(burger(view).getAttribute('aria-expanded'), 'false');

  burger(view).click();
  document.body.click();
  assert.equal(panel(view).hidden, true);

  burger(view).click();
  panel(view).querySelector('h3').click();  // inside the menu: stays open
  assert.equal(panel(view).hidden, false);
  view.shadowRoot.querySelector('li[data-date="2027-12-15"] .note').click();  // on the calendar itself
  assert.equal(panel(view).hidden, true);
});

test('an empty menu says there are no calendars yet', async () => {
  const view = await mount({ datetime: '2027-12' });
  assert.equal(menuRows(view).length, 0);
  assert.equal(panel(view).querySelector('.empty').textContent, 'Ingen kalendere endnu.');
});

test('"Åbn .ics-fil…" uses the file picker and shades the days', async () => {
  const view = await mount({ datetime: '2027-12' });
  window.showOpenFilePicker = async () => [fakeHandle(DK), fakeHandle(KONTOR)];
  panel(view).querySelector('.open').click();
  await view.ready;

  assert.deepEqual(menuRows(view).map((li) => li.querySelector('.cal-name').textContent), ['Danmark – december 2027', 'Kontoret']);
  assert.ok(menuRows(view).every((li) => li.querySelector('input').checked));
  assert.ok(row(view, '2027-12-17').classList.contains('partial'));
  assert.equal(summary(view), '20 arbejdsdage');
  assert.equal(panel(view).querySelector('.hint').textContent, 'Filerne læses igen, når siden genindlæses.');
});

test('a cancelled picker changes nothing', async () => {
  const view = await mount({ datetime: '2027-12' });
  window.showOpenFilePicker = async () => { throw new window.DOMException('cancel', 'AbortError'); };
  panel(view).querySelector('.open').click();
  await view.ready;
  assert.equal(menuRows(view).length, 0);
});

test('hovering the calendar name shows the local file name', async () => {
  const view = await mount({ datetime: '2027-12' }, { calendars: [KONTOR] });
  const name = menuRows(view)[0].querySelector('.cal-name');
  assert.equal(name.textContent, 'Kontoret');
  assert.equal(name.title, KONTOR);
});

test('a calendar without a name uses its file name', async () => {
  const view = await mount({ datetime: '2027-12' }, {
    calendars: [fakeHandle('ferie.ics', 'BEGIN:VEVENT\nDTSTART;VALUE=DATE:20271210\nCATEGORIES:NON-WORKING\nEND:VEVENT')],
  });
  assert.equal(menuRows(view)[0].querySelector('.cal-name').textContent, 'ferie.ics');
  assert.ok(row(view, '2027-12-10').classList.contains('off'));
});

test('editing the file and reloading the page shows the change', async () => {
  const kontor = fakeHandle(KONTOR);
  await mount({ datetime: '2027-12' }, { calendars: [kontor] });

  kontor.text = kontor.text.replaceAll('DATE:20271217', 'DATE:20271210'); // edit on disk
  const view = await reloadPage();

  assert.ok(row(view, '2027-12-10').classList.contains('partial'));
  assert.ok(!row(view, '2027-12-17').classList.contains('partial'));
});

test('reload() and window focus re-read the files without a page reload', async () => {
  const kontor = fakeHandle(KONTOR);
  const view = await mount({ datetime: '2027-12' }, { calendars: [kontor] });

  kontor.text = kontor.text.replaceAll('DATE:20271217', 'DATE:20271203');
  window.dispatchEvent(new window.Event('focus'));
  await view.ready;
  assert.ok(row(view, '2027-12-03').classList.contains('partial'));

  kontor.text = kontor.text.replaceAll('DATE:20271203', 'DATE:20271206');
  await view.reload();
  assert.ok(row(view, '2027-12-06').classList.contains('partial'));
});

test('only file handles and visibility are remembered — never the file text', async () => {
  await mount({ datetime: '2027-12' }, { calendars: [DK] });
  const saved = storedList();
  assert.equal(saved.length, 1);
  assert.deepEqual(Object.keys(saved[0]).sort(), ['handle', 'id', 'visible']);
  assert.equal(saved[0].handle.name, DK);
});

test('a file without events stays in the list, marked "tom"', async () => {
  const view = await mount({ datetime: '2027-12' }, { calendars: [fakeHandle('tom.ics', 'BEGIN:VCALENDAR\r\nEND:VCALENDAR')] });
  assert.deepEqual(calendarsOf(view).map((c) => [c.fileName, c.status]), [['tom.ics', 'empty']]);
  assert.equal(statusOf(view, 'tom.ics'), 'tom');
});

test('a file that has gone missing is marked "mangler" and flagged on the burger', async () => {
  const kontor = fakeHandle(KONTOR);
  await mount({ datetime: '2027-12' }, { calendars: [DK, kontor] });

  kontor.missing = true;
  const view = await reloadPage();
  assert.equal(statusOf(view, KONTOR), 'mangler');
  assert.equal(statusOf(view, DK), '');
  assert.ok(burger(view).classList.contains('attention'));
  assert.ok(row(view, '2027-12-24').classList.contains('off'));    // the other calendar still works
  assert.ok(!row(view, '2027-12-17').classList.contains('partial'));

  kontor.missing = false;                                           // file is back
  await view.reload();
  assert.equal(statusOf(view, KONTOR), '');
  assert.ok(!burger(view).classList.contains('attention'));
});

test('after a reload the browser may need permission again: "Giv adgang" asks for it', async () => {
  const kontor = fakeHandle(KONTOR);
  await mount({ datetime: '2027-12' }, { calendars: [kontor] });

  kontor.permission = 'prompt';
  const view = await reloadPage();
  const grant = panel(view).querySelector('.grant');
  assert.equal(statusOf(view, KONTOR), 'kræver adgang');
  assert.equal(grant.hidden, false);
  assert.equal(grant.textContent, 'Giv adgang til filerne');
  assert.ok(!row(view, '2027-12-17').classList.contains('partial'));

  grant.click();
  await view.ready;
  assert.equal(kontor.permission, 'granted');
  assert.equal(grant.hidden, true);
  assert.ok(row(view, '2027-12-17').classList.contains('partial'));
});

test('unticking a calendar hides its shading, and is remembered after reload', async () => {
  const view = await mount({ datetime: '2027-12' }, { calendars: [DK, KONTOR] });
  menuRow(view, KONTOR).querySelector('input').click();
  assert.ok(!row(view, '2027-12-17').classList.contains('partial'));
  assert.equal(summary(view), '21 arbejdsdage');

  const again = await reloadPage();
  assert.deepEqual(calendarsOf(again).map((c) => [c.fileName, c.visible]), [[DK, true], [KONTOR, false]]);
  assert.ok(!row(again, '2027-12-17').classList.contains('partial'));
});

test('✕ removes a calendar, also after reload', async () => {
  const view = await mount({ datetime: '2027-12' }, { calendars: [DK, KONTOR] });
  menuRow(view, DK).querySelector('.remove').click();
  assert.deepEqual(calendarsOf(view).map((c) => c.fileName), [KONTOR]);
  assert.ok(!row(view, '2027-12-24').classList.contains('off'));

  const again = await reloadPage();
  assert.deepEqual(calendarsOf(again).map((c) => c.fileName), [KONTOR]);
});

test('opening the same file twice does not add it twice', async () => {
  const kontor = fakeHandle(KONTOR);
  const view = await mount({ datetime: '2027-12' }, { calendars: [kontor] });
  await view.addCalendar(kontor);
  assert.equal(view.calendars.length, 1);
});

test('views with different ids keep separate calendar lists', async () => {
  const a = await mount({ datetime: '2027-12', id: 'a' }, { calendars: [DK] });
  const b = await mount({ datetime: '2027-12', id: 'b' }, { keepStore: true });
  assert.equal(a.calendars.length, 1);
  assert.equal(b.calendars.length, 0);
});

test('changing the id switches to that list, and `ready` waits for it', async () => {
  await mount({ id: 'work', datetime: '2027-12' }, { calendars: [KONTOR] });
  const view = await mount({ id: 'home', datetime: '2027-12' }, { keepStore: true });
  view.id = 'work';
  await view.ready;
  assert.equal(statusOf(view, KONTOR), '');
  assert.equal(view.calendars[0].status, 'ok');
});

test('the menu says so when the browser cannot remember the calendars', async () => {
  const store = window.Maywater.handleStore;
  const failures = [() => { throw new Error('blocked'); }, () => Promise.reject(new Error('full'))];
  for (const set of failures) {
    window.Maywater.handleStore = { ...store, set };
    try {
      const view = await mount({ datetime: '2027-12' });
      await view.addCalendar(fakeHandle(DK));
      await new Promise((resolve) => setTimeout(resolve));
      assert.match(panel(view).textContent, /Kunne ikke huske kalenderne/);
      assert.equal(view.calendars.length, 1, 'still shown');
    } finally {
      window.Maywater.handleStore = store;
    }
  }
});

test('without the File System Access API: a plain file input, this session only', async () => {
  const view = await mount({ datetime: '2027-12' });
  assert.equal(panel(view).querySelector('.hint').textContent,
    'Denne browser kan ikke huske filer – åbn dem igen efter genindlæsning.');

  const input = view.shadowRoot.querySelector('input[type=file]');
  const file = new window.File([readCalendar(KONTOR)], KONTOR, { type: 'text/calendar' });
  Object.defineProperty(input, 'files', { value: [file], configurable: true });
  input.dispatchEvent(new window.Event('change', { bubbles: true }));
  await view.ready;

  assert.ok(row(view, '2027-12-17').classList.contains('partial'));
  assert.equal(storedList().length, 0); // nothing to remember
  const again = await reloadPage();
  assert.equal(again.calendars.length, 0);
});

test('a calendar opened while the remembered list is loading is kept', async () => {
  await mount({ datetime: '2027-12' }, { calendars: [DK] });
  document.body.replaceChildren();

  const view = document.createElement('maywater-view');
  view.setAttribute('months', '1');
  view.setAttribute('datetime', '2027-12');
  document.body.appendChild(view);           // starts loading the remembered list
  await view.addCalendar(fakeHandle(KONTOR)); // opened before that finished
  await view.ready;

  assert.deepEqual(calendarsOf(view).map((c) => c.fileName), [DK, KONTOR]);
  assert.equal(storedList().length, 2);
});
