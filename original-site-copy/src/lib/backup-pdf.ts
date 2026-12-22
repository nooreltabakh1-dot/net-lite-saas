/**
 * Builds the merchant backup PDF entirely in the browser.
 *
 * No dependency and no network: the content is drawn on a canvas (so Arabic
 * shaping and the device fonts are used), each page is encoded as JPEG and the
 * pages are wrapped in a minimal PDF 1.4 file. The result is a real .pdf Blob
 * the browser can save; nothing is uploaded anywhere.
 *
 * Layout: one card per customer. The card carries that customer's own details
 * and every line the customer holds, so the file reads as a list of people
 * rather than one long table. Packages and family lines follow as short
 * reference sections so no backed-up data is left out.
 */

import { formatDate, formatDateTime, invoiceDayFor, money, packageLabel } from "@/lib/rules";

export type BackupPdfCustomerRow = {
  id: string;
  name: string;
  whatsapp_number: string | null;
  renewal_number: string | null;
  status: string | null;
  is_vip: boolean | null;
  activated_at: string | null;
  created_at: string | null;
  notes: string | null;
};

export type BackupPdfLineRow = {
  customer_id: string;
  label: string | null;
  package_name: string | null;
  package_type: string | null;
  size_gb: number | string | null;
  price: number | string | null;
  activation_number: string | null;
  line_number: string | null;
  imei: string | null;
  family_number: string | null;
  activation_date: string | null;
  renewal_day: number | null;
  status: string | null;
  notes: string | null;
};

export type BackupPdfInvoiceRow = {
  customer_id: string;
  amount: number | string | null;
  status: string | null;
};

export type BackupPdfPackageRow = {
  name: string | null;
  type: string | null;
  size_gb: number | string | null;
  price: number | string | null;
  is_active: boolean | null;
  notes: string | null;
};

export type BackupPdfFamilyRow = {
  group_number: string | null;
  name: string | null;
  kind: string | null;
  expiry_date: string | null;
  my_etisalat_number: string | null;
  notes: string | null;
};

export type BackupPdfInput = {
  title: string;
  businessName: string;
  businessPhone: string;
  paymentNumbers: string;
  generatedAt: Date;
  customers: BackupPdfCustomerRow[];
  lines: BackupPdfLineRow[];
  invoices: BackupPdfInvoiceRow[];
  packages: BackupPdfPackageRow[];
  familyLines: BackupPdfFamilyRow[];
  footer: string;
};

const PAGE_WIDTH = 595.28; // A4 portrait in points
const PAGE_HEIGHT = 841.89;
const MARGIN = 36;
const CONTENT_WIDTH = PAGE_WIDTH - MARGIN * 2;
const RENDER_SCALE = 2.2; // ~158 dpi: small Arabic labels stay readable and the file stays light
const FONT_STACK = '"Segoe UI", Tahoma, "Noto Naskh Arabic", "Noto Sans Arabic", Arial, sans-serif';

const INK = "#0f172a";
const INK_SOFT = "#334155";
const MUTED = "#64748b";
const FAINT = "#94a3b8";
const HAIRLINE = "#e2e8f0";
const CARD_HEAD = "#f1f5f9";
const PANEL_BG = "#f8fafc";
const PANEL_LINE = "#e8edf3";
const DUE = "#b45309";
const VIP = "#a16207";

const CARD_PAD = 12;
const CARD_GAP = 8;
const HEAD_BAND = 26;
const LINE_HEIGHT = 12.5;

type Ctx = CanvasRenderingContext2D;

function makeContext(): { canvas: HTMLCanvasElement; ctx: Ctx } {
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(PAGE_WIDTH * RENDER_SCALE);
  canvas.height = Math.round(PAGE_HEIGHT * RENDER_SCALE);
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("تعذر تجهيز مساحة الرسم لإنشاء ملف PDF على هذا الجهاز.");
  ctx.scale(RENDER_SCALE, RENDER_SCALE);
  ctx.direction = "rtl";
  ctx.textAlign = "right";
  ctx.textBaseline = "alphabetic";
  return { canvas, ctx };
}

