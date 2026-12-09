"use client";

import { buildCalendarWeek, calendarRange } from "./calendarWeek";
import type { CalendarDay } from "./calendarWeek";
import { comedorCellText } from "./exportComedorExcel";
import { OPERATIONAL_PORTIONS } from "./exportMenuPdf";
import type { ExportMenuPdfInput } from "./exportMenuPdf";
import { SANTA_PRISCILA_LOGO } from "./santaPriscilaLogo";
import type { Catalog, MainService, Protein } from "./types";

/**
 * Menú semanal en UNA sola hoja A4 horizontal con formato de cartelera:
 * encabezado azul con el logo de Santa Priscila, fondo crema y una fila por día
 * de lunes a domingo (Desayuno · Almuerzo con sopa y segundo · Merienda).
 *
 *  - "cartelera": para los comensales. Solo el nombre de cada plato.
 *  - "cocina": para las cocineras. El nombre del plato y, debajo, la proteína
 *    con la que se prepara y su porción por persona.
 *
 * El texto de cada plato es el mismo del Excel COMEDOR (con arroz y ensalada).
 * El tamaño de letra se calcula solo: se usa el más grande con el que toda la
 * semana cabe en la hoja, así que ningún plato sale cortado.
 */
export type MenuPosterVersion = "cartelera" | "cocina";

const VERSION_FILE_LABEL: Record<MenuPosterVersion, string> = { cartelera: "Cartelera", cocina: "Cocina" };

type Rgb = [number, number, number];
const PAGE_W = 841.89;
const PAGE_H = 595.28;
const MARGIN = 20;
const CONTENT_W = PAGE_W - MARGIN * 2;
const HEADER_H = 54;
const HEADER_GAP = 5;
const FOOTER_H = 15;
/** Franja entre filas donde va la barra gruesa separadora. */
const SEPARATOR_H = 7;
const MIN_ROW_H = 30;
/** Ancho de la columna del día, como parte del ancho útil (en el encabezado aloja el logo y el campamento). */
const DAY_SHARE = 0.16;
/**
 * Repartos posibles del resto del ancho. El almuerzo es más ancho porque lleva sopa y segundo;
 * se prueba cada combinación y se usa la que deja la letra más grande para esa semana.
 * El primero de cada lista es el reparto base (gana en caso de empate).
 */
const LUNCH_SHARES = [0.338, 0.32, 0.36, 0.3, 0.38, 0.4, 0.42];
const BREAKFAST_SPLITS = [0.475, 0.44, 0.5];
const CELL_PAD_X = 8;
const LINE_HEIGHT = 1.2;
const CAP_HEIGHT = 0.718;

/** El mismo azul del logo, para que el encabezado y el logo sean un solo bloque. */
const NAVY: Rgb = SANTA_PRISCILA_LOGO.navy;
const CREAM: Rgb = [253, 244, 205];
const SLATE: Rgb = [96, 110, 141];
const RULE: Rgb = [72, 82, 106];
const INK: Rgb = [30, 34, 48];
const MUTED: Rgb = [112, 110, 104];
const SOFT: Rgb = [206, 215, 238];
const WHITE: Rgb = [255, 255, 255];
const GREEN: Rgb = [98, 176, 52];
const GREEN_DARK: Rgb = [58, 124, 28];

const DAY_NAMES = ["LUNES", "MARTES", "MIÉRCOLES", "JUEVES", "VIERNES", "SÁBADO", "DOMINGO"];
const MONTHS = ["enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre"];
const MONTHS_SHORT = ["ene", "feb", "mar", "abr", "may", "jun", "jul", "ago", "sep", "oct", "nov", "dic"];

/* ------------------------------------------------------------------ */
/* Contenido                                                           */
/* ------------------------------------------------------------------ */

interface ProteinTag {
  protein: string;
  portion: string;
  /** Plato fuerte sin proteína cargada: se marca para que cocina lo consulte. */
  missing: boolean;
}

interface Dish {
  text: string;
  tag: ProteinTag | null;
}

interface PosterRow {
  label: string;
  /** Día previo a la recepción sin menú guardado de la semana anterior. */
  noMenu: boolean;
  breakfast: Dish | null;
  soup: Dish | null;
  lunch: Dish | null;
  dinner: Dish | null;
}

