import { version } from "../../../../../package.json";

export function crossVersion(base: string): string {
  const stable = /^(\d+\.\d+)\.(\d+)$/.exec(base);
  if (stable) return `${stable[1]}.${Number(stable[2]) + 1}-cross.1`;
  return `${base}${base.includes("-") || base.includes("+") ? "." : "-"}cross.1`;
}

export const CROSS_VERSION = crossVersion(version);
