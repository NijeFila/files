import type { PDFDocumentProxy } from 'pdfjs-dist';
import { useEffect, useRef, useState } from 'preact/hooks';
import type { Rotation } from '../core/pdf/ranges';
import { t } from '../i18n';
import { Icon } from './icons';

export interface GridPage {
  key: string;
  /** Index of the source (PDF file or image) this page comes from. */
  source: number;
  /** 0-based page inside the source PDF; 0 for images. */
  page: number;
  rotate: Rotation;
  removed?: boolean;
  label: string;
}

export type ThumbLoader = (p: GridPage) => Promise<{ url: string; aspect: number }>;

/** Renders thumbnails for PDF pages lazily and frees their object URLs afterwards. */
export function usePdfThumbs(docs: (PDFDocumentProxy | null)[]): ThumbLoader {
  const urls = useRef<string[]>([]);
  useEffect(() => () => urls.current.forEach((u) => URL.revokeObjectURL(u)), []);
  return async (p) => {
    const doc = docs[p.source];
    if (!doc) throw new Error('no document');
    const { thumbnail } = await import('../engines/pdfjs');
    const r = await thumbnail(doc, p.page);
    urls.current.push(r.url);
    return r;
  };
}

const rotateBy = (r: Rotation, d: number) => ((((r + d) % 360) + 360) % 360) as Rotation;

function Tile(props: {
  p: GridPage;
  index: number;
  count: number;
  selected: boolean;
  load: ThumbLoader;
  onSelect: (e: MouseEvent | KeyboardEvent) => void;
  allowRotate: boolean;
  allowRemove: boolean;
  allowReorder: boolean;
  onRotate: (d: number) => void;
  onToggleRemove: () => void;
  onMove: (d: number) => void;
  onDragStart: () => void;
  onDropOn: () => void;
}) {
  const ref = useRef<HTMLLIElement>(null);
  const [thumb, setThumb] = useState<{ url: string; aspect: number } | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    const el = ref.current;
    if (!el || thumb) return;
    // Pages are rendered only when they scroll into view; long documents stay responsive.
    const io = new IntersectionObserver(
      (entries) => {
        if (!entries.some((e) => e.isIntersecting)) return;
        io.disconnect();
        props.load(props.p).then(setThumb, () => setFailed(true));
      },
      { rootMargin: '400px' },
    );
    io.observe(el);
    return () => io.disconnect();
  }, [props.p.key]);
  const { p } = props;
  return (
    <li
      ref={ref}
      class={`tile${props.selected ? ' selected' : ''}${p.removed ? ' removed' : ''}`}
      draggable={props.allowReorder}
      onDragStart={(e) => {
        e.dataTransfer?.setData('text/plain', p.key);
        props.onDragStart();
      }}
      onDragOver={(e) => props.allowReorder && e.preventDefault()}
      onDrop={(e) => {
        e.preventDefault();
        props.onDropOn();
      }}
    >
      <button
        type="button"
        class="tile-hit"
        aria-pressed={props.selected}
        aria-label={`${p.label}${p.removed ? `, ${t('pages.removed')}` : ''}`}
        onClick={(e) => props.onSelect(e)}
      >
        <span class="stage">
          {thumb ? (
            <img
              src={thumb.url}
              alt=""
              style={{ transform: `rotate(${p.rotate}deg)` }}
              draggable={false}
            />
          ) : (
            <span class="placeholder">{failed ? t('pages.previewFailed') : ''}</span>
          )}
        </span>
        <span class="tile-label num">{p.label}</span>
      </button>
      {(props.allowRotate || props.allowRemove || props.allowReorder) && (
        <div class="tile-tools">
          {props.allowReorder && (
            <button
              type="button"
              class="icon-btn"
              disabled={props.index === 0}
              onClick={() => props.onMove(-1)}
              aria-label={`${t('pages.moveEarlier')}: ${p.label}`}
            >
              <Icon name="back" size={16} />
            </button>
          )}
          {props.allowRotate && (
            <>
              <button
                type="button"
                class="icon-btn"
                onClick={() => props.onRotate(-90)}
                aria-label={`${t('pages.rotateLeft')}: ${p.label}`}
              >
                <Icon name="rotateLeft" size={16} />
              </button>
              <button
                type="button"
                class="icon-btn"
                onClick={() => props.onRotate(90)}
                aria-label={`${t('pages.rotateRight')}: ${p.label}`}
              >
                <Icon name="rotateRight" size={16} />
              </button>
            </>
          )}
          {props.allowRemove && (
            <button
              type="button"
              class="icon-btn"
              onClick={props.onToggleRemove}
              aria-label={`${p.removed ? t('pages.restore') : t('pages.delete')}: ${p.label}`}
            >
              <Icon name={p.removed ? 'undo' : 'trash'} size={16} />
            </button>
          )}
          {props.allowReorder && (
            <button
              type="button"
              class="icon-btn flip"
              disabled={props.index === props.count - 1}
              onClick={() => props.onMove(1)}
              aria-label={`${t('pages.moveLater')}: ${p.label}`}
            >
              <Icon name="back" size={16} />
            </button>
          )}
        </div>
      )}
    </li>
  );
}

