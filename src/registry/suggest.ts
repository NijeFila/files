import { FORMATS, type FormatId } from '../core/formats';
import { CATEGORIES, TOOLS, type ToolDef } from './tools';

export interface SuggestInput {
  format: FormatId | null;
  encrypted?: boolean;
}

export type SuggestNote = 'office' | 'rarOr7z' | 'program' | 'unknown' | 'tiff';

/**
 * Tools that can take every selected file, in a useful order: goal-oriented tasks first when the
 * mix calls for them, then single tools by category. Always ends with ZIP, which takes anything.
 */
export function suggestTools(files: SuggestInput[]): { tools: ToolDef[]; notes: SuggestNote[] } {
  const notes = new Set<SuggestNote>();
  const formats = new Set<FormatId>();
  for (const f of files) {
    if (!f.format) notes.add('unknown');
    else {
      formats.add(f.format);
      const kind = FORMATS[f.format].kind;
      if (kind === 'office') notes.add('office');
      if (kind === 'program') notes.add('program');
      if (f.format === 'rar' || f.format === '7z') notes.add('rarOr7z');
      if (f.format === 'tiff') notes.add('tiff');
    }
  }
  const zip = TOOLS.find((t) => t.id === 'zip-create')!;
  if (formats.size === 0) return { tools: [zip], notes: [...notes] };
  const many = files.length > 1;
  const fits = TOOLS.filter(
    (t) =>
      t.id !== 'zip-create' &&
      (many ? t.multiple : true) &&
      [...formats].every((f) => t.inputs.includes(f)) &&
      !(notes.has('unknown') && t.inputs.length > 0),
  );
  const encrypted = files.some((f) => f.encrypted);
  const score = (t: ToolDef): number => {
    let s = CATEGORIES.indexOf(t.category) * 10;
    if (encrypted && (t.id === 'pdf-unlock' || t.id === 'pdf-info')) s -= 100;
    if (encrypted && t.category === 'pdf' && t.id !== 'pdf-unlock' && t.id !== 'pdf-info') s += 100;
    const mixed = formats.has('pdf') && formats.size > 1;
    if (mixed && t.id === 'email-documents') s -= 50;
    if (!formats.has('pdf') && many && t.id === 'photos-to-pdf') s -= 20;
    if (formats.has('heic') && t.id === 'image-convert') s -= 40;
    if ((formats.has('jpeg') || formats.has('heic')) && t.id === 'image-metadata') s -= 15;
    if (formats.size === 1 && formats.has('pdf') && !many && t.id === 'pdf-compress') s -= 15;
    if (formats.has('pdf') && many && t.id === 'pdf-merge') s -= 45;
    return s;
  };
  const tools = [...fits].sort((a, b) => score(a) - score(b));
  return { tools: [...tools, zip], notes: [...notes] };
}
