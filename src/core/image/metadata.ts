import ExifReader from 'exifreader';

export type MetaSource = 'exif' | 'gps' | 'xmp' | 'iptc' | 'icc' | 'text' | 'other';

export interface MetaField {
  key: string;
  value: string;
}

export interface MetaSection {
  source: MetaSource;
  fields: MetaField[];
}

export interface MetaSummary {
  sections: MetaSection[];
  location?: { lat: number; lon: number; alt?: number };
  flags: {
    location: boolean;
    camera: boolean;
    serial: boolean;
    people: boolean;
    dates: boolean;
    software: boolean;
    thumbnail: boolean;
    colorProfile: boolean;
  };
  orientation?: number;
}

const PEOPLE = /artist|copyright|creator|by-line|owner|author|rights|credit|contact/i;
const DATES = /date|time/i;
const SOFTWARE = /software|creatortool|processing|host/i;
const SERIAL = /serial/i;
const CAMERA = /^(make|model|lens)/i;
// Structural fields: offsets to other blocks (an emptied GPS block keeps its pointer) and pixel layout.
const SKIP =
  /^(thumbnail|makernote|_raw|base64)|IFD Pointer$|^(Bits Per Sample|Image Height|Image Width|Color Components|Subsampling)$/i;

function describe(v: unknown): string {
  if (v === null || v === undefined) return '';
  if (typeof v === 'object' && 'description' in (v as object))
    return String((v as { description: unknown }).description ?? '');
  if (Array.isArray(v)) return v.map(describe).join(', ');
  return String(v);
}

/** Reads every metadata block ExifReader understands and groups it for display. */
export function summarizeMetadata(buffer: ArrayBuffer): MetaSummary {
  let tags: Record<string, Record<string, unknown> | undefined>;
  try {
    tags = ExifReader.load(buffer, { expanded: true, includeUnknown: false }) as never;
  } catch {
    tags = {};
  }
  const sections: MetaSection[] = [];
  const flags: MetaSummary['flags'] = {
    location: false,
    camera: false,
    serial: false,
    people: false,
    dates: false,
    software: false,
    thumbnail: false,
    colorProfile: false,
  };
  const add = (source: MetaSource, group: Record<string, unknown> | undefined) => {
    if (!group) return;
    const fields: MetaField[] = [];
    for (const [key, raw] of Object.entries(group)) {
      if (SKIP.test(key)) continue;
      const value = describe(raw).replace(/\s+/g, ' ').trim().slice(0, 300);
      if (!value) continue;
      fields.push({ key, value });
      // A color profile's own date, copyright and device fields describe the profile (often a
      // stock one from the phone maker), not the photo or the person who took it.
      if (source === 'icc') continue;
      if (PEOPLE.test(key)) flags.people = true;
      if (DATES.test(key)) flags.dates = true;
      if (SOFTWARE.test(key)) flags.software = true;
      if (SERIAL.test(key)) flags.serial = true;
      if (CAMERA.test(key)) flags.camera = true;
      if (/gps|latitude|longitude|city|country|location|sublocation|province/i.test(key))
        flags.location = true;
    }
    if (fields.length) sections.push({ source, fields });
  };
  add('exif', tags.exif);
  add('gps', tags.gps);
  add('xmp', tags.xmp);
  add('iptc', tags.iptc);
  add('icc', tags.icc);
  add('text', (tags.pngText ?? tags.png) as Record<string, unknown> | undefined);
  if (tags.comments) add('text', tags.comments);
  const gps = tags.gps as { Latitude?: number; Longitude?: number; Altitude?: number } | undefined;
  const location =
    typeof gps?.Latitude === 'number' && typeof gps.Longitude === 'number'
      ? { lat: gps.Latitude, lon: gps.Longitude, alt: gps.Altitude }
      : undefined;
  if (location) flags.location = true;
  flags.thumbnail = Boolean(tags.Thumbnail);
  flags.colorProfile = Boolean(tags.icc);
  const o = (tags.exif?.Orientation as { value?: number } | undefined)?.value;
  return { sections, location, flags, orientation: typeof o === 'number' ? o : undefined };
}
