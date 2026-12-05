import type { ComponentType } from 'preact';
import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { FORMATS, formatInfo, type FormatId } from '../core/formats';
import { LIMITS } from '../core/limits';
import { getLang, setLang, t, useLang, type MessageKey } from '../i18n';
import { missing } from '../runtime/capabilities';
import { suggestTools, type SuggestNote } from '../registry/suggest';
import {
  CATEGORIES,
  TOOLS,
  toolById,
  toolRoute,
  type Category,
  type ToolDef,
} from '../registry/tools';
import { FilePicker, inspectAll, Notice, size, type Item } from './components';
import { Icon, type IconName } from './icons';
import { handOff, takeHandoff, useRoute } from './router';
import { VIEWS } from './views';

export const REPO_URL = 'https://github.com/NijeFila/files';

const CAT_ICON: Record<Category, IconName> = {
  workflow: 'tasks',
  pdf: 'pdf',
  image: 'image',
  ocr: 'scan',
  archive: 'archive',
  data: 'table',
  web: 'globe',
  media: 'film',
};

const name = (tool: ToolDef) => t(`tool.${tool.id}.name` as MessageKey);
const desc = (tool: ToolDef) => t(`tool.${tool.id}.desc` as MessageKey);

/** Case- and diacritic-insensitive, so "cacak", "čačak" and "ЧАЧАК" all match. */
function fold(s: string): string {
  return s.toLowerCase().replace(/đ/g, 'dj').normalize('NFD').replace(/[̀-ͯ]/g, '');
}

function toolsIn(c: Category): ToolDef[] {
  return TOOLS.filter((tool) => tool.category === c || (c === 'workflow' && tool.workflow));
}

function ToolLink({ tool, onPick }: { tool: ToolDef; onPick?: () => void }) {
  const unavailable = missing(tool.requires).length > 0;
  return (
    <li>
      <a
        class={`tool-link${unavailable ? ' unavailable' : ''}`}
        href={toolRoute(tool.id)}
        onClick={onPick}
      >
        <span class="tool-name">{name(tool)}</span>
        <span class="tool-desc">{unavailable ? t('tool.unavailable') : desc(tool)}</span>
      </a>
    </li>
  );
}

function Nav({ current, onNavigate }: { current?: string; onNavigate: () => void }) {
  return (
    <nav class="side" aria-label={t('nav.home')}>
      {CATEGORIES.map((c) => (
        <div class="side-group" key={c}>
          <h2 class="side-h">
            <Icon name={CAT_ICON[c]} size={16} />
            {t(`cat.${c}`)}
          </h2>
          <ul>
            {toolsIn(c).map((tool) => (
              <li key={tool.id}>
                <a
                  href={toolRoute(tool.id)}
                  aria-current={current === tool.id ? 'page' : undefined}
                  onClick={onNavigate}
                >
                  {name(tool)}
                </a>
              </li>
            ))}
          </ul>
        </div>
      ))}
      <div class="side-group meta-links">
        <a href="#/about" onClick={onNavigate}>
          {t('nav.about')}
        </a>
        <a href="#/formats" onClick={onNavigate}>
          {t('nav.formats')}
        </a>
      </div>
    </nav>
  );
}

function Search({ query, setQuery }: { query: string; setQuery: (q: string) => void }) {
  return (
    <div class="search">
      <Icon name="search" />
      <input
        type="search"
        id="q"
        name="q"
        value={query}
        placeholder={t('nav.search')}
        aria-label={t('nav.search')}
        onInput={(e) => setQuery(e.currentTarget.value)}
      />
    </div>
  );
}

function SearchResults({ query, clear }: { query: string; clear: () => void }) {
  const q = fold(query.trim());
  const hits = TOOLS.filter((tool) =>
    fold(
      `${name(tool)} ${desc(tool)} ${tool.keywords} ${tool.inputs.map((f) => FORMATS[f].label).join(' ')}`,
    ).includes(q),
  );
  return (
    <section aria-live="polite">
      {hits.length === 0 ? (
        <p>{t('home.searchNone', { q: query })}</p>
      ) : (
        <ul class="tool-list">
          {hits.map((tool) => (
            <ToolLink key={tool.id} tool={tool} onPick={clear} />
          ))}
        </ul>
      )}
    </section>
  );
}

const NOTE_KEY: Record<SuggestNote, MessageKey> = {
  unknown: 'home.unknown',
  office: 'home.office',
  rarOr7z: 'home.rar',
  program: 'home.program',
  tiff: 'home.tiff',
};

