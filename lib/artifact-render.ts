import type { ArtifactKind } from "../contract";

type JsonRecord = Record<string, unknown>;

const STYLE = `
:root { color-scheme: light dark; --fg:#1f2328; --muted:#656d76; --border:#d0d7de; --bg:#ffffff; --card:#f6f8fa; --accent:#0969da; }
@media (prefers-color-scheme: dark) { :root { --fg:#e6edf3; --muted:#8b949e; --border:#30363d; --bg:#0d1117; --card:#161b22; --accent:#4493f8; } }
* { box-sizing: border-box; }
body { margin:0; padding:32px; font-family: ui-sans-serif, system-ui, -apple-system, "Segoe UI", sans-serif; color:var(--fg); background:var(--bg); line-height:1.55; }
main { max-width: 1000px; margin: 0 auto; }
h1,h2,h3,h4,h5,h6 { line-height:1.25; margin:1.2em 0 .5em; }
h1 { font-size: 2rem; margin-top:0; }
h2 { font-size: 1.45rem; border-bottom:1px solid var(--border); padding-bottom:.25em; }
a { color: var(--accent); }
pre { background:var(--card); border:1px solid var(--border); border-radius:8px; padding:14px; overflow:auto; }
code { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size:.92em; }
blockquote { margin:1em 0; padding:.2em 1em; border-left:4px solid var(--border); color:var(--muted); }
table { border-collapse:collapse; width:100%; margin:1em 0; font-size:.94rem; }
th,td { border:1px solid var(--border); padding:6px 10px; text-align:left; vertical-align:top; }
th { background:var(--card); }
.card { border:1px solid var(--border); border-radius:12px; background:var(--card); padding:16px; margin:12px 0; }
.slide { border:1px solid var(--border); border-radius:16px; padding:28px; margin:20px 0; min-height:220px; background:var(--bg); }
.slide-layout-title, .slide-layout-section { text-align:center; }
.big { font-size:2.4rem; font-weight:700; margin:.2em 0; }
.grid { display:grid; grid-template-columns: repeat(auto-fit, minmax(220px, 1fr)); gap:12px; }
.metric { border:1px solid var(--border); border-radius:12px; padding:16px; background:var(--card); }
.metric strong { display:block; font-size:1.8rem; margin-top:4px; }
.muted { color:var(--muted); }
nav.artifacts { display:flex; gap:12px; flex-wrap:wrap; margin-bottom:16px; }
.pill { display:inline-block; padding:2px 9px; border-radius:999px; background:var(--card); border:1px solid var(--border); font-size:.8rem; }
.bar-row { display:flex; align-items:center; gap:8px; margin:5px 0; }
.bar-label { width:120px; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; font-size:.85rem; }
.bar-track { flex:1; height:14px; background:var(--card); border-radius:999px; overflow:hidden; }
.bar-fill { height:100%; background:var(--accent); border-radius:999px; }
.pie-list { display:flex; gap:10px; flex-wrap:wrap; }
.swatch { display:inline-block; width:10px; height:10px; border-radius:50%; margin-right:5px; }
`;