function setFont(ctx: Ctx, size: number, weight: "normal" | "bold" = "normal") {
  ctx.font = `${weight} ${size}px ${FONT_STACK}`;
}

function wrapText(ctx: Ctx, text: string, maxWidth: number): string[] {
  const words = text.split(/\s+/).filter(Boolean);
  if (!words.length) return [""];
  const lines: string[] = [];
  let current = words[0]!;
  for (let i = 1; i < words.length; i += 1) {
    const candidate = `${current} ${words[i]}`;
    if (ctx.measureText(candidate).width <= maxWidth) {
      current = candidate;
    } else {
      lines.push(current);
      current = words[i]!;
    }
  }
  lines.push(current);
  return lines;
}

/** Packs " · "-separated parts into lines, breaking between parts instead of inside one. */
function packParts(ctx: Ctx, parts: string[], maxWidth: number): string[] {
  const lines: string[] = [];
  let current = "";
  for (const part of parts) {
    const candidate = current ? `${current} · ${part}` : part;
    if (!current || ctx.measureText(candidate).width <= maxWidth) {
      current = candidate;
      continue;
    }
    lines.push(current);
    current = part;
  }
  if (current) lines.push(current);

  const out: string[] = [];
  for (const line of lines) {
    if (ctx.measureText(line).width <= maxWidth) out.push(line);
    else out.push(...wrapText(ctx, line, maxWidth));
  }
  return out;
}

function roundRect(ctx: Ctx, x: number, y: number, w: number, h: number, r: number) {
  const radius = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.lineTo(x + w - radius, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + radius);
  ctx.lineTo(x + w, y + h - radius);
  ctx.quadraticCurveTo(x + w, y + h, x + w - radius, y + h);
  ctx.lineTo(x + radius, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - radius);
  ctx.lineTo(x, y + radius);
  ctx.quadraticCurveTo(x, y, x + radius, y);
  ctx.closePath();
}

function clean(value: string | null | undefined): string {
  return String(value ?? "").trim();
}

function customerStatusLabel(status: string | null | undefined): string {
  if (status === "reserved") return "محجوز";
  if (status === "archived") return "مؤرشف";
  return "نشط";
}

function countLabel(count: number, one: string, two: string, many: string): string {
  if (count === 1) return one;
  if (count === 2) return two;
  return `${count} ${many}`;
}

type PlannedLine = {
  titleLines: string[];
  priceText: string;
  detailLines: string[];
  notesLines: string[];
  archived: boolean;
  height: number;
};

type PlannedField = { label: string; value: string };

type FieldItem = { label: string; value: string; labelWidth: number; valueWidth: number };

type PlannedCard = {
  name: string;
  statusLabel: string;
  isVip: boolean;
  continuation: boolean;
  fieldRows: FieldItem[][];
  notesLines: string[];
  lines: PlannedLine[];
  dueText: string;
  height: number;
};

const PANEL_WIDTH = CONTENT_WIDTH - CARD_PAD * 2;
const PANEL_PAD = 7;
const PANEL_INNER = PANEL_WIDTH - PANEL_PAD * 2;
const FIELD_GAP = 12;
const FIELD_ROW_HEIGHT = 15;

