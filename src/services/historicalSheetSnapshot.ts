import ExcelJS from 'exceljs';
import { HistoricalSheetSnapshot } from '../types';

interface SerializedRichRun {
  t: string;
  c?: string;
  b?: 1;
  i?: 1;
  s?: number;
  n?: string;
}

interface SerializedCell {
  v?: string | number | boolean | null;
  f?: string;
  rt?: SerializedRichRun[];
  bg?: string;
  fc?: string;
  b?: 1;
  i?: 1;
  sz?: number;
  fn?: string;
  al?: 'left' | 'center' | 'right' | 'justify';
  va?: 'top' | 'middle' | 'bottom';
  wr?: 1;
  nf?: string;
  bt?: string;
  bb?: string;
  bl?: string;
  br?: string;
  btc?: string;
  bbc?: string;
  blc?: string;
  brc?: string;
}

interface SerializedSheetPayload {
  name: string;
  rowCount: number;
  colCount: number;
  merges: string[];
  colWidths: Record<string, number>;
  rowHeights: Record<string, number>;
  views?: Array<{ state: 'frozen'; xSplit?: number; ySplit?: number }>;
  cells: Record<string, SerializedCell>;
}

const MAX_SNAPSHOT_ROWS = 120;
const MAX_SNAPSHOT_COLS = 130;
const MAX_JSON_BYTES = 850000;

function extractArgb(color?: Partial<ExcelJS.Color>): string | undefined {
  if (!color) return undefined;
  if (typeof color.argb === 'string' && color.argb.length >= 6) {
    const clean = color.argb.toUpperCase();
    return clean.length === 6 ? `FF${clean}` : clean;
  }
  return undefined;
}

function hasAnyBorder(border?: Partial<ExcelJS.Borders>): boolean {
  if (!border) return false;
  return Boolean(border.top?.style || border.bottom?.style || border.left?.style || border.right?.style);
}

function normalizeFormulaString(formula: string): string {
  const trimmed = formula.trim();
  return trimmed.startsWith('=') ? trimmed.slice(1).trim() : trimmed;
}

function extractFormulaResult(res: unknown): string | number | boolean | null {
  if (res === null || res === undefined) return null;
  if (res instanceof Date) return res.toISOString().slice(0, 10);
  if (typeof res === 'string' || typeof res === 'number' || typeof res === 'boolean') return res;
  return null;
}

