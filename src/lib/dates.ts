import type { Weekday } from "./types";

/**
 * Calendario de semanas de la operación: la semana va de lunes a domingo y la semana 1 es la
 * que contiene el 1 de enero. Coincide con el calendario ISO durante todo 2026 (52 semanas);
 * en 2027 la semana 1 va del 28 de diciembre de 2026 al 3 de enero de 2027, que ISO numeraría
 * como semana 53 de 2026. Los nombres isoWeek* se conservan por compatibilidad.
 */
const WEEK_MS = 7 * 86400000;

/** Lunes de la semana 1 del año: el lunes de la semana que contiene el 1 de enero. */
function firstWeekMonday(year: number): Date {
  const dow = new Date(Date.UTC(year, 0, 1)).getUTCDay() || 7; // 1..7 (lunes..domingo)
  return new Date(Date.UTC(year, 0, 2 - dow));
}

/** Lunes de la semana indicada. */
export function isoWeekMonday(year: number, week: number): Date {
  const monday = firstWeekMonday(year);
  monday.setUTCDate(monday.getUTCDate() + (week - 1) * 7);
  return monday;
}

/** Año y semana de una fecha expresada en UTC. El año lo define el domingo de esa semana. */
export function weekOfUtcDate(date: Date): { year: number; week: number } {
  const d = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));
  d.setUTCDate(d.getUTCDate() + 1 - (d.getUTCDay() || 7)); // lunes de la semana
  const sunday = new Date(d);
  sunday.setUTCDate(sunday.getUTCDate() + 6);
  const year = sunday.getUTCFullYear();
  return { year, week: Math.round((d.getTime() - firstWeekMonday(year).getTime()) / WEEK_MS) + 1 };
}

/** Año y semana de una fecha local (la del servidor o del navegador). */
export function isoWeekOf(date: Date): { year: number; week: number } {
  return weekOfUtcDate(new Date(Date.UTC(date.getFullYear(), date.getMonth(), date.getDate())));
}

/** Número corrido de semana: la diferencia entre dos valores es la cantidad real de semanas, también entre años. */
export function weekSerial(year: number, week: number): number {
  return Math.round(isoWeekMonday(year, week).getTime() / WEEK_MS);
}

export function addDays(date: Date, days: number): Date {
  const d = new Date(date);
  d.setUTCDate(d.getUTCDate() + days);
  return d;
}

export function toISODate(date: Date): string {
  return date.toISOString().slice(0, 10);
}

export function formatDate(iso: string | null): string {
  if (!iso) return "—";
  const [y, m, d] = iso.split("-").map(Number);
  const meses = ["ene", "feb", "mar", "abr", "may", "jun", "jul", "ago", "sep", "oct", "nov", "dic"];
  return `${d} ${meses[(m || 1) - 1]} ${y}`;
}

/**
 * Ciclo real de uso: empieza el día siguiente a la recepción de víveres
 * dentro de la semana indicada y dura 7 días.
 */
export function cycleDates(year: number, week: number, arrival: Weekday) {
  const monday = isoWeekMonday(year, week);
  const start = addDays(monday, arrival + 1);
  const end = addDays(start, 6);
  return { start: toISODate(start), end: toISODate(end) };
}
