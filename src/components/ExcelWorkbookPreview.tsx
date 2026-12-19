import React, { useEffect, useMemo, useState } from 'react';
import ExcelJS from 'exceljs';
import { Download, Eye, FileSpreadsheet, Maximize2, Minimize2, RefreshCw, X } from 'lucide-react';
import { formatDateDDMMYYYY } from '../utils/vietnamese';

interface ExcelWorkbookPreviewProps {
  workbook: ExcelJS.Workbook;
  fileName: string;
  metaNote?: string;
  isStale?: boolean;
  downloading?: boolean;
  onRefreshPreview: () => void;
  onDownload: () => void;
  onClose: () => void;
}

function colNumToLetters(colNum: number): string {
  let n = colNum;
  let out = '';
  while (n > 0) {
    const rem = (n - 1) % 26;
    out = String.fromCharCode(65 + rem) + out;
    n = Math.floor((n - 1) / 26);
  }
  return out;
}

function colLettersToNum(letters: string): number {
  let num = 0;
  for (let i = 0; i < letters.length; i += 1) {
    num = num * 26 + (letters.charCodeAt(i) - 64);
  }
  return num;
}

function parseCellRef(ref: string): { row: number; col: number } | null {
  const m = ref.trim().toUpperCase().match(/^([A-Z]+)(\d+)$/);
  if (!m) return null;
  return { col: colLettersToNum(m[1]), row: Number(m[2]) };
}

function argbToCssHex(argb?: string): string | undefined {
  if (!argb || typeof argb !== 'string') return undefined;
  const clean = argb.trim();
  if (clean.length === 8) {
    if (clean.startsWith('00')) return undefined;
    return `#${clean.slice(2)}`;
  }
  if (clean.length === 6) {
    return `#${clean}`;
  }
  return undefined;
}

function fontSizeToTailwind(size?: number): string {
  if (!size) return 'text-xs';
  if (size <= 10) return 'text-[11px] leading-snug';
  if (size <= 11) return 'text-xs leading-snug';
  if (size === 12) return 'text-[13px] leading-snug';
  if (size === 13) return 'text-sm leading-snug';
  return 'text-base leading-snug';
}

function renderCellContent(value: ExcelJS.CellValue): React.ReactNode {
  if (value === null || value === undefined || value === '') return null;

  if (typeof value === 'object') {
    if ('richText' in value && Array.isArray(value.richText)) {
      return value.richText.map((run, idx) => {
        const runColor = argbToCssHex(run.font?.color?.argb);
        return (
          <span
            key={idx}
            style={runColor ? { color: runColor } : undefined}
            className={`${run.font?.bold ? 'font-bold' : ''} ${run.font?.italic ? 'italic' : ''}`}
          >
            {run.text}
          </span>
        );
      });
    }
    if ('formula' in value || 'sharedFormula' in value) {
      const res = (value as { result?: unknown }).result;
      if (res === null || res === undefined) return null;
      if (res instanceof Date) return formatDateDDMMYYYY(res.toISOString());
      if (typeof res === 'object') return '';
      return String(res);
    }
    if ('text' in value && typeof value.text === 'string') {
      return value.text;
    }
    if (value instanceof Date) {
      return formatDateDDMMYYYY(value.toISOString());
    }
  }

  return String(value);
}