function serializeCell(cell: ExcelJS.Cell): SerializedCell | null {
  const raw = cell.value;
  const out: SerializedCell = {};
  let hasContent = false;

  // Handle BOTH regular formulas AND Excel shared formulas (dragged rows like SUM, TOTAL, RANK)
  const isFormulaCell =
    cell.type === ExcelJS.ValueType.Formula ||
    (typeof raw === 'object' &&
      raw !== null &&
      ('formula' in raw || 'sharedFormula' in raw));

  if (isFormulaCell) {
    let formulaStr = '';
    try {
      if (typeof cell.formula === 'string' && cell.formula.trim()) {
        formulaStr = normalizeFormulaString(cell.formula);
      }
    } catch {
      // Fallback to raw.formula if getter throws on unusual Excel construct
    }
    if (!formulaStr && typeof raw === 'object' && raw !== null && 'formula' in raw && raw.formula) {
      formulaStr = normalizeFormulaString(String(raw.formula));
    }
    const resVal =
      typeof raw === 'object' && raw !== null && 'result' in raw
        ? extractFormulaResult((raw as { result?: unknown }).result)
        : extractFormulaResult(cell.result);

    if (formulaStr) {
      hasContent = true;
      out.f = formulaStr;
      out.v = resVal;
    } else if (resVal !== null) {
      hasContent = true;
      out.v = resVal;
    }
  } else if (raw !== null && raw !== undefined && raw !== '') {
    hasContent = true;
    if (typeof raw === 'string' || typeof raw === 'number' || typeof raw === 'boolean') {
      out.v = raw;
    } else if (raw instanceof Date) {
      out.v = raw.toISOString().slice(0, 10);
    } else if (typeof raw === 'object') {
      if ('richText' in raw && Array.isArray(raw.richText)) {
        out.rt = raw.richText.map((run) => {
          const rObj: SerializedRichRun = { t: String(run.text ?? '') };
          const rc = extractArgb(run.font?.color);
          if (rc && rc !== 'FF000000') rObj.c = rc;
          if (run.font?.bold) rObj.b = 1;
          if (run.font?.italic) rObj.i = 1;
          if (run.font?.size && run.font.size !== 11) rObj.s = run.font.size;
          if (run.font?.name && run.font.name !== 'Times New Roman') rObj.n = run.font.name;
          return rObj;
        });
      } else if ('text' in raw && typeof raw.text === 'string') {
        out.v = raw.text;
      } else if ('error' in raw) {
        out.v = String((raw as { error?: unknown }).error ?? '');
      }
    }
  }

  // Fill
  if (cell.fill && cell.fill.type === 'pattern') {
    const fp = cell.fill as ExcelJS.FillPattern;
    if (fp.pattern && fp.pattern !== 'none') {
      const bg = extractArgb(fp.fgColor);
      if (bg && bg !== 'FFFFFFFF' && bg !== '00000000') {
        out.bg = bg;
      }
    }
  }

  // Font
  const fc = extractArgb(cell.font?.color);
  if (fc && fc !== 'FF000000') out.fc = fc;
  if (cell.font?.bold) out.b = 1;
  if (cell.font?.italic) out.i = 1;
  if (cell.font?.size && cell.font.size !== 11) out.sz = cell.font.size;
  if (cell.font?.name && cell.font.name !== 'Times New Roman') out.fn = cell.font.name;

  // Alignment
  const h = cell.alignment?.horizontal;
  if (h === 'left' || h === 'center' || h === 'right' || h === 'justify') out.al = h;
  const va = cell.alignment?.vertical;
  if (va === 'top' || va === 'middle' || va === 'bottom') out.va = va;
  if (cell.alignment?.wrapText) out.wr = 1;

  // Number format
  if (cell.numFmt && cell.numFmt !== 'General') out.nf = cell.numFmt;

  // Borders
  const bd = cell.border;
  if (hasAnyBorder(bd)) {
    if (bd?.top?.style) {
      out.bt = bd.top.style;
      const tc = extractArgb(bd.top.color);
      if (tc && tc !== 'FF475569' && tc !== 'FF000000') out.btc = tc;
    }
    if (bd?.bottom?.style) {
      out.bb = bd.bottom.style;
      const bc = extractArgb(bd.bottom.color);
      if (bc && bc !== 'FF475569' && bc !== 'FF000000') out.bbc = bc;
    }
    if (bd?.left?.style) {
      out.bl = bd.left.style;
      const lc = extractArgb(bd.left.color);
      if (lc && lc !== 'FF475569' && lc !== 'FF000000') out.blc = lc;
    }
    if (bd?.right?.style) {
      out.br = bd.right.style;
      const rc = extractArgb(bd.right.color);
      if (rc && rc !== 'FF475569' && rc !== 'FF000000') out.brc = rc;
    }
  }

  const hasVisualStyle = Boolean(out.bg || out.bt || out.bb || out.bl || out.br);
  if (!hasContent && !hasVisualStyle) return null;
  return out;
}

