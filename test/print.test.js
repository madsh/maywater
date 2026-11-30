// Printing: page size and columns follow the months shown; "Udskriv…" opens the print dialog.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { setupDom, mount, panel } from './dom.js';

before(setupDom);

const pageRule = () => document.getElementById('maywater-view-page').textContent;
const printColumns = (view) => view.shadowRoot.querySelector('.months').style.getPropertyValue('--print-columns');
const layout = (view) => JSON.parse(JSON.stringify(view.printLayout));

test('1–2 months print on A4 portrait, 3–6 on A4 landscape, more on landscape pages of 6; columns (and so month widths) depend only on orientation', async () => {
  const PORTRAIT = '@page { size: 210mm 297mm; margin: 10mm; }';
  const LANDSCAPE = '@page { size: 297mm 210mm; margin: 10mm; }';
  for (let months = 1; months <= 12; months++) {
    const view = await mount({ datetime: '2027-01', months: String(months) });
    const portrait = months <= 2;
    const columns = portrait ? 2 : 6;                    // 1 month = half a portrait page; landscape always sixths
    assert.deepEqual(layout(view), { orientation: portrait ? 'portrait' : 'landscape', columns }, `${months} months`);
    assert.equal(pageRule(), portrait ? PORTRAIT : LANDSCAPE, `${months} months`);
    assert.equal(printColumns(view), String(columns), `${months} months`);
    view.remove();
  }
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