function planLine(ctx: Ctx, row: BackupPdfLineRow): PlannedLine {
  const archived = row.status === "archived";
  const pkg = packageLabel({
    package_name: clean(row.package_name),
    size_gb: Number(row.size_gb ?? 0),
    package_type: clean(row.package_type),
  });
  const prefix = clean(row.label);
  const title = [prefix, pkg].filter(Boolean).join(" · ") + (archived ? " · موقوف" : "");
  const price = Number(row.price ?? 0);

  setFont(ctx, 10.5, "bold");
  const priceText = price > 0 ? money(price) : "";
  const priceWidth = priceText ? ctx.measureText(priceText).width + 10 : 0;
  const titleLines = wrapText(ctx, title, Math.max(80, PANEL_INNER - priceWidth));

  const parts: string[] = [];
  if (clean(row.activation_number)) parts.push(`رقم التفعيل ${clean(row.activation_number)}`);
  if (clean(row.family_number)) parts.push(`رقم العيلة ${clean(row.family_number)}`);
  if (clean(row.line_number)) parts.push(`الخط ${clean(row.line_number)}`);
  if (clean(row.imei)) parts.push(`IMEI ${clean(row.imei)}`);
  const renewalDay = Number(row.renewal_day ?? 0);
  if (renewalDay) parts.push(`يوم التجديد ${renewalDay} · الفاتورة يوم ${invoiceDayFor(renewalDay)}`);
  if (clean(row.activation_date)) parts.push(`مفعل منذ ${formatDate(row.activation_date)}`);

  setFont(ctx, 9.5);
  const detailLines = parts.length ? packParts(ctx, parts, PANEL_INNER) : [];

  const notesText = clean(row.notes);
  const notesLines = notesText ? wrapText(ctx, `ملاحظات: ${notesText}`, PANEL_INNER) : [];

  const height =
    PANEL_PAD * 2 +
    3 +
    Math.max(1, titleLines.length) * 12 +
    (detailLines.length ? 2 + detailLines.length * 11 : 0) +
    (notesLines.length ? 2 + notesLines.length * 11 : 0);

  return { titleLines, priceText, detailLines, notesLines, archived, height };
}

/** Packs the customer's own fields into as few inline rows as possible. */
function planFieldRows(ctx: Ctx, fields: PlannedField[], maxWidth: number): FieldItem[][] {
  const items: FieldItem[] = fields.map((field) => {
    setFont(ctx, 8.5);
    const labelWidth = ctx.measureText(field.label).width;
    setFont(ctx, 10.5);
    const valueWidth = ctx.measureText(field.value).width;
    return { label: field.label, value: field.value, labelWidth, valueWidth };
  });

  const rows: FieldItem[][] = [];
  let current: FieldItem[] = [];
  let width = 0;
  for (const item of items) {
    const need = item.labelWidth + 4 + item.valueWidth + (current.length ? FIELD_GAP : 0);
    if (current.length && width + need > maxWidth) {
      rows.push(current);
      current = [item];
      width = item.labelWidth + 4 + item.valueWidth;
    } else {
      current.push(item);
      width += need;
    }
  }
  if (current.length) rows.push(current);
  return rows;
}

function planCard(
  ctx: Ctx,
  customer: BackupPdfCustomerRow,
  lines: PlannedLine[],
  dueText: string,
  continuation: boolean,
): PlannedCard {
  const fields: PlannedField[] = [];
  if (!continuation) {
    const whatsapp = clean(customer.whatsapp_number);
    const renewal = clean(customer.renewal_number);
    const activated = clean(customer.activated_at);
    const created = clean(customer.created_at);
    if (whatsapp) fields.push({ label: "واتساب", value: whatsapp });
    if (renewal) fields.push({ label: "رقم التجديد", value: renewal });
    if (activated) fields.push({ label: "تاريخ التفعيل", value: formatDate(activated) });
    else if (created) fields.push({ label: "تاريخ الإضافة", value: formatDate(created) });
  }

  const notesText = continuation ? "" : clean(customer.notes);
  setFont(ctx, 9.5);
  const notesLines = notesText ? wrapText(ctx, `ملاحظات: ${notesText}`, PANEL_WIDTH) : [];
  const fieldRows = planFieldRows(ctx, fields, PANEL_WIDTH);

  const fieldsHeight = fieldRows.length ? fieldRows.length * FIELD_ROW_HEIGHT + 2 : 0;
  const notesHeight = notesLines.length ? notesLines.length * 11 + 5 : 0;
  const linesHeight = lines.reduce((total, line) => total + line.height, 0) + Math.max(0, lines.length - 1) * 5;
  const dueHeight = dueText ? 16 : 0;

  const height =
    HEAD_BAND +
    9 +
    fieldsHeight +
    notesHeight +
    (lines.length ? linesHeight + 5 : 0) +
    dueHeight +
    13;

  return {
    name: clean(customer.name) || "بدون اسم",
    statusLabel: customerStatusLabel(customer.status),
    isVip: customer.is_vip === true,
    continuation,
    fieldRows,
    notesLines,
    lines,
    dueText,
    height,
  };
}