function serializeWorksheet(ws: ExcelJS.Worksheet): SerializedSheetPayload {
  const merges: string[] = Array.isArray(ws.model?.merges) ? [...ws.model.merges] : [];
  let maxUsedRow = 1;
  let maxUsedCol = 1;

  // Include merge bounds
  for (const m of merges) {
    const parts = m.split(':');
    for (const ref of parts) {
      const match = ref.trim().toUpperCase().match(/^([A-Z]+)(\d+)$/);
      if (!match) continue;
      let col = 0;
      for (let i = 0; i < match[1].length; i += 1) {
        col = col * 26 + (match[1].charCodeAt(i) - 64);
      }
      const row = Number(match[2]);
      if (row <= MAX_SNAPSHOT_ROWS) maxUsedRow = Math.max(maxUsedRow, row);
      if (col <= MAX_SNAPSHOT_COLS) maxUsedCol = Math.max(maxUsedCol, col);
    }
  }

  const cells: Record<string, SerializedCell> = {};
  const rowLimit = Math.min(ws.rowCount || 1, MAX_SNAPSHOT_ROWS);
  const colLimit = Math.min(ws.columnCount || 1, MAX_SNAPSHOT_COLS);

  for (let r = 1; r <= rowLimit; r += 1) {
    const row = ws.getRow(r);
    for (let c = 1; c <= colLimit; c += 1) {
      const cell = row.getCell(c);
      // Skip non-master merged cells to save space (styles come from master cell)
      if (
        cell.isMerged &&
        cell.master &&
        (Number(cell.master.row) !== r || Number(cell.master.col) !== c)
      ) {
        continue;
      }
      const serialized = serializeCell(cell);
      if (!serialized) continue;
      cells[`${r},${c}`] = serialized;
      maxUsedRow = Math.max(maxUsedRow, r);
      maxUsedCol = Math.max(maxUsedCol, c);
    }
  }

  const colWidths: Record<string, number> = {};
  for (let c = 1; c <= maxUsedCol; c += 1) {
    const w = ws.getColumn(c).width;
    if (w && Number.isFinite(w)) {
      colWidths[String(c)] = Number(w.toFixed(2));
    }
  }

  const rowHeights: Record<string, number> = {};
  for (let r = 1; r <= maxUsedRow; r += 1) {
    const h = ws.getRow(r).height;
    if (h && Number.isFinite(h)) {
      rowHeights[String(r)] = Number(h.toFixed(2));
    }
  }

  const frozenViews: Array<{ state: 'frozen'; xSplit?: number; ySplit?: number }> = [];
  if (Array.isArray(ws.views)) {
    for (const v of ws.views) {
      if (v.state === 'frozen') {
        frozenViews.push({
          state: 'frozen',
          xSplit: v.xSplit || 0,
          ySplit: v.ySplit || 0,
        });
      }
    }
  }

  return {
    name: ws.name,
    rowCount: maxUsedRow,
    colCount: maxUsedCol,
    merges,
    colWidths,
    rowHeights,
    ...(frozenViews.length > 0 ? { views: frozenViews } : {}),
    cells,
  };
}

/**
 * Extracts exact verbatim sheet snapshots for Weeks 1–14 from the uploaded .xlsx ArrayBuffer.
 * Never captures or modifies Week 15+ live sheets.
 */
export async function extractHistoricalSheetSnapshots(
  buffer: ArrayBuffer,
  weekSheets: Array<{ weekId: string; weekNumber: number; sheetName: string }>,
  schoolYearId: string,
  actorUid: string
): Promise<HistoricalSheetSnapshot[]> {
  const safeTargets = weekSheets.filter((s) => s.weekNumber >= 1 && s.weekNumber <= 14);
  if (safeTargets.length === 0) return [];

  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(buffer);

  const out: HistoricalSheetSnapshot[] = [];
  for (const target of safeTargets) {
    const ws = wb.getWorksheet(target.sheetName);
    if (!ws) continue;

    const payload = serializeWorksheet(ws);
    let json = JSON.stringify(payload);

    // Compact fallback if a sheet is unusually large (> 850 KB): drop pure border/empty-style cells
    if (json.length > MAX_JSON_BYTES) {
      const trimmedCells: Record<string, SerializedCell> = {};
      for (const [key, cell] of Object.entries(payload.cells)) {
        if (cell.v !== undefined || cell.f !== undefined || cell.rt !== undefined || cell.bg !== undefined) {
          trimmedCells[key] = cell;
        }
      }
      payload.cells = trimmedCells;
      json = JSON.stringify(payload);
    }

    if (json.length > MAX_JSON_BYTES) {
      // Skip snapshot safely rather than failing the Firestore document write
      continue;
    }

    out.push({
      id: target.weekId,
      weekId: target.weekId,
      weekNumber: target.weekNumber,
      sheetName: target.sheetName.slice(0, 120),
      schoolYearId,
      rowCount: payload.rowCount,
      colCount: payload.colCount,
      snapshotJson: json,
      recordedByUid: actorUid,
    });
  }

  return out;
}

/**
 * Counts how many formula cells are stored in a snapshot JSON string.
 */
export function countSnapshotFormulas(snapshotJson?: string): number {
  if (!snapshotJson) return 0;
  try {
    const payload = JSON.parse(snapshotJson) as SerializedSheetPayload;
    if (!payload || !payload.cells) return 0;
    let count = 0;
    for (const cell of Object.values(payload.cells)) {
      if (cell.f) count += 1;
    }
    return count;
  } catch {
    return 0;
  }
}

/**
 * Recreates a verbatim historical Excel sheet (Weeks 1–14) directly inside the target workbook.
 */
