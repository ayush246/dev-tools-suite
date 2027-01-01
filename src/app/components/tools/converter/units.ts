/** Unit tables. Each linear unit is a factor to the category's base unit. */

export interface Unit {
  id: string;
  label: string;
  /** Short symbol shown after numbers. */
  sym: string;
  factor?: number;
  toBase?: (v: number) => number;
  fromBase?: (v: number) => number;
  /** Shown in the list even when "Show all units" is off. */
  common?: boolean;
  note?: string;
}

export interface Category { id: string; label: string; icon: string; units: Unit[]; def: [string, string] }

const u = (id: string, label: string, sym: string, factor: number, common = false, note?: string): Unit => ({ id, label, sym, factor, common, note });

export const CATEGORIES: Category[] = [
  { id: 'length', label: 'Length', icon: 'straighten', def: ['ft', 'm'], units: [
    u('mm', 'Millimetre', 'mm', 0.001, true), u('cm', 'Centimetre', 'cm', 0.01, true), u('m', 'Metre', 'm', 1, true), u('km', 'Kilometre', 'km', 1000, true),
    u('in', 'Inch', 'in', 0.0254, true), u('ft', 'Foot', 'ft', 0.3048, true), u('yd', 'Yard', 'yd', 0.9144), u('mi', 'Mile', 'mi', 1609.344, true),
    u('nmi', 'Nautical mile', 'nmi', 1852),
  ] },
  { id: 'area', label: 'Area', icon: 'square_foot', def: ['sqft', 'sqm'], units: [
    u('sqm', 'Square metre', 'm²', 1, true), u('sqft', 'Square foot', 'sq ft', 0.09290304, true), u('sqyd', 'Square yard', 'sq yd', 0.83612736, true),
    u('sqin', 'Square inch', 'sq in', 0.00064516), u('acre', 'Acre', 'acre', 4046.8564224, true), u('ha', 'Hectare', 'ha', 10000, true),
    u('sqkm', 'Square kilometre', 'km²', 1e6),
  ] },
  { id: 'weight', label: 'Weight', icon: 'scale', def: ['lb', 'kg'], units: [
    u('mg', 'Milligram', 'mg', 1e-6), u('g', 'Gram', 'g', 0.001, true), u('kg', 'Kilogram', 'kg', 1, true), u('t', 'Tonne', 't', 1000, true),
    u('quintal', 'Quintal', 'q', 100, false, '100 kg'), u('oz', 'Ounce', 'oz', 0.028349523125, true), u('lb', 'Pound', 'lb', 0.45359237, true),
    u('st', 'Stone', 'st', 6.35029318),
  ] },
  { id: 'volume', label: 'Volume & cooking', icon: 'water_full', def: ['usgal', 'l'], units: [
    u('ml', 'Millilitre', 'ml', 0.001, true), u('l', 'Litre', 'L', 1, true), u('m3', 'Cubic metre', 'm³', 1000, true),
    u('tsp', 'Teaspoon (US)', 'tsp', 0.00492892159375, true), u('tbsp', 'Tablespoon (US)', 'tbsp', 0.01478676478125, true),
    u('cup', 'Cup (US)', 'cup', 0.2365882365, true), u('mcup', 'Cup (metric)', 'cup', 0.25, false, '250 ml'),
    u('floz', 'Fluid ounce (US)', 'fl oz', 0.0295735295625, true),
    u('pt', 'Pint (US)', 'pt', 0.473176473), u('ukpt', 'Pint (UK)', 'pt', 0.56826125),
    u('qt', 'Quart (US)', 'qt', 0.946352946), u('usgal', 'Gallon (US)', 'gal', 3.785411784, true), u('ukgal', 'Gallon (UK)', 'gal', 4.54609),
    u('cuft', 'Cubic foot', 'cu ft', 28.316846592),
  ] },
  { id: 'temp', label: 'Temperature', icon: 'thermostat', def: ['f', 'c'], units: [
    { id: 'c', label: 'Celsius', sym: '°C', toBase: v => v, fromBase: v => v, common: true },
    { id: 'f', label: 'Fahrenheit', sym: '°F', toBase: v => (v - 32) * 5 / 9, fromBase: v => v * 9 / 5 + 32, common: true },
    { id: 'k', label: 'Kelvin', sym: 'K', toBase: v => v - 273.15, fromBase: v => v + 273.15, common: true },
  ] },
  { id: 'speed', label: 'Speed', icon: 'speed', def: ['mph', 'kmh'], units: [
    u('kmh', 'Kilometres per hour', 'km/h', 1 / 3.6, true), u('mph', 'Miles per hour', 'mph', 0.44704, true), u('ms', 'Metres per second', 'm/s', 1, true),
    u('kn', 'Knot', 'kn', 1852 / 3600, true), u('fts', 'Feet per second', 'ft/s', 0.3048),
  ] },
  { id: 'energy', label: 'Energy', icon: 'bolt', def: ['kwh', 'btu'], units: [
    u('j', 'Joule', 'J', 1), u('kj', 'Kilojoule', 'kJ', 1000, true), u('cal', 'Kilocalorie (food Calorie)', 'kcal', 4184, true),
    u('wh', 'Watt-hour', 'Wh', 3600), u('kwh', 'Kilowatt-hour (unit of electricity)', 'kWh', 3.6e6, true),
    u('btu', 'British thermal unit', 'BTU', 1055.05585262, true), u('mj', 'Megajoule', 'MJ', 1e6),
  ] },
  { id: 'power', label: 'Power & cooling', icon: 'mode_fan', def: ['tr', 'kw'], units: [
    u('w', 'Watt', 'W', 1, true), u('kw', 'Kilowatt', 'kW', 1000, true), u('hp', 'Horsepower', 'hp', 745.69987158227022, true),
    u('ps', 'Metric horsepower', 'PS', 735.49875), u('btuh', 'BTU per hour', 'BTU/h', 0.29307107017222, true),
    u('tr', 'Ton of refrigeration (AC ton)', 'TR', 3516.8528420667, true),
  ] },
  { id: 'pressure', label: 'Pressure', icon: 'compress', def: ['psi', 'bar'], units: [
    u('pa', 'Pascal', 'Pa', 1), u('kpa', 'Kilopascal', 'kPa', 1000, true), u('bar', 'Bar', 'bar', 1e5, true), u('psi', 'Pound per sq inch', 'psi', 6894.757293168, true),
    u('atm', 'Atmosphere', 'atm', 101325, true), u('kgcm', 'Kilogram per sq cm', 'kg/cm²', 98066.5, true), u('mmhg', 'Millimetre of mercury', 'mmHg', 133.322387415),
  ] },
  { id: 'force', label: 'Force', icon: 'fitness_center', def: ['lbf', 'n'], units: [
    u('n', 'Newton', 'N', 1, true), u('kn', 'Kilonewton', 'kN', 1000, true), u('lbf', 'Pound-force', 'lbf', 4.4482216152605, true),
    u('kgf', 'Kilogram-force', 'kgf', 9.80665, true), u('ozf', 'Ounce-force', 'ozf', 0.27801385095378125), u('kip', 'Kip', 'kip', 4448.2216152605, false, '1,000 lbf'), u('dyn', 'Dyne', 'dyn', 1e-5),
  ] },
  { id: 'rate', label: 'Internet speed', icon: 'network_check', def: ['mbps', 'mbs'], units: [
    u('bps', 'Bits per second', 'bps', 1), u('kbps', 'Kilobits per second', 'Kbps', 1e3, true), u('mbps', 'Megabits per second', 'Mbps', 1e6, true, 'how internet speed is sold'), u('gbps', 'Gigabits per second', 'Gbps', 1e9, true),
    u('kbs', 'Kilobytes per second', 'KB/s', 8e3, true), u('mbs', 'Megabytes per second', 'MB/s', 8e6, true, 'how downloads are shown'), u('gbs', 'Gigabytes per second', 'GB/s', 8e9),
    u('mibs', 'Mebibytes per second', 'MiB/s', 8 * 1024 ** 2), u('gbh', 'Gigabytes per hour', 'GB/h', 8e9 / 3600),
  ] },
  { id: 'data', label: 'File size', icon: 'hard_drive', def: ['gb', 'mb'], units: [
    u('b', 'Byte', 'B', 1), u('kb', 'Kilobyte', 'KB', 1e3, true), u('mb', 'Megabyte', 'MB', 1e6, true), u('gb', 'Gigabyte', 'GB', 1e9, true), u('tb', 'Terabyte', 'TB', 1e12, true),
    u('kib', 'Kibibyte', 'KiB', 1024, false, '1,024 bytes (Windows "KB")'), u('mib', 'Mebibyte', 'MiB', 1024 ** 2, false, 'Windows "MB"'),
    u('gib', 'Gibibyte', 'GiB', 1024 ** 3, false, 'Windows "GB"'),
  ] },
];

export function convert(v: number, from: Unit, to: Unit): number {
  const base = from.toBase ? from.toBase(v) : v * (from.factor ?? 1);
  return to.fromBase ? to.fromBase(base) : base / (to.factor ?? 1);
}

/** Up to 6 significant digits, no exponent for everyday sizes. */
export function fmt(n: number): string {
  if (!isFinite(n)) return '—';
  if (n === 0) return '0';
  const a = Math.abs(n);
  if (a >= 1e15 || a < 1e-6) return n.toExponential(4).replace('e+', ' × 10^').replace('e-', ' × 10^-');
  const digits = a >= 1 ? Math.max(0, 6 - Math.floor(Math.log10(a)) - 1) : 6 - Math.floor(Math.log10(a)) - 1;
  return n.toLocaleString(undefined, { maximumFractionDigits: Math.min(10, Math.max(0, digits)) });
}

/** Plain number for copying (no thousands separators). */
export function plain(n: number): string {
  if (!isFinite(n)) return '';
  return String(+n.toPrecision(10));
}