export function escapeHtml(value: unknown): string {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

function safeUrl(value: string): string | null {
  try {
    const url = new URL(value);
    return url.protocol === "http:" || url.protocol === "https:" || url.protocol === "mailto:" ? url.toString() : null;
  } catch {
    return null;
  }
}

function inlineMarkdown(text: string): string {
  const codeSpans: string[] = [];
  let html = escapeHtml(text).replace(/`([^`]+)`/g, (_match, code: string) => {
    const index = codeSpans.push(`<code>${code}</code>`) - 1;
    return `\u0000CODE${index}\u0000`;
  });
  html = html.replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>");
  html = html.replace(/(^|[^*])\*([^*]+)\*/g, "$1<em>$2</em>");
  html = html.replace(/\[([^\]]+)\]\((https?:\/\/[^)\s]+|mailto:[^)\s]+)\)/g, (_match, label: string, href: string) => {
    const url = safeUrl(href.replaceAll("&amp;", "&"));
    return url ? `<a href="${escapeHtml(url)}" rel="noreferrer noopener">${label}</a>` : label;
  });
  html = html.replace(/\u0000CODE(\d+)\u0000/g, (_match, index: string) => codeSpans[Number(index)] ?? "");
  return html;
}

export function markdownToHtml(markdown: string): string {
  const lines = String(markdown ?? "").replace(/\r\n?/g, "\n").split("\n");
  const out: string[] = [];
  let paragraph: string[] = [];
  let list: { type: "ul" | "ol"; items: string[] } | null = null;
  let inCode = false;
  let code: string[] = [];

  const flushParagraph = () => {
    if (paragraph.length === 0) return;
    out.push(`<p>${inlineMarkdown(paragraph.join("\n")).replaceAll("\n", "<br>")}</p>`);
    paragraph = [];
  };
  const flushList = () => {
    if (!list) return;
    out.push(`<${list.type}>${list.items.map((item) => `<li>${inlineMarkdown(item)}</li>`).join("")}</${list.type}>`);
    list = null;
  };

  for (const line of lines) {
    if (inCode) {
      if (/^\s*```/.test(line)) {
        out.push(`<pre><code>${escapeHtml(code.join("\n"))}</code></pre>`);
        code = [];
        inCode = false;
      } else {
        code.push(line);
      }
      continue;
    }
    if (/^\s*```/.test(line)) {
      flushParagraph();
      flushList();
      inCode = true;
      continue;
    }
    const heading = /^(#{1,6})\s+(.*)$/.exec(line);
    if (heading) {
      flushParagraph();
      flushList();
      const level = heading[1].length;
      out.push(`<h${level}>${inlineMarkdown(heading[2])}</h${level}>`);
      continue;
    }
    if (/^\s*([-*_])\1\1+\s*$/.test(line)) {
      flushParagraph();
      flushList();
      out.push("<hr>");
      continue;
    }
    const unordered = /^\s*[-*+]\s+(.*)$/.exec(line);
    const ordered = /^\s*\d+[.)]\s+(.*)$/.exec(line);
    if (unordered || ordered) {
      flushParagraph();
      const type = unordered ? "ul" : "ol";
      if (!list || list.type !== type) {
        flushList();
        list = { type, items: [] };
      }
      list.items.push((unordered ?? ordered)![1]);
      continue;
    }
    if (/^\s*>\s?/.test(line)) {
      flushParagraph();
      flushList();
      const quote: string[] = [];
      let index = lines.indexOf(line);
      while (index < lines.length && /^\s*>\s?/.test(lines[index])) {
        quote.push(lines[index].replace(/^\s*>\s?/, ""));
        index += 1;
      }
      out.push(`<blockquote>${markdownToHtml(quote.join("\n"))}</blockquote>`);
      break;
    }
    if (line.trim() === "") {
      flushParagraph();
      flushList();
      continue;
    }
    paragraph.push(line);
  }
  if (inCode) out.push(`<pre><code>${escapeHtml(code.join("\n"))}</code></pre>`);
  flushParagraph();
  flushList();
  return out.join("\n");
}

function asRecord(value: unknown): JsonRecord {
  return value !== null && typeof value === "object" && !Array.isArray(value) ? (value as JsonRecord) : {};
}

function asArray(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

function asString(value: unknown): string {
  return typeof value === "string" ? value : value == null ? "" : String(value);
}

function renderTable(block: JsonRecord): string {
  const columns = asArray(block.columns);
  const rows = asArray(block.rows);
  const headers = columns.length > 0
    ? columns.map((column) => {
        if (typeof column === "string") return `<th>${escapeHtml(column)}</th>`;
        const c = asRecord(column);
        return `<th>${escapeHtml(c.label ?? c.key ?? "")}</th>`;
      })
    : asArray(rows[0]).map((_cell, index) => `<th>${index + 1}</th>`);
  const body = rows.map((row) => {
    if (Array.isArray(row)) return `<tr>${row.map((cell) => `<td>${escapeHtml(cell)}</td>`).join("")}</tr>`;
    const record = asRecord(row);
    if (columns.length > 0) {
      return `<tr>${columns.map((column) => {
        const key = typeof column === "string" ? column : asString(asRecord(column).key);
        const cell = record[key];
        return `<td>${escapeHtml(cell !== null && typeof cell === "object" && "value" in asRecord(cell) ? asRecord(cell).value : cell)}</td>`;
      }).join("")}</tr>`;
    }
    return `<tr>${Object.values(record).map((cell) => `<td>${escapeHtml(cell)}</td>`).join("")}</tr>`;
  }).join("");
  return `<table><thead><tr>${headers.join("")}</tr></thead><tbody>${body}</tbody></table>`;
}

function renderSlidesBlock(block: JsonRecord): string {
  const type = asString(block.type);
  const text = asString(block.text ?? block.content ?? block.value);
  switch (type) {
    case "title":
      return `<h1>${escapeHtml(text)}</h1>`;
    case "text":
      return `<p>${escapeHtml(text)}</p>`;
    case "bullets": {
      const items = asArray(block.items ?? block.bullets).map((item) => {
        const value = typeof item === "object" && item !== null ? asRecord(item).text ?? asRecord(item).title : item;
        return `<li>${escapeHtml(value)}</li>`;
      });
      return `<ul>${items.join("")}</ul>`;
    }
    case "quote":
      return `<blockquote>${escapeHtml(text)}</blockquote>`;
    case "metric":
      return `<div class="metric"><span class="muted">${escapeHtml(block.label ?? "")}</span><strong>${escapeHtml(block.value ?? text)}</strong></div>`;
    case "callout":
      return `<div class="card">${escapeHtml(text)}</div>`;
    case "table":
      return renderTable(block);
    case "image": {
      const src = asString(block.src ?? block.url);
      const safe = /^https?:\/\//.test(src) || /^data:image\//.test(src) ? src : null;
      return safe ? `<img src="${escapeHtml(safe)}" alt="${escapeHtml(block.alt ?? "")}" style="max-width:100%;border-radius:8px">` : "";
    }
    case "html":
      return `<pre>${escapeHtml(text)}</pre>`;
    default:
      return `<pre>${escapeHtml(JSON.stringify(block, null, 2))}</pre>`;
  }
}

function renderSlides(content: JsonRecord): string {
  const slides = asArray(content.slides);
  return slides.map((slide, index) => {
    const record = asRecord(slide);
    const layout = asString(record.layout) || "blank";
    const blocks = asArray(record.blocks).map((block) => renderSlidesBlock(asRecord(block))).join("\n");
    const notes = typeof record.notes === "string" && record.notes.trim()
      ? `<p class="muted"><small>Notes: ${escapeHtml(record.notes)}</small></p>`
      : "";
    return `<section class="slide slide-layout-${escapeHtml(layout)}"><div class="muted"><small>Slide ${index + 1}</small></div>${blocks}${notes}</section>`;
  }).join("\n");
}

function renderWidget(widget: JsonRecord, datasets: Record<string, JsonRecord>): string {
  const type = asString(widget.type) || "text";
  const title = asString(widget.title);
  const datasetName = asString(widget.dataset);
  const dataset = datasets[datasetName] ?? {};
  const columns = asArray(dataset.columns).map(asRecord);
  const rows = asArray(dataset.rows);
  const colIndex = (key: unknown) => {
    const name = asString(key);
    const index = columns.findIndex((column) => asString(column.key) === name);
    return index >= 0 ? index : 0;
  };
  const rowValue = (row: unknown, key: unknown) => {
    if (Array.isArray(row)) return row[colIndex(key)];
    return asRecord(row)[asString(key)];
  };
  const heading = title ? `<h3>${escapeHtml(title)}</h3>` : "";
  if (type === "metric") {
    const value = rows[0] !== undefined ? rowValue(rows[0], widget.value ?? "value") : "—";
    return `<div class="metric">${heading || '<span class="muted">Metric</span>'}<strong>${escapeHtml(value)}</strong></div>`;
  }
  if (type === "table") {
    const block = { columns, rows };
    return `${heading}${renderTable(block)}`;
  }
  if (type === "text") {
    return `<div class="card">${heading}<p>${escapeHtml(widget.text ?? widget.body ?? "")}</p></div>`;
  }
  if (type === "progress") {
    const x = rowValue(rows[0] ?? [], widget.x ?? "x");
    const value = Number(rowValue(rows[0] ?? [], widget.value ?? "value") ?? 0);
    const target = Number(rowValue(rows[0] ?? [], widget.target ?? "target") ?? 0) || 1;
    const pct = Math.max(0, Math.min(100, Math.round((value / target) * 100)));
    return `<div class="card">${heading}<div class="bar-row"><span class="bar-label">${escapeHtml(x)}</span><div class="bar-track"><div class="bar-fill" style="width:${pct}%"></div></div><span>${pct}%</span></div></div>`;
  }
  if (type === "bar" || type === "line" || type === "area" || type === "pie") {
    const ys = asArray(widget.y);
    const keys = ys.length > 0 ? ys.map(asString) : [asString(widget.y ?? "y")];
    const series = keys.map((key) => rows.map((row) => Number(rowValue(row, key) ?? 0)));
    const labels = rows.map((row) => asString(rowValue(row, widget.x ?? "x")));
    if (type === "pie") {
      const values = series[0] ?? [];
      const total = values.reduce((sum, value) => sum + Math.max(0, value), 0) || 1;
      return `<div class="card">${heading}<div class="pie-list">${labels.map((label, index) => {
        const pct = Math.round((Math.max(0, values[index] ?? 0) / total) * 100);
        return `<span class="pill"><span class="swatch" style="background:hsl(${(index * 57) % 360} 65% 50%)"></span>${escapeHtml(label)}: ${pct}%</span>`;
      }).join("")}</div></div>`;
    }
    const max = Math.max(1, ...series.flat().map((value) => Math.abs(value)));
    return `<div class="card">${heading}${labels.map((label, rowIndex) => {
      const bars = series.map((values, seriesIndex) => {
        const width = Math.round((Math.max(0, values[rowIndex] ?? 0) / max) * 100);
        return `<div class="bar-row"><span class="bar-label">${seriesIndex === 0 ? escapeHtml(label) : ""}</span><div class="bar-track"><div class="bar-fill" style="width:${width}%"></div></div><span>${escapeHtml(values[rowIndex] ?? 0)}</span></div>`;
      }).join("");
      return bars;
    }).join("")}</div>`;
  }
  return `<div class="card">${heading}<pre>${escapeHtml(JSON.stringify(widget, null, 2))}</pre></div>`;
}

function renderDashboard(content: JsonRecord): string {
  const datasets: Record<string, JsonRecord> = {};
  for (const [name, value] of Object.entries(asRecord(content.datasets))) datasets[name] = asRecord(value);
  const widgets = asArray(content.widgets);
  const cards = widgets.map((widget) => renderWidget(asRecord(widget), datasets));
  const tables = Object.entries(datasets).map(([name, dataset]) =>
    `<h2>${escapeHtml(name)}</h2>${renderTable({ columns: dataset.columns, rows: dataset.rows })}`,
  );
  return `<div class="grid">${cards.join("\n")}</div>${tables.join("\n")}`;
}

function renderSheet(content: JsonRecord): string {
  return asArray(content.sheets).map((sheet) => {
    const record = asRecord(sheet);
    return `<h2>${escapeHtml(record.name ?? "Sheet")}</h2>${renderTable({ columns: record.columns, rows: record.rows })}`;
  }).join("\n");
}

function renderDiagram(content: JsonRecord): string {
  const format = asString(content.format) || "mermaid";
  const source = asString(content.source);
  if (format === "svg") return `<div class="card">${source}</div>`;
  return `<p class="muted">Mermaid diagram source</p><pre><code>${escapeHtml(source)}</code></pre>`;
}

function inlinePageAssets(files: Record<string, string>, entry: string): string {
  let html = files[entry] ?? "";
  html = html.replace(/<link\b[^>]*href=["']([^"']+)["'][^>]*>/gi, (match, href: string) => {
    if (/^(https?:|data:|\/\/)/.test(href)) return match;
    const key = href.replace(/^\.\//, "");
    if (key in files) return `<style>${files[key].replaceAll("</style", "<\\/style")}</style>`;
    return match;
  });
  html = html.replace(/<script\b([^>]*)\bsrc=["']([^"']+)["']([^>]*)>\s*<\/script>/gi, (match, _before: string, src: string, _after: string) => {
    if (/^(https?:|data:|\/\/)/.test(src)) return match;
    const key = src.replace(/^\.\//, "");
    if (key in files) return `<script>${files[key].replaceAll("</script", "<\\/script")}</script>`;
    return match;
  });
  return html;
}

function renderPage(content: JsonRecord): string {
  const filesRecord = asRecord(content.files);
  const files: Record<string, string> = {};
  for (const [path, value] of Object.entries(filesRecord)) files[path] = asString(value);
  const entry = asString(content.entry) || Object.keys(files)[0] || "";
  if (!entry || !(entry in files)) return `<pre>${escapeHtml(JSON.stringify(files, null, 2))}</pre>`;
  return inlinePageAssets(files, entry);
}

function renderBody(kind: ArtifactKind, content: JsonRecord): string {
  switch (kind) {
    case "document":
      return markdownToHtml(asString(content.markdown));
    case "slides":
      return renderSlides(content);
    case "dashboard":
      return renderDashboard(content);
    case "sheet":
      return renderSheet(content);
    case "diagram":
      return renderDiagram(content);
    case "page":
      return renderPage(content);
  }
}

export function renderArtifactHtml(kind: ArtifactKind, title: string, content: JsonRecord): string {
  const body = kind === "page" ? renderPage(content) : `<article><h1>${escapeHtml(title)}</h1>${renderBody(kind, content)}</article>`;
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(title)}</title>
<style>${STYLE}</style>
</head>
<body><main>${body}</main></body>
</html>`;
}

