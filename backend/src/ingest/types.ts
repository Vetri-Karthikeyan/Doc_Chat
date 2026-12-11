/** One logical line of extracted text. Table rows keep their cells separated by " | ". */
export type Line = {
  text: string;
  /** 1-based page number for paged formats (PDF); null for flowing formats (DOCX, TXT). */
  page: number | null;
  isTableRow: boolean;
  isHeading?: boolean;
};

export type ParsedDocument = {
  lines: Line[];
  pageCount: number | null;
};

export const CELL_SEP = " | ";
