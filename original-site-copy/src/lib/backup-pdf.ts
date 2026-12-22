/**
 * Builds the merchant backup PDF entirely in the browser.
 *
 * No dependency and no network: the content is drawn on a canvas (so Arabic
 * shaping and the device fonts are used), each page is encoded as JPEG and the
 * pages are wrapped in a minimal PDF 1.4 file. The result is a real .pdf Blob
 * the browser can save; nothing is uploaded anywhere.
 */

export type BackupPdfField = { label: string; value: string };

export type BackupPdfSection = {
  title: string;
  /** Each record is a list of label/value pairs; empty values are dropped. */
  rows: BackupPdfField[][];
};

export type BackupPdfInput = {
  title: string;
  businessName: string;
  generatedAt: Date;
  sections: BackupPdfSection[];
  footer: string;
};

const PAGE_WIDTH = 595.28; // A4 portrait in points
const PAGE_HEIGHT = 841.89;
const MARGIN = 36;
const RENDER_SCALE = 2; // ~144 dpi
const FONT_STACK = '"Segoe UI", Tahoma, "Noto Naskh Arabic", Arial, sans-serif';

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

function canvasToJpeg(canvas: HTMLCanvasElement): Uint8Array {
  const dataUrl = canvas.toDataURL("image/jpeg", 0.82);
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

export async function buildBackupPdf(input: BackupPdfInput): Promise<Blob> {
  const contentWidth = PAGE_WIDTH - MARGIN * 2;
  const labelWidth = contentWidth * 0.3;
  const innerRight = PAGE_WIDTH - MARGIN - 8;
  const innerLeft = MARGIN + 8;
  const valueRight = innerRight - labelWidth - 10;
  const valueWidth = Math.max(60, valueRight - innerLeft);
  const bottomLimit = PAGE_HEIGHT - MARGIN - 18;

  const pages: PdfImagePage[] = [];
  let page = makeContext();
  let y = 0;
  let pageIndex = 0;

  const drawFooter = () => {
    const { ctx } = page;
    setFont(ctx, 8.5);
    ctx.fillStyle = "#94a3b8";
    ctx.textAlign = "center";
    ctx.fillText(input.footer, PAGE_WIDTH / 2, PAGE_HEIGHT - MARGIN + 6);
    ctx.textAlign = "right";
    setFont(ctx, 8.5);
    ctx.fillText(`صفحة ${pageIndex + 1}`, MARGIN, PAGE_HEIGHT - MARGIN + 6);
    ctx.textAlign = "right";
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

  const startPage = (withHeader: boolean) => {
    pageIndex = pages.length + 1;
    page = makeContext();
    const { ctx } = page;
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, PAGE_WIDTH, PAGE_HEIGHT);
    ctx.textAlign = "right";

    if (!withHeader) {
      y = MARGIN + 16;
      setFont(ctx, 9);
      ctx.fillStyle = "#64748b";
      ctx.fillText(`${input.title} — ${input.businessName}`, PAGE_WIDTH - MARGIN, y);
      y += 12;
      ctx.strokeStyle = "#e2e8f0";
      ctx.lineWidth = 0.8;
      ctx.beginPath();
      ctx.moveTo(MARGIN, y);
      ctx.lineTo(PAGE_WIDTH - MARGIN, y);
      ctx.stroke();
      y += 18;
      return;
    }

    y = MARGIN + 22;
    setFont(ctx, 19, "bold");
    ctx.fillStyle = "#0f172a";
    ctx.fillText(input.title, PAGE_WIDTH - MARGIN, y);
    y += 22;
    setFont(ctx, 12);
    ctx.fillStyle = "#334155";
    ctx.fillText(input.businessName, PAGE_WIDTH - MARGIN, y);
    y += 16;
    setFont(ctx, 9.5);
    ctx.fillStyle = "#64748b";
    ctx.fillText(`تاريخ الإنشاء: ${formatStamp(input.generatedAt)}`, PAGE_WIDTH - MARGIN, y);
    y += 12;
    ctx.strokeStyle = "#cbd5e1";
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.moveTo(MARGIN, y);
    ctx.lineTo(PAGE_WIDTH - MARGIN, y);
    ctx.stroke();
    y += 20;
  };

  const ensureSpace = (needed: number) => {
    if (y + needed > bottomLimit) {
      finishPage();
      startPage(false);
    }
  };

  startPage(true);

  for (const section of input.sections) {
    ensureSpace(40);
    const { ctx } = page;
    ctx.fillStyle = "#eef2f7";
    ctx.fillRect(MARGIN, y - 13, contentWidth, 22);
    setFont(ctx, 12.5, "bold");
    ctx.fillStyle = "#0f172a";
    ctx.textAlign = "right";
    ctx.fillText(section.title, PAGE_WIDTH - MARGIN - 8, y + 2);
    setFont(ctx, 9.5);
    ctx.fillStyle = "#475569";
    ctx.textAlign = "left";
    ctx.fillText(`${section.rows.length}`, MARGIN + 8, y + 2);
    ctx.textAlign = "right";
    y += 30;

    if (!section.rows.length) {
      setFont(ctx, 10);
      ctx.fillStyle = "#64748b";
      ctx.fillText("لا توجد بيانات في هذا القسم.", PAGE_WIDTH - MARGIN, y);
      y += 18;
      continue;
    }

    for (const record of section.rows) {
      const fields = record.filter((field) => field.value.trim().length > 0);
      if (!fields.length) continue;

      // Measure the record so it is never split across pages.
      const prepared = fields.map((field) => {
        setFont(ctx, 9.5);
        const valueLines = wrapText(ctx, field.value, valueWidth);
        return { label: field.label, lines: valueLines };
      });
      const lineHeight = 13;
      const height =
        prepared.reduce((total, item) => total + Math.max(1, item.lines.length) * lineHeight, 0) + 10;

      ensureSpace(height + 6);

      const boxTop = y;
      const { ctx: boxCtx } = page;
      boxCtx.strokeStyle = "#dbe2ea";
      boxCtx.lineWidth = 0.8;
      boxCtx.strokeRect(MARGIN, boxTop - 8, contentWidth, height);
      y = boxTop + 6;

      for (const item of prepared) {
        setFont(boxCtx, 9.5);
        boxCtx.fillStyle = "#475569";
        boxCtx.textAlign = "right";
        boxCtx.fillText(item.label, innerRight, y);

        setFont(boxCtx, 10);
        boxCtx.fillStyle = "#172033";
        boxCtx.textAlign = "right";
        let lineY = y;
        for (const line of item.lines) {
          boxCtx.fillText(line, valueRight, lineY);
          lineY += lineHeight;
        }
        y += Math.max(1, item.lines.length) * lineHeight;
      }
      y += 8;
    }
  }

  finishPage();
  return buildPdf(pages);
}

export function backupFileName(at: Date): string {
  const stamp = at.toISOString().slice(0, 19).replace(/[:T]/g, "-");
  return `net-lite-backup-${stamp}.pdf`;
}
