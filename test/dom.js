// Shared jsdom setup for component tests. maywater-view.js is a classic script,
// so it is evaluated inside the jsdom window just as a browser would run it.
//
// jsdom has neither the File System Access API nor IndexedDB, so tests use:
//   fakeHandle()  — a stand-in FileSystemFileHandle whose text can be edited,
//                   deleted or locked behind a permission prompt
//   memory store  — replaces Maywater.handleStore; survives "page reloads"
//                   (new <maywater-view> elements) within a test
import { readFileSync } from 'node:fs';
import { JSDOM } from 'jsdom';

const script = readFileSync(new URL('../maywater-view.js', import.meta.url), 'utf8');

export function readCalendar(name) {
  // Test copies, so the examples in calendars/ can be edited freely.
  return readFileSync(new URL(`./fixtures/${name}`, import.meta.url), 'utf8');
}

const memory = new Map();

export function setupDom() {
  if (globalThis.window) return globalThis.window;
  const dom = new JSDOM('<!doctype html><html lang="da"><body></body></html>', {
    url: 'http://maywater.test/',
    runScripts: 'outside-only',
  });
  const { window } = dom;
  window.ResizeObserver = class { observe() {} disconnect() {} };
  window.eval(script);
  window.Maywater.handleStore = {
    async get(key) { return memory.get(key); },
    async set(key, value) { memory.set(key, value); },
  };
  globalThis.window = window;
  globalThis.document = window.document;
  return window;
}

/** Forget every remembered calendar (a fresh browser profile). */
export function clearStore() {
  memory.clear();
}

export function storedList(key = 'default:calendars') {
  return memory.get(key);
}

/** A fake FileSystemFileHandle. Mutate .text, .missing or .permission to simulate the disk and browser. */
export function fakeHandle(name, text = readCalendar(name), { permission = 'granted' } = {}) {
  const handle = {
    kind: 'file',
    name,
    text,
    missing: false,
    permission,
    async getFile() {
      if (handle.missing) throw new window.DOMException('gone', 'NotFoundError');
      return new window.File([handle.text], name, { type: 'text/calendar' });
    },
    async queryPermission() { return handle.permission; },
    async requestPermission() { handle.permission = 'granted'; return handle.permission; },
    async isSameEntry(other) { return other === handle; },
  };
  return handle;
}

/**
 * Create and attach a <maywater-view> showing one month, and wait until its
 * remembered calendars are read. `calendars` are file names from calendars/
 * (or fake handles) added as if opened from the menu.
 */
export async function mount(attributes = {}, { notes = {}, calendars = [], keepStore = false } = {}) {
  if (!keepStore) clearStore();
  const view = document.createElement('maywater-view');
  view.setAttribute('months', '1');
  for (const [name, value] of Object.entries(attributes)) view.setAttribute(name, value);
  for (const [date, text] of Object.entries(notes)) {
    const span = document.createElement('span');
    span.slot = date;
    span.textContent = text;
    view.appendChild(span);
  }
  document.body.appendChild(view);
  await view.ready;
  for (const calendar of calendars) {
    await view.addCalendar(typeof calendar === 'string' ? fakeHandle(calendar) : calendar);
  }
  return view;
}

export function row(view, date) {
  return view.shadowRoot.querySelector(`ol > li[data-date="${date}"]`);
}

export function summary(view) {
  return view.shadowRoot.querySelector('.summary').textContent;
}

export function panel(view) {
  return view.shadowRoot.querySelector('.panel');
}

/** view.calendars is created inside the jsdom realm; copy it out for strict comparisons. */
export function calendarsOf(view) {
  return JSON.parse(JSON.stringify(view.calendars));
}