/** "100 g x pers" → "100 g por persona" · "6 latas x 10 pers" → "6 latas por cada 10 personas". */
function readablePortion(raw: string): string {
  return raw
    .replace(/\s*\(maestro\)/i, "")
    .replace(/\s*(?:x|\/)\s*(\d+)\s*pers(?:onas)?\.?\s*$/i, " por cada $1 personas")
    .replace(/\s*(?:x|\/)\s*pers(?:ona)?\.?\s*$/i, " por persona")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Porción por persona de una proteína, escrita completa para la hoja de cocina.
 * Usa la misma tabla de porciones operativas del "PDF + porciones"; si la proteína
 * no está en esa tabla (o figura sin definir), toma la porción cargada en Proteínas.
 */
export function portionPerPerson(proteinId: string, protein?: Protein | null): string {
  const operational = OPERATIONAL_PORTIONS[proteinId];
  if (operational && !/no definid/i.test(operational)) return readablePortion(operational);
  if (protein && protein.portion_type !== "none" && protein.portion_value && protein.portion_label?.trim()) return readablePortion(protein.portion_label);
  return "Porción no definida";
}

function proteinTag(day: CalendarDay, service: MainService, component: "main" | "soup", catalog: Catalog): ProteinTag | null {
  const item = day.items.find((i) => i.service === service && i.component === component);
  const recipe = item?.recipe_id ? catalog.recipes.find((r) => r.id === item.recipe_id) : null;
  const proteinId = item?.protein_id ?? recipe?.primary_protein_id ?? null;
  // Las sopas pueden no llevar proteína (cremas, sopas de legumbres); un plato fuerte siempre debe llevarla.
  if (!proteinId) return component === "soup" ? null : { protein: "Proteína no definida", portion: "", missing: true };
  const protein = catalog.proteins.find((p) => p.id === proteinId);
  return { protein: protein?.name ?? proteinId, portion: portionPerPerson(proteinId, protein), missing: false };
}

function buildRow(day: CalendarDay, catalog: Catalog, version: MenuPosterVersion): PosterRow {
  const dish = (service: MainService, component: "main" | "soup"): Dish | null => {
    // Una preparación que ya dice "con ensalada" no repite la palabra al sumarle la ensalada del día.
    const text = comedorCellText(day, service, component, catalog).replace(/\b(CON|Y) ENSALADA CON (ENSALADA\b)/g, "$1 $2");
    if (!text || text === "-") return null;
    return { text, tag: version === "cocina" ? proteinTag(day, service, component, catalog) : null };
  };
  return {
    label: `${DAY_NAMES[day.weekday]} ${Number(day.date.slice(8, 10))}`,
    noMenu: day.source === "none",
    breakfast: dish("breakfast", "main"),
    soup: dish("lunch", "soup"),
    lunch: dish("lunch", "main"),
    dinner: dish("dinner", "main"),
  };
}

/* ------------------------------------------------------------------ */
/* Medición de texto (anchos reales de Helvetica, codificación WinAnsi) */
/* ------------------------------------------------------------------ */

// Anchos por carácter (códigos 32 a 255), en milésimas del tamaño de letra.
const WIDTHS_REGULAR = [278,278,355,556,556,889,667,191,333,333,389,584,278,333,278,278,556,556,556,556,556,556,556,556,556,556,278,278,584,584,584,556,1015,667,667,722,722,667,611,778,722,278,500,667,556,833,722,778,667,778,722,667,611,722,667,944,667,667,611,278,278,278,469,556,333,556,556,500,556,556,278,556,556,222,222,500,222,833,556,556,556,556,333,500,278,556,500,722,500,500,500,334,260,334,584,350,556,350,222,556,333,1000,556,556,333,1000,667,333,1000,350,611,350,350,222,222,333,333,350,556,1000,333,1000,500,333,944,350,500,667,278,333,556,556,556,556,260,556,333,737,370,556,584,333,737,333,400,584,333,333,333,556,537,278,333,333,365,556,834,834,834,611,667,667,667,667,667,667,1000,722,667,667,667,667,278,278,278,278,722,722,778,778,778,778,778,584,778,722,722,722,722,667,667,611,556,556,556,556,556,556,889,500,556,556,556,556,278,278,278,278,556,556,556,556,556,556,556,584,611,556,556,556,556,500,556,500];
const WIDTHS_BOLD = [278,333,474,556,556,889,722,238,333,333,389,584,278,333,278,278,556,556,556,556,556,556,556,556,556,556,333,333,584,584,584,611,975,722,722,722,722,667,611,778,722,278,556,722,611,833,722,778,667,778,722,667,611,722,667,944,667,667,611,333,278,333,584,556,333,556,611,556,611,556,333,611,611,278,278,556,278,889,611,611,611,611,389,556,333,611,556,778,556,556,500,389,280,389,584,350,556,350,278,556,500,1000,556,556,333,1000,667,333,1000,350,611,350,350,278,278,500,500,350,556,1000,333,1000,556,333,944,350,500,667,278,333,556,556,556,556,280,556,333,737,370,556,584,333,737,333,400,584,333,333,333,611,556,278,333,333,365,556,834,834,834,611,722,722,722,722,722,722,1000,722,667,667,667,667,278,278,278,278,722,722,778,778,778,778,778,584,778,722,722,722,722,667,667,611,556,556,556,556,556,556,889,556,556,556,556,556,278,278,278,278,611,611,611,611,611,611,611,584,611,611,611,611,611,556,611,556];

const WIN_ANSI_EXTRA: Record<number, number> = { 0x20ac: 0x80, 0x201a: 0x82, 0x0192: 0x83, 0x201e: 0x84, 0x2026: 0x85, 0x2020: 0x86, 0x2021: 0x87, 0x02c6: 0x88, 0x2030: 0x89, 0x0160: 0x8a, 0x2039: 0x8b, 0x0152: 0x8c, 0x017d: 0x8e, 0x2018: 0x91, 0x2019: 0x92, 0x201c: 0x93, 0x201d: 0x94, 0x2022: 0x95, 0x2013: 0x96, 0x2014: 0x97, 0x02dc: 0x98, 0x2122: 0x99, 0x0161: 0x9a, 0x203a: 0x9b, 0x0153: 0x9c, 0x017e: 0x9e, 0x0178: 0x9f };

function winAnsiCode(ch: string): number {
  const code = ch.codePointAt(0) ?? 63;
  if (code < 0x80 || (code >= 0xa0 && code <= 0xff)) return code;
  return WIN_ANSI_EXTRA[code] ?? 63;
}

function textWidth(text: string, size: number, bold: boolean): number {
  const table = bold ? WIDTHS_BOLD : WIDTHS_REGULAR;
  let units = 0;
  for (const ch of text) {
    const code = winAnsiCode(ch);
    units += code >= 32 ? table[code - 32] : 0;
  }
  return (units * size) / 1000;
}

function wrap(text: string, maxWidth: number, size: number, bold: boolean): string[] {
  const words = text.replace(/\s+/g, " ").trim().split(" ").filter(Boolean);
  const lines: string[] = [];
  let current = "";
  for (const word of words) {
    const trial = current ? `${current} ${word}` : word;
    if (!current || textWidth(trial, size, bold) <= maxWidth) current = trial;
    else {
      lines.push(current);
      current = word;
    }
  }
  if (current) lines.push(current);
  return lines.length ? lines : [""];
}

/** Igual número de renglones que el ajuste normal, pero con renglones de largo parejo (se lee mejor centrado). */
function wrapBalanced(text: string, maxWidth: number, size: number, bold: boolean): string[] {
  const base = wrap(text, maxWidth, size, bold);
  if (base.length < 2) return base;
  let best = base;
  let lo = 0;
  let hi = maxWidth;
  for (let i = 0; i < 14; i++) {
    const mid = (lo + hi) / 2;
    const trial = wrap(text, mid, size, bold);
    if (trial.length <= base.length && trial.every((line) => textWidth(line, size, bold) <= maxWidth)) {
      best = trial;
      hi = mid;
    } else lo = mid;
  }
  return best;
}

/* ------------------------------------------------------------------ */
/* Diagramación                                                        */
/* ------------------------------------------------------------------ */

interface TagLayout {
  tag: ProteinTag;
  size: number;
  height: number;
  proteinWidth: number;
  portionWidth: number;
  portion: string;
}

interface DishLayout {
  lines: string[];
  tag: TagLayout | null;
  height: number;
  overflow: boolean;
}

interface RowLayout {
  breakfast: DishLayout | null;
  soup: DishLayout | null;
  lunch: DishLayout | null;
  dinner: DishLayout | null;
  /** Alto necesario de cada parte del almuerzo, con sus márgenes. */
  soupNeed: number;
  lunchNeed: number;
  height: number;
}

interface PageLayout {
  size: number;
  padY: number;
  rows: RowLayout[];
  total: number;
  overflow: boolean;
}

const TAG_PAD_X = 5;
const TAG_GAP = 3;

function layoutTag(tag: ProteinTag, innerWidth: number, bodySize: number): TagLayout {
  let size = Math.max(5.5, bodySize * 0.9);
  let portion = tag.portion;
  const measure = () => ({
    proteinWidth: textWidth(tag.protein, size, true) + TAG_PAD_X * 2,
    portionWidth: portion ? textWidth(portion, size, true) + TAG_PAD_X * 2 : 0,
  });
  let m = measure();
  while (m.proteinWidth + m.portionWidth > innerWidth && size > 5) {
    size -= 0.25;
    m = measure();
  }
  // Etiquetas larguísimas (porción escrita como frase): se recorta con puntos suspensivos.
  while (m.proteinWidth + m.portionWidth > innerWidth && portion.length > 8) {
    portion = `${portion.slice(0, -2).trimEnd()}…`;
    m = measure();
  }
  return { tag, size, height: size + 4.6, proteinWidth: m.proteinWidth, portionWidth: m.portionWidth, portion };
}

function layoutDish(dish: Dish | null, columnWidth: number, size: number): DishLayout | null {
  if (!dish) return null;
  const innerWidth = columnWidth - CELL_PAD_X * 2;
  const lines = wrapBalanced(dish.text, innerWidth, size, true);
  const tag = dish.tag ? layoutTag(dish.tag, innerWidth, size) : null;
  const height = lines.length * size * LINE_HEIGHT + (tag ? TAG_GAP + tag.height : 0);
  return { lines, tag, height, overflow: lines.some((line) => textWidth(line, size, true) > innerWidth) };
}

function layoutPage(rows: PosterRow[], columns: number[], size: number): PageLayout {
  const padY = Math.max(3.5, size * 0.42);
  let overflow = false;
  const laid = rows.map((row): RowLayout => {
    const breakfast = layoutDish(row.breakfast, columns[1], size);
    const soup = layoutDish(row.soup, columns[2], size);
    const lunch = layoutDish(row.lunch, columns[2], size);
    const dinner = layoutDish(row.dinner, columns[3], size);
    for (const d of [breakfast, soup, lunch, dinner]) if (d?.overflow) overflow = true;
    const need = (d: DishLayout | null) => (d ? d.height + padY * 2 : 0);
    const soupNeed = need(soup);
    const lunchNeed = need(lunch);
    const height = Math.max(MIN_ROW_H, need(breakfast), soupNeed + lunchNeed, need(dinner));
    return { breakfast, soup, lunch, dinner, soupNeed, lunchNeed, height };
  });
  return { size, padY, rows: laid, overflow, total: laid.reduce((sum, r) => sum + r.height, 0) };
}

const MAX_SIZE: Record<MenuPosterVersion, number> = { cartelera: 15, cocina: 11.5 };
const MIN_SIZE = 4.5;

/** Letra más grande con la que la semana completa cabe en el alto disponible, para un reparto de columnas. */
function fitPage(rows: PosterRow[], columns: number[], available: number, version: MenuPosterVersion): PageLayout {
  let layout = layoutPage(rows, columns, MAX_SIZE[version]);
  for (let size = MAX_SIZE[version]; size >= MIN_SIZE; size -= 0.25) {
    layout = layoutPage(rows, columns, size);
    if (!layout.overflow && layout.total <= available) break;
  }
  return layout;
}

interface PosterFit {
  columns: number[];
  layout: PageLayout;
  fits: boolean;
}

/** Prueba los repartos de columnas y se queda con el que permite la letra más grande. */
function fitPoster(rows: PosterRow[], available: number, version: MenuPosterVersion): PosterFit {
  let best: PosterFit | null = null;
  for (const lunch of LUNCH_SHARES)
    for (const split of BREAKFAST_SPLITS) {
      const rest = 1 - DAY_SHARE - lunch;
      const columns = [DAY_SHARE, rest * split, lunch, rest * (1 - split)].map((share) => share * CONTENT_W);
      const layout = fitPage(rows, columns, available, version);
      const fits = !layout.overflow && layout.total <= available;
      if (!best || (fits && !best.fits) || (fits === best.fits && layout.size > best.layout.size)) best = { columns, layout, fits };
    }
  return best!;
}

function posterGeometry(rowCount: number) {
  const rowsTop = MARGIN + HEADER_H + HEADER_GAP;
  const rowsBottom = PAGE_H - MARGIN - FOOTER_H;
  return { rowsTop, available: rowsBottom - rowsTop - SEPARATOR_H * (rowCount - 1) };
}

/* ------------------------------------------------------------------ */
/* Dibujo (operadores PDF)                                             */
/* ------------------------------------------------------------------ */

const num = (v: number) => Number(v.toFixed(2)).toString();
const fillOp = (c: Rgb) => `${c.map((x) => (x / 255).toFixed(3)).join(" ")} rg`;
const strokeOp = (c: Rgb) => `${c.map((x) => (x / 255).toFixed(3)).join(" ")} RG`;
const escapeText = (text: string) => text.replace(/\\/g, "\\\\").replace(/\(/g, "\\(").replace(/\)/g, "\\)");
const KAPPA = 0.5523;

/** Rectángulo de esquinas redondeadas en el sistema de coordenadas actual. */
function roundRectPath(x: number, y: number, w: number, h: number, radius: number): string {
  const r = Math.max(0, Math.min(radius, w / 2, h / 2));
  const k = r * KAPPA;
  const x1 = x + w;
  const y1 = y + h;
  return [
    `${num(x + r)} ${num(y)} m`,
    `${num(x1 - r)} ${num(y)} l`,
    `${num(x1 - r + k)} ${num(y)} ${num(x1)} ${num(y + r - k)} ${num(x1)} ${num(y + r)} c`,
    `${num(x1)} ${num(y1 - r)} l`,
    `${num(x1)} ${num(y1 - r + k)} ${num(x1 - r + k)} ${num(y1)} ${num(x1 - r)} ${num(y1)} c`,
    `${num(x + r)} ${num(y1)} l`,
    `${num(x + r - k)} ${num(y1)} ${num(x)} ${num(y1 - r + k)} ${num(x)} ${num(y1 - r)} c`,
    `${num(x)} ${num(y + r)} l`,
    `${num(x)} ${num(y + r - k)} ${num(x + r - k)} ${num(y)} ${num(x + r)} ${num(y)} c`,
    "h",
  ].join(" ");
}

function circlePath(cx: number, cy: number, r: number): string {
  const k = r * KAPPA;
  return [
    `${num(cx + r)} ${num(cy)} m`,
    `${num(cx + r)} ${num(cy + k)} ${num(cx + k)} ${num(cy + r)} ${num(cx)} ${num(cy + r)} c`,
    `${num(cx - k)} ${num(cy + r)} ${num(cx - r)} ${num(cy + k)} ${num(cx - r)} ${num(cy)} c`,
    `${num(cx - r)} ${num(cy - k)} ${num(cx - k)} ${num(cy - r)} ${num(cx)} ${num(cy - r)} c`,
    `${num(cx + k)} ${num(cy - r)} ${num(cx + r)} ${num(cy - k)} ${num(cx + r)} ${num(cy)} c`,
    "h",
  ].join(" ");
}

/** Íconos dibujados en una caja de 24 × 24 con el eje Y hacia abajo. */
type IconName = "breakfast" | "lunch" | "dinner" | "calendar";

function iconOps(name: IconName): string[] {
  const white = `${fillOp(WHITE)} ${strokeOp(WHITE)}`;
  if (name === "breakfast")
    return [
      white,
      "4.5 9.5 m 17 9.5 l 17 13.5 l 17 16.8 14.3 19.5 11 19.5 c 10.5 19.5 l 7.2 19.5 4.5 16.8 4.5 13.5 c h f",
      "1.6 w 17 11 m 20.6 11 20.6 16 17 16 c S",
      "3 22 m 18.5 22 l S",
      "1.2 w 8 3 m 6.8 4.4 9.2 5.6 8 7 c S",
      "12.5 3 m 11.3 4.4 13.7 5.6 12.5 7 c S",
    ];
  if (name === "lunch")
    return [
      white,
      `1.6 w ${circlePath(12, 12.5, 6.6)} S`,
      `1.1 w ${circlePath(12, 12.5, 3.3)} S`,
      "1.5 w 2.6 3.5 m 2.6 21 l S",
      "1.1 w 0.9 3.5 m 0.9 8 l 0.9 9.6 4.3 9.6 4.3 8 c 4.3 3.5 l S",
      "1.5 w 21.6 12.5 m 21.6 21 l S",
      "21.6 3.2 m 23.7 5.5 23.7 10 21.6 12.8 c h f",
    ];
  if (name === "dinner")
    return [
      white,
      "2.5 11.5 m 21.5 11.5 l 21.5 16.7 17.2 20.5 12 20.5 c 6.8 20.5 2.5 16.7 2.5 11.5 c h f",
      "1.6 w 8.5 22.3 m 15.5 22.3 l S",
      "1.2 w 8 2.8 m 6.8 4.4 9.2 5.8 8 7.6 c S",
      "12 1.8 m 10.8 3.6 13.2 5.2 12 7.6 c S",
      "16 2.8 m 14.8 4.4 17.2 5.8 16 7.6 c S",
    ];
  return [
    `${fillOp(WHITE)} ${strokeOp(GREEN)} 1.6 w ${roundRectPath(3, 5, 18, 16, 2.6)} B`,
    `${fillOp(GREEN)} 3 10 m 21 10 l 21 7.6 l 21 6.2 19.8 5 18.4 5 c 5.6 5 l 4.2 5 3 6.2 3 7.6 c h f`,
    `${strokeOp(GREEN_DARK)} 1.8 w 8 2.6 m 8 6.6 l S 16 2.6 m 16 6.6 l S`,
    `${strokeOp(GREEN)} 2.2 w 7.6 15.2 m 10.7 18.2 l 16.6 12.4 l S`,
  ];
}

class Canvas {
  private ops: string[] = [];

  private y(top: number) {
    return PAGE_H - top;
  }

  rect(x: number, top: number, w: number, h: number, fill: Rgb) {
    this.ops.push(`${fillOp(fill)} ${num(x)} ${num(this.y(top + h))} ${num(w)} ${num(h)} re f`);
  }

  roundRect(x: number, top: number, w: number, h: number, radius: number, fill: Rgb | null, stroke?: Rgb, lineWidth = 0.7) {
    const path = roundRectPath(x, this.y(top + h), w, h, radius);
    if (fill && stroke) this.ops.push(`${fillOp(fill)} ${strokeOp(stroke)} ${num(lineWidth)} w ${path} B`);
    else if (fill) this.ops.push(`${fillOp(fill)} ${path} f`);
    else if (stroke) this.ops.push(`${strokeOp(stroke)} ${num(lineWidth)} w ${path} S`);
  }

  line(x1: number, top1: number, x2: number, top2: number, color: Rgb, width: number) {
    this.ops.push(`q ${strokeOp(color)} ${num(width)} w 1 J ${num(x1)} ${num(this.y(top1))} m ${num(x2)} ${num(this.y(top2))} l S Q`);
  }

  text(text: string, x: number, baseline: number, size: number, color: Rgb, bold: boolean) {
    if (!text) return;
    this.ops.push(`BT ${fillOp(color)} /${bold ? "F2" : "F1"} ${num(size)} Tf 1 0 0 1 ${num(x)} ${num(this.y(baseline))} Tm (${escapeText(text)}) Tj ET`);
  }

  textCentered(text: string, centerX: number, baseline: number, size: number, color: Rgb, bold: boolean) {
    this.text(text, centerX - textWidth(text, size, bold) / 2, baseline, size, color, bold);
  }

  textRight(text: string, rightX: number, baseline: number, size: number, color: Rgb, bold: boolean) {
    this.text(text, rightX - textWidth(text, size, bold), baseline, size, color, bold);
  }

  icon(name: IconName, x: number, top: number, size: number) {
    const s = size / 24;
    this.ops.push(`q ${num(s)} 0 0 ${num(-s)} ${num(x)} ${num(this.y(top))} cm 1 J 1 j`, ...iconOps(name), "Q");
  }

  /** Logo de Santa Priscila (imagen incrustada en el archivo, ver makePdf). */
  logo(x: number, top: number, width: number, height: number) {
    this.ops.push(`q ${num(width)} 0 0 ${num(height)} ${num(x)} ${num(this.y(top + height))} cm /Logo Do Q`);
  }

  /** Etiqueta de dos partes: proteína (fondo azul) y porción por persona (fondo blanco). */
  tag(layout: TagLayout, centerX: number, top: number) {
    const { tag, size, height, proteinWidth, portionWidth, portion } = layout;
    const width = proteinWidth + portionWidth;
    const x = centerX - width / 2;
    const baseline = top + (height - size * CAP_HEIGHT) / 2 + size * CAP_HEIGHT;
    if (tag.missing) {
      this.roundRect(x, top, width, height, 3, WHITE, NAVY, 0.8);
      this.text(tag.protein, x + TAG_PAD_X, baseline, size, NAVY, true);
      return;
    }
    this.roundRect(x, top, width, height, 3, NAVY);
    if (portionWidth > 0) {
      const inset = 0.8;
      this.rect(x + proteinWidth, top + inset, 3, height - inset * 2, WHITE);
      this.roundRect(x + proteinWidth, top + inset, portionWidth - inset, height - inset * 2, 2.2, WHITE);
      this.text(portion, x + proteinWidth + TAG_PAD_X, baseline, size, NAVY, true);
    }
    this.text(tag.protein, x + TAG_PAD_X, baseline, size, WHITE, true);
  }

  /** Bloque de un plato centrado dentro de su caja. */
  dish(layout: DishLayout | null, x: number, top: number, width: number, height: number, size: number) {
    const centerX = x + width / 2;
    if (!layout) {
      this.textCentered("-", centerX, top + height / 2 + size * 0.3, size, MUTED, true);
      return;
    }
    const lineHeight = size * LINE_HEIGHT;
    let cursor = top + (height - layout.height) / 2;
    layout.lines.forEach((line, index) => {
      const baseline = cursor + index * lineHeight + (lineHeight - size * CAP_HEIGHT) / 2 + size * CAP_HEIGHT;
      this.textCentered(line, centerX, baseline, size, INK, true);
    });
    cursor += layout.lines.length * lineHeight;
    if (layout.tag) this.tag(layout.tag, centerX, cursor + TAG_GAP);
  }

  toString() {
    return this.ops.join("\n");
  }
}

function weekRangeText(start: string, end: string, short: boolean): string {
  const [ys, ms, ds] = start.split("-").map(Number);
  const [ye, me, de] = end.split("-").map(Number);
  if (short) {
    const names = MONTHS_SHORT;
    return ms === me ? `${ds} al ${de} ${names[me - 1]}` : `${ds} ${names[ms - 1]} al ${de} ${names[me - 1]}`;
  }
  if (ys !== ye) return `del ${ds} de ${MONTHS[ms - 1]} de ${ys} al ${de} de ${MONTHS[me - 1]} de ${ye}`;
  if (ms !== me) return `del ${ds} de ${MONTHS[ms - 1]} al ${de} de ${MONTHS[me - 1]} de ${ye}`;
  return `del ${ds} al ${de} de ${MONTHS[me - 1]} de ${ye}`;
}

function resolveCampName(input: ExportMenuPdfInput): string {
  return (input.campName ?? input.catalog.camps.find((c) => c.id === input.campId)?.name ?? input.campId).replace(/\s+/g, " ").trim();
}

export function buildMenuPosterPdf(input: ExportMenuPdfInput, version: MenuPosterVersion): Uint8Array {
  const { items, catalog, year, week, campId } = input;
  const arrival = input.arrival ?? catalog.camps.find((c) => c.id === campId)?.reception_weekday_default ?? 1;
  // Semana calendario lunes a domingo; los días previos a la recepción salen del menú de la semana anterior.
  const days = buildCalendarWeek({ year, week, arrival, items }, input.previous ?? null);
  const range = calendarRange(year, week);
  const campName = resolveCampName(input);
  const rows = days.map((day) => buildRow(day, catalog, version));

  const { rowsTop, available } = posterGeometry(rows.length);
  const { columns, layout } = fitPoster(rows, available, version);
  const columnX = columns.map((_, i) => MARGIN + columns.slice(0, i).reduce((sum, w) => sum + w, 0));
  const extra = Math.max(0, available - layout.total) / rows.length;
  const size = layout.size;

  const page = new Canvas();
  page.rect(0, 0, PAGE_W, PAGE_H, CREAM);

  // Encabezado: logo, campamento y semana a la izquierda; los tres servicios con su ícono.
  page.roundRect(MARGIN, MARGIN, CONTENT_W, HEADER_H, 7, NAVY);
  const logoHeight = HEADER_H - 8;
  const logoWidth = (logoHeight * SANTA_PRISCILA_LOGO.width) / SANTA_PRISCILA_LOGO.height;
  const logoX = MARGIN + 6;
  page.logo(logoX, MARGIN + (HEADER_H - logoHeight) / 2, logoWidth, logoHeight);
  const nameX = logoX + logoWidth + 7;
  // Títulos de los servicios: texto e ícono centrados sobre su columna.
  const labelSize = 19;
  const iconSize = 24;
  const labelGap = 9;
  const headerGroupX = (column: number, label: string) => columnX[column] + (columns[column] - (textWidth(label, labelSize, true) + labelGap + iconSize)) / 2;
  // El nombre del campamento puede usar el espacio libre que queda antes del título "Desayuno".
  const nameWidth = Math.max(columns[0] - (nameX - MARGIN) - 4, headerGroupX(1, "Desayuno") - 12 - nameX);
  const name = campName.toUpperCase();
  let nameSize = 14;
  while (nameSize > 7 && textWidth(name, nameSize, true) > nameWidth) nameSize -= 0.25;
  const nameLines = textWidth(name, nameSize, true) > nameWidth ? wrap(name, nameWidth, nameSize, true).slice(0, 2) : [name];
  const weekLines = [`Semana ${week}`, weekRangeText(range.start, range.end, true)];
  const weekSize = 7.5;
  const nameBlock = nameLines.length * nameSize * 1.1 + 3 + weekLines.length * weekSize * 1.2;
  let cursor = MARGIN + (HEADER_H - nameBlock) / 2;
  for (const line of nameLines) {
    page.text(line, nameX, cursor + nameSize * 0.86, nameSize, WHITE, true);
    cursor += nameSize * 1.1;
  }
  cursor += 3;
  for (const line of weekLines) {
    page.text(line, nameX, cursor + weekSize * 0.85, weekSize, SOFT, false);
    cursor += weekSize * 1.2;
  }

  const headers: [string, IconName][] = [["Desayuno", "breakfast"], ["Almuerzo", "lunch"], ["Merienda", "dinner"]];
  headers.forEach(([label, icon], index) => {
    const startX = headerGroupX(index + 1, label);
    page.text(label, startX, MARGIN + HEADER_H / 2 + labelSize * 0.35, labelSize, WHITE, true);
    page.icon(icon, startX + textWidth(label, labelSize, true) + labelGap, MARGIN + (HEADER_H - iconSize) / 2, iconSize);
  });

  // Tamaño del nombre del día: el mismo para toda la semana y que quepa el más largo.
  const dayIcon = 20;
  const dayTextX = MARGIN + 8 + dayIcon + 6;
  const dayTextWidth = columns[0] - (dayTextX - MARGIN) - 4;
  let daySize = Math.min(14, Math.max(10, size + 2));
  while (daySize > 7 && rows.some((row) => textWidth(row.label, daySize, true) > dayTextWidth)) daySize -= 0.25;

  let top = rowsTop;
  layout.rows.forEach((row, index) => {
    const height = row.height + extra;
    if (index > 0) {
      page.roundRect(MARGIN, top - SEPARATOR_H / 2 - 1.6, CONTENT_W, 3.2, 1.6, SLATE);
    }
    // Día con su ícono de calendario.
    page.icon("calendar", MARGIN + 8, top + (height - dayIcon) / 2, dayIcon);
    page.text(rows[index].label, dayTextX, top + height / 2 + daySize * 0.36, daySize, INK, true);
    if (rows[index].noMenu) {
      // Sin menú guardado de la semana anterior: un solo aviso a lo ancho, sin casillas.
      page.line(columnX[1], top + 3, columnX[1], top + height - 3, RULE, 0.9);
      const notice = "Sin menú cargado: este día corresponde al menú de la semana anterior";
      const noticeSize = Math.min(10, size);
      page.textCentered(notice, columnX[1] + (CONTENT_W - columns[0]) / 2, top + height / 2 + noticeSize * 0.36, noticeSize, MUTED, false);
      top += height + SEPARATOR_H;
      return;
    }
    // Líneas verticales entre columnas.
    for (let c = 1; c < columns.length; c++) page.line(columnX[c], top + 3, columnX[c], top + height - 3, RULE, 0.9);

    page.dish(row.breakfast, columnX[1], top, columns[1], height, size);
    if (row.soup && row.lunch) {
      const spare = height - row.soupNeed - row.lunchNeed;
      const soupBox = row.soupNeed + (spare * row.soupNeed) / (row.soupNeed + row.lunchNeed);
      page.dish(row.soup, columnX[2], top, columns[2], soupBox, size);
      page.line(columnX[2] + 12, top + soupBox, columnX[2] + columns[2] - 12, top + soupBox, RULE, 0.7);
      page.dish(row.lunch, columnX[2], top + soupBox, columns[2], height - soupBox, size);
    } else {
      page.dish(row.lunch ?? row.soup, columnX[2], top, columns[2], height, size);
    }
    page.dish(row.dinner, columnX[3], top, columns[3], height, size);
    top += height + SEPARATOR_H;
  });

  // Pie de página.
  const footerBaseline = PAGE_H - MARGIN - 1.5;
  page.text(`Menú semanal · ${campName} · Semana ${week}, ${weekRangeText(range.start, range.end, false)}`, MARGIN + 2, footerBaseline, 7.5, MUTED, false);
  if (version === "cartelera") {
    page.textRight("¡Buen provecho!", MARGIN + CONTENT_W - 2, footerBaseline, 9, NAVY, true);
  } else {
    const legend = layoutTag({ protein: "Proteína", portion: "Porción por persona", missing: false }, 400, 7.2);
    const legendWidth = legend.proteinWidth + legend.portionWidth;
    const legendX = MARGIN + CONTENT_W - 2 - legendWidth;
    page.tag(legend, legendX + legendWidth / 2, footerBaseline - legend.height + 2.4);
    page.textRight("HOJA DE COCINA · debajo de cada plato:", legendX - 6, footerBaseline, 7.5, NAVY, true);
  }

  const title = `Menú ${VERSION_FILE_LABEL[version].toLowerCase()} · ${campName} · Semana ${week}`;
  return makePdf(encodeWinAnsi(page.toString()), title);
}

/** Para pruebas: tamaño de letra resultante y si toda la semana cabe en la hoja sin cortar texto. */
export function menuPosterFit(input: ExportMenuPdfInput, version: MenuPosterVersion): { fontSize: number; fits: boolean } {
  const { items, catalog, year, week, campId } = input;
  const arrival = input.arrival ?? catalog.camps.find((c) => c.id === campId)?.reception_weekday_default ?? 1;
  const rows = buildCalendarWeek({ year, week, arrival, items }, input.previous ?? null).map((day) => buildRow(day, catalog, version));
  const { layout, fits } = fitPoster(rows, posterGeometry(rows.length).available, version);
  return { fontSize: layout.size, fits };
}

export function menuPosterFileName(input: ExportMenuPdfInput, version: MenuPosterVersion): string {
  return `Menu ${VERSION_FILE_LABEL[version]} ${safeFileName(resolveCampName(input))} Semana ${input.week}.pdf`;
}

/** Descarga el menú de una hoja A4 en la versión indicada. */
export function exportMenuPoster(input: ExportMenuPdfInput, version: MenuPosterVersion) {
  const bytes = buildMenuPosterPdf(input, version);
  const blob = new Blob([bytes.slice().buffer as ArrayBuffer], { type: "application/pdf" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = menuPosterFileName(input, version);
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

function safeFileName(value: string) {
  return value.replace(/[<>:"/\\|?*\x00-\x1F]/g, "").replace(/\s+/g, " ").trim() || "Menu";
}

/* ------------------------------------------------------------------ */
/* Archivo PDF                                                         */
/* ------------------------------------------------------------------ */

function encodeWinAnsi(text: string): Uint8Array {
  const out: number[] = [];
  for (const ch of text) out.push(winAnsiCode(ch));
  return Uint8Array.from(out);
}

function ascii(text: string): Uint8Array {
  return Uint8Array.from(Array.from(text).map((c) => c.charCodeAt(0) & 0xff));
}

function concat(parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((sum, p) => sum + p.length, 0));
  let offset = 0;
  for (const p of parts) {
    out.set(p, offset);
    offset += p.length;
  }
  return out;
}

function fromBase64(value: string): Uint8Array {
  const binary = atob(value);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) out[i] = binary.charCodeAt(i);
  return out;
}

function makePdf(stream: Uint8Array, title: string): Uint8Array {
  const header = concat([ascii("%PDF-1.4\n"), Uint8Array.from([0x25, 0xe2, 0xe3, 0xcf, 0xd3, 0x0a])]);
  // Logo: imagen de colores indexados (objeto 8) con su máscara de transparencia (objeto 9), ya comprimidas.
  const logo = SANTA_PRISCILA_LOGO;
  const logoData = fromBase64(logo.data);
  const logoAlpha = fromBase64(logo.alpha);
  const imageHead = `/Type /XObject /Subtype /Image /Width ${logo.width} /Height ${logo.height} /BitsPerComponent 8 /Filter /FlateDecode`;
  const objects: Uint8Array[] = [
    ascii("<< /Type /Catalog /Pages 2 0 R >>"),
    ascii("<< /Type /Pages /Kids [3 0 R] /Count 1 >>"),
    ascii(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${num(PAGE_W)} ${num(PAGE_H)}] /Resources << /Font << /F1 4 0 R /F2 5 0 R >> /XObject << /Logo 8 0 R >> >> /Contents 6 0 R >>`),
    ascii("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>"),
    ascii("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>"),
    concat([ascii(`<< /Length ${stream.length} >>\nstream\n`), stream, ascii("\nendstream")]),
    concat([ascii("<< /Title ("), encodeWinAnsi(escapeText(title)), ascii(") /Producer (Planificacion de Alimentacion IPSP) >>")]),
    concat([ascii(`<< ${imageHead} /ColorSpace [/Indexed /DeviceRGB ${logo.colors - 1} <${logo.palette}>] /SMask 9 0 R /Length ${logoData.length} >>\nstream\n`), logoData, ascii("\nendstream")]),
    concat([ascii(`<< ${imageHead} /ColorSpace /DeviceGray /Length ${logoAlpha.length} >>\nstream\n`), logoAlpha, ascii("\nendstream")]),
  ];
  const parts: Uint8Array[] = [header];
  const offsets: number[] = [];
  let position = header.length;
  objects.forEach((body, index) => {
    offsets.push(position);
    const wrapped = concat([ascii(`${index + 1} 0 obj\n`), body, ascii("\nendobj\n")]);
    parts.push(wrapped);
    position += wrapped.length;
  });
  let xref = `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (const offset of offsets) xref += `${String(offset).padStart(10, "0")} 00000 n \n`;
  xref += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R /Info 7 0 R >>\nstartxref\n${position}\n%%EOF\n`;
  parts.push(ascii(xref));
  return concat(parts);
}
