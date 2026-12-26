export function previewText(text: string, length = 180): string {
  return text.replace(/\s+/g, ' ').trim().slice(0, length);
}
