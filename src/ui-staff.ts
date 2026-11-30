/** Staff (0.6): "Who is serving?" on the till, and the Staff section of Settings. Off by default. */
import type { ShopApp } from './app.js';
import { clear, el } from './dom.js';
import { t } from './i18n.js';
import { askPin, choosePin } from './ui-pin.js';
import { newKey, cleanName } from './cart.js';
import { MAX_PEOPLE, managers, sanitizeStaff, type Person, type StaffSettings } from './people.js';

/** The list of people: tap a name to start serving (with their PIN when they have one). */
export function openServing(app: ShopApp, opener: Element | null): void {
  const m = app.modals.staff;
  clear(m.body);
  clear(m.foot);
  const title = m.head.querySelector('h3');
  if (title) title.textContent = t('staff.whoIsServing');
  const list = el('div', { class: 'sh-people', role: 'group', 'aria-label': t('staff.whoIsServing') });
  for (const p of app.cfg.staff.people) {
    const on = p.id === app.servingId;
    list.append(el('button', { type: 'button', class: 'sh-person' + (on ? ' is-on' : ''), 'data-person': p.id, 'aria-pressed': String(on), onclick: () => {
      const start = () => {
        m.close();
        app.setServing(p.id);
      };
      if (!p.pin) return start();
      // A manager's PIN also opens the manager-only screens for a few minutes.
      askPin(app, t('staff.pinFor', { name: p.name }), start, opener, { hashes: [p.pin], lock: p.role === 'manager' ? app.managerLock : app.staffLock, title: p.name });
    } }, el('b', {}, p.name), el('small', {}, p.role === 'manager' ? t('staff.manager') : t('staff.staff'))));
  }
  m.body.append(list);
  m.foot.append(el('button', { type: 'button', class: 'u-btn alt sm', onclick: () => m.close() }, t('discount.cancel')));
  m.open(opener);
  window.setTimeout(() => list.querySelector<HTMLElement>('.is-on, button')?.focus(), 30);
}

/** The Staff section in Settings: names on/off, the people (name, role, PIN), and "only managers may change things". */
export function staffSection(app: ShopApp, save: (s: StaffSettings) => void): HTMLElement {
  const host = el('div', { id: 'sh-s-staff' });
  const draw = () => {
    clear(host);
    const st = app.cfg.staff;
    const set = (patch: Partial<StaffSettings>) => {
      const next = sanitizeStaff({ ...st, ...patch });
      save(next);
      if (!next.people.some((p) => p.id === app.servingId)) app.setServing(next.people[0]?.id ?? '');
      draw();
    };
    const onIn = el('input', { type: 'checkbox', class: 'u-switch', id: 'sh-s-staffon', role: 'switch' });
    onIn.checked = st.on;
    const newIn = el('input', { type: 'text', id: 'sh-s-newperson', maxlength: '24', autocomplete: 'off', autocapitalize: 'words', placeholder: t('staff.newName') });
    const addPerson = () => {
      const name = cleanName(newIn.value, 24);
      if (!name) return newIn.focus();
      const first = st.people.length === 0;
      const p: Person = { id: newKey('p'), name, role: first ? 'manager' : 'staff', pin: null };
      set({ on: true, people: [...st.people, p] });
      if (first) app.setServing(p.id);
      document.getElementById('sh-s-newperson')?.focus();
    };
    newIn.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        addPerson();
      }
    });
    onIn.addEventListener('change', () => {
      if (onIn.checked && !st.people.length) {
        onIn.checked = false;
        newIn.focus();
        return;
      }
      set({ on: onIn.checked });
    });
    host.append(el('label', { class: 'u-set sh-swrow', for: 'sh-s-staffon' }, el('div', {}, el('b', {}, t('staff.namesOn')), el('small', {}, t('staff.namesHelp'))), onIn));
    const addRow = el('div', { class: 'u-row ap-nowrap sh-addperson' }, newIn, el('button', { type: 'button', class: 'u-btn alt sm', id: 'sh-s-addperson', disabled: st.people.length >= MAX_PEOPLE, onclick: addPerson }, t('staff.addPerson')));
    if (!st.on && !st.people.length) {
      host.append(el('p', { class: 'u-help' }, t('staff.addFirst')), addRow);
      return;
    }
    const ul = el('ul', { class: 'sh-staffl', id: 'sh-s-people' });
    for (const p of st.people) {
      const upd = (q: Partial<Person>) => set({ people: st.people.map((x) => (x.id === p.id ? { ...x, ...q } : x)) });
      const role = el('select', { class: 'sh-short', 'aria-label': t('staff.roleOf', { name: p.name }) }, el('option', { value: 'staff', selected: p.role === 'staff' }, t('staff.staff')), el('option', { value: 'manager', selected: p.role === 'manager' }, t('staff.manager')));
      role.addEventListener('change', () => upd({ role: role.value === 'manager' ? 'manager' : 'staff' }));
      ul.append(el(
        'li',
        { class: 'sh-staffrow', 'data-person': p.id },
        el('span', { class: 'sh-staff-n' }, el('b', {}, p.name), el('small', {}, p.pin ? t('staff.hasPin') : t('staff.noPin'))),
        role,
        el('button', { type: 'button', class: 'u-btn alt sm', onclick: (e) => {
          const nm = cleanName(window.prompt(t('staff.renamePrompt'), p.name) ?? '', 24);
          if (nm) upd({ name: nm });
          void e;
        } }, t('staff.rename')),
        el('button', { type: 'button', class: 'u-btn alt sm', 'data-pin-for': p.id, onclick: (e) => choosePin(app, e.currentTarget as Element, () => draw(), { title: t('staff.pinFor', { name: p.name }), save: (h) => upd({ pin: h }) }) }, p.pin ? t('staff.changePin') : t('staff.setPin')),
        p.pin ? el('button', { type: 'button', class: 'u-btn alt sm', onclick: () => upd({ pin: null }) }, t('staff.removePin')) : null,
        el('button', { type: 'button', class: 'u-btn alt sm', 'aria-label': t('staff.removePerson', { name: p.name }), disabled: st.people.length <= 1 && st.on, onclick: () => set({ people: st.people.filter((x) => x.id !== p.id) }) }, '✕'),
      ));
    }
    host.append(ul, addRow);
    const can = managers(st).length > 0;
    const rIn = el('input', { type: 'checkbox', class: 'u-switch', id: 'sh-s-roles', role: 'switch', disabled: !can && !st.roles });
    rIn.checked = st.roles;
    rIn.addEventListener('change', () => set({ roles: rIn.checked }));
    host.append(el('label', { class: 'u-set sh-swrow', for: 'sh-s-roles' }, el('div', {}, el('b', {}, t('staff.rolesOn')), el('small', {}, can ? t('staff.rolesHelp') : t('staff.rolesNeedManager'))), rIn));
  };
  draw();
  return host;
}