function dueTextFor(rows: BackupPdfInvoiceRow[]): string {
  const unpaid = rows.filter((row) => row.status !== "paid");
  if (!unpaid.length) return "";
  const total = unpaid.reduce((sum, row) => sum + Number(row.amount ?? 0), 0);
  return `مستحق: ${countLabel(unpaid.length, "فاتورة واحدة", "فاتورتين", "فواتير")} · ${money(total)}`;
}

/** One card per customer, split into further cards only when it cannot fit a page. */
function planCustomer(
  ctx: Ctx,
  customer: BackupPdfCustomerRow,
  rows: BackupPdfLineRow[],
  dueText: string,
  maxHeight: number,
): PlannedCard[] {
  const planned = rows.map((row) => planLine(ctx, row));
  const whole = planCard(ctx, customer, planned, dueText, false);
  if (whole.height <= maxHeight) return [whole];

  const cards: PlannedCard[] = [];
  let cursor = 0;
  let continuation = false;
  while (cursor < planned.length) {
    let take = 0;
    let card = planCard(ctx, customer, [], continuation ? "" : dueText, continuation);
    // Grow the slice while the card still fits.
    while (cursor + take < planned.length) {
      const next = planCard(
        ctx,
        customer,
        planned.slice(cursor, cursor + take + 1),
        continuation ? "" : dueText,
        continuation,
      );
      if (next.height > maxHeight && take > 0) break;
      card = next;
      take += 1;
    }
    if (take === 0) take = 1; // a single line taller than a page still has to be drawn
    cards.push(card);
    cursor += take;
    continuation = true;
  }
  return cards;
}

function drawPill(ctx: Ctx, text: string, rightX: number, centerY: number, fg: string, bg: string): number {
  setFont(ctx, 8.5, "bold");
  const width = ctx.measureText(text).width + 12;
  const height = 14;
  ctx.fillStyle = bg;
  roundRect(ctx, rightX - width, centerY - height / 2, width, height, height / 2);
  ctx.fill();
  ctx.fillStyle = fg;
  ctx.textAlign = "center";
  ctx.fillText(text, rightX - width / 2, centerY + 3);
  ctx.textAlign = "right";
  return width;
}

