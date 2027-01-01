import { grainsToGrams } from "@/lib/units/conversions";

export interface CartridgeData {
  /** Groove diameter. */
  bulletDiameterMm: number;
  /** Case capacity to the mouth; 1 g of water = 1 cm³. */
  caseVolumeCm3: number;
}

/** Groove diameter (mm) and typical case capacity (grains of water). Brands
 *  differ by a few percent, which moves the barrel time by only 1-2 %. */
const TABLE: Record<string, [number, number]> = {
  ".17 Remington": [4.37, 23],
  ".204 Ruger": [5.18, 33],
  ".220 Swift": [5.69, 48],
  ".222 Remington": [5.69, 27],
  ".223 Remington": [5.69, 30],
  ".22-250 Remington": [5.69, 44],
  "5.6x50 Mag.": [5.69, 33],
  ".243 Winchester": [6.17, 54],
  "6mm Creedmoor": [6.17, 52],
  "6mm Remington": [6.17, 55],
  "6.5 Creedmoor": [6.71, 52],
  "6.5 PRC": [6.71, 68],
  "6.5x55 SE": [6.71, 57],
  "6.5x57": [6.71, 57],
  "6.5-284 Norma": [6.71, 67],
  ".25-06 Remington": [6.53, 66],
  ".257 Weatherby Magnum": [6.53, 84],
  ".260 Remington": [6.71, 53],
  ".270 Winchester": [7.04, 67],
  ".270 WSM": [7.04, 80],
  "7mm-08 Remington": [7.21, 52],
  "7x57": [7.24, 59],
  "7x64": [7.24, 69],
  "7mm Remington Magnum": [7.21, 82],
  "7mm Remington Ultra Magnum": [7.21, 111],
  ".280 Remington": [7.21, 68],
  ".280 Ackley Improved": [7.21, 74],
  ".30-30 Winchester": [7.82, 45],
  ".300 AAC Blackout": [7.82, 25],
  ".308 Winchester": [7.82, 56],
  ".30-06 Springfield": [7.82, 69],
  ".300 Winchester Magnum": [7.82, 91],
  ".300 WSM": [7.82, 79],
  ".300 PRC": [7.82, 97],
  ".300 Remington Ultra Magnum": [7.82, 113],
  ".300 Weatherby Magnum": [7.82, 99],
  ".303 British": [7.92, 56],
  "7.62x39": [7.92, 35],
  "7.62x54R": [7.92, 64],
  "7.5x55 Swiss": [7.82, 65],
  "8x57 IS": [8.22, 63],
  "8x57 IRS": [8.22, 63],
  "8x68S": [8.22, 86],
  "9.3x62": [9.3, 78],
  "9.3x64": [9.3, 97],
  "9.3x74R": [9.3, 82],
  ".338 Winchester Magnum": [8.61, 86],
  ".338 Lapua Magnum": [8.61, 112],
  ".338 Federal": [8.61, 57],
  ".35 Whelen": [9.09, 72],
  ".375 H&H Magnum": [9.55, 95],
  ".375 Ruger": [9.55, 99],
  ".416 Rigby": [10.57, 128],
  ".416 Remington Magnum": [10.57, 107],
  ".458 Winchester Magnum": [11.63, 95],
};

/** ".308 Win. (7,62x51)" and ".308 Winchester" → "308win". */
function key(caliber: string): string {
  return caliber
    .toLowerCase()
    .replace(/\(.*?\)/g, "")
    .replace(/(\d),(\d)/g, "$1.$2")
    .replace(/winchester/g, "win")
    .replace(/remington/g, "rem")
    .replace(/springfield/g, "spr")
    .replace(/magnum/g, "mag")
    .replace(/(8\s*x\s*57\s*)j/g, "$1i")
    .replace(/(^|[^\d])\./g, "$1")
    .replace(/[^a-z0-9.-]/g, "")
    .replace(/\.(?!\d)/g, "");
}

const BY_KEY = new Map(Object.entries(TABLE).map(([name, data]) => [key(name), data]));

/** Cartridge data for a firearm's free-text caliber; null if unknown or
 *  ambiguous (".300"). */
export function findCartridge(caliber: string): CartridgeData | null {
  const k = key(caliber);
  if (!k) return null;
  let found = BY_KEY.get(k);
  if (!found) {
    const candidates = [...BY_KEY].filter(([name]) => name.startsWith(k)).map(([, data]) => data);
    if (candidates.length > 0 && candidates.every((c) => c.join() === candidates[0].join())) found = candidates[0];
  }
  return found ? { bulletDiameterMm: found[0], caseVolumeCm3: grainsToGrams(found[1]) } : null;
}
