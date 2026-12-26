// DOM tests for <maywater-view> day notes: light-DOM children with
// slot="YYYY-MM-DD" are projected into that day's row.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { setupDom, mount, row } from './dom.js';

before(setupDom);

/** The text of every note projected into the given day's row. */
function notesOn(view, date) {
  const li = row(view, date);
  if (!li) return null;
  return [...li.querySelector('slot').assignedNodes()].map((node) => node.textContent);
}

function addNote(view, date, text) {
  const span = document.createElement('span');
  span.slot = date;
  span.textContent = text;
  view.appendChild(span);
}

test('a note is shown on its day', async () => {
  const view = await mount({ datetime: '2027-12' }, { notes: { '2027-12-10': 'Tandlæge 9:30' } });
  assert.deepEqual(notesOn(view, '2027-12-10'), ['Tandlæge 9:30']);
  assert.deepEqual(notesOn(view, '2027-12-09'), []);
  assert.deepEqual(notesOn(view, '2027-12-11'), []);
  view.remove();
});

test('several notes on the same day are all shown', async () => {
  const view = await mount({ datetime: '2027-12' }, { notes: { '2027-12-10': 'Tandlæge' } });
  addNote(view, '2027-12-10', 'Frokost');
  assert.deepEqual(notesOn(view, '2027-12-10'), ['Tandlæge', 'Frokost']);
  view.remove();
});

test('a note sits alongside a name from a calendar', async () => {
  const view = await mount(
    { datetime: '2027-12' },
    { notes: { '2027-12-24': 'Hos mormor' }, calendars: ['dk-2027-12.ics'] },
  );
  assert.equal(row(view, '2027-12-24').querySelector('.name').textContent, 'Juleaften');
  assert.deepEqual(notesOn(view, '2027-12-24'), ['Hos mormor']);
  view.remove();
});

test('a note added after rendering appears without a re-render', async () => {
  const view = await mount({ datetime: '2027-12' });
  assert.deepEqual(notesOn(view, '2027-12-10'), []);
  addNote(view, '2027-12-10', 'Ny aftale');
  assert.deepEqual(notesOn(view, '2027-12-10'), ['Ny aftale']);
  view.remove();
});

test('a note for a month not shown is hidden, and returns on navigation', async () => {
  const view = await mount({ datetime: '2027-12' }, { notes: { '2028-01-05': 'Næste år' } });
  assert.equal(notesOn(view, '2028-01-05'), null);

  view.shift(1);
  assert.deepEqual(notesOn(view, '2028-01-05'), ['Næste år']);

  view.shift(-1);
  assert.equal(notesOn(view, '2028-01-05'), null);
  view.remove();
});

test('changing a note slot moves it to another day', async () => {
  const view = await mount({ datetime: '2027-12' }, { notes: { '2027-12-10': 'Flyttet' } });
  view.querySelector('span').slot = '2027-12-17';
  assert.deepEqual(notesOn(view, '2027-12-10'), []);
  assert.deepEqual(notesOn(view, '2027-12-17'), ['Flyttet']);
  view.remove();
});

test("buttons and checkboxes in a note are left alone", async () => {
  const view = await mount({ datetime: '2027-12' });
  const errors = [];
  window.addEventListener('error', (event) => { errors.push(event.message); event.preventDefault(); });
  const note = document.createElement('span');
  note.slot = '2027-12-10';
  note.innerHTML = '<button data-action="next">Mere</button><input type="checkbox">';
  view.append(note);
  note.querySelector('button').click();
  note.querySelector('input').click();
  assert.equal(view.shadowRoot.querySelector('h2').textContent, 'December 2027');
  assert.deepEqual(errors, []);
  view.remove();
});