function Home() {
  const [items, setItems] = useState<Item[]>([]);
  const pick = async (files: File[]) => setItems(await inspectAll(files));
  // The whole page accepts dropped files, not just the drop area.
  useEffect(() => {
    const over = (e: DragEvent) => e.preventDefault();
    const drop = (e: DragEvent) => {
      e.preventDefault();
      const files = [...(e.dataTransfer?.files ?? [])];
      if (files.length) void pick(files);
    };
    addEventListener('dragover', over);
    addEventListener('drop', drop);
    return () => {
      removeEventListener('dragover', over);
      removeEventListener('drop', drop);
    };
  }, []);
  const { tools, notes } = useMemo(
    () =>
      suggestTools(
        items.map((i) => ({ format: i.info.format, encrypted: i.info.facts.encrypted })),
      ),
    [items],
  );
  return (
    <>
      <h1>{t('home.title')}</h1>
      <p class="lead">{t('home.lead')}</p>
      <div class="home-pick">
        {items.length === 0 ? (
          <FilePicker
            multiple
            onFiles={(f) => void pick(f)}
            label={t('home.pick')}
            hint={t('home.pickHint')}
          />
        ) : (
          <section class="suggest" aria-labelledby="suggest-h">
            <div class="results-head">
              <h2 id="suggest-h">{t('home.forFiles', { n: items.length })}</h2>
              <button type="button" class="btn small" onClick={() => setItems([])}>
                {t('home.again')}
              </button>
            </div>
            <p class="hint">
              {items
                .slice(0, 6)
                .map(
                  (i) =>
                    `${i.file.name} (${i.info.format ? formatInfo(i.info.format).label : '?'}, ${size(i.file.size)})`,
                )
                .join(' · ')}
              {items.length > 6 ? ' …' : ''}
            </p>
            {notes.map((n) => (
              <Notice key={n} kind="warn">
                {t(NOTE_KEY[n])}
              </Notice>
            ))}
            <ul class="tool-list">
              {tools.map((tool) => (
                <ToolLink
                  key={tool.id}
                  tool={tool}
                  onPick={() => handOff(items.map((i) => i.file))}
                />
              ))}
            </ul>
          </section>
        )}
      </div>
      <div class="index">
        {CATEGORIES.map((c) => (
          <section key={c} class="index-group" aria-labelledby={`cat-${c}`}>
            <h2 id={`cat-${c}`}>
              <Icon name={CAT_ICON[c]} />
              {t(`cat.${c}`)}
            </h2>
            <ul class="tool-list">
              {toolsIn(c).map((tool) => (
                <ToolLink key={tool.id} tool={tool} />
              ))}
            </ul>
          </section>
        ))}
      </div>
    </>
  );
}

type View = ComponentType<{ tool: ToolDef; initial: File[] }>;

function ToolPage({ id }: { id: string }) {
  const tool = toolById.get(id);
  // The loaded view is tied to the tool id it was loaded for, so a fast switch between tools never
  // renders one tool's view with another tool's definition.
  const [loaded, setLoaded] = useState<{ id: string; View: View } | null>(null);
  const [failed, setFailed] = useState(false);
  const initial = useMemo(takeHandoff, [id]);
  const View = loaded?.id === id ? loaded.View : null;
  useEffect(() => {
    setFailed(false);
    if (!tool) return;
    let alive = true;
    VIEWS[tool.id]!().then(
      (v) => alive && setLoaded({ id: tool.id, View: v }),
      () => alive && setFailed(true),
    );
    document.title = `${name(tool)} · Files`;
    return () => {
      alive = false;
      document.title = 'Files';
    };
  }, [id]);
  if (!tool) return <Home />;
  const lacking = missing(tool.requires);
  return (
    <>
      <p class="crumbs">
        <a href="#/">{t('nav.home')}</a>
        <span aria-hidden="true"> / </span>
        <span>{t(`cat.${tool.category}`)}</span>
      </p>
      <h1>{name(tool)}</h1>
      <p class="lead">{desc(tool)}</p>
      {lacking.length > 0 ? (
        <Notice kind="warn">
          {t('tool.needs', { features: lacking.map((c) => t(`cap.${c}`)).join(', ') })}
        </Notice>
      ) : failed ? (
        <Notice kind="error">{t('error.unexpected', { detail: '' })}</Notice>
      ) : View ? (
        <View key={tool.id} tool={tool} initial={initial} />
      ) : (
        <p class="muted">{t('job.loading')}</p>
      )}
    </>
  );
}

