/**
 * Staff (0.6, off by default): named people, each with an optional 4-digit PIN, and an optional manager role.
 *
 *   Staff names on:  a "Who is serving?" button on the till; the name goes on each sale, receipt and report.
 *   Roles on:        only a manager may open Settings, the catalogue, give discounts, note refunds and delete
 *                    sales. A manager's PIN opens those for a few minutes (the same lock as the shop PIN).
 *
 * A shop that never turns this on sees none of it. PINs are hashed (PBKDF2, pin.ts) like the shop PIN, and are
 * left out of backup files (a restored till asks to set them again). A convenience lock, not a security boundary.
 */
import type { PinHash } from './config.js';
import { cleanName } from './cart.js';

export type Role = 'manager' | 'staff';

export interface Person {
  id: string;
  name: string;
  role: Role;
  pin: PinHash | null;
}

export interface StaffSettings {
  /** Staff names on the till and on sales. */
  on: boolean;
  /** Only managers may change settings, the catalogue, discounts, refunds and history. */
  roles: boolean;
  people: Person[];
}

export const MAX_PEOPLE = 30;
export const NO_STAFF: StaffSettings = { on: false, roles: false, people: [] };

const isHex = (v: unknown, min: number, max: number) => typeof v === 'string' && v.length >= min && v.length <= max && /^[0-9a-f]+$/.test(v);

export function sanitizePin(p: unknown): PinHash | null {
  const o = p as Record<string, unknown> | null;
  if (o && typeof o === 'object' && isHex(o.salt, 16, 64) && isHex(o.hash, 64, 64) && typeof o.iter === 'number' && Number.isInteger(o.iter) && o.iter >= 1000 && o.iter <= 10_000_000) return { salt: o.salt as string, hash: o.hash as string, iter: o.iter };
  return null;
}

export function sanitizeStaff(raw: unknown): StaffSettings {
  const o = raw as Record<string, unknown> | null;
  if (!o || typeof o !== 'object') return { ...NO_STAFF, people: [] };
  const people: Person[] = [];
  if (Array.isArray(o.people)) {
    for (const r of o.people) {
      if (people.length >= MAX_PEOPLE) break;
      const p = r as Record<string, unknown> | null;
      if (!p || typeof p.id !== 'string' || !/^[\w-]{1,40}$/.test(p.id) || people.some((x) => x.id === p.id)) continue;
      const name = typeof p.name === 'string' ? cleanName(p.name, 24) : '';
      if (!name) continue;
      people.push({ id: p.id, name, role: p.role === 'manager' ? 'manager' : 'staff', pin: sanitizePin(p.pin) });
    }
  }
  const on = o.on === true && people.length > 0;
  // Roles need someone who can unlock them: at least one manager with a PIN.
  const roles = on && o.roles === true && people.some((p) => p.role === 'manager' && p.pin);
  return { on, roles, people };
}

/** For backup files: names and roles, no PIN hashes (4 digits are quick to guess from a hash). */
export function staffForBackup(s: StaffSettings): StaffSettings {
  return { on: s.on, roles: false, people: s.people.map((p) => ({ ...p, pin: null })) };
}

export function personById(s: StaffSettings, id: string | null | undefined): Person | null {
  if (!id || !s.on) return null;
  return s.people.find((p) => p.id === id) ?? null;
}

export function managers(s: StaffSettings): Person[] {
  return s.people.filter((p) => p.role === 'manager' && p.pin);
}
