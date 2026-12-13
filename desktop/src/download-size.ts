/** A download size for people: "547 MB", "1.75 GB" (decimal units, like file managers and download pages). */
export function downloadSizeLabel(sizeMb: number): string {
  if (!Number.isFinite(sizeMb) || sizeMb <= 0) return '';
  if (sizeMb < 1000) return `${Math.round(sizeMb)} MB`;
  return `${Number((sizeMb / 1000).toFixed(2))} GB`;
}