function Formats() {
  const rows = (Object.keys(FORMATS) as FormatId[])
    .map((f) => ({
      f,
      read: TOOLS.filter((tool) => tool.inputs.includes(f)),
      write: TOOLS.filter((tool) => tool.outputs.includes(f)),
    }))
    .filter((r) => r.read.length || r.write.length);
  return (
    <>
      <h1>{t('formats.title')}</h1>
      <p class="lead">{t('formats.lead')}</p>
      <div class="table-wrap" tabIndex={0} role="region" aria-label={t('formats.title')}>
        <table class="formats">
          <thead>
            <tr>
              <th scope="col">{t('formats.format')}</th>
              <th scope="col">{t('formats.read')}</th>
              <th scope="col">{t('formats.write')}</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.f}>
                <th scope="row">
                  {FORMATS[r.f].label}
                  <span class="hint"> .{FORMATS[r.f].ext.join(', .')}</span>
                </th>
                <td>
                  {r.read
                    .map((tool) => (
                      <a key={tool.id} href={toolRoute(tool.id)}>
                        {name(tool)}
                      </a>
                    ))
                    .reduce<unknown[]>((a, x, i) => (i ? [...a, ', ', x] : [x]), [])}
                </td>
                <td>
                  {r.write
                    .map((tool) => (
                      <a key={tool.id} href={toolRoute(tool.id)}>
                        {name(tool)}
                      </a>
                    ))
                    .reduce<unknown[]>((a, x, i) => (i ? [...a, ', ', x] : [x]), [])}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <h2>{t('formats.notTitle')}</h2>
      <p class="prose">{t('formats.not')}</p>
    </>
  );
}

// Offline caching needs the production service worker and a secure context (HTTPS or localhost).
const offlineSupported = () =>
  import.meta.env.PROD && 'serviceWorker' in navigator && isSecureContext;

function Offline() {
  const [state, setState] = useState<'idle' | 'working' | 'done' | 'failed'>('idle');
  const [progress, setProgress] = useState({ done: 0, total: 0 });
  const [bytes, setBytes] = useState(0);
  useEffect(() => {
    fetch('offline.json')
      .then((r) => (r.ok ? r.json() : null))
      .then((j: { bytes: number } | null) => j && setBytes(j.bytes))
      .catch(() => undefined);
  }, []);
  const run = async () => {
    setState('working');
    try {
      const reg = await navigator.serviceWorker.ready;
      const ch = new MessageChannel();
      ch.port1.onmessage = (
        e: MessageEvent<{ done: number; total: number; finished?: boolean }>,
      ) => {
        setProgress(e.data);
        if (e.data.finished) setState('done');
      };
      reg.active!.postMessage({ type: 'cache-all' }, [ch.port2]);
    } catch {
      setState('failed');
    }
  };
  return (
    <>
      <h2>{t('about.offlineTitle')}</h2>
      <p class="prose">{t('about.offline', { size: size(bytes) })}</p>
      {!offlineSupported() || state === 'failed' ? (
        <p class="hint">{t('about.offlineUnsupported')}</p>
      ) : state === 'done' ? (
        <p class="ok">{t('about.offlineDone')}</p>
      ) : (
        <>
          <button type="button" class="btn" disabled={state === 'working'} onClick={run}>
            <Icon name="download" />
            {t('about.offlineButton')}
          </button>
          {state === 'working' && (
            <progress
              max={progress.total || 1}
              value={progress.done}
              aria-label={t('about.offlineButton')}
            />
          )}
        </>
      )}
      <p class="prose">{t('about.selfhost')}</p>
    </>
  );
}