function drawCard(ctx: Ctx, card: PlannedCard, top: number): void {
  const left = MARGIN;
  const right = PAGE_WIDTH - MARGIN;
  const bottom = top + card.height;

  ctx.save();
  roundRect(ctx, left, top, CONTENT_WIDTH, card.height, 8);
  ctx.fillStyle = "#ffffff";
  ctx.fill();
  ctx.clip();

  ctx.fillStyle = CARD_HEAD;
  ctx.fillRect(left, top, CONTENT_WIDTH, HEAD_BAND);
  ctx.fillStyle = INK;
  ctx.fillRect(right - 3, top, 3, HEAD_BAND);
  ctx.restore();

  roundRect(ctx, left, top, CONTENT_WIDTH, card.height, 8);
  ctx.strokeStyle = HAIRLINE;
  ctx.lineWidth = 0.9;
  ctx.stroke();

  const headerBaseline = top + 17.5;
  // Badges sit on the left edge of the band; the customer name owns the right.
  setFont(ctx, 8.5, "bold");
  const statusWidth = ctx.measureText(card.statusLabel).width + 12;
  const vipWidth = card.isVip ? ctx.measureText("VIP").width + 12 : 0;
  const badgeGap = 5;
  const badgesLeft = left + CARD_PAD;
  const badgesWidth = statusWidth + (card.isVip ? vipWidth + badgeGap : 0);
  let badgeRight = badgesLeft + badgesWidth;
  const badgeCenter = top + HEAD_BAND / 2;
  if (card.isVip) {
    drawPill(ctx, "VIP", badgeRight, badgeCenter, "#ffffff", VIP);
    badgeRight -= vipWidth + badgeGap;
  }
  drawPill(ctx, card.statusLabel, badgeRight, badgeCenter, "#ffffff", INK_SOFT);

  const nameMax = Math.max(110, right - CARD_PAD - (badgesLeft + badgesWidth) - 10);
  ctx.fillStyle = INK;
  ctx.textAlign = "right";
  const nameText = card.continuation ? `${card.name} (تكملة)` : card.name;
  let nameSize = 12.5;
  setFont(ctx, nameSize, "bold");
  while (nameSize > 10 && ctx.measureText(nameText).width > nameMax) {
    nameSize -= 0.5;
    setFont(ctx, nameSize, "bold");
  }
  ctx.fillText(nameText, right - CARD_PAD, headerBaseline);

  let y = top + HEAD_BAND + 9;

  for (const row of card.fieldRows) {
    let cursorX = right - CARD_PAD;
    const baseline = y + 10.5;
    for (const item of row) {
      setFont(ctx, 8.5);
      ctx.fillStyle = MUTED;
      ctx.textAlign = "right";
      ctx.fillText(item.label, cursorX, baseline);
      cursorX -= item.labelWidth + 4;
      setFont(ctx, 10.5);
      ctx.fillStyle = INK;
      ctx.fillText(item.value, cursorX, baseline);
      cursorX -= item.valueWidth + FIELD_GAP;
    }
    y += FIELD_ROW_HEIGHT;
  }
  if (card.fieldRows.length) y += 2;

  if (card.notesLines.length) {
    setFont(ctx, 9.5);
    ctx.fillStyle = INK_SOFT;
    ctx.textAlign = "right";
    for (const line of card.notesLines) {
      y += 11;
      ctx.fillText(line, right - CARD_PAD, y);
    }
    y += 5;
  }

  if (card.lines.length) {
    y += 5;
    for (const line of card.lines) {
      const panelLeft = left + CARD_PAD;
      const panelRight = right - CARD_PAD;
      ctx.fillStyle = PANEL_BG;
      roundRect(ctx, panelLeft, y, PANEL_WIDTH, line.height, 6);
      ctx.fill();
      ctx.strokeStyle = PANEL_LINE;
      ctx.lineWidth = 0.8;
      ctx.stroke();

      let cursorY = y + PANEL_PAD + 8.5;
      setFont(ctx, 10.5, "bold");
      ctx.fillStyle = line.archived ? FAINT : INK;
      ctx.textAlign = "right";
      for (const titleLine of line.titleLines) {
        ctx.fillText(titleLine, panelRight - PANEL_PAD, cursorY);
        cursorY += 12;
      }
      if (line.priceText) {
        setFont(ctx, 10, "bold");
        ctx.fillStyle = line.archived ? FAINT : INK_SOFT;
        ctx.textAlign = "left";
        ctx.fillText(line.priceText, panelLeft + PANEL_PAD, y + PANEL_PAD + 8.5);
        ctx.textAlign = "right";
      }
      if (line.detailLines.length) {
        cursorY += 2;
        setFont(ctx, 9.5);
        ctx.fillStyle = INK_SOFT;
        ctx.textAlign = "right";
        for (const detail of line.detailLines) {
          ctx.fillText(detail, panelRight - PANEL_PAD, cursorY);
          cursorY += 11;
        }
      }
      if (line.notesLines.length) {
        cursorY += 2;
        setFont(ctx, 9.5);
        ctx.fillStyle = MUTED;
        ctx.textAlign = "right";
        for (const noteLine of line.notesLines) {
          ctx.fillText(noteLine, panelRight - PANEL_PAD, cursorY);
          cursorY += 11;
        }
      }
      y += line.height + 5;
    }
    y -= 5;
  }

  if (card.dueText) {
    setFont(ctx, 10, "bold");
    ctx.fillStyle = DUE;
    ctx.textAlign = "right";
    ctx.fillText(card.dueText, right - CARD_PAD, bottom - 8);
  }
}

