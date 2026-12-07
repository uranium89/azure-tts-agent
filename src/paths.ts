import { extname } from "node:path";

export function safeId(id: string): string {
  const safe = id.replace(/[^A-Za-z0-9._-]/g, "-");
  return safe && safe !== "." && safe !== ".." ? safe : "item";
}

export function srtPathFor(filePath: string): string {
  const extension = extname(filePath);
  return `${extension ? filePath.slice(0, -extension.length) : filePath}.srt`;
}

export function collidingIds<T extends { id: string }>(items: T[]): Map<string, T[]> {
  const groups = new Map<string, T[]>();
  for (const item of items) {
    const key = safeId(item.id);
    const group = groups.get(key);
    if (group) {
      group.push(item);
    } else {
      groups.set(key, [item]);
    }
  }
  return new Map([...groups].filter(([, group]) => group.length > 1));
}