export function applyHistoricalSheetSnapshotToWorkbook(
  wb: ExcelJS.Workbook,
  snapshot: HistoricalSheetSnapshot,
  fallbackSheetName: string
): boolean {
  let payload: SerializedSheetPayload;
  try {
    payload = JSON.parse(snapshot.snapshotJson) as SerializedSheetPayload;
  } catch {
    return false;
  }
  if (!payload || !payload.cells) return false;

  const baseName = (fallbackSheetName || snapshot.sheetName || payload.name || `TUẦN ${snapshot.weekNumber}`)
    .slice(0, 31);
  let sheetName = baseName;
  let suffix = 2;
  while (wb.getWorksheet(sheetName)) {
    sheetName = `${baseName.slice(0, 28)}_${suffix}`;
    suffix += 1;
  }

  const ws = wb.addWorksheet(sheetName, {
    views:
      payload.views && payload.views.length > 0
        ? payload.views.map((v) => ({
            state: 'frozen' as const,
            xSplit: v.xSplit || 0,
            ySplit: v.ySplit || 0,
            showGridLines: true,
          }))
        : [{ showGridLines: true }],
  });

  ws.pageSetup = {
    paperSize: 9,
    orientation: 'landscape',
    fitToPage: true,
    fitToWidth: 1,
    fitToHeight: 0,
    margins: { left: 0.25, right: 0.25, top: 0.35, bottom: 0.35, header: 0.15, footer: 0.15 },
  };

  for (const [key, sc] of Object.entries(payload.cells)) {
    const [rStr, cStr] = key.split(',');
    const r = Number(rStr);
    const c = Number(cStr);
    if (!Number.isFinite(r) || !Number.isFinite(c) || r < 1 || c < 1) continue;

    const cell = ws.getCell(r, c);
    if (sc.rt && sc.rt.length > 0) {
      cell.value = {
        richText: sc.rt.map((run) => ({
          text: run.t,
          font: {
            name: run.n || 'Times New Roman',
            size: run.s || sc.sz || 11,
            bold: Boolean(run.b),
            italic: Boolean(run.i),
            ...(run.c ? { color: { argb: run.c } } : {}),
          },
        })),
      };
    } else if (sc.f) {
      const fVal: ExcelJS.CellFormulaValue = {
        formula: sc.f,
        ...(sc.v !== undefined && sc.v !== null ? { result: sc.v } : {}),
      };
      cell.value = fVal;
    } else if (sc.v !== undefined) {
      cell.value = sc.v;
    }

    cell.font = {
      name: sc.fn || 'Times New Roman',
      size: sc.sz || 11,
      bold: Boolean(sc.b),
      italic: Boolean(sc.i),
      ...(sc.fc ? { color: { argb: sc.fc } } : {}),
    };

    if (sc.bg) {
      cell.fill = {
        type: 'pattern',
        pattern: 'solid',
        fgColor: { argb: sc.bg },
      };
    }

    if (sc.bt || sc.bb || sc.bl || sc.br) {
      const border: Partial<ExcelJS.Borders> = {};
      if (sc.bt) border.top = { style: sc.bt as ExcelJS.BorderStyle, color: { argb: sc.btc || 'FF475569' } };
      if (sc.bb) border.bottom = { style: sc.bb as ExcelJS.BorderStyle, color: { argb: sc.bbc || 'FF475569' } };
      if (sc.bl) border.left = { style: sc.bl as ExcelJS.BorderStyle, color: { argb: sc.blc || 'FF475569' } };
      if (sc.br) border.right = { style: sc.br as ExcelJS.BorderStyle, color: { argb: sc.brc || 'FF475569' } };
      cell.border = border;
    }

    if (sc.al || sc.va || sc.wr) {
      cell.alignment = {
        ...(sc.al ? { horizontal: sc.al } : {}),
        ...(sc.va ? { vertical: sc.va } : { vertical: 'middle' }),
        ...(sc.wr ? { wrapText: true } : {}),
      };
    }

    if (sc.nf) {
      cell.numFmt = sc.nf;
    }
  }

  for (const mergeRange of payload.merges || []) {
    try {
      ws.mergeCells(mergeRange);
    } catch {
      // Ignore invalid or overlapping merge range safely
    }
  }

  for (const [cStr, width] of Object.entries(payload.colWidths || {})) {
    const colNum = Number(cStr);
    if (Number.isFinite(colNum) && colNum >= 1 && width > 0) {
      ws.getColumn(colNum).width = width;
    }
  }

  for (const [rStr, height] of Object.entries(payload.rowHeights || {})) {
    const rowNum = Number(rStr);
    if (Number.isFinite(rowNum) && rowNum >= 1 && height > 0) {
      ws.getRow(rowNum).height = height;
    }
  }

  return true;
}