export function ExcelWorkbookPreview({
  workbook,
  fileName,
  metaNote,
  isStale = false,
  downloading = false,
  onRefreshPreview,
  onDownload,
  onClose,
}: ExcelWorkbookPreviewProps) {
  const worksheets = workbook.worksheets;
  const [activeSheetIdx, setActiveSheetIdx] = useState(0);
  const [isFullscreen, setIsFullscreen] = useState(false);

  useEffect(() => {
    setActiveSheetIdx(0);
  }, [workbook]);

  useEffect(() => {
    if (!isFullscreen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setIsFullscreen(false);
      }
    };
    document.addEventListener('keydown', handleKeyDown);
    return () => document.removeEventListener('keydown', handleKeyDown);
  }, [isFullscreen]);

  const safeSheetIdx =
    activeSheetIdx < worksheets.length ? activeSheetIdx : Math.max(0, worksheets.length - 1);
  const activeSheet = worksheets[safeSheetIdx];

  const parsedSheet = useMemo(() => {
    if (!activeSheet) {
      return {
        rowCount: 0,
        colCount: 0,
        colWidths: [] as number[],
        masterMap: new Map<string, { rowSpan: number; colSpan: number }>(),
        skipSet: new Set<string>(),
      };
    }

    const masterMap = new Map<string, { rowSpan: number; colSpan: number }>();
    const skipSet = new Set<string>();
    let maxMergeRow = 0;
    let maxMergeCol = 0;

    const merges = activeSheet.model?.merges || [];
    for (const rangeStr of merges) {
      const [startStr, endStr] = rangeStr.split(':');
      const start = parseCellRef(startStr || '');
      const end = parseCellRef(endStr || startStr || '');
      if (!start || !end) continue;

      const top = Math.min(start.row, end.row);
      const bottom = Math.max(start.row, end.row);
      const left = Math.min(start.col, end.col);
      const right = Math.max(start.col, end.col);

      maxMergeRow = Math.max(maxMergeRow, bottom);
      maxMergeCol = Math.max(maxMergeCol, right);

      masterMap.set(`${top},${left}`, {
        rowSpan: bottom - top + 1,
        colSpan: right - left + 1,
      });

      for (let r = top; r <= bottom; r += 1) {
        for (let c = left; c <= right; c += 1) {
          if (r !== top || c !== left) {
            skipSet.add(`${r},${c}`);
          }
        }
      }
    }

    const rowCount = Math.max(activeSheet.rowCount, maxMergeRow);
    const colCount = Math.max(activeSheet.columnCount, maxMergeCol);

    const colWidths: number[] = [];
    for (let c = 1; c <= colCount; c += 1) {
      const w = activeSheet.getColumn(c).width;
      if (w && w <= 3) {
        colWidths.push(Math.max(12, Math.round(w * 7)));
      } else {
        colWidths.push(Math.min(300, Math.max(46, Math.round((w || 11) * 7.5))));
      }
    }

    return { rowCount, colCount, colWidths, masterMap, skipSet };
  }, [activeSheet]);

  if (!activeSheet) return null;

  return (
    <div
      className={
        isFullscreen
          ? 'fixed inset-0 z-50 bg-white flex flex-col overflow-hidden'
          : 'border border-blue-200 rounded-xl bg-white shadow-sm overflow-hidden'
      }
    >
      {/* Preview Toolbar */}
      <div className="px-4 py-3 bg-blue-50/80 border-b border-blue-200 flex flex-col lg:flex-row lg:items-center justify-between gap-3 shrink-0">
        <div className="flex items-start sm:items-center gap-2.5 min-w-0">
          <div className="w-8 h-8 rounded-lg bg-blue-700 text-white flex items-center justify-center shrink-0">
            <Eye className="w-4 h-4" />
          </div>
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-sm font-bold text-slate-900">
                Xem trước file tạm thời
              </span>
              <span className="inline-flex items-center gap-1 px-2 py-0.5 text-xs font-mono font-semibold bg-white border border-blue-200 text-blue-800 rounded">
                <FileSpreadsheet className="w-3.5 h-3.5 shrink-0" />
                <span className="truncate max-w-[240px] sm:max-w-xs">{fileName}</span>
              </span>
              {isStale && (
                <span className="px-2 py-0.5 text-[11px] font-semibold bg-amber-100 text-amber-800 border border-amber-300 rounded">
                  Bộ lọc đã đổi
                </span>
              )}
            </div>
            <p className="text-xs text-slate-600 mt-0.5">
              Trang tính: <span className="font-semibold text-slate-800">{activeSheet.name}</span> ·{' '}
              {parsedSheet.rowCount} dòng × {parsedSheet.colCount} cột
              {worksheets.length > 1 ? ` · ${worksheets.length} sheet` : ''}
              {metaNote ? ` · ${metaNote}` : ''}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {isStale && (
            <button
              type="button"
              onClick={onRefreshPreview}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-amber-500 hover:bg-amber-600 text-white text-xs font-bold rounded-lg transition-colors"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              Cập nhật xem trước
            </button>
          )}
          <button
            type="button"
            disabled={downloading}
            onClick={onDownload}
            className="inline-flex items-center gap-1.5 px-3.5 py-1.5 bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white text-xs font-bold rounded-lg transition-colors"
          >
            <Download className="w-3.5 h-3.5" />
            {downloading ? 'Đang tạo...' : 'Tải file Excel (.xlsx)'}
          </button>
          <button
            type="button"
            onClick={() => setIsFullscreen((prev) => !prev)}
            title={isFullscreen ? 'Thu gọn khung xem trước (Esc)' : 'Mở rộng toàn màn hình'}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-white hover:bg-blue-50 text-blue-700 border border-blue-300 text-xs font-bold rounded-lg transition-colors"
          >
            {isFullscreen ? (
              <>
                <Minimize2 className="w-3.5 h-3.5" />
                <span>Thu gọn</span>
              </>
            ) : (
              <>
                <Maximize2 className="w-3.5 h-3.5" />
                <span>Mở rộng</span>
              </>
            )}
          </button>
          <button
            type="button"
            onClick={() => {
              setIsFullscreen(false);
              onClose();
            }}
            title="Đóng khung xem trước"
            className="inline-flex items-center gap-1 px-2.5 py-1.5 bg-white hover:bg-slate-100 text-slate-700 border border-slate-300 text-xs font-semibold rounded-lg transition-colors"
          >
            <X className="w-3.5 h-3.5" />
            Đóng
          </button>
        </div>
      </div>

      {/* Scrollable Spreadsheet Viewport */}
      <div
        className={`${
          isFullscreen ? 'flex-1' : 'max-h-[70vh]'
        } overflow-auto bg-slate-200/70 p-2 sm:p-3`}
      >
        <div className="inline-block min-w-full bg-white shadow-xs border border-slate-300">
          <table className="border-collapse font-serif table-fixed">
            <colgroup>
              <col style={{ width: '40px', minWidth: '40px' }} />
              {parsedSheet.colWidths.map((px, idx) => (
                <col key={idx} style={{ width: `${px}px`, minWidth: `${px}px` }} />
              ))}
            </colgroup>
            <thead className="sticky top-0 z-20">
              <tr>
                <th className="sticky left-0 z-30 bg-slate-200 border border-slate-300 h-6 w-10 text-[10px] font-sans font-semibold text-slate-500 text-center">
                  #
                </th>
                {Array.from({ length: parsedSheet.colCount }, (_, cIdx) => (
                  <th
                    key={cIdx}
                    className="bg-slate-100 border border-slate-300 h-6 text-[10px] font-sans font-semibold text-slate-600 text-center px-1"
                  >
                    {colNumToLetters(cIdx + 1)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {Array.from({ length: parsedSheet.rowCount }, (_, rIdx) => {
                const rowNum = rIdx + 1;
                const excelRow = activeSheet.getRow(rowNum);
                const minHeightPx = excelRow.height ? Math.round(excelRow.height * 1.25) : 22;

                return (
                  <tr key={rowNum} style={{ height: `${minHeightPx}px` }}>
                    <td className="sticky left-0 z-10 bg-slate-100 border border-slate-300 text-center text-[10px] font-sans font-semibold text-slate-500 select-none tabular-nums">
                      {rowNum}
                    </td>
                    {Array.from({ length: parsedSheet.colCount }, (__, cIdx) => {
                      const colNum = cIdx + 1;
                      const coord = `${rowNum},${colNum}`;
                      if (parsedSheet.skipSet.has(coord)) {
                        return null;
                      }

                      const mergeInfo = parsedSheet.masterMap.get(coord);
                      const cell = excelRow.getCell(colNum);
                      const fillPattern =
                        cell.fill && cell.fill.type === 'pattern'
                          ? (cell.fill as ExcelJS.FillPattern)
                          : undefined;
                      const bgColor = argbToCssHex(fillPattern?.fgColor?.argb);
                      const fontColor = argbToCssHex(cell.font?.color?.argb);
                      const hasBorder = Boolean(
                        cell.border &&
                          (cell.border.top ||
                            cell.border.bottom ||
                            cell.border.left ||
                            cell.border.right)
                      );
                      const isMedBorder =
                        cell.border?.top?.style === 'medium' ||
                        cell.border?.bottom?.style === 'medium';

                      const hAlign = cell.alignment?.horizontal;
                      const alignClass =
                        hAlign === 'center'
                          ? 'text-center'
                          : hAlign === 'right'
                          ? 'text-right'
                          : 'text-left';

                      const cellStyle: React.CSSProperties = {};
                      if (bgColor) cellStyle.backgroundColor = bgColor;
                      if (fontColor) cellStyle.color = fontColor;

                      const formulaTooltip =
                        cell.type === ExcelJS.ValueType.Formula && cell.formula
                          ? `=${cell.formula}`
                          : undefined;

                      return (
                        <td
                          key={colNum}
                          rowSpan={mergeInfo?.rowSpan}
                          colSpan={mergeInfo?.colSpan}
                          title={formulaTooltip}
                          style={Object.keys(cellStyle).length > 0 ? cellStyle : undefined}
                          className={`px-1.5 py-0.5 align-middle whitespace-pre-wrap break-words ${alignClass} ${fontSizeToTailwind(
                            cell.font?.size
                          )} ${cell.font?.bold ? 'font-bold' : ''} ${
                            cell.font?.italic ? 'italic' : ''
                          } ${
                            isMedBorder
                              ? 'border border-slate-500 border-y-2 border-y-slate-800'
                              : hasBorder
                              ? 'border border-slate-400'
                              : 'border border-slate-100'
                          }`}
                        >
                          {renderCellContent(cell.value)}
                        </td>
                      );
                    })}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

      {/* Bottom Sheet Tabs (Excel-like) */}
      <div className="px-3 py-2 bg-slate-100 border-t border-slate-200 flex items-center gap-1.5 overflow-x-auto shrink-0">
        <span className="text-[11px] font-semibold text-slate-500 mr-1 shrink-0">Trang tính:</span>
        {worksheets.map((ws, idx) => {
          const isActive = idx === safeSheetIdx;
          return (
            <button
              key={`${ws.name}_${idx}`}
              type="button"
              onClick={() => setActiveSheetIdx(idx)}
              className={`px-3 py-1 text-xs font-semibold rounded-md border whitespace-nowrap transition-colors ${
                isActive
                  ? 'bg-white text-blue-800 border-blue-400 shadow-xs'
                  : 'bg-slate-200/70 text-slate-600 border-transparent hover:bg-white hover:text-slate-900'
              }`}
            >
              {ws.name}
            </button>
          );
        })}
      </div>
    </div>
  );
}
