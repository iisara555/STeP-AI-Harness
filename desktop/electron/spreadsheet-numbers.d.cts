export const AMOUNT_COL_RE: RegExp;
export const IDENTIFIER_COL_RE: RegExp;
export const SUMMARY_ROW_RE: RegExp;
export function isVerticalSummaryFormula(formula: string, sheetName: string | undefined, column: string, row: number): boolean;
export function parseSummableNumber(raw: unknown, amountColumn?: boolean): number | null;