function canvasToJpeg(canvas: HTMLCanvasElement): Uint8Array {
  const dataUrl = canvas.toDataURL("image/jpeg", 0.85);
  const comma = dataUrl.indexOf(",");
  if (comma < 0) throw new Error("تعذر تحويل صفحة النسخة الاحتياطية إلى صورة.");
  const binary = atob(dataUrl.slice(comma + 1));
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

type PdfImagePage = { jpeg: Uint8Array; width: number; height: number };

function buildPdf(pages: PdfImagePage[]): Blob {
  const encoder = new TextEncoder();
  const parts: Uint8Array[] = [];
  let length = 0;

  const push = (chunk: string | Uint8Array) => {
    const bytes = typeof chunk === "string" ? encoder.encode(chunk) : chunk;
    parts.push(bytes);
    length += bytes.length;
  };

  const offsets: number[] = [];
  const objectCount = 2 + pages.length * 3;

  push("%PDF-1.4\n");

  const startObject = (id: number) => {
    offsets[id] = length;
    push(`${id} 0 obj\n`);
  };

  startObject(1);
  push("<< /Type /Catalog /Pages 2 0 R >>\nendobj\n");

  const kids = pages.map((_, index) => `${3 + index * 3} 0 R`).join(" ");
  startObject(2);
  push(`<< /Type /Pages /Kids [${kids}] /Count ${pages.length} >>\nendobj\n`);

  pages.forEach((page, index) => {
    const pageId = 3 + index * 3;
    const contentId = pageId + 1;
    const imageId = pageId + 2;

    startObject(pageId);
    push(
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${PAGE_WIDTH.toFixed(2)} ${PAGE_HEIGHT.toFixed(2)}] ` +
        `/Resources << /XObject << /Im0 ${imageId} 0 R >> >> /Contents ${contentId} 0 R >>\nendobj\n`,
    );

    const content = `q\n${PAGE_WIDTH.toFixed(2)} 0 0 ${PAGE_HEIGHT.toFixed(2)} 0 0 cm\n/Im0 Do\nQ\n`;
    startObject(contentId);
    push(`<< /Length ${content.length} >>\nstream\n${content}endstream\nendobj\n`);

    startObject(imageId);
    push(
      `<< /Type /XObject /Subtype /Image /Width ${page.width} /Height ${page.height} ` +
        `/ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${page.jpeg.length} >>\nstream\n`,
    );
    push(page.jpeg);
    push("\nendstream\nendobj\n");
  });

  const xrefOffset = length;
  push(`xref\n0 ${objectCount + 1}\n`);
  push("0000000000 65535 f \n");
  for (let id = 1; id <= objectCount; id += 1) {
    const offset = offsets[id] ?? 0;
    push(`${String(offset).padStart(10, "0")} 00000 n \n`);
  }
  push(`trailer\n<< /Size ${objectCount + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`);

  const out = new Uint8Array(length);
  let cursor = 0;
  for (const part of parts) {
    out.set(part, cursor);
    cursor += part.length;
  }
  return new Blob([out], { type: "application/pdf" });
}

function formatStamp(date: Date): string {
  try {
    return new Intl.DateTimeFormat("ar-EG", {
      dateStyle: "long",
      timeStyle: "short",
      numberingSystem: "latn",
    }).format(date);
  } catch {
    return date.toISOString();
  }
}

function groupByCustomer<T extends { customer_id: string }>(rows: T[]): Map<string, T[]> {
  const grouped = new Map<string, T[]>();
  for (const row of rows) {
    const key = String(row.customer_id ?? "");
    const list = grouped.get(key);
    if (list) list.push(row);
    else grouped.set(key, [row]);
  }
  return grouped;
}

function customerOrder(a: BackupPdfCustomerRow, b: BackupPdfCustomerRow): number {
  const rank = (row: BackupPdfCustomerRow) => (row.status === "archived" ? 1 : 0);
  const diff = rank(a) - rank(b);
  if (diff !== 0) return diff;
  return clean(a.name).localeCompare(clean(b.name), "ar");
}

export async function buildBackupPdf(input: BackupPdfInput): Promise<Blob> {
  const measure = makeContext().ctx;
  const pages: PdfImagePage[] = [];
  let page = makeContext();
  let pageIndex = 0;
  let y = 0;

  const right = PAGE_WIDTH - MARGIN;
  const left = MARGIN;
  const bottomLimit = PAGE_HEIGHT - MARGIN - 26;

  const customers = [...input.customers].sort(customerOrder);
  const linesByCustomer = groupByCustomer(input.lines);
  const invoicesByCustomer = groupByCustomer(input.invoices);
  const totalLines = input.lines.length;
  const totalDue = input.invoices
    .filter((row) => row.status !== "paid")
    .reduce((sum, row) => sum + Number(row.amount ?? 0), 0);

  const drawFooter = () => {
    const { ctx } = page;
    setFont(ctx, 8.5);
    ctx.fillStyle = FAINT;
    ctx.textAlign = "center";
    ctx.fillText(input.footer, PAGE_WIDTH / 2, PAGE_HEIGHT - MARGIN + 10);
    ctx.textAlign = "right";
    ctx.fillText(`صفحة ${pageIndex}`, right, PAGE_HEIGHT - MARGIN + 10);
  };

  const finishPage = () => {
    drawFooter();
    pages.push({
      jpeg: canvasToJpeg(page.canvas),
      width: page.canvas.width,
      height: page.canvas.height,
    });
    // Release the bitmap before the next page is drawn.
    page.canvas.width = 0;
    page.canvas.height = 0;
  };

  const startPage = (first: boolean) => {
    pageIndex = pages.length + 1;
    page = makeContext();
    const { ctx } = page;
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, PAGE_WIDTH, PAGE_HEIGHT);
    ctx.textAlign = "right";

    if (!first) {
      y = MARGIN + 10;
      setFont(ctx, 9);
      ctx.fillStyle = MUTED;
      ctx.fillText(`${input.businessName} — ${input.title}`, right, y);
      y += 10;
      ctx.strokeStyle = HAIRLINE;
      ctx.lineWidth = 0.8;
      ctx.beginPath();
      ctx.moveTo(left, y);
      ctx.lineTo(right, y);
      ctx.stroke();
      y += 18;
      return;
    }

    y = MARGIN + 18;
    setFont(ctx, 19, "bold");
    ctx.fillStyle = INK;
    ctx.fillText(input.businessName, right, y);
    y += 17;
    setFont(ctx, 10.5);
    ctx.fillStyle = INK_SOFT;
    ctx.fillText(input.title, right, y);
    y += 15;
    setFont(ctx, 9.5);
    ctx.fillStyle = MUTED;
    ctx.fillText(`تاريخ الإنشاء: ${formatStamp(input.generatedAt)}`, right, y);

    const contact: string[] = [];
    if (clean(input.businessPhone)) contact.push(`رقم التواصل ${clean(input.businessPhone)}`);
    if (clean(input.paymentNumbers)) contact.push(`أرقام الدفع ${clean(input.paymentNumbers)}`);
    if (contact.length) {
      y += 13;
      setFont(ctx, 9.5);
      ctx.fillStyle = MUTED;
      ctx.fillText(contact.join(" · "), right, y);
    }

    y += 15;
    setFont(ctx, 9.5, "bold");
    ctx.fillStyle = INK_SOFT;
    const summary = [
      `العملاء ${customers.length}`,
      `الخطوط ${totalLines}`,
      `الباقات ${input.packages.length}`,
      `خطوط العيلة ${input.familyLines.length}`,
    ];
    if (totalDue > 0) summary.push(`مستحق ${money(totalDue)}`);
    ctx.fillText(summary.join("  ·  "), right, y);

    y += 12;
    ctx.strokeStyle = "#cbd5e1";
    ctx.lineWidth = 1.1;
    ctx.beginPath();
    ctx.moveTo(left, y);
    ctx.lineTo(right, y);
    ctx.stroke();
    y += 16;
  };

  const newPageIfNeeded = (needed: number) => {
    if (y + needed > bottomLimit) {
      finishPage();
      startPage(false);
    }
  };

  startPage(true);

  const maxCardHeight = bottomLimit - (MARGIN + 46);

  if (!customers.length) {
    const { ctx } = page;
    setFont(ctx, 10.5);
    ctx.fillStyle = MUTED;
    ctx.fillText("لا يوجد عملاء مسجلين في هذا النشاط.", right, y + 12);
    y += 28;
  }

  for (const customer of customers) {
    const cards = planCustomer(
      measure,
      customer,
      linesByCustomer.get(String(customer.id)) ?? [],
      dueTextFor(invoicesByCustomer.get(String(customer.id)) ?? []),
      maxCardHeight,
    );
    for (const card of cards) {
      newPageIfNeeded(card.height);
      drawCard(page.ctx, card, y);
      y += card.height + CARD_GAP;
    }
  }

  const drawReferenceSection = (title: string, items: string[]) => {
    if (!items.length) return;
    // Keep the section title with its first row instead of stranding it at the page foot.
    setFont(page.ctx, 9.5);
    const firstLines = wrapText(page.ctx, items[0]!, CONTENT_WIDTH - 14);
    newPageIfNeeded(34 + firstLines.length * 12 + 8);
    const { ctx } = page;
    ctx.fillStyle = CARD_HEAD;
    roundRect(ctx, left, y, CONTENT_WIDTH, 22, 6);
    ctx.fill();
    setFont(ctx, 11.5, "bold");
    ctx.fillStyle = INK;
    ctx.textAlign = "right";
    ctx.fillText(title, right - 8, y + 15);
    setFont(ctx, 9);
    ctx.fillStyle = MUTED;
    ctx.textAlign = "left";
    ctx.fillText(`${items.length}`, left + 8, y + 15);
    ctx.textAlign = "right";
    y += 30;

    for (const item of items) {
      setFont(ctx, 9.5);
      const wrapped = wrapText(ctx, item, CONTENT_WIDTH - 14);
      const height = wrapped.length * 12 + 6;
      newPageIfNeeded(height);
      const boxCtx = page.ctx;
      boxCtx.fillStyle = "#475569";
      boxCtx.fillRect(right - 4, y - 7, 2.5, 8);
      setFont(boxCtx, 9.5);
      boxCtx.fillStyle = INK_SOFT;
      boxCtx.textAlign = "right";
      let cursorY = y;
      for (const line of wrapped) {
        boxCtx.fillText(line, right - 10, cursorY);
        cursorY += 12;
      }
      y = cursorY + 6;
    }
    y += 8;
  };

  const packageItems = input.packages.map((row) => {
    const parts: string[] = [
      packageLabel({
        name: clean(row.name),
        size_gb: Number(row.size_gb ?? 0),
        type: clean(row.type),
      }),
    ];
    parts.push(money(Number(row.price ?? 0)));
    if (row.is_active === false) parts.push("غير نشطة");
    if (clean(row.notes)) parts.push(clean(row.notes));
    return parts.join(" · ");
  });

  const familyItems = input.familyLines.map((row) => {
    const parts: string[] = [];
    if (clean(row.group_number)) parts.push(clean(row.group_number));
    if (clean(row.name)) parts.push(clean(row.name));
    if (clean(row.kind)) parts.push(clean(row.kind));
    if (clean(row.my_etisalat_number)) parts.push(`خطي ${clean(row.my_etisalat_number)}`);
    if (clean(row.expiry_date)) parts.push(`ينتهي ${formatDate(row.expiry_date)}`);
    if (clean(row.notes)) parts.push(clean(row.notes));
    return parts.join(" · ");
  });

  drawReferenceSection("الباقات والأسعار", packageItems);
  drawReferenceSection("خطوط العائلة", familyItems);

  finishPage();
  return buildPdf(pages);
}

export function backupFileName(at: Date): string {
  const stamp = at.toISOString().slice(0, 19).replace(/[:T]/g, "-");
  return `net-lite-backup-${stamp}.pdf`;
}
