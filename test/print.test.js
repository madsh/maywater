// Printing: page size and columns follow the months shown; "Udskriv…" opens the print dialog.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { setupDom, mount, panel } from './dom.js';

before(setupDom);

const pageRule = () => document.getElementById('maywater-view-page').textContent;
const printColumns = (view) => view.shadowRoot.querySelector('.months').style.getPropertyValue('--print-columns');
const layout = (view) => JSON.parse(JSON.stringify(view.printLayout));

test('up to 3 months print on A4 portrait, one column each', async () => {
  for (const months of ['1', '3']) {
    const view = await mount({ datetime: '2027-10', months });
    assert.deepEqual(layout(view), { paper: 'A4', orientation: 'portrait', columns: Number(months) });
    assert.equal(pageRule(), '@page { size: 210mm 297mm; margin: 10mm; }');
    assert.equal(printColumns(view), months);
    view.remove();
  }
});

test('4–6 months print on A4 landscape; more continue 6 per page', async () => {
  const six = await mount({ datetime: '2027-07', months: '6' });
  assert.deepEqual(layout(six), { paper: 'A4', orientation: 'landscape', columns: 6 });
  assert.equal(pageRule(), '@page { size: 297mm 210mm; margin: 10mm; }');
  six.remove();

  const twelve = await mount({ datetime: '2027-01', months: '12' });
  assert.equal(printColumns(twelve), '6');
  twelve.remove();
});

test('the paper attribute picks A3 or letter; unknown values fall back to A4', async () => {
  const view = await mount({ datetime: '2027-07', months: '6', paper: 'a3' });
  assert.equal(pageRule(), '@page { size: 420mm 297mm; margin: 10mm; }');
  view.setAttribute('paper', 'letter');
  assert.equal(pageRule(), '@page { size: 11in 8.5in; margin: 10mm; }');
  view.setAttribute('paper', 'B5');
  assert.equal(pageRule(), '@page { size: 297mm 210mm; margin: 10mm; }');
  view.remove();
});

test('only one @page rule is added, however often it renders', async () => {
  const view = await mount({ datetime: '2027-07' });
  view.shift(1);
  view.shift(1);
  assert.equal(document.querySelectorAll('#maywater-view-page').length, 1);
  view.remove();
});

test('"Udskriv…" closes the menu and opens the print dialog', async () => {
  const view = await mount({ datetime: '2027-12' });
  let printed = 0;
  window.print = () => { printed++; };
  view.shadowRoot.querySelector('.burger').click();
  const button = panel(view).querySelector('.print');
  assert.equal(button.textContent, 'Udskriv…');
  button.click();
  assert.equal(printed, 1);
  assert.equal(panel(view).hidden, true);
  view.remove();
});