function About() {
  const mb = (n: number) => size(n);
  return (
    <div class="prose">
      <h1>{t('about.title')}</h1>
      <h2>{t('about.privacyTitle')}</h2>
      <p>{t('about.privacy1')}</p>
      <p>{t('about.privacy2')}</p>
      <p>{t('about.privacy3')}</p>
      <p>{t('about.privacy4')}</p>
      <h2>{t('about.limitsTitle')}</h2>
      <p>{t('about.limits')}</p>
      <ul>
        <li>{t('limit.pdfTotal', { size: mb(LIMITS.pdfTotalBytes), n: LIMITS.pdfFiles })}</li>
        <li>
          {t('limit.image', { size: mb(LIMITS.imageFileBytes), mp: LIMITS.imagePixels / 1e6 })}
        </li>
        <li>
          {t('limit.zip', {
            n: LIMITS.zipEntries.toLocaleString(),
            size: mb(LIMITS.zipTotalBytes),
            ratio: LIMITS.zipRatio,
          })}
        </li>
        <li>
          {t('limit.data', {
            size: mb(LIMITS.dataFileBytes),
            cells: LIMITS.dataCells.toLocaleString(),
          })}
        </li>
        <li>{t('limit.ocr', { n: LIMITS.ocrPages })}</li>
        <li>{t('limit.media', { size: mb(LIMITS.mediaFileBytes) })}</li>
      </ul>
      <Offline />
      <h2>{t('about.source')}</h2>
      <p>
        <a href={REPO_URL} rel="noopener">
          {REPO_URL}
        </a>{' '}
        · Apache-2.0 · {t('about.version', { v: __APP_VERSION__ })}
      </p>
    </div>
  );
}

/**
 * In an iframe, tells the host page how tall the content is so it can size the frame. The message
 * carries one number; nothing about the files ever leaves the frame.
 */
function useEmbedHeight(embed: boolean, el: { current: HTMLElement | null }) {
  useEffect(() => {
    if (!embed || window.parent === window || !el.current) return;
    const ro = new ResizeObserver(() => {
      window.parent.postMessage(
        { type: 'files:height', height: Math.ceil(document.documentElement.scrollHeight) },
        '*',
      );
    });
    ro.observe(el.current);
    return () => ro.disconnect();
  }, [embed]);
}

export function App() {
  const lang = useLang();
  const route = useRoute();
  const [query, setQuery] = useState('');
  const [menu, setMenu] = useState(false);
  const main = useRef<HTMLElement>(null);
  useEffect(() => {
    document.documentElement.lang = lang === 'sr' ? 'sr-Latn' : 'en';
  }, [lang]);
  useEffect(() => {
    setQuery('');
    setMenu(false);
    main.current?.focus({ preventScroll: true });
    scrollTo(0, 0);
  }, [route.page, route.toolId]);
  const page = query.trim() ? (
    <SearchResults query={query} clear={() => setQuery('')} />
  ) : route.page === 'tool' ? (
    <ToolPage id={route.toolId!} />
  ) : route.page === 'about' ? (
    <About />
  ) : route.page === 'formats' ? (
    <Formats />
  ) : (
    <Home />
  );
  useEmbedHeight(route.embed, main);
  if (route.embed) {
    return (
      <main id="main" class="main embed" ref={main} tabIndex={-1}>
        {page}
      </main>
    );
  }
  return (
    <div
      class={`app${menu ? ' menu-open' : ''}${route.page === 'home' && !query.trim() ? ' home' : ''}`}
    >
      <a class="skip" href="#main" onClick={(e) => (e.preventDefault(), main.current?.focus())}>
        {t('app.skip')}
      </a>
      <header class="top">
        <button
          type="button"
          class="icon-btn menu-btn"
          aria-expanded={menu}
          aria-controls="side"
          onClick={() => setMenu(!menu)}
          aria-label={menu ? t('nav.close') : t('nav.menu')}
        >
          <Icon name={menu ? 'x' : 'menu'} />
        </button>
        <a class="brand" href="#/">
          <svg class="logo" viewBox="0 0 32 32" aria-hidden="true">
            <path d="M8 4h11l7 7v17H8z" />
            <path d="M19 4v7h7" />
          </svg>
          <span>Files</span>
        </a>
        <Search query={query} setQuery={setQuery} />
        <span class="local" title={t('about.privacy1')}>
          <Icon name="shield" size={16} />
          <span>{t('app.local')}</span>
        </span>
        {/* Named in the language it switches to, which is what a reader of that language looks for. */}
        <button
          type="button"
          class="btn small lang"
          lang={lang === 'sr' ? 'en' : 'sr-Latn'}
          title={t('nav.languageLabel')}
          onClick={() => setLang(getLang() === 'sr' ? 'en' : 'sr')}
        >
          {lang === 'sr' ? 'English' : 'Srpski'}
        </button>
      </header>
      <div class="body">
        <div id="side" class="side-wrap">
          <Nav current={route.toolId} onNavigate={() => setMenu(false)} />
        </div>
        <main id="main" class="main" ref={main} tabIndex={-1}>
          {page}
        </main>
      </div>
    </div>
  );
}