export function PageGrid(props: {
  pages: GridPage[];
  onChange: (pages: GridPage[]) => void;
  selected: Set<string>;
  onSelect: (s: Set<string>) => void;
  load: ThumbLoader;
  allowRotate?: boolean;
  allowRemove?: boolean;
  allowReorder?: boolean;
  selectable?: boolean;
}) {
  const anchor = useRef<number | null>(null);
  const dragKey = useRef<string | null>(null);
  const { pages } = props;
  const select = (i: number, e: MouseEvent | KeyboardEvent) => {
    if (!props.selectable) return;
    const key = pages[i]!.key;
    const next = new Set(props.selected);
    if (e.shiftKey && anchor.current !== null) {
      const [a, b] = [anchor.current, i].sort((x, y) => x - y) as [number, number];
      for (let k = a; k <= b; k++) next.add(pages[k]!.key);
    } else if (next.has(key)) next.delete(key);
    else next.add(key);
    anchor.current = i;
    props.onSelect(next);
  };
  const update = (i: number, change: Partial<GridPage>) =>
    props.onChange(pages.map((p, k) => (k === i ? { ...p, ...change } : p)));
  const move = (i: number, d: number) => {
    const j = i + d;
    if (j < 0 || j >= pages.length) return;
    const next = [...pages];
    [next[i], next[j]] = [next[j]!, next[i]!];
    props.onChange(next);
  };
  const dropOn = (i: number) => {
    const from = pages.findIndex((p) => p.key === dragKey.current);
    dragKey.current = null;
    if (from < 0 || from === i) return;
    const next = [...pages];
    const [moved] = next.splice(from, 1);
    next.splice(i, 0, moved!);
    props.onChange(next);
  };
  return (
    <div class="grid-wrap">
      {props.selectable && (
        <div class="grid-bar">
          <span class="num" aria-live="polite">
            {t('pages.selected', { n: props.selected.size })}
          </span>
          <button
            type="button"
            class="btn small"
            onClick={() => props.onSelect(new Set(pages.map((p) => p.key)))}
          >
            {t('pages.selectAll')}
          </button>
          <button
            type="button"
            class="btn small"
            disabled={props.selected.size === 0}
            onClick={() => props.onSelect(new Set())}
          >
            {t('pages.selectNone')}
          </button>
        </div>
      )}
      <ol class="grid">
        {pages.map((p, i) => (
          <Tile
            key={p.key}
            p={p}
            index={i}
            count={pages.length}
            selected={props.selected.has(p.key)}
            load={props.load}
            onSelect={(e) => select(i, e)}
            allowRotate={!!props.allowRotate}
            allowRemove={!!props.allowRemove}
            allowReorder={!!props.allowReorder}
            onRotate={(d) => update(i, { rotate: rotateBy(p.rotate, d) })}
            onToggleRemove={() => update(i, { removed: !p.removed })}
            onMove={(d) => move(i, d)}
            onDragStart={() => (dragKey.current = p.key)}
            onDropOn={() => dropOn(i)}
          />
        ))}
      </ol>
      {(props.allowReorder || props.selectable) && <p class="hint">{t('pages.help')}</p>}
    </div>
  );
}

export function pagesForDoc(
  source: number,
  count: number,
  labelOf: (n: number) => string,
): GridPage[] {
  return Array.from({ length: count }, (_, i) => ({
    key: `${source}:${i}:${Math.random().toString(36).slice(2, 7)}`,
    source,
    page: i,
    rotate: 0 as Rotation,
    label: labelOf(i + 1),
  }));
}
