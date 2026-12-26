// Phones: portrait shows one month (by width); turned sideways, half a year.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { setupDom, mount, panel } from './dom.js';

before(setupDom);

let landscape = false;
let phone = false;
before(() => {
  window.matchMedia = (query) => ({
    matches: query.includes('orientation: landscape') ? landscape
      : query.includes('orientation: portrait') ? phone && !landscape
      : query.includes('pointer: coarse') && phone,
    media: query,
  });
});
after(() => { delete window.matchMedia; });

const sections = (view) => view.shadowRoot.querySelectorAll('.months > section').length;
const months = (view) => view.shadowRoot.querySelector('.months');

test('a phone in portrait shows one month', async () => {
  landscape = false;
  const view = await mount({ datetime: '2027-12' }, {});
  view.removeAttribute('months');           // mount() pins months=1; use the automatic count
  assert.equal(sections(view), 1);
  assert.ok(!months(view).classList.contains('phone-landscape'));
  view.remove();
});

test('a phone turned sideways shows six months, scaled to fit', async () => {
  landscape = true;
  const view = await mount({ datetime: '2027-12' }, {});
  view.removeAttribute('months');
  assert.equal(sections(view), 6);
  assert.ok(months(view).classList.contains('phone-landscape'));
  assert.ok(months(view).classList.contains('fit'));           // and the height,
  assert.equal(document.documentElement.style.touchAction, 'pinch-zoom'); // so nothing scrolls
  view.remove();
  landscape = false;
});

test('a phone held upright fits the month to the screen height (31 equal rows)', async () => {
  phone = true;
  const view = await mount({ datetime: '2027-12' });
  assert.ok(months(view).classList.contains('fit'));
  const row = parseFloat(months(view).style.getPropertyValue('--fit-row'));
  assert.ok(Math.abs(row - window.innerHeight / 31) < 0.01, `${row}px rows`); // jsdom has no layout: all of the screen
  // Nothing to scroll, so the page is held still (else Safari's bounce shortens the screen and the rows shrink).
  const page = document.documentElement.style;
  assert.equal(page.touchAction, 'pinch-zoom');
  view.setAttribute('months', '2');           // taller than the screen: must scroll
  assert.equal(page.touchAction, '');
  view.setAttribute('months', '1');
  assert.equal(page.touchAction, 'pinch-zoom');
  view.remove();
  assert.equal(page.touchAction, '');

  phone = false;                              // not on a computer
  const desktop = await mount({ datetime: '2027-12' });
  assert.ok(!months(desktop).classList.contains('fit'));
  desktop.remove();
});

test('an explicit months attribute still wins on a phone', async () => {
  landscape = true;
  const view = await mount({ datetime: '2027-12', months: '2' }, {});
  assert.equal(sections(view), 2);
  assert.ok(!months(view).classList.contains('phone-landscape'));
  view.remove();
  landscape = false;
});

// --- Swipes ------------------------------------------------------------------

function swipe(view, [x1, y1], [x2, y2], target = view) {
  const event = (type, touches, changed) => {
    const e = new window.Event(type, { bubbles: true, composed: true });
    Object.defineProperty(e, 'touches', { value: touches });
    Object.defineProperty(e, 'changedTouches', { value: changed });
    target.dispatchEvent(e);
  };
  event('touchstart', [{ clientX: x1, clientY: y1 }], [{ clientX: x1, clientY: y1 }]);
  event('touchend', [], [{ clientX: x2, clientY: y2 }]);
}
const heading = (view) => view.shadowRoot.querySelector('h2').textContent;

test('on a phone, swiping left and right moves a month', async () => {
  phone = true;
  const view = await mount({ datetime: '2027-12' });
  swipe(view, [300, 400], [100, 420]);   // left
  assert.equal(heading(view), 'Januar 2028');
  swipe(view, [100, 400], [300, 390]);   // right
  swipe(view, [100, 400], [300, 390]);
  assert.equal(heading(view), 'November 2027');
  swipe(view, [200, 400], [230, 400]);   // too short: nothing
  assert.equal(heading(view), 'November 2027');
  view.remove();
  phone = false;
});

test('on a phone, swiping down opens the menu (with "I dag"), swiping up closes it', async () => {
  phone = true;
  const view = await mount({ datetime: '2027-12' });
  assert.equal(panel(view).hidden, true);
  swipe(view, [200, 100], [210, 300]);   // down
  assert.equal(panel(view).hidden, false);
  swipe(view, [200, 300], [190, 100]);   // up
  assert.equal(panel(view).hidden, true);

  // A menu taller than the screen: swiping up in it scrolls it; outside it, closes it.
  swipe(view, [200, 100], [210, 300]);
  Object.defineProperty(panel(view), 'scrollHeight', { value: 500, configurable: true });
  swipe(view, [200, 300], [190, 100], panel(view));
  assert.equal(panel(view).hidden, false);
  swipe(view, [200, 300], [190, 100]);
  assert.equal(panel(view).hidden, true);

  swipe(view, [200, 100], [210, 300]);
  const today = panel(view).querySelector('.today-action');
  assert.equal(today.textContent, 'I dag');
  today.click();                          // goes to the current month and closes the menu
  const now = new Date();
  assert.equal(heading(view).toLowerCase(), new Intl.DateTimeFormat('da', { month: 'long', year: 'numeric' }).format(now));
  assert.equal(panel(view).hidden, true);
  view.remove();
  phone = false;
});

test('swipes do nothing on a desktop, or when they start on a date box (drag-to-count)', async () => {
  phone = false;
  const view = await mount({ datetime: '2027-12' });
  swipe(view, [300, 400], [100, 400]);
  assert.equal(heading(view), 'December 2027');

  phone = true;
  const number = view.shadowRoot.querySelector('li[data-date="2027-12-06"] .num');
  swipe(view, [300, 400], [100, 400], number);
  assert.equal(heading(view), 'December 2027');
  view.remove();
  phone = false;
});