function fileBase(title: string): string {
  const cleaned = title.trim().replace(/[^a-zA-Z0-9._-]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 80);
  return cleaned || "artifact";
}

function csvCell(value: unknown): string {
  if (value !== null && typeof value === "object" && "value" in asRecord(value)) value = asRecord(value).value;
  const text = value == null ? "" : typeof value === "string" ? value : typeof value === "object" ? JSON.stringify(value) : String(value);
  return /[",\r\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
}

function sheetCsv(content: JsonRecord): string {
  const sheet = asRecord(asArray(content.sheets)[0]);
  const columns = asArray(sheet.columns);
  const rows = asArray(sheet.rows);
  const headers = columns.length > 0
    ? columns.map((column) => (typeof column === "string" ? column : asString(asRecord(column).key ?? asRecord(column).label)))
    : asArray(rows[0]).map((_cell, index) => `column_${index + 1}`);
  const lines = [headers.map(csvCell).join(",")];
  for (const row of rows) {
    if (Array.isArray(row)) {
      lines.push(row.map(csvCell).join(","));
    } else {
      const record = asRecord(row);
      lines.push(columns.map((column) => csvCell(record[typeof column === "string" ? column : asString(asRecord(column).key)])).join(","));
    }
  }
  return `${lines.join("\r\n")}\r\n`;
}

export interface ExportedArtifactFile {
  name: string;
  mimeType: string;
  body: string;
}

const SUPPORTED_EXPORTS: Record<ArtifactKind, string[]> = {
  document: ["markdown", "html"],
  slides: ["html"],
  dashboard: ["html"],
  sheet: ["csv", "html"],
  diagram: ["svg", "html"],
  page: ["html"],
};

export function supportedArtifactExports(kind: ArtifactKind): string[] {
  return SUPPORTED_EXPORTS[kind];
}

export function exportArtifactFile(
  kind: ArtifactKind,
  title: string,
  content: JsonRecord,
  format: string,
): ExportedArtifactFile {
  const base = fileBase(title);
  const html = () => ({
    name: `${base}.html`,
    mimeType: "text/html; charset=utf-8",
    body: renderArtifactHtml(kind, title, content),
  });
  if (format === "html") return html();
  if (kind === "document" && format === "markdown") {
    return { name: `${base}.md`, mimeType: "text/markdown; charset=utf-8", body: asString(content.markdown) };
  }
  if (kind === "sheet" && format === "csv") {
    return { name: `${base}.csv`, mimeType: "text/csv; charset=utf-8", body: sheetCsv(content) };
  }
  if (kind === "diagram" && format === "svg") {
    if (asString(content.format) !== "svg") {
      throw new Error("This diagram is Mermaid source, not SVG. Export it as html instead.");
    }
    return { name: `${base}.svg`, mimeType: "image/svg+xml; charset=utf-8", body: asString(content.source) };
  }
  const supported = SUPPORTED_EXPORTS[kind].join(", ");
  throw new Error(`Export format "${format}" is not available for ${kind} artifacts here. Supported formats: ${supported}.`);
}
